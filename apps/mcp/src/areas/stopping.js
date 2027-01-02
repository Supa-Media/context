/** How many routines stop with Areas. */
import { stoppingSaid } from "../../../../packages/sdk/stopping.js";
import { stoppingOf } from "../apps/stopping.js";

export const areasStopping = stoppingOf("areas");

/** Its part of orient's health answer (`apps/notes.js`). */
export const healthSections = [async (store) => stoppingSaid("Areas", "areas", await areasStopping({ store }))];
