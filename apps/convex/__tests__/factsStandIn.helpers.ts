/**
 * What a workspace object says of its notes (`apps/mcp/src/workspaceStore/facts.js`), for the many worlds here whose
 * rows are Convex's and that have no workspace object: `vitest.config.ts` (`object-stand-in`) points `objectFacts`,
 * `siteNotes` and `texFacts` at it. A workspace on its object is always asked for real. As the object does, it reads each
 * note's text the moment it is asked, so nothing is ever filled first.
 *
 * The text comes from the bucket the workspace is bound to, or from the store a test names with `factsFrom`.
 */

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { FactRows } from "../functions/lib/nodes/objectFacts";
import { bareNameOf, isFactNote } from "../functions/lib/nodes/facts";
import { indexableText } from "../../mcp/src/encryption/format.js";
import { chaosExtraOf } from "../../mcp/src/tree/chaosExtra.js";
import { linkRowsOf } from "../../mcp/src/tree/links.js";
import { propsOf } from "../../mcp/src/tree/props.js";
import { canSee } from "../functions/lib/privacy";
import { mirrorRules } from "../functions/lib/nodes/log";
import { realSitePath } from "../functions/lib/websites/siteRoot";
import type { PublishedRow } from "../functions/lib/websites/siteNotes";
import type { TestConvex } from "./fixtures.helpers";
import { latestS3Of } from "./storeStub.helpers";

export type NoteFacts = { version: string | null; noteId?: string; sealed: boolean; props: string | null; links: string[][] };
type Texts = { objects: Map<string, { etag?: string; bytes?: Uint8Array; body?: unknown }> };

/** One note's facts, read from its text by the parsers the object runs. */
export function factsOfText(path: string, text: string): Pick<NoteFacts, "sealed" | "props" | "links"> {
  const props = propsOf(text);
  return { sealed: props === null, props: props === null ? null : JSON.stringify(props), links: (linkRowsOf(path, indexableText(text)) as string[][]).map(([kind, target]) => [kind!, target!]) };
}

/** The object's unfiltered answers over these notes. Anything else asked is not served. */
export function factRowsOver(notesNow: () => Promise<Map<string, NoteFacts>>): FactRows {
  return async (request) => {
    const notes = await notesNow();
    const pointing = (kind: string, targets: readonly string[]) =>
      [...notes].filter(([, note]) => note.links.some((link) => link[0] === kind && targets.includes(link[1]!))).map(([path]) => path);
    switch (request.ask) {
      case "props":
        return {
          served: true,
          props: (request.paths ?? []).flatMap((path) => {
            const note = notes.get(path);
            return note === undefined ? [] : [{ path, ...(note.noteId && !note.sealed ? { noteId: note.noteId } : {}), version: note.version, sealed: note.sealed, props: note.props }];
          }),
        };
      case "links":
        return { served: true, unparsed: 0, links: [...notes].flatMap(([path, note]) => note.links.map((link) => [path, ...link])) };
      case "chaos":
        return { served: true, extras: [...notes].flatMap(([path, note]) => (((extra) => (extra === null ? [] : [{ path, ...extra }]))(chaosExtraOf(path, note.props)))) };
      case "candidates":
        return { served: true, candidates: { pointing: [...new Set([...pointing("path", request.sources ?? []), ...pointing("name", request.names ?? [])])], unparsed: [] } };
      case "linking":
        return { served: true, linking: (request.paths ?? []).filter((path) => (notes.get(path)?.links.length ?? 0) > 0) };
      case "neighborRows": {
        const path = request.path!;
        const own = notes.get(path);
        return {
          served: true,
          rows: { present: own !== undefined, current: own !== undefined, links: (own?.links ?? []).map(([kind, target]) => ({ kind, target })), byPath: pointing("path", [path]), byName: pointing("name", [bareNameOf(path)]) },
        };
      }
      default:
        return { served: false };
    }
  };
}

