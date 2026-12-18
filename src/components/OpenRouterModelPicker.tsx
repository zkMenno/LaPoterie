import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, RefreshCw, Search, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import type { OpenRouterModelOption } from '../types';

interface RecommendedModel {
  id: string;
  name: string;
  badge: string;
  note: string;
  fallbackPromptPerM: number;
  fallbackCompletionPerM: number;
}

// Verified against OpenRouter /api/v1/models on 2026-12-16 (all four support structured_outputs).
// Chosen for low hallucination on AA-Omniscience; see DECISIONS.md 2026-12-16.
const RECOMMENDED_MODELS: ReadonlyArray<RecommendedModel> = [
  {
    id: 'anthropic/claude-haiku-5.5',
    name: 'Claude Haiku 5.5',
    badge: 'Recommended',
    note: 'Says "not found" instead of guessing',
    fallbackPromptPerM: 0.1,
    fallbackCompletionPerM: 0.5,
  },
  {
    id: 'openai/gpt-6.1-sol',
    name: 'GPT-6.1 Sol',
    badge: 'Most accurate',
    note: 'Reads messy spec tables best',
    fallbackPromptPerM: 2,
    fallbackCompletionPerM: 10,
  },
  {
    id: 'anthropic/claude-sonnet-5.5',
    name: 'Claude Sonnet 5.5',
    badge: 'Careful',
    note: 'Use low effort for extraction',
    fallbackPromptPerM: 2,
    fallbackCompletionPerM: 10,
  },
  {
    id: 'google/gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    badge: 'Alternative',
    note: 'Fast third vendor',
    fallbackPromptPerM: 0.825,
    fallbackCompletionPerM: 4.125,
  },
];

const RECOMMENDED_ID_SET = new Set(RECOMMENDED_MODELS.map((m) => m.id));
const MAX_VISIBLE_CATALOG_ROWS = 60;

function formatPricePerM(promptPerM: number | null, completionPerM: number | null): string {
  if (promptPerM === null && completionPerM === null) return '';
  if (promptPerM === 0 && completionPerM === 0) return 'Free';
  const fmt = (n: number | null) => {
    if (n === null) return '–';
    if (n === 0) return '$0';
    if (n < 0.01) return `$${n.toFixed(4)}`;
    if (n < 0.1) return `$${n.toFixed(3).replace(/0$/, '')}`;
    return `$${n.toFixed(2)}`;
  };
  return `${fmt(promptPerM)} / ${fmt(completionPerM)}`;
}

