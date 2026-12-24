/**
 * `render_page`: a picture of one page of the Context app, as the person this connection belongs to sees it (Dev2,
 * 2026-11-29: "render page on the map page and show what that looks like ... so the person can see it without having
 * to open up context"). Reached as `fetch` with `args: { render: true }` (`v2/searchFetch.js`), never a tool of its own.
 *
 * The page is the real app, opened in the page-picture browser and signed in as the person with a one-time pass
 * (`../http/renderApp.js`), so it shows exactly what they would see, and only a connection that already sees all of
 * that may ask (`apps/convex/functions/renderPasses.ts`). Which page is named here, from the id:
 *
 *  - `map:` the live map, `mail:` Agent Mail, `home:` (or an empty id) the workspace's front page;
 *  - a note or a folder path: that note, or that folder (a project's board, an area's page with its chart).
 *
 * The app address is built here, from the workspace's name the control plane answers and a checked path, never
 * taken from the caller.
 */
import { normalizePath } from "../notes/paths.js";
import { toolError } from "./results.js";

export const RENDER_WIDTHS = Object.freeze({ min: 320, max: 2000, default: 1440 });
export const RENDER_HEIGHTS = Object.freeze({ min: 320, max: 2400 });

const APP_PAGES = Object.freeze({ "map:": "map=1", "home:": null, "": null });

/** The console address for `page` in the workspace called `slug`, or null when `page` names nothing. Pure. */
export function appPathFor(page, slug) {
  const base = `/console/@${encodeURIComponent(slug)}`;
  const id = typeof page === "string" ? page.trim() : "";
  if (id === "mail:") return `/mail/${encodeURIComponent(slug)}`;
  if (Object.hasOwn(APP_PAGES, id)) {
    const query = APP_PAGES[id];
    return query === null ? base : `${base}?${query}`;
  }
  if (id.includes(":")) return null;
  const path = normalizePath(id);
  if (path === null || path.split("/").some((segment) => segment === "." || segment === "..")) return null;
  return `${base}?note=${encodeURIComponent(path)}`;
}

function side(value, { min, max }) {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) return { ok: false };
  return { ok: true, value };
}


export async function toolRenderPage(store, args) {
  if (typeof store.renderApp !== "function") return toolError("Pictures of the app are not set up on this deployment. Use fetch without render to read the note instead.");
  const page = typeof args.page === "string" ? args.page : "";
  if (appPathFor(page, "x") === null) return toolError("render takes map:, mail:, home:, or a note or folder path. Use one of those as the id, then try again.");
  const width = side(args.width, RENDER_WIDTHS);
  const height = side(args.height, RENDER_HEIGHTS);
  if (!width.ok) return toolError(`width is ${RENDER_WIDTHS.min} to ${RENDER_WIDTHS.max} pixels. Use ${RENDER_WIDTHS.default} for a desktop or 390 for a phone, then try again.`);
  if (!height.ok) return toolError(`height is ${RENDER_HEIGHTS.min} to ${RENDER_HEIGHTS.max} pixels. Use a height in that range, or leave it out, then try again.`);
  const shot = await store.renderApp({ path: (slug) => appPathFor(page, slug), width: width.value, height: height.value });
  if (shot.error) return toolError(`No picture: ${shot.error}. Try again in a minute, or use fetch without render to read the page's notes.`);
  // Facts only: the tool description says what to do with the picture.
  const facts = { page: page.trim() === "" ? "home:" : page.trim(), workspace: `@${shot.slug}`, width: shot.width, height: shot.height, settled: shot.settled };
  return {
    content: [
      { type: "text", text: JSON.stringify(facts) },
      { type: "image", data: shot.png, mimeType: "image/png" },
    ],
  };
}