/** The stores tests named, by workspace. On `globalThis`: a swapped module outlives the helpers a test file loads. */
const named = (): Map<string, Texts | null> => ((globalThis as { __factStores?: Map<string, Texts | null> }).__factStores ??= new Map());

/** From here on, this workspace's notes say what `store` holds; with `null`, its object does not answer. */
export function factsFrom(workspaceId: Id<"workspaces">, store: object | null): void {
  named().set(workspaceId, store as Texts | null);
}
export const forgetFactStores = () => named().clear();

const decode = (held: { bytes?: Uint8Array; body?: unknown }) => (held.bytes !== undefined ? new TextDecoder().decode(held.bytes) : String(held.body ?? ""));

/** The facts of a workspace whose rows are Convex's, or `null` where no text is known for it. */
export async function standInRows(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<FactRows | null> {
  if (named().get(workspaceId) === null) return null;
  const binding = await ctx.runQuery(internal.functions.storage.getBindingRow, { workspaceId }).catch(() => null);
  // No storage: no object to ask, as in production.
  if (!binding && !named().has(workspaceId)) return null;
  const texts = named().get(workspaceId) ?? (binding?.bucket === undefined ? null : (latestS3Of(binding.bucket) as Texts | null));
  const jobs = async () => ({ served: true, ...(await ctx.runQuery(internal.functions.testRows.folderJobs, { workspaceId })) });
  // Which folder does each job is the rows' alone: no text is needed for it.
  if (texts === null) return async (request) => (request.ask === "jobs" ? await jobs() : { served: false });
  const facts = factRowsOver(async () => {
    const notes = new Map<string, NoteFacts>();
    for (const row of await liveRows(ctx, workspaceId)) {
      if (!isFactNote(row.path)) continue;
      const held = texts.objects.get(`notes/${row.noteId}.md`) ?? texts.objects.get(row.path);
      if (held === undefined) continue;
      notes.set(row.path, { version: held.etag ?? row.etag ?? null, ...(row.noteId === undefined ? {} : { noteId: row.noteId }), ...factsOfText(row.path, decode(held)) });
    }
    return notes;
  });
  return async (request) => (request.ask === "jobs" ? await jobs() : await facts(request));
}

type Row = { path: string; etag?: string; uploaded?: number; noteId?: string };

/** Every live file of the workspace. */
async function liveRows(ctx: ActionCtx, workspaceId: Id<"workspaces">, root?: string): Promise<Row[]> {
  const found: Row[] = [];
  for (let after: string | undefined; ; ) {
    const page: { rows: Row[]; cursor: string | null } = await ctx.runQuery(internal.functions.testRows.listLive, { workspaceId, limit: 1_000, ...(root === undefined ? {} : { root }), ...(after === undefined ? {} : { after }) });
    found.push(...page.rows);
    if (page.cursor === null) return found;
    after = page.cursor;
  }
}

/** The notes among `paths` the rows hold and this clearance may see, as `siteNotes.ts` `heldNotes` asks an object. */
async function heldRows(ctx: ActionCtx, workspaceId: Id<"workspaces">, paths: readonly string[], scope: "private" | "team", names: ReadonlySet<string>) {
  const served = await ctx.runQuery(internal.functions.testRows.served, { workspaceId });
  if (served === null) return null;
  if (served.mirror?.invalid === true) return [];
  const { rules, overrides } = await mirrorRules(served.mirror);
  const root = await ctx.runQuery(internal.functions.testRows.siteRoot, { workspaceId });
  const live = new Map((await liveRows(ctx, workspaceId)).map((row) => [row.path, row]));
  const found: { path: string; at: string; row: Row }[] = [];
  for (const path of new Set(paths)) {
    const at = realSitePath(root, path);
    if (!canSee(at, scope, rules, overrides, new Set(names))) continue;
    const row = live.get(at);
    if (row !== undefined) found.push({ path, at, row });
  }
  return found;
}

/** `publishedNotes` and `visibleSiteNotes` over Convex's rows and the notes' text. */
export async function standInPublished(ctx: ActionCtx, workspaceId: Id<"workspaces">, paths: readonly string[]): Promise<PublishedRow[] | null> {
  const held = await heldRows(ctx, workspaceId, paths, "team", new Set()).catch(() => null);
  const rows = await standInRows(ctx, workspaceId);
  if (held === null || rows === null) return null;
  const { props } = (await rows({ ask: "props", paths: held.map(({ at }) => at) })) as { props: { path: string; version: string | null; sealed: boolean; props: string | null }[] };
  const facts = new Map(props.map((fact) => [fact.path, fact]));
  return held.map(({ path, at, row }) => {
    const fact = facts.get(at);
    return { path, at, etag: row.etag ?? null, uploaded: row.uploaded ?? null, current: fact !== undefined, sealed: fact === undefined || fact.sealed, props: fact?.props ?? null, ...(fact === undefined ? { unread: true as const } : {}) };
  });
}
export async function standInVisible(ctx: ActionCtx, workspaceId: Id<"workspaces">, paths: readonly string[], clearance: { scope: "private" | "team"; names: ReadonlySet<string> }): Promise<string[] | null> {
  const held = await heldRows(ctx, workspaceId, paths, clearance.scope, clearance.names).catch(() => null);
  return held === null ? null : held.map(({ path }) => path);
}

/** What the website folder holds beside `form`, as `formSiteStartFor` asks an object. */
export async function standInFormStart(ctx: ActionCtx, workspaceId: Id<"workspaces">, form: string): Promise<{ formFound: boolean; others: number }> {
  const root = await ctx.runQuery(internal.functions.testRows.siteRoot, { workspaceId });
  const files = (await liveRows(ctx, workspaceId, root)).map(({ path }) => path);
  const others = files.filter((path) => path !== realSitePath(root, form)).length;
  return { formFound: others < files.length, others };
}

/** Every live file under these roots, with the key of its text, as `objectFileKeys` answers. */
export async function standInFileKeys(ctx: ActionCtx, workspaceId: Id<"workspaces">, roots: readonly string[]): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>();
  for (const root of new Set(roots)) {
    for (const row of await liveRows(ctx, workspaceId, root)) found.set(row.path, row.noteId === undefined ? null : `notes/${row.noteId}.md`);
  }
  return found;
}

