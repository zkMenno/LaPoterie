/**
 * Merges static THREE.Meshes by material, shadow flags and render order: a multi-part
 * furniture piece goes from 10–25 draw calls to 1–4, with shared materials kept intact.
 * Also used by `<MergeStatic>` for static outdoor props.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface MergedFurnitureGroup {
  group: THREE.Group;
  dispose: () => void;
  /** Source meshes that made it into `group` (a bucket whose merge fails is left out). */
  sources: THREE.Mesh[];
}

interface Bucket {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder: number;
  geometries: THREE.BufferGeometry[];
  sources: THREE.Mesh[];
}

const _invRoot = new THREE.Matrix4();

const texId = (t: THREE.Texture | null | undefined) => (t ? t.uuid : '-');

/**
 * Equal-looking materials get the same key (JSX gives every mesh its own material object, so
 * a shed's 20 planks have 20 identical materials). Unknown material types key by identity.
 */
export function materialKey(mat: THREE.Material): string {
  const base = `${mat.type}|${mat.side}|${mat.transparent ? 1 : 0}|${mat.opacity}|${mat.alphaTest}|${
    mat.depthWrite ? 1 : 0
  }|${mat.depthTest ? 1 : 0}|${mat.polygonOffset ? `${mat.polygonOffsetFactor},${mat.polygonOffsetUnits}` : 0}|${
    mat.vertexColors ? 1 : 0
  }|${mat.toneMapped ? 1 : 0}|${mat.visible ? 1 : 0}|${mat.blending}`;
  if (mat instanceof THREE.MeshStandardMaterial) {
    return `${base}|${mat.color.getHexString()}|${mat.emissive.getHexString()}|${mat.emissiveIntensity}|${
      mat.roughness
    }|${mat.metalness}|${mat.flatShading ? 1 : 0}|${mat.wireframe ? 1 : 0}|${mat.envMapIntensity}|${texId(mat.map)}|${texId(
      mat.normalMap
    )}|${texId(mat.roughnessMap)}|${texId(mat.metalnessMap)}|${texId(mat.bumpMap)}|${mat.bumpScale}|${texId(
      mat.emissiveMap
    )}|${texId(mat.alphaMap)}|${texId(mat.aoMap)}|${mat instanceof THREE.MeshPhysicalMaterial ? mat.uuid : ''}`;
  }
  if (mat instanceof THREE.MeshBasicMaterial || mat instanceof THREE.MeshLambertMaterial) {
    return `${base}|${mat.color.getHexString()}|${texId(mat.map)}|${mat.wireframe ? 1 : 0}`;
  }
  return mat.uuid;
}
const _relMatrix = new THREE.Matrix4();

/**
 * Produces a new THREE.Group whose meshes are merged by (material, castShadow, receiveShadow, hasUv).
 * Caller must call `dispose()` on unmount; only the newly merged BufferGeometries are disposed
 * (shared materials and source pooled geometries are never touched).
 */
export function mergeGroupByMaterial(
  source: THREE.Group,
  opts?: { castShadow?: boolean }
): MergedFurnitureGroup {
  const meshes: THREE.Mesh[] = [];
  source.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.visible) meshes.push(obj);
  });
  return mergeMeshesByMaterial(source, meshes, opts);
}

/** True for a mesh that can be baked into a merged mesh (one material, no instancing or skinning). */
export function isMergeableMesh(obj: THREE.Object3D): obj is THREE.Mesh {
  if (!(obj instanceof THREE.Mesh)) return false;
  if ((obj as THREE.InstancedMesh).isInstancedMesh || (obj as THREE.SkinnedMesh).isSkinnedMesh) return false;
  if (Array.isArray(obj.material) || !obj.material || obj.userData.noMerge) return false;
  const geo = obj.geometry as THREE.BufferGeometry | undefined;
  return Boolean(geo?.getAttribute('position')) && Object.keys(geo!.morphAttributes).length === 0;
}

/**
 * Merges `meshes` (descendants of `root`) into a new group in `root`'s local frame.
 * The source meshes are left untouched; the caller decides whether to hide them.
 */
