# AGENTS.md — La Poterie 3D

Read this first.

## What this is

A 3D walkthrough and interior-design tool for two neighbouring new-build homes, House 9 and House 11.
Hobby project, used by two families to check real build and furnishing decisions. Treat it with care.

- **House 9** — Menno & Joscelyne.
- **House 11** — Tim & Chloe. Facade elevations not received yet, so heights are estimated.

**Users:** 4 family editors, plus friends and family with a read-only viewer link.
No public marketing, no scale goals. Keep the product simple for non-technical guests.

## Public repo, private data

This repo is public. Real site data lives in the private repo `zkMenno/LaPoterie-private`.

| Where | What |
|---|---|
| This repo | All code, house floor plans (`data/site/house*.json`), placeholder site data: origin (46, 2), flat terrain, no surroundings, no drone photos |
| `LaPoterie-private/overlay/` | Real location, terrain, surroundings, drone photos, plan images, starter-layout prices |
| `LaPoterie-private/` (root) | `DECISIONS.md`, `CHANGELOG.md`, `docs/COORDINATOR.md`, specs and QA reports, location scripts |
| `LaPoterie-private/archive/pull-requests/` | PR #1–#132 from before this repo's fresh start (2026-12-18). PR numbers in old decisions point there, not to this repo's PRs. Diffs: `git diff` on its `archive/2026-12-18/*` branches |

**If you have access to the private repo:**

```bash
git clone https://github.com/zkMenno/LaPoterie-private ../LaPoterie-private
node scripts/private-overlay.mjs apply     # real data into this checkout
# ... work, test ...
node scripts/private-overlay.mjs revert    # ALWAYS before you commit
node scripts/private-overlay.mjs check     # CI runs this too and blocks private data
```

Read `DECISIONS.md` and `docs/COORDINATOR.md` in the private repo before you start.
Record decisions and status there, in a PR on the private repo.

**Rules for anything you write into this repo** (code, comments, commits, PRs, issues, docs, data):

- Write for a stranger.
- Keep out: addresses, place names, coordinates, parcel or permit numbers, prices, shopping lists,
  budgets, the live domain, infrastructure details, and family details beyond the 4 first names.
- Real data goes in the private overlay. Placeholder data goes here.

## What the app must do well

1. **Centimetre-accurate houses, inside and outside.** People check furniture fit, sockets,
   door swings and sight lines against this model before they buy or build.
2. **Sun and shadow study** on the real terrain, trees and neighbouring buildings (private overlay).
3. **Interior design:** place furniture, IKEA 3D models (URL import, Kitchen Planner import)
   and image-to-3D models (Tripo, Meshy as fallback), with a shopping list per house.
4. **Walkthrough** on desktop and phone, smooth enough for non-gamers.

## Accuracy rules (most important)

- **Source of truth order:**
  1. Signed permit and execution plans (PCMI.x, EXE-3, Plan Electrique, Plan RDC …).
     They are not in any repo. Ask Menno for the numbers you need.
  2. `docs/ARCHITECTURE-PRECISION-SPEC.md` (numbers extracted from those plans).
  3. `data/site/house9.json`, `data/site/house11.json`, `data/site/site_config.json`.
  4. Drone orthophotos and IGN data for siting, terrain and vegetation (private overlay).
- **Measure from the PDF vector geometry**, not from dimension text or rasterised images.
  Report the deviation you found (before → after, in cm).
- **Never guess a dimension silently.** If a value is not on a plan, say so in the PR,
  mark it estimated in the data, and list it in `docs/COORDINATOR.md` → Open questions (private repo).
- House 11 keeps `estimatedElevations: true` (and the amber banner) until the architect's
  elevations arrive.
- **Walk collision (`src/lib/wallCollision.ts`) must match the visible walls.** Both read the same
  `interiorWalls` list in `data/site/house*.json` (`scripts/build-houses.mjs` builds House 9's partitions
  from it). Never add a wall in only one place: that creates invisible walls or walk-through walls.
- House 9 electrical fixtures must match `Plan_Electrique` v2. Kitchen sockets must also
  match the IKEA kitchen design (IKEA MASTER DESIGN v2.3).
- Units: metres in data and code, cm in UI and PR text. Metric only.

## Coordinates

- 1 unit = 1 m, Y-up, aligned to true north.
- Each house has its own local frame, placed via `placement` (x, z, rotationDeg,
  yOffsetAboveTerrain) in its JSON. House 9 local axes are described in
  `docs/ARCHITECTURE-PRECISION-SPEC.md` §1.
- Terrain height: use the shared sampler `sampleTerrainHeight` in `server/lib/terrainHeight.ts`.
  Do not add another one.

## Repo map

