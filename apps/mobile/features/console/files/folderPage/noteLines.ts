/**
 * How a front note's lines are read and written, and a folder's name as a title, for what draws areas and the people
 * and bots who hold them. Pure: no React, no storage.
 */

/** One line a save writes; null removes it. */
export type Change = readonly [string, string | readonly string[] | null];

/** What a path in `folder` starts with. */
export const inside = (folder: string) => (folder === "" ? "" : `${folder}/`);

export { list, text } from "@context/shared/src/areaLines.cjs";

/** An area's folder name as a title: `pipeline-watch` is drawn "Pipeline watch". */
export function areaTitle(name: string): string {
  const words = name.replace(/^\d+[-_ ]+/, "").replace(/[-_]+/g, " ").trim();
  return words === "" ? name : words.charAt(0).toUpperCase() + words.slice(1);
}
