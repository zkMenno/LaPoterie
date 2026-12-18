import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  CATALOG_BUILDER_MAP,
  buildFurnitureModel,
  disposeFurnitureMeshCaches,
  getFurnitureCacheStats,
  inspectFurnitureGroup,
  isKitchenCabinetItem,
  resolveFurnitureBuilder,
} from '../../src/lib/furnitureMeshes.ts';
import { QUALITY_BUDGETS, runFurnitureQualityGate } from '../../scripts/quality-gate.mjs';

const ROOT = process.cwd();

test('Quality Gate: 100% catalog fidelity, ±5% bounding boxes, zero NaN/Inf, H9+H11 mobile budget, and zero GPU leaks', () => {
  const report = runFurnitureQualityGate(ROOT);
  assert.equal(
    report.passed,
    true,
    `Quality gate failed with ${report.failures.length} issue(s):\n${report.failures.join('\n')}`
  );
  assert.equal(report.catalog.dedicatedMapped, report.catalog.totalItems);
  assert.ok(report.catalog.totalItems >= 50, `Expected at least 50 catalog items, got ${report.catalog.totalItems}`);
  assert.ok(report.catalog.maxBboxErrorPct <= 5.0, `Max bbox error ${report.catalog.maxBboxErrorPct}% exceeded 5%`);
  assert.ok(report.layouts.totalTriangles <= QUALITY_BUDGETS.maxTotalTrianglesH9H11);
  assert.ok(report.layouts.uniqueGeometries <= QUALITY_BUDGETS.maxUniqueGeometriesH9H11);
  assert.ok(report.layouts.uniqueMaterials <= QUALITY_BUDGETS.maxUniqueMaterialsH9H11);
  assert.equal(report.layouts.totalNonFinite, 0);
  assert.equal(report.cacheAfterDispose.geometries, 0);
  assert.equal(report.cacheAfterDispose.materials, 0);
});

test('Every catalog item in starter-library.json maps explicitly in CATALOG_BUILDER_MAP without fallback', () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/catalog/starter-library.json'), 'utf8'));
  for (const item of catalog) {
    assert.ok(
      CATALOG_BUILDER_MAP[item.id],
      `Missing explicit CATALOG_BUILDER_MAP entry for "${item.id}"`
    );
    const res = resolveFurnitureBuilder({
      catalogItemId: item.id,
      name: item.name,
      category: item.category,
      shape: item.shape,
      mountType: item.mountType,
      ceilingMount: item.ceilingMount,
      widthCm: item.widthCm,
      depthCm: item.depthCm,
      heightCm: item.heightCm,
    });
    assert.equal(res.isFallback, false, `Item "${item.id}" must not use fallback builder`);
  }
});

test('Kitchen PBR finish integration applies to kitchen fixtures and excludes bathroom vanities', () => {
  assert.equal(isKitchenCabinetItem({ catalogItemId: 'kitchen-base', category: 'Kitchen', shape: 'kitchen_base' }), true);
  assert.equal(isKitchenCabinetItem({ catalogItemId: 'kitchen-island', category: 'Kitchen', shape: 'kitchen_base' }), true);
  assert.equal(isKitchenCabinetItem({ catalogItemId: 'kitchen-peninsula', category: 'Kitchen', shape: 'kitchen_base' }), true);
  assert.equal(isKitchenCabinetItem({ catalogItemId: 'kitchen-tall', category: 'Kitchen', shape: 'cabinet' }), true);
  assert.equal(isKitchenCabinetItem({ catalogItemId: 'kitchen-wall-cab', category: 'Kitchen', shape: 'cabinet' }), true);
  assert.equal(isKitchenCabinetItem({ catalogItemId: 'double-vanity', category: 'Bathroom', shape: 'kitchen_base' }), false);
  assert.equal(isKitchenCabinetItem({ catalogItemId: 'single-vanity', category: 'Bathroom', shape: 'kitchen_base' }), false);
});

test('Reference-counted cache supports React StrictMode dispose -> retain -> dispose lifecycle and custom texture ownership', () => {
  disposeFurnitureMeshCaches();

  const customTex = new THREE.DataTexture(new Uint8Array([220, 180, 140, 255]), 1, 1);
  let texDisposed = false;
  customTex.addEventListener('dispose', () => {
    texDisposed = true;
  });

  const sofa = buildFurnitureModel({
    catalogItemId: 'sofa-3seat',
    widthCm: 228,
    depthCm: 95,
    heightCm: 83,
    color: '#c9bfb2',
  });
  const rug = buildFurnitureModel({
    catalogItemId: 'rug-large',
    widthCm: 200,
    depthCm: 300,
    heightCm: 2,
    color: '#d8cbb8',
    texture: customTex,
  });

  const before = getFurnitureCacheStats();
  assert.ok(before.geometries > 0 && before.materials > 0);

  // Simulate React 19 StrictMode unmount -> remount -> real unmount
  sofa.dispose();
  sofa.retain();
  const afterRetain = getFurnitureCacheStats();
  assert.ok(afterRetain.geometries >= before.geometries, 'Retain should restore pooled geometry refs');

  sofa.dispose();
  rug.dispose();

  // Double dispose must be safe and idempotent
  sofa.dispose();
  rug.dispose();

  const afterAll = getFurnitureCacheStats();
  assert.deepEqual(afterAll, {
    geometries: 0,
    materials: 0,
    totalGeometryRefs: 0,
    totalMaterialRefs: 0,
  });

  // External texture owned by caller must NOT be disposed by furnitureMeshes
  assert.equal(texDisposed, false, 'Caller-owned texture must not be disposed by furnitureMeshes');
  customTex.dispose();
});

test('Custom/imported items without catalogItemId still build valid multi-part models with finite vertices', () => {
  disposeFurnitureMeshCaches();
  const customCases = [
    { name: 'IKEA Custom Sofa', category: 'Seating', shape: 'sofa', widthCm: 210, depthCm: 92, heightCm: 84, color: '#b4a89c' },
    { name: 'Custom Dining Table', category: 'Tables', shape: 'table', widthCm: 180, depthCm: 90, heightCm: 75, color: '#9c7248' },
    { name: 'Custom Pendant', category: 'Lighting', shape: 'pendant', mountType: 'ceiling', ceilingMount: 'pendant', dropCm: 80, widthCm: 38, depthCm: 38, heightCm: 28, color: '#e8d8be' },
    { name: 'Custom Wall Frame', category: 'Decor', shape: 'frame', mountType: 'wall', widthCm: 75, depthCm: 4, heightCm: 95, color: '#c49b76' },
  ];

  for (const spec of customCases) {
    const built = buildFurnitureModel(spec);
    const info = inspectFurnitureGroup(built.group);
    assert.equal(built.isFallback, false, `Custom case "${spec.name}" should resolve cleanly`);
    assert.ok(info.meshCount >= 2, `Custom case "${spec.name}" should be multi-part`);
    assert.equal(info.nonFiniteVertices, 0, `Custom case "${spec.name}" must have finite vertices`);
    built.dispose();
  }

  assert.equal(getFurnitureCacheStats().geometries, 0);
  assert.equal(getFurnitureCacheStats().materials, 0);
});
