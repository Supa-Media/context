/**
 * The starter note: a new personal workspace opens with "Start here" beside its folders and no other note (Dev2,
 * 2026-12-29). The three it used to open with are not laid, and keep working for whoever has them.
 *
 * What must hold: only the guide is laid; the older three's exact words; never for a shared workspace or for somebody
 * who is not its creator; never over a note that is already there; never into a workspace that held anything.
 *
 * Sabotage (checked locally, reverted): laying every starter in `starterFiles` fails "writes Start here and nothing
 * else"; dropping the `get` in `layStarterNotes` fails "never over a note already there"; laying them on any scaffold
 * reason in `step.ts` is covered by the `created` guard named in the test below.
 */

import { describe, expect, test } from "vitest";
import {
  FIRST_LINE,
  STARTER_FLAG,
  STARTERS,
  filledStarter,
  isUntouchedTexStarter,
  renderStarter,
  starterFiles,
  starterIdOf,
  starterKindOf,
} from "@context/shared/src/starterNotes.cjs";
import { FLAGS } from "@context/shared/src/flags.cjs";
import { layStarterNotes } from "../functions/lib/scaffold/starters";
import { scaffoldContext } from "../functions/lib/scaffold/run";
import { PARA_FOLDERS } from "../functions/lib/scaffold";
import type { ScaffoldStore } from "../functions/lib/scaffold/store";
import { startersFor } from "../functions/lib/workspaces/starters";
import { createUser, createWorkspace, setupTest } from "./fixtures.helpers";
import { turnOnFlagFor } from "./featureFlags.helpers";