/** Tex's own notes, read from the same text: nothing here has a Tex object either. */
export async function standInTexProps(ctx: ActionCtx, workspaceId: Id<"workspaces">, notes: ReadonlyArray<{ path: string }>): Promise<Map<string, { sealed: boolean; props: string | null }>> {
  const rows = notes.length === 0 ? null : await standInRows(ctx, workspaceId);
  if (rows === null) return new Map();
  const { props } = (await rows({ ask: "props", paths: notes.map(({ path }) => path) })) as { props: { path: string; sealed: boolean; props: string | null }[] };
  return new Map(props.map((fact) => [fact.path, { sealed: fact.sealed, props: fact.props }]));
}

/** Rows that still carry what Convex once read from their notes, as one the 2026 drop missed may (`lib/schema/nodes.ts`). */
export async function oldRowProps(t: TestConvex, workspaceId: Id<"workspaces">): Promise<void> {
  const rows = await standInRows({ runQuery: t.query } as never, workspaceId);
  await t.run(async (ctx) => {
    const nodes = (await ctx.db.query("nodes").collect()).filter((row) => row.workspaceId === workspaceId && row.kind === "file");
    const { props } = (await rows!({ ask: "props", paths: nodes.map((row) => row.path) })) as { props: { path: string; props: string | null }[] };
    for (const fact of props) if (fact.props !== null) await ctx.db.patch(nodes.find((row) => row.path === fact.path)!._id, { props: fact.props });
  });
}
