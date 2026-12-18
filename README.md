# La Poterie 3D

A 3D walkthrough, interior-design and sunlight-study web app for two neighbouring new-build homes.
React + three.js client, Fastify + SQLite server. Built with AI coding agents; see [`AGENTS.md`](AGENTS.md).

This public repo runs on placeholder site data: flat terrain, no surroundings, no drone photos.
The real site data lives in a private repo and is merged in at deploy time (`scripts/private-overlay.mjs`).

## Quick start (local development)

```bash
npm install
npm run build
npm start
# Open http://localhost:3000
# Dev accounts: menno / joscelyne (password: lapoterie-dev-9)
#               tim / chloe       (password: lapoterie-dev-11)
```

## Scripts

- `npm run build:houses` — Generate `protected-assets/models/house9.glb` & `house11.glb` from `data/site/house*.json`.
- `npm run build` — Build house GLBs, Vite client, and TypeScript server.
- `npm test` — Run the server test suite. Tests that need the private site data skip themselves.
- `node scripts/private-overlay.mjs apply|revert|check` — Merge in, take out, or guard against the private site data.

## Environment

See [`.env.example`](.env.example). Main variables:

- `PORT` — HTTP listen port (default `3000`).
- `DB_PATH` — SQLite database path (default `data/dev/lapoterie.db`).
- `NODE_ENV=production` — Enables `Secure` session cookies and reverse-proxy IP trust (`trustProxy`). Set `TRUST_PROXY=1` to enable proxy trust outside production.
- `PUBLIC_ORIGIN` — Public URL of your deployment (OAuth redirects, email links).

## License

[AGPL-3.0](LICENSE)
