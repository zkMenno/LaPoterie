import { Check, Gauge, X } from 'lucide-react';
import { useState } from 'react';
import {
  detectHardware,
  getPerfProfile,
  getQualityChoice,
  saveQualityChoice,
  type GpuTier,
  type QualityChoice,
} from '../lib/perfProfile';
import { getLastFps, getQualityOverride, useQuality } from '../lib/qualityState';

interface Props {
  onClose: () => void;
}

const TIER_LABEL: Record<GpuTier, string> = { low: 'Low', mid: 'Medium', high: 'High', ultra: 'Ultra' };

const OPTIONS: { id: QualityChoice; hint: string }[] = [
  { id: 'auto', hint: 'Checks this computer, then adjusts while you look around' },
  { id: 'low', hint: 'Phones and old computers. Smoothest, simplest picture' },
  { id: 'mid', hint: 'Laptops with built-in graphics. No soft shadows in corners' },
  { id: 'high', hint: 'Computers with a graphics card. Soft corner shadows, rounded furniture, smoother edges' },
  { id: 'ultra', hint: 'Strong graphics cards. Sharper textures and shadows, smoothest edges' },
];

/**
 * Graphics quality setting, saved per device (not per account: the same person can use a
 * phone and a desktop). Auto = the hardware check in perfProfile.ts + the adaptive ladder.
 * A new choice reloads the page, because textures and shadow maps are sized at start.
 */
export function GraphicsQualityModal({ onClose }: Props) {
  const saved = getQualityChoice();
  const [choice, setChoice] = useState<QualityChoice>(saved);
  const [saveFailed, setSaveFailed] = useState(false);
  const hw = detectHardware();
  const live = useQuality();
  const tier = getPerfProfile().tier;
  const urlOverride = getQualityOverride();

  const apply = () => {
    if (choice === saved) {
      onClose();
      return;
    }
    if (!saveQualityChoice(choice)) {
      setSaveFailed(true);
      return;
    }
    window.location.reload();
  };

  // Supersampling as the gain over the screen's own pixels (a Retina Mac at 3.0 vs 2.0 = 1.5×).
  const gain = live.dpr ? live.dpr / (window.devicePixelRatio || 1) : 1;
  // Frame rate just before the dialog opened (its blurred backdrop costs frames itself).
  const [fps] = useState(getLastFps);
  const liveParts = [
    TIER_LABEL[tier],
    fps > 0 ? `${Math.round(fps)} fps` : null,
    gain > 1.01 ? `${Number(gain.toFixed(2))}× sharpness` : null,
    live.ao ? 'corner shadows on' : null,
    live.bevels ? 'rounded furniture' : null,
  ].filter(Boolean);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="gfx-quality-title"
    >
      <div
        className="w-full max-w-md max-h-[85dvh] overflow-y-auto bg-white rounded-2xl shadow-2xl border border-stone-200 p-5 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center shadow-xs">
              <Gauge className="w-5 h-5" />
            </div>
            <div>
              <h2 id="gfx-quality-title" className="text-base font-semibold text-stone-900">
                Graphics quality
              </h2>
              <p className="text-xs text-stone-500">Saved on this device only</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close graphics quality"
            className="p-1.5 rounded-lg text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div role="radiogroup" aria-label="Graphics quality" className="space-y-1.5">
          {OPTIONS.map((o) => {
            const selected = choice === o.id;
            const label = o.id === 'auto' ? `Auto (${TIER_LABEL[hw.tier]} for this device)` : TIER_LABEL[o.id];
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setChoice(o.id)}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl border flex items-start gap-3 cursor-pointer transition ${
                  selected
                    ? 'border-emerald-600 bg-emerald-50/70'
                    : 'border-stone-200 hover:bg-stone-50'
                }`}
              >
                <span
                  className={`mt-0.5 w-4 h-4 shrink-0 rounded-full border flex items-center justify-center ${
                    selected ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-300'
                  }`}
                >
                  {selected && <Check className="w-3 h-3" />}
                </span>
                <span>
                  <span className="block text-sm font-semibold text-stone-900">
                    {label}
                    {o.id === 'auto' && <span className="ml-1.5 text-[10px] font-semibold text-emerald-700">Recommended</span>}
                  </span>
                  <span className="block text-xs text-stone-500">{o.hint}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="rounded-xl bg-stone-50 border border-stone-200/80 px-3.5 py-2.5 text-xs text-stone-600 space-y-0.5">
          <div>
            <strong className="text-stone-900">Now:</strong> {liveParts.join(' · ')}
          </div>
          {hw.gpu && <div className="truncate" title={hw.gpu}>Graphics: {hw.gpu}</div>}
          {saveFailed && (
            <div className="text-amber-700">
              This browser does not allow saving settings (private window?). Auto stays on.
            </div>
          )}
          {urlOverride && (
            <div className="text-amber-700">
              The link contains ?quality={urlOverride}, which wins over this setting.
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl text-xs font-medium text-stone-600 hover:bg-stone-100 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={apply}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer"
          >
            {choice === saved ? 'Done' : 'Apply (reloads the view)'}
          </button>
        </div>
      </div>
    </div>
  );
}
