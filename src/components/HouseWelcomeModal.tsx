import { ArrowRight, Compass, Footprints, Home, X } from 'lucide-react';

interface Props {
  onSelectHouse: (houseId: 9 | 11) => void;
  onDismiss: () => void;
}

const HOUSE_OPTIONS: Array<{
  id: 11 | 9;
  title: string;
  numberLabel: string;
  address: string;
  badgeClass: string;
  cardHoverClass: string;
}> = [
  {
    id: 11,
    title: "Tim & Chloe's House",
    numberLabel: 'No. 11',
    address: 'House 11',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-200',
    cardHoverClass: 'hover:border-amber-400 hover:bg-amber-50/60 focus-visible:ring-amber-500',
  },
  {
    id: 9,
    title: "Josy & Menno's House",
    numberLabel: 'No. 9',
    address: 'House 9',
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-200',
    cardHoverClass: 'hover:border-emerald-400 hover:bg-emerald-50/60 focus-visible:ring-emerald-600',
  },
];

/**
 * First-load prompt letting visitors pick House #11 (Tim & Chloe) or House #9 (Josy & Menno)
 * to start in Walking mode 10 m in front of its front door.
 */
export function HouseWelcomeModal({ onSelectHouse, onDismiss }: Props) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onDismiss}
      role="dialog"
      aria-modal="true"
      aria-labelledby="house-welcome-title"
    >
      <div
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-stone-200 p-5 sm:p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shadow-xs shrink-0">
              <Home className="w-5 h-5" />
            </div>
            <div>
              <h2 id="house-welcome-title" className="text-base sm:text-lg font-semibold text-stone-900">
                Welcome to La Poterie
              </h2>
              <p className="text-xs text-stone-500">
                Which house would you like to visit first?
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close and view full site"
            className="p-1.5 rounded-lg text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {HOUSE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSelectHouse(opt.id)}
              className={`group text-left rounded-2xl border border-stone-200 bg-stone-50/70 p-4 transition shadow-2xs cursor-pointer focus:outline-none focus-visible:ring-2 ${opt.cardHoverClass}`}
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${opt.badgeClass}`}
                >
                  {opt.numberLabel}
                </span>
                <ArrowRight className="w-4 h-4 text-stone-400 group-hover:text-stone-700 group-hover:translate-x-0.5 transition" />
              </div>
              <div className="text-sm font-semibold text-stone-900">{opt.title}</div>
              <div className="text-xs text-stone-500 mt-0.5">{opt.address}</div>
              <div className="mt-3 pt-2.5 border-t border-stone-200/80 flex items-center gap-1.5 text-[11px] font-medium text-stone-600">
                <Footprints className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                Start outside front door
              </div>
            </button>
          ))}
        </div>

        <div className="flex items-center justify-center pt-1">
          <button
            type="button"
            onClick={onDismiss}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500 hover:text-stone-800 cursor-pointer"
          >
            <Compass className="w-3.5 h-3.5" />
            Or explore the full site from above
          </button>
        </div>
      </div>
    </div>
  );
}
