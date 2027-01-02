/** How many routines stop with an app (`packages/sdk/stopping.js`), counted by the workspace's object for this reader. */
import { stopping } from "../../../../packages/sdk/stopping.js";

export const stoppingOf = (app) => ({ store }) =>
  stopping(async () => {
    const stops = (await store.objectBots?.state?.({ stops: true }))?.stops;
    return stops === undefined || stops === null ? null : (stops[app] ?? 0);
  });
