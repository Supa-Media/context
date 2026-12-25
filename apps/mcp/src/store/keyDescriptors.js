/** How a session's store (`sessionStore.js`) reads the key descriptors the control plane sends with a binding. */

/**
 * Narrow the control plane's encryption-key descriptor, or answer `null`.
 *
 * `current` and `keys` or neither, matching how every other partial
 * descriptor in this gateway is treated: half a key is not a degraded key, it
 * is no key, because there is one cure and it is the same one. A `current`
 * that is not a string, an empty one, a `keys` that is not an object, or a
 * `keys` with nothing under `current` are each the whole descriptor being
 * absent — never a shape a later `?.` or bracket lookup would read as present
 * and then fail on.
 */
export function readEncryptionKey(descriptor) {
  if (!descriptor || typeof descriptor !== "object") return null;
  const { current, keys } = descriptor;
  if (typeof current !== "string" || current === "") return null;
  if (!keys || typeof keys !== "object" || Array.isArray(keys)) return null;
  if (typeof keys[current] !== "string" || keys[current] === "") return null;
  return { current, keys };
}

/**
 * Narrow the control plane's rotation descriptor, or answer `null`.
 *
 * Same discipline as `readEncryptionKey`: both fields or neither.
 */
export function readRotation(descriptor) {
  if (!descriptor || typeof descriptor !== "object") return null;
  const { fromGeneration, toGeneration } = descriptor;
  if (typeof fromGeneration !== "string" || fromGeneration === "") return null;
  if (typeof toGeneration !== "string" || toGeneration === "") return null;
  return { fromGeneration, toGeneration };
}
