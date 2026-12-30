/**
 * What a run in a note's comments may not do because it would outlast the run (`noteRunTurn.js`). Its calls are made as
 * Tex, on the person's own app connection: a bot bound there, a helper started from it or a note's mail joined with it
 * stays on that connection, so the app itself would act as that bot long after the run (found in review, 2026-12-30).
 * A paired computer stays too, and no Tex connection may pair one (`apps/convex/functions/texMachineDevices.ts`).
 * Tex in chat is on a grant of its own, where these change only Tex. Refused in words the model can pass on.
 */

import { NOTE_RUN_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";

const CONNECTION_FIELDS = Object.freeze(["bind_bot", "setup_bot", "unbind_bot", "start_helper", "end_helper"]);

const BOTS = "Not done: a run in a note's comments can't change which bots their Context app is. Nothing changed. The person can set a bot up on the Bots page in the app: tell them so, and go on with the rest.";
const PAIR = "Not done: a run in a note's comments can't pair a computer. Nothing changed. The person can pair it from the computer itself, or by asking an AI app they use on it: tell them so, and go on with the rest.";
const JOIN = "Not done: a run in a note's comments doesn't join a note's mail. Nothing changed. Send the message without joining: pass mail.text and mail.to.";

/** Why a note run's call may not run, or null. `session` is the connection's own, `name` the canonical tool name. */
export function noteRunHolds(session, name, args) {
  if (session?.actorClientId !== NOTE_RUN_CLIENT_ID) return null;
  if (name === "set_area" && CONNECTION_FIELDS.some((field) => args?.[field] !== undefined)) return BOTS;
  if (name === "pair_device") return PAIR;
  if (args?.mail !== null && typeof args?.mail === "object" && args.mail.join !== undefined) return JOIN;
  return null;
}