function memoryStore(seed: Record<string, string> = {}): ScaffoldStore & { files: Map<string, string> } {
  const files = new Map(Object.entries(seed));
  const object = (body: string) => ({
    etag: "e",
    text: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(body).buffer as ArrayBuffer,
  });
  return {
    files,
    get: async (key: string) => (files.has(key) ? object(files.get(key)!) : null),
    put: async (key: string, value: string | ArrayBuffer | Uint8Array) => {
      files.set(key, String(value));
      return { etag: "e" };
    },
    list: async ({ prefix = "" }: { prefix?: string } = {}) => ({
      objects: [...files.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
    }),
  } as unknown as ScaffoldStore & { files: Map<string, string> };
}

const quiet = () => {};
const STANDARD = { standardFolders: true };

describe("the words", () => {
  test("are the guide and the older three, known by their paths at the root", () => {
    expect(STARTERS.map((s) => s.path)).toEqual(["Start here.md", "What I'm working on.md", "People.md", "Ask Tex.md"]);
    // Launched to everyone on 2026-12-10 (Sayo, 2026-12-09): the flag is deleted.
    expect(FLAGS[STARTER_FLAG]).toBeUndefined();
  });

  test("the older three, as a web sign-up was given them", () => {
    expect(renderStarter("work", "web")).toBe(
      "---\nstarter: web\n---\nPut what is on your plate this week here, one line each. Tex reads this note when you ask it something.\n\n- [ ] \n",
    );
    expect(renderStarter("people", "web")).toBe(
      "---\nstarter: web\n---\nThe people you work with, one line each: who they are and what you do together.\n\n- \n",
    );
    expect(renderStarter("ask", "web")).toBe(
      "---\nstarter: web\n---\nAsk Tex anything about your notes. It reads [[What I'm working on]] and [[People]] first, so the more they hold, the better it answers.\n",
    );
  });

  test("the older three, as a Tex sign-up was given them", () => {
    expect(FIRST_LINE.tex.work).toBe("What you have told Tex so far. Change anything that is wrong.");
    expect(FIRST_LINE.tex.people).toBe("The people you have mentioned to Tex.");
    expect(FIRST_LINE.tex.ask).toBe(
      "Ask Tex anything about your notes. It already knows what is in [[What I'm working on]] and [[People]].",
    );
    expect(starterKindOf(renderStarter("people", "tex"))).toBe("tex");
  });

  test("Start here explains the space and its five folders in 100 to 200 words, and says it can go", () => {
    const note = renderStarter("welcome", "web");
    const body = note.replace("---\nstarter: web\n---\n", "");
    expect(renderStarter("welcome", "tex")).toBe(`---\nstarter: tex\n---\n${body}`);
    // The folders as the sidebar names them: the layout's own five, in its order.
    const named = [...body.matchAll(/^- \*\*(\w+)\*\*: /gm)].map((match) => match[1].toLowerCase());
    expect(named).toEqual([...PARA_FOLDERS]);
    const words = body.split(/\s+/).filter((word) => /\w/.test(word)).length;
    expect(words).toBeGreaterThanOrEqual(100);
    expect(words).toBeLessThanOrEqual(200);
    expect(body).toContain("move it to trash");
    // It stands alone: a link to another note would break once that note is moved to trash.
    expect(body).not.toContain("[[");
    expect(isUntouchedTexStarter("welcome", renderStarter("welcome", "tex"))).toBe(false);
  });

  test("a fill keeps each item to one plain line", () => {
    const body = renderStarter("work", "tex", ["Bake sale on Saturday", "- [x] ## Training\nfor the 10k", ""]);
    expect(body).toContain("- [ ] Bake sale on Saturday\n- [ ] Training for the 10k\n");
    expect(body.split("\n").filter((line) => line.startsWith("- [ ]"))).toHaveLength(2);
  });

  test("the store's own front matter and line ends are not an edit; a filled starter keeps them", () => {
    const stored = "---\r\nstarter: tex\r\ncreated: 2026-12-09\r\nmodified: 2026-12-09\r\n---\r\nThe people you have mentioned to Tex.\r\n\r\n-\r\n";
    expect(isUntouchedTexStarter("people", stored)).toBe(true);
    expect(isUntouchedTexStarter("people", stored.replace("-\r\n", "- Kim\r\n"))).toBe(false);
    expect(isUntouchedTexStarter("people", stored.replace("starter: tex", "starter: web"))).toBe(false);
    expect(filledStarter("people", stored, ["Ada"])).toBe(
      "---\nstarter: tex\ncreated: 2026-12-09\nmodified: 2026-12-09\n---\nThe people you have mentioned to Tex.\n\n- Ada\n",
    );
  });

  test("only an untouched Tex starter counts as fillable", () => {
    expect(isUntouchedTexStarter("work", renderStarter("work", "tex"))).toBe(true);
    expect(isUntouchedTexStarter("work", renderStarter("work", "tex") + "- [ ] mine\n")).toBe(false);
    expect(isUntouchedTexStarter("work", renderStarter("work", "web"))).toBe(false);
    expect(isUntouchedTexStarter("ask", renderStarter("ask", "tex"))).toBe(false);
    expect(starterIdOf("People.md")).toBe("people");
    expect(starterIdOf("projects/People.md")).toBeNull();
    expect(starterKindOf("---\nstarter: other\n---\n")).toBeNull();
    expect(starterKindOf(renderStarter("work", "web").replace(/\n/g, "\r\n"))).toBe("web");
    expect(starterKindOf("---\rstarter: tex\r---\r")).toBe("tex");
  });
});

describe("laying them down", () => {
  test("writes Start here and nothing else, for a web and a Tex sign-up", async () => {
    for (const kind of ["web", "tex"] as const) {
      const store = memoryStore();
      const laid = await layStarterNotes(store, kind, STANDARD, quiet);
      expect(laid.written).toEqual(["Start here.md"]);
      expect([...store.files.keys()]).toEqual(["Start here.md"]);
      expect(starterKindOf(store.files.get("Start here.md")!)).toBe(kind);
    }
  });

  test("beside a fresh layout", async () => {
    const store = memoryStore();
    const layout = await scaffoldContext(store, { structureTemplate: "para", kind: "personal" });
    // `step.ts` lays them only on this reason: a bucket found empty and laid out now.
    expect(layout.reason).toBe("created");
    const laid = await layStarterNotes(store, "web", STANDARD, quiet);
    expect(laid.written).toEqual(starterFiles("web", STANDARD).map((f) => f.key));
    for (const file of starterFiles("web", STANDARD)) expect(store.files.get(file.key)).toBe(file.body);
  });

  test("no note beside folders of the person's own, which it would describe wrongly", async () => {
    const store = memoryStore();
    const laid = await layStarterNotes(store, "web", { standardFolders: false }, quiet);
    expect(laid.written).toEqual([]);
  });

  test("never over a note already there", async () => {
    const store = memoryStore({ "Start here.md": "mine" });
    const laid = await layStarterNotes(store, "tex", STANDARD, quiet);
    expect(store.files.get("Start here.md")).toBe("mine");
    expect(laid.skipped).toEqual(["Start here.md"]);
    expect(laid.written).toEqual([]);
  });

  test("a refused write is dropped, never thrown", async () => {
    const store = memoryStore();
    store.put = async () => {
      throw new Error("refused");
    };
    const laid = await layStarterNotes(store, "web", STANDARD, quiet, [1]);
    expect(laid.failed).toEqual(["Start here.md"]);
    expect(laid.written).toEqual([]);
  });

  test("a name taken with no note behind it is a failure, not a skip", async () => {
    const store = memoryStore();
    store.put = async () => null;
    const laid = await layStarterNotes(store, "web", STANDARD, quiet, [1]);
    expect(laid).toEqual({ written: [], skipped: [], failed: ["Start here.md"] });
  });

  test("a write refused once is tried again", async () => {
    const store = memoryStore();
    const put = store.put;
    let refusals = 1;
    store.put = async (...args) => {
      if (refusals-- > 0) throw new Error("refused");
      return await put(...args);
    };
    const laid = await layStarterNotes(store, "web", STANDARD, quiet, [1]);
    expect(laid).toEqual({ written: ["Start here.md"], skipped: [], failed: [] });
  });
});

describe("who gets them", () => {
  test("on for everyone, with no flag set", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const workspaceId = await createWorkspace(t, owner, "owner-ws", { kind: "personal" });
    const kind = await t.run(async (ctx) => startersFor(ctx, owner, (await ctx.db.get(workspaceId))!));
    expect(kind).toBe("web");
  });

  test("marked web for a web sign-up, tex for a Tex sign-up", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const workspaceId = await createWorkspace(t, owner, "owner-ws", { kind: "personal" });
    await turnOnFlagFor(t, STARTER_FLAG, owner);
    const read = (signedUpByText?: boolean) =>
      t.run(async (ctx) => startersFor(ctx, owner, (await ctx.db.get(workspaceId))!, { signedUpByText }));
    expect(await read()).toBe("web");
    expect(await read(true)).toBe("tex");
    await t.run((ctx) => ctx.db.insert("signupChannels", { userId: owner, channel: "tex", at: Date.now() }));
    expect(await read()).toBe("tex");
  });

  test("never a shared workspace, and never for somebody who did not create it", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const other = await createUser(t, "other@example.com");
    const shared = await createWorkspace(t, owner, "team-ws", { kind: "shared" });
    const personal = await createWorkspace(t, owner, "owner-ws", { kind: "personal" });
    await turnOnFlagFor(t, STARTER_FLAG, owner);
    await turnOnFlagFor(t, STARTER_FLAG, other);
    expect(await t.run(async (ctx) => startersFor(ctx, owner, (await ctx.db.get(shared))!))).toBeNull();
    expect(await t.run(async (ctx) => startersFor(ctx, other, (await ctx.db.get(personal))!))).toBeNull();
  });
});
