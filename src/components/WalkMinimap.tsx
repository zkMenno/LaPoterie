import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Compass, Map as MapIcon, ZoomIn, ZoomOut } from 'lucide-react';
import type { HouseMeta, Parcel } from '../types';
import { buildHouseCollisionMap, type HouseCollisionMap } from '../lib/wallCollision';

export type MinimapSize = 's' | 'm' | 'l' | 'xl';

const SIZE_STORAGE_KEY = 'lapoterie.minimapSize';
const SIZE_CHANGE_EVENT = 'lapoterie:minimap-size';

const MINIMAP_SIZES: ReadonlyArray<{
  id: MinimapSize;
  label: string;
  title: string;
  widthClass: string;
}> = [
  { id: 's', label: 'S', title: 'Small minimap', widthClass: 'w-[120px] sm:w-44' },
  { id: 'm', label: 'M', title: 'Medium minimap', widthClass: 'w-[180px] sm:w-64' },
  {
    id: 'l',
    label: 'L',
    title: 'Large minimap',
    widthClass: 'w-[min(260px,calc(100vw-24px))] sm:w-[360px]',
  },
  {
    id: 'xl',
    label: 'XL',
    title: 'Extra large minimap',
    widthClass:
      'w-[min(340px,calc(100vw-24px),calc(100dvh-160px))] sm:w-[min(480px,calc(100vw-104px),calc(100dvh-180px))]',
  },
];

function isMinimapSize(v: string | null): v is MinimapSize {
  return v === 's' || v === 'm' || v === 'l' || v === 'xl';
}

function readInitialSize(): MinimapSize {
  if (typeof window === 'undefined') return 's';
  try {
    const saved = window.localStorage.getItem(SIZE_STORAGE_KEY);
    if (isMinimapSize(saved)) return saved;
  } catch {
    // Ignore storage errors (private browsing, etc.)
  }
  return 's';
}

export interface WalkerPose {
  x: number;
  z: number;
  yaw: number;
  houseId: number | null;
  roomName: string | null;
}

interface Props {
  houses: HouseMeta[];
  parcels: Parcel[];
  walkerPoseRef: MutableRefObject<WalkerPose>;
  onTeleport: (x: number, z: number) => void;
  collisionMaps?: Map<number, HouseCollisionMap>;
  locationLabel?: string;
}

/**
 * Live 2D architectural Minimap with 60fps directional view cone (animated via RAF,
 * zero per-frame React re-renders), walls + doorways, House/Site zoom toggle,
 * S/M/L/XL size presets, and tap-to-teleport.
 */
