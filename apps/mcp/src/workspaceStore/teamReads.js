/**
 * Whether a team reader with no names opens `path` under the member rules held now (read each time, never kept):
 * how bug routing tells a sheet the team's bots read from an owners-only one. No rules held means not open.
 */

import { parsedRules } from "./serve.js";
import { canSee } from "../privacy/engine.js";

export function teamReads(rows, path) {
  const held = rows.rules("member");
  if (held === null || typeof path !== "string" || path === "") return false;
  const parsed = parsedRules(held);
  return canSee(path, "team", parsed.rules, parsed.overrides, new Set());
}
