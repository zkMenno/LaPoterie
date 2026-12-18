import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, simplify, weld } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

// Keep sharp memory footprint tiny inside the 512m Hetzner container
sharp.cache(false);
sharp.concurrency(1);

export const MAX_GLB_TRIANGLES = 50_000;
export const MAX_TEXTURE_DIM = 1024;
export const MAX_OUTPUT_GLB_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_INPUT_GLB_BYTES = 25 * 1024 * 1024; // 25 MB raw before optimization
export const MAX_DECODED_GEOMETRY_BYTES = 64 * 1024 * 1024; // what Draco/meshopt may expand to (512 MB container)
const MAX_IMAGE_INPUT_PIXELS = 40_000_000; // Decompression bomb guard (~6300x6300)

// Geometry compression we can decode but deliberately never re-encode: the sanitized output
// is plain glTF so the browser needs no Draco/meshopt WASM decoders.
const DECODE_ONLY_EXTENSIONS = new Set([
  'KHR_draco_mesh_compression',
  'EXT_meshopt_compression',
  'KHR_meshopt_compression',
]);
// Texture formats sharp can transcode to JPEG/PNG (KTX2/Basis is left untouched).
const TRANSCODE_MIME_TYPES = new Set(['image/webp', 'image/avif']);
const TRANSCODE_EXTENSIONS = new Set(['EXT_texture_webp', 'EXT_texture_avif']);

let ioPromise: Promise<NodeIO> | null = null;

/**
 * Shared NodeIO with every official glTF extension registered, plus Draco + meshopt
 * decoders (IKEA's Rotera models ship Draco geometry and WebP textures).
 */
function getGltfIO(): Promise<NodeIO> {
  if (!ioPromise) {
    ioPromise = (async () => {
      await MeshoptDecoder.ready;
      return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
        'draco3d.decoder': await draco3d.createDecoderModule(),
        'meshopt.decoder': MeshoptDecoder,
      });
    })().catch((err) => {
      ioPromise = null;
      throw err;
    });
  }
  return ioPromise;
}

export class GlbValidationError extends Error {
  code: string;
  constructor(message: string, code = 'INVALID_GLB') {
    super(message);
    this.name = 'GlbValidationError';
    this.code = code;
  }
}

export interface SanitizedGlbResult {
  fileName: string;
  filePath: string;
  modelUrl: string;
  sizeBytes: number;
  triangleCount: number;
  originalTriangleCount: number;
  texturesResized: number;
  boundsM: { width: number; height: number; depth: number };
}

/**
 * Validates raw GLB binary header and inspects the JSON chunk directly to
 * reject any external URIs (http/https/file/relative paths) before gltf-transform
 * touches the buffer.
 */
