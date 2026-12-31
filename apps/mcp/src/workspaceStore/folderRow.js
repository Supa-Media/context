import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { isPlumbing } from "../privacy/engine.js";

/** A row of a folder's table is a note directly in it or the front of one child folder. The folder's own about.md belongs to its parent. */
export function isFolderRow(path, prefix) {
  if (!path.startsWith(prefix) || !isNotePath(path) || isPlumbing(path)) return false;
  const rest = path.slice(prefix.length);
  return rest !== "about.md" && (!rest.includes("/") || rest.slice(rest.indexOf("/")) === "/about.md");
}
