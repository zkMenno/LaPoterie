/**
 * House 9 main roof, derived from the permit (PCMI.4: pitch 33 %; PCMI.3/5: ridge +4.70 m, eaves/égout +2.90 m)
 * and the roof build-up thickness (measured square to the slope). Heights are above finished floor (y = 0).
 * One source for build-houses.mjs, the vaulted ceiling, snapping and the light heights.
 */
export interface House9RoofSpec {
  pitch: number; // rise per metre run (0.33 = 33 %)
  buildUpM: number; // roof build-up square to the slope (tiles → plaster)
  ridgeTopY: number; // faîtage, top of the roof at the ridge
  eaveTopY: number; // égout, top of the roof at the gutter edge
}

export const HOUSE9_ROOF_DEFAULT: House9RoofSpec = { pitch: 0.33, buildUpM: 0.45, ridgeTopY: 4.7, eaveTopY: 2.9 };

export function house9MainRoof(dims: { mainWidth?: number; roof?: Partial<House9RoofSpec> } | undefined) {
  const spec = { ...HOUSE9_ROOF_DEFAULT, ...(dims?.roof ?? {}) };
  const halfW = (dims?.mainWidth ?? 9.79) / 2;
  const vThick = spec.buildUpM * Math.sqrt(1 + spec.pitch * spec.pitch); // vertical thickness of the roof slab
  const ridgeUnderY = spec.ridgeTopY - vThick; // ceiling (underside) at the ridge line x = 0
  const eaveUnderY = ridgeUnderY - spec.pitch * halfW; // underside where the roof crosses the outer wall face
  const overhang = (spec.ridgeTopY - spec.eaveTopY) / spec.pitch - halfW; // eave overhang past the wall face
  return {
    ...spec,
    halfW,
    vThick,
    ridgeUnderY,
    eaveUnderY,
    overhang,
    /** Roof underside (vaulted ceiling) height at local x. */
    underY: (x: number) => ridgeUnderY - spec.pitch * Math.min(Math.abs(x), halfW + overhang),
    /** Roof top height at local x. */
    topY: (x: number) => spec.ridgeTopY - spec.pitch * Math.min(Math.abs(x), halfW + overhang),
  };
}
