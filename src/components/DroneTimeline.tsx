import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  Layers,
  Map,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { DroneAlign, DroneCapture } from '../types';

const COLLAPSED_STORAGE_KEY = 'lapoterie.droneTimelineCollapsed';

function readInitialCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const saved = window.localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
  } catch {
    // Ignore storage errors (private browsing, etc.)
  }
  return window.innerWidth < 768;
}

interface Props {
  captures: DroneCapture[];
  timelinePos: number;
  houseOpacity: number;
  showDronePhoto: boolean;
  isAdmin: boolean;
  onTimelineChange: (pos: number) => void;
  onHouseOpacityChange: (opacity: number) => void;
  onToggleDronePhoto: () => void;
  onPreviewAlign: (captureId: string | null, align: DroneAlign | null) => void;
  onCapturesChanged: (next: DroneCapture[], focusCaptureId?: string) => void;
  /** Render inside a drawer or side panel at full container width */
  embedded?: boolean;
}

function formatShortDate(iso: string): string {
  // Prefer YYYY-MM for compact ticks
  return iso.length >= 7 ? iso.slice(0, 7) : iso;
}

function formatMonthYear(iso: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(iso);
  if (!m) return formatShortDate(iso);
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return formatShortDate(iso);
  }
  const d = new Date(Date.UTC(year, month - 1, 1));
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function DroneTimeline({
  captures,
  timelinePos,
  houseOpacity,
  showDronePhoto,
  isAdmin,
  onTimelineChange,
  onHouseOpacityChange,
  onToggleDronePhoto,
  onPreviewAlign,
  onCapturesChanged,
  embedded = false,
}: Props) {
  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed);
  const [showUpload, setShowUpload] = useState(false);
  const [aligningId, setAligningId] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSED_STORAGE_KEY, String(collapsed));
    } catch {
      // Ignore storage errors (private browsing, quota, etc.)
    }
  }, [collapsed]);

  const maxIdx = Math.max(0, captures.length - 1);
  const clamped = Math.max(0, Math.min(maxIdx, timelinePos));
  const idxA = Math.floor(clamped);
  const idxB = Math.min(maxIdx, idxA + 1);
  const blend = clamped - idxA;

  const captureA = captures[idxA];
  const captureB = captures[idxB];
  const primaryIndex = blend >= 0.5 ? idxB : idxA;
  const activeCapture = captures[primaryIndex] ?? captures[0];

  const isCrossfading = idxA !== idxB && blend > 0.02 && blend < 0.98;

  const aligningCapture = useMemo(
    () => (aligningId ? captures.find((c) => c.id === aligningId) ?? null : null),
    [aligningId, captures]
  );

  // Close aligner if user signs out or capture is removed
  useEffect(() => {
    if (!isAdmin && aligningId) {
      setAligningId(null);
      onPreviewAlign(null, null);
    }
  }, [isAdmin, aligningId, onPreviewAlign]);

  const openAlignerFor = (capture: DroneCapture) => {
    const idx = captures.findIndex((c) => c.id === capture.id);
    if (idx >= 0) onTimelineChange(idx);
    setAligningId(capture.id);
  };

  if (captures.length === 0) return null;

  const collapsedLabel =
    isCrossfading && captureA && captureB
      ? `${formatMonthYear(captureA.date)} → ${formatMonthYear(captureB.date)}`
      : activeCapture
        ? formatMonthYear(activeCapture.date)
        : 'Drone';

  return (
    <>
      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className={`pointer-events-auto flex items-center justify-between gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-white/92 sm:backdrop-blur-md border border-stone-200/80 shadow-xs text-xs font-medium text-stone-800 hover:bg-white cursor-pointer select-none ${
            embedded ? 'w-full min-w-0' : 'shadow-md'
          }`}
          title="Expand Drone Timeline & House Opacity"
          aria-expanded={false}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <Map className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span className="truncate">{collapsedLabel}</span>
            <span className="text-stone-300 shrink-0">·</span>
            <span className="text-stone-600 tabular-nums shrink-0">{Math.round(houseOpacity * 100)}%</span>
          </span>
          <ChevronDown className="w-3.5 h-3.5 text-stone-500 shrink-0" />
        </button>
      ) : (
      <div
        className={`pointer-events-auto rounded-xl p-2.5 space-y-2 min-w-0 max-w-full ${
          embedded
            ? 'w-full bg-stone-50/80 border border-stone-200/90'
            : 'bg-white/92 sm:backdrop-blur-md border border-stone-200/80 shadow-md w-[min(20rem,calc(100vw-1.5rem))] sm:w-96'
        }`}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-stone-500 min-w-0">
            <Map className="w-3 h-3 text-emerald-700 shrink-0" />
            <span className="truncate">Drone Photo</span>
            <button
              type="button"
              onClick={onToggleDronePhoto}
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold normal-case cursor-pointer transition border shrink-0 ${
                showDronePhoto
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-stone-100 text-stone-600 border-stone-200 hover:bg-stone-200'
              }`}
              title={showDronePhoto ? 'Hide drone photo to view pure 3D hamlet' : 'Show drone photo overlay'}
            >
              {showDronePhoto ? 'On' : 'Off'}
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {isAdmin && (
              <>
                <button
                  onClick={() => activeCapture && openAlignerFor(activeCapture)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium flex items-center gap-1 cursor-pointer transition ${
                    aligningId
                      ? 'bg-emerald-700 text-white'
                      : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                  }`}
                  title="Fine-tune drone photo alignment"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  Align
                </button>
                <button
                  onClick={() => setShowUpload(true)}
                  className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-700 hover:bg-emerald-800 text-white flex items-center gap-1 cursor-pointer transition"
                  title="Upload new waypoint drone photo"
                >
                  <Upload className="w-3 h-3" />
                  Upload
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="p-1 rounded-md bg-stone-100 hover:bg-stone-200 text-stone-600 cursor-pointer transition"
              title="Collapse Drone Timeline"
              aria-label="Collapse Drone Timeline"
              aria-expanded={true}
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Active Capture Date + Label (or Pure 3D readout when drone photo is off) */}
        <div className="text-xs text-stone-800 leading-snug min-w-0">
          {!showDronePhoto ? (
            <span className="text-[11px] text-stone-500">
              Drone overlay hidden — 550 m 3D hamlet terrain &amp; buildings
            </span>
          ) : isCrossfading && captureA && captureB ? (
            <span className="flex items-center justify-between gap-2 min-w-0">
              <span className="font-medium text-emerald-800 truncate min-w-0">
                {formatShortDate(captureA.date)} → {formatShortDate(captureB.date)}
              </span>
              <span className="text-[11px] text-stone-500 shrink-0 tabular-nums">
                {Math.round(blend * 100)}%
              </span>
            </span>
          ) : activeCapture ? (
            <span className="flex items-center justify-between gap-2 min-w-0">
              <span className="font-medium truncate min-w-0" title={activeCapture.label}>
                {activeCapture.label}
              </span>
              <span className="text-[11px] text-stone-500 shrink-0 tabular-nums">{activeCapture.date}</span>
            </span>
          ) : null}
        </div>

        {/* Cross-fade Timeline Slider */}
        {showDronePhoto && captures.length > 1 && (
          <div className="space-y-1">
            <input
              type="range"
              aria-label="Drone build-progress timeline"
              min={0}
              max={maxIdx}
              step={0.01}
              value={clamped}
              onChange={(e) => {
                const next = Number(e.target.value);
                onTimelineChange(next);
                if (aligningId) {
                  setAligningId(null);
                  onPreviewAlign(null, null);
                }
              }}
              className="w-full accent-emerald-700 cursor-pointer"
            />
            <div className="flex flex-wrap gap-1">
              {captures.map((c, idx) => {
                const isSelected = !isCrossfading && primaryIndex === idx;
                return (
                  <button
                    key={c.id}
                    onClick={() => {
                      onTimelineChange(idx);
                      if (aligningId && aligningId !== c.id) {
                        setAligningId(c.id);
                      }
                    }}
                    className={`px-1.5 py-0.5 rounded-md text-[11px] font-medium transition cursor-pointer ${
                      isSelected
                        ? 'bg-stone-900 text-white'
                        : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                    }`}
                    title={`${c.date} — ${c.label}`}
                  >
                    {formatShortDate(c.date)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* House Opacity Comparison Slider (0–100%) */}
        <label className="flex items-center gap-2 pt-1 border-t border-stone-100 text-[11px] text-stone-600 min-w-0">
          <Eye className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          <span className="shrink-0">Houses</span>
          <input
            type="range"
            aria-label="3D house opacity comparison"
            min={0}
            max={1}
            step={0.01}
            value={houseOpacity}
            onChange={(e) => onHouseOpacityChange(Number(e.target.value))}
            className="flex-1 min-w-0 accent-emerald-700 cursor-pointer"
          />
          <span className="w-9 text-right font-medium text-stone-800 shrink-0 tabular-nums">
            {Math.round(houseOpacity * 100)}%
          </span>
        </label>
      </div>
      )}

      {/* Admin Upload Drone Photo Modal */}
      {isAdmin &&
        showUpload &&
        createPortal(
          <DroneUploadModal
            defaultAlign={captures[captures.length - 1]?.align}
            onClose={() => setShowUpload(false)}
            onUploaded={async (created) => {
              const { captures: fresh } = await api.droneCaptures();
              onCapturesChanged(fresh, created.id);
              setShowUpload(false);
              setAligningId(created.id);
            }}
          />,
          document.body
        )}

      {/* Admin Floating Alignment Fine-Tuner (non-blocking so terrain is visible live) */}
      {isAdmin &&
        aligningCapture &&
        createPortal(
          <AlignmentFineTuner
            capture={aligningCapture}
            onPreview={(align) => onPreviewAlign(aligningCapture.id, align)}
            onClose={() => {
              setAligningId(null);
              onPreviewAlign(null, null);
            }}
            onSaved={async () => {
              const { captures: fresh } = await api.droneCaptures();
              onPreviewAlign(null, null);
              onCapturesChanged(fresh, aligningCapture.id);
            }}
            onDeleted={async () => {
              const { captures: fresh } = await api.droneCaptures();
              onPreviewAlign(null, null);
              setAligningId(null);
              onCapturesChanged(fresh);
            }}
          />,
          document.body
        )}
    </>
  );
}

function DroneUploadModal({
  defaultAlign,
  onClose,
  onUploaded,
}: {
  defaultAlign?: DroneAlign;
  onClose: () => void;
  onUploaded: (capture: DroneCapture) => Promise<void>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [date, setDate] = useState(todayIso());
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Please choose a JPEG or PNG drone photo.');
      return;
    }
    if (!label.trim()) {
      setError('Please enter a short label (e.g. "Sep 2026 — Foundations poured").');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('date', date);
      fd.append('label', label.trim());
      if (defaultAlign) {
        fd.append('x', String(defaultAlign.x));
        fd.append('z', String(defaultAlign.z));
        fd.append('widthM', String(defaultAlign.widthM));
        fd.append('heightM', String(defaultAlign.heightM));
        fd.append('rotationDeg', String(defaultAlign.rotationDeg));
      }
      fd.append('file', file);
      const { capture } = await api.uploadDroneCapture(fd);
      await onUploaded(capture);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 sm:backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-stone-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-stone-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Upload className="w-4 h-4 text-emerald-700" />
            <h2 className="text-sm font-semibold text-stone-900">Upload Drone Photo</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-stone-300 hover:border-emerald-500 rounded-xl p-4 text-center cursor-pointer transition bg-stone-50/60"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,.jpg,.jpeg,.png"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0] ?? null;
                setFile(picked);
                setError(null);
              }}
            />
            <Layers className="w-6 h-6 mx-auto text-emerald-700 mb-1.5" />
            {file ? (
              <div className="text-xs font-medium text-stone-800">
                {file.name}{' '}
                <span className="text-stone-500">({(file.size / (1024 * 1024)).toFixed(2)} MB)</span>
              </div>
            ) : (
              <div className="text-xs text-stone-600">
                Click to select a nadir waypoint drone photo (JPEG or PNG, max 40 MB)
              </div>
            )}
            <div className="text-[11px] text-stone-400 mt-1">
              Automatically resized to ≤2048px JPEG and saved for daily backup.
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-stone-700">Capture Date</span>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-stone-700">Label</span>
              <input
                type="text"
                required
                maxLength={120}
                placeholder="e.g. Oct 2026 — Roof framing"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </label>
          </div>

          <p className="text-[11px] text-stone-500">
            New photos inherit the latest capture&apos;s alignment. The Alignment Fine-Tuner will open
            right after upload so you can match parcel borders.
          </p>

          {error && (
            <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-stone-600 hover:bg-stone-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !file}
              className="px-4 py-1.5 rounded-lg text-xs font-medium bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {busy ? 'Uploading & Optimizing…' : 'Upload Photo'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AlignmentFineTuner({
  capture,
  onPreview,
  onClose,
  onSaved,
  onDeleted,
}: {
  capture: DroneCapture;
  onPreview: (align: DroneAlign) => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const [label, setLabel] = useState(capture.label);
  const [date, setDate] = useState(capture.date);
  const [align, setAlign] = useState<DroneAlign>(capture.align);
  const [lockAspect, setLockAspect] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const aspectRatio = useMemo(
    () => (capture.align.heightM > 0 ? capture.align.widthM / capture.align.heightM : 4 / 3),
    [capture.align.widthM, capture.align.heightM]
  );

  // Reset form when switching which capture is being aligned
  useEffect(() => {
    setLabel(capture.label);
    setDate(capture.date);
    setAlign(capture.align);
    setConfirmDelete(false);
    setError(null);
    setSavedNotice(false);
  }, [capture]);

  const updateAlign = (patch: Partial<DroneAlign>) => {
    setAlign((prev) => {
      const next = { ...prev, ...patch };
      if (lockAspect) {
        if (patch.widthM !== undefined && patch.heightM === undefined) {
          next.heightM = Number((patch.widthM / aspectRatio).toFixed(2));
        } else if (patch.heightM !== undefined && patch.widthM === undefined) {
          next.widthM = Number((patch.heightM * aspectRatio).toFixed(2));
        }
      }
      onPreview(next);
      return next;
    });
    setSavedNotice(false);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.updateDroneCapture(capture.id, {
        date,
        label: label.trim(),
        align,
      });
      await onSaved();
      setSavedNotice(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.deleteDroneCapture(capture.id);
      await onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
      setSaving(false);
    }
  };

  const fields: Array<{
    key: keyof DroneAlign;
    label: string;
    unit: string;
    step: number;
  }> = [
    { key: 'x', label: 'Offset X (E/W)', unit: 'm', step: 0.5 },
    { key: 'z', label: 'Offset Z (N/S)', unit: 'm', step: 0.5 },
    { key: 'widthM', label: 'Width', unit: 'm', step: 1.0 },
    { key: 'heightM', label: 'Height', unit: 'm', step: 1.0 },
    { key: 'rotationDeg', label: 'Rotation', unit: '°', step: 0.25 },
  ];

  return (
    <div className="fixed top-32 sm:top-18 right-3 z-30 w-80 max-w-[calc(100vw-1.5rem)] bg-white/95 sm:backdrop-blur-md border border-stone-200 shadow-xl rounded-2xl overflow-hidden">
      <div className="px-4 py-2.5 border-b border-stone-200 flex items-center justify-between bg-stone-50/70">
        <div className="flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-700" />
          <span className="text-xs font-semibold text-stone-900">Alignment Fine-Tuner</span>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded-md text-stone-400 hover:text-stone-700 hover:bg-stone-200/60 cursor-pointer"
          title="Close aligner"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3.5 space-y-3 max-h-[72vh] overflow-y-auto">
        <div className="grid grid-cols-2 gap-2">
          <label className="block space-y-0.5">
            <span className="text-[11px] font-medium text-stone-600">Date</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-2 py-1 rounded-md border border-stone-300 text-xs"
            />
          </label>
          <label className="block space-y-0.5">
            <span className="text-[11px] font-medium text-stone-600">Label</span>
            <input
              type="text"
              maxLength={120}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full px-2 py-1 rounded-md border border-stone-300 text-xs"
            />
          </label>
        </div>

        <label className="flex items-center gap-2 text-[11px] text-stone-600 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={lockAspect}
            onChange={(e) => setLockAspect(e.target.checked)}
            className="accent-emerald-700"
          />
          Lock Width/Height aspect ratio
        </label>

        <div className="space-y-2">
          {fields.map((f) => (
            <div key={f.key} className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-stone-700 w-24 shrink-0">{f.label}</span>
              <div className="flex items-center gap-1 flex-1">
                <button
                  type="button"
                  onClick={() =>
                    updateAlign({ [f.key]: Number((align[f.key] - f.step).toFixed(2)) })
                  }
                  className="p-1 rounded-md bg-stone-100 hover:bg-stone-200 text-stone-700 cursor-pointer"
                  title={`-${f.step}${f.unit}`}
                >
                  <Minus className="w-3 h-3" />
                </button>
                <input
                  type="number"
                  step={f.step}
                  value={align[f.key]}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) updateAlign({ [f.key]: v });
                  }}
                  className="w-full px-2 py-1 rounded-md border border-stone-300 text-xs text-right font-mono"
                />
                <button
                  type="button"
                  onClick={() =>
                    updateAlign({ [f.key]: Number((align[f.key] + f.step).toFixed(2)) })
                  }
                  className="p-1 rounded-md bg-stone-100 hover:bg-stone-200 text-stone-700 cursor-pointer"
                  title={`+${f.step}${f.unit}`}
                >
                  <Plus className="w-3 h-3" />
                </button>
                <span className="text-[11px] text-stone-400 w-3">{f.unit}</span>
              </div>
            </div>
          ))}
        </div>

        {error && (
          <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-[11px] text-red-700">
            {error}
          </div>
        )}

        {savedNotice && (
          <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5" />
            Alignment saved!
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-100">
          <button
            type="button"
            onClick={() => {
              setAlign(capture.align);
              setLabel(capture.label);
              setDate(capture.date);
              onPreview(capture.align);
            }}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-stone-600 hover:bg-stone-100 flex items-center gap-1 cursor-pointer"
            title="Revert unsaved changes"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            {saving ? 'Saving…' : 'Save Alignment'}
          </button>
        </div>

        {/* Delete uploaded capture */}
        {!capture.isSeeded && (
          <div className="pt-2 border-t border-stone-100">
            {confirmDelete ? (
              <div className="flex items-center justify-between gap-2 bg-red-50 border border-red-200 rounded-lg p-2">
                <span className="text-[11px] text-red-800 font-medium">Delete this photo?</span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-2 py-0.5 rounded-md text-[11px] bg-white text-stone-700 border border-stone-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleDelete}
                    className="px-2 py-0.5 rounded-md text-[11px] bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="w-full py-1.5 rounded-lg text-[11px] font-medium text-red-600 hover:bg-red-50 flex items-center justify-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Uploaded Capture
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
