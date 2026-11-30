/**
 * The gateway connects the parts Tex takes from it, instead of Tex importing them (`texContract/contextGateway.cjs`;
 * docs/decisions/texting-assistant/tex-service.md). Imported by the MCP dispatcher (`session.js`), so wherever the
 * dispatcher loads, Tex is connected to it. Every part is the gateway's own function, unchanged.
 */

import { callTexAction, callToolForSession } from "./session.js";
import { recordRead } from "../privacy/egress.js";
import { canSee, isPlumbing, PRE_PARSED_RULES, PRIVACY_KEY, readsAsChat } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { judgeWords } from "../privacy/judge.js";
import { createControlPlane } from "../controlPlane.js";
import { toolsForSession } from "./advertised.js";
import { disabledToolNames } from "../plugins/enablement.js";
import { connectContextGateway } from "../../../../packages/shared/src/texContract/contextGateway.cjs";

/**
 * Whether the store's members read `path`, by its own rules: a group chat's home reads as its chat (`groupGuests.js`).
 * Also the check Tex's door makes for such a chat's moves (`http/texMcpHomeOnly.js`).
 */
export async function teamCanSee(store, path) {
  try {
    const { rules, overrides, error } = await loadPrivacyState(store);
    return !error && canSee(path, "team", rules, overrides, null);
  } catch {
    return false;
  }
}

/**
 * The rules the store judges by, as it carries them rendered from the workspace's rows, or `{ error }` when it carries
 * none: then nothing is readable (fail closed), as `loadPrivacyState` answers. Tex reads its pinned setups by these.
 */
async function storeRules(store) {
  const object = await store.get(PRIVACY_KEY);
  const preParsed = object?.[PRE_PARSED_RULES];
  if (preParsed === undefined) return { error: "no_rules" };
  return { rules: preParsed.rules, overrides: preParsed.overrides };
}

connectContextGateway({ callTool: callToolForSession, callTexAction, recordRead, controlPlane: createControlPlane, isPlumbing, readsAsChat, canSee, storeRules, teamCanSee, judgeWords, listTools: toolsForSession, disabledTools: disabledToolNames });
