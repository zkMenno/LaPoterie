/**
 * Backup fetch through Bright Data Web Unlocker, for shops that block our datacenter IP
 * (IKEA, Leroy Merlin, La Redoute return HTTP 403 to the Hetzner server).
 *
 * Only used after a direct fetch was blocked, and only when the admin set both an API key and a
 * Web Unlocker zone name (Super Admin → AI & API Keys). Bright Data fetches the page from its own
 * network, so the target is never on our network; we still accept only public http(s) host names.
 *
 * API (docs.brightdata.com, Web Unlocker → send your first request):
 *   POST https://api.brightdata.com/request  { zone, url, format: "raw" }  Authorization: Bearer <key>
 *   "raw" returns the target's response body as-is.
 */
import type { SafeFetchResult } from './ssrf-fetch.js';

export interface UnblockerCreds {
  apiKey: string;
  zone: string;
}

export type UnblockerFetch = (url: string, init: RequestInit) => Promise<Response>;

export const BRIGHTDATA_ENDPOINT = 'https://api.brightdata.com/request';

export function unblockerConfigured(creds: Partial<UnblockerCreds> | null | undefined): creds is UnblockerCreds {
  return Boolean(creds?.apiKey?.trim() && creds?.zone?.trim());
}

/** Public http(s) host names only: no IP literals, no localhost, no single-label hosts. */
export function isPublicWebUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (!host.includes('.') || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[') || host.includes(':')) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetches `url` through Bright Data. Returns null when it fails (auth, zone, quota, timeout, too big),
 * so callers fall back to the existing behaviour (shop button / Quick-Paste).
 */
export async function fetchViaUnblocker(
  url: string,
  creds: UnblockerCreds,
  opts: { maxBytes?: number; timeoutMs?: number; fetchImpl?: UnblockerFetch } = {},
): Promise<SafeFetchResult | null> {
  if (!isPublicWebUrl(url)) return null;
  const maxBytes = opts.maxBytes ?? 6 * 1024 * 1024;
  try {
    const res = await (opts.fetchImpl ?? fetch)(BRIGHTDATA_ENDPOINT, {
      method: 'POST',
      signal: AbortSignal.timeout(opts.timeoutMs ?? 45_000),
      headers: {
        Authorization: `Bearer ${creds.apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ zone: creds.zone.trim(), url, format: 'raw' }),
    });
    if (!res.ok) return null;
    // The target's own status, when Bright Data passes it on.
    const targetStatus = Number(res.headers.get('x-brd-status-code') ?? res.status);
    if (Number.isFinite(targetStatus) && targetStatus >= 400) return null;
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > maxBytes) return null;
    const body = Buffer.from(await res.arrayBuffer());
    if (body.byteLength === 0 || body.byteLength > maxBytes) return null;
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k] = v;
    });
    return {
      url,
      status: 200,
      contentType: res.headers.get('content-type') ?? '',
      headers,
      body,
    };
  } catch {
    return null;
  }
}
