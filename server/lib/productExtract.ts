/**
 * Cross-checked product extraction for link import.
 *
 * Order of trust (see DECISIONS.md 2026-12-16):
 *   1. Official manufacturer 3D model bounds (IKEA Rotera GLB) — true scale.
 *   2. Structured page data (schema.org JSON-LD width/depth/height).
 *   3. Two independent LLMs (different vendors) read the page text. A value is accepted
 *      only when both return it AND each quotes page text that contains the number.
 *   Anything else becomes ONE plain-language question to the user. Nothing is estimated.
 */

export type DimField = 'widthCm' | 'depthCm' | 'heightCm';
export type CheckedField = DimField | 'priceEur';

export const DIM_FIELDS: readonly DimField[] = ['widthCm', 'depthCm', 'heightCm'];

export type VerdictSource = '3d-model' | 'page-data' | 'ai-agree' | 'user' | 'none';

export interface FieldVerdict {
  status: 'confirmed' | 'ask';
  value: number | null;
  source: VerdictSource;
  /** Distinct values seen (AI answers, text parse), shown as one-tap answers. */
  candidates: number[];
  /** Internal reason, for logs and the eval report. Not shown to users. */
  reason?: string;
}

export interface ImportQuestion {
  field: DimField;
  prompt: string;
  options: number[];
}

export interface ModelExtraction {
  model: string;
  ok: boolean;
  error?: string;
  name: string | null;
  values: Record<CheckedField, number | null>;
  /** Values the model gave but whose quoted evidence was not found on the page. */
  rejected: Partial<Record<CheckedField, number>>;
}

export interface ImportChecks {
  fields: Record<CheckedField, FieldVerdict>;
  questions: ImportQuestion[];
  models: Array<{ model: string; ok: boolean; error?: string }>;
  notes: string[];
}

// ─── Page text ──────────────────────────────────────────────────────────────

const DIM_KEYWORD_RE =
  /dimension|mesure|taille|largeur|profondeur|hauteur|longueur|diam[eè]tre|width|depth|height|length|diameter|\b[LPHlph]\s*[:.]?\s*\d|\d\s*(?:cm|mm)\b|\d\s*[x×]\s*\d/i;

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;|&#160;| /g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&times;|&#215;/g, '×')
    .replace(/&eacute;/g, 'é')
    .replace(/&egrave;/g, 'è')
    .replace(/&agrave;/g, 'à');
}

/**
 * Turns product HTML into compact text for the LLMs: JSON-LD first (often holds specs),
 * then the visible text, with dimension-heavy passages kept when the page is long.
 */
export function pageTextForExtraction(html: string, maxChars = 14_000): string {
  const ld: string[] = [];
  const ldRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = ldRe.exec(html)) !== null) {
    try {
      ld.push(JSON.stringify(JSON.parse(m[1].trim())));
    } catch {
      // ignore malformed JSON-LD
    }
  }

  const visible = decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h\d|\/dt|\/dd|\/th|\/td)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const ldText = ld.join('\n').slice(0, 4000);
  const budget = Math.max(2000, maxChars - ldText.length);
  const full = visible.join('\n');
  if (full.length <= budget) return `${ldText}\n${full}`.trim();

  // Long page: keep the top (title, price) and every line near a dimension keyword.
  const keep = new Set<number>();
  for (let i = 0; i < Math.min(visible.length, 40); i++) keep.add(i);
  visible.forEach((line, i) => {
    if (DIM_KEYWORD_RE.test(line)) for (let j = i - 2; j <= i + 3; j++) if (j >= 0 && j < visible.length) keep.add(j);
  });
  const out: string[] = [];
  let used = 0;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (used + visible[i].length + 1 > budget) break;
    out.push(visible[i]);
    used += visible[i].length + 1;
  }
  return `${ldText}\n${out.join('\n')}`.trim();
}

// ─── Evidence check ─────────────────────────────────────────────────────────

