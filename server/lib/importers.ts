import { extractText } from 'unpdf';
import { safeFetch, type SafeFetchOptions } from './ssrf-fetch.js';
import { sanitizeAndOptimizeGlb } from './glb-pipeline.js';
import type { UploadPaths } from './storage.js';
import type { ImportChecks } from './productExtract.js';

export interface ImportDraft {
  name: string;
  category: string;
  store: string;
  mountType: 'floor' | 'wall' | 'ceiling';
  ceilingMount: 'flush' | 'pendant';
  defaultDropCm: number;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  priceEur: number;
  color: string;
  shape: string;
  isPlanar: boolean;
  imageUrl: string;
  productUrl: string;
  modelUrl: string;
  modelRotationY: number;
  articleNumber?: string;
  source: 'ikea-glb' | 'ikea-meta' | 'url-meta' | 'quick-paste' | 'glb-upload' | 'cache';
  notes?: string;
  /** Per-field verification and the questions to ask before placing (link + quick-paste import). */
  checks?: ImportChecks;
}

export interface BulkParsedItem {
  articleNumber: string;
  name: string;
  quantity: number;
  unitPriceEur: number;
  category: string;
  mountType: 'floor' | 'wall' | 'ceiling';
  shape: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  productUrl: string;
}

export interface PlanarCheckResult {
  isPlanar: boolean;
  kind: 'rug' | 'painting' | 'mirror' | 'tv' | null;
  mountType: 'floor' | 'wall';
  shape: 'rug' | 'frame' | 'mirror' | 'tv' | 'box';
}

const RUG_RE = /\b(rug|rugs|carpet|tapis|kilim|paillasson|runner|doormat)\b/i;
const ART_RE = /\b(painting|poster|print|artwork|framed\s*art|canvas|tableau|affiche|cadre|toile|lithographie)\b/i;
const MIRROR_RE = /\b(mirror|miroir|psyché)\b/i;
const TV_RE = /\b(tv|television|téléviseur|televiseur|oled|qled|smart\s*tv|écran\s*plat)\b/i;
const PENDANT_RE = /\b(pendant|suspension|chandelier|lustre|plafonnier\s*suspendu)\b/i;
const CEILING_RE = /\b(ceiling\s*lamp|plafonnier|spot\s*plafond|flush\s*light)\b/i;
const WALL_RE = /\b(wall\s*cabinet|élément\s*mural|meuble\s*haut|applique|wall\s*shelf|étagère\s*murale)\b/i;

export function detectPlanarItem(name: string, category = '', shape = ''): PlanarCheckResult {
  const combined = `${name} ${category} ${shape}`.toLowerCase();
  if (shape === 'rug' || RUG_RE.test(combined)) {
    return { isPlanar: true, kind: 'rug', mountType: 'floor', shape: 'rug' };
  }
  if (shape === 'mirror' || MIRROR_RE.test(combined)) {
    return { isPlanar: true, kind: 'mirror', mountType: 'wall', shape: 'mirror' };
  }
  if (shape === 'tv' || TV_RE.test(combined)) {
    return { isPlanar: true, kind: 'tv', mountType: 'wall', shape: 'tv' };
  }
  if (shape === 'frame' || ART_RE.test(combined)) {
    return { isPlanar: true, kind: 'painting', mountType: 'wall', shape: 'frame' };
  }
  return { isPlanar: false, kind: null, mountType: 'floor', shape: 'box' };
}

