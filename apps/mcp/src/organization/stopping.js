/** How many routines stop with Organization: those kept in a position's own folder (`object/positionRoutines.js`). */
import { stoppingSaid } from "../../../../packages/sdk/stopping.js";
import { stoppingOf } from "../apps/stopping.js";

export const organizationStopping = stoppingOf("organization");

/** Its part of orient's health answer (`apps/notes.js`). */
export const healthSections = [async (store) => stoppingSaid("Organization", "positions", await organizationStopping({ store }))];