export function inspectGlbHeaderAndUris(glbBytes: Uint8Array): void {
  if (glbBytes.byteLength < 20) {
    throw new GlbValidationError('File is too small to be a valid .glb', 'INVALID_HEADER');
  }
  if (glbBytes.byteLength > MAX_INPUT_GLB_BYTES) {
    throw new GlbValidationError('Input .glb exceeds 25 MB limit', 'TOO_LARGE');
  }

  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const length = view.getUint32(8, true);

  // 'glTF' in little-endian = 0x46546C67
  if (magic !== 0x46546c67) {
    throw new GlbValidationError('Invalid .glb magic bytes (expected glTF binary)', 'INVALID_MAGIC');
  }
  if (version !== 2) {
    throw new GlbValidationError(`Unsupported glTF version ${version} (expected 2)`, 'UNSUPPORTED_VERSION');
  }
  if (length > glbBytes.byteLength) {
    throw new GlbValidationError('Truncated .glb file', 'TRUNCATED');
  }

  const chunk0Len = view.getUint32(12, true);
  const chunk0Type = view.getUint32(16, true);
  // 'JSON' = 0x4E4F534A
  if (chunk0Type !== 0x4e4f534a || 20 + chunk0Len > glbBytes.byteLength) {
    throw new GlbValidationError('Missing or malformed glTF JSON chunk', 'INVALID_JSON_CHUNK');
  }

  let json: Record<string, unknown>;
  try {
    const jsonStr = Buffer.from(glbBytes.buffer, glbBytes.byteOffset + 20, chunk0Len).toString('utf8');
    json = JSON.parse(jsonStr) as Record<string, unknown>;
  } catch {
    throw new GlbValidationError('Malformed JSON inside .glb', 'INVALID_JSON');
  }

  const checkUriList = (list: unknown, kind: string) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (item && typeof item === 'object' && 'uri' in item) {
        const uri = String((item as { uri?: unknown }).uri ?? '').trim();
        if (!uri) continue;
        // Reject any external or relative URI (http:, https:, file:, //, path/to/file, etc.)
        if (!uri.startsWith('data:')) {
          throw new GlbValidationError(
            `External URI in glTF ${kind} is not allowed: "${uri.slice(0, 80)}"`,
            'EXTERNAL_URI'
          );
        }
      }
    }
  };

  checkUriList(json.buffers, 'buffers');
  checkUriList(json.images, 'images');

  // Decompression-bomb guard: Draco/meshopt decoders allocate what the JSON declares,
  // before any triangle check. Reject files that declare more than the budget.
  if (declaredDecodedBytes(json) > MAX_DECODED_GEOMETRY_BYTES) {
    throw new GlbValidationError('Model geometry is too large to decode safely', 'TOO_LARGE');
  }
}

const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

/** Bytes the decoders would allocate, from accessor counts and meshopt buffer views. Malformed → Infinity. */
export function declaredDecodedBytes(json: Record<string, unknown>): number {
  let total = 0;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : NaN);
  for (const acc of Array.isArray(json.accessors) ? json.accessors : []) {
    const a = (acc ?? {}) as { count?: unknown; componentType?: unknown; type?: unknown };
    const size = num(a.count) * (COMPONENT_BYTES[Number(a.componentType)] ?? 4) * (TYPE_COMPONENTS[String(a.type)] ?? 16);
    if (Number.isNaN(size)) return Infinity;
    total += size;
  }
  for (const bv of Array.isArray(json.bufferViews) ? json.bufferViews : []) {
    const ext = ((bv ?? {}) as { extensions?: Record<string, { count?: unknown; byteStride?: unknown }> }).extensions;
    const mo = ext?.EXT_meshopt_compression ?? ext?.KHR_meshopt_compression;
    if (!mo) continue;
    const size = num(mo.count) * num(mo.byteStride);
    if (Number.isNaN(size)) return Infinity;
    total += size;
  }
  return total;
}

export function countDocumentTriangles(doc: Document): number {
  let total = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const mode = prim.getMode();
      const indices = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      const count = indices ? indices.getCount() : pos ? pos.getCount() : 0;
      if (count <= 0) continue;

      if (mode === 4) {
        // TRIANGLES
        total += Math.floor(count / 3);
      } else if (mode === 5 || mode === 6) {
        // TRIANGLE_STRIP or TRIANGLE_FAN
        total += Math.max(0, count - 2);
      }
    }
  }
  return total;
}

function computeDocumentBounds(doc: Document): { width: number; height: number; depth: number } {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      const min = pos.getMin([0, 0, 0]);
      const max = pos.getMax([0, 0, 0]);
      if (min[0] < minX) minX = min[0];
      if (min[1] < minY) minY = min[1];
      if (min[2] < minZ) minZ = min[2];
      if (max[0] > maxX) maxX = max[0];
      if (max[1] > maxY) maxY = max[1];
      if (max[2] > maxZ) maxZ = max[2];
    }
  }

  if (!Number.isFinite(minX)) {
    return { width: 1, height: 1, depth: 1 };
  }
  return {
    width: Math.max(0.01, Number((maxX - minX).toFixed(4))),
    height: Math.max(0.01, Number((maxY - minY).toFixed(4))),
    depth: Math.max(0.01, Number((maxZ - minZ).toFixed(4))),
  };
}