export function inferMountAndShape(name: string, category = ''): {
  mountType: 'floor' | 'wall' | 'ceiling';
  ceilingMount: 'flush' | 'pendant';
  shape: string;
  isPlanar: boolean;
  category: string;
} {
  const planar = detectPlanarItem(name, category);
  if (planar.isPlanar) {
    return {
      mountType: planar.mountType,
      ceilingMount: 'flush',
      shape: planar.shape,
      isPlanar: true,
      category: category || 'Decor',
    };
  }

  const lower = `${name} ${category}`.toLowerCase();
  if (PENDANT_RE.test(lower)) {
    return { mountType: 'ceiling', ceilingMount: 'pendant', shape: 'pendant', isPlanar: false, category: category || 'Lighting' };
  }
  if (CEILING_RE.test(lower)) {
    return { mountType: 'ceiling', ceilingMount: 'flush', shape: 'flush_light', isPlanar: false, category: category || 'Lighting' };
  }
  if (WALL_RE.test(lower)) {
    return { mountType: 'wall', ceilingMount: 'flush', shape: 'cabinet', isPlanar: false, category: category || 'Storage' };
  }
  // Accented words: JS \b treats "é" as a non-word char, so "\bcanapé\b" never matched. Use letter lookarounds.
  if (/(?<![a-zà-ÿ])(sofa|canapés?|canapes?|couch|divan|kivik|söderhamn|soderhamn|ektorp|landskrona|stockholm)(?![a-zà-ÿ])/i.test(lower)) {
    return { mountType: 'floor', ceilingMount: 'flush', shape: 'sofa', isPlanar: false, category: category || 'Seating' };
  }
  if (/\b(chair|chaise|fauteuil|armchair|stool|tabouret|poäng|poang|strandmon)\b/i.test(lower)) {
    return { mountType: 'floor', ceilingMount: 'flush', shape: 'chair', isPlanar: false, category: category || 'Seating' };
  }
  if (/\b(table|desk|bureau|mörbylånga|morbylanga|lisabo|ekedalen)\b/i.test(lower)) {
    return { mountType: 'floor', ceilingMount: 'flush', shape: 'table', isPlanar: false, category: category || 'Tables' };
  }
  if (/\b(bed|lit|matelas|mattress|malm|hemnes\s*lit|idanas)\b/i.test(lower)) {
    return { mountType: 'floor', ceilingMount: 'flush', shape: 'bed', isPlanar: false, category: category || 'Bedroom' };
  }
  if (/\b(metod|maximera|bodbyn|voxtorp|ekbacken|utrusta|kitchen|cuisine|îlot|ilot|plan\s*de\s*travail)\b/i.test(lower)) {
    return { mountType: 'floor', ceilingMount: 'flush', shape: 'kitchen_base', isPlanar: false, category: category || 'Kitchen' };
  }
  if (/(?<![a-zà-ÿ])(shelf|étagères?|etageres?|billy|kallax|bookcase|bibliothèques?)(?![a-zà-ÿ])/i.test(lower)) {
    return { mountType: 'floor', ceilingMount: 'flush', shape: 'shelf', isPlanar: false, category: category || 'Storage' };
  }
  if (/\b(lamp|lampe|lampadaire|floor\s*lamp)\b/i.test(lower)) {
    return { mountType: 'floor', ceilingMount: 'flush', shape: 'floor_lamp', isPlanar: false, category: category || 'Lighting' };
  }
  if (/\b(wardrobe|armoire|commode|dresser|pax|cabinet|meuble|buffet|sideboard)\b/i.test(lower)) {
    return { mountType: 'floor', ceilingMount: 'flush', shape: 'cabinet', isPlanar: false, category: category || 'Storage' };
  }

  return { mountType: 'floor', ceilingMount: 'flush', shape: 'box', isPlanar: false, category: category || 'Custom' };
}

/**
 * Extracts an 8-digit IKEA article number from an IKEA URL or text string.
 * Supports both URL slugs (...-s19440591/ or ...-10263850/) and dotted codes (102.638.50).
 */
export function extractIkeaArticleNumber(input: string): string | null {
  const dotted = input.match(/\b(\d{3})\.(\d{3})\.(\d{2})\b/);
  if (dotted) return `${dotted[1]}${dotted[2]}${dotted[3]}`;

  const urlSlug = input.match(/[-/]s?(\d{8})(?:\/|\?|#|$)/i);
  if (urlSlug) return urlSlug[1];

  return null;
}

export function formatIkeaArticleNumber(digits: string): string {
  const clean = digits.replace(/\D/g, '');
  if (clean.length !== 8) return clean;
  return `${clean.slice(0, 3)}.${clean.slice(3, 6)}.${clean.slice(6, 8)}`;
}

export function isIkeaUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return /(^|\.)ikea\.com$/i.test(u.hostname);
  } catch {
    return false;
  }
}

export function inferStoreFromUrl(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./i, '').toLowerCase();
    if (host.includes('ikea.')) return 'IKEA';
    if (host.includes('leroymerlin.')) return 'Leroy Merlin';
    if (host.includes('maisonsdumonde.')) return 'Maisons du Monde';
    if (host.includes('laredoute.')) return 'La Redoute';
    if (host.includes('castorama.')) return 'Castorama';
    if (host.includes('alinea.')) return 'Alinéa';
    if (host.includes('habitat.')) return 'Habitat';
    if (host.includes('conforama.')) return 'Conforama';
    if (host.includes('but.fr')) return 'BUT';
    if (host.includes('am-pm.') || host.includes('ampm.')) return 'AM.PM';
    if (host.includes('tikamoon.')) return 'Tikamoon';
    if (host.includes('nvgallery.')) return 'NV Gallery';
    const base = host.split('.')[0];
    return base ? base.charAt(0).toUpperCase() + base.slice(1) : '';
  } catch {
    return '';
  }
}

