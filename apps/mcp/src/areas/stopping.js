/** How many routines stop with Areas (`packages/areas/stopping.js`), counted by the workspace's object for this reader. */
import { stopping, stoppingSaid } from "../../../../packages/areas/stopping.js";

export const areasStopping = ({ store }) =>
  stopping(async () => {
    const stops = (await store.objectBots?.state?.({ stops: true }))?.stops;
    return stops === undefined || stops === null ? null : (stops.areas ?? 0);
  });

/** Its part of orient's health answer (`apps/notes.js`). */
export const healthSections = [async (store) => stoppingSaid(await areasStopping({ store }))];
