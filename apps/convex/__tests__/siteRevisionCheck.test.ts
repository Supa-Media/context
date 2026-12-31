/**
 * `/site/revision` with `check`: when the live note is asked beside the revision, and what a stranger can learn by it.
 * The note's own answer is `noteStillPublishes`, held in `websiteObjectPages.test.ts`; here it always says yes.
 */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { asUser } from "./fixtures.helpers";
import { fixture, pressPublish, publish, type Fixture, writeNote } from "./website.helpers";

const note = vi.hoisted(() => ({ asked: vi.fn(async (..._args: unknown[]) => true) }));
vi.mock("../functions/lib/websites/treeFacts", async (original) => ({
  ...(await original<typeof import("../functions/lib/websites/treeFacts")>()),
  noteStillPublishes: note.asked,
}));

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => void note.asked.mockClear());
afterEach(() => vi.unstubAllGlobals());

async function site(): Promise<Fixture> {
  const f = await fixture();
  f.backend.seed("website/index.md", "---\ntitle: Home\nnav: 1\n---\n\nPublished words\n");
  f.backend.seed("website/team.md", "---\ntitle: Team\naudience: members\n---\n\nOnly members read this.\n");
  await publish(f);
  return f;
}

const ask = async (f: Fixture, body: Record<string, unknown>) =>
  (await (
    await asUser(f.t, f.owner).fetch("/site/revision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle: "atlas", ...body }),
    })
  ).json()) as Record<string, unknown>;

test("the live note is asked only for a published page, and only when the router wants it", async () => {
  const f = await site();
  expect(await ask(f, { routePath: "/" })).not.toHaveProperty("stands");
  expect(await ask(f, { check: true })).not.toHaveProperty("stands");
  // A document the app draws anyway waits for nothing.
  expect(await ask(f, { routePath: "/", check: "finished" })).toMatchObject({ page: "published" });
  expect(note.asked).not.toHaveBeenCalled();

  expect(await ask(f, { routePath: "/", check: true })).toMatchObject({ page: "published", stands: true });
  expect(note.asked.mock.calls.map((call) => call[2])).toEqual(["website/index.md"]);

  await writeNote(f, "website/look.css.md", "---\ntitle: Look\n---\n\n```css\nh1 { color: red }\n```\n");
  await pressPublish(f);
  expect(await ask(f, { routePath: "/", check: "finished" })).toMatchObject({ designed: true, stands: true });
});

test("a members-only page and one that is not there are asked nothing, and answer the same", async () => {
  const f = await site();
  const team = await ask(f, { routePath: "/team", check: true });
  expect(team).toEqual(await ask(f, { routePath: "/nowhere", check: true }));
  expect(team).toMatchObject({ page: "missing" });
  expect(team).not.toHaveProperty("stands");
  expect(note.asked).not.toHaveBeenCalled();
});

test("a published page says what its visits are counted under, however its address was typed", async () => {
  const f = await site();
  const { visit } = await ask(f, { routePath: "/" });
  expect(visit).toEqual({ site: expect.stringMatching(/^[0-9a-f]{32}$/), page: "/" });
  expect((await ask(f, { routePath: "/INDEX" })).visit).toEqual(visit);
  expect(JSON.stringify(visit)).not.toContain(f.workspaceId);
  for (const routePath of ["/team", "/nowhere"]) expect(await ask(f, { routePath })).not.toHaveProperty("visit");
});

test("a no costs only the yes", async () => {
  const f = await site();
  note.asked.mockResolvedValueOnce(false);
  const answer = await ask(f, { routePath: "/", check: true });
  expect(answer).toMatchObject({ page: "published" });
  expect(answer).not.toHaveProperty("stands");
});