function toCm(value: number, unit: string): number {
  const u = unit.toLowerCase().trim();
  if (u === 'mm') return Math.round((value / 10) * 10) / 10;
  if (u === 'm') return Math.round(value * 100);
  if (u === 'in' || u === 'inch' || u === '"') return Math.round(value * 2.54);
  return Math.round(value * 10) / 10;
}

function parseNumberStr(raw: string): number {
  // Handle French thousands/decimal formats: "1 299,00" -> 1299, "89,5" -> 89.5
  const cleaned = raw.replace(/\s+/g, '').replace(',', '.');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Only explicitly labelled sizes ("Largeur : 215 cm", "Height 82 cm") and a euro price.
 * Used for text the user pasted themselves; unlabelled "220 x 95 x 82" stays a hint
 * because the order (W×D×H or W×H×D) differs per shop.
 */
export function parseLabelledDimensionsAndPrice(text: string): {
  widthCm?: number;
  depthCm?: number;
  heightCm?: number;
  priceEur?: number;
} {
  const out: { widthCm?: number; depthCm?: number; heightCm?: number; priceEur?: number } = {};
  const read = (re: RegExp) => {
    const m = text.match(re);
    return m ? toCm(parseNumberStr(m[1]), m[2]) : undefined;
  };
  out.widthCm = read(/\b(?:largeur|width)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m)\b/i);
  out.depthCm = read(/\b(?:profondeur|depth)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m)\b/i);
  out.heightCm = read(/\b(?:hauteur|height)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m)\b/i);
  out.priceEur = parseDimensionsAndPriceFromText(text).priceEur;
  return out;
}

export function parseDimensionsAndPriceFromText(text: string): {
  widthCm?: number;
  depthCm?: number;
  heightCm?: number;
  priceEur?: number;
} {
  const result: { widthCm?: number; depthCm?: number; heightCm?: number; priceEur?: number } = {};

  // 1. Named dimensions (French & English)
  const wMatch = text.match(/(?:largeur|width|longueur|length|l\.)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m)\b/i);
  const dMatch = text.match(/(?:profondeur|depth|p\.)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m)\b/i);
  const hMatch = text.match(/(?:hauteur|height|h\.)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m)\b/i);

  if (wMatch) result.widthCm = toCm(parseNumberStr(wMatch[1]), wMatch[2]);
  if (dMatch) result.depthCm = toCm(parseNumberStr(dMatch[1]), dMatch[2]);
  if (hMatch) result.heightCm = toCm(parseNumberStr(hMatch[1]), hMatch[2]);

  // 2. Compact 3-tuple: "220 x 95 x 82 cm" or "L220 x P95 x H82 cm"
  if (!result.widthCm || !result.depthCm || !result.heightCm) {
    const triple = text.match(
      /(?:[lw]\s*)?(\d+(?:[.,]\d+)?)\s*[x×*]\s*(?:[dp]\s*)?(\d+(?:[.,]\d+)?)\s*[x×*]\s*(?:h\s*)?(\d+(?:[.,]\d+)?)\s*(cm|mm|m)\b/i
    );
    if (triple) {
      result.widthCm = result.widthCm ?? toCm(parseNumberStr(triple[1]), triple[4]);
      result.depthCm = result.depthCm ?? toCm(parseNumberStr(triple[2]), triple[4]);
      result.heightCm = result.heightCm ?? toCm(parseNumberStr(triple[3]), triple[4]);
    }
  }

  // 3. Compact 2-tuple (common for rugs/mirrors/art): "200 x 300 cm"
  if (!result.widthCm || !result.depthCm) {
    const pair = text.match(/(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m)\b/i);
    if (pair) {
      result.widthCm = result.widthCm ?? toCm(parseNumberStr(pair[1]), pair[3]);
      result.depthCm = result.depthCm ?? toCm(parseNumberStr(pair[2]), pair[3]);
    }
  }

  // 4. Price in EUR
  const priceMatch =
    text.match(/(\d{1,3}(?:[\s\u00a0]\d{3})*(?:[.,]\d{1,2})?)\s*(?:€|eur\b)/i) ||
    text.match(/(?:€|eur)\s*(\d{1,3}(?:[\s\u00a0]\d{3})*(?:[.,]\d{1,2})?)/i);
  if (priceMatch) {
    const p = parseNumberStr(priceMatch[1]);
    if (p > 0 && p < 500_000) {
      result.priceEur = Math.round(p * 100) / 100;
    }
  }

  return result;
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

