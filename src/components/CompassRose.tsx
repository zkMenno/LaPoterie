import { useEffect, useRef } from 'react';
import { useNavKeyHints } from '../lib/useNavKeyHints';
import { navInput, requestAlignNorth } from '../lib/navInput';

interface Props {
  /** Sun compass azimuth in degrees [0, 360): 0 = N, 90 = E, 180 = S, 270 = W */
  sunAzimuthDeg: number;
  /** Whether the sun is currently above the horizon */
  sunIsDay: boolean;
  /** Optional callback fired in addition to requesting due-North camera alignment */
  onAlignNorth?: () => void;
}

/**
 * Always-visible live N/E/S/W compass rose synced at 60fps to the 3D camera azimuth
 * via RAF (zero per-frame React re-renders), with a subtle sun-direction rim indicator.
 * Clicking smoothly aligns the camera due North.
 */
export function CompassRose({ sunAzimuthDeg, sunIsDay, onAlignNorth }: Props) {
  const keyHints = useNavKeyHints();
  const dialSvgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    let lastDeg = Number.NaN;

    const tick = () => {
      const az = navInput.cameraAzimuthDeg;
      if (dialSvgRef.current && (Number.isNaN(lastDeg) || Math.abs(az - lastDeg) > 0.02)) {
        lastDeg = az;
        // Rotate dial opposite to camera azimuth so the direction the camera faces sits at 12 o'clock
        dialSvgRef.current.style.transform = `rotate(${(-az).toFixed(2)}deg)`;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  // Sun marker coordinates on the outer ring of the rotating dial (0° = North / top)
  const sunRad = (sunAzimuthDeg * Math.PI) / 180;
  const sunRingR = 25.5;
  const sunX = 32 + sunRingR * Math.sin(sunRad);
  const sunY = 32 - sunRingR * Math.cos(sunRad);

  const handleClick = () => {
    requestAlignNorth();
    onAlignNorth?.();
  };

  return (
    <div className="relative group pointer-events-auto">
      <button
        type="button"
        onClick={handleClick}
        className="relative w-14 h-14 sm:w-15 sm:h-15 rounded-full bg-white/95 sm:backdrop-blur-md border border-stone-300/90 shadow-lg ring-1 ring-stone-950/15 hover:shadow-xl hover:border-emerald-500/80 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 transition flex items-center justify-center cursor-pointer select-none overflow-hidden"
        title={`Live Compass — click to align due North · Keys: ${keyHints.move} / Arrows / ${keyHints.updown} / Shift`}
        aria-label={`Compass rose — click to align camera due North. Keyboard shortcuts: ${keyHints.move} or Arrow keys to move, ${keyHints.updown} for elevation, Shift for faster speed`}
      >
        {/* Fixed outer bezel + top 12-o'clock heading pointer */}
        <svg viewBox="0 0 64 64" className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
          <polygon points="32,1.5 29.4,5.5 34.6,5.5" fill="#047857" />
          <circle cx="32" cy="32" r="25.5" fill="none" stroke="#d6d3d1" strokeWidth="1.1" />
        </svg>

        {/* GPU-composited rotating compass dial (no React style.transform prop so re-renders never reset it) */}
        <svg
          ref={dialSvgRef}
          viewBox="0 0 64 64"
          className="relative w-full h-full block will-change-transform origin-center pointer-events-none"
          aria-hidden="true"
        >
          {/* Intercardinal degree ticks (NE, SE, SW, NW) */}
          {[45, 135, 225, 315].map((deg) => (
            <line
              key={deg}
              x1="32"
              y1="7.5"
              x2="32"
              y2="10.2"
              stroke="#a8a29e"
              strokeWidth="1.1"
              strokeLinecap="round"
              transform={`rotate(${deg} 32 32)`}
            />
          ))}

          {/* Cardinal labels */}
          <text
            x="32"
            y="14.5"
            textAnchor="middle"
            fontSize="8.6"
            fontWeight="700"
            fill="#dc2626"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            N
          </text>
          <text
            x="51"
            y="34.8"
            textAnchor="middle"
            fontSize="7.4"
            fontWeight="600"
            fill="#44403c"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            E
          </text>
          <text
            x="32"
            y="54.2"
            textAnchor="middle"
            fontSize="7.4"
            fontWeight="600"
            fill="#44403c"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            S
          </text>
          <text
            x="13"
            y="34.8"
            textAnchor="middle"
            fontSize="7.4"
            fontWeight="600"
            fill="#44403c"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            W
          </text>

          {/* Crisp two-tone compass needle (Red = North, Slate = South) */}
          <polygon points="32,18.5 34.8,32 29.2,32" fill="#dc2626" />
          <polygon points="32,45.5 34.8,32 29.2,32" fill="#78716c" />
          <circle cx="32" cy="32" r="2.2" fill="#ffffff" stroke="#44403c" strokeWidth="1.2" />

          {/* Subtle sun-direction indicator on the rim */}
          <g opacity={sunIsDay ? 0.98 : 0.45}>
            {sunIsDay && <circle cx={sunX} cy={sunY} r="4.8" fill="#f59e0b" opacity="0.26" />}
            <circle
              cx={sunX}
              cy={sunY}
              r="2.7"
              fill={sunIsDay ? '#d97706' : '#475569'}
              stroke="#ffffff"
              strokeWidth="1"
            />
          </g>
        </svg>
      </button>

      {/* Subtle hover/focus keyboard shortcut tooltip (desktop) */}
      <div
        role="tooltip"
        className="hidden sm:block pointer-events-none absolute right-full top-1/2 -translate-y-1/2 mr-2 whitespace-nowrap rounded-lg bg-stone-900/92 text-white border border-white/15 shadow-lg px-2.5 py-1.5 text-[10px] leading-tight opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
      >
        <div className="font-semibold">Click: Align due North</div>
        <div className="text-stone-300 mt-0.5">{keyHints.move} / Arrows · {keyHints.updown} · Shift</div>
      </div>
    </div>
  );
}