export function mergeMeshesByMaterial(
  root: THREE.Object3D,
  meshes: THREE.Mesh[],
  /**
   * keepAttributes: keep every vertex attribute (vertex colours, uv2) and bucket by attribute layout.
   * shareEqualMaterials: meshes whose materials look the same (`materialKey`) share one bucket.
   */
  opts?: { castShadow?: boolean; keepAttributes?: boolean; shareEqualMaterials?: boolean }
): MergedFurnitureGroup {
  const source = root;
  source.updateMatrixWorld(true);
  _invRoot.copy(source.matrixWorld).invert();

  const buckets = new Map<string, Bucket>();
  const matIds = new Map<THREE.Material, number>();
  let nextMatId = 1;

  const idByKey = new Map<string, number>();
  const getMatId = (mat: THREE.Material): number => {
    if (opts?.shareEqualMaterials) {
      const k = materialKey(mat);
      let kid = idByKey.get(k);
      if (kid === undefined) {
        kid = nextMatId++;
        idByKey.set(k, kid);
      }
      return kid;
    }
    let id = matIds.get(mat);
    if (id === undefined) {
      id = nextMatId++;
      matIds.set(mat, id);
    }
    return id;
  };

  const allowCast = opts?.castShadow ?? true;

  for (const obj of meshes) {
    if (!obj.geometry) continue;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!mat) continue;

    const srcGeo = obj.geometry as THREE.BufferGeometry;
    if (!srcGeo.getAttribute('position')) continue;

    // Clone and convert to non-indexed so every geometry in the bucket has compatible layout
    const cloned = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
    _relMatrix.multiplyMatrices(_invRoot, obj.matrixWorld);
    cloned.applyMatrix4(_relMatrix);

    // Furniture: strip extra attributes that might not match across primitives; keep position, normal, uv.
    if (!opts?.keepAttributes) {
      for (const attrName of Object.keys(cloned.attributes)) {
        if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
          cloned.deleteAttribute(attrName);
        }
      }
    }
    if (!cloned.getAttribute('normal')) {
      cloned.computeVertexNormals();
    }

    const hasUv = Boolean(cloned.getAttribute('uv'));
    const cast = allowCast && obj.castShadow;
    const receive = obj.receiveShadow;
    const layout = opts?.keepAttributes
      ? Object.keys(cloned.attributes)
          .sort()
          .map((n) => {
            const a = cloned.getAttribute(n) as THREE.BufferAttribute;
            return `${n}${a.itemSize}${a.normalized ? 'n' : ''}${a.array.constructor.name}`;
          })
          .join(',')
      : '';
    const key = `${getMatId(mat)}:${layout}:${hasUv ? 1 : 0}:${cast ? 1 : 0}:${receive ? 1 : 0}:${obj.renderOrder}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material: mat, castShadow: cast, receiveShadow: receive, renderOrder: obj.renderOrder, geometries: [], sources: [] };
      buckets.set(key, bucket);
    }
    bucket.geometries.push(cloned);
    bucket.sources.push(obj);
  }

  const mergedGroup = new THREE.Group();
  mergedGroup.name = source.name || 'merged-furniture';
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const mergedSources: THREE.Mesh[] = [];

  for (const bucket of buckets.values()) {
    if (bucket.geometries.length === 0) continue;
    let finalGeo: THREE.BufferGeometry | null = null;
    if (bucket.geometries.length === 1) {
      finalGeo = bucket.geometries[0];
    } else {
      finalGeo = mergeGeometries(bucket.geometries, false);
      for (const g of bucket.geometries) g.dispose();
    }
    if (!finalGeo) continue;
    mergedSources.push(...bucket.sources);
    finalGeo.computeBoundingSphere();
    ownedGeometries.push(finalGeo);

    const mesh = new THREE.Mesh(finalGeo, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    mesh.renderOrder = bucket.renderOrder;
    mergedGroup.add(mesh);
  }

  let disposed = false;
  return {
    group: mergedGroup,
    sources: mergedSources,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const g of ownedGeometries) {
        g.dispose();
      }
    },
  };
}