export interface HtmlExtractedMeta {
  name?: string;
  store?: string;
  priceEur?: number;
  imageUrl?: string;
  glbUrl?: string;
  widthCm?: number;
  depthCm?: number;
  heightCm?: number;
  description?: string;
  /** Values read from structured data only (JSON-LD, product meta tags). Trusted. */
  structured?: { widthCm?: number; depthCm?: number; heightCm?: number; priceEur?: number };
  /** Values read by regex from title/description text. Hints only, never trusted alone. */
  textHints?: { widthCm?: number; depthCm?: number; heightCm?: number; priceEur?: number };
}

export function extractMetadataFromHtml(html: string, pageUrl: string): HtmlExtractedMeta {
  const out: HtmlExtractedMeta = { store: inferStoreFromUrl(pageUrl) };

  // 1. Parse JSON-LD scripts for schema.org/Product
  const ldRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = ldRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const nodes = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.['@graph'])
          ? parsed['@graph']
          : [parsed];
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        const type = Array.isArray(node['@type']) ? node['@type'].join(' ') : String(node['@type'] ?? '');
        if (!/Product/i.test(type)) continue;

        if (node.name && !out.name) out.name = decodeHtmlEntities(String(node.name));
        if (node.description && !out.description) out.description = decodeHtmlEntities(String(node.description));
        if (node.brand) {
          const bName = typeof node.brand === 'string' ? node.brand : node.brand.name;
          if (bName) out.store = decodeHtmlEntities(String(bName));
        }
        if (node.image && !out.imageUrl) {
          const img = Array.isArray(node.image) ? node.image[0] : node.image;
          const imgStr = typeof img === 'string' ? img : img?.url;
          if (imgStr) out.imageUrl = new URL(imgStr, pageUrl).toString();
        }
        const offers = Array.isArray(node.offers) ? node.offers[0] : node.offers;
        if (offers && offers.price !== undefined && out.priceEur === undefined) {
          const p = parseNumberStr(String(offers.price));
          if (p > 0) out.priceEur = p;
        }
        // IKEA (and others) put the current price in priceSpecification; skip "was" prices.
        if (offers && out.priceEur === undefined && offers.priceSpecification) {
          const specs = (Array.isArray(offers.priceSpecification) ? offers.priceSpecification : [offers.priceSpecification]) as Array<
            Record<string, unknown>
          >;
          const current = specs.find(
            (sp) => sp?.price !== undefined && !/strikethrough|listprice/i.test(String(sp.priceType ?? '')) &&
              (!sp.priceCurrency || sp.priceCurrency === 'EUR'),
          );
          const p = current ? parseNumberStr(String(current.price)) : 0;
          if (p > 0) out.priceEur = p;
        }
        const readQuant = (q: unknown): number | undefined => {
          if (q == null) return undefined;
          if (typeof q === 'number') return q;
          if (typeof q === 'string') {
            const m = q.match(/(\d+(?:[.,]\d+)?)\s*(cm|mm|m)?/i);
            return m ? toCm(parseNumberStr(m[1]), m[2] || 'cm') : undefined;
          }
          if (typeof q === 'object' && 'value' in (q as Record<string, unknown>)) {
            const obj = q as { value?: unknown; unitCode?: string; unitText?: string };
            const val = parseNumberStr(String(obj.value ?? ''));
            if (!val) return undefined;
            const unit = obj.unitText || (obj.unitCode === 'MMT' ? 'mm' : obj.unitCode === 'MTR' ? 'm' : 'cm');
            return toCm(val, unit);
          }
          return undefined;
        };
        out.widthCm = out.widthCm ?? readQuant(node.width);
        out.depthCm = out.depthCm ?? readQuant(node.depth);
        out.heightCm = out.heightCm ?? readQuant(node.height);

        // additionalProperty: [{ name: "Largeur (en cm)", value: "120" }] (Leroy Merlin and others).
        // Only overall sizes with an explicit unit; "Largeur tiroir", "Hauteur d'assise"… never match.
        const props = Array.isArray(node.additionalProperty) ? (node.additionalProperty as Array<Record<string, unknown>>) : [];
        for (const prop of props) {
          const pname = String(prop?.name ?? '').trim();
          const m = pname.match(
            /^(largeur|width|profondeur|depth|hauteur|height)(?:\s+(?:totale|hors tout|overall|total))?\s*(?:\((?:en\s+)?(cm|mm|m)\))?$/i,
          );
          if (!m) continue;
          const unit = (m[2] || String(prop.unitText ?? '') || (prop.unitCode === 'CMT' ? 'cm' : prop.unitCode === 'MMT' ? 'mm' : prop.unitCode === 'MTR' ? 'm' : '')).toLowerCase();
          if (!/^(cm|mm|m)$/.test(unit)) continue;
          const val = parseNumberStr(String(prop.value ?? ''));
          if (!(val > 0)) continue;
          const cm = toCm(val, unit);
          const key = m[1].toLowerCase();
          if (/^(largeur|width)$/.test(key)) out.widthCm = out.widthCm ?? cm;
          else if (/^(profondeur|depth)$/.test(key)) out.depthCm = out.depthCm ?? cm;
          else out.heightCm = out.heightCm ?? cm;
        }
      }
    } catch {
      // ignore malformed JSON-LD blocks
    }
  }

  // 2. OpenGraph / meta fallbacks
  const readMeta = (prop: string): string | undefined => {
    const r1 = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i');
    const r2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, 'i');
    const m = html.match(r1) || html.match(r2);
    return m ? decodeHtmlEntities(m[1]) : undefined;
  };

  if (!out.name) {
    out.name = readMeta('og:title') || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim();
    if (out.name) out.name = decodeHtmlEntities(out.name).replace(/\s*[-|–]\s*(IKEA|Leroy Merlin|Maisons du Monde).*$/i, '').trim();
  }
  if (!out.imageUrl) {
    const ogImg = readMeta('og:image');
    if (ogImg) {
      try {
        out.imageUrl = new URL(ogImg, pageUrl).toString();
      } catch {
        // ignore
      }
    }
  }
  if (!out.description) {
    out.description = readMeta('og:description') || readMeta('description');
  }
  if (out.priceEur === undefined) {
    const metaPrice = readMeta('product:price:amount') || readMeta('og:price:amount');
    if (metaPrice) {
      const p = parseNumberStr(metaPrice);
      if (p > 0) out.priceEur = p;
    }
  }

  out.structured = {
    widthCm: out.widthCm,
    depthCm: out.depthCm,
    heightCm: out.heightCm,
    priceEur: out.priceEur,
  };

  // 3. Look for direct .glb URLs embedded in HTML (common on IKEA AR/3D pages)
  const glbMatch = html.match(/https?:\/\/[^"'\\\s<>]+\.glb(?:\?[^"'\\\s<>]*)?/i);
  if (glbMatch) {
    out.glbUrl = glbMatch[0].replace(/\\u002F/g, '/');
  }

  // 4. Text-based dimension & price extraction from title + description
  const textScan = `${out.name ?? ''}\n${out.description ?? ''}`;
  const parsed = parseDimensionsAndPriceFromText(textScan);
  out.textHints = parsed;
  out.widthCm = out.widthCm ?? parsed.widthCm;
  out.depthCm = out.depthCm ?? parsed.depthCm;
  out.heightCm = out.heightCm ?? parsed.heightCm;
  out.priceEur = out.priceEur ?? parsed.priceEur;

  return out;
}

/**
 * Optional OpenRouter extraction for missing WxDxH cm, price, or product title.
 * Runs when configured in Super Admin settings or server .env.
 */
export async function extractWithOpenRouter(
  rawText: string,
  productUrl = '',
  creds?: { apiKey?: string; model?: string }
): Promise<Partial<ImportDraft> | null> {
  const apiKey = (creds?.apiKey ?? process.env.OPENROUTER_API_KEY ?? '').trim();
  if (!apiKey || !rawText.trim()) return null;

  const model = (creds?.model ?? process.env.OPENROUTER_MODEL ?? '').trim() || 'anthropic/claude-haiku-5.5';
  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(12_000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.PUBLIC_ORIGIN || 'http://localhost:3000',
        'X-Title': 'La Poterie 3D Importer',
      },
      body: JSON.stringify({
        model,
        // Omit temperature: modern reasoning models (GPT-6, Claude 4.7+/5, Bedrock) reject temperature:0 with HTTP 400
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'Extract furniture product metadata as JSON with keys: name (string), store (string), widthCm (number|null), depthCm (number|null), heightCm (number|null), priceEur (number|null), category (Seating|Tables|Bedroom|Storage|Kitchen|Decor|Lighting|Custom). Convert mm/m/in to cm. Return ONLY valid JSON.',
          },
          {
            role: 'user',
            content: `URL: ${productUrl}\nText:\n${rawText.slice(0, 4000)}`,
          },
        ],
      }),
    });

    if (!res.ok) return null;
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) return null;
    const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const data = JSON.parse(cleaned) as Record<string, unknown>;
    return {
      name: typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 80) : undefined,
      store: typeof data.store === 'string' && data.store.trim() ? data.store.trim().slice(0, 60) : undefined,
      widthCm: typeof data.widthCm === 'number' && data.widthCm > 0 ? Math.round(data.widthCm) : undefined,
      depthCm: typeof data.depthCm === 'number' && data.depthCm > 0 ? Math.round(data.depthCm) : undefined,
      heightCm: typeof data.heightCm === 'number' && data.heightCm > 0 ? Math.round(data.heightCm) : undefined,
      priceEur: typeof data.priceEur === 'number' && data.priceEur >= 0 ? Math.round(data.priceEur * 100) / 100 : undefined,
      category: typeof data.category === 'string' ? data.category.trim() : undefined,
    };
  } catch {
    return null;
  }
}

