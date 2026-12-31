/**
 * Which notes a website may publish, whose names it may show and where its folder is, for an action.
 *
 * Where a workspace's notes live in its object, the object answers: Convex's rows and rules of such a workspace
 * stopped on Dec 26 2026 (`copyStale`), so a page made since then had no row and was never published, and one made
 * private since then still read as published. Anywhere else Convex's queries answer, as before. An object that does
 * not answer is `null`, never the old rows; every caller already treats that as "can't tell".
 */

import { DEFAULT_WEBSITE_ROOT } from "@context/shared";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import type { Clearance } from "../clearance";
import { objectCarry } from "../filesFns/jobLens";
import { isEncryptedNote } from "../noteEncryption";
import { PROPS_AT_PATHS } from "../nodes/facts";
import { mirrorRules } from "../nodes/log";
import { mirrorOfHeld } from "../nodes/objectTreeStore";
import { storePrivacyAuthority } from "../nodes/storeAuthority";
import { canSee } from "../privacy";
import { objectDoor } from "../rowWatch/objectDoor";
import { consoleWorkspaceClient } from "../workspaceObjects/door";
import { namesWebsite, realSitePath } from "./siteRoot";

/** One note the publication clearance may see (`nodeFacts.publishedRows`). */
export type PublishedRow = {
  path: string;
  /** Where the note is now: `path` itself, or under the site's folder for a `website/` path. */
  at: string;
  etag: string | null;
  uploaded: number | null;
  current: boolean;
  sealed: boolean;
  props: string | null;
  /** The object holds the note and could not say what it is: `sealed` is then a caution, not a fact. */
  unread?: true;
};

type HeldNote = { path: string; at: string; etag: string | null; uploaded: number | null };
type IndexKeys = { served?: boolean; behind?: boolean; rows?: Array<{ path: string; found: boolean; kind?: string; etag?: string | null; uploaded?: number | null }> };
type PropsAnswer = { served?: boolean; props?: Array<{ path: string; version: string | null; sealed: boolean; props: string | null }> };

/** Whether the workspace's notes live in its object. A failed query throws: no reader may guess the old rows are current. */
export async function onObject(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  return (await ctx.runQuery(internal.functions.workspaceObjectsRows.homeOf, { workspaceId })) === "object";
}

