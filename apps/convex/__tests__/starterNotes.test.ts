/**
 * Starter notes (SUPA-205): a new personal workspace opens with "Start here", "What I'm working on", "People" and "Ask Tex"
 * beside its folders, behind `notes.starter-notes`, in Tex's words for a Tex sign-up.
 *
 * What must hold: the exact approved words; off without the flag; never for a shared workspace or for somebody
 * who is not its creator; never over a note that is already there; never into a workspace that held anything.
 *
 * Sabotage (checked locally, reverted): dropping the flag check in `startersFor` fails "off without the flag";
 * dropping the `get` in `layStarterNotes` fails "never over a note already there"; laying them on any scaffold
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
  test("are the welcome note and the approved three, at the root, in order", () => {
    expect(STARTERS.map((s) => s.path)).toEqual(["Start here.md", "What I'm working on.md", "People.md", "Ask Tex.md"]);
    // Launched to everyone on 2026-12-10 (Sayo, 2026-12-09): the flag is deleted.
    expect(FLAGS[STARTER_FLAG]).toBeUndefined();
  });

  test("a web sign-up's notes", () => {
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

  test("a Tex sign-up's notes", () => {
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
  test("writes all of them beside a fresh layout", async () => {
    const store = memoryStore();
    const layout = await scaffoldContext(store, { structureTemplate: "para", kind: "personal" });
    // `step.ts` lays them only on this reason: a bucket found empty and laid out now.
    expect(layout.reason).toBe("created");
    const laid = await layStarterNotes(store, "web", STANDARD, quiet);
    expect(laid.written).toEqual(starterFiles("web", STANDARD).map((f) => f.key));
    for (const file of starterFiles("web", STANDARD)) expect(store.files.get(file.key)).toBe(file.body);
  });

  test("no Start here beside folders of the person's own, which it would describe wrongly", async () => {
    const store = memoryStore();
    const laid = await layStarterNotes(store, "web", { standardFolders: false }, quiet);
    expect(laid.written).toEqual(["What I'm working on.md", "People.md", "Ask Tex.md"]);
  });

  test("never over a note already there", async () => {
    const store = memoryStore({ "People.md": "mine" });
    const laid = await layStarterNotes(store, "tex", STANDARD, quiet);
    expect(store.files.get("People.md")).toBe("mine");
    expect(laid.skipped).toEqual(["People.md"]);
    expect(laid.written).toHaveLength(3);
  });

  test("a refused write drops that note and keeps the rest", async () => {
    const store = memoryStore();
    const put = store.put.bind(store);
    store.put = async (key, value, options) => {
      if (key === "Ask Tex.md") throw new Error("refused");
      return await put(key, value, options);
    };
    const laid = await layStarterNotes(store, "web", STANDARD, quiet);
    expect(laid.failed).toEqual(["Ask Tex.md"]);
    expect(laid.written).toHaveLength(3);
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

  test("web words for a web sign-up, Tex words for a Tex sign-up", async () => {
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