export interface IkeaLocale {
  cc: string;
  lg: string;
}

const DEFAULT_IKEA_LOCALE: IkeaLocale = { cc: 'fr', lg: 'fr' };

/** Reads the market/language from an IKEA product URL (e.g. /fr/fr/p/...). Defaults to fr/fr. */
export function extractIkeaLocale(input: string): IkeaLocale {
  const m = input.match(/ikea\.com\/([a-z]{2})\/([a-z]{2})(?:\/|$)/i);
  return m ? { cc: m[1].toLowerCase(), lg: m[2].toLowerCase() } : DEFAULT_IKEA_LOCALE;
}

/** "…/p/billy-bibliotheque-blanc-00263850/" → "Billy Bibliotheque Blanc" (used when the page is bot-blocked). */
export function nameFromIkeaSlug(input: string): string | undefined {
  const m = input.match(/\/p\/([a-z0-9-]+?)-s?\d{8}(?:\/|\?|#|$)/i);
  if (!m) return undefined;
  const words = decodeURIComponent(m[1]).split('-').filter(Boolean);
  if (!words.length) return undefined;
  return words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
    .slice(0, 80);
}

const IKEA_HOST_RE = /^([a-z0-9-]+\.)*ikea\.(com|net)$/i;
const GLB_MAGIC = 0x46546c67;

function isIkeaAssetUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && IKEA_HOST_RE.test(u.hostname);
  } catch {
    return false;
  }
}

