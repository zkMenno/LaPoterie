import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Camera,
  Check,
  Compass,
  Footprints,
  Link2,
  MapPin,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
  Square,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { confirmAction } from './ConfirmDialog';
import type { CameraBookmark, CameraMode, CameraSnapshot, UserProfile } from '../types';
import type { SunState } from './SunControls';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Representative day of year per month (Mar=equinox, Jun=summer solstice, Dec=winter solstice)
const MONTH_TO_DOY = [15, 46, 79, 105, 135, 172, 196, 227, 265, 288, 319, 355];

export function sunStateFromBookmark(b: Pick<CameraBookmark, 'sunMonth' | 'sunHour'>): SunState {
  const mIdx = Math.max(0, Math.min(11, Math.round(b.sunMonth) - 1));
  const dayOfYear = MONTH_TO_DOY[mIdx] ?? 172;
  const minutesOfDay = Math.max(300, Math.min(1380, Math.round(b.sunHour * 60)));
  return { dayOfYear, minutesOfDay };
}

export function bookmarkSunFromState(sun: SunState): { sunMonth: number; sunHour: number } {
  const d = new Date(Date.UTC(2026, 0, Math.max(1, Math.min(365, Math.round(sun.dayOfYear)))));
  const sunMonth = d.getUTCMonth() + 1;
  const sunHour = Math.round((sun.minutesOfDay / 60) * 100) / 100;
  return { sunMonth, sunHour };
}

