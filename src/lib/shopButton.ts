/**
 * "➕ La Poterie" bookmark button (bookmarklet).
 *
 * Shops (IKEA, Leroy Merlin, La Redoute…) block our datacenter server, but not the user's own
 * browser. The button runs on the shop page, in the user's browser:
 *   1. opens a small La Poterie popup (/import-bridge.html),
 *   2. reads the page HTML; on IKEA also downloads IKEA's official 3D model (same as "View in 3D"),
 *   3. downloads the product photo when the shop allows it,
 *   4. hands everything to the popup with postMessage. The popup sends it to our server,
 *      and the user's open La Poterie tab places the item where they are standing.
 *
 * This function is serialised into a `javascript:` URL, so it must not use any outside variable.
 */
export function shopButtonScript(origin: string): void {
  const ORIGIN = origin;
  const popup = window.open(`${ORIGIN}/import-bridge.html`, 'lapoterie-bridge', 'width=460,height=360');
  const payload: {
    type: string;
    url: string;
    html: string;
    glb: ArrayBuffer | null;
    image: Blob | null;
    ready: boolean;
  } = { type: 'lapoterie-import', url: location.href, html: document.documentElement.outerHTML, glb: null, image: null, ready: false };

  let sent = false;
  let popupReady = false;
  const trySend = () => {
    if (sent || !popupReady || !payload.ready || !popup) return;
    sent = true;
    const { ready: _ready, ...data } = payload;
    popup.postMessage(data, ORIGIN);
  };
  window.addEventListener('message', (e: MessageEvent) => {
    if (e.origin === ORIGIN && e.data === 'lapoterie-bridge-ready') {
      popupReady = true;
      trySend();
    }
  });

  const isGlb = (b: ArrayBuffer) => b.byteLength > 20 && new DataView(b).getUint32(0, true) === 0x46546c67;

  const collect = async () => {
    // IKEA: official 3D model (true scale). Article number = last 8 digits of the product URL.
    try {
      const m = /(^|\.)ikea\.com$/i.test(location.hostname)
        ? location.pathname.match(/^\/([a-z]{2})\/([a-z]{2})\/p\/.*?-s?(\d{8})\/?$/i)
        : null;
      if (m) {
        const cc = m[1].toLowerCase();
        const lg = m[2].toLowerCase();
        const art = m[3];
        const candidates: string[] = [];
        try {
          const r = await fetch(`https://www.ikea.com/global/assets/rotera/resources/${art}.json`);
          if (r.ok) {
            const j = (await r.json()) as {
              models?: Array<{ url?: string; markets?: string[] }>;
              variations?: Array<{ models?: Array<{ url?: string; markets?: string[] }> }>;
            };
            const models = [...(j.models ?? []), ...(j.variations ?? []).flatMap((v) => v.models ?? [])].filter((x) =>
              /\.glb(\?|$)/i.test(x.url ?? ''),
            );
            const local = models.find((x) => (x.markets ?? []).includes(cc.toUpperCase())) ?? models[0];
            if (local?.url) candidates.push(local.url);
          }
        } catch {
          // no resources file for this article
        }
        candidates.push(`https://web-api.ikea.com/${cc}/${lg}/rotera/static/models/${art}-mini.glb`);
        for (const u of candidates) {
          try {
            const r = await fetch(u);
            if (!r.ok) continue;
            const b = await r.arrayBuffer();
            if (isGlb(b) && b.byteLength < 25 * 1024 * 1024) {
              payload.glb = b;
              break;
            }
          } catch {
            // try the next candidate
          }
        }
      }
    } catch {
      // the 3D model is optional
    }

    // Product photo (og:image). Many shops allow this from their own pages.
    try {
      const og = document.querySelector('meta[property="og:image"]')?.getAttribute('content');
      if (og) {
        const r = await fetch(new URL(og, location.href).toString());
        const type = r.headers.get('content-type') ?? '';
        if (r.ok && /^image\/(jpeg|png|webp)/.test(type)) {
          const b = await r.blob();
          if (b.size > 0 && b.size < 8 * 1024 * 1024) payload.image = b;
        }
      }
    } catch {
      // photo is optional (cross-origin CDN without CORS)
    }

    payload.ready = true;
    trySend();
  };
  void collect();
}

/** The `javascript:` URL users drag to their bookmarks bar. */
export function shopButtonHref(origin = window.location.origin): string {
  // Percent-encode: browsers decode javascript: URLs before running them.
  return `javascript:${encodeURIComponent(`(${shopButtonScript.toString()})(${JSON.stringify(origin)});void 0`)}`;
}