/** Picks the best .glb URL from IKEA's public Rotera resources JSON, preferring this market. */
function pickRoteraModelUrl(data: unknown, cc: string): string | null {
  type RoteraModel = { url?: unknown; markets?: unknown };
  const root = (data ?? {}) as { models?: unknown; variations?: unknown };
  const collect = (list: unknown): RoteraModel[] => (Array.isArray(list) ? (list as RoteraModel[]) : []);
  const models = [
    ...collect(root.models),
    ...(Array.isArray(root.variations)
      ? (root.variations as Array<{ models?: unknown }>).flatMap((v) => collect(v?.models))
      : []),
  ].filter((m) => typeof m?.url === 'string' && /\.glb(\?|$)/i.test(m.url as string) && isIkeaAssetUrl(m.url as string));
  if (!models.length) return null;
  const market = cc.toUpperCase();
  const local = models.find((m) => Array.isArray(m.markets) && (m.markets as unknown[]).includes(market));
  return String((local ?? models[0]).url);
}

/**
 * Downloads IKEA's official 3D model for an article (same source as the "View in 3D" viewer and
 * the IKEA-3D-Model-Download-Button userscript), then decodes Draco/WebP and sanitizes it.
 * Candidate order: public Rotera resources JSON → static "-mini.glb" → Rotera model API.
 * Metadata (name/price/image) is left to the product page; this only returns the model.
 */
