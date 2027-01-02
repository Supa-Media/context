/**
 * An agent's share links (`tools/links.js`), made, listed and taken back in the workspace object that holds them
 * (`workspaceStore/shareLinks.js`).
 *
 * The object checks that the person is an owner. What only the gateway knows is which sign-in is asking: one that may
 * not write, may not see what is private, or is a group chat's makes and lists nothing, though its person owns the place.
 * To all of those the answer is the one for somebody who owns nothing here.
 *
 * The whole address is built here, never by the agent: the one Copy link gives (`packages/shared/src/shareLink.cjs`).
 */

import { sandboxGateOf } from "../labSandbox/policy.js";
import { MACHINE_RUN_CLIENT_ID } from "../tools/machineRun.js";
import { ControlPlaneError } from "../controlPlane/client.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { appOriginOf } from "../notes/appLink.js";
import { SHARE_ROUTE, shareSegment } from "../../../../packages/shared/src/shareLink.cjs";
import { SHARE_LINK_REFUSALS as REFUSED } from "../../../../packages/shared/src/shareLinkRefusals.cjs";
import { shortLinkSlugRejection } from "../../../../packages/shared/src/shortLinkSlug.cjs";

/**
 * Whether this sign-in may make the owner's links here. One bounded to a piece of work (a bot's helper, a seat run, a
 * job on a computer) reads and writes as its person does, and never publishes.
 */
function ownersHere(session) {
  if (session.helper || session.seatRun || session.actorClientId === MACHINE_RUN_CLIENT_ID) return null;
  const here = (Array.isArray(session.workspaces) ? session.workspaces : []).find((row) => row?.workspaceId === session.workspaceId);
  if (here === undefined || here.role !== "owner" || here.homeOnly === true || here.setupOnly === true) return null;
  const scopes = session.scopes ?? [];
  return scopes.includes("context:write") && scopes.includes("context:private") && typeof session.actorUserId === "string" ? here : null;
}

export function linkCalls(session, env) {
  const mine = ownersHere(session);
  // A Lab test turn (`labSandbox/policy.js`) makes no real link, and a chat shared with the developers names none.
  const test = sandboxGateOf(env);
  const ask = async (kind, fields) => {
    if (test !== null && (kind !== "list" || test.noNotes === true)) return { carried: true, ok: false, code: "test_chat", links: [] };
    const links = workspaceClient(env, session.workspaceId)?.shareLinks;
    const by = session.actorUserId;
    const answer = links === undefined ? null : kind === "list" ? await links.list({ by }) : await links.change({ ...fields, by, kind });
    // The links are not in the object yet and could not be brought: nothing was decided about this one.
    if (answer?.carried !== true) throw new ControlPlaneError("share links cannot be reached");
    return answer;
  };
  const described = (link) => describe(link, appOriginOf(env), mine.slug);
  return {
    async create({ path, audience, kind, short, titleInPreview, mode, collectCap }) {
      if (mine === null) return null;
      const made = await ask("make", {
        link: {
          path,
          audience: audience === "members" ? "members" : "anyone",
          ...(kind === "note" || kind === "folder" ? { kind } : {}),
          ...(titleInPreview === undefined ? {} : { showTitle: titleInPreview }),
          // Only the one word: anything else an agent sent makes a link to read by.
          ...(mode === "collect" ? { collect: true } : {}),
          ...(collectCap === undefined ? {} : { cap: collectCap }),
        },
      });
      if (!made.ok) return Object.hasOwn(REFUSED, made.code) ? { refused: REFUSED[made.code] } : null;
      if (short === undefined) return { link: described(made.link), shortRefused: null };
      const slug = short.trim().toLowerCase();
      const rejected = shortLinkSlugRejection(slug);
      const named = rejected === null ? await ask("name", { shareId: made.link.shareId, slug }) : null;
      return named?.ok === true ? { link: described(named.link), shortRefused: null } : { link: described(made.link), shortRefused: rejected ?? REFUSED.taken };
    },
    /** Every live link here, or `null` for a caller who may not ask. */
    async list() {
      const answer = mine === null ? null : await ask("list");
      return answer?.ok === true ? answer.links.map(described) : null;
    },
    async revoke(shareId) {
      return mine !== null && (await ask("end", { shareId })).ok === true;
    },
  };
}

/** One link as an agent is told of it: its address, never the token alone. */
function describe(link, origin, handle) {
  // The address travels further than the card does: a title its owner hid is not in it either.
  const path = `${SHARE_ROUTE}/${shareSegment(link.token, link.showTitle ? link.title : null)}`;
  return {
    shareId: link.shareId,
    url: origin === null ? null : `${origin}${path}`,
    shortUrl: origin === null || link.slug === null ? null : `${origin}/@${handle}/${link.slug}`,
    path,
    audience: link.audience === "named" ? `${link.recipient ?? "one person"}, signed in` : link.audience,
    entryPath: link.entryPath,
    slug: link.slug,
    collecting: link.collecting,
    collected: link.collecting ? link.collected : null,
    collectCap: link.collecting ? link.cap : null,
    createdAt: link.createdAt,
  };
}