export function WalkMinimap({ houses, parcels, walkerPoseRef, onTeleport, collisionMaps, locationLabel }: Props) {
  const [zoomMode, setZoomMode] = useState<'house' | 'site'>('house');
  const [size, setSize] = useState<MinimapSize>(readInitialSize);
  const [collapsed, setCollapsed] = useState(false);
  const [focusHouseId, setFocusHouseId] = useState<number>(9);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const coneGroupRef = useRef<SVGGElement | null>(null);

  // Keep mobile and desktop instances in sync when viewport resizes across lg
  useEffect(() => {
    const onSizeSync = (e: Event) => {
      const next = (e as CustomEvent<MinimapSize>).detail;
      if (isMinimapSize(next)) setSize(next);
    };
    window.addEventListener(SIZE_CHANGE_EVENT, onSizeSync);
    return () => window.removeEventListener(SIZE_CHANGE_EVENT, onSizeSync);
  }, []);

  const handleSizeChange = (next: MinimapSize) => {
    setSize(next);
    try {
      window.localStorage.setItem(SIZE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors (private browsing, etc.)
    }
    window.dispatchEvent(new CustomEvent<MinimapSize>(SIZE_CHANGE_EVENT, { detail: next }));
  };

  const maps = useMemo(() => {
    if (collisionMaps) return collisionMaps;
    const m = new Map<number, HouseCollisionMap>();
    for (const h of houses) m.set(h.id, buildHouseCollisionMap(h));
    return m;
  }, [houses, collisionMaps]);

  // Animate walker dot + FOV cone smoothly via RAF without React state churn
  useEffect(() => {
    let rafId = 0;
    let lastHouseId = focusHouseId;
    let lastTransform = '';
    const tick = () => {
      const p = walkerPoseRef.current;
      if (coneGroupRef.current) {
        const deg = (-p.yaw * 180) / Math.PI;
        const nextTransform = `translate(${p.x.toFixed(2)}, ${p.z.toFixed(2)}) rotate(${deg.toFixed(1)})`;
        if (nextTransform !== lastTransform) {
          lastTransform = nextTransform;
          coneGroupRef.current.setAttribute('transform', nextTransform);
        }
      }
      if (p.houseId && p.houseId !== lastHouseId) {
        lastHouseId = p.houseId;
        setFocusHouseId(p.houseId);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [walkerPoseRef, focusHouseId]);

  const viewBox = useMemo(() => {
    if (zoomMode === 'site') {
      // Covers both parcels & houses cleanly
      return { x: -42, y: -62, w: 72, h: 80 };
    }
    const target = houses.find((h) => h.id === focusHouseId) ?? houses[0];
    if (!target) return { x: -30, y: -50, w: 60, h: 60 };
    const span = target.id === 11 ? 30 : 24;
    return {
      x: target.placement.x - span / 2,
      y: target.placement.z - span / 2,
      w: span,
      h: span,
    };
  }, [zoomMode, houses, focusHouseId]);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    e.stopPropagation();
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const wx = viewBox.x + nx * viewBox.w;
    const wz = viewBox.y + ny * viewBox.h;
    onTeleport(wx, wz);
  };

  const focusRing =
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1';

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        aria-expanded={false}
        aria-label="Show 2D architectural minimap"
        className={`pointer-events-auto h-10 px-3 rounded-full bg-white/92 sm:backdrop-blur-md border border-stone-200/90 shadow-md text-xs font-semibold text-stone-900 hover:bg-white flex items-center gap-1.5 cursor-pointer transition ${focusRing}`}
        title="Show 2D Minimap"
      >
        <MapIcon className="w-3.5 h-3.5 text-emerald-700" />
        <span className="max-w-[96px] truncate">{locationLabel || 'Map'}</span>
      </button>
    );
  }

  const activeSize = MINIMAP_SIZES.find((s) => s.id === size) ?? MINIMAP_SIZES[0];
  const coneLen = zoomMode === 'site' ? 11 : 4.6;
  const coneHalfW = coneLen * 0.52;
  const dotR = zoomMode === 'site' ? 1.45 : 0.55;

  return (
    <div
      role="region"
      aria-label="2D architectural minimap"
      onPointerDown={(e) => e.stopPropagation()}
      className={`pointer-events-auto bg-white/92 sm:backdrop-blur-md border border-stone-300/85 shadow-xl ring-1 ring-stone-950/10 rounded-2xl overflow-hidden transition-[width] duration-200 ease-out select-none ${activeSize.widthClass}`}
    >
      {/* Compact Header */}
      <div className="px-1.5 py-1 flex items-center justify-between gap-1 border-b border-stone-200/80 bg-stone-50/90">
        <div className="flex items-center gap-1 text-[10px] font-semibold text-stone-800 min-w-0">
          <Compass className="w-3 h-3 text-emerald-700 shrink-0" />
          <span className="truncate">{locationLabel || (zoomMode === 'site' ? 'Site' : `#${focusHouseId}`)}</span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setZoomMode((m) => (m === 'house' ? 'site' : 'house'))}
            aria-label={zoomMode === 'house' ? 'Zoom minimap out to full site' : 'Zoom minimap in to current house'}
            aria-pressed={zoomMode === 'site'}
            className={`w-6 h-6 rounded-md bg-stone-200/80 hover:bg-stone-300 text-stone-800 flex items-center justify-center cursor-pointer transition ${focusRing}`}
            title={zoomMode === 'house' ? 'Zoom out to full site' : 'Zoom in to current house'}
          >
            {zoomMode === 'house' ? (
              <ZoomOut className="w-3 h-3" />
            ) : (
              <ZoomIn className="w-3 h-3" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-label="Hide 2D minimap"
            aria-expanded={true}
            className={`w-6 h-6 rounded-md bg-stone-200/80 hover:bg-stone-300 text-xs font-semibold text-stone-800 flex items-center justify-center cursor-pointer transition ${focusRing}`}
            title="Hide minimap"
          >
            ×
          </button>
        </div>
      </div>

      {/* Interactive SVG Map */}
      <div className="relative bg-stone-100/95 aspect-square">
        {/* North indicator */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1.5 left-1.5 z-10 w-5 h-5 rounded-full bg-white/95 border border-stone-300 text-[9px] font-bold text-stone-900 flex items-center justify-center shadow-xs"
        >
          N
        </div>

        <svg
          ref={svgRef}
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
          onClick={handleSvgClick}
          role="img"
          aria-label="Interactive 2D floor plan minimap — click or tap anywhere to teleport"
          className="w-full h-full cursor-crosshair block"
        >
          <defs>
            <radialGradient id="walkerConeGrad" cx="50%" cy="100%" r="100%">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.5" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0.04" />
            </radialGradient>
          </defs>

          {/* Parcel fills + outer borders (House 9 internal diagonal between plot 9A & plot 9B omitted) */}
          {(() => {
            const edgeKey = (a: [number, number], b: [number, number]) => {
              const k1 = `${a[0].toFixed(2)},${a[1].toFixed(2)}`;
              const k2 = `${b[0].toFixed(2)},${b[1].toFixed(2)}`;
              return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
            };
            const h9Counts = new Map<string, number>();
            for (const p of parcels) {
              if (p.houseId !== 9) continue;
              for (let i = 0; i < p.points.length - 1; i++) {
                const k = edgeKey(p.points[i], p.points[i + 1]);
                h9Counts.set(k, (h9Counts.get(k) ?? 0) + 1);
              }
            }
            const sw = zoomMode === 'site' ? 0.35 : 0.16;
            const dash = zoomMode === 'site' ? '1.2 0.8' : '0.6 0.4';
            return parcels.map((p) => {
              if (p.houseId !== 9) {
                return (
                  <polygon
                    key={p.id}
                    points={p.points.map(([x, z]) => `${x},${z}`).join(' ')}
                    fill="rgba(245,158,11,0.06)"
                    stroke="#f59e0b"
                    strokeWidth={sw}
                    strokeDasharray={dash}
                  />
                );
              }
              const chains: string[] = [];
              let cur: string[] = [];
              for (let i = 0; i < p.points.length - 1; i++) {
                const a = p.points[i];
                const b = p.points[i + 1];
                if ((h9Counts.get(edgeKey(a, b)) ?? 0) > 1) {
                  if (cur.length >= 2) chains.push(cur.join(' '));
                  cur = [];
                } else {
                  if (cur.length === 0) cur.push(`${a[0]},${a[1]}`);
                  cur.push(`${b[0]},${b[1]}`);
                }
              }
              if (cur.length >= 2) chains.push(cur.join(' '));
              return (
                <g key={p.id}>
                  <polygon
                    points={p.points.map(([x, z]) => `${x},${z}`).join(' ')}
                    fill="rgba(16,185,129,0.06)"
                    stroke="none"
                  />
                  {chains.map((ptsStr, idx) => (
                    <polyline
                      key={`${p.id}-c-${idx}`}
                      points={ptsStr}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth={sw}
                      strokeDasharray={dash}
                    />
                  ))}
                </g>
              );
            });
          })()}

          {/* Houses: rooms, walls, doorways */}
          {houses.map((h) => {
            const cmap = maps.get(h.id);
            const isH9 = h.id === 9;
            return (
              <g
                key={h.id}
                transform={`translate(${h.placement.x}, ${h.placement.z}) rotate(${-h.placement.rotationDeg})`}
              >
                {/* Room floors */}
                {h.rooms.map((r) => {
                  const [x0, z0, x1, z1] = r.bounds;
                  const isTerrace = r.id.includes('terras');
                  return (
                    <rect
                      key={r.id}
                      x={x0}
                      y={z0}
                      width={x1 - x0}
                      height={z1 - z0}
                      fill={
                        isTerrace
                          ? isH9
                            ? '#e7d5be'
                            : '#e8e2d5'
                          : isH9
                            ? '#ffffff'
                            : '#fffbf0'
                      }
                      stroke="#d6d3d1"
                      strokeWidth={0.08}
                    />
                  );
                })}

                {/* Real collision walls */}
                {cmap?.rects.map((rect, idx) => (
                  <rect
                    key={idx}
                    x={rect.minX}
                    y={rect.minZ}
                    width={rect.maxX - rect.minX}
                    height={rect.maxZ - rect.minZ}
                    fill={rect.kind === 'exterior' ? '#292524' : '#78716c'}
                  />
                ))}

                {/* Doorway markers */}
                {cmap?.doorways.map((d, idx) => (
                  <line
                    key={`door-${idx}`}
                    x1={d.axis === 'x' ? d.x - d.width / 2 : d.x}
                    y1={d.axis === 'x' ? d.z : d.z - d.width / 2}
                    x2={d.axis === 'x' ? d.x + d.width / 2 : d.x}
                    y2={d.axis === 'x' ? d.z : d.z + d.width / 2}
                    stroke="#10b981"
                    strokeWidth={0.18}
                    strokeLinecap="round"
                  />
                ))}
              </g>
            );
          })}

          {/* Live walker dot + directional FOV view cone */}
          <g ref={coneGroupRef} transform="translate(0, 0) rotate(0)">
            <path
              d={`M 0 0 L ${-coneHalfW} ${-coneLen} A ${coneLen} ${coneLen} 0 0 1 ${coneHalfW} ${-coneLen} Z`}
              fill="url(#walkerConeGrad)"
            />
            <circle cx={0} cy={0} r={dotR * 1.65} fill="rgba(16,185,129,0.22)" />
            <circle cx={0} cy={0} r={dotR} fill="#059669" stroke="#ffffff" strokeWidth={dotR * 0.42} />
          </g>
        </svg>

        <div className="pointer-events-none absolute bottom-1 right-1.5 text-[9px] font-semibold text-stone-700 bg-white/92 border border-stone-200/80 px-1.5 py-0.5 rounded shadow-2xs">
          Tap to teleport
        </div>
      </div>

      {/* Size selector footer — right-aligned pill stays stationary on desktop bottom-right anchor */}
      <div className="px-1.5 py-1 border-t border-stone-200/80 bg-stone-50/90 flex items-center justify-between gap-1.5">
        <span className="hidden sm:inline text-[10px] font-medium text-stone-500 pl-0.5">Size</span>
        <div
          role="group"
          aria-label="Minimap size"
          className={`ml-auto flex items-center gap-0.5 bg-stone-200/75 p-0.5 rounded-lg ${
            size === 's' ? 'w-full sm:w-auto' : ''
          }`}
        >
          {MINIMAP_SIZES.map((opt) => {
            const active = size === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSizeChange(opt.id)}
                aria-label={opt.title}
                aria-pressed={active}
                title={opt.title}
                className={`h-5 px-1.5 rounded-md text-[10px] font-semibold cursor-pointer transition ${
                  size === 's' ? 'flex-1 sm:flex-none' : 'min-w-[24px]'
                } sm:min-w-[26px] ${
                  active
                    ? 'bg-emerald-700 text-white shadow-2xs'
                    : 'text-stone-700 hover:bg-white/85 hover:text-stone-950'
                } ${focusRing}`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