export async function tryFetchIkeaOfficialGlb(
  articleNumber: string,
  uploadPaths: UploadPaths,
  fetchOpts: SafeFetchOptions = {},
  locale: IkeaLocale = DEFAULT_IKEA_LOCALE,
  /** Backup fetch (e.g. Bright Data) used when IKEA blocks our server. Returns the body or null. */
  fallbackFetch?: (url: string, maxBytes: number) => Promise<Buffer | null>
): Promise<{
  modelUrl: string;
  boundsM?: { width: number; height: number; depth: number };
  name?: string;
  priceEur?: number;
  imageUrl?: string;
} | null> {
  const clean = articleNumber.replace(/\D/g, '');
  if (clean.length !== 8) return null;
  const cc = /^[a-z]{2}$/.test(locale.cc) ? locale.cc : DEFAULT_IKEA_LOCALE.cc;
  const lg = /^[a-z]{2}$/.test(locale.lg) ? locale.lg : DEFAULT_IKEA_LOCALE.lg;

  /** Direct fetch first; on a block (non-200 or network error) try the backup fetch. */
  const fetchBytes = async (url: string, maxBytes: number, timeoutMs: number): Promise<Buffer | null> => {
    try {
      const res = await safeFetch(url, { ...fetchOpts, timeoutMs, maxBytes });
      if (res.status === 200) return res.body;
      if (res.status === 404) return null; // genuinely missing: no point paying for a retry
    } catch (err) {
      if (!fallbackFetch) throw err;
    }
    return fallbackFetch ? fallbackFetch(url, maxBytes) : null;
  };

  const fetchJson = async (url: string): Promise<unknown> => {
    const body = await fetchBytes(url, 2 * 1024 * 1024, 8000);
    return body ? (JSON.parse(body.toString('utf8')) as unknown) : null;
  };

  const resolvers: Array<() => Promise<string | null>> = [
    async () => pickRoteraModelUrl(await fetchJson(`https://www.ikea.com/global/assets/rotera/resources/${clean}.json`), cc),
    async () => `https://web-api.ikea.com/${cc}/${lg}/rotera/static/models/${clean}-mini.glb`,
    async () => {
      const data = (await fetchJson(`https://web-api.ikea.com/${cc}/${lg}/rotera/data/model/${clean}/`)) as {
        modelUrl?: unknown;
      } | null;
      return typeof data?.modelUrl === 'string' && isIkeaAssetUrl(data.modelUrl) ? data.modelUrl : null;
    },
  ];

  const tried = new Set<string>();
  for (const resolve of resolvers) {
    try {
      const glbUrl = await resolve();
      if (!glbUrl || tried.has(glbUrl)) continue;
      tried.add(glbUrl);

      const body = await fetchBytes(glbUrl, 25 * 1024 * 1024, 15_000);
      if (!body || body.byteLength < 20 || body.readUInt32LE(0) !== GLB_MAGIC) continue;

      const sanitized = await sanitizeAndOptimizeGlb(body, uploadPaths.modelsDir);
      return { modelUrl: sanitized.modelUrl, boundsM: sanitized.boundsM };
    } catch (err) {
      // Best-effort: 404 (no 3D model), Akamai block or a broken file falls through to the next candidate
      console.warn(`[ikea-glb] ${clean}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return null;
}

/**
 * Extracts text from an uploaded IKEA Kitchen Planner PDF buffer using unpdf.
 */
export async function extractTextFromPdfBuffer(pdfBytes: Uint8Array): Promise<string> {
  const { text } = await extractText(pdfBytes, { mergePages: true });
  return typeof text === 'string' ? text : Array.isArray(text) ? (text as string[]).join('\n') : '';
}

/**
 * Parses an IKEA Kitchen Planner exported PDF text or pasted article list into
 * structured items (article number, name, quantity, unit price, inferred size).
 */
export function parseIkeaKitchenList(rawText: string): BulkParsedItem[] {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const byArticle = new Map<string, BulkParsedItem>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const artMatch = line.match(/\b(\d{3})\.(\d{3})\.(\d{2})\b/) || line.match(/\b([0-9]{8})\b/);
    if (!artMatch) continue;

    const rawDigits = artMatch.length === 4 ? `${artMatch[1]}${artMatch[2]}${artMatch[3]}` : artMatch[1];
    // Avoid matching years/timestamps or phone numbers starting with 00/2026
    if (/^(19|20)\d{6}$/.test(rawDigits)) continue;

    const articleNumber = formatIkeaArticleNumber(rawDigits);
    // Combine surrounding context (previous line often has product title in IKEA PDFs)
    const prevLine = i > 0 && !/\b\d{3}\.\d{3}\.\d{2}\b/.test(lines[i - 1]) ? lines[i - 1] : '';
    const nextLine = i + 1 < lines.length && !/\b\d{3}\.\d{3}\.\d{2}\b/.test(lines[i + 1]) ? lines[i + 1] : '';
    const context = `${prevLine} ${line} ${nextLine}`;

    // Quantity detection: "2 x", "x 2", "Qté 2", "Qty: 2", or standalone small int before price
    let quantity = 1;
    const qtyMatch =
      line.match(/(?:qt[eé]|qty|quantit[eé])\s*[:=]?\s*(\d{1,2})\b/i) ||
      line.match(/\b(\d{1,2})\s*[x×]\b/i) ||
      line.match(/\b[x×]\s*(\d{1,2})\b/i);
    if (qtyMatch) {
      quantity = Math.max(1, Math.min(99, Number(qtyMatch[1])));
    }

    // Price detection on current line (or next line if current has none)
    const lineParsed = parseDimensionsAndPriceFromText(line);
    const ctxParsed = parseDimensionsAndPriceFromText(context);
    const totalOrUnitPrice = lineParsed.priceEur ?? ctxParsed.priceEur ?? 0;
    const unitPriceEur =
      quantity > 1 && line.match(/total/i)
        ? Math.round((totalOrUnitPrice / quantity) * 100) / 100
        : totalOrUnitPrice;

    // Derive clean item name by stripping article code, price, and qty markers
    const candidateName = (
      line
        .replace(/\b\d{3}\.\d{3}\.\d{2}\b/g, '')
        .replace(/\b\d{8}\b/g, '')
        .replace(/(\d{1,3}(?:[\s\u00a0]\d{3})*(?:[.,]\d{1,2})?)\s*(?:€|eur\b)/gi, '')
        .replace(/(?:qt[eé]|qty|quantit[eé])\s*[:=]?\s*\d{1,2}\b/gi, '')
        .replace(/\b\d{1,2}\s*[x×]\b|\b[x×]\s*\d{1,2}\b/gi, '')
        .replace(/[|•·–—-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || prevLine.slice(0, 70).trim()
    ).slice(0, 80);

    const name = candidateName.length >= 3 ? candidateName : `IKEA ${articleNumber}`;
    const inferred = inferMountAndShape(name, 'Kitchen');

    // Sensible IKEA METOD defaults if dimensions not printed on the line
    const widthCm = ctxParsed.widthCm ?? 60;
    const depthCm = ctxParsed.depthCm ?? (inferred.mountType === 'wall' ? 37 : 60);
    const heightCm = ctxParsed.heightCm ?? (inferred.mountType === 'wall' ? 80 : 88);

    const existing = byArticle.get(articleNumber);
    if (existing) {
      existing.quantity += quantity;
    } else {
      byArticle.set(articleNumber, {
        articleNumber,
        name,
        quantity,
        unitPriceEur,
        category: inferred.category,
        mountType: inferred.mountType,
        shape: inferred.shape,
        widthCm,
        depthCm,
        heightCm,
        productUrl: `https://www.ikea.com/fr/fr/search/?q=${encodeURIComponent(articleNumber)}`,
      });
    }
  }

  return Array.from(byArticle.values());
}

