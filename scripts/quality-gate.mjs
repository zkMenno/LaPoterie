#!/usr/bin/env node
/**
 * LaPoterie Furniture Fidelity & Performance Quality Gate
 *
 * Verifies:
 * 1. 100% of items in data/catalog/starter-library.json map to a dedicated multi-part builder (zero fallbacks)
 * 2. Zero NaN / Infinity vertices across all catalog & starter-layout meshes
 * 3. Bounding boxes match catalog widthCm × depthCm × heightCm within 5% (plus mount alignment checks)
 * 4. Full House 9 + House 11 starter layouts stay within strict mobile-friendly triangle, geometry & material budgets
 * 5. Kitchen finish PBR integration binds maps cleanly without leaking external textures
 * 6. Reference-counted geometry & material caches drain cleanly to zero on dispose (zero GPU memory leaks)
 *
 * Usage:
 *   node scripts/quality-gate.mjs
 *   node scripts/quality-gate.mjs --json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  CATALOG_BUILDER_MAP,
  buildFurnitureModel,
  disposeFurnitureMeshCaches,
  getFurnitureCacheStats,
  inspectFurnitureGroup,
  isKitchenCabinetItem,
  resolveFurnitureBuilder,
} from '../src/lib/furnitureMeshes.ts';

export const QUALITY_BUDGETS = Object.freeze({
  bboxToleranceRatio: 0.05,
  minSubMeshesPerItem: 2,
  maxTrianglesPerItem: 2500,
  maxTrianglesPerHouse: 45000,
  maxTotalTrianglesH9H11: 75000,
  maxUniqueGeometriesH9H11: 80,
  // 150 -> 160 (16/12): House 9 NORDEN sofa in its real light grey (5 fabric shades). New gym/plate pieces reuse
  // shared materials; pooled MeshStandardMaterials of one type share shader programs, so the cost is small.
  maxUniqueMaterialsH9H11: 160,
});

function readJson(rootDir, relPath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relPath), 'utf8'));
}

/**
 * Run all catalog fidelity, bounding-box, layout performance-budget, PBR, and leak checks.
 * Returns a structured report `{ passed, failures, catalog, layouts, kitchenPbr, cacheAfterDispose }`.
 */