function formatContext(ctx: number | null): string {
  if (!ctx || ctx <= 0) return '';
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`;
  if (ctx >= 1_000) return `${Math.round(ctx / 1_000)}K`;
  return String(ctx);
}

function matchesTokens(haystack: string, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const lower = haystack.toLowerCase();
  return tokens.every((t) => lower.includes(t));
}

interface Props {
  value: string;
  onChange: (modelId: string) => void;
  disabled?: boolean;
}

export function OpenRouterModelPicker({ value, onChange, disabled }: Props) {
  const [catalog, setCatalog] = useState<OpenRouterModelOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [degraded, setDegraded] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const loadModels = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    try {
      const res = await api.adminOpenRouterModels(forceRefresh);
      setCatalog(res.models ?? []);
      setDegraded(Boolean(res.degraded));
    } catch {
      setDegraded(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadModels(false);
  }, [loadModels]);

  // Dismiss dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const catalogById = useMemo(() => {
    const map = new Map<string, OpenRouterModelOption>();
    for (const m of catalog) map.set(m.id, m);
    return map;
  }, [catalog]);

  const tokens = useMemo(
    () =>
      query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    [query]
  );

  const filteredRecommended = useMemo(
    () =>
      RECOMMENDED_MODELS.filter((m) =>
        matchesTokens(`${m.id} ${m.name} ${m.badge} ${m.note}`, tokens)
      ),
    [tokens]
  );

  const { visibleCatalog, totalCatalogMatches } = useMemo(() => {
    const matches: OpenRouterModelOption[] = [];
    for (const m of catalog) {
      if (RECOMMENDED_ID_SET.has(m.id)) continue;
      if (matchesTokens(`${m.id} ${m.name}`, tokens)) {
        matches.push(m);
      }
    }
    return {
      visibleCatalog: matches.slice(0, MAX_VISIBLE_CATALOG_ROWS),
      totalCatalogMatches: matches.length,
    };
  }, [catalog, tokens]);

  const trimmedQuery = query.trim();
  const isCustomSlug =
    trimmedQuery.length > 0 &&
    /^[a-zA-Z0-9._:/~-]+$/.test(trimmedQuery) &&
    !catalogById.has(trimmedQuery) &&
    !RECOMMENDED_ID_SET.has(trimmedQuery);

  // Flat list of selectable IDs for keyboard navigation
  const selectableIds = useMemo(() => {
    const ids: string[] = [];
    if (isCustomSlug) ids.push(trimmedQuery);
    for (const m of filteredRecommended) ids.push(m.id);
    for (const m of visibleCatalog) ids.push(m.id);
    return ids;
  }, [isCustomSlug, trimmedQuery, filteredRecommended, visibleCatalog]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, open]);

  const selectModel = (modelId: string) => {
    onChange(modelId);
    setOpen(false);
    setQuery('');
    inputRef.current?.blur();
  };

  const selectedLive = catalogById.get(value.trim());

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (selectableIds.length > 0) setActiveIdx((i) => (i + 1) % selectableIds.length);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (selectableIds.length > 0) {
        setActiveIdx((i) => (i - 1 + selectableIds.length) % selectableIds.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const picked = selectableIds[activeIdx];
      if (picked) selectModel(picked);
    }
  };

  return (
    <div ref={containerRef} className="space-y-2.5 pt-1">
      {/* Searchable combobox */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[11px] font-medium text-stone-600">
            Model
            {selectedLive && (
              <span className="ml-1.5 font-normal text-stone-400">
                ({selectedLive.name}
                {formatPricePerM(selectedLive.promptPerM, selectedLive.completionPerM)
                  ? ` · ${formatPricePerM(selectedLive.promptPerM, selectedLive.completionPerM)} / 1M`
                  : ''}
                )
              </span>
            )}
          </label>
          <div className="flex items-center gap-1.5 text-[10px] text-stone-400">
            {loading ? (
              <span className="inline-flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin" />
                Loading models…
              </span>
            ) : catalog.length > 0 ? (
              <span>{catalog.length} models</span>
            ) : null}
            <button
              type="button"
              disabled={loading || disabled}
              onClick={() => void loadModels(true)}
              className="p-0.5 rounded hover:bg-stone-100 text-stone-500 hover:text-stone-700 disabled:opacity-40 cursor-pointer"
              title="Refresh OpenRouter model list"
              aria-label="Refresh OpenRouter model list"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-label="Search OpenRouter models"
            disabled={disabled}
            value={open ? query : value}
            onFocus={() => {
              setOpen(true);
              setQuery('');
            }}
            onChange={(e) => {
              if (!open) setOpen(true);
              setQuery(e.target.value);
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              open
                ? `Search ${catalog.length > 0 ? `${catalog.length} ` : ''}OpenRouter models (e.g. haiku, sol, gemini)…`
                : 'anthropic/claude-haiku-5.5'
            }
            className={`w-full pl-8 pr-14 py-1.5 text-xs rounded-lg border bg-white transition ${
              open
                ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                : 'border-stone-300 hover:border-stone-400'
            } ${open ? '' : 'font-mono'}`}
          />
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
            {open && query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="p-1 text-stone-400 hover:text-stone-600 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                if (open) {
                  setOpen(false);
                  setQuery('');
                } else {
                  setOpen(true);
                  setQuery('');
                  inputRef.current?.focus();
                }
              }}
              aria-label={open ? 'Close model list' : 'Browse OpenRouter models'}
              className="p-1 text-stone-400 hover:text-stone-600 cursor-pointer"
            >
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
          </div>

          {/* Search dropdown */}
          {open && (
            <div
              role="listbox"
              className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-stone-200 rounded-xl shadow-xl max-h-72 overflow-y-auto divide-y divide-stone-100"
            >
              {isCustomSlug && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectModel(trimmedQuery)}
                  className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                    selectableIds[activeIdx] === trimmedQuery ? 'bg-emerald-50' : 'hover:bg-stone-50'
                  }`}
                >
                  <span className="truncate">
                    Use custom slug: <strong className="font-mono text-emerald-800">{trimmedQuery}</strong>
                  </span>
                  <span className="text-[10px] text-stone-400 shrink-0">Enter</span>
                </button>
              )}

              {filteredRecommended.length > 0 && (
                <div className="py-1">
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 flex items-center gap-1">
                    <Sparkles className="w-3 h-3" />
                    Recommended for La Poterie
                  </div>
                  {filteredRecommended.map((rec) => {
                    const live = catalogById.get(rec.id);
                    const priceText = formatPricePerM(
                      live ? live.promptPerM : rec.fallbackPromptPerM,
                      live ? live.completionPerM : rec.fallbackCompletionPerM
                    );
                    const isSelected = value.trim() === rec.id;
                    const isActive = selectableIds[activeIdx] === rec.id;
                    return (
                      <button
                        key={rec.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => selectModel(rec.id)}
                        className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 cursor-pointer transition ${
                          isActive ? 'bg-emerald-50' : 'hover:bg-stone-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-medium text-stone-900 truncate">{rec.name}</span>
                            <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                              {rec.badge}
                            </span>
                          </div>
                          <div className="text-[10px] text-stone-500 font-mono truncate">{rec.id}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 text-right">
                          <span className="text-[10px] text-stone-500 tabular-nums">{priceText}/M</span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-emerald-700" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="py-1">
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-stone-400 flex items-center justify-between">
                  <span>All OpenRouter Models</span>
                  {catalog.length > 0 && (
                    <span>
                      {totalCatalogMatches} {totalCatalogMatches === 1 ? 'match' : 'matches'}
                    </span>
                  )}
                </div>

                {loading && catalog.length === 0 ? (
                  <div className="px-3 py-4 text-xs text-stone-500 flex items-center justify-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Fetching live catalog from OpenRouter…
                  </div>
                ) : visibleCatalog.length === 0 ? (
                  <div className="px-3 py-3 text-[11px] text-stone-500">
                    {degraded && catalog.length === 0
                      ? 'Could not load OpenRouter’s live list right now. Pick a recommended model above or type any model slug.'
                      : 'No matching models found. You can still type any exact OpenRouter slug.'}
                  </div>
                ) : (
                  <>
                    {visibleCatalog.map((m) => {
                      const isSelected = value.trim() === m.id;
                      const isActive = selectableIds[activeIdx] === m.id;
                      const priceText = formatPricePerM(m.promptPerM, m.completionPerM);
                      const ctxText = formatContext(m.contextLength);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => selectModel(m.id)}
                          className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 cursor-pointer transition ${
                            isActive ? 'bg-emerald-50' : 'hover:bg-stone-50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-stone-800 truncate">{m.name}</div>
                            <div className="text-[10px] text-stone-500 font-mono truncate">{m.id}</div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 text-right">
                            {ctxText && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-500 tabular-nums">
                                {ctxText}
                              </span>
                            )}
                            {priceText && (
                              <span
                                className={`text-[10px] tabular-nums ${
                                  priceText === 'Free'
                                    ? 'font-semibold text-emerald-700'
                                    : 'text-stone-500'
                                }`}
                              >
                                {priceText === 'Free' ? 'Free' : `${priceText}/M`}
                              </span>
                            )}
                            {isSelected && <Check className="w-3.5 h-3.5 text-emerald-700" />}
                          </div>
                        </button>
                      );
                    })}
                    {totalCatalogMatches > MAX_VISIBLE_CATALOG_ROWS && (
                      <div className="px-3 py-1.5 text-[10px] text-stone-400 text-center bg-stone-50/80">
                        Showing {MAX_VISIBLE_CATALOG_ROWS} of {totalCatalogMatches} — type more to narrow results
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Quick-pick Recommended section */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-stone-600 inline-flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-emerald-600" />
            Recommended for product extraction
          </span>
          <span className="text-[10px] text-stone-400">in / out per 1M tokens</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {RECOMMENDED_MODELS.map((rec) => {
            const live = catalogById.get(rec.id);
            const priceText = formatPricePerM(
              live ? live.promptPerM : rec.fallbackPromptPerM,
              live ? live.completionPerM : rec.fallbackCompletionPerM
            );
            const isSelected = value.trim() === rec.id;
            return (
              <button
                key={rec.id}
                type="button"
                disabled={disabled}
                onClick={() => selectModel(rec.id)}
                className={`p-2 rounded-lg border text-left transition cursor-pointer disabled:opacity-50 ${
                  isSelected
                    ? 'border-emerald-500 bg-emerald-50/75 ring-1 ring-emerald-500/30'
                    : 'border-stone-200 bg-stone-50/50 hover:border-stone-300 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[11px] font-semibold text-stone-900 truncate">{rec.name}</span>
                    <span
                      className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${
                        isSelected
                          ? 'bg-emerald-700 text-white'
                          : 'bg-stone-200/80 text-stone-700'
                      }`}
                    >
                      {rec.badge}
                    </span>
                  </div>
                  {isSelected && <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-stone-500">
                  <span className="truncate">{rec.note}</span>
                  <span className="tabular-nums shrink-0 font-medium text-stone-600">{priceText}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