export function buildDraftFromMeta(
  meta: HtmlExtractedMeta,
  productUrl: string,
  source: ImportDraft['source'],
  extras: {
    modelUrl?: string;
    localImageUrl?: string;
    articleNumber?: string;
    notes?: string;
    boundsM?: { width: number; height: number; depth: number };
    /** Use the GLB's own bounds over page-scraped dims (official manufacturer models are true scale). */
    preferBounds?: boolean;
  } = {}
): ImportDraft {
  const name = (meta.name || 'Imported Item').trim().slice(0, 80);
  const inferred = inferMountAndShape(name);

  const b = extras.boundsM;
  const boundsSane = !!b && [b.width, b.height, b.depth].every((v) => v > 0.02 && v < 10);
  const fromBounds = (v: number | undefined, fallback: number) =>
    extras.preferBounds && boundsSane && v ? Math.round(v * 100) : fallback;
  let widthCm = fromBounds(b?.width, meta.widthCm ?? (b ? Math.round(b.width * 100) : 100));
  let depthCm = fromBounds(b?.depth, meta.depthCm ?? (b ? Math.round(b.depth * 100) : 60));
  let heightCm = fromBounds(b?.height, meta.heightCm ?? (b ? Math.round(b.height * 100) : 80));

  if (inferred.isPlanar && inferred.mountType === 'floor') {
    heightCm = Math.min(heightCm, 3);
  }
  if (inferred.isPlanar && inferred.mountType === 'wall') {
    depthCm = Math.min(depthCm, 5);
  }

  return {
    name,
    category: inferred.category,
    store: (meta.store || inferStoreFromUrl(productUrl)).slice(0, 60),
    mountType: inferred.mountType,
    ceilingMount: inferred.ceilingMount,
    defaultDropCm: inferred.ceilingMount === 'pendant' ? 90 : 0,
    widthCm: Math.max(5, Math.min(1000, Math.round(widthCm))),
    depthCm: Math.max(1, Math.min(1000, Math.round(depthCm))),
    heightCm: Math.max(1, Math.min(500, Math.round(heightCm))),
    priceEur: Math.max(0, Math.round((meta.priceEur ?? 0) * 100) / 100),
    color: '#c9b8a3',
    shape: inferred.shape,
    isPlanar: inferred.isPlanar,
    imageUrl: extras.localImageUrl ?? '',
    productUrl,
    modelUrl: inferred.isPlanar ? '' : extras.modelUrl ?? '',
    modelRotationY: 0,
    articleNumber: extras.articleNumber,
    source,
    notes: extras.notes,
  };
}
