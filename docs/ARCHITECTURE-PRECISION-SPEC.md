# La Poterie 3D — Architectural Precision & Site Reference Spec

> Anonymized engineering measurements extracted from the official building permit (PCMI) and execution drawings for **House 9** and **House 11**, plus the `2026-07` drone orthophoto. Use these exact numbers as the single source of truth for 3D geometry, site context, and starter interior layouts.

---

## 1. House 9 (`data/site/house9.json`, `scripts/build-houses.mjs`)

### Placement (verified against `2026-07` ortho)
- `x: -4.0`, `z: -2.0`, `yOffsetAboveTerrain: 0.35`, `rotationDeg: -141.1`
- Local coordinate convention:
  - Local **+X** = Façade Droite (faces South-West in world; terrace side)
  - Local **-X** = Façade Gauche (faces North-East in world; Atelier/garage & entry side)
  - Local **-Z** = Façade Arrière (faces South-East in world; rear of Pièce de vie)
  - Local **+Z** = Façade Avant (faces North-West in world; bedroom wing gable & Atelier front)

### Main Volume & Roof (`EXE-3` & `PCMI.5`)
- Main body: `9.79m` wide (`X: -4.895 .. +4.895`) × `14.24m` deep (`Z: -7.12 .. +7.12`)
- Eave height: `2.90m`, Ridge height: `4.70m`, terracotta canal tiles (`tuiles`), vertical natural timber cladding (`bardage bois vertical`) on **all** walls.
- **Covered Terrace Roof (important fix):** On `PCMI.5 Façade Droite`, the covered terrace (`3.30m × 6.60m`) has a **perpendicular gabled roof** with an exposed timber king-post truss facing South-West (not a flat lean-to slope!), supported by timber posts with diagonal knee braces.

### Attached Garage (`Atelier isolé`, 29.14 m²)
- Dimensions: `6.68m` wide (`X: -11.575 .. -4.895`) × `5.05m` deep (`Z: -7.12 .. -2.07`, `offsetZ: -4.595`), eave `2.75m`, ridge `3.85m`.
- **Material update:** **Vertical wood cladding matching the main house** (NOT grey stucco/enduit).
- **Facade openings (`PCMI.5` & `EXE-3`):**
  - Front (`+Z` wall of Atelier, Façade Avant Nord-Ouest): **2.80m × 2.15m custom wood garage door** (`Porte G Bois sur mesure`) with 3 rows × 4 columns of small framed glass panels, positioned `0.84m` from the outer `-X` corner.
  - Rear (`-Z` wall of Atelier, Façade Arrière Sud-Est): **0.90m × 2.15m service door with glass oculus (`PS-oculus`)**, `1.50m` from the main house `-X` wall (`4.28m` from outer `-X` corner).
  - Outer gable (`-X` wall, Façade Gauche Nord-Est): solid wood-clad gable.
  - Interior wall (`-X` of main house): `0.90m × 2.15m` service door into the kitchen/cellier.

### Wrap-Around Wooden Terraces (`EXE-3` & `PCMI.5`)
- Material: warm timber decking (`terraceDeck`, planked wood texture) on dark joists/skirt.
- **Section A — Covered Terrace:** `3.30m` wide (`X: +4.895 .. +8.195`) × `6.60m` deep (`Z: -7.12 .. -0.52`).
- **Section B — Open South-West Extension:** continues at `3.30m` wide (`X: +4.895 .. +8.195`) for **`7.65m`** along Bureau and Suite Parentale (`Z: -0.52 .. +7.13`), with **3 wide wooden steps** descending on the outer `+X` edge near `Z ≈ +3.0`.
- **Section C — Rear South-East Deck:** `3.30m` deep (`Z: -10.42 .. -7.12`) running across the full back of Pièce de vie (`X: -4.895 .. +8.195`, wrapping cleanly into the covered terrace corner!).

### Exterior Heat Pump Units (`PAC Groupe ext`)
- **3 outdoor heat pump condenser units** mounted side-by-side on a `3.00m × 0.70m` concrete pad right against the outer `-X` wall of the Atelier (`X ≈ -11.95`, centered at `Z ≈ -4.60`). Render realistic light-grey/anthracite housings with circular dark fan grilles, louvered vents, and anti-vibration feet.

### House 9 Main Facade Openings (`EXE-3` & `PCMI.5`)
- East (`+X`, Façade Droite): `4.20×2.15` 3-panel slider (Pièce de vie), `1.60×2.15` French door (Bureau), `1.60×2.15` French door (Suite Parentale).
- North (`-Z`, Façade Arrière): `1.80×2.15` slider (dining), `1.80×1.05` horizontal kitchen window (`sill 1.05`). Centre moved from EXE-3 `x −1.143` to `x −0.618` (Menno 18/12) so its left, opening pane sits over the sink.
- West (`-X`, Façade Gauche): `0.90×2.15` entry door (Entrée), `1.20×1.05` window (Chambre 1), `1.20×1.05` window (Chambre 2).
- South (`+Z`, Façade Avant): `0.60×1.05` frosted/tilt window (SDE 1, `sill 1.10`).

