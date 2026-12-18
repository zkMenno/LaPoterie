// Tests that need the real site data (scripts/private-overlay.mjs) skip themselves in the public repo.
import fs from 'node:fs';
import path from 'node:path';

const cfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/site/site_config.json'), 'utf8'));
export const hasPrivateSiteData = (cfg.droneCaptures ?? []).length > 0;
/** Pass as the options argument: `test(name, needsPrivateData, fn)`. */
export const needsPrivateData = hasPrivateSiteData ? {} : { skip: 'needs the private site data overlay' };