async function optimizeTextures(doc: Document, maxDim: number, jpegQuality: number): Promise<number> {
  let resizedCount = 0;
  for (const tex of doc.getRoot().listTextures()) {
    tex.setURI('');
    const raw = tex.getImage();
    if (!raw || raw.byteLength === 0) continue;
    if (tex.getMimeType() === 'image/ktx2') continue; // GPU texture format: sharp can't read it

    try {
      const img = sharp(Buffer.from(raw), { limitInputPixels: MAX_IMAGE_INPUT_PIXELS });
      const meta = await img.metadata();
      const w = meta.width ?? 0;
      const h = meta.height ?? 0;
      const needsResize = w > maxDim || h > maxDim;
      const needsCompress = raw.byteLength > 250_000 || maxDim < MAX_TEXTURE_DIM;
      // WebP/AVIF textures (IKEA) are always transcoded so no browser extension support is needed
      const needsTranscode = TRANSCODE_MIME_TYPES.has(tex.getMimeType()) || meta.format === 'webp' || meta.format === 'heif';

      if (!needsResize && !needsCompress && !needsTranscode) continue;

      const pipeline = sharp(Buffer.from(raw), { limitInputPixels: MAX_IMAGE_INPUT_PIXELS }).resize(
        maxDim,
        maxDim,
        { fit: 'inside', withoutEnlargement: true }
      );

      let outBuf: Buffer;
      let outMime: string;
      if (meta.hasAlpha) {
        outBuf = await pipeline.png({ compressionLevel: 9, palette: true }).toBuffer();
        outMime = 'image/png';
      } else {
        outBuf = await pipeline.jpeg({ quality: jpegQuality, mozjpeg: true }).toBuffer();
        outMime = 'image/jpeg';
      }

      tex.setImage(new Uint8Array(outBuf));
      tex.setMimeType(outMime);
      resizedCount++;
    } catch {
      throw new GlbValidationError('Embedded texture is corrupted or exceeds pixel safety limit', 'INVALID_TEXTURE');
    }
  }
  return resizedCount;
}

function dropUnusedTextureExtensions(doc: Document): void {
  const stillUsed = doc
    .getRoot()
    .listTextures()
    .some((t) => TRANSCODE_MIME_TYPES.has(t.getMimeType()));
  if (stillUsed) return;
  for (const ext of doc.getRoot().listExtensionsUsed()) {
    if (TRANSCODE_EXTENSIONS.has(ext.extensionName)) ext.dispose();
  }
}

/**
 * Mandatory server-side .glb sanitizer & optimizer:
 * - Rejects invalid headers and any external URIs
 * - Deduplicates & prunes unused resources
 * - Caps geometry at <= 50,000 triangles via meshoptimizer simplification
 * - Downscales embedded textures to <= 1024x1024 via sharp
 * - Saves sanitized binary to /data/uploads/small/models/<id>.glb (<= 5 MB)
 */