/** The folder doing the website's job, by the object's word on which folder does each job. */
async function rootInObject(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<string> {
  const [root] = await objectCarry(ctx, workspaceId, [DEFAULT_WEBSITE_ROOT]);
  return root ?? DEFAULT_WEBSITE_ROOT;
}

/** Where the website's folder is now, wherever it is nested (`./siteRoot.ts`). Throws where nobody can say. */
export async function siteRootFor(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<string> {
  if (await onObject(ctx, workspaceId)) return await rootInObject(ctx, workspaceId);
  return await ctx.runQuery(internal.functions.websites.siteRootNow, { workspaceId });
}

/** The notes among `paths` the object holds and `clearance` may see, judged by the object's own rules. Throws where it does not answer. */
async function heldNotes(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  paths: readonly string[],
  clearance: Clearance,
): Promise<HeldNote[]> {
  const asked = [...new Set(paths)];
  if (asked.length === 0) return [];
  const [root, authority] = await Promise.all([
    asked.some(namesWebsite) ? rootInObject(ctx, workspaceId) : DEFAULT_WEBSITE_ROOT,
    storePrivacyAuthority(ctx, workspaceId),
  ]);
  const { rules, overrides } = await mirrorRules(mirrorOfHeld(authority.rules));
  const seen = asked
    .map((path) => ({ path, at: realSitePath(root, path) }))
    .filter(({ at }) => canSee(at, clearance.scope, rules, overrides, new Set(clearance.names)));
  if (seen.length === 0) return [];
  const real = [...new Set(seen.map(({ at }) => at))];
  const answer = await objectDoor(ctx, workspaceId, { caller: "website" })<IndexKeys>("ws.rows.indexKeys", { paths: real });
  if (answer.served !== true || answer.behind === true || !Array.isArray(answer.rows)) throw new Error("the workspace object did not answer its notes");
  const rows = new Map(answer.rows.map((row) => [row.path, row]));
  return seen.flatMap(({ path, at }) => {
    const row = rows.get(at);
    if (row?.found !== true || row.kind === "folder") return [];
    return [{ path, at, etag: row.etag ?? null, uploaded: row.uploaded ?? null }];
  });
}

/** `nodeFacts.publishedRows` for a workspace wherever its notes live; `null` where nobody can say. At most `PROPS_AT_PATHS` paths. */
export async function publishedNotes(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  paths: readonly string[],
): Promise<PublishedRow[] | null> {
  if (paths.length > PROPS_AT_PATHS) throw new Error("nodes.props_at_too_many");
  try {
    if (!(await onObject(ctx, workspaceId))) {
      return await ctx.runQuery(internal.functions.nodeFacts.publishedRows, { workspaceId, paths: [...paths] });
    }
    const held = await heldNotes(ctx, workspaceId, paths, { scope: "team", names: new Set() });
    if (held.length === 0) return [];
    const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "website" });
    const answer = (await client?.factRows({ ask: "props", paths: [...new Set(held.map(({ at }) => at))] })) as PropsAnswer | undefined;
    if (answer?.served !== true || !Array.isArray(answer.props)) return null;
    const facts = new Map(answer.props.map((row) => [row.path, row]));
    return held.map((note) => {
      const fact = facts.get(note.at);
      return {
        ...note,
        // The facts are read at the text the object holds, whose version a row can trail.
        etag: fact?.version ?? note.etag,
        current: fact !== undefined,
        // One whose facts did not come may be encrypted, so it is held back.
        sealed: fact === undefined || fact.sealed,
        props: fact?.props ?? null,
        ...(fact === undefined ? { unread: true as const } : {}),
      };
    });
  } catch {
    return null;
  }
}

type ObjectClient = NonNullable<ReturnType<typeof consoleWorkspaceClient>>;

/**
 * What the object says of one website note, with every question asked at once: a visitor waits on this. The note is
 * asked for under the site's usual folder before anybody has said where that folder is; its answer counts only once the
 * object said that is the folder and its rules let the publication clearance see the note. `null` for anything else,
 * which says nothing about the note, and for an answer later than `limitMs`: ask the long way. A workspace whose owner
 * disconnected its storage is no answer either, as the long way refuses it.
 */