export function normalizeForMatch(s: string): string {
  return decodeEntities(s).toLowerCase().replace(/[ -​ ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function numbersIn(s: string): number[] {
  const out: number[] = [];
  const re = /\d+(?:[.,]\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    const n = Number(m[0].replace(',', '.'));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/**
 * True when the quoted evidence is on the page and states the value (in cm, mm, m or inches).
 * This stops a model from inventing a number: it must point at the text it read.
 */
export function evidenceSupports(evidence: string | null, valueCm: number, normalizedPage: string): boolean {
  if (!evidence || !Number.isFinite(valueCm)) return false;
  const ev = normalizeForMatch(evidence);
  if (ev.length < 2 || !normalizedPage.includes(ev)) return false;
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.05, Math.abs(b) * 0.001);
  return numbersIn(ev).some(
    (n) => near(n, valueCm) || near(n / 10, valueCm) || near(n * 100, valueCm) || near(n * 2.54, valueCm),
  );
}

// ─── LLM call ───────────────────────────────────────────────────────────────

export const EXTRACTION_SYSTEM_PROMPT = [
  'You read ONE product web page and extract the physical size and price of that exact product.',
  'Rules:',
  '- Return null for any value the page does not state for this exact product. Never estimate.',
  '- Never use typical sizes, never compute a value from other values, never use your own knowledge.',
  '- Ignore package/box/parcel sizes, delivery sizes, seat height, and sizes of other products or variants you are not sure belong to this product.',
  '- If the page lists several sizes and it is not clear which one is this product, return null.',
  '- widthCm = side to side seen from the front (largeur, L, longueur of a sofa/table/bed).',
  '- depthCm = front to back (profondeur, P). heightCm = floor to top (hauteur, H).',
  '- For round products, set diameterCm and leave width/depth null unless they are stated.',
  '- Convert mm, m and inches to cm. priceEur = current selling price in euros, or null.',
  '- For every number, copy the exact short text from the page that states it (max 80 characters) into the matching *Evidence field. Copy it character for character. If there is no such text, the number must be null.',
].join('\n');

const numOrNull = { type: ['number', 'null'] };
const strOrNull = { type: ['string', 'null'] };

export const EXTRACTION_JSON_SCHEMA = {
  name: 'product_size',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'name',
      'widthCm', 'widthEvidence',
      'depthCm', 'depthEvidence',
      'heightCm', 'heightEvidence',
      'diameterCm', 'diameterEvidence',
      'priceEur', 'priceEvidence',
    ],
    properties: {
      name: strOrNull,
      widthCm: numOrNull, widthEvidence: strOrNull,
      depthCm: numOrNull, depthEvidence: strOrNull,
      heightCm: numOrNull, heightEvidence: strOrNull,
      diameterCm: numOrNull, diameterEvidence: strOrNull,
      priceEur: numOrNull, priceEvidence: strOrNull,
    },
  },
} as const;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

function emptyValues(): Record<CheckedField, number | null> {
  return { widthCm: null, depthCm: null, heightCm: null, priceEur: null };
}

/** Parses a model's JSON answer and keeps only numbers whose evidence is on the page. */
export function verifyModelAnswer(
  model: string,
  data: Record<string, unknown>,
  pageText: string,
): ModelExtraction {
  const page = normalizeForMatch(pageText);
  const values = emptyValues();
  const rejected: ModelExtraction['rejected'] = {};
  const read = (key: string): number | null => {
    const v = data[key];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v * 10) / 10 : null;
  };
  const ev = (key: string): string | null => (typeof data[key] === 'string' ? (data[key] as string) : null);

  const check = (field: CheckedField, valueKey: string, evKey: string) => {
    const v = read(valueKey);
    if (v === null) return;
    if (field === 'priceEur') {
      // Prices: evidence must contain the number itself (no unit conversion).
      const e = ev(evKey);
      const ok =
        !!e && page.includes(normalizeForMatch(e)) && numbersIn(e.replace(/\s/g, '')).some((n) => Math.abs(n - v) < 0.01);
      if (ok) values.priceEur = Math.round(v * 100) / 100;
      else rejected.priceEur = v;
      return;
    }
    if (evidenceSupports(ev(evKey), v, page)) values[field] = v;
    else rejected[field] = v;
  };
  check('widthCm', 'widthCm', 'widthEvidence');
  check('depthCm', 'depthCm', 'depthEvidence');
  check('heightCm', 'heightCm', 'heightEvidence');
  check('priceEur', 'priceEur', 'priceEvidence');

  const dia = read('diameterCm');
  if (dia !== null) {
    if (evidenceSupports(ev('diameterEvidence'), dia, page)) {
      values.widthCm ??= dia;
      values.depthCm ??= dia;
    } else {
      rejected.widthCm ??= dia;
    }
  }

  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 80) : null;
  return { model, ok: true, name, values, rejected };
}

