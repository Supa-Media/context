/**
 * The area a project says it serves, one `area:` line in its front note, and the tag its row shows for it. Context's, not
 * the Areas app's: a project says so whether or not that app is here, and Projects reads it through `@context/sdk/folder`.
 */

import { AREA_KEY } from "./areaSeat";
import { areaTitle } from "./noteLines";

/** An area line as compared: no `@`, no slashes at either end, any case. */
export function areaKey(value: string): string {
  return value.trim().replace(/^@+/, "").replace(/^\/+|\/+$/g, "").toLowerCase();
}

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return String(value[0] ?? "").trim();
  return "";
}

/** The area a front note names, or null: `area: true` and `area: false` are an Areas folder's own words, never a project's. */
export function areaOf(value: unknown): string | null {
  const said = text(value).replace(/^\/+|\/+$/g, "");
  if (said === "" || /^(true|false)$/i.test(said)) return null;
  return said;
}

/**
 * The tag a project's row on the Projects List shows: the area it serves, by
 * its last folder's name, which opens it; "No area" for a project in progress
 * that serves none; nothing for any other (a list of old finished projects
 * does not fill with grey).
 */
export function projectAreaTag(properties: Readonly<Record<string, unknown>>, tone: string | null): { folder: string | null; label: string } | undefined {
  const area = areaOf(properties[AREA_KEY]);
  if (area !== null) return { folder: area, label: areaTitle(area.slice(area.lastIndexOf("/") + 1)) };
  return tone === "in-progress" ? { folder: null, label: "No area" } : undefined;
}
