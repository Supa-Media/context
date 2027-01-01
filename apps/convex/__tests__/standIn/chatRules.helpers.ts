import type { Rules } from "../../functions/lib/nodes/log";
import { PrivacyOverrides } from "../../functions/lib/privacy";
import type { RenderedAccess } from "../../functions/lib/nodes/rowAccess";

/**
 * The rules the chat's store holds: a row token it holds is `team`, anything else `private`, and the rows it holds only
 * to view are named in `readOnly`. `names` are the chat's, with or without `@`.
 */
export function chatRules(guest: Rules, names: Iterable<string>): RenderedAccess & { readOnly: { folders: string[]; notes: string[] } } {
  const held = new Set([...names].map((name) => (name.startsWith("@") ? name : `@${name}`)));
  const readOnly = { folders: [] as string[], notes: [] as string[] };
  const read = (vis: string, path: string, list: string[]): "team" | "private" => {
    if (!vis.startsWith("@#") || !held.has(vis)) return "private";
    // A token is `@#<id>` and its edit name `@#<id>!edit` (`editNameFor`).
    if (!held.has(`${vis}!edit`)) list.push(path);
    return "team";
  };
  const rules = guest.rules.map((rule) => ({ prefix: rule.prefix, vis: read(rule.vis, rule.prefix, readOnly.folders) }));
  const overrides = new PrivacyOverrides();
  for (const [path, vis] of guest.overrides) overrides.set(path, read(vis, path, readOnly.notes));
  return { rules, overrides, readOnly };
}
