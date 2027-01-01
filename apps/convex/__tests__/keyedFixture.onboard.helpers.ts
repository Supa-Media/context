/**
 * A workspace about to be set up, and reading what its first layout left. Its notes' names and who may
 * see them are in its object from the start; a layout's text is put in the bucket, at the key the object's row names.
 *
 * Every value here is obviously fake. This repository is public.
 */

import { vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import { PARA_FOLDERS, renderFolderReadme } from "../functions/lib/scaffold";
import { SCAFFOLD_RETRY_MS } from "../functions/lib/scaffold/run";
import { SEALED } from "../functions/lib/privacy";
import { parsedRules } from "../../mcp/src/workspaceStore/parsedRules.js";
import { createUser, createWorkspace } from "./fixtures.helpers";
import { gatewayInternals, type PrivacyRule } from "./gatewayFormat.helpers";
import type { MemoryS3 } from "./storeStub.helpers";
import { wholeObject, world } from "./workspaceObjectWorld.helpers";

// A store that refuses for good is refused at once in tests, not after the seconds a real one is given.
(SCAFFOLD_RETRY_MS as number[]).splice(0, SCAFFOLD_RETRY_MS.length, 1);

const GATEWAY = "https://gateway.example.invalid";

export type SetupWorld = Awaited<ReturnType<typeof setupWorld>>;

/** One workspace with no storage yet, its object behind the gateway's real door, and `backend` as every bucket there is. */
export async function setupWorld(bucket: MemoryS3 | ((workspaceId: Id<"workspaces">) => MemoryS3), options: Parameters<typeof createWorkspace>[3] & { email?: string } = {}) {
  const w = await world();
  const door = globalThis.fetch;
  const owner = await createUser(w.t, options.email ?? "owner@example.invalid");
  const workspaceId = await createWorkspace(w.t, owner, "atlas", options);
  const backend = typeof bucket === "function" ? bucket(workspaceId) : bucket;
  // A shared workspace's owner has one of their own too, whose object answers for them.
  if (options.kind === "shared") await createWorkspace(w.t, owner, "atlas-home");
  wholeObject(w, workspaceId);
  const held = w.stores.get(`workspace:${workspaceId}`)!;
  let refused: readonly string[] | undefined = [];
  let refusing = () => false;
  const useBucket = (bucket: MemoryS3) =>
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (String(input instanceof Request ? input.url : input).startsWith(GATEWAY)) return await door(input, init);
      const text = init.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : init.body;
      if ((init.method ?? "GET").toUpperCase() === "PUT" && typeof text === "string" && refused?.includes(text) && refusing()) {
        return new Response('<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code></Error>', { status: 403 });
      }
      return await bucket.fetchImpl(input as never, init);
    });
  useBucket(backend);
  // A note's text is the object's first, and the bucket's only as its copy.
  const put = held.objects.put;
  held.objects.put = (async (key: string, value: unknown, more?: unknown) => {
    const text = value instanceof Uint8Array ? new TextDecoder().decode(value) : value;
    if (typeof text === "string" && (refused === undefined || refused.includes(text)) && refusing()) throw new Error("the object refused it");
    return await (put as (...args: unknown[]) => unknown)(key, value, more);
  }) as never;
  const files = () => held.rows.filesPage({ limit: 1000 }).rows as { path: string; storageKey?: string | null }[];
  const keyAt = (path: string): string | null => files().find((row) => row.path === path)?.storageKey ?? null;
  const rules = (): { rules: PrivacyRule[]; overrides: Map<string, PrivacyRule["vis"]> } => parsedRules(held.rows.rules("member")) as never;
  return {
    t: w.t,
    owner,
    workspaceId,
    backend,
    useBucket,
    /** The live note paths the object names, sorted. */
    notePaths: () => files().map((row) => row.path).sort(),
    /** The text at the key the object's row names for `path`; `undefined` when no such note is there. */
    bodyAt: (path: string): string | undefined => backend.objects.get(keyAt(path) ?? "")?.body,
    keyAt,
    /** The object and the bucket refuse a note with any of `bodies` (none named: the object refuses every note) while `when()` says so: a note's key is its id, so only its text says which it is. */
    refuseNotes: (when: () => boolean, bodies?: readonly string[]) => {
      refused = bodies;
      refusing = when;
    },
    /** The folders a layout opened or closed, sorted: without the chat homes folder's seal, which every workspace carries. */
    folderRules: () => rules().rules.filter((rule) => rule.vis !== SEALED).sort((a, b) => (a.prefix < b.prefix ? -1 : 1)),
    /** Whether a client at `scope` may read `key`, judged by the gateway over the object's rules. */
    sees: (key: string, scope: "private" | "team") => {
      const judged = rules();
      return gatewayInternals().canSee(key, scope, judged.rules, judged.overrides);
    },
  };
}

/** Bucket keys that are not note bodies, and nothing under `.context/`. */
export function objectsOutsideNotes(backend: MemoryS3): string[] {
  return [...backend.objects.keys()].filter((key) => !key.startsWith("notes/") && !key.startsWith(".")).sort();
}

/** The exact bodies the scaffold writes for each PARA folder's `about.md`. */
export function folderNoteBodies(): string[] {
  return PARA_FOLDERS.map((folder) => renderFolderReadme(folder));
}
