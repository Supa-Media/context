/**
 * A link's new note saved through the control plane (SUPA-416), the route the app takes when the gateway hands a save
 * back. It reaches the same workspace-object op as the gateway's save, through the store it builds, and never becomes
 * an ordinary create. The op itself is proved in `apps/mcp/test/linkedCreate.test.mjs`.
 */
import { describe, expect, test } from "vitest";
import { writeFile } from "../functions/lib/fileOps/writing";
import { storeForBinding } from "../../mcp/src/store/factory.js";
import { withActorSaver } from "../functions/lib/filesFns/actorSaver";
import { PRIVACY_KEY, replacePrivacyRulesBlock, type Visibility } from "../functions/lib/privacy";
import { renderPrivacyManifest } from "./seededRules.helpers";

const PRESS = 1_790_000_000_000;

function built(answer: Record<string, unknown>, { home = "object", noteCap = null as number | null, count = 0, listed = [] as string[], allowPut = false, actorName = undefined as string | undefined } = {}) {
  const calls: Record<string, unknown>[] = [];
  const puts: string[] = [];
  const bodies = {
    get: async () => null,
    head: async () => null,
    put: async (key: string) => {
      puts.push(key);
      return { etag: "e" };
    },
    delete: async () => {},
    list: async () => ({ objects: [], truncated: false }),
  };
  const collab = {
    createLinked: async (fields: Record<string, unknown>) => {
      calls.push(fields);
      return answer;
    },
  };
  const store = withActorSaver(
    storeForBinding(
      { provider: "r2", endpoint: "https://s3.example.invalid", region: "auto", bucket: "b", accessKeyId: "k", secretAccessKey: "s", workspaceId: "w1", notesHome: home, notesBackfilledAt: 1, capabilities: { conditionalWrite: true } },
      undefined,
      {
        workspaceStore: () => ({ bodies, collab }),
        noteCap,
        noteCount: async () => count,
        fetchImpl: async (_url: unknown, init?: { method?: string }) =>
          allowPut && init?.method === "PUT"
            ? new Response(null, { status: 200, headers: { etag: '"e1"' } })
            : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 }),
      },
    ),
    "user-1",
    actorName,
  );
  // The names tree the credential barrier attaches, which the twin check lists (`fileOps/walk.ts` `namesListing`).
  Object.assign(store as object, { treeListing: { list: async () => ({ objects: listed.map((key) => ({ key, size: 1, etag: "e" })), delimitedPrefixes: [], truncated: false }) } });
  return { store: store as never, calls, puts };
}

const write = (store: never, extra: Record<string, unknown> = {}) =>
  writeFile(store, {
    path: "plan.md",
    text: "# plan\n\n",
    clearance: { scope: "private", names: new Set<string>() },
    now: 1,
    linked: { pressedAt: PRESS, sentPath: "inbox/plan.md" },
    ...extra,
  });

describe("a link's new note through the control plane", () => {
  test("asks the object's once-only create, as the signed-in person, with the path as sent", async () => {
    const { store, calls } = built({ outcome: "created", etag: "e1" });
    await expect(write(store)).resolves.toMatchObject({ path: "plan.md", etag: "e1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ path: "plan.md", identityPath: "inbox/plan.md", pressedAt: PRESS, actor: "user-1" });
  });

  test.each([
    [{ outcome: "repeat" }, "LINKED_REPEAT"],
    [{ outcome: "taken", etag: "e2" }, "CONFLICT"],
    [{ outcome: "retry", reason: "deferred" }, "LINKED_RETRY"],
  ])("answers %j as %s and writes nothing else", async (answer, code) => {
    const { store, puts } = built(answer);
    await expect(write(store)).rejects.toMatchObject({ code });
    expect(puts).toEqual([]);
  });

  test("a link pressed in a group folder with no listing on the client falls back to an ordinary create", async () => {
    const privacy = replacePrivacyRulesBlock(renderPrivacyManifest("para"), [{ prefix: "1-projects/group", vis: "@leaders" as Visibility }], new Map());
    const { store, calls, puts } = built({ outcome: "created", etag: "e1" }, { allowPut: true });
    const get = (store as { get: (key: string, ...rest: unknown[]) => Promise<unknown> }).get.bind(store);
    (store as { get: (key: string, ...rest: unknown[]) => Promise<unknown> }).get = async (key, ...rest) =>
      key === PRIVACY_KEY ? { etag: "privacy-1", text: async () => privacy } : await get(key, ...rest);
    await expect(write(store, { path: "1-projects/group/plan.md" })).resolves.toMatchObject({ path: "1-projects/group/plan.md", etag: "e1" });
    expect(calls).toEqual([]);
    expect(puts).toEqual([]);
  });

  test("a workspace not wholly on its object is told to retry: no object call, no ordinary create", async () => {
    const { store, calls, puts } = built({ outcome: "created", etag: "e1" }, { home: "dual" });
    await expect(write(store)).rejects.toMatchObject({ code: "LINKED_RETRY" });
    expect(calls).toEqual([]);
    expect(puts).toEqual([]);
  });

  test("a name differing only in case: a repeat still answers, and a new note is refused as before", async () => {
    const repeat = built({ outcome: "repeat" }, { listed: ["Plan.md"] });
    await expect(write(repeat.store)).rejects.toMatchObject({ code: "LINKED_REPEAT" });
    expect(repeat.calls[0]).toMatchObject({ twinned: true });
    const fresh = built({ outcome: "twin" }, { listed: ["Plan.md"] });
    await expect(write(fresh.store)).rejects.toMatchObject({ code: "DESTINATION_EXISTS" });
    expect(fresh.puts).toEqual([]);
  });

  test("the object's SEAT_READ_ONLY refusal is answered as that refusal with its sentence, never as a memo", async () => {
    const message = "refused: delegate on plan.md says who @ada's executive assistant and missed-asks bot are, and only @ada may change it. Leave that line as it is, then try again. Nothing was written.";
    const { store, puts } = built({ outcome: "refused", code: "SEAT_READ_ONLY", message });
    await expect(write(store)).rejects.toMatchObject({ code: "SEAT_READ_ONLY", message });
    expect(puts).toEqual([]);
  });

  test("the signed-in person's @handle reaches the object's linked create, so their own seat change is judged as theirs", async () => {
    const { store, calls } = built({ outcome: "created", etag: "e1" }, { actorName: "@ada" });
    await expect(write(store, {
      path: "2-areas/people/ada.md",
      text: '---\nkind: person\nholder: "@ada"\ndelegate: Rex\n---\n\n# Ada\n',
      actorName: "@ada",
    })).resolves.toMatchObject({ path: "2-areas/people/ada.md", etag: "e1" });
    expect(calls[0]).toMatchObject({ writer: { userId: "user-1", handle: "@ada" } });
  });

  test("at the free plan's cap the object is told, so a repeat still answers and a new note does not land", async () => {
    const full = built({ outcome: "cap" }, { noteCap: 3, count: 3 });
    await expect(write(full.store)).rejects.toMatchObject({ code: "NOTE_CAP_REACHED" });
    expect(full.calls[0]).toMatchObject({ atCap: true });
    const repeat = built({ outcome: "repeat" }, { noteCap: 3, count: 3 });
    await expect(write(repeat.store)).rejects.toMatchObject({ code: "LINKED_REPEAT" });
  });
});
