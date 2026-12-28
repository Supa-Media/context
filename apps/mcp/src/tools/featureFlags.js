/**
 * `feature_flags` (`manage` action `flags`): Context's own feature flags, read or set by a staff member's connected AI
 * (Dev2, 2026-12-25; `docs/decisions/app-and-console/feature-flags.md`). A change reaches people in seconds, no deploy.
 *
 * Staff only (`STAFF_ONLY_TOOLS`), and the control plane decides everything again on this connection's own token
 * (`apps/convex/functions/lib/flagConnections.ts`): who is staff, whether they allowed this very connection in the
 * staff console, and the same flag path Tex's flags keep. Nothing here can allow a connection: that is the one step
 * only the person takes, so words an AI reads in a mail or a page never can.
 */

import { toolError, toolText } from "./results.js";

export const FEATURE_FLAGS_TOOL = "feature_flags";
export const FLAGS_ALLOW_AT = "https://context.lc/admin/features";
/** The words a call uses, and the control plane's. */
const TO = Object.freeze({ off: "off", testers: "people", everyone: "everyone", default: "default" });
const WORDS = Object.freeze({ off: "off", people: "testers", everyone: "everyone", default: "default" });

const NOT_ALLOWED =
  "Not set: this connection may not change flags yet. Only the person can allow it, once: " +
  `they open ${FLAGS_ALLOW_AT} and press Allow beside this connection, under "AI connections". Then call again.`;

const line = (flag) => {
  const set = flag.set === "default" ? `by default (${WORDS[flag.default] ?? flag.default})` : (WORDS[flag.set] ?? flag.set);
  const held = flag.set !== "off" && flag.onFor === "off" && flag.default !== "off" ? "; the off switch holds it off" : "";
  return `- ${flag.id} (${flag.label}): ${set}${held}; expires ${flag.expires}${flag.guarded ? "; sensitive" : ""}`;
};

/** `{ flag, to, why, read, override }` as the control plane takes it, null for a plain read, or `{ error }`. */
export function flagAskOf(args) {
  const a = args ?? {};
  if (a.to === undefined) return null;
  if (typeof a.flag !== "string" || a.flag.trim() === "") return { error: "Pass flag: the flag's id." };
  if (typeof a.to !== "string" || !Object.hasOwn(TO, a.to)) return { error: "to is off, testers, everyone or default." };
  if (typeof a.why !== "string" || a.why.trim() === "") return { error: "why is needed: one line on why the flag changes." };
  return { flag: a.flag.trim(), to: TO[a.to], why: a.why, read: a.read ?? "", override: a.override ?? "" };
}

export async function toolFeatureFlags(store, args) {
  const ask = flagAskOf(args);
  if (ask?.error) return toolError(ask.error);
  if (typeof store?.featureFlags !== "function") return toolError("This deployment cannot set flags from here.");
  let answer;
  try {
    answer = await store.featureFlags(ask);
  } catch {
    return toolError(
      ask === null
        ? "The flags could not be read just now. Try again in a minute."
        : "The control plane did not answer, so the change may or may not have been made. List the flag before trying again.",
    );
  }
  if (answer === null) return toolError("Feature flags are for Context's staff, on their own AI connection. A bot's run, a helper and Tex can't read or set them.");
  if (answer.status === "not_allowed") return toolError(NOT_ALLOWED);
  // Older control planes can still refuse sensitive flags during a rolling deploy.
  if (answer.status === "guarded") return toolError(`Not set: this server requires the staff console for this flag. Open ${FLAGS_ALLOW_AT}.`);
  if (answer.status === "refused") return toolError(`Not set: ${answer.message}`);
  if (answer.status === "unchanged") return toolText(`Already so:\n${line(answer.flag)}`);
  if (answer.status === "set") {
    return toolText(`Set, from ${WORDS[answer.was] ?? answer.was}. It reaches people in seconds and is in the staff console's record, where a person can undo it.\n${line(answer.flag)}`);
  }
  const named = typeof args?.flag === "string" ? args.flag.trim() : "";
  const flags = named === "" ? answer.flags : answer.flags.filter((flag) => flag.id === named);
  if (flags.length === 0) return toolError(named === "" ? "There are no flags." : "There is no such flag.");
  const may = answer.allowed ? "This connection may set flags." : `This connection may only read them. The person can allow it at ${FLAGS_ALLOW_AT}.`;
  return toolText(`${may}\n${flags.map(line).join("\n")}`);
}
