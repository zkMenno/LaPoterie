import { useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, FileText, Printer, Sun, Sunrise, Sunset, X } from 'lucide-react';
import type { HouseMeta, PlacedItem, SitePayload } from '../types';
import { computeBioclimaticSummary } from '../lib/bioclimatic';
import { generateFloorplanSvg, generateSunPathSvg } from '../lib/floorplanSvg';

interface PrintExportModalProps {
  site: SitePayload;
  items: PlacedItem[];
  defaultHomeId: number;
  onClose: () => void;
}

export function PrintExportModal({
  site,
  items,
  defaultHomeId,
  onClose,
}: PrintExportModalProps) {
  // Own house only: the print pack carries the shopping list and prices, which are private per house.
  const homeId = defaultHomeId === 11 ? 11 : 9;

  // Add a body class while open so @media print hides the 3D canvas & HUD cleanly
  useEffect(() => {
    document.body.classList.add('printing-pack');
    return () => {
      document.body.classList.remove('printing-pack');
    };
  }, []);

  const house: HouseMeta | undefined = useMemo(
    () => site.houses.find((h) => h.id === homeId) ?? site.houses[0],
    [site.houses, homeId]
  );

  const houseItems = useMemo(
    () => items.filter((it) => it.homeId === (house?.id ?? homeId)),
    [items, house, homeId]
  );

  const groupedItems = useMemo(() => {
    const map = new Map<string, PlacedItem[]>();
    for (const it of houseItems) {
      const key = it.roomName || 'Unassigned';
      const list = map.get(key) ?? [];
      list.push(it);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([room, list]) => ({
        room,
        items: list,
        subtotal: list.reduce((sum, x) => sum + (x.priceEur || 0), 0),
      }));
  }, [houseItems]);

  const grandTotal = useMemo(
    () => houseItems.reduce((sum, x) => sum + (x.priceEur || 0), 0),
    [houseItems]
  );

  const floorplanSvg = useMemo(
    () => (house ? generateFloorplanSvg(house, houseItems) : ''),
    [house, houseItems]
  );

  const { lat, lon, elevationNGF } = site.siteConfig.origin;
  const summerBio = useMemo(
    () => computeBioclimaticSummary(172, lat, lon, house),
    [lat, lon, house]
  );
  const winterBio = useMemo(
    () => computeBioclimaticSummary(355, lat, lon, house),
    [lat, lon, house]
  );
  const sunPathSvg = useMemo(() => generateSunPathSvg(lat, lon), [lat, lon]);

  const handleDownloadSvg = () => {
    if (!floorplanSvg || !house) return;
    const blob = new Blob([floorplanSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lapoterie-house${house.id}-floorplan.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrint = () => {
    window.print();
  };

  if (!house) return null;

  const generatedDate = new Date().toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  return (
    <div className="print-pack-overlay fixed inset-0 z-50 bg-stone-950/60 backdrop-blur-xs flex flex-col items-center justify-center p-3 sm:p-5">
      <div className="print-pack-shell bg-white rounded-2xl shadow-2xl border border-stone-200 w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Top Action Bar (hidden on print) */}
        <div className="no-print px-5 py-3.5 border-b border-stone-200 bg-stone-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-700 text-white flex items-center justify-center">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-stone-900">
                Architectural Print Pack (2D Plan · Shopping List · Sun Study)
              </h2>
              <p className="text-xs text-stone-500">
                A4 Landscape PDF ready · {house.name}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="px-2.5 py-1 rounded-lg bg-stone-900 text-white text-xs font-medium">House #{homeId}</div>

            <button
              type="button"
              onClick={handleDownloadSvg}
              className="px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download .SVG
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-200 cursor-pointer"
              aria-label="Close print pack"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable 3-Page Document Preview (renders cleanly as 3 A4 Landscape pages in @media print) */}
        <div className="print-pack-document flex-1 overflow-y-auto bg-stone-100 p-4 sm:p-6 space-y-6">
          {/* PAGE 1: 2D Furnished Floor Plan + Room Surface Schedule */}
          <section className="print-page bg-white rounded-xl border border-stone-200 shadow-xs p-5 space-y-4">
            <div className="flex items-start justify-between border-b border-stone-200 pb-2.5">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                  Page 1 / 3 · 2D Furnished Floor Plan
                </div>
                <h1 className="text-lg font-bold text-stone-900">{house.name}</h1>
                <p className="text-xs text-stone-500">
                  {house.address} · Parcels: {house.parcels.join(', ')}
                </p>
              </div>
              <div className="text-right text-xs text-stone-600">
                <div className="font-semibold text-stone-900">
                  Habitable: {house.habitableAreaM2} m² · Annex: {house.annexAreaM2} m²
                </div>
                <div>Generated {generatedDate}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Vector SVG Floor Plan */}
              <div className="lg:col-span-8 border border-stone-200 rounded-lg p-2 bg-white overflow-hidden">
                <div
                  className="w-full [&>svg]:w-full [&>svg]:h-auto [&>svg]:max-h-[560px]"
                  dangerouslySetInnerHTML={{ __html: floorplanSvg }}
                />
              </div>

              {/* Room Surface Schedule */}
              <div className="lg:col-span-4 border border-stone-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-stone-50 border-b border-stone-200 text-xs font-semibold text-stone-800">
                  Room Surface Schedule
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 bg-stone-50/50 text-stone-500 text-[11px]">
                      <th className="text-left px-3 py-1.5 font-medium">Room</th>
                      <th className="text-right px-3 py-1.5 font-medium">Area</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {house.rooms.map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-1 text-stone-800 font-medium">
                          {r.name}
                          {r.vaulted && (
                            <span className="ml-1 text-[10px] text-stone-400">(vaulted)</span>
                          )}
                        </td>
                        <td className="px-3 py-1 text-right text-stone-700 tabular-nums">
                          {r.areaM2.toFixed(2)} m²
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-stone-200 bg-emerald-50/60 font-semibold text-emerald-950">
                      <td className="px-3 py-1.5">Habitable Total</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">
                        {house.habitableAreaM2.toFixed(2)} m²
                      </td>
                    </tr>
                    <tr className="bg-stone-50 font-medium text-stone-700">
                      <td className="px-3 py-1">Annex / Terraces</td>
                      <td className="px-3 py-1 text-right tabular-nums">
                        {house.annexAreaM2.toFixed(2)} m²
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </section>

          {/* PAGE 2: Itemized Furniture Shopping List Grouped by Room */}
          <section className="print-page bg-white rounded-xl border border-stone-200 shadow-xs p-5 space-y-4">
            <div className="flex items-start justify-between border-b border-stone-200 pb-2.5">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                  Page 2 / 3 · Itemized Furniture &amp; Fixtures Schedule
                </div>
                <h2 className="text-lg font-bold text-stone-900">
                  Shopping List — House #{house.id}
                </h2>
                <p className="text-xs text-stone-500">
                  Grouped by room · {houseItems.length} placed item{houseItems.length === 1 ? '' : 's'}
                </p>
              </div>
              <div className="text-right">
                <div className="text-xs text-stone-500">Estimated Grand Total</div>
                <div className="text-lg font-bold text-emerald-800 tabular-nums">
                  €{grandTotal.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
            </div>

            {groupedItems.length === 0 ? (
              <div className="py-10 text-center text-xs text-stone-400">
                No furniture items placed in House #{house.id} yet.
              </div>
            ) : (
              <div className="space-y-3">
                {groupedItems.map((grp) => (
                  <div key={grp.room} className="border border-stone-200 rounded-lg overflow-hidden">
                    <div className="px-3 py-1.5 bg-stone-50 border-b border-stone-200 flex items-center justify-between text-xs font-semibold text-stone-800">
                      <span>
                        {grp.room} ({grp.items.length})
                      </span>
                      <span className="tabular-nums">
                        €{grp.subtotal.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-stone-100 text-[10px] uppercase tracking-wide text-stone-500 bg-white">
                          <th className="text-left px-3 py-1.5 font-medium">Item</th>
                          <th className="text-left px-3 py-1.5 font-medium">Dimensions (W×D×H)</th>
                          <th className="text-left px-3 py-1.5 font-medium">Store</th>
                          <th className="text-left px-3 py-1.5 font-medium">Link</th>
                          <th className="text-left px-3 py-1.5 font-medium">Status</th>
                          <th className="text-right px-3 py-1.5 font-medium">Price (EUR)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {grp.items.map((it) => (
                          <tr key={it.id}>
                            <td className="px-3 py-1.5 font-medium text-stone-900">{it.name}</td>
                            <td className="px-3 py-1.5 text-stone-600 tabular-nums">
                              {it.widthCm} × {it.depthCm} × {it.heightCm} cm
                            </td>
                            <td className="px-3 py-1.5 text-stone-600">{it.store || '—'}</td>
                            <td className="px-3 py-1.5 text-emerald-700 max-w-[180px] truncate">
                              {it.productUrl ? (
                                <a
                                  href={it.productUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 hover:underline"
                                >
                                  <span className="truncate">{it.productUrl.replace(/^https?:\/\//, '')}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0 no-print" />
                                </a>
                              ) : (
                                <span className="text-stone-400">—</span>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-stone-700">{it.status}</td>
                            <td className="px-3 py-1.5 text-right font-semibold text-stone-900 tabular-nums">
                              €{it.priceEur.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}

                <div className="flex items-center justify-between px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm font-bold text-emerald-950">
                  <span>Grand Total ({houseItems.length} items)</span>
                  <span className="tabular-nums">
                    €{grandTotal.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            )}
          </section>

          {/* PAGE 3: Sun-Path & Bioclimatic Summary */}
          <section className="print-page bg-white rounded-xl border border-stone-200 shadow-xs p-5 space-y-4">
            <div className="flex items-start justify-between border-b border-stone-200 pb-2.5">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                  Page 3 / 3 · Sun-Path &amp; Bioclimatic Solar Study
                </div>
                <h2 className="text-lg font-bold text-stone-900">
                  Solar Exposure &amp; Solstice Comparison — House #{house.id}
                </h2>
                <p className="text-xs text-stone-500">
                  Site · {lat.toFixed(4)}°N, {lon.toFixed(4)}°E · Elevation {elevationNGF} m NGF
                </p>
              </div>
              <div className="text-right text-xs text-stone-600">
                <div className="font-semibold text-stone-900">
                  Building Rotation: {house.placement.rotationDeg}°
                </div>
                <div>June 21 vs December 21</div>
              </div>
            </div>

            {/* Summer vs Winter Solstice Comparison Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                {
                  title: 'Summer Solstice — June 21 (CEST)',
                  bio: summerBio,
                  accent: 'border-amber-200 bg-amber-50/50',
                  badge: 'text-amber-800',
                },
                {
                  title: 'Winter Solstice — December 21 (CET)',
                  bio: winterBio,
                  accent: 'border-sky-200 bg-sky-50/50',
                  badge: 'text-sky-800',
                },
              ].map((card) => (
                <div key={card.title} className={`rounded-xl border p-3.5 space-y-2.5 ${card.accent}`}>
                  <div className={`text-xs font-bold flex items-center gap-1.5 ${card.badge}`}>
                    <Sun className="w-4 h-4" />
                    {card.title}
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center">
                    <div className="bg-white rounded-lg p-2 border border-stone-200/70">
                      <div className="text-[10px] text-stone-500 flex items-center justify-center gap-0.5">
                        <Sunrise className="w-3 h-3 text-amber-500" /> Sunrise
                      </div>
                      <div className="text-sm font-bold text-stone-900">{card.bio.sunriseLabel}</div>
                    </div>
                    <div className="bg-white rounded-lg p-2 border border-stone-200/70">
                      <div className="text-[10px] text-stone-500 flex items-center justify-center gap-0.5">
                        <Sunset className="w-3 h-3 text-orange-500" /> Sunset
                      </div>
                      <div className="text-sm font-bold text-stone-900">{card.bio.sunsetLabel}</div>
                    </div>
                    <div className="bg-white rounded-lg p-2 border border-stone-200/70">
                      <div className="text-[10px] text-stone-500">Daylight</div>
                      <div className="text-sm font-bold text-stone-900">{card.bio.daylightHours}h</div>
                    </div>
                    <div className="bg-white rounded-lg p-2 border border-stone-200/70">
                      <div className="text-[10px] text-stone-500">Peak Alt</div>
                      <div className="text-sm font-bold text-amber-700">{card.bio.maxAltitudeDeg}°</div>
                    </div>
                  </div>
                  <p className="text-[11px] text-stone-600 leading-snug">{card.bio.seasonNote}</p>
                </div>
              ))}
            </div>

            {/* Solar Altitude Curve + Key Facades Table */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <div className="lg:col-span-6 border border-stone-200 rounded-lg p-3 bg-white">
                <div className="text-xs font-semibold text-stone-800 mb-1.5">
                  Solar Altitude Curve (Jun 21 · Mar 20 · Dec 21)
                </div>
                <div
                  className="w-full [&>svg]:w-full [&>svg]:h-auto"
                  dangerouslySetInnerHTML={{ __html: sunPathSvg }}
                />
              </div>

              <div className="lg:col-span-6 border border-stone-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-stone-50 border-b border-stone-200 text-xs font-semibold text-stone-800">
                  Solar Angles &amp; Exposure on Key Facades (House #{house.id})
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 bg-stone-50/50 text-[11px] text-stone-500">
                      <th className="text-left px-3 py-1.5 font-medium">Facade</th>
                      <th className="text-center px-2 py-1.5 font-medium">Facing</th>
                      <th className="text-right px-2 py-1.5 font-medium">Jun 21 Direct / Shade</th>
                      <th className="text-right px-3 py-1.5 font-medium">Dec 21 Direct / Shade</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {summerBio.facades.map((sf, idx) => {
                      const wf = winterBio.facades[idx];
                      return (
                        <tr key={sf.id}>
                          <td className="px-3 py-2 font-medium text-stone-900">
                            {sf.label}
                            {sf.hasOverhang && (
                              <span className="ml-1.5 px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 text-[10px]">
                                Overhang
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-center font-semibold text-stone-700">
                            {sf.compass}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums text-stone-800">
                            <span className="font-semibold text-amber-700">{sf.directHours}h</span>
                            {sf.shadedHours > 0 && (
                              <span className="text-emerald-700"> +{sf.shadedHours}h shade</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-stone-800">
                            <span className="font-semibold text-sky-700">{wf?.directHours ?? 0}h</span>
                            {(wf?.shadedHours ?? 0) > 0 && (
                              <span className="text-emerald-700"> +{wf?.shadedHours}h shade</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
