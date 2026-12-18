import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

export class SsrfError extends Error {
  code: string;
  constructor(message: string, code = 'SSRF_BLOCKED') {
    super(message);
    this.name = 'SsrfError';
    this.code = code;
  }
}

export interface LookupRecord {
  address: string;
  family: 4 | 6;
}

export interface SafeFetchOptions {
  method?: 'GET' | 'HEAD';
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Optional custom resolver for deterministic testing */
  resolveHost?: (hostname: string) => Promise<LookupRecord[]>;
  /** Optional custom fetch implementation for deterministic testing */
  fetchImpl?: typeof undiciFetch;
}

export interface SafeFetchResult {
  url: string;
  status: number;
  contentType: string;
  headers: Record<string, string>;
  body: Buffer;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const DEFAULT_MAX_REDIRECTS = 3;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const oct = Number(p);
    if (oct < 0 || oct > 255) return null;
    num = ((num << 8) | oct) >>> 0;
  }
  return num;
}

function isBlockedIpv4Uint32(n: number): boolean {
  const b0 = (n >>> 24) & 0xff;
  const b1 = (n >>> 16) & 0xff;
  const b2 = (n >>> 8) & 0xff;

  if (b0 === 0) return true; // 0.0.0.0/8
  if (b0 === 10) return true; // 10.0.0.0/8 RFC1918
  if (b0 === 100 && b1 >= 64 && b1 <= 127) return true; // 100.64.0.0/10 CGNAT
  if (b0 === 127) return true; // 127.0.0.0/8 loopback
  if (b0 === 169 && b1 === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true; // 172.16.0.0/12 RFC1918
  if (b0 === 192 && b1 === 0 && b2 === 0) return true; // 192.0.0.0/24
  if (b0 === 192 && b1 === 0 && b2 === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (b0 === 192 && b1 === 168) return true; // 192.168.0.0/16 RFC1918
  if (b0 === 198 && (b1 === 18 || b1 === 19)) return true; // 198.18.0.0/15 benchmarking
  if (b0 === 198 && b1 === 51 && b2 === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (b0 === 203 && b1 === 0 && b2 === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (b0 >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast

  return false;
}

function parseIpv6ToBigInt(rawIp: string): bigint | null {
  // Strip zone index if present (e.g. fe80::1%eth0)
  const ip = rawIp.split('%')[0].toLowerCase();
  if (!ip) return null;

  // Expand trailing embedded IPv4 (e.g. ::ffff:127.0.0.1)
  let normalized = ip;
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4ToUint32(normalized.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];

  let groups: string[];
  if (halves.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array<string>(missing).fill('0'), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  let val = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    val = (val << 16n) | BigInt(parseInt(g, 16));
  }
  return val;
}

function isBlockedIpv6BigInt(v: bigint): boolean {
  if (v === 0n) return true; // ::/128 unspecified
  if (v === 1n) return true; // ::1/128 loopback

  const top16 = Number((v >> 112n) & 0xffffn);
  const top32 = Number((v >> 96n) & 0xffffffffn);

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if ((v >> 32n) === 0xffffn) {
    const v4 = Number(v & 0xffffffffn);
    return isBlockedIpv4Uint32(v4);
  }
  // ::/96 (deprecated IPv4-compatible IPv6)
  if ((v >> 32n) === 0n) {
    const v4 = Number(v & 0xffffffffn);
    return isBlockedIpv4Uint32(v4);
  }
  // 64:ff9b::/96 (NAT64 well-known prefix)
  if ((v >> 32n) === 0x0064ff9b0000000000000000n) {
    const v4 = Number(v & 0xffffffffn);
    return isBlockedIpv4Uint32(v4);
  }
  // 64:ff9b:1::/48 (NAT64 local-use)
  if ((v >> 80n) === 0x0064ff9b0001n) return true;
  // 100::/64 (discard-only)
  if ((v >> 64n) === 0x0100000000000000n) return true;
  // 2001::/32 (Teredo tunneling — can encapsulate private IPv4)
  if (top32 === 0x20010000) return true;
  // 2001:2::/48 (Benchmarking)
  if ((v >> 80n) === 0x200100020000n) return true;
  // 2001:db8::/32 (documentation)
  if (top32 === 0x20010db8) return true;
  // 2002::/16 (6to4 tunneling — embeds IPv4 in bits 111..80, e.g. 2002:7f00:0001::1)
  if (top16 === 0x2002) {
    const embeddedV4 = Number((v >> 80n) & 0xffffffffn);
    if (isBlockedIpv4Uint32(embeddedV4)) return true;
    return true; // Deprecated 6to4 relay prefix is never a valid public store endpoint
  }
  // fc00::/7 (Unique Local Address)
  if ((top16 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-Local)
  if ((top16 & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (Deprecated Site-Local)
  if ((top16 & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (Multicast)
  if ((top16 & 0xff00) === 0xff00) return true;

  return false;
}

/**
 * Returns true if the IP address is loopback, private, link-local, metadata,
 * multicast, reserved, or an IPv4-mapped IPv6 address pointing to any blocked range.
 */
export function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '');
  if (!ip) return true;

  const v4 = parseIpv4ToUint32(ip);
  if (v4 !== null) {
    return isBlockedIpv4Uint32(v4);
  }

  const v6 = parseIpv6ToBigInt(ip);
  if (v6 !== null) {
    return isBlockedIpv6BigInt(v6);
  }

  // Unparseable IP literal -> block by default
  return true;
}

export function validateUrlSyntax(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfError('Invalid URL', 'INVALID_URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfError('Only http:// and https:// URLs are allowed', 'INVALID_PROTOCOL');
  }
  if (parsed.username || parsed.password) {
    throw new SsrfError('URLs with embedded credentials are not allowed', 'CREDENTIALS_NOT_ALLOWED');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) {
    throw new SsrfError('URL hostname is missing', 'INVALID_HOST');
  }
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new SsrfError(`Host "${host}" is blocked`, 'BLOCKED_HOST');
  }

  // If hostname is an IP literal (IPv4 or bracketed IPv6), validate immediately
  const bareHost = host.replace(/^\[|\]$/g, '');
  if (net.isIP(bareHost)) {
    if (isBlockedIp(bareHost)) {
      throw new SsrfError(`IP address "${bareHost}" is in a blocked range`, 'BLOCKED_IP');
    }
  }

  return parsed;
}

async function defaultResolveHost(hostname: string): Promise<LookupRecord[]> {
  const bare = hostname.replace(/^\[|\]$/g, '');
  const ipType = net.isIP(bare);
  if (ipType === 4 || ipType === 6) {
    return [{ address: bare, family: ipType }];
  }
  const records = await dns.promises.lookup(bare, { all: true, verbatim: true });
  return records.map((r) => ({
    address: r.address,
    family: r.family === 6 ? 6 : 4,
  }));
}

function createPinnedAgent(expectedHost: string, pinned: LookupRecord[]): Agent {
  const normalizedExpected = expectedHost.toLowerCase().replace(/^\[|\]$/g, '');
  return new Agent({
    connections: 2,
    connectTimeout: DEFAULT_TIMEOUT_MS,
    connect: {
      lookup(hostname, options, callback) {
        const clean = hostname.toLowerCase().replace(/^\[|\]$/g, '');
        if (clean !== normalizedExpected) {
          callback(new SsrfError(`Unexpected DNS lookup for "${hostname}"`, 'DNS_MISMATCH'), '', 4);
          return;
        }
        const wantAll = Boolean(options && typeof options === 'object' && options.all);
        if (wantAll) {
          (callback as unknown as (err: null, addresses: LookupRecord[]) => void)(null, pinned);
        } else {
          callback(null, pinned[0].address, pinned[0].family);
        }
      },
    },
  });
}

async function readStreamWithLimit(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number
): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new SsrfError(`Response exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`, 'SIZE_LIMIT');
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total);
}

/**
 * SSRF-hardened HTTP(S) fetch:
 * - Validates protocol & hostname
 * - Resolves DNS and blocks all private/loopback/link-local/metadata/IPv4-mapped ranges
 * - Pins the validated IP(s) inside a custom undici Agent (prevents DNS rebinding)
 * - Uses redirect: 'manual' and validates up to maxRedirects (default 3) hops
 * - Enforces timeout (default 10s) and response body byte cap (default 5 MB)
 */
export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const resolveHost = opts.resolveHost ?? defaultResolveHost;
  const fetchFn = opts.fetchImpl ?? undiciFetch;

  let currentUrl = validateUrlSyntax(rawUrl);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const records = await resolveHost(currentUrl.hostname);
    if (!records.length) {
      throw new SsrfError(`Could not resolve host "${currentUrl.hostname}"`, 'DNS_FAILED');
    }
    for (const rec of records) {
      if (isBlockedIp(rec.address)) {
        throw new SsrfError(
          `Blocked destination IP "${rec.address}" for host "${currentUrl.hostname}"`,
          'BLOCKED_IP'
        );
      }
    }

    const agent = createPinnedAgent(currentUrl.hostname, records);
    try {
      const res = await fetchFn(currentUrl.toString(), {
        method: opts.method ?? 'GET',
        redirect: 'manual',
        dispatcher: agent,
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
          ...(opts.headers ?? {}),
        },
      });

      // Handle redirects manually, re-validating every hop
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!location) {
          throw new SsrfError(`Redirect (${res.status}) missing Location header`, 'INVALID_REDIRECT');
        }
        if (hop === maxRedirects) {
          throw new SsrfError(`Too many redirects (max ${maxRedirects})`, 'TOO_MANY_REDIRECTS');
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = validateUrlSyntax(nextUrl);
        continue;
      }

      const contentLengthHeader = res.headers.get('content-length');
      if (contentLengthHeader) {
        const contentLen = Number(contentLengthHeader);
        if (Number.isFinite(contentLen) && contentLen > maxBytes) {
          await res.body?.cancel().catch(() => {});
          throw new SsrfError(
            `Response Content-Length exceeds limit (${Math.round(maxBytes / (1024 * 1024))} MB)`,
            'SIZE_LIMIT'
          );
        }
      }

      const body = await readStreamWithLimit(res.body as ReadableStream<Uint8Array> | null, maxBytes);
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });

      return {
        url: currentUrl.toString(),
        status: res.status,
        contentType: headers['content-type'] ?? '',
        headers,
        body,
      };
    } finally {
      await agent.close().catch(() => {});
    }
  }

  throw new SsrfError(`Too many redirects (max ${maxRedirects})`, 'TOO_MANY_REDIRECTS');
}
