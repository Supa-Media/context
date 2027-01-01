/**
 * A page drawn from its note read in one call (`siteNoteNow`): judged by the same rules as the ordinary read, which
 * still answers when the call does not. What the call itself says is held in `websiteObjectPages.test.ts`.
 */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { asUser } from "./fixtures.helpers";
import { fixture, publish, type Fixture } from "./website.helpers";

type Note = { kind: "file"; text: string; etag: string; encrypted: boolean } | null;
const note = vi.hoisted(() => ({ now: vi.fn(async (..._args: unknown[]): Promise<unknown> => null) }));
vi.mock("../functions/lib/websites/siteNotes", async (original) => ({
  ...(await original<typeof import("../functions/lib/websites/siteNotes")>()),
  siteNoteNow: note.now,
}));

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => void note.now.mockReset().mockResolvedValue(null));
afterEach(() => vi.unstubAllGlobals());

const HOME = "---\ntitle: Home\nnav: 1\n---\n\nPublished words\n";

async function site(): Promise<Fixture> {
  const f = await fixture();
  f.backend.seed("website/index.md", HOME);
  await publish(f);
  return f;
}

const page = async (f: Fixture, answer?: (published: string) => Note) => {
  if (answer) note.now.mockImplementation(async (_ctx, _workspaceId, _path, published) => answer(published as string));
  const response = await asUser(f.t, f.owner).fetch("/site/page", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ handle: "atlas", routePath: "/" }),
  });
  return (await response.json()) as { address: { kind: string; markdown?: string } };
};
const says = (text: string, encrypted = false) => (published: string): Note => ({ kind: "file", text, etag: published, encrypted });

test("the page is drawn from it, and read the ordinary way when it says nothing", async () => {
  const f = await site();
  expect((await page(f)).address).toMatchObject({ kind: "page", markdown: expect.stringContaining("Published words") });
  expect((await page(f, says(HOME.replace("Published", "Quick")))).address).toMatchObject({ kind: "page", markdown: expect.stringContaining("Quick words") });
});

test("a note edited since Publish still shows what was published", async () => {
  const f = await site();
  const edited = await page(f, () => ({ kind: "file", text: HOME.replace("Published", "Unpublished"), etag: "newer", encrypted: false }));
  expect(edited.address).toMatchObject({ kind: "page", markdown: expect.stringContaining("Published words") });
});

test.each([
  ["a draft", HOME.replace("nav: 1", "draft: true"), false],
  ["members only", HOME.replace("nav: 1", "audience: members"), false],
  ["encrypted", HOME, true],
])("a note that is now %s takes the page down", async (_name, text, encrypted) => {
  const f = await site();
  const answer = await page(f, says(text, encrypted));
  expect(answer.address.kind).toBe("unavailable");
  expect(JSON.stringify(answer)).not.toContain("Published words");
  // For everybody, not for this visit: the site's rows are pending a scan.
  expect((await page(f, says(text, encrypted))).address.kind).not.toBe("page");
});
