import type { DatabaseSync } from 'node:sqlite';
/**
 * Prices and shopping lists are private to each house (Menno, 16/12): House 9's editors see
 * House 9 prices only, House 11's editors House 11 only. Guests see none. No admin exception.
 * Redacted prices are sent as 0 with `priceHidden: true`, so totals add up to 0 for the other house.
 */
export type PriceViewer = { home_id: number } | null | undefined;

export function canSeePrices(viewer: PriceViewer, homeId: number | null | undefined): boolean {
  return Boolean(viewer && homeId != null && viewer.home_id === homeId);
}

export function redactItemPrice<T extends { homeId: number; priceEur: number }>(
  item: T,
  viewer: PriceViewer
): T & { priceHidden?: boolean } {
  if (canSeePrices(viewer, item.homeId)) return item;
  return { ...item, priceEur: 0, priceHidden: true };
}

export function redactScenarioPrices<
  T extends { homeId: number; totalEur: number; items: { priceEur: number }[] }
>(scenario: T, viewer: PriceViewer): T & { priceHidden?: boolean } {
  if (canSeePrices(viewer, scenario.homeId)) return scenario;
  return {
    ...scenario,
    totalEur: 0,
    items: scenario.items.map((it) => ({ ...it, priceEur: 0 })),
    priceHidden: true,
  };
}

/**
 * Someone who may edit a house but not see its prices (the super admin supporting another house) only
 * ever holds redacted zeros. Never store a price from them: keep the house's own stored price for the
 * same item (catalog item + name), else the catalog price, else 0. (Review of PR #115, 16/12.)
 */
export function priceForHiddenEditor(
  db: DatabaseSync,
  homeId: number,
  catalogItemId: string | null,
  name: string,
  knownRows?: Array<{ catalog_item_id: string | null; name: string; price_eur: number }>
): number {
  const same = (r: { catalog_item_id: string | null; name: string }) =>
    (r.catalog_item_id ?? null) === (catalogItemId ?? null) && r.name === name;
  const fromKnown = knownRows?.find(same);
  if (fromKnown) return fromKnown.price_eur;
  const row = db
    .prepare('SELECT price_eur FROM placed_items WHERE home_id = ? AND catalog_item_id IS ? AND name = ? ORDER BY id DESC LIMIT 1')
    .get(homeId, catalogItemId, name) as { price_eur: number } | undefined;
  if (row) return row.price_eur;
  if (catalogItemId) {
    const cat = db.prepare('SELECT price_eur FROM catalog_items WHERE id = ?').get(catalogItemId) as { price_eur: number } | undefined;
    if (cat) return cat.price_eur;
  }
  return 0;
}