### House 9 Starter Interior Layout (`EXE-3 Plan RDC`)
- **Pièce de vie (48.04 m²):** L-shaped kitchen along `-X` / `-Z` walls + `2.8m` peninsula/island with hob; rectangular dining table (6 chairs) in front of the `1.80×2.15` rear slider; L-shaped living sofa + coffee table + accent armchair facing the interior partition wall; **wood-burning stove (`poêle`)** against the center partition wall (`X ≈ 0.3, Z ≈ -0.8`).
- **Entrée (3.72 m²):** built-in coat closet along `-X` wall.
- **Bureau (12.11 m²):** desk + office chair + shelving unit facing the `1.60×2.15` door.
- **Suite Parentale (13.81 m²):** double bed (`160×200`) centered against `+Z` wall, two nightstands, wardrobe along partition wall.
- **Chambre 1 (10.58 m²):** double bed (`140×190`) + built-in wardrobe.
- **Chambre 2 (10.81 m²):** double bed (`140×190`) + built-in wardrobe.
- **SDE 1 (6.83 m²):** double vanity sink on `-X` wall, walk-in shower (`1.00×1.30m`) on `+X` wall, bathtub (`1.85m`) along `+Z` wall.
- **WC (1.62 m²):** toilet + compact hand basin.
- **Atelier (29.14 m²):** ECS hot-water cylinder in rear-right corner, workbench against `-Z` wall.
- **Terrasse Couverte (21.82 m²):** outdoor wooden dining table + chairs.

---

## 2. House 11 (`data/site/house11.json`, `scripts/build-houses.mjs`)

