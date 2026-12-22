/**
 * The name a moved note or folder takes when its own is already used where it
 * is going: `plan.md`, `plan-2.md`, `plan-3.md` (Sayo, 2026-12-14: a clash
 * resolves on its own). The app plans with it, and the control plane uses it
 * for a move into another workspace, whose folder the app has not listed.
 */

/** `.md`, `.csv`, and the two-part `.excalidraw.md` and `.page.md`, which mean something only whole. */
const EXTENSION = /(?:\.(?:excalidraw|page))?\.[a-z][a-z0-9]{0,9}$/i;

/** `name`, or the first numbered form of it that `taken` does not hold. */
function freeName(name, taken) {
  if (!taken.has(name)) return name;
  const found = EXTENSION.exec(name)?.[0] ?? "";
  // A name that is all extension keeps it, and the number goes on the end.
  const extension = found === name ? "" : found;
  const stem = name.slice(0, name.length - extension.length);
  for (let count = 2; ; count += 1) {
    const candidate = `${stem}-${count}${extension}`;
    if (!taken.has(candidate)) return candidate;
  }
}

module.exports = { freeName };
