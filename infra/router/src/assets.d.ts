/**
 * Binary imports.
 *
 * `wrangler.jsonc`'s `rules` entry bundles `**\/*.png` and `**\/*.mp4` as `Data` modules,
 * which esbuild hands back as an ArrayBuffer. TypeScript has no idea that rule
 * exists, so it needs telling.
 */
declare module "*.png" {
  const data: ArrayBuffer;
  export default data;
}

declare module "*.mp4" {
  const data: ArrayBuffer;
  export default data;
}

/** The shared file-kind rules (`packages/shared/src/fileKinds.cjs`): which paths are notes. */
declare module "@context/shared/src/fileKinds.cjs" {
  export function isNotePath(path: string): boolean;
  export function kindOf(path: string): "note" | "sheet" | "mock" | "file";
}
