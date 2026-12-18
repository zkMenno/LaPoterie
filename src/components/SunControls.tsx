import { useEffect, useMemo, useState } from 'react';
import SunCalc from 'suncalc';
import {
  ChevronDown,
  ChevronUp,
  Lamp,
  Pause,
  Play,
  Sun,
  Sunrise,
  Sunset,
  Sparkles,
} from 'lucide-react';
import type { HouseMeta } from '../types';
import { computeBioclimaticSummary } from '../lib/bioclimatic';
import type { InteriorLightMode } from './InteriorLights';

export interface SunState {
  dayOfYear: number; // 1..365
  minutesOfDay: number; // 300..1380 (05:00..23:00 so evening lights can be explored!)
}

export function dateFromSunState(s: SunState): Date {
  const year = 2026;
  const d = new Date(Date.UTC(year, 0, s.dayOfYear, 0, 0, 0));
  // France CET (+1) in winter, CEST (+2) late March..late Oct
  const isDst = s.dayOfYear >= 88 && s.dayOfYear <= 298;
  const offsetHours = isDst ? 2 : 1;
  const utcMinutes = s.minutesOfDay - offsetHours * 60;
  d.setUTCMinutes(utcMinutes);
  return d;
}

export function computeSunVector(s: SunState, lat: number, lon: number) {
  const date = dateFromSunState(s);
  const pos = SunCalc.getPosition(date, lat, lon);
  // suncalc azimuth: 0 = South, +PI/2 = West, -PI/2 = East
  // Three.js world: +X = East, -Z = North, +Z = South, +Y = Up
  const alt = pos.altitude;
  const az = pos.azimuth;
  const dist = 110;
  const cosAlt = Math.cos(alt);
  const x = -Math.sin(az) * cosAlt * dist;
  const y = Math.sin(alt) * dist;
  const z = Math.cos(az) * cosAlt * dist;
  return {
    position: [x, Math.max(y, -15), z] as [number, number, number],
    altitudeDeg: (alt * 180) / Math.PI,
    azimuthDeg: ((az * 180) / Math.PI + 180) % 360,
    isDay: alt > -0.02,
    isTwilight: alt <= 0.14 && alt > -0.1,
    isWinterSeason: s.dayOfYear < 85 || s.dayOfYear > 315,
  };
}

