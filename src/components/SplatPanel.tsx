import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Maximize2,
  Move,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import { confirmAction } from './ConfirmDialog';
import type { CameraMode, SplatAlign, SplatCapture, SplatGizmoMode } from '../types';

const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function detectMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const ua = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  return coarse || ua;
}

interface SplatPanelProps {
  splats: SplatCapture[];
  activeSplatId: string | null;
  splatVisible: boolean;
  splatOpacity: number;
  draftAlign: SplatAlign | null;
  gizmoEnabled: boolean;
  gizmoMode: SplatGizmoMode;
  cameraMode: CameraMode;
  status: { loading: boolean; error: string | null };
  onSelectSplat: (id: string | null) => void;
  onToggleVisible: () => void;
  onOpacityChange: (opacity: number) => void;
  onDraftAlignChange: (next: SplatAlign) => void;
  onToggleGizmo: () => void;
  onGizmoModeChange: (mode: SplatGizmoMode) => void;
  onSplatsChanged: (next: SplatCapture[], selectId?: string | null) => void;
  onClose: () => void;
}

export function SplatPanel({
  splats,
  activeSplatId,
  splatVisible,
  splatOpacity,
  draftAlign,
  gizmoEnabled,
  gizmoMode,
  cameraMode,
  status,
  onSelectSplat,
  onToggleVisible,
  onOpacityChange,
  onDraftAlignChange,
  onToggleGizmo,
  onGizmoModeChange,
  onSplatsChanged,
  onClose,
}: SplatPanelProps) {
  const isMobile = useMemo(() => detectMobileDevice(), []);
  const activeSplat = useMemo(
    () => splats.find((s) => s.id === activeSplatId) ?? null,
    [splats, activeSplatId]
  );

  const [showUpload, setShowUpload] = useState(splats.length === 0);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadLabel, setUploadLabel] = useState('');
  const [uploadDate, setUploadDate] = useState(todayIso);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [savingAlign, setSavingAlign] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [alignError, setAlignError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const isDirty = useMemo(() => {
    if (!activeSplat || !draftAlign) return false;
    return JSON.stringify(activeSplat.align) !== JSON.stringify(draftAlign);
  }, [activeSplat, draftAlign]);

  const handleFilePick = (file: File | null) => {
    setUploadError(null);
    if (!file) {
      setUploadFile(null);
      return;
    }
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.spz') && !lower.endsWith('.splat')) {
      setUploadError('Please select a .spz or .splat file.');
      setUploadFile(null);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError(`File is ${formatBytes(file.size)} — max upload size is 200 MB.`);
      setUploadFile(null);
      return;
    }
    setUploadFile(file);
    if (!uploadLabel.trim()) {
      const base = file.name.replace(/\.(spz|splat)$/i, '').replace(/[_-]+/g, ' ').trim();
      setUploadLabel(base.slice(0, 60));
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) return;
    setUploadError(null);
    setUploadProgress(0);
    try {
      const res = await api.uploadSplat(
        uploadFile,
        { label: uploadLabel.trim() || `Splat ${uploadDate}`, date: uploadDate },
        (pct) => setUploadProgress(pct)
      );
      const nextList = [res.splat, ...splats.filter((s) => s.id !== res.splat.id)];
      onSplatsChanged(nextList, res.splat.id);
      setUploadFile(null);
      setUploadLabel('');
      setUploadProgress(null);
      setShowUpload(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      setUploadProgress(null);
      setUploadError(err instanceof Error ? err.message : 'Upload failed');
    }
  };

  const handleSaveAlign = async () => {
    if (!activeSplat || !draftAlign) return;
    setSavingAlign(true);
    setAlignError(null);
    try {
      const res = await api.updateSplat(activeSplat.id, { align: draftAlign });
      const nextList = splats.map((s) => (s.id === res.splat.id ? res.splat : s));
      onSplatsChanged(nextList, res.splat.id);
      setSavedFeedback(true);
      setTimeout(() => setSavedFeedback(false), 1800);
    } catch (err) {
      setAlignError(err instanceof Error ? err.message : 'Failed to save alignment');
    } finally {
      setSavingAlign(false);
    }
  };

  const handleResetAlign = () => {
    if (!activeSplat) return;
    onDraftAlignChange({
      position: [0, 0, 0],
      rotationDeg: [0, 0, 0],
      scale: [1, 1, 1],
    });
  };

  const handleDelete = async () => {
    if (!activeSplat) return;
    if (!(await confirmAction({ title: `Delete splat "${activeSplat.label}"?`, body: 'The file is removed from the server.' }))) {
      return;
    }
    setDeleting(true);
    setAlignError(null);
    try {
      await api.deleteSplat(activeSplat.id);
      const remaining = splats.filter((s) => s.id !== activeSplat.id);
      onSplatsChanged(remaining, remaining[0]?.id ?? null);
    } catch (err) {
      setAlignError(err instanceof Error ? err.message : 'Failed to delete splat');
    } finally {
      setDeleting(false);
    }
  };

  const updateAxis = (
    field: 'position' | 'rotationDeg' | 'scale',
    idx: 0 | 1 | 2,
    raw: string
  ) => {
    if (!draftAlign) return;
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    const next: SplatAlign = {
      position: [...draftAlign.position] as [number, number, number],
      rotationDeg: [...draftAlign.rotationDeg] as [number, number, number],
      scale: [...draftAlign.scale] as [number, number, number],
    };
    if (field === 'scale') {
      const clamped = Math.max(0.01, Math.min(50, val));
      next.scale[idx] = clamped;
    } else {
      next[field][idx] = val;
    }
    onDraftAlignChange(next);
  };

  const updateUniformScale = (raw: string) => {
    if (!draftAlign) return;
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    const clamped = Math.max(0.01, Math.min(50, val));
    onDraftAlignChange({
      ...draftAlign,
      scale: [clamped, clamped, clamped],
    });
  };

  return (
    <div className="absolute bottom-20 right-3 sm:right-4 z-30 w-84 sm:w-96 max-w-[calc(100vw-1.5rem)] max-h-[75vh] overflow-y-auto bg-white/95 sm:backdrop-blur-md border border-stone-200/90 shadow-xl rounded-2xl p-3.5 space-y-3 text-xs">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-200">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-violet-700 text-white flex items-center justify-center">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div>
            <div className="text-xs font-semibold text-stone-900 leading-tight">
              Gaussian Splatting
            </div>
            <div className="text-[10px] text-stone-500 leading-tight">
              Super Admin · Spark.js (.spz / .splat)
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowUpload((v) => !v)}
            className={`px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
              showUpload
                ? 'bg-violet-700 text-white'
                : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
            }`}
            title="Upload a .spz or .splat file (up to 200 MB)"
          >
            <Upload className="w-3 h-3" />
            Upload
          </button>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 cursor-pointer"
            title="Close Gaussian Splatting panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Mobile GPU memory warning */}
      {isMobile && (
        <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-900">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
          <span>
            <strong>Desktop recommended:</strong> Large <code>.spz</code> / <code>.splat</code> captures can exceed mobile GPU memory and reload the tab.
          </span>
        </div>
      )}

      {/* Upload Form */}
      {showUpload && (
        <form
          onSubmit={handleUploadSubmit}
          className="rounded-xl bg-stone-50 border border-stone-200 p-2.5 space-y-2"
        >
          <div className="text-[11px] font-semibold text-stone-700">
            Upload .spz / .splat (up to 200 MB)
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".spz,.splat"
            onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
            className="block w-full text-[11px] text-stone-700 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-[11px] file:font-medium file:bg-violet-100 file:text-violet-800 hover:file:bg-violet-200 cursor-pointer"
          />
          {uploadFile && (
            <div className="text-[10px] text-stone-500">
              Selected: <span className="font-medium text-stone-700">{uploadFile.name}</span> ({formatBytes(uploadFile.size)})
            </div>
          )}
          <div className="grid grid-cols-2 gap-1.5">
            <label className="block space-y-0.5">
              <span className="text-[10px] text-stone-500">Capture date</span>
              <input
                type="date"
                value={uploadDate}
                onChange={(e) => setUploadDate(e.target.value)}
                className="w-full rounded-lg border border-stone-300 bg-white px-2 py-1 text-[11px]"
                required
              />
            </label>
            <label className="block space-y-0.5">
              <span className="text-[10px] text-stone-500">Label</span>
              <input
                type="text"
                value={uploadLabel}
                onChange={(e) => setUploadLabel(e.target.value)}
                placeholder="e.g. Roof orbit"
                maxLength={80}
                className="w-full rounded-lg border border-stone-300 bg-white px-2 py-1 text-[11px]"
              />
            </label>
          </div>

          {uploadProgress !== null && (
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-stone-600">
                <span>Streaming to server…</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-stone-200 overflow-hidden">
                <div
                  className="h-full bg-violet-600 transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {uploadError && (
            <div className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded-lg px-2 py-1">
              {uploadError}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[10px] text-stone-400">
              Stored in <code>/data/uploads/splats/</code> (excluded from daily backups)
            </span>
            <button
              type="submit"
              disabled={!uploadFile || uploadProgress !== null}
              className="px-3 py-1 rounded-lg bg-violet-700 hover:bg-violet-800 disabled:opacity-50 text-white text-[11px] font-medium cursor-pointer shrink-0"
            >
              {uploadProgress !== null ? 'Uploading…' : 'Upload'}
            </button>
          </div>
        </form>
      )}

      {/* Capture Selector & Visibility */}
      {splats.length === 0 ? (
        <div className="text-center py-3 text-stone-500 text-[11px]">
          No Gaussian Splats uploaded yet. Export a compact <code>.spz</code> from PostShot, Polycam, or Luma (see <code>docs/SPLATTING-GUIDE.md</code>).
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5">
            <select
              value={activeSplatId ?? ''}
              onChange={(e) => onSelectSplat(e.target.value || null)}
              className="flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-[11px] font-medium text-stone-800"
            >
              {splats.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.date} · {s.label} (.{s.format}, {formatBytes(s.fileSizeBytes)})
                </option>
              ))}
            </select>

            <button
              onClick={onToggleVisible}
              disabled={!activeSplat}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0 ${
                splatVisible
                  ? 'bg-violet-700 text-white'
                  : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
              }`}
              title="Toggle Gaussian Splat visibility independently of House 9 & 11"
            >
              {splatVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              {splatVisible ? 'On' : 'Off'}
            </button>
          </div>

          {status.loading && (
            <div className="flex items-center gap-1.5 text-[11px] text-violet-700 bg-violet-50 border border-violet-200 rounded-lg px-2.5 py-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Loading splat into Spark.js…
            </div>
          )}

          {status.error && (
            <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
              {status.error}
            </div>
          )}

          {activeSplat && draftAlign && (
            <>
              {/* Splat Opacity */}
              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px] text-stone-600">
                  <span>Splat opacity</span>
                  <span className="font-medium text-stone-900">{Math.round(splatOpacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={splatOpacity}
                  onChange={(e) => onOpacityChange(Number(e.target.value))}
                  className="w-full accent-violet-700"
                />
              </label>

              {/* 3D Alignment Gizmo Controls */}
              <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-stone-700 flex items-center gap-1">
                    <Box className="w-3.5 h-3.5 text-violet-700" />
                    3D Alignment Gizmo
                  </span>
                  <button
                    onClick={onToggleGizmo}
                    disabled={!splatVisible}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer disabled:opacity-40 ${
                      gizmoEnabled && splatVisible
                        ? 'bg-violet-700 text-white'
                        : 'bg-white border border-stone-300 text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    {gizmoEnabled && splatVisible ? 'Gizmo Active' : 'Enable Gizmo'}
                  </button>
                </div>

                {gizmoEnabled && cameraMode !== 'orbit' && (
                  <div className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2 py-1">
                    Switch to <strong>Orbit</strong> camera mode to drag the 3D gizmo handles.
                  </div>
                )}

                {gizmoEnabled && splatVisible && (
                  <div className="grid grid-cols-3 gap-1">
                    {([
                      ['translate', 'Move', Move],
                      ['rotate', 'Rotate', RotateCw],
                      ['scale', 'Scale', Maximize2],
                    ] as const).map(([mode, label, Icon]) => (
                      <button
                        key={mode}
                        onClick={() => onGizmoModeChange(mode)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer ${
                          gizmoMode === mode
                            ? 'bg-stone-900 text-white'
                            : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-100'
                        }`}
                      >
                        <Icon className="w-3 h-3" />
                        {label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Numeric precision inputs */}
                <div className="space-y-1.5 pt-0.5">
                  <div className="grid grid-cols-4 items-center gap-1">
                    <span className="text-[10px] text-stone-500">Pos (m)</span>
                    {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                      <label key={axis} className="relative">
                        <span className="absolute left-1.5 top-1 text-[9px] text-stone-400">{axis}</span>
                        <input
                          type="number"
                          step={0.1}
                          value={draftAlign.position[idx]}
                          onChange={(e) => updateAxis('position', idx as 0 | 1 | 2, e.target.value)}
                          className="w-full rounded border border-stone-300 bg-white pl-4 pr-1 py-0.5 text-[11px] text-right"
                        />
                      </label>
                    ))}
                  </div>

                  <div className="grid grid-cols-4 items-center gap-1">
                    <span className="text-[10px] text-stone-500">Rot (°)</span>
                    {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                      <label key={axis} className="relative">
                        <span className="absolute left-1.5 top-1 text-[9px] text-stone-400">{axis}</span>
                        <input
                          type="number"
                          step={1}
                          value={draftAlign.rotationDeg[idx]}
                          onChange={(e) => updateAxis('rotationDeg', idx as 0 | 1 | 2, e.target.value)}
                          className="w-full rounded border border-stone-300 bg-white pl-4 pr-1 py-0.5 text-[11px] text-right"
                        />
                      </label>
                    ))}
                  </div>

                  <div className="grid grid-cols-4 items-center gap-1">
                    <span className="text-[10px] text-stone-500">Scale</span>
                    <input
                      type="number"
                      step={0.05}
                      min={0.01}
                      max={50}
                      value={draftAlign.scale[0]}
                      onChange={(e) => updateUniformScale(e.target.value)}
                      className="col-span-3 rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] text-right"
                      title="Uniform scale"
                    />
                  </div>
                </div>

                {alignError && (
                  <div className="text-[11px] text-red-600">{alignError}</div>
                )}

                <div className="flex items-center justify-between gap-1.5 pt-1">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={handleResetAlign}
                      className="px-2 py-1 rounded-lg bg-white border border-stone-300 hover:bg-stone-100 text-stone-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                      title="Reset alignment to origin"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset
                    </button>
                    <button
                      onClick={handleDelete}
                      disabled={deleting}
                      className="px-2 py-1 rounded-lg bg-white border border-red-200 hover:bg-red-50 text-red-600 text-[11px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      title="Delete this splat capture"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  <button
                    onClick={handleSaveAlign}
                    disabled={savingAlign || !isDirty}
                    className="px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                  >
                    {savedFeedback ? (
                      <>
                        <Check className="w-3 h-3" />
                        Saved
                      </>
                    ) : savingAlign ? (
                      'Saving…'
                    ) : (
                      'Save Alignment'
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
