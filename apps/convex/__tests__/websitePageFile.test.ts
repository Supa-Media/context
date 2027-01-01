/**
 * A PDF a page links (`docs/decisions/websites/page-files.md`): it opens for
 * anyone from a page anyone can see whose own published words link it, and
 * from nowhere else.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { analyzeSite } from "../functions/lib/websites/siteCheck";
import { fixture, publish, writeNote, type Fixture } from "./website.helpers";

vi.setConfig({ testTimeout: 30_000 });
afterEach(() => vi.unstubAllGlobals());

const STORE = ".context/assets/images/";
const leaf = (digit: string) => `file-${digit.repeat(32)}.pdf`;
const LINKED = leaf("a");
const EMBEDDED = leaf("b");
const PRIVATE = leaf("c");
const MEMBERS = leaf("d");
const IN_CODE = leaf("e");
const NOT_PDF = leaf("f");
const LATER = leaf("1");
const PDF = new TextEncoder().encode("%PDF-1.7 the whole list");

async function site(): Promise<Fixture> {
  const f = await fixture();
  for (const name of [LINKED, EMBEDDED, PRIVATE, MEMBERS, IN_CODE, LATER]) f.backend.seed(STORE + name, PDF);
  f.backend.seed(STORE + NOT_PDF, new TextEncoder().encode("<html>not one</html>"));
  f.backend.seed("website/index.md", "---\ntitle: Home\n---\n\nHi\n");
  f.backend.seed(
    "website/brief.md",
    `---\ntitle: Brief\n---\n\n## Shots\n\n- [more detailed list](${LINKED})\n- ![[${EMBEDDED}|Full list.pdf]]\n- ![[${EMBEDDED}]]\n- ![](${EMBEDDED}) [p2](${LINKED}#page=2)\n- [fake](${NOT_PDF})\n\n\`[x](${IN_CODE})\`\n`,
  );
  f.backend.seed("website/team.md", `---\ntitle: Team\naudience: members\n---\n\n[ours](${MEMBERS})\n`);
  f.backend.seed("website/hidden.md", `---\ntitle: Hidden\ndraft: true\n---\n\n[mine](${PRIVATE})\n`);
  await publish(f);
  return f;
}

const post = (f: Fixture, body: unknown) =>
  f.t.fetch("/site/page", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const file = (f: Fixture, routePath: string, name: string, handle = "atlas") => post(f, { handle, routePath, file: name });

describe("a PDF a page links", () => {
  test("is a link to where it opens, whether the note links or embeds it", async () => {
    const f = await site();
    const { address } = (await (await post(f, { handle: "atlas", routePath: "/brief" })).json()) as { address: { markdown: string } };
    const at = (name: string) => `https://context.lc/_site/file/atlas/${name}?path=%2Fbrief`;
    expect(address.markdown).toContain(`- [more detailed list](${at(LINKED)})`);
    expect(address.markdown).toContain(`- [Full list.pdf](${at(EMBEDDED)})`);
    expect(address.markdown).toContain(`- [PDF](${at(EMBEDDED)})\n- [PDF](${at(EMBEDDED)}) [p2](${at(LINKED)}#page=2)`);
    expect(address.markdown).toContain(`\`[x](${IN_CODE})\``);
  });

  test("opens for anyone, byte for byte, from the page that links it", async () => {
    const f = await site();
    for (const name of [LINKED, EMBEDDED]) {
      const answer = await file(f, "/brief", name);
      expect(answer.status).toBe(200);
      expect(new Uint8Array(await answer.arrayBuffer())).toEqual(PDF);
    }
  });

  test("opens from nowhere else", async () => {
    const f = await site();
    const refused: [string, string, string?][] = [
      ["/", LINKED], // a page that doesn't link it
      ["/brief", PRIVATE],
      ["/brief", IN_CODE],
      ["/brief", NOT_PDF], // what is stored there is not a PDF
      ["/team", MEMBERS], // members only
      ["/hidden", PRIVATE], // a draft
      ["/brief", "../../../privacy.md"],
      ["/brief", "paste-be3b688afc175efb.png"],
      ["/brief", LINKED, "nobody"],
    ];
    for (const [routePath, name, handle] of refused) {
      const answer = await file(f, routePath, name, handle);
      expect([routePath, name, answer.status, await answer.text()]).toEqual([routePath, name, 404, ""]);
    }
  });

  test("a link saved and not published yet opens nothing", async () => {
    const f = await site();
    await writeNote(f, "website/brief.md", `---\ntitle: Brief\n---\n\n[new](${LATER}) [more](${LINKED})\n`);
    expect((await file(f, "/brief", LATER)).status).toBe(404);
    expect((await file(f, "/brief", LINKED)).status).toBe(200);
  });
});

test("the site check passes a PDF on a page anyone can see, and names one only members' page links", () => {
  const status = (objectKey: string, routePath: string, audience: "public" | "members") =>
    ({ status: "live", objectKey, routePath, audience, title: "T", description: null, navigationOrder: null, problems: [] }) as never;
  const found = analyzeSite({
    handle: "atlas",
    ownedHosts: [],
    shares: [],
    statuses: [status("website/index.md", "/", "public"), status("website/team.md", "/team", "members")],
    pages: [
      { objectKey: "website/index.md", markdown: `[list](${LINKED})` },
      { objectKey: "website/team.md", markdown: `[list](${LINKED})` },
    ],
  });
  expect(found.links).toMatchObject([{ path: "website/team.md", target: LINKED, problem: expect.stringContaining("anyone can see") }]);
});