export async function extractWithModel(
  model: string,
  pageText: string,
  productUrl: string,
  apiKey: string,
  fetchImpl: FetchLike = fetch,
  timeoutMs = 35_000,
): Promise<ModelExtraction> {
  const fail = (error: string): ModelExtraction => ({
    model, ok: false, error, name: null, values: emptyValues(), rejected: {},
  });
  try {
    const res = await fetchImpl('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.PUBLIC_ORIGIN || 'http://localhost:3000',
        'X-Title': 'La Poterie 3D Importer',
      },
      body: JSON.stringify({
        model,
        // No temperature: reasoning models reject it. Low effort is enough to read a spec table.
        reasoning: { effort: 'low' },
        max_tokens: 4000,
        response_format: { type: 'json_schema', json_schema: EXTRACTION_JSON_SCHEMA },
        // Only route to providers that honour the JSON schema.
        provider: { require_parameters: true },
        messages: [
          { role: 'system', content: EXTRACTION_SYSTEM_PROMPT },
          { role: 'user', content: `URL: ${productUrl}\n\nPAGE TEXT:\n${pageText}` },
        ],
      }),
    });
    if (!res.ok) return fail(`HTTP ${res.status}`);
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = json.choices?.[0]?.message?.content;
    if (!content) return fail('empty answer');
    const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    return verifyModelAnswer(model, JSON.parse(cleaned) as Record<string, unknown>, pageText);
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

// ─── Cross-check & sanity ───────────────────────────────────────────────────

export function valuesAgree(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(0.5, Math.max(a, b) * 0.01);
}

function distinct(values: Array<number | null | undefined>): number[] {
  const out: number[] = [];
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue;
    if (!out.some((o) => valuesAgree(o, v))) out.push(Math.round(v * 10) / 10);
  }
  return out;
}

interface Range { min: number; max: number }
type ShapeRanges = Partial<Record<DimField, Range>>;

/** Plausible real-world sizes (cm). Outside → ask, never auto-correct. */
const SHAPE_RANGES: Record<string, ShapeRanges> = {
  chair: { widthCm: { min: 30, max: 120 }, depthCm: { min: 30, max: 130 }, heightCm: { min: 40, max: 140 } },
  sofa: { widthCm: { min: 60, max: 450 }, depthCm: { min: 50, max: 300 }, heightCm: { min: 40, max: 130 } },
  table: { widthCm: { min: 30, max: 400 }, depthCm: { min: 30, max: 200 }, heightCm: { min: 25, max: 120 } },
  bed: { widthCm: { min: 60, max: 240 }, depthCm: { min: 150, max: 260 }, heightCm: { min: 15, max: 220 } },
  shelf: { widthCm: { min: 10, max: 400 }, depthCm: { min: 10, max: 80 }, heightCm: { min: 10, max: 280 } },
  cabinet: { widthCm: { min: 10, max: 500 }, depthCm: { min: 10, max: 100 }, heightCm: { min: 10, max: 280 } },
  kitchen_base: { widthCm: { min: 10, max: 400 }, depthCm: { min: 10, max: 120 }, heightCm: { min: 10, max: 260 } },
  floor_lamp: { heightCm: { min: 30, max: 260 } },
};
const DEFAULT_RANGE: Range = { min: 1, max: 1000 };
const DEFAULT_HEIGHT_RANGE: Range = { min: 0.2, max: 450 };

/** Shapes where the front is the long side: depth > width usually means W and D were swapped. */
const WIDE_FRONT_SHAPES = new Set(['sofa', 'shelf', 'cabinet', 'kitchen_base']);

export interface CrossCheckInput {
  shape: string;
  isPlanar: boolean;
  /** Official 3D model bounds in cm (already true scale). */
  modelBoundsCm?: Partial<Record<DimField, number>>;
  /** schema.org JSON-LD values in cm/EUR. */
  pageData: Partial<Record<CheckedField, number>>;
  /** Regex parse of title/description; a hint only, never confirms on its own. */
  textHints: Partial<Record<CheckedField, number>>;
  /** Model answers. Empty when no OpenRouter key. */
  ai: ModelExtraction[];
}

const QUESTION_TEXT: Record<DimField, string> = {
  widthCm: 'How wide is it, from side to side?',
  depthCm: 'How deep is it, from front to back?',
  heightCm: 'How tall is it?',
};