export function runFurnitureQualityGate(rootDir = process.cwd()) {
  disposeFurnitureMeshCaches();

  const catalog = readJson(rootDir, 'data/catalog/starter-library.json');
  const starterLayouts = readJson(rootDir, 'data/site/starter-layouts.json');
  const catalogById = new Map(catalog.map((item) => [item.id, item]));

  const failures = [];
  const catalogReports = [];

  // 1. Catalog 100% coverage, multi-part fidelity, vertex finiteness, and ±5% bounding box check
  for (const item of catalog) {
    const resolved = resolveFurnitureBuilder({
      catalogItemId: item.id,
      name: item.name,
      category: item.category,
      shape: item.shape,
      mountType: item.mountType,
      ceilingMount: item.ceilingMount,
      widthCm: item.widthCm,
      depthCm: item.depthCm,
      heightCm: item.heightCm,
      color: item.color,
    });

    if (!CATALOG_BUILDER_MAP[item.id] || resolved.isFallback) {
      failures.push(`Catalog item "${item.id}" fell back to "${resolved.builderId}" (must map to a dedicated builder)`);
    }

    const built = buildFurnitureModel({
      catalogItemId: item.id,
      name: item.name,
      category: item.category,
      shape: item.shape,
      mountType: item.mountType,
      ceilingMount: item.ceilingMount,
      widthCm: item.widthCm,
      depthCm: item.depthCm,
      heightCm: item.heightCm,
      dropCm: 0,
      color: item.color,
    });

    const stats = inspectFurnitureGroup(built.group);
    const expW = item.widthCm / 100;
    const expH = item.heightCm / 100;
    const expD = item.depthCm / 100;

    const errW = Math.abs(stats.bboxSize[0] - expW) / expW;
    const errH = Math.abs(stats.bboxSize[1] - expH) / expH;
    const errD = Math.abs(stats.bboxSize[2] - expD) / expD;
    const maxErr = Math.max(errW, errH, errD);

    if (stats.meshCount < QUALITY_BUDGETS.minSubMeshesPerItem) {
      failures.push(`Catalog item "${item.id}" only has ${stats.meshCount} sub-mesh (expected >= ${QUALITY_BUDGETS.minSubMeshesPerItem})`);
    }
    if (stats.nonFiniteVertices > 0) {
      failures.push(`Catalog item "${item.id}" contains ${stats.nonFiniteVertices} NaN/Infinity vertices`);
    }
    if (stats.triangleCount <= 0) {
      failures.push(`Catalog item "${item.id}" produced 0 triangles`);
    }
    if (stats.triangleCount > QUALITY_BUDGETS.maxTrianglesPerItem) {
      failures.push(
        `Catalog item "${item.id}" exceeded per-item triangle budget (${stats.triangleCount} > ${QUALITY_BUDGETS.maxTrianglesPerItem})`
      );
    }
    const bboxAllFinite =
      stats.bboxSize.every(Number.isFinite) &&
      stats.bboxMin.every(Number.isFinite) &&
      stats.bboxMax.every(Number.isFinite) &&
      Number.isFinite(maxErr);

    if (!bboxAllFinite) {
      failures.push(`Catalog item "${item.id}" produced non-finite world bounding box (possible NaN transform)`);
    } else if (maxErr > QUALITY_BUDGETS.bboxToleranceRatio) {
      failures.push(
        `Catalog item "${item.id}" bbox [${stats.bboxSize.map((v) => (v * 100).toFixed(1)).join('×')} cm] deviates ${(maxErr * 100).toFixed(2)}% from catalog [${item.widthCm}×${item.heightCm}×${item.depthCm} cm] (max 5%)`
      );
    }

    // Mount alignment sanity checks
    if (item.mountType === 'floor' && (!Number.isFinite(stats.bboxMin[1]) || Math.abs(stats.bboxMin[1]) > 0.02)) {
      failures.push(`Floor item "${item.id}" is not grounded at Y=0 (minY=${stats.bboxMin[1].toFixed(3)}m)`);
    }
    if (
      item.mountType === 'wall' &&
      (!Number.isFinite(stats.bboxMin[1]) || !Number.isFinite(stats.bboxMax[1]) || Math.abs(stats.bboxMin[1] + stats.bboxMax[1]) > 0.03)
    ) {
      failures.push(`Wall item "${item.id}" is not vertically centered around Y=0 (minY=${stats.bboxMin[1].toFixed(3)}, maxY=${stats.bboxMax[1].toFixed(3)})`);
    }
    if (item.mountType === 'ceiling' && (!Number.isFinite(stats.bboxMax[1]) || stats.bboxMax[1] > 0.01)) {
      failures.push(`Ceiling item "${item.id}" extends above ceiling anchor Y=0 (maxY=${stats.bboxMax[1].toFixed(3)}m)`);
    }

    catalogReports.push({
      id: item.id,
      builderId: built.builderId,
      meshCount: stats.meshCount,
      triangleCount: stats.triangleCount,
      maxBboxErrorPct: Number((maxErr * 100).toFixed(2)),
      bboxCm: stats.bboxSize.map((v) => Number((v * 100).toFixed(1))),
      expectedCm: [item.widthCm, item.heightCm, item.depthCm],
    });

    built.dispose();

    // Also verify pendant lighting dropCm span when defaultDropCm > 0
    if (item.mountType === 'ceiling' && item.ceilingMount === 'pendant' && item.defaultDropCm > 0) {
      const dropped = buildFurnitureModel({
        catalogItemId: item.id,
        name: item.name,
        category: item.category,
        shape: item.shape,
        mountType: item.mountType,
        ceilingMount: item.ceilingMount,
        widthCm: item.widthCm,
        depthCm: item.depthCm,
        heightCm: item.heightCm,
        dropCm: item.defaultDropCm,
        color: item.color,
      });
      const dropStats = inspectFurnitureGroup(dropped.group);
      const expDropH = (item.defaultDropCm + item.heightCm) / 100;
      const dropErr = Math.abs(dropStats.bboxSize[1] - expDropH) / expDropH;
      if (dropErr > QUALITY_BUDGETS.bboxToleranceRatio) {
        failures.push(
          `Pendant "${item.id}" with dropCm=${item.defaultDropCm} height ${(dropStats.bboxSize[1] * 100).toFixed(1)}cm deviates ${(dropErr * 100).toFixed(2)}% from expected ${item.defaultDropCm + item.heightCm}cm`
        );
      }
      dropped.dispose();
    }
  }

  const cacheAfterCatalog = getFurnitureCacheStats();
  if (cacheAfterCatalog.geometries !== 0 || cacheAfterCatalog.materials !== 0) {
    failures.push(
      `GPU leak after catalog sweep: ${cacheAfterCatalog.geometries} geometries, ${cacheAfterCatalog.materials} materials still cached`
    );
  }

  // 2. Full House 9 + House 11 simultaneous starter-layout performance budget
  const activeModels = [];
  const houseReports = {};
  let totalItems = 0;
  let totalMeshes = 0;
  let totalTriangles = 0;
  let totalNonFinite = 0;

  for (const houseKey of ['9', '11']) {
    const layout = starterLayouts.houses[houseKey];
    let houseTriangles = 0;
    let houseMeshes = 0;

    for (const [idx, placed] of layout.items.entries()) {
      const cat = catalogById.get(placed.catalogItemId);
      if (!cat) {
        failures.push(`House ${houseKey} item #${idx} references unknown catalogItemId "${placed.catalogItemId}"`);
        continue;
      }

      const built = buildFurnitureModel({
        catalogItemId: placed.catalogItemId,
        name: placed.name ?? cat.name,
        category: cat.category,
        shape: cat.shape,
        mountType: cat.mountType,
        ceilingMount: cat.ceilingMount,
        widthCm: placed.widthCm ?? cat.widthCm,
        depthCm: placed.depthCm ?? cat.depthCm,
        heightCm: placed.heightCm ?? cat.heightCm,
        dropCm: cat.defaultDropCm ?? 0,
        color: placed.color ?? cat.color,
      });

      const stats = inspectFurnitureGroup(built.group);
      houseTriangles += stats.triangleCount;
      houseMeshes += stats.meshCount;
      totalTriangles += stats.triangleCount;
      totalMeshes += stats.meshCount;
      totalItems += 1;
      totalNonFinite += stats.nonFiniteVertices;

      if (built.isFallback) {
        failures.push(`House ${houseKey} item #${idx} ("${placed.catalogItemId}") used fallback builder`);
      }
      if (stats.nonFiniteVertices > 0) {
        failures.push(`House ${houseKey} item #${idx} ("${placed.catalogItemId}") has ${stats.nonFiniteVertices} non-finite vertices`);
      }

      activeModels.push(built);
    }

    houseReports[houseKey] = {
      itemCount: layout.items.length,
      meshCount: houseMeshes,
      triangleCount: houseTriangles,
    };

    if (houseTriangles > QUALITY_BUDGETS.maxTrianglesPerHouse) {
      failures.push(
        `House ${houseKey} triangle count ${houseTriangles} exceeds per-house mobile budget ${QUALITY_BUDGETS.maxTrianglesPerHouse}`
      );
    }
  }

  const sceneCacheStats = getFurnitureCacheStats();

  if (totalTriangles > QUALITY_BUDGETS.maxTotalTrianglesH9H11) {
    failures.push(
      `Combined H9+H11 triangle count ${totalTriangles} exceeds budget ${QUALITY_BUDGETS.maxTotalTrianglesH9H11}`
    );
  }
  if (sceneCacheStats.geometries > QUALITY_BUDGETS.maxUniqueGeometriesH9H11) {
    failures.push(
      `Combined H9+H11 unique geometry count ${sceneCacheStats.geometries} exceeds budget ${QUALITY_BUDGETS.maxUniqueGeometriesH9H11}`
    );
  }
  if (sceneCacheStats.materials > QUALITY_BUDGETS.maxUniqueMaterialsH9H11) {
    failures.push(
      `Combined H9+H11 unique material count ${sceneCacheStats.materials} exceeds budget ${QUALITY_BUDGETS.maxUniqueMaterialsH9H11}`
    );
  }

  for (const m of activeModels) m.dispose();

  // 3. Kitchen Finish PBR Integration Check
  const mockMap = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const mockBump = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  const mockRough = new THREE.DataTexture(new Uint8Array([160, 160, 160, 255]), 1, 1);
  const kitchenItems = catalog.filter((c) => c.category.toLowerCase() === 'kitchen');
  let kitchenPbrVerifiedCount = 0;

  for (const kItem of kitchenItems) {
    if (!isKitchenCabinetItem({ catalogItemId: kItem.id, category: kItem.category, shape: kItem.shape })) {
      failures.push(`Kitchen item "${kItem.id}" not recognized by isKitchenCabinetItem()`);
      continue;
    }
    const built = buildFurnitureModel({
      catalogItemId: kItem.id,
      name: kItem.name,
      category: kItem.category,
      shape: kItem.shape,
      mountType: kItem.mountType,
      widthCm: kItem.widthCm,
      depthCm: kItem.depthCm,
      heightCm: kItem.heightCm,
      color: kItem.color,
      kitchenFinishId: 'kitchen-natural-oak',
      kitchenPbr: {
        map: mockMap,
        bumpMap: mockBump,
        roughnessMap: mockRough,
        bumpScale: 0.015,
        roughness: 0.6,
        metalness: 0.04,
      },
    });

    let foundBoundPbr = false;
    built.group.traverse((obj) => {
      if (!obj.isMesh) return;
      const mat = obj.material;
      if (mat && mat.map === mockMap && mat.bumpMap === mockBump && mat.roughnessMap === mockRough) {
        foundBoundPbr = true;
      }
    });

    if (!foundBoundPbr) {
      failures.push(`Kitchen item "${kItem.id}" did not bind kitchenFinishId PBR maps`);
    } else {
      kitchenPbrVerifiedCount += 1;
    }
    built.dispose();
  }

  mockMap.dispose();
  mockBump.dispose();
  mockRough.dispose();

  const cacheAfterDispose = getFurnitureCacheStats();
  if (
    cacheAfterDispose.geometries !== 0 ||
    cacheAfterDispose.materials !== 0 ||
    cacheAfterDispose.totalGeometryRefs !== 0 ||
    cacheAfterDispose.totalMaterialRefs !== 0
  ) {
    failures.push(`GPU resource leak after full teardown: ${JSON.stringify(cacheAfterDispose)}`);
  }

  return {
    passed: failures.length === 0,
    failures,
    budgets: QUALITY_BUDGETS,
    catalog: {
      totalItems: catalog.length,
      dedicatedMapped: catalogReports.length,
      maxBboxErrorPct: Math.max(...catalogReports.map((r) => r.maxBboxErrorPct)),
      minSubMeshes: Math.min(...catalogReports.map((r) => r.meshCount)),
      maxItemTriangles: Math.max(...catalogReports.map((r) => r.triangleCount)),
      items: catalogReports,
    },
    layouts: {
      houses: houseReports,
      totalItems,
      totalMeshes,
      totalTriangles,
      totalNonFinite,
      uniqueGeometries: sceneCacheStats.geometries,
      uniqueMaterials: sceneCacheStats.materials,
    },
    kitchenPbr: {
      totalKitchenCatalogItems: kitchenItems.length,
      verifiedCount: kitchenPbrVerifiedCount,
    },
    cacheAfterDispose,
  };
}

