/**
 * `tex_line` (`manage` action `tex_line`, Dev, 2026-12-01): switch the person's own 1:1 with Tex between production
 * and staging Tex from any of their agents, or ask where it is answered now. Staff had only `tex_dev route`, which
 * only people who edit `@context-lc` are offered; a person on the staging roster could not move their own chat.
 *
 * Nothing is decided here. `store.texLine` (attached in `http/routing.js`) hands Tex's Worker this connection's own
 * grant token, and Tex's Worker asks the control plane whose number it is and moves that 1:1 and no other
 * (`@supa-media/tex-contract` `lineRoutes.cjs` `lineSelfRequest`). The bridge's roster (staff, or a tester's own yes),
 * its audit and the staging check decide, exactly as for `tex_dev route`. This turns the answer into a sentence.
 */

import { lineSelfRequest } from "../../../../packages/shared/src/texContract/lineRoutes.cjs";
import { toolError, toolText } from "./results.js";

export const TEX_LINE_UNAVAILABLE = "Tex's line can't be reached from here just now. Try again in a minute.";

const NAMES = { staging: "staging Tex", production: "production Tex" };

export async function toolTexLine(store, args) {
  const call = lineSelfRequest(args ?? {});
  if (call === null) return toolError('tex_line takes { to: "staging" } or { to: "production" }, or nothing to see where your chat is now.');
  if (typeof store?.texLine !== "function") return toolError(TEX_LINE_UNAVAILABLE);
  let answer;
  try {
    answer = await store.texLine(call);
  } catch {
    return toolError(TEX_LINE_UNAVAILABLE);
  }
  if (answer?.ok !== true) return toolError(typeof answer?.error === "string" && answer.error !== "" ? answer.error : TEX_LINE_UNAVAILABLE);
  const now = NAMES[answer.to] ?? "production Tex";
  if (call.op === "get") return toolText(`Your 1:1 with Tex is answered by ${now}.`);
  if (answer.was === answer.to) return toolText(`Your 1:1 with Tex was already on ${now}; nothing changed.`);
  const told = answer.told === false ? " The one-line notice to the chat did not go out." : " The chat was told in one line.";
  return toolText(`Switched: your 1:1 with Tex is now answered by ${now}.${told}`);
}