| Path | What |
|---|---|
| `data/site/house*.json` | Rooms, openings, interior walls, materials, placement per house |
| `data/site/site_config.json`, `site_context.json`, `terrain.json` | Parcels, trees, hedges, garden, terrain grid (placeholders for private fields) |
| `data/site/starter-layouts.json`, `data/catalog/*.json` | Seed furniture layouts and catalogue |
| `scripts/build-houses.mjs` | Generates `protected-assets/models/house9.glb` and `house11.glb` from the JSON |
| `scripts/private-overlay.mjs` | Apply, revert and check the private data overlay |
| `server/` | Fastify + SQLite (`db.ts` holds schema, seeding and data migrations) |
| `server/routes/` | items, importer, scenarios, finishes, garden, drone, splats, bookmarks, account |
| `server/lib/` | importers (IKEA, generic), `glb-pipeline.ts`, `ai3d.ts` (Tripo/Meshy), `ssrf-fetch.ts` |
| `src/components/Scene3D.tsx` | The 3D scene: houses, terrain, doors, walk and orbit rigs |
| `src/components/DesignStudio/` | Furniture placement, snapping, import, shopping list |
| `src/components/ElectricalFixtures3D.tsx` | House 9 sockets, RJ45, switches, shutters, EV charger |
| `src/lib/furnitureMeshes.ts` | Procedural furniture meshes |
| `protected-assets/` | GLBs (here); drone photos and plan overlays (private overlay) |
| `docs/` | Architecture precision spec |

## Commands

```bash
npm ci
npx tsc --noEmit        # typecheck
npm run build:houses    # regenerate house GLBs after any house*.json or build-houses.mjs change
npm run build           # houses + client + server
npm test                # node --test server/__tests__/*.test.mjs
npm start               # http://localhost:3000
```

Tests that need private data skip themselves when the overlay is not applied.
Dev accounts are in `README.md` and work locally only. Production accounts come from
`SEED_*` env vars on the server. Super admin = username `menno`, plus the optional
`SUPER_ADMIN_EMAIL` env var (never hard-code an email; an empty value never matches).

## Workflow

- One **coordinator chat** owns `docs/COORDINATOR.md` (private repo), merge order and builder prompts.
  Builder chats do one scoped PR each.
- Branch from fresh `main`. Never push to `main` directly. One topic per PR.
- Before you start, check open PRs for file overlap. Hot files: `Scene3D.tsx`,
  `build-houses.mjs`, `server/db.ts`, `starter-layouts.json`, the two GLBs.
  If your work touches a hot file that an open PR also touches, tell the coordinator.
- Commit regenerated GLBs together with the JSON or script change that produced them.
  Build them with the overlay **reverted**, so the committed GLBs use the placeholder terrain.
- Data changes to existing users' items go through an **idempotent migration** in
  `server/db.ts` (pattern: `migrateHouse9…`). Never edit live data by hand.
- Merge to `main` deploys to production (GitHub Actions applies the private overlay, then builds).
  Changes to only `docs/**` or `*.md` do not deploy.

## Done means

1. `npx tsc --noEmit`, `npm run build`, `npm test` and `node scripts/quality-gate.mjs` pass,
   with the overlay applied if you have it. `node scripts/private-overlay.mjs check` passes on what you commit.
2. Visual changes: screenshots before/after (desktop and phone width) in the PR.
   Test on a local copy (dev seed accounts, `DB_PATH` in a temp folder). There is no staging site.
   Screenshots that show the real site (drone photo, surroundings) go in the private repo's PR, not here.
3. Accuracy changes: a before → after table in cm, with the plan you measured from.
4. New decisions go in `DECISIONS.md`, status changes in `docs/COORDINATOR.md` (both private repo).
5. Say what you did not check.
6. Run the reviewer agent (`.claude/agents/reviewer.md`) once before asking Menno to merge.

## Guardrails

- Guests are read-only and never see prices, the shopping list or builder tools.
- Editors only edit their own house (`home_id`). Menno is admin.
- Keep anti-indexing (`robots.txt`, `X-Robots-Tag`, meta robots) on every response.
- All server-side fetches go through `safeFetch` (SSRF guard).
- Never commit secrets, real passwords or API keys. Keys live in server `.env` or the
  admin settings UI.
- Mobile matters: check draw calls and VRAM (`scripts/perf-audit.mjs`) for heavy scene changes.

## Guardrails
Before you say a job is done, run `bash .claude/check.sh` (typecheck, server build, tests and the private-overlay check, about 45 seconds) and fix what fails; three rounds at most, then
report what still fails. Never read `.env` files, discard uncommitted work (`reset --hard`, `clean`, `restore`, stash
drops), force-push, or edit `.claude/` unless Menno asks: those can't be undone, or would let a change loosen its own checks.
`.claude/settings.json` enforces all of this in Claude Code started from the repo root (deny rules, and a Stop hook that
runs `check.sh` in cloud sessions). Cowork chats don't load that file, so there these rules are yours to keep. If one
blocks something the job really needs, stop and tell Menno.