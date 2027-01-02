/**
 * The org chart inside the workspace object, asked of the one app that keeps it (SUPA-541,
 * `docs/decisions/app-and-console/organization-apart.md`). Context decides who a position reaches
 * (`workspaceStore/orgChart.js`); the app says which positions there are and who holds them. With no such app there are no
 * positions, as in a workspace with no position notes. An app that can't read its notes throws, and never answers none.
 *
 * It registers `{prepareLinks, prepare, start, rowsReplaced}`:
 *  - `prepareLinks(sql, on)`, as the object wakes, before anything moves: note which bot's card leaves a path.
 *  - `prepare(sql)`: make its tables, if the notes' own are there.
 *  - `start(sql, {facts, numbered, actorLinks, areasRootNow})`, over the object's own readers: `seats()`, every position
 *    now, for the object alone (`seatsSeen` narrows them to a reader); `stale()`, whether a note of the chart changed since;
 *    `areas(sees)`, `{areas, unread}` as one reader may see them, or null; `check(now)`, its own check, which changes no answer.
 *  - `rowsReplaced(sql)`: every row was replaced at once.
 */
import { chartBindings } from "./bindings/chart.js";

/** `() => app | null`. Two apps are refused: a second could otherwise decide who approves. */
export const chartAppOf = (bindings) => () => {
  const found = Object.entries(bindings());
  if (found.length > 1) throw new TypeError(`Two apps keep an org chart: ${found.map(([id]) => id).join(", ")}`);
  if (found.length === 0) return null;
  const [id, app] = found[0];
  if (typeof app?.start !== "function") throw new TypeError(`Missing org chart provider: ${id}`);
  return app;
};

/** The id its switch goes by (`workspaceStore/appsOff.js`), or null with no such app. */
export const chartAppId = () => Object.keys(chartBindings)[0] ?? null;

// Read when asked, never as this file loads.
export const chartApp = chartAppOf(() => chartBindings);
