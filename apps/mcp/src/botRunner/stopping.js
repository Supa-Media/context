/** How many routines stop with Bots: every one sent to a bot, whichever app keeps it (`workspaceStore/routinesWatch.js`). */
import { stoppingSaid } from "../../../../packages/sdk/stopping.js";
import { stoppingOf } from "../apps/stopping.js";

export const botsStopping = stoppingOf("bots");

/** Its part of orient's health answer (`apps/notes.js`). */
export const healthSections = [async (store) => stoppingSaid("Bots", "bots", await botsStopping({ store }))];