### Placement (fitted to `PCMI2 - Plan de masse_3`)
- `x: -15.64`, `z: -40.37`, `yOffsetAboveTerrain: 0.35`, **`rotationDeg: -86.7`**
- Derived by fitting the PCMI2 red property line (vector, 1:500, anchored on the house's 15.98 m west edge) onto the cadastral parcels plot 11A + plot 11B in `site_config.json`: residual **0.07 m RMS**. The previous placement (`-15.8, -38.5, -84°`) left the boundary 2.33 m RMS off (house ~1.9 m and 2.7° out).
- Pool and main covered veranda face West (local `+Z` ≈ 267°); local `+X` ≈ 177° (South).
- Roof eave per Plan RDC A3_12: `±12.14 × ±8.29` (0.30 m beyond the colonnade).

### Overall Footprint & Wrap-Around Tiled Veranda (`Plan RDC A3_12` & `Insertion paysagère`)
- Total roof & tiled veranda footprint: **`23.68m × 15.98m`** (`X: -11.84 .. +11.84`, `Z: -7.99 .. +7.99`), hipped terracotta canal-tile roof (`33%` pitch), warm beige stucco (`#e6dcc9`), anthracite joinery (`#3c4146`), signature **deep red front door (`#8f2622`)**.
- **360° wrap-around covered tiled veranda** (`160.56 m²`, large-format light stone/grey outdoor tiles — NOT wood!) supported by **square `0.30×0.30m` stucco perimeter columns** around all 4 sides (matching `Plan RDC A3_12` & `Insertion paysagère`).
- **Stepped heated building envelope inside the veranda:**
  - Pool side (`+Z` local): `3.60m` deep covered veranda in front of Salon & Cuisine (`13.70m` span), stepping forward by `2.00m` for the Hall / WC / Bureau bay (`7.0m` wide).
  - Back side (`-Z` local): `3.10m` deep covered veranda along bedrooms, stepping out by `1.60m` (`1.50m` veranda remaining) at the `Local technique` (`4.40m` wide).
  - Entry side (`-X` local): `1.50m` deep veranda with **two `1.25m`-high stucco privacy half-walls (`Muret 1.25m`)** flanking the entry/SDE1 side.
  - Kitchen side (`+X` local): `1.50m` deep veranda.
- **Tiled Pool Deck & Pool:** Rectangular swimming pool (`~8.5m × 4.0m`) directly off the `+Z` (West-facing) covered veranda, surrounded by a wide **large-format tiled pool terrace** (`~11.5m × 6.5m`) with sun loungers.

### Exact House 11 Window & Door Schedule (`Plan RDC A3_12`)
- **Pool / Veranda wall (`+Z`):** `0.60×2.15` (Hall), `0.60×0.95` (WC), `1.00×0.95` (Bureau), **`3.00×2.15` sliding bay** (Salon), **`1.40×2.15` French door** (Cuisine).
- **Entry wall (`-X`):** **`1.80×2.15` red front door (`Pte Entrée`)** + `0.60×2.15` sidelight, `1.40×2.15` French door (Chambre 1), `0.60×0.95` (SDE 1).
- **Rear wall (`-Z`):** `0.60×0.95` (SDE 1), `1.40×1.35` (Chambre 2), `0.40×0.75` (SDE 2), `0.40×0.75` (SDE 3), `1.40×1.35` (Chambre 3), `0.90×2.15` service door (`Pte Serv.` into Local Technique).
- **Kitchen/Utility wall (`+X`):** `1.00×0.95` (Buanderie), **`2.60×1.05` panoramic kitchen window** (Cuisine).

### House 11 Carport (`PCMI2`)
- **Two-car open carport** (not on the permit plans; `6.0m wide × 5.0m deep × 2.6m clear height`) centred over the two cars drawn on `PCMI2` at local `X: -15.68, Z: +4.82` (cars span `X -17.93..-13.43`, `Z 2.59..7.05`). 4-post timber structure with low-pitch terracotta roof; 0.69 m clear of the House 11 eave and outside the 6.81 m turnaround island at `(-21.46, 0.82)`.

### House 11 Exterior Heat Pump Units (`M.E.A.`)
- **2 exterior heat pump units** (`M.E.A.` on `Plan RDC - Sanitaires_22`) mounted right against the outside `+X` wall of `Local technique` / `Buanderie` (under the `+X` veranda overhang, near local `X ≈ +9.1, Z ≈ -5.2`).

### House 11 Starter Interior Layout (`Plan RDC - Sanitaires_22`)
- **Salon (37.24 m²):** 3-seater sofa + 2 armchairs + coffee table + large dining table for 6–8 people.
- **Coin télé (13.68 m²):** U-shaped seating (3-seater + two 2-seaters) facing TV console on the north partition wall.
- **Cuisine (27.37 m²):** L/U-shaped perimeter cabinetry + tall fridge/oven units along `+X`/`-Z` walls + central kitchen island with 4 bar stools.
- **Chambre 1 (15.60 m²):** King bed (`160×200`) + 2 nightstands; **Dressing (8.64 m²):** wrap-around wardrobes; **SDE 1 (9.60 m²):** walk-in shower (`90×200`), double vanity, toilet + bidet.
- **Chambre 2 (12.92 m²) & Chambre 3 (11.06 m²):** Double beds (`140×200`) + wardrobes; **SDE 2 & SDE 3 (5.02 m² each):** walk-in shower (`90×140`), vanity, toilet.
- **Bureau (6.0 m²):** desk + chair; **WC (1.82 m²):** toilet + basin; **Buanderie (9.68 m²):** washer (`L.L.`) + dryer (`S.L.`).
- **Veranda & Pool Deck:** Outdoor lounge set + outdoor dining table under veranda; 2–4 sun loungers by the pool.

---

## 3. Site Context: Driveways, Mobile Home & Foliage (`data/site/site_context.json`)

### Mobile Home on House 9's Land (verified from `2026-07` drone ortho)
- World position: **`x: 16.5, z: -20.5`**, **`rotationDeg: 28`** (aligned parallel to the SE hedge/parcel boundary of `plot-9a`).
- Dimensions: **`8.0m` long × `3.0m` wide × `3.0m` high** (elevated ~0.35m on chassis/skirting with a gently pitched white/off-white roof).
- Visual details: light cream/beige horizontal siding, dark-framed residential windows & entrance door facing NW (into the garden), subtle dark canopy/awning strip along the SE side, small timber entry steps, sitting on a light gravel/limestone pad (`~11m × 7m`) matching the ortho.

### Driveways (draped cleanly onto `terrain.json` heights, +0.04m offset to avoid z-fighting)
- **House 9 Driveway (`PCMI 2`):** `~3.8m` wide stabilized light-gravel driveway entering from the lane on the west/north-west side of parcel `plot 9B` (`x ≈ -28, z ≈ -15`), sweeping in a smooth curve up to a parking apron directly in front of House 9's Atelier garage door and Entrée (`x ≈ 2, z ≈ -6`).
- **House 11 Driveway (`PCMI2`):** `~4.0m` wide pale limestone (`calcaire`) driveway entering from the lane at the north-west corner (`x ≈ -42, z ≈ -82`), curving south-east into a **`~10m`-diameter circular turnaround court** and parking apron right in front of House 11's entrance and carport (`x ≈ -26, z ≈ -50`).

### High-Fidelity Foliage & Visuals
- Upgrade trees from simple spheres/cones to multi-layered organic canopies (`InstancedMesh` clusters of irregular foliage puffs + tapered textured bark trunks + subtle root flares + ground shadow softness).
- Add lush parcel boundary hedges (especially the dense green hedge along the SE edge of `plot 9A` right behind the mobile home, ~2.2m tall).
- Seasonal foliage response: bare winter branches/sparse muted crowns for Nov–Mar dates vs lush multi-tone summer greens for Apr–Oct.