export async function sanitizeAndOptimizeGlb(
  input: Uint8Array | string,
  modelsDir: string
): Promise<SanitizedGlbResult> {
  const glbBytes = typeof input === 'string' ? fs.readFileSync(input) : input;
  inspectGlbHeaderAndUris(glbBytes);

  const io = await getGltfIO();
  let doc: Document;
  try {
    doc = await io.readBinary(new Uint8Array(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength));
  } catch (err) {
    throw new GlbValidationError(
      `Failed to parse .glb: ${err instanceof Error ? err.message : 'invalid binary'}`,
      'PARSE_FAILED'
    );
  }

  // Geometry is decoded in memory now; don't re-encode Draco/meshopt on write.
  for (const ext of doc.getRoot().listExtensionsUsed()) {
    if (DECODE_ONLY_EXTENSIONS.has(ext.extensionName)) ext.dispose();
  }

  // Strip any residual URIs on buffers/textures
  for (const buf of doc.getRoot().listBuffers()) {
    buf.setURI('');
  }
  for (const tex of doc.getRoot().listTextures()) {
    tex.setURI('');
  }

  const originalTriangleCount = countDocumentTriangles(doc);
  if (originalTriangleCount === 0) {
    throw new GlbValidationError('GLB contains no renderable mesh triangles', 'EMPTY_MESH');
  }

  await doc.transform(dedup(), prune());

  let triangleCount = countDocumentTriangles(doc);
  if (triangleCount > MAX_GLB_TRIANGLES) {
    await MeshoptSimplifier.ready;
    const ratio = Math.max(0.05, Math.min(0.95, (MAX_GLB_TRIANGLES * 0.92) / triangleCount));
    await doc.transform(
      weld(),
      simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.01 })
    );
    triangleCount = countDocumentTriangles(doc);

    if (triangleCount > MAX_GLB_TRIANGLES) {
      const ratio2 = Math.max(0.02, Math.min(0.9, (MAX_GLB_TRIANGLES * 0.85) / triangleCount));
      await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: ratio2, error: 0.05 }));
      triangleCount = countDocumentTriangles(doc);
    }

    if (triangleCount > MAX_GLB_TRIANGLES) {
      throw new GlbValidationError(
        `Model has ${triangleCount.toLocaleString()} triangles after simplification (max ${MAX_GLB_TRIANGLES.toLocaleString()})`,
        'TOO_MANY_TRIANGLES'
      );
    }
  }

  let texturesResized = await optimizeTextures(doc, MAX_TEXTURE_DIM, 82);
  dropUnusedTextureExtensions(doc);
  let outputBytes = await io.writeBinary(doc);

  if (outputBytes.byteLength > MAX_OUTPUT_GLB_BYTES) {
    // Second pass with tighter 512px textures to keep mobile WebGL fast & <5 MB
    texturesResized += await optimizeTextures(doc, 512, 72);
    outputBytes = await io.writeBinary(doc);
  }

  if (outputBytes.byteLength > MAX_OUTPUT_GLB_BYTES) {
    throw new GlbValidationError(
      `Optimized .glb is still ${(outputBytes.byteLength / (1024 * 1024)).toFixed(1)} MB (max 5 MB)`,
      'OUTPUT_TOO_LARGE'
    );
  }

  fs.mkdirSync(modelsDir, { recursive: true });
  const fileName = `m-${crypto.randomBytes(8).toString('hex')}.glb`;
  const filePath = path.join(modelsDir, fileName);
  fs.writeFileSync(filePath, outputBytes);

  return {
    fileName,
    filePath,
    modelUrl: `/uploads/small/models/${fileName}`,
    sizeBytes: outputBytes.byteLength,
    triangleCount,
    originalTriangleCount,
    texturesResized,
    boundsM: computeDocumentBounds(doc),
  };
}

/**
 * Saves a product photo locally to /data/uploads/small/thumbs/ (max 512px JPEG)
 * so external retailer thumbnails are never hotlinked.
 */
export async function saveLocalThumbnail(rawBytes: Buffer, thumbsDir: string): Promise<string> {
  if (!rawBytes.length) return '';
  fs.mkdirSync(thumbsDir, { recursive: true });

  const outBuf = await sharp(rawBytes, { limitInputPixels: MAX_IMAGE_INPUT_PIXELS })
    .rotate()
    .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();

  const fileName = `t-${crypto.randomBytes(8).toString('hex')}.jpg`;
  fs.writeFileSync(path.join(thumbsDir, fileName), outBuf);
  return `/uploads/small/thumbs/${fileName}`;
}
