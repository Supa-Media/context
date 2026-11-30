/**
 * `ws.write.noteVisibility`: a note's own visibility decided and committed in the workspace object, as the control
 * plane's `setNoteVisibilityHandler` (`apps/convex/functions/lib/filesFns/visibility.ts`) decides it. The row's access
 * change is made by `writeAccess` (`accessWrite.js`), so the rule, the version and the rules rendered from it are the
 * same ones an access write makes; this op only chooses the change the visibility asks for.
 *
 * The object answers only what it can decide exactly as Convex would. Anything else is `DEFER` (the gateway answers
 * 409 `not_object`, and the app calls Convex's action as before): accounts grants, a pinned workspace beyond plain
 * private, the sealed chat homes, a path with no live note row, a folder, a change that is already so (Convex then
 * makes its own no-op change and its activity and audit lines), no access set held, and an owner without a user id
 * (the audit needs one). Only the owner may change a note's visibility here: an editor or member is `FORBIDDEN`.
 *
 * The mirror record carries `audit` (`{actorUserId, to, visibility, exception}`): Convex's `objectAccessMirror.access`
 * writes the same audit event, activity line and search retier that the Convex action wrote, after the row change.
 */

import { judgingSet, touchesChatHomes, writeAccess } from "./accessWrite.js";
import { WriteOpRefused } from "./writeRefusal.js";
import { visibilityOf } from "../privacy/engine.js";

const VISIBILITIES = new Set(["private", "team"]);
const ACTOR_ROLES = new Set(["owner", "editor", "member"]);
const MAX_TEXT = 1024;

const DEFER = Object.freeze({ answer: Object.freeze({ ok: false, code: "DEFER" }), change: null, narrows: false });
const refused = (code) => ({ answer: { ok: false, code }, change: null, narrows: false });

const text = (value) => typeof value === "string" && value !== "" && value.length <= MAX_TEXT && !value.includes("\0");

/** The body, checked. A body that is not a visibility change throws `WriteOpRefused` (answered 422). */
function parse(body) {
  if (!text(body.path)) throw new WriteOpRefused("a note's visibility names its path");
  if (!VISIBILITIES.has(body.visibility)) throw new WriteOpRefused("a note's visibility is private or team");
  if (body.members !== undefined && typeof body.members !== "boolean") throw new WriteOpRefused("members is a flag");
  if (body.accounts !== undefined && typeof body.accounts !== "boolean") throw new WriteOpRefused("accounts is a flag");
  const members = body.members === true;
  const accounts = body.accounts === true;
  if (members && accounts) throw new WriteOpRefused("members and accounts do not go together");
  if (members && body.visibility !== "private") throw new WriteOpRefused("members go with private");
  if (accounts && body.visibility !== "team") throw new WriteOpRefused("accounts go with team");
  const actor = body.actor ?? null;
  if (actor === null || typeof actor !== "object" || !ACTOR_ROLES.has(actor.role)) throw new WriteOpRefused("a visibility write names its actor's role");
  if (actor.userId !== undefined && typeof actor.userId !== "string") throw new WriteOpRefused("not an account id");
  return { path: body.path, visibility: body.visibility, members, accounts, actor };
}

const isBuiltIn = (grantee) => grantee.kind === "members" || grantee.kind === "accounts";

/**
 * The grantee list a tier leaves the note (Convex's `listForTier`, `membersPosition.ts`): `undefined` keeps the list as
 * it is (no built-in held, none wanted); otherwise the note's own grants minus the built-ins, plus `members` at the
 * role it held when `members` is the tier's built-in.
 */
function listForTier(own, builtIn) {
  const heldBuiltIn = own.some(isBuiltIn);
  if (!heldBuiltIn && builtIn === null) return undefined;
  const others = own.filter((grantee) => !isBuiltIn(grantee));
  if (builtIn === null) return others;
  const role = own.find((grantee) => grantee.kind === "members")?.role ?? "view";
  return [...others, { kind: "members", id: "members", role }];
}

/**
 * `ctx` is the op context `serveWrites.js` builds. `body`: `{path, visibility, members?, accounts?, actor: {role,
 * userId?, clientId?}}`.
 */
export function writeNoteVisibility(ctx, body) {
  const asked = parse(body);
  const set = judgingSet(ctx);
  if (set === null) return DEFER;
  if (asked.actor.role !== "owner") return refused("FORBIDDEN");
  if (asked.accounts) return DEFER;
  // A pinned workspace's `members` and `team` depend on Convex-only state (`positionOf`): only plain private is judged here.
  if (set.accounts === true && (asked.members || asked.visibility === "team")) return DEFER;
  if (touchesChatHomes(asked.path)) return DEFER;
  // The audit event names its actor, so an owner the object cannot name is Convex's to record.
  if (typeof asked.actor.userId !== "string") return DEFER;

  const row = ctx.rows.byPath(asked.path);
  if (row === null || row.kind !== "file") return DEFER;

  // The tier the note's folders give it, read as Convex reads them for a member (`visibilityOf`, folders only).
  const folders = ctx.access.render("member", undefined, ctx.now)?.folders ?? [];
  const inherited = visibilityOf(row.path, folders.map((folder) => ({ prefix: folder.prefix, vis: folder.visibility })));

  const token = row.noteId ?? row.id;
  const held = set.rows.find((record) => record.token === token && record.kind === row.kind) ?? null;
  const own = held?.grantees ?? [];
  const builtIn = asked.members ? "members" : null;
  const tier = asked.members ? "private" : asked.visibility;
  const grantees = listForTier(own, builtIn);
  const listed = (grantees ?? own).length > 0;
  const base = tier === inherited && !listed ? "inherit" : tier;

  const result = writeAccess(ctx, {
    path: row.path,
    base,
    kind: "file",
    actor: asked.actor,
    ...(grantees === undefined ? {} : { grantees, mode: "set" }),
  });
  if (result.answer.ok !== true) return result;
  // Already so: nothing changed here, and Convex makes the no-op change and its lines as before.
  if (result.change === null) return DEFER;

  const exception = tier !== inherited;
  result.change.record.audit = { actorUserId: asked.actor.userId, to: asked.visibility, visibility: tier, exception };
  return {
    ...result,
    answer: { ok: true, version: result.answer.version, path: row.path, visibility: tier, inherited, exception },
  };
}
