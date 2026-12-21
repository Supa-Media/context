const path = require("node:path");
const { createHash } = require("node:crypto");

/*
  Module ids for the web export's library chunk (see metro.config.js).

  App modules: a counter from 0, as Metro does by default; they change every
  deploy anyway, and small numbers keep the entry small.

  Library modules (any path under node_modules): a hash of the path from the
  repository root, placed above every app id. pnpm's store path already names
  the package's version, so a library's id changes only when that library is
  upgraded. Two paths that hash alike take the next free number; that is rare
  (a few thousand libraries in a range of two billion) and only moves the
  colliding one.
*/
const LIBRARY_BASE = 1_000_000;
const LIBRARY_RANGE = 2 ** 31;

function isLibraryPath(modulePath) {
  return /(?:^|[/\\])node_modules[/\\]/.test(modulePath);
}

function libraryHash(relativePath) {
  const digest = createHash("sha1").update(relativePath).digest();
  return LIBRARY_BASE + (digest.readUInt32BE(0) % LIBRARY_RANGE);
}

function createLibraryStableModuleIdFactory(repoRoot) {
  const ids = new Map();
  const taken = new Set();
  let nextAppId = 0;
  return (modulePath) => {
    const known = ids.get(modulePath);
    if (known !== undefined) return known;
    let id;
    if (isLibraryPath(modulePath)) {
      const relative = path
        .relative(repoRoot, modulePath)
        .split(path.sep)
        .join("/");
      id = libraryHash(relative);
      while (taken.has(id)) id += 1;
    } else {
      id = nextAppId++;
      if (id >= LIBRARY_BASE) {
        throw new Error(
          `More than ${LIBRARY_BASE} app modules; raise LIBRARY_BASE in stableModuleIds.js`,
        );
      }
    }
    ids.set(modulePath, id);
    taken.add(id);
    return id;
  };
}

module.exports = {
  createLibraryStableModuleIdFactory,
  isLibraryPath,
  LIBRARY_BASE,
};