function formatBookmarkSun(month: number, hour: number): string {
  const m = MONTH_NAMES[Math.max(0, Math.min(11, Math.round(month) - 1))] ?? 'Jun';
  const hh = Math.floor(hour);
  const mm = Math.round((hour - hh) * 60);
  return `${m} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function modeIcon(mode: CameraMode) {
  if (mode === 'walk') return Footprints;
  if (mode === 'plan2d') return MapPin;
  return Compass;
}

export interface BookmarksPanelProps {
  open: boolean;
  onClose: () => void;
  bookmarks: CameraBookmark[];
  onBookmarksChange: (next: CameraBookmark[]) => void;
  user: UserProfile | null;
  sun: SunState;
  onSunChange: (next: SunState) => void;
  cameraSnapshotRef: MutableRefObject<CameraSnapshot>;
  onFlyToBookmark: (bookmark: CameraBookmark, durationMs?: number) => void;
  tourActive: boolean;
  onTourActiveChange: (active: boolean) => void;
  tourCancelSeq: number;
}

const TOUR_FLIGHT_MS = 2600;
const TOUR_DWELL_MS = 3000;

export function BookmarksPanel({
  open,
  onClose,
  bookmarks,
  onBookmarksChange,
  user,
  sun,
  onSunChange,
  cameraSnapshotRef,
  onFlyToBookmark,
  tourActive,
  onTourActiveChange,
  tourCancelSeq,
}: BookmarksPanelProps) {
  const [filterHome, setFilterHome] = useState<'all' | 9 | 11>('all');
  const [activeBookmarkId, setActiveBookmarkId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Save current view form
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [saveHomeId, setSaveHomeId] = useState<'site' | '9' | '11'>(() =>
    user?.homeId === 11 ? '11' : user?.homeId === 9 ? '9' : 'site'
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Guided Tour state
  const [tourIndex, setTourIndex] = useState(0);
  const [tourPaused, setTourPaused] = useState(false);
  const [tourProgress, setTourProgress] = useState(0);
  const sunRef = useRef(sun);
  sunRef.current = sun;
  const sunAnimRafRef = useRef<number | null>(null);
  const lastCancelSeqRef = useRef(tourCancelSeq);

  const visibleBookmarks = useMemo(() => {
    if (filterHome === 'all') return bookmarks;
    return bookmarks.filter((b) => b.homeId === filterHome || b.homeId === null);
  }, [bookmarks, filterHome]);

  const stopSunAnim = useCallback(() => {
    if (sunAnimRafRef.current !== null) {
      cancelAnimationFrame(sunAnimRafRef.current);
      sunAnimRafRef.current = null;
    }
  }, []);

  const animateSunTo = useCallback(
    (targetSun: SunState, durationMs: number) => {
      stopSunAnim();
      const startSun = { ...sunRef.current };
      const startTime = performance.now();

      const step = (now: number) => {
        const u = Math.min(1, (now - startTime) / Math.max(150, durationMs));
        const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        onSunChange({
          dayOfYear: Math.round(startSun.dayOfYear + (targetSun.dayOfYear - startSun.dayOfYear) * e),
          minutesOfDay: Math.round(
            startSun.minutesOfDay + (targetSun.minutesOfDay - startSun.minutesOfDay) * e
          ),
        });
        if (u < 1) {
          sunAnimRafRef.current = requestAnimationFrame(step);
        } else {
          sunAnimRafRef.current = null;
        }
      };

      sunAnimRafRef.current = requestAnimationFrame(step);
    },
    [onSunChange, stopSunAnim]
  );

  useEffect(() => () => stopSunAnim(), [stopSunAnim]);

  const stopTour = useCallback(() => {
    stopSunAnim();
    onTourActiveChange(false);
    setTourPaused(false);
    setTourProgress(0);
  }, [onTourActiveChange, stopSunAnim]);

  // Cancel tour immediately if user drags/interacts with the 3D scene
  useEffect(() => {
    if (tourCancelSeq !== lastCancelSeqRef.current) {
      lastCancelSeqRef.current = tourCancelSeq;
      if (tourActive) {
        stopTour();
      }
    }
  }, [tourCancelSeq, tourActive, stopTour]);

  // Cancel tour immediately on keypress (Escape, WASD/ZQSD, Arrows, Space) or wheel zoom
  useEffect(() => {
    if (!tourActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (
        e.key === 'Escape' ||
        e.key === ' ' ||
        ['w', 'a', 's', 'd', 'q', 'e', 'z'].includes(e.key.toLowerCase()) ||
        e.key.startsWith('Arrow')
      ) {
        stopTour();
      }
    };
    const onWheel = () => stopTour();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
    };
  }, [tourActive, stopTour]);

  const goToStop = useCallback(
    (idx: number, list: CameraBookmark[], durationMs = TOUR_FLIGHT_MS) => {
      if (list.length === 0) return;
      const wrapped = ((idx % list.length) + list.length) % list.length;
      const bm = list[wrapped];
      setTourIndex(wrapped);
      setActiveBookmarkId(bm.id);
      onFlyToBookmark(bm, durationMs);
      animateSunTo(sunStateFromBookmark(bm), durationMs);
    },
    [onFlyToBookmark, animateSunTo]
  );

  // Tour progression loop (flight + dwell + auto-advance)
  useEffect(() => {
    if (!tourActive || tourPaused || visibleBookmarks.length === 0) return;
    const stepTotalMs = TOUR_FLIGHT_MS + TOUR_DWELL_MS;
    const started = performance.now();

    const interval = window.setInterval(() => {
      const elapsed = performance.now() - started;
      const pct = Math.min(100, (elapsed / stepTotalMs) * 100);
      setTourProgress(pct);
      if (elapsed >= stepTotalMs) {
        window.clearInterval(interval);
        const nextIdx = (tourIndex + 1) % visibleBookmarks.length;
        goToStop(nextIdx, visibleBookmarks, TOUR_FLIGHT_MS);
      }
    }, 60);

    return () => window.clearInterval(interval);
  }, [tourActive, tourPaused, tourIndex, visibleBookmarks, goToStop]);

  const startTour = () => {
    if (visibleBookmarks.length === 0) return;
    setTourPaused(false);
    setTourProgress(0);
    onTourActiveChange(true);
    goToStop(0, visibleBookmarks, 2000);
    onClose();
  };

  const handleSelectBookmark = (bm: CameraBookmark) => {
    if (tourActive) stopTour();
    setActiveBookmarkId(bm.id);
    onFlyToBookmark(bm, 1400);
    animateSunTo(sunStateFromBookmark(bm), 1000);
  };

  const handleCopyDeepLink = async (bm: CameraBookmark) => {
    const url = new URL(window.location.href);
    url.searchParams.set('view', bm.id);
    try {
      await navigator.clipboard.writeText(url.toString());
    } catch {
      // Fallback for restricted clipboards
      window.history.replaceState({}, '', url.toString());
    }
    setCopiedId(bm.id);
    window.setTimeout(() => setCopiedId((prev) => (prev === bm.id ? null : prev)), 1800);
  };

  const handleSaveCurrentView = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Please enter a view title.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const snap = cameraSnapshotRef.current;
      const { sunMonth, sunHour } = bookmarkSunFromState(sun);
      const res = await api.createBookmark({
        homeId: saveHomeId === 'site' ? null : Number(saveHomeId),
        title: trimmedTitle,
        description: description.trim(),
        posX: snap.pos[0],
        posY: snap.pos[1],
        posZ: snap.pos[2],
        targetX: snap.target[0],
        targetY: snap.target[1],
        targetZ: snap.target[2],
        sunMonth,
        sunHour,
        mode: snap.mode,
      });
      onBookmarksChange([...bookmarks, res.bookmark]);
      setActiveBookmarkId(res.bookmark.id);
      setTitle('');
      setDescription('');
      setShowSaveForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save bookmark');
    } finally {
      setSaving(false);
    }
  };

  const canManageBookmark = (bm: CameraBookmark) =>
    Boolean(user && !bm.isDefault && (bm.createdBy === user.id || user.isSuperAdmin));

  const handleDelete = async (bm: CameraBookmark) => {
    if (!(await confirmAction({ title: `Delete view "${bm.title}"?`, body: 'This saved camera view is removed for good.' }))) return;
    setError(null);
    try {
      await api.deleteBookmark(bm.id);
      onBookmarksChange(bookmarks.filter((x) => x.id !== bm.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete bookmark');
    }
  };

  const handleMoveOwn = async (bm: CameraBookmark, dir: -1 | 1) => {
    if (!user) return;
    const ownList = bookmarks.filter((x) =>
      user.isSuperAdmin ? true : !x.isDefault && x.createdBy === user.id
    );
    const idx = ownList.findIndex((x) => x.id === bm.id);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= ownList.length) return;
    const nextIds = ownList.map((x) => x.id);
    [nextIds[idx], nextIds[swapIdx]] = [nextIds[swapIdx], nextIds[idx]];
    setError(null);
    try {
      const res = await api.reorderBookmarks(nextIds);
      onBookmarksChange(res.bookmarks);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reorder bookmarks');
    }
  };

  const activeTourStop = tourActive ? visibleBookmarks[tourIndex] ?? null : null;

  return (
    <>
      {/* Floating Cinematic Tour Caption Overlay (visible even when panel is closed) */}
      {tourActive && activeTourStop && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-30 w-[calc(100vw-2rem)] max-w-lg pointer-events-auto">
          <div className="bg-stone-950/88 sm:backdrop-blur-md text-white rounded-2xl shadow-2xl border border-white/15 overflow-hidden">
            <div className="h-1 w-full bg-white/15">
              <div
                className="h-full bg-emerald-400 transition-[width] duration-75"
                style={{ width: `${tourProgress}%` }}
              />
            </div>
            <div className="px-4 py-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[11px] text-emerald-300 font-medium">
                  <span>
                    Guided Tour · {tourIndex + 1} / {visibleBookmarks.length}
                  </span>
                  <span className="text-white/40">•</span>
                  <span className="flex items-center gap-1 text-amber-300">
                    <Sun className="w-3 h-3" />
                    {formatBookmarkSun(activeTourStop.sunMonth, activeTourStop.sunHour)}
                  </span>
                </div>
                <div className="text-sm font-semibold text-white mt-0.5 truncate">
                  {activeTourStop.title}
                </div>
                {activeTourStop.description && (
                  <p className="text-xs text-stone-300 mt-0.5 line-clamp-2">
                    {activeTourStop.description}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => goToStop(tourIndex - 1, visibleBookmarks, 1600)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                  title="Previous view"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setTourPaused((p) => !p)}
                  className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                  title={tourPaused ? 'Resume tour' : 'Pause tour'}
                >
                  {tourPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => goToStop(tourIndex + 1, visibleBookmarks, 1600)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                  title="Next view"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={stopTour}
                  className="p-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white cursor-pointer ml-0.5"
                  title="Stop tour (or drag / press Esc)"
                >
                  <Square className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bookmarks Drawer Panel */}
      {open && (
        <aside className="fixed top-16 right-3 z-30 w-[calc(100vw-1.5rem)] max-w-sm max-h-[calc(100dvh-9rem)] bg-white/95 sm:backdrop-blur-md border border-stone-200/90 shadow-xl rounded-2xl flex flex-col overflow-hidden pointer-events-auto">
          {/* Header */}
          <div className="px-4 py-3 border-b border-stone-200 bg-stone-50/80 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
                <Bookmark className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-xs font-semibold text-stone-900 truncate">
                  Saved Views &amp; Guided Tour
                </h2>
                <p className="text-[11px] text-stone-500">
                  {visibleBookmarks.length} view{visibleBookmarks.length === 1 ? '' : 's'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={tourActive ? stopTour : startTour}
                disabled={visibleBookmarks.length === 0}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 cursor-pointer disabled:opacity-45 ${
                  tourActive
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-emerald-700 hover:bg-emerald-800 text-white'
                }`}
              >
                {tourActive ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                {tourActive ? 'Stop' : 'Play Tour'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-200 cursor-pointer"
                aria-label="Close saved views"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Filter & Save trigger */}
          <div className="px-3.5 py-2 border-b border-stone-100 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1">
              {([
                ['all', 'All'],
                [9, '#9'],
                [11, '#11'],
              ] as const).map(([val, label]) => (
                <button
                  key={String(val)}
                  type="button"
                  onClick={() => setFilterHome(val)}
                  className={`px-2 py-1 rounded-lg font-medium cursor-pointer ${
                    filterHome === val
                      ? 'bg-stone-900 text-white'
                      : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {user && (
              <button
                type="button"
                onClick={() => {
                  setShowSaveForm((v) => !v);
                  setError(null);
                }}
                className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-medium flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Save View
              </button>
            )}
          </div>

          {/* Save Current View Form (logged-in users) */}
          {user && showSaveForm && (
            <form
              onSubmit={handleSaveCurrentView}
              className="px-3.5 py-3 bg-emerald-50/50 border-b border-emerald-200/70 space-y-2 text-xs"
            >
              <div className="flex items-center gap-1.5 font-semibold text-emerald-900">
                <Camera className="w-3.5 h-3.5" />
                Capture current 3D angle &amp; sun time
              </div>
              <p className="text-[11px] text-emerald-900/70">Only you can see views you save.</p>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="View title (e.g. Kitchen Morning Light)"
                maxLength={80}
                required
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-stone-300 text-stone-900 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional note"
                maxLength={300}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-stone-300 text-stone-900 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <div className="flex items-center justify-between gap-2">
                <select
                  value={saveHomeId}
                  onChange={(e) => setSaveHomeId(e.target.value as 'site' | '9' | '11')}
                  className="px-2 py-1 rounded-lg bg-white border border-stone-300 text-stone-800 text-xs"
                >
                  <option value="site">Whole Site</option>
                  <option value="9">House #9</option>
                  <option value="11">House #11</option>
                </select>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowSaveForm(false)}
                    className="px-2.5 py-1 rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-700 font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-medium cursor-pointer"
                  >
                    {saving ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {error && (
            <div className="px-3.5 py-2 bg-rose-50 border-b border-rose-200 text-rose-700 text-xs">
              {error}
            </div>
          )}

          {/* Bookmarks List */}
          <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
            {visibleBookmarks.map((bm, i) => {
              const groupLabel = (h: number | null) => (h === 9 ? 'House 9' : h === 11 ? 'House 11' : 'Whole site');
              const startsGroup = i === 0 || visibleBookmarks[i - 1].homeId !== bm.homeId;
              const Icon = modeIcon(bm.mode);
              const isSelected = activeBookmarkId === bm.id;
              const manageable = canManageBookmark(bm);
              return (
                <div key={bm.id}>
                {startsGroup && (
                  <div className="px-1 pt-2 pb-1 text-[10px] font-bold uppercase tracking-[0.08em] text-stone-400">
                    {groupLabel(bm.homeId)}
                  </div>
                )}
                <div
                  onClick={() => handleSelectBookmark(bm)}
                  className={`group rounded-xl border p-2.5 transition cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-50/80 border-emerald-300 shadow-2xs'
                      : 'bg-white hover:bg-stone-50 border-stone-200/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-stone-900 truncate">
                          {bm.title}
                        </span>
                        {bm.homeId && (
                          <span className="shrink-0 px-1.5 py-0.2 rounded bg-stone-100 text-[10px] font-semibold text-stone-600">
                            #{bm.homeId}
                          </span>
                        )}
                      </div>
                      {bm.description && (
                        <p className="text-[11px] text-stone-500 mt-0.5 line-clamp-2 leading-snug">
                          {bm.description}
                        </p>
                      )}
                      <div className="flex items-center gap-2 mt-1.5 text-[10px] text-stone-500">
                        <span className="inline-flex items-center gap-0.5 capitalize">
                          <Icon className="w-3 h-3 text-emerald-700" />
                          {bm.mode}
                        </span>
                        <span className="inline-flex items-center gap-0.5 text-amber-700">
                          <Sun className="w-3 h-3" />
                          {formatBookmarkSun(bm.sunMonth, bm.sunHour)}
                        </span>
                        <span className="text-stone-400">· {bm.createdByName}</span>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-0.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleCopyDeepLink(bm)}
                        className="p-1 rounded-md text-stone-500 hover:bg-stone-200/80 hover:text-stone-900 cursor-pointer"
                        title="Copy shareable deep-link (?view=...)"
                      >
                        {copiedId === bm.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Link2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {manageable && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleMoveOwn(bm, -1)}
                            className="p-1 rounded-md text-stone-400 hover:bg-stone-200/80 hover:text-stone-800 cursor-pointer"
                            title="Move up"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveOwn(bm, 1)}
                            className="p-1 rounded-md text-stone-400 hover:bg-stone-200/80 hover:text-stone-800 cursor-pointer"
                            title="Move down"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(bm)}
                            className="p-1 rounded-md text-stone-400 hover:bg-rose-100 hover:text-rose-700 cursor-pointer"
                            title="Delete bookmark"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                </div>
              );
            })}
          </div>
        </aside>
      )}
    </>
  );
}
