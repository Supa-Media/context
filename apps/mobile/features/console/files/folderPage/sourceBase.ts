import type { FolderListSource } from "../listBlock/model";

/** A read-only view of a source (`readOnlySource`) shares what is kept for the source it was made from. */
const bases = new WeakMap<FolderListSource, FolderListSource>();

export function baseOf(source: FolderListSource): FolderListSource {
  return bases.get(source) ?? source;
}

const readOnly = new WeakMap<FolderListSource, FolderListSource>();

/** `source` with every write taken away, reading and drawing from the same cache. One per source, so it can be a key. */
export function readOnlySource(source: FolderListSource): FolderListSource {
  let made = readOnly.get(source);
  if (made === undefined) {
    const { setProperty: _one, setProperties: _many, setLede: _lede, storePicture: _picture, ...reads } = source;
    made = reads;
    readOnly.set(source, made);
    bases.set(made, baseOf(source));
  }
  return made;
}
