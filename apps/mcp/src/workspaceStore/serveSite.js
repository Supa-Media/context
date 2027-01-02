/**
 * A workspace's website over its object's one table of calls (`serve.js`): what is at an address, and the two things
 * that change it, Publish and the switch. Each says who asks, and is judged by this workspace's own members.
 *
 * `{served: false}`: this object cannot judge, because its notes are not here or no rules are held.
 */

import { HOMES } from "./api.js";
import { WorkspaceRowRefused } from "./rows.js";
import { teamEye } from "./shareEye.js";
import { pageAnswer, revisionOf } from "./sitePage.js";
import { heldSite, scanSite } from "./siteScan.js";

export const SITE_OPS = Object.freeze({
  /** `{}` → `{served, on, revision}`. */
  REVISION: "ws.site.revision",
  /** `{path, userId, handle, hosts, designs}` → `{served, on, revision, page}` (`sitePage.js`). */
  PAGE: "ws.site.page",
  /** `{by}` → `{served, ok, published, problems}`: an owner's or an editor's. */
  PUBLISH: "ws.site.publish",
  /** `{by, on}` → `{served, ok, on}`: an owner's. */
  SWITCH: "ws.site.switch",
});
const OPS = new Set(Object.values(SITE_OPS));

const text = (value, max) => typeof value === "string" && value !== "" && value.length <= max && !value.includes("\0");
const need = (ok, message) => {
  if (!ok) throw new WorkspaceRowRefused(message);
};
const mayAsk = (store, by, roles) => {
  need(text(by, 64), "a website's change names who asks");
  return roles.includes(store.members.member(by)?.role);
};

function asked({ path, userId = null, handle, hosts = [], designs = false }) {
  need(text(path, 1024) && path.startsWith("/"), "a page is asked for by its address");
  need(userId === null || text(userId, 64), "a visitor names who they are");
  need(text(handle, 64), "a website has a handle");
  need(Array.isArray(hosts) && hosts.length <= 50 && hosts.every((host) => text(host, 253)), "a website's own domains are a few");
  return { path, userId, handle, hosts, designs: designs === true };
}

/** One of the ops above, or null for any other. */
export async function serveSite(store, op, fields, now = Date.now()) {
  if (!OPS.has(op)) return null;
  if (!store.site || store.rows.home() !== HOMES.OBJECT || store.hosting?.get()?.place === "mac") return { served: false };
  if (op === SITE_OPS.PAGE) return await pageAnswer(store, asked(fields), now);
  if (op === SITE_OPS.REVISION) {
    if (!store.site.state().on) return { served: true, on: false };
    const held = await heldSite(store, now);
    return held === null ? { served: false } : { served: true, on: true, revision: revisionOf(held.state) };
  }
  // While its notes are moving, what a visitor sees stands and nothing about it changes.
  if (store.hosting?.closed()) return { served: false };
  if (op === SITE_OPS.PUBLISH) {
    if (!mayAsk(store, fields.by, ["owner", "editor"])) return { served: true, ok: false, reason: "role" };
    return await publish(store, now, () => store.site.state().on);
  }
  need(typeof fields.on === "boolean", "a website is on or off");
  if (!mayAsk(store, fields.by, ["owner"])) return { served: true, ok: false, reason: "role" };
  if (fields.on === store.site.state().on) return { served: true, ok: true, on: fields.on };
  // Turning it on is a Publish, and where that can't be judged it stays off. Turned off, every page, version and name
  // is kept for when it is turned on again.
  const answer = fields.on ? await publish(store, now) : { served: true, ok: true };
  if (answer.ok === true) store.site.setState({ on: fields.on, onAt: fields.on ? now : null, onBy: fields.on ? fields.by : null });
  return { ...answer, on: answer.ok === true && fields.on };
}

/**
 * Put the site's pages as they are now in front of its visitors. One broken page holds the whole release, so a line half
 * typed never takes a site down; a site that has published nothing yet starts with its sound pages.
 */
async function publish(store, now, still = () => true) {
  const { site } = store;
  const sees = teamEye(store.rows);
  if (sees === null) return { served: false };
  const off = { served: true, ok: false, reason: "off" };
  if (!still()) return off;
  const pages = await scanSite(store, sees);
  // Switched off while its notes were read.
  if (!still()) return off;
  const problems = pages.flatMap(({ status }) => (status.status === "problem" ? [{ objectKey: status.objectKey, routePath: status.routePath, problems: status.problems }] : []));
  if (problems.length > 0 && site.state().release !== null) return { served: true, ok: true, published: false, problems };
  const release = crypto.randomUUID();
  store.transact(() => {
    const revision = site.state().revision + 1;
    const routes = pages
      .filter(({ status }) => status.status === "live")
      .map(({ status: { problems: _none, status, ...route }, bytes }) => ({ ...route, status, copy: site.keepCopy(bytes) }));
    site.setRoutes(routes);
    site.setVersions([{ release, revision, publishedAt: now, pages: routes.map(({ objectKey, copy }) => ({ path: objectKey, copy })) }, ...site.versions()]);
    site.dropUnused();
    site.setState({ revision, release, publishedAt: now, mark: null });
  });
  return { served: true, ok: true, published: true, problems };
}