// CLI entry point
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const report = runFurnitureQualityGate(process.cwd());

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('=== LaPoterie Furniture Fidelity & Performance Quality Gate ===\n');
    console.log(
      `1. Catalog Coverage:     ${report.catalog.dedicatedMapped}/${report.catalog.totalItems} dedicated multi-part builders (min ${report.catalog.minSubMeshes} sub-meshes, max bbox error ${report.catalog.maxBboxErrorPct}% <= 5%)`
    );
    console.log(
      `2. House 9 Layout:       ${report.layouts.houses['9'].itemCount} items | ${report.layouts.houses['9'].meshCount} sub-meshes | ${report.layouts.houses['9'].triangleCount.toLocaleString()} tris (budget <= ${report.budgets.maxTrianglesPerHouse.toLocaleString()})`
    );
    console.log(
      `3. House 11 Layout:      ${report.layouts.houses['11'].itemCount} items | ${report.layouts.houses['11'].meshCount} sub-meshes | ${report.layouts.houses['11'].triangleCount.toLocaleString()} tris (budget <= ${report.budgets.maxTrianglesPerHouse.toLocaleString()})`
    );
    console.log(
      `4. Combined H9 + H11:    ${report.layouts.totalItems} items | ${report.layouts.totalTriangles.toLocaleString()} tris (budget <= ${report.budgets.maxTotalTrianglesH9H11.toLocaleString()}) | ${report.layouts.uniqueGeometries} unique geometries (<= ${report.budgets.maxUniqueGeometriesH9H11}) | ${report.layouts.uniqueMaterials} unique materials (<= ${report.budgets.maxUniqueMaterialsH9H11})`
    );
    console.log(
      `5. Kitchen Finish PBR:   ${report.kitchenPbr.verifiedCount}/${report.kitchenPbr.totalKitchenCatalogItems} kitchen fixtures verified`
    );
    console.log(
      `6. GPU Memory Leaks:     ${report.cacheAfterDispose.geometries} geometries, ${report.cacheAfterDispose.materials} materials remaining after dispose`
    );

    if (report.passed) {
      console.log('\nPASS: All furniture fidelity, bounding-box, PBR, and mobile performance checks passed.');
    } else {
      console.error(`\nFAIL: ${report.failures.length} quality gate violation(s):`);
      for (const f of report.failures) console.error(`  - ${f}`);
    }
  }

  process.exit(report.passed ? 0 : 1);
}