async function noteAtOnce<Answer>(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  path: string,
  limitMs: number,
  ask: (client: ObjectClient) => Promise<Answer>,
): Promise<Answer | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), limitMs);
  });
  try {
    return await Promise.race([judgedNote(ctx, workspaceId, path, limitMs, ask), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function judgedNote<Answer>(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  path: string,
  timeoutMs: number,
  ask: (client: ObjectClient) => Promise<Answer>,
): Promise<Answer | null> {
  try {
    const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "website", timeoutMs });
    if (client === null || !namesWebsite(path)) return null;
    const [inObject, bound, root, authority, answer] = await Promise.all([
      onObject(ctx, workspaceId),
      ctx.runQuery(internal.functions.nodes.bound, { workspaceId }),
      objectCarry(ctx, workspaceId, [DEFAULT_WEBSITE_ROOT], client),
      storePrivacyAuthority(ctx, workspaceId),
      ask(client),
    ]);
    if (!inObject || !bound || root[0] !== DEFAULT_WEBSITE_ROOT) return null;
    const { rules, overrides } = await mirrorRules(mirrorOfHeld(authority.rules));
    return canSee(path, "team", rules, overrides, new Set()) ? answer : null;
  } catch {
    return null;
  }
}

/** One note as `publishedNotes` answers it: its facts, never its words. */
export async function publishedNoteNow(ctx: ActionCtx, workspaceId: Id<"workspaces">, path: string, timeoutMs: number): Promise<PublishedRow | null> {
  const answer = await noteAtOnce(ctx, workspaceId, path, timeoutMs, async (client) => (await client.factRows({ ask: "props", paths: [path] })) as PropsAnswer | undefined);
  const fact = answer?.served === true ? answer.props?.find((row) => row.path === path) : undefined;
  if (fact === undefined) return null;
  return { path, at: path, etag: fact.version, uploaded: null, current: true, sealed: fact.sealed, props: fact.props };
}

type HeldRead = {
  served?: boolean;
  error?: unknown;
  markdown?: { etag: string; text: string };
  collaboration?: { etag: string; text: string } | null;
};

/** How long a page waits for its note in one call before it is read the long way. */
const NOTE_LIMIT_MS = 1_500;

/**
 * The live note of a page, as `runFileOperation`'s `read` answers it at the publication clearance, in the time of one
 * call instead of eight in turn. `etag` is the version Publish recorded (`published`) when these are the bytes of it,
 * under either name a version goes by. A save cut off between its two writes is left for the long way to finish.
 */
export async function siteNoteNow(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  path: string,
  published: string,
): Promise<{ kind: "file"; text: string; etag: string; encrypted: boolean } | null> {
  const read = await noteAtOnce(ctx, workspaceId, path, NOTE_LIMIT_MS, async (client) => (await client.collab.read({ path, byPath: true, peek: true })) as HeldRead | undefined);
  if (read?.served !== true || read.error !== undefined || read.markdown === undefined) return null;
  const { markdown, collaboration } = read;
  const current = collaboration ?? markdown;
  const etag = markdown.etag === published && current.text === markdown.text ? published : current.etag;
  return { kind: "file", text: current.text, etag, encrypted: isEncryptedNote(markdown.text) };
}

/** `nodeFacts.visibleNotes` for a workspace wherever its notes live; `null` where nobody can say. */
export async function visibleSiteNotes(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  paths: readonly string[],
  clearance: Clearance,
): Promise<string[] | null> {
  if (paths.length > PROPS_AT_PATHS) throw new Error("nodes.props_at_too_many");
  try {
    if (!(await onObject(ctx, workspaceId))) {
      return await ctx.runQuery(internal.functions.nodeFacts.visibleNotes, {
        workspaceId,
        paths: [...paths],
        scope: clearance.scope,
        names: [...clearance.names],
      });
    }
    return (await heldNotes(ctx, workspaceId, paths, clearance)).map(({ path }) => path);
  } catch {
    return null;
  }
}

/** What the website folder holds beside `form` (`agentSiteOn.ts` `formSiteStartHandler`), wherever the notes live. */
export async function formSiteStartFor(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  form: string,
): Promise<{ formFound: boolean; others: number }> {
  if (!(await onObject(ctx, workspaceId))) return await ctx.runQuery(internal.functions.websites.formSiteStart, { workspaceId, form });
  const root = await rootInObject(ctx, workspaceId);
  const formAt = realSitePath(root, form);
  const call = objectDoor(ctx, workspaceId, { caller: "website" });
  const [own, page] = await Promise.all([
    call<IndexKeys>("ws.rows.indexKeys", { paths: [formAt] }),
    // Two rows say whether anything besides the form is there.
    call<{ served?: boolean; behind?: boolean; rows?: Array<{ path: string }> }>("ws.rows.files", { audience: "member", root, limit: 2 }),
  ]);
  if (own.served !== true || own.behind === true || !Array.isArray(own.rows) || page.served !== true || page.behind === true || !Array.isArray(page.rows)) {
    throw new Error("the workspace object did not answer the website's files");
  }
  return {
    formFound: own.rows[0]?.found === true && own.rows[0].kind !== "folder",
    others: page.rows.filter((row) => row.path !== formAt).length,
  };
}