export function crossCheck(input: CrossCheckInput): ImportChecks {
  const notes: string[] = [];
  const ok = input.ai.filter((a) => a.ok);
  const fields = {} as Record<CheckedField, FieldVerdict>;

  for (const f of [...DIM_FIELDS, 'priceEur'] as CheckedField[]) {
    const bound = f !== 'priceEur' ? input.modelBoundsCm?.[f as DimField] : undefined;
    const page = input.pageData[f];
    const aiVals = ok.map((a) => a.values[f]);
    // Values whose quote was not on the page are never offered: they may be invented.
    const candidates = distinct([...aiVals, page, input.textHints[f]]);

    if (bound && bound > 0) {
      fields[f] = { status: 'confirmed', value: Math.round(bound), source: '3d-model', candidates };
      if (page && !valuesAgree(page, bound) && Math.abs(page - bound) > 3) {
        notes.push(`${f}: page says ${page} cm, official 3D model is ${Math.round(bound)} cm; using the model.`);
      }
      continue;
    }
    if (page && page > 0) {
      fields[f] = { status: 'confirmed', value: page, source: 'page-data', candidates };
      continue;
    }
    // AI: need two successful models that both found the value and agree.
    const [a, b] = ok;
    const va = a?.values[f] ?? null;
    const vb = b?.values[f] ?? null;
    if (ok.length >= 2 && va !== null && vb !== null && valuesAgree(va, vb)) {
      fields[f] = { status: 'confirmed', value: Math.round(va * 10) / 10, source: 'ai-agree', candidates };
      continue;
    }
    const reason =
      ok.length < 2
        ? input.ai.length === 0
          ? 'no AI configured'
          : 'one model failed'
        : va === null && vb === null
          ? 'not on page'
          : va !== null && vb !== null
            ? `models disagree (${va} vs ${vb})`
            : 'only one model found it';
    fields[f] = { status: 'ask', value: null, source: 'none', candidates, reason };
  }

  // Planar items: a rug has no meaningful height, a painting no meaningful depth.
  if (input.isPlanar) {
    for (const f of ['heightCm', 'depthCm'] as DimField[]) {
      if (fields[f].status === 'ask' && fields.widthCm.status === 'confirmed') {
        const other = f === 'heightCm' ? fields.depthCm : fields.heightCm;
        if (other.status === 'confirmed') {
          fields[f] = { status: 'confirmed', value: f === 'heightCm' ? 1 : 3, source: 'none', candidates: [], reason: 'planar' };
        }
      }
    }
  }

  // Sanity: implausible sizes → ask (offer the value and the mm→cm reading).
  const ranges = SHAPE_RANGES[input.shape] ?? {};
  for (const f of DIM_FIELDS) {
    const v = fields[f];
    // Official manufacturer models are true scale; the ranges are only a guard for read-off values.
    if (v.status !== 'confirmed' || v.value === null || v.reason === 'planar' || v.source === '3d-model') continue;
    const r = ranges[f] ?? (f === 'heightCm' ? DEFAULT_HEIGHT_RANGE : DEFAULT_RANGE);
    if (v.value < r.min || v.value > r.max) {
      const tenth = Math.round(v.value) / 10;
      fields[f] = {
        status: 'ask',
        value: null,
        source: 'none',
        candidates: distinct([tenth >= r.min && tenth <= r.max ? tenth : null, v.value, ...v.candidates]),
        reason: `implausible for ${input.shape || 'item'} (${v.value} cm, expected ${r.min}–${r.max})`,
      };
    }
  }

  // W/D swap: only when neither came from the official 3D model.
  const w = fields.widthCm;
  const d = fields.depthCm;
  if (
    WIDE_FRONT_SHAPES.has(input.shape) &&
    w.status === 'confirmed' && d.status === 'confirmed' &&
    w.source !== '3d-model' && d.source !== '3d-model' &&
    w.value !== null && d.value !== null && d.value > w.value * 1.25
  ) {
    const pair = distinct([w.value, d.value]);
    fields.widthCm = { ...w, status: 'ask', value: null, source: 'none', candidates: pair, reason: 'width/depth look swapped' };
    fields.depthCm = { ...d, status: 'ask', value: null, source: 'none', candidates: [...pair].reverse(), reason: 'width/depth look swapped' };
  }

  // Price is never asked: unknown price stays empty (0) on the shopping list.
  if (fields.priceEur.status === 'ask') {
    notes.push(`price not confirmed (${fields.priceEur.reason})`);
  }

  const questions: ImportQuestion[] = DIM_FIELDS.filter((f) => fields[f].status === 'ask').map((f) => ({
    field: f,
    prompt: QUESTION_TEXT[f],
    options: fields[f].candidates.slice(0, 3),
  }));

  return {
    fields,
    questions,
    models: input.ai.map((a) => ({ model: a.model, ok: a.ok, ...(a.error ? { error: a.error } : {}) })),
    notes,
  };
}

/** Picks the two models: the admin's choice plus an independent second model from another vendor. */
export function pickModelPair(primary: string, defaults: { primary: string; check: string }): [string, string] {
  const p = primary.trim() || defaults.primary;
  const vendor = (id: string) => id.split('/')[0];
  let check = defaults.check;
  if (check === p || vendor(check) === vendor(p)) {
    check = vendor(defaults.primary) !== vendor(p) ? defaults.primary : defaults.check;
  }
  if (check === p) check = defaults.primary === p ? defaults.check : defaults.primary;
  return [p, check];
}
