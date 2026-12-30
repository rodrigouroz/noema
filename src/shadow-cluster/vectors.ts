import { EMBEDDING_DIM, QUANTIZED_VEC_BYTES, type QuantizedVector } from "./types";

const cleanWhitespace = (s: string | null | undefined): string =>
  (s ?? "").replace(/\s+/g, " ").trim();

/**
 * Embedding text builders matching /workspace/noema-clustering-eval/shared/embed.mjs
 */
export function buildNeutralTitleText(neutralHeadline: string): string {
  return cleanWhitespace(neutralHeadline) || "(vacío)";
}

export function buildOriginalTitleSummaryText(
  originalTitle: string,
  summary: string | null | undefined,
): string {
  const text = cleanWhitespace(
    `${cleanWhitespace(originalTitle)}\n${cleanWhitespace(summary)}`,
  ).slice(0, 1500);
  return text || "(vacío)";
}

export function buildTitleFactsText(
  neutralHeadline: string,
  facts: string[],
): string {
  const text = cleanWhitespace(
    `${cleanWhitespace(neutralHeadline)}\n${facts.join(" ")}`,
  ).slice(0, 2000);
  return text || "(vacío)";
}

export function buildFactText(fact: string): string {
  return cleanWhitespace(fact) || "(vacío)";
}

/**
 * L2-normalize a float vector, returning a new Float32Array.
 * Throws if the vector is empty, non-finite, or zero-norm.
 */
export function l2Normalize(vec: ArrayLike<number>): Float32Array {
  const out = new Float32Array(vec.length);
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i];
    if (!Number.isFinite(v)) {
      throw new Error(`Non-finite embedding value at index ${i}`);
    }
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (!(norm > 0) || !Number.isFinite(norm)) {
    throw new Error("Zero-norm embedding vector");
  }
  const inv = 1 / norm;
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] * inv;
  }
  return out;
}

/**
 * Compact Int8 + float32-LE scale quantization for unit vectors.
 * Layout: 4-byte float32 scale (little-endian) + dim signed int8 values.
 * For 1024-dim bge-m3 unit vectors: 1028 bytes (4x smaller than float32),
 * measured accuracy ~0.0005 mean error and ~0.0021 max error.
 */
export function quantizeInt8(
  vec: ArrayLike<number>,
  normalize = true,
): QuantizedVector {
  const src = normalize ? l2Normalize(vec) : vec;
  const dim = src.length;
  const buf = new ArrayBuffer(4 + dim);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  let maxAbs = 0;
  for (let i = 0; i < dim; i++) {
    const a = Math.abs(src[i]);
    if (a > maxAbs) maxAbs = a;
  }
  const scale = maxAbs > 0 ? maxAbs / 127 : 0;
  view.setFloat32(0, scale, true);

  if (scale > 0) {
    const invScale = 1 / scale;
    for (let i = 0; i < dim; i++) {
      let q = Math.round(src[i] * invScale);
      if (q > 127) q = 127;
      else if (q < -127) q = -127;
      out[4 + i] = q & 0xff;
    }
  }
  return out;
}

/**
 * Dequantize a packed Int8+float32-scale vector back into a Float32Array.
 */
export function dequantizeInt8(packed: QuantizedVector): Float32Array {
  const dim = packed.byteLength - 4;
  const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
  const scale = view.getFloat32(0, true);
  const out = new Float32Array(dim);
  const signed = new Int8Array(packed.buffer, packed.byteOffset + 4, dim);
  for (let i = 0; i < dim; i++) {
    out[i] = signed[i] * scale;
  }
  return out;
}

/**
 * Compute dot product (= cosine similarity for unit vectors) directly on quantized Int8 vectors
 * without allocating Float32Arrays.
 */
export function dotQuantized(a: QuantizedVector, b: QuantizedVector): number {
  if (a.byteLength !== b.byteLength || a.byteLength <= 4) {
    throw new Error(
      `Quantized vector length mismatch: ${a.byteLength} vs ${b.byteLength}`,
    );
  }
  const dim = a.byteLength - 4;
  const va = new DataView(a.buffer, a.byteOffset, 4);
  const vb = new DataView(b.buffer, b.byteOffset, 4);
  const scaleA = va.getFloat32(0, true);
  const scaleB = vb.getFloat32(0, true);
  if (scaleA === 0 || scaleB === 0) return 0;

  const sa = new Int8Array(a.buffer, a.byteOffset + 4, dim);
  const sb = new Int8Array(b.buffer, b.byteOffset + 4, dim);
  let acc = 0;
  for (let i = 0; i < dim; i++) {
    acc += sa[i] * sb[i];
  }
  return acc * scaleA * scaleB;
}

/**
 * Pack multiple quantized fact vectors into a single contiguous Uint8Array blob.
 */
export function packFactVectors(
  vectors: QuantizedVector[],
  dim = EMBEDDING_DIM,
): Uint8Array {
  if (vectors.length === 0) return new Uint8Array(0);
  const stride = 4 + dim;
  const out = new Uint8Array(vectors.length * stride);
  for (let i = 0; i < vectors.length; i++) {
    const v = vectors[i];
    if (v.byteLength !== stride) {
      throw new Error(
        `Fact vector ${i} has byteLength ${v.byteLength}, expected ${stride}`,
      );
    }
    out.set(v, i * stride);
  }
  return out;
}

/**
 * Unpack a contiguous fact_vectors blob into zero-copy QuantizedVector views.
 */
export function unpackFactVectors(
  blob: Uint8Array,
  count: number,
  stride = QUANTIZED_VEC_BYTES,
): QuantizedVector[] {
  if (count === 0 || blob.byteLength === 0) return [];
  const expected = count * stride;
  if (blob.byteLength < expected) {
    throw new Error(
      `Fact vector blob truncated: ${blob.byteLength} < ${expected}`,
    );
  }
  const out: QuantizedVector[] = [];
  for (let i = 0; i < count; i++) {
    out.push(blob.subarray(i * stride, (i + 1) * stride));
  }
  return out;
}

/**
 * Normalize D1 BLOB return values (ArrayBuffer | Uint8Array | number[]) to Uint8Array.
 */
export function toUint8Array(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value)) return Uint8Array.from(value);
  throw new Error(`Unexpected BLOB value type: ${typeof value}`);
}
