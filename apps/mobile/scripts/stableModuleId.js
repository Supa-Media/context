// @ts-check
"use strict";

/**
 * Module ids that stay the same from build to build (SUPA-272, Instant pages B; see metro.config.js).
 *
 * Metro's default numbers modules in the order it meets them, so adding one app file renumbers every module met
 * after it, libraries included, and their bytes change with no change of their own. Here a module's id is a hash
 * of its path relative to the app's folder, so the same file gets the same id in every build and on every machine.
 *
 * The ids stay numbers, as Metro's `require` expects, below `ID_SPACE` (at most 8 digits). Two paths that hash to
 * the same id are told apart by taking the next free one: with a few thousand modules in a space of 16.7 million
 * that is a handful of modules, and only their ids can depend on build order.
 */

const path = require("node:path");

/** A prime just under 2^24: ids are at most 8 digits. */
const ID_SPACE = 16_777_213;

/** FNV-1a, 32-bit, of a string's UTF-16 code units. */
function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** The id a path asks for before any collision: its relative POSIX path, hashed. */
function preferredId(root, modulePath) {
  const relative = path.isAbsolute(modulePath) ? path.relative(root, modulePath) : modulePath;
  return fnv1a(relative.split(path.sep).join("/")) % ID_SPACE;
}

/** Metro's `createModuleIdFactory`: one id per path, the same for the same path, never shared by two paths. */
function stableModuleIdFactory(root) {
  const byPath = new Map();
  const taken = new Set();
  return (modulePath) => {
    const key = modulePath == null ? "" : String(modulePath);
    const known = byPath.get(key);
    if (known !== undefined) return known;
    let id = preferredId(root, key);
    while (taken.has(id)) id = (id + 1) % ID_SPACE;
    taken.add(id);
    byPath.set(key, id);
    return id;
  };
}

module.exports = { stableModuleIdFactory, preferredId, ID_SPACE };
