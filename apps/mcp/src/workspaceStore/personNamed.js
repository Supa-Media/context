/** The person a written name is: how a lifecycle step's owner (`lifecycleAsks.js`) and a project's `assignee:` (`assigneeRoutes.js`) read "Ada", "@ada" and "Ada (design)" alike. */

import { isNotePath, withoutTextExtension } from "../../../../packages/shared/src/fileKinds.cjs";
import { propsOf } from "./commentReach.js";

/** A name as written, without a trailing "(…)", a leading "@" or doubled spaces. */
export const plainName = (words) => String(words ?? "").trim().replace(/\s*\([^)]*\)\s*$/, "").replace(/^@+/, "").replace(/\s+/g, " ").trim();
export const sameName = (a, b) => plainName(a) !== "" && plainName(a).toLowerCase() === plainName(b).toLowerCase();

/** The person `name` is, as `@handle`: a person card by handle, or one whose `name:` or `aka:` says it. Null for anybody else. */
export function personNamed({ facts, rows, areasRoot }, name) {
  const root = areasRoot();
  if (typeof root !== "string" || root === "") return null;
  const handle = plainName(name).toLowerCase();
  if (/^[a-z0-9][a-z0-9._-]{0,63}$/.test(handle) && propsOf(facts, `${root}/people/${handle}.md`)?.kind === "person") return `@${handle}`;
  const cards = typeof rows?.filesUnder === "function" ? rows.filesUnder(`${root}/people/`).slice(0, 200) : [];
  for (const card of cards) {
    if (typeof card?.path !== "string" || !isNotePath(card.path)) continue;
    const props = propsOf(facts, card.path);
    if (props?.kind !== "person") continue;
    const said = [props.name, ...(Array.isArray(props.aka) ? props.aka : [props.aka])].filter((each) => typeof each === "string");
    if (said.some((each) => sameName(each, name))) return `@${withoutTextExtension(card.path.slice(root.length + "/people/".length)).toLowerCase()}`;
  }
  return null;
}
