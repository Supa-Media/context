/**
 * The numbers the meaning index keeps for a passage (`meaningIndex.js`): its fingerprint at unit length, one bit and one
 * byte a dimension.
 */

import { MEANING_DIMENSIONS } from "../search/meaning/embed.js";

/** 32-bit numbers a passage's bits take. */
export const WORDS = MEANING_DIMENSIONS / 32;

/** `values` at unit length, or `null` where it is not a whole fingerprint. */
export function unit(values) {
  if (!Array.isArray(values) && !(values instanceof Float32Array)) return null;
  if (values.length !== MEANING_DIMENSIONS) return null;
  let norm = 0;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    norm += value * value;
  }
  if (norm === 0) return null;
  const scale = 1 / Math.sqrt(norm);
  const out = new Float32Array(MEANING_DIMENSIONS);
  for (let i = 0; i < values.length; i += 1) out[i] = values[i] * scale;
  return out;
}

/** One bit a dimension: set where the number is above zero. */
export function signBits(vector) {
  const bits = new Uint32Array(WORDS);
  for (let i = 0; i < MEANING_DIMENSIONS; i += 1) if (vector[i] > 0) bits[i >>> 5] |= 1 << (i & 31);
  return bits;
}

/** One byte a dimension, and the scale that turns a byte back into the number. */
export function quantized(vector) {
  let max = 0;
  for (let i = 0; i < vector.length; i += 1) max = Math.max(max, Math.abs(vector[i]));
  const scale = max === 0 ? 0 : max / 127;
  const q = new Int8Array(vector.length);
  if (scale > 0) for (let i = 0; i < vector.length; i += 1) q[i] = Math.round(vector[i] / scale);
  return { q, scale };
}

export function popcount(x) {
  let v = x - ((x >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24);
}

/** A blob as SQLite gives it, as bytes. */
export const bytesOf = (blob) => (blob instanceof Uint8Array ? blob : blob instanceof ArrayBuffer ? new Uint8Array(blob) : new Uint8Array(blob ?? []));
