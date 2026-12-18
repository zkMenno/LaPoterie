import { Compass, Footprints, HelpCircle, Keyboard, Map, Mouse, Smartphone, X } from 'lucide-react';
import { useNavKeyHints } from '../lib/useNavKeyHints';

interface Props {
  onClose: () => void;
}

/**
 * Clean, plain-English navigation guide explaining how to orbit, pan, zoom, and walk
 * through La Poterie 3D on both desktop (mouse + keyboard) and phone/tablet (touch).
 */
export function NavigationHelpModal({ onClose }: Props) {
  const keyHints = useNavKeyHints();
  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="nav-help-title"
    >
      <div
        className="w-full max-w-lg max-h-[85dvh] overflow-y-auto bg-white rounded-2xl shadow-2xl border border-stone-200 p-5 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center shadow-xs">
              <HelpCircle className="w-5 h-5" />
            </div>
            <div>
              <h2 id="nav-help-title" className="text-base font-semibold text-stone-900">
                How to Navigate in 3D
              </h2>
              <p className="text-xs text-stone-500">Houses 9 & 11</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help"
            className="p-1.5 rounded-lg text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Desktop Mouse & Trackpad */}
        <section className="rounded-xl bg-stone-50 border border-stone-200/80 p-3.5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-stone-700">
            <Mouse className="w-3.5 h-3.5 text-emerald-700" />
            Mouse &amp; Trackpad
          </div>
          <ul className="text-xs text-stone-600 space-y-1.5">
            <li><strong className="text-stone-900">Left-click + drag:</strong> Look around or rotate around the houses</li>
            <li><strong className="text-stone-900">Right-click + drag</strong> (or two-finger drag): Slide across the land</li>
            <li><strong className="text-stone-900">Scroll wheel / pinch:</strong> Zoom in close or pull out to see the surroundings</li>
            <li><strong className="text-stone-900">Click a house or its label:</strong> Fly straight to its front door</li>
            <li><strong className="text-stone-900">Click the Compass:</strong> Face due North</li>
          </ul>
        </section>

        {/* Keyboard */}
        <section className="rounded-xl bg-stone-50 border border-stone-200/80 p-3.5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-stone-700">
            <Keyboard className="w-3.5 h-3.5 text-emerald-700" />
            Keyboard Shortcuts
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-stone-600">
            <div><kbd className="px-1.5 py-0.5 rounded bg-white border border-stone-300 font-mono text-[10px]">{keyHints.move.split(' / ')[0].split('').join(' ')}</kbd> or Arrows — Move{keyHints.move.includes(' / ') ? ` (${keyHints.move.split(' / ')[1]} also works)` : ''}</div>
            <div><kbd className="px-1.5 py-0.5 rounded bg-white border border-stone-300 font-mono text-[10px]">{keyHints.updown.split(' / ')[0].split('-')[0]}</kbd> / <kbd className="px-1.5 py-0.5 rounded bg-white border border-stone-300 font-mono text-[10px]">E</kbd> — Up / down</div>
            <div><kbd className="px-1.5 py-0.5 rounded bg-white border border-stone-300 font-mono text-[10px]">Shift</kbd> — Run (2× speed)</div>
            <div><kbd className="px-1.5 py-0.5 rounded bg-white border border-stone-300 font-mono text-[10px]">Space</kbd> / <kbd className="px-1.5 py-0.5 rounded bg-white border border-stone-300 font-mono text-[10px]">0</kbd> — Open / close door</div>
            <div><kbd className="px-1.5 py-0.5 rounded bg-white border border-stone-300 font-mono text-[10px]">Esc</kbd> — Close open panels</div>
          </div>
        </section>

        {/* Phone & Tablet */}
        <section className="rounded-xl bg-stone-50 border border-stone-200/80 p-3.5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-stone-700">
            <Smartphone className="w-3.5 h-3.5 text-emerald-700" />
            Phone &amp; Tablet
          </div>
          <ul className="text-xs text-stone-600 space-y-1.5">
            <li><strong className="text-stone-900">1-finger drag:</strong> Rotate or look around</li>
            <li><strong className="text-stone-900">2-finger pinch / drag:</strong> Zoom in &amp; out, or slide across the land</li>
            <li><strong className="text-stone-900">Tap a house or door:</strong> Fly to the front door, or open/close doors</li>
            <li><strong className="text-stone-900">Menu (☰):</strong> Sun &amp; daylight, Drone photos, Layers, Guided Tour &amp; Sign in</li>
          </ul>
        </section>

        {/* Camera Modes */}
        <section className="grid grid-cols-3 gap-2 text-[11px]">
          <div className="rounded-xl border border-stone-200 p-2.5 text-center space-y-1">
            <Compass className="w-4 h-4 mx-auto text-emerald-700" />
            <div className="font-semibold text-stone-900">Orbit</div>
            <div className="text-stone-500">Fly around the land &amp; houses</div>
          </div>
          <div className="rounded-xl border border-stone-200 p-2.5 text-center space-y-1">
            <Footprints className="w-4 h-4 mx-auto text-emerald-700" />
            <div className="font-semibold text-stone-900">Walk</div>
            <div className="text-stone-500">Stroll right where you are</div>
          </div>
          <div className="rounded-xl border border-stone-200 p-2.5 text-center space-y-1">
            <Map className="w-4 h-4 mx-auto text-emerald-700" />
            <div className="font-semibold text-stone-900">Plan</div>
            <div className="text-stone-500">Top-down cutaway floor plan</div>
          </div>
        </section>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
        >
          Start Exploring
        </button>
      </div>
    </div>
  );
}
