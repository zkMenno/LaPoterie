import SunCalc from 'suncalc';
import type { HouseMeta } from '../types';

export interface FacadeSunMetric {
  id: string;
  label: string;
  compass: string;
  directHours: number;
  shadedHours: number;
  hasOverhang: boolean;
}

export interface BioclimaticSummary {
  dayOfYear: number;
  sunriseLabel: string;
  sunsetLabel: string;
  daylightHours: number;
  solarNoonLabel: string;
  maxAltitudeDeg: number;
  seasonNote: string;
  facades: FacadeSunMetric[];
}

function isFranceDst(dayOfYear: number): boolean {
  return dayOfYear >= 88 && dayOfYear <= 298;
}

function dateForDayMinutes(dayOfYear: number, localMinutes: number): Date {
  const offsetHours = isFranceDst(dayOfYear) ? 2 : 1;
  const d = new Date(Date.UTC(2026, 0, dayOfYear, 0, 0, 0));
  d.setUTCMinutes(localMinutes - offsetHours * 60);
  return d;
}

function formatUtcToFranceTime(date: Date, dayOfYear: number): string {
  if (!Number.isFinite(date.getTime())) return '—';
  const offsetHours = isFranceDst(dayOfYear) ? 2 : 1;
  const local = new Date(date.getTime() + offsetHours * 3600 * 1000);
  const hh = String(local.getUTCHours()).padStart(2, '0');
  const mm = String(local.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function worldNormalToCompass(nx: number, nz: number): string {
  // World +X = East, -Z = North, +Z = South, -X = West
  const deg = ((Math.atan2(nx, -nz) * 180) / Math.PI + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

function localWallNormalToWorld(
  wall: 'north' | 'south' | 'east' | 'west',
  rotationDeg: number
): [number, number] {
  let lx = 0;
  let lz = 0;
  if (wall === 'east') lx = 1;
  else if (wall === 'west') lx = -1;
  else if (wall === 'south') lz = 1;
  else lz = -1;

  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [lx * cos + lz * sin, -lx * sin + lz * cos];
}

interface FacadeDef {
  id: string;
  label: string;
  wall: 'north' | 'south' | 'east' | 'west';
  hasOverhang: boolean;
  /** Sun altitude above which the covered terrace/eave shades the glazing */
  overhangCutoffDeg: number;
}

function getHouseFacadeDefs(house: HouseMeta): FacadeDef[] {
  if (house.id === 9) {
    return [
      { id: 'h9-living', label: 'Pièce de vie & Terrace', wall: 'east', hasOverhang: true, overhangCutoffDeg: 38 },
      { id: 'h9-kitchen', label: 'Kitchen & North Slider', wall: 'north', hasOverhang: false, overhangCutoffDeg: 75 },
      { id: 'h9-bedrooms', label: 'Entry & Bedrooms', wall: 'west', hasOverhang: false, overhangCutoffDeg: 70 },
    ];
  }
  return [
    { id: 'h11-salon', label: 'Salon & Cuisine Sliders', wall: 'south', hasOverhang: true, overhangCutoffDeg: 35 },
    { id: 'h11-cuisine-e', label: 'East Terrace Slider', wall: 'east', hasOverhang: true, overhangCutoffDeg: 38 },
    { id: 'h11-hall', label: 'Hall & West Entry', wall: 'west', hasOverhang: true, overhangCutoffDeg: 40 },
  ];
}

/**
 * Compute daily bioclimatic solar metrics (sunrise, sunset, peak altitude,
 * and facade direct vs. terrace-shaded sun hours) for a given house & day of year.
 */
export function computeBioclimaticSummary(
  dayOfYear: number,
  lat: number,
  lon: number,
  house?: HouseMeta
): BioclimaticSummary {
  const noonRef = dateForDayMinutes(dayOfYear, 720);
  const times = SunCalc.getTimes(noonRef, lat, lon);
  const daylightHours =
    Number.isFinite(times.sunrise.getTime()) && Number.isFinite(times.sunset.getTime())
      ? Math.max(0, (times.sunset.getTime() - times.sunrise.getTime()) / 3600000)
      : 0;

  const facadeDefs = house ? getHouseFacadeDefs(house) : [];
  const rotDeg = house?.placement.rotationDeg ?? 0;
  const accum = facadeDefs.map((f) => {
    const [nx, nz] = localWallNormalToWorld(f.wall, rotDeg);
    return {
      def: f,
      nx,
      nz,
      compass: worldNormalToCompass(nx, nz),
      directSteps: 0,
      shadedSteps: 0,
    };
  });

  // Sample every 15 minutes from 05:00 to 22:00 local time
  const stepMin = 15;
  let maxAltDeg = 0;

  for (let m = 300; m <= 1320; m += stepMin) {
    const dt = dateForDayMinutes(dayOfYear, m);
    const pos = SunCalc.getPosition(dt, lat, lon);
    const altDeg = (pos.altitude * 180) / Math.PI;
    if (altDeg > maxAltDeg) maxAltDeg = altDeg;
    if (altDeg < 4) continue;

    // Horizontal unit vector pointing toward the sun in Three.js world (+X East, +Z South)
    const sx = -Math.sin(pos.azimuth);
    const sz = Math.cos(pos.azimuth);

    for (const item of accum) {
      const dot = sx * item.nx + sz * item.nz;
      if (dot > 0.15) {
        if (item.def.hasOverhang && altDeg > item.def.overhangCutoffDeg) {
          item.shadedSteps += 1;
        } else {
          item.directSteps += 1;
        }
      }
    }
  }

  const facades: FacadeSunMetric[] = accum.map((a) => ({
    id: a.def.id,
    label: a.def.label,
    compass: a.compass,
    directHours: Math.round(((a.directSteps * stepMin) / 60) * 10) / 10,
    shadedHours: Math.round(((a.shadedSteps * stepMin) / 60) * 10) / 10,
    hasOverhang: a.def.hasOverhang,
  }));

  const seasonNote =
    maxAltDeg >= 58
      ? 'High summer sun — covered terraces naturally shade glazing at midday.'
      : maxAltDeg <= 28
        ? 'Low winter sun — deep passive solar warmth reaches into living rooms.'
        : 'Mid-season balance — morning/afternoon light with mild midday warmth.';

  return {
    dayOfYear,
    sunriseLabel: formatUtcToFranceTime(times.sunrise, dayOfYear),
    sunsetLabel: formatUtcToFranceTime(times.sunset, dayOfYear),
    daylightHours: Math.round(daylightHours * 10) / 10,
    solarNoonLabel: formatUtcToFranceTime(times.solarNoon, dayOfYear),
    maxAltitudeDeg: Math.round(maxAltDeg),
    seasonNote,
    facades,
  };
}
