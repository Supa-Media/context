/**
 * How a front note's lines are read and written, and a folder's name as a title, for what draws areas and the people
 * and bots who hold them. Pure: no React, no storage.
 */

import type { PropertyValue } from "../listBlock/model";

/** One line a save writes; null removes it. */
export type Change = readonly [string, string | readonly string[] | null];

/** What a path in `folder` starts with. */
export const inside = (folder: string) => (folder === "" ? "" : `${folder}/`);

/** A line that says one thing. */
export function text(value: PropertyValue | undefined): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return (value[0] ?? "").trim();
  return "";
}

/** A list line. A plain string is one item: a metric or a rule is a sentence, and its commas are its own. */
export function list(value: PropertyValue | undefined, commas = false): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" && value.trim() !== "" ? (commas ? value.split(",") : [value]) : [];
  return raw.map((item) => item.trim()).filter((item) => item !== "");
}

/** An area's folder name as a title: `pipeline-watch` is drawn "Pipeline watch". */
export function areaTitle(name: string): string {
  const words = name.replace(/^\d+[-_ ]+/, "").replace(/[-_]+/g, " ").trim();
  return words === "" ? name : words.charAt(0).toUpperCase() + words.slice(1);
}