function formatDay(dayOfYear: number): string {
  const d = new Date(Date.UTC(2026, 0, dayOfYear));
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function formatTime(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = Math.floor(mins % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

interface Props {
  sun: SunState;
  onChange: (next: SunState) => void;
  lat: number;
  lon: number;
  activeHouse?: HouseMeta;
  lightMode: InteriorLightMode;
  onLightModeChange: (mode: InteriorLightMode) => void;
  /** Render inside a drawer or side panel: expands inline downward at full width (no absolute clipping) */
  inline?: boolean;
  /** Start expanded (used for desktop Sun rail popover) */
  defaultOpen?: boolean;
}

export function SunControls({
  sun,
  onChange,
  lat,
  lon,
  activeHouse,
  lightMode,
  onLightModeChange,
  inline = false,
  defaultOpen = false,
}: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const [showBioCard, setShowBioCard] = useState(false);
  const [playing, setPlaying] = useState(false);

  const info = useMemo(() => computeSunVector(sun, lat, lon), [sun, lat, lon]);
  const bio = useMemo(
    () => computeBioclimaticSummary(sun.dayOfYear, lat, lon, activeHouse),
    [sun.dayOfYear, lat, lon, activeHouse]
  );

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      onChange({
        ...sun,
        minutesOfDay: sun.minutesOfDay >= 1350 ? 360 : sun.minutesOfDay + 8,
      });
    }, 80);
    return () => window.clearInterval(id);
  }, [playing, sun, onChange]);

  useEffect(() => {
    if (!open || inline) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, inline]);

  const focusRing =
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1';
  const dayLabel = formatDay(sun.dayOfYear);
  const timeLabel = formatTime(sun.minutesOfDay);

  const panelBody = (
        <div
          id="sun-controls-panel"
          role="region"
          aria-label="Sun position, lighting, and bioclimatic controls"
          className={
            inline
              ? 'w-full min-w-0 bg-stone-50/80 border border-stone-200/90 rounded-xl px-2.5 py-2.5 space-y-2.5'
              : 'absolute bottom-full left-0 mb-2 z-30 w-[min(20rem,calc(100vw-1.5rem))] sm:w-80 bg-white/95 sm:backdrop-blur-md border border-stone-300/90 shadow-xl ring-1 ring-stone-950/10 rounded-xl px-3 py-3 space-y-2.5 max-h-[60vh] overflow-y-auto'
          }
        >
          {/* 4 seasonal solstices & equinoxes */}
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Solstice and equinox presets">
            {[
              { label: 'Spring', title: 'Spring Equinox (20 Mar)', doy: 79 },
              { label: 'Summer', title: 'Summer Solstice (21 Jun)', doy: 172 },
              { label: 'Fall', title: 'Fall Equinox (22 Sep)', doy: 265 },
              { label: 'Winter', title: 'Winter Solstice (21 Dec)', doy: 355 },
            ].map((p) => {
              const isActive = Math.abs(sun.dayOfYear - p.doy) <= 1;
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => onChange({ ...sun, dayOfYear: p.doy })}
                  aria-pressed={isActive}
                  aria-label={`Set date to ${p.title}`}
                  title={p.title}
                  className={`min-h-9 sm:min-h-7 px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition ${focusRing} ${
                    isActive
                      ? 'bg-amber-600 text-white shadow-2xs'
                      : 'bg-stone-100 text-stone-800 hover:bg-stone-200 border border-stone-200/80'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <label className="block space-y-1">
            <div className="flex justify-between text-[11px] text-stone-700">
              <span>Date</span>
              <span className="font-semibold text-stone-900">{dayLabel}</span>
            </div>
            <input
              type="range"
              min={1}
              max={365}
              value={sun.dayOfYear}
              onChange={(e) => onChange({ ...sun, dayOfYear: Number(e.target.value) })}
              aria-label="Day of year"
              className={`w-full h-7 sm:h-5 accent-amber-600 cursor-pointer rounded ${focusRing}`}
            />
          </label>

          <label className="block space-y-1">
            <div className="flex justify-between items-center text-[11px] text-stone-700">
              <span>Time (France)</span>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-stone-900 tabular-nums">{timeLabel}</span>
                <button
                  type="button"
                  onClick={() => setPlaying((p) => !p)}
                  aria-pressed={playing}
                  aria-label={playing ? 'Pause day timelapse' : 'Play day timelapse'}
                  className={`min-h-9 min-w-9 sm:min-h-7 sm:min-w-7 rounded-lg bg-stone-100 hover:bg-stone-200 border border-stone-200/80 text-stone-800 flex items-center justify-center cursor-pointer transition ${focusRing}`}
                  title={playing ? 'Pause timelapse' : 'Play day timelapse'}
                >
                  {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
            <input
              type="range"
              min={300}
              max={1380}
              step={5}
              value={sun.minutesOfDay}
              onChange={(e) => onChange({ ...sun, minutesOfDay: Number(e.target.value) })}
              aria-label="Time of day in France"
              className={`w-full h-7 sm:h-5 accent-amber-600 cursor-pointer rounded ${focusRing}`}
            />
          </label>

          {/* Indoor & outdoor lights control */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-stone-200/70">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-stone-800 shrink-0">
              <Lamp className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              Indoor &amp; Outdoor
            </span>
            <div
              className="flex rounded-lg bg-stone-100 border border-stone-200/80 p-0.5 text-[11px] shrink-0"
              role="group"
              aria-label="Indoor and outdoor lights mode"
            >
              {(['auto', 'on', 'off'] as InteriorLightMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onLightModeChange(m)}
                  aria-pressed={lightMode === m}
                  aria-label={`Set indoor and outdoor lights to ${m}`}
                  className={`min-h-8 sm:min-h-7 px-2.5 sm:px-2 rounded-md font-medium capitalize cursor-pointer transition ${focusRing} ${
                    lightMode === m
                      ? 'bg-amber-600 text-white shadow-2xs'
                      : 'text-stone-700 hover:text-stone-950'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {/* Bioclimatic Sun-Hours Card Toggle & Details */}
          <div className="pt-1 border-t border-stone-200/70">
            <button
              type="button"
              onClick={() => setShowBioCard((v) => !v)}
              aria-expanded={showBioCard}
              aria-label={`Toggle bioclimatic sun-hours breakdown${activeHouse ? ` for House ${activeHouse.id}` : ''}`}
              className={`w-full min-h-10 sm:min-h-8 px-1.5 rounded-lg flex items-center justify-between text-[11px] font-semibold text-emerald-900 hover:bg-emerald-50/70 cursor-pointer transition ${focusRing}`}
            >
              <span className="flex items-center gap-1.5 min-w-0 truncate">
                <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span className="truncate">Bioclimatic Sun-Hours {activeHouse ? `(#${activeHouse.id})` : ''}</span>
              </span>
              {showBioCard ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
            </button>

            {showBioCard && (
              <div className="mt-1.5 rounded-lg bg-amber-50/80 border border-amber-200/80 p-2.5 space-y-2">
                {/* Sunrise / Peak / Sunset row */}
                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <div className="bg-white/90 rounded-md py-1 px-1 border border-amber-200/70">
                    <div className="flex items-center justify-center gap-0.5 text-[10px] text-stone-600">
                      <Sunrise className="w-3 h-3 text-amber-600" /> Rise
                    </div>
                    <div className="text-xs font-semibold text-stone-900 tabular-nums">{bio.sunriseLabel}</div>
                  </div>
                  <div className="bg-white/90 rounded-md py-1 px-1 border border-amber-200/70">
                    <div className="text-[10px] text-stone-600">Peak {bio.solarNoonLabel}</div>
                    <div className="text-xs font-semibold text-amber-800 tabular-nums">{bio.maxAltitudeDeg}° alt</div>
                  </div>
                  <div className="bg-white/90 rounded-md py-1 px-1 border border-amber-200/70">
                    <div className="flex items-center justify-center gap-0.5 text-[10px] text-stone-600">
                      <Sunset className="w-3 h-3 text-orange-600" /> Set
                    </div>
                    <div className="text-xs font-semibold text-stone-900 tabular-nums">{bio.sunsetLabel}</div>
                  </div>
                </div>

                {/* Per-facade direct vs terrace-shaded bars */}
                {bio.facades.length > 0 && (
                  <div className="space-y-1.5">
                    {bio.facades.map((f) => {
                      const total = f.directHours + f.shadedHours;
                      const directPct = Math.min(100, (f.directHours / 12) * 100);
                      const shadedPct = Math.min(100 - directPct, (f.shadedHours / 12) * 100);
                      return (
                        <div key={f.id} className="space-y-0.5">
                          <div className="flex justify-between text-[10px]">
                            <span className="font-medium text-stone-800 truncate">
                              {f.label}{' '}
                              <span className="text-stone-500 font-normal">({f.compass})</span>
                            </span>
                            <span className="font-semibold text-stone-900 shrink-0 ml-1 tabular-nums">
                              {f.directHours}h
                              {f.shadedHours > 0 && (
                                <span className="text-emerald-800 font-normal">
                                  {' '}+{f.shadedHours}h shade
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-stone-200 overflow-hidden flex">
                            <div
                              className="h-full bg-amber-500"
                              style={{ width: `${directPct}%` }}
                              title={`${f.directHours}h direct sun`}
                            />
                            {shadedPct > 0 && (
                              <div
                                className="h-full bg-emerald-600/80"
                                style={{ width: `${shadedPct}%` }}
                                title={`${f.shadedHours}h shaded by covered terrace`}
                              />
                            )}
                          </div>
                          {total === 0 && (
                            <div className="text-[9px] text-stone-500">Indirect ambient sky light</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <p className="text-[10px] leading-snug text-stone-700 pt-0.5 border-t border-amber-200/70">
                  {bio.seasonNote}
                </p>
              </div>
            )}
          </div>
        </div>
  );

  if (inline) {
    return (
      <div className="w-full min-w-0 space-y-2 pointer-events-auto">
        {!defaultOpen && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="sun-controls-panel"
            aria-label={`Sun and lighting controls: ${dayLabel} at ${timeLabel}, ${bio.daylightHours} hours daylight`}
            className={`w-full min-h-10 px-3 py-2 bg-white border border-stone-200/90 shadow-xs rounded-xl flex items-center justify-between gap-2 text-xs font-medium text-stone-900 hover:bg-stone-50 cursor-pointer transition select-none ${focusRing}`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Sun className={`w-4 h-4 shrink-0 ${info.isDay ? 'text-amber-600' : 'text-indigo-600'}`} />
              <span className="tabular-nums truncate">
                {dayLabel} · {timeLabel}
              </span>
            </span>
            <span className="flex items-center gap-1.5 text-[11px] text-stone-500 shrink-0 tabular-nums">
              <span>{Math.round(info.altitudeDeg)}°</span>
              {open ? <ChevronUp className="w-3.5 h-3.5 text-stone-600" /> : <ChevronDown className="w-3.5 h-3.5 text-stone-600" />}
            </span>
          </button>
        )}
        {(defaultOpen || open) && panelBody}
      </div>
    );
  }

  return (
    <div className="relative pointer-events-auto">
      {/* Upward-expanding popover panel so opening SunControls never pushes NavControlPad or WalkMinimap on narrow viewports */}
      {open && panelBody}

      {/* Compact dock trigger pill: extra-compact on narrow mobile (<sm) so it never crowds NavControlPad or WalkMinimap */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="sun-controls-panel"
        aria-label={`Sun and lighting controls: ${dayLabel} at ${timeLabel}, ${bio.daylightHours} hours daylight`}
        title={`Sun & Lighting (${dayLabel} ${timeLabel} · ${Math.round(info.altitudeDeg)}° · ${bio.daylightHours}h daylight)`}
        className={`min-h-10 sm:min-h-9 sm:w-72 px-2.5 sm:px-3 py-2 bg-white/95 sm:backdrop-blur-md border border-stone-300/90 shadow-lg ring-1 ring-stone-950/10 rounded-xl flex items-center justify-between gap-1.5 sm:gap-2 text-xs font-medium text-stone-900 hover:bg-white cursor-pointer transition select-none ${focusRing}`}
      >
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <Sun className={`w-4 h-4 shrink-0 ${info.isDay ? 'text-amber-600' : 'text-indigo-600'}`} />
          <span className="tabular-nums">
            <span className="hidden sm:inline">{dayLabel} </span>
            {timeLabel}
          </span>
        </span>
        <span className="flex items-center gap-1 text-[11px] text-stone-600 whitespace-nowrap">
          <span className="hidden sm:inline tabular-nums">
            {Math.round(info.altitudeDeg)}° · {bio.daylightHours}h
          </span>
          {open ? <ChevronDown className="w-3.5 h-3.5 text-stone-700" /> : <ChevronUp className="w-3.5 h-3.5 text-stone-700" />}
        </span>
      </button>
    </div>
  );
}
