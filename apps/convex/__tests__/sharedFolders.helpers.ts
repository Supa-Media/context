/**
 * A shared workspace with folders open to the whole team, to named people and to owners alone, on the memory bucket
 * with a real workspace object beside it. Every value is fake.
 *
 * `openers` answers who can open a path, from the control plane's rows and from the workspace object, and fails where the
 * two disagree.
 */

import { vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { serveWorkspaceStore } from "../../mcp/src/workspaceStore/serve.js";
import { visibleGrantedPaths } from "../functions/lib/grants/outsider";
import { addMember, asUser, copyTree, createUser, drainScheduled, seedStorageBinding, TEST_GATEWAY_SECRET } from "./fixtures.helpers";
import { memoryS3 } from "./storeStub.helpers";
import { drain, noteIdAt, setHome, world } from "./workspaceObjectWorld.helpers";

const GATEWAY = "https://gateway.example.invalid";
const BUCKET = "shared-folders";

export type Person = "owner" | "ann" | "ben" | "cal" | "guest";

export async function sharedFolders(extra: Record<string, string> = {}) {
  const w = await world();
  const door = globalThis.fetch;
  const backend = memoryS3(BUCKET);
  const seeds: Record<string, string> = {
    "open/plain.md": "# Plain\n",
    "open/for-ann.md": "# For Ann, in the open folder\n",
    "pair/plain.md": "# Pair\n",
    "pair/for-ann.md": "# For Ann\n",
    "pair/owners.md": "# Owners\n",
    "pair/inner/deep.md": "# Deep\n",
    "pair/bundle/plain.md": "# Bundle\n",
    "pair/bundle/for-ann.md": "# Bundle, for Ann\n",
    "pair/box/item.md": "# In the pair's box\n",
    "solo/plain.md": "# Solo\n",
    "held/plain.md": "# Held\n",
    "held/box/item.md": "# Item\n",
    "held/box/sub/deep.md": "# Deeper\n",
    "held/box/for-ann.md": "# For Ann, in the box\n",
    "just/plain.md": "# Just Ann\n",
    "outside/plain.md": "# Outside\n",
    "client/plain.md": "# Client\n",
    ...extra,
  };
  for (const [path, text] of Object.entries(seeds)) backend.seed(path, text);
  await seedStorageBinding(w.t, { workspaceId: w.workspaceId, boundBy: w.owner, bucket: BUCKET });
  vi.unstubAllEnvs();
  vi.stubGlobal("fetch", backend.fetchImpl);
  await copyTree(w.t, w.workspaceId);
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? String(input) : input.url;
    return url.startsWith(GATEWAY) ? door(url, init as RequestInit) : backend.fetchImpl(input as never, init);
  });

  const people: Record<Person, Id<"users">> = {
    owner: w.owner,
    ann: await createUser(w.t, "ann@example.invalid"),
    ben: await createUser(w.t, "ben@example.invalid"),
    cal: await createUser(w.t, "cal@example.invalid"),
    guest: await createUser(w.t, "guest@example.invalid"),
  };
  for (const who of ["ann", "ben", "cal"] as const) await addMember(w.t, w.workspaceId, people[who], "editor", w.owner);

  /** `names` may edit there, and `viewers` only view. */
  const share = async (path: string, base: "private" | "team", names: Person[] = [], viewers: Person[] = []) => {
    const answer = await asUser(w.t, w.owner).mutation(api.functions.nodesAccess.setGrantees, {
      workspaceId: w.workspaceId,
      path,
      base,
      grantees: [...names, ...viewers].map((who) => (who === "guest" ? { email: "guest@example.invalid", role: "view" as const } : { userId: people[who], role: viewers.includes(who) ? ("view" as const) : ("edit" as const) })) as never,
    });
    if (!answer.ok) throw new Error(`sharing ${path} was refused: ${JSON.stringify(answer)}`);
  };
  await share("open", "team");
  await share("open/for-ann.md", "private", ["ann"]);
  await share("pair", "private", ["ann", "ben"]);
  await share("pair/for-ann.md", "private", ["ann"]);
  await share("pair/owners.md", "private");
  await share("pair/inner", "private", ["ann"]);
  await share("pair/bundle/for-ann.md", "private", ["ann"]);
  await share("solo", "private", ["ben"]);
  await share("held", "private");
  await share("held/box/for-ann.md", "private", ["ann"]);
  await share("just", "private", ["ann"]);
  await share("outside", "private", ["guest"]);
  await share("client", "private", ["ann", "guest"]);
  await setHome(w.t, w.workspaceId, "object");
  // The object takes the whole tree once, as it does when a workspace moves onto it.
  await w.t.run(async (ctx) => {
    await ctx.db.insert("workspaceObjectOutbox", { workspaceId: w.workspaceId, nodeIds: [], all: true, access: true, at: Date.now() });
  });

  /** Bring the object up to what the control plane holds. */
  const settle = async () => {
    await drainScheduled(w.t);
    await drain(w.t, w.workspaceId);
    await drainScheduled(w.t);
  };

  const clearance = async (who: Exclude<Person, "guest">) =>
    await w.t.query(internal.functions.files.authorizeFileAccess, { actorUserId: people[who], workspaceId: w.workspaceId, minimum: "member" });

  const askObject = async (op: string, body: Record<string, unknown>) => {
    const held = w.stores.get(`workspace:${w.workspaceId}`);
    if (held === undefined) throw new Error("the workspace has no object");
    const response = await serveWorkspaceStore(
      held,
      new Request("https://workspace-store.internal/ask", {
        method: "POST",
        headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
        body: JSON.stringify({ workspaceId: w.workspaceId, ...body }),
      }),
    );
    return (await response.json()) as Record<string, unknown>;
  };

  const readers = ["owner", "ann", "ben", "cal"] as const;
  const inConvex = async (path: string): Promise<Person[]> => {
    const out: Person[] = [];
    for (const who of readers) {
      const { scope, grantedNames } = await clearance(who);
      const seen = await w.t.action(internal.functions.files.runFileOperation, {
        workspaceId: w.workspaceId,
        scope,
        grantedNames,
        operation: { kind: "visiblePaths", paths: [path] },
      });
      if (seen.kind === "visiblePaths" && seen.paths.includes(path)) out.push(who);
    }
    const outside = await w.t.run(async (ctx) => await visibleGrantedPaths(ctx, { userId: people.guest, workspaceId: w.workspaceId, paths: [path] }));
    if (outside.includes(path)) out.push("guest");
    return out;
  };
  const inObject = async (path: string): Promise<Person[]> => {
    const out: Person[] = [];
    for (const who of readers) {
      const { scope, grantedNames } = await clearance(who);
      const groups = (grantedNames ?? []).map((name: string) => (name.startsWith("@") ? name : `@${name}`));
      const answer = await askObject("ws.rows.lookup", { paths: [path], scope, groups, audience: "member" });
      if ((answer.rows as { found: boolean }[] | undefined)?.[0]?.found === true) out.push(who);
    }
    // The guest holds the names of the folders that list them, and reads as a guest does.
    const groups = (await Promise.all(["client", "outside"].map((folder) => noteIdAt(w.t, w.workspaceId, folder)))).map((id) => `@#${id}`);
    const answer = await askObject("ws.rows.lookup", { paths: [path], scope: "team", groups, audience: "guest" });
    if ((answer.rows as { found: boolean }[] | undefined)?.[0]?.found === true) out.push("guest");
    return out;
  };

  /** Who can open `path`, as both answer it. */
  const openers = async (path: string): Promise<Person[]> => {
    const [rows, object] = [await inConvex(path), await inObject(path)];
    if (rows.join() !== object.join()) throw new Error(`${path}: the rows say ${rows.join()}, the object says ${object.join()}`);
    return rows;
  };
  const as = (who: Person) => asUser(w.t, people[who]);
  const copy = async (who: Person, from: string, to: string) => {
    const answer = await as(who).action(api.functions.files.copyEntry, { workspaceId: w.workspaceId, from, to });
    await settle();
    return answer;
  };
  const duplicate = async (who: Person, path: string) => {
    const answer = await as(who).action(api.functions.files.duplicateEntry, { workspaceId: w.workspaceId, path });
    await settle();
    return answer;
  };
  const move = async (who: Person, from: string, to: string) => {
    const answer = await as(who).action(api.functions.files.moveEntry, { workspaceId: w.workspaceId, from, to });
    await settle();
    return answer;
  };
  /** The live files under `folder`, sorted. */
  const filesUnder = async (folder: string): Promise<string[]> =>
    await w.t.run(async (ctx) => {
      const rows = await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", w.workspaceId).gte("path", `${folder}/`).lt("path", `${folder}0`)).collect();
      return rows.filter((row) => row.goneAt === undefined && row.kind === "file").map((row) => row.path).sort();
    });

  await settle();
  return { ...w, backend, people, share, settle, as, openers, copy, duplicate, move, filesUnder };
}
