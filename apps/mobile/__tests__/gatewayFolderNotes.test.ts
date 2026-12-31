import { folderGateway } from "../features/offline/folderGateway";
import { describe, expect, test } from "@jest/globals";
import { queryNotesThroughGateway, aboutNotesThroughGateway, folderNotesAnswer, folderNotesThroughGateway, folderNotesUrl, folderPageThroughGateway, projectNotesThroughGateway, frontNotesThroughGateway, peekNoteThroughGateway } from "../features/offline/gatewayFolderNotes";
import { tableListNotes, withinDepth } from "../features/offline/serverLists";
import { PAGE_DEPTH, cachedBody, readFolder } from "../features/console/files/folderPage/pageCache";

/**
 * A folder page's notes through the gateway (`gatewayFolderNotes.ts`, owner 2026-11-24: "we should just be able to
 * talk directly to cloudflare"): the control plane is asked only for a workspace the gateway hands back (`409`), its
 * notes not in their object yet; a failing gateway is not asked again through it (Dev2, 2026-12-16).
 *
 * Sabotage, confirmed: answering a 409 body as a page fails "a workspace the gateway hands back…"; dropping the
 * re-mint fails "a refused grant is minted again once".
 */

const URL_ = "https://gateway.test/files/folder-notes";
const PAGE = {
  kind: "folderNotes",
  available: true,
  notes: [{ path: "2-areas/health.md", updatedAt: 5, size: 40, rawEtag: "displayed", noteId: "row-a", props: JSON.stringify({ properties: { status: "active" }, heading: "Health", lede: "Stay well." }) }],
  cursor: null,
  missing: [],
  fill: false,
};

function fakeFetch(answers: { status: number; body: unknown }[], sent: { url: string; init: RequestInit }[] = []) {
  return (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    const next = answers.shift();
    if (next === undefined) throw new TypeError("offline");
    return { status: next.status, json: async () => next.body } as Response;
  }) as unknown as typeof fetch;
}

const token = async (refresh: false | { rejected: string }) => (refresh === false ? "t1" : "t2");
const ask = (fetchImpl: typeof fetch, cursor?: string) =>
  folderNotesThroughGateway({ url: URL_, token, folder: "2-areas", subfolders: true, cursor, fetchImpl });

describe("the address", () => {
  test("is the gateway's origin, whatever path the endpoint has", () => {
    expect(folderNotesUrl("https://gateway.test/mcp")).toBe(URL_);
    expect(folderNotesUrl("https://gateway.test/@alice/mcp")).toBe(URL_);
    expect(folderNotesUrl("not a url")).toBeNull();
    expect(folderNotesUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("a folder page through the gateway", () => {
  test("is the page the gateway answers, asked with the grant and nothing else", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const page = await ask(fakeFetch([{ status: 200, body: PAGE }], sent), "2-areas/a.md");
    expect(page).toEqual({ available: true, notes: [{ path: "2-areas/health.md", updatedAt: 5, rawEtag: "displayed", noteId: "row-a", props: PAGE.notes[0].props }], cursor: null, missing: [] });
    expect(sent[0].url).toBe(URL_);
    expect((sent[0].init.headers as Record<string, string>).authorization).toBe("Bearer t1");
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ folder: "2-areas", subfolders: true, cursor: "2-areas/a.md" });
  });

  test("draws on the page as the control plane's answer does", async () => {
    const list = await tableListNotes({ readNotes: async () => [], folderNotes: async () => (await ask(fakeFetch([{ status: 200, body: PAGE }])))! }, "2-areas", true);
    expect(list.complete).toBe(true);
    expect(list.notes[0]).toMatchObject({ path: "2-areas/health.md", heading: "Health", lede: "Stay well.", properties: { status: "active" } });
  });

  test("a workspace the gateway hands back is asked of the control plane", async () => {
    for (const status of [409, 400, 403, 404, 500, 503]) {
      expect(await ask(fakeFetch([{ status, body: { ...PAGE, error: "not_object" } }]))).toBeNull();
    }
  });

  test("a refused grant is minted again once, never in a loop", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    expect(await ask(fakeFetch([{ status: 401, body: null }, { status: 200, body: PAGE }], sent))).not.toBeNull();
    expect((sent[1].init.headers as Record<string, string>).authorization).toBe("Bearer t2");
    const twice: { url: string; init: RequestInit }[] = [];
    expect(await ask(fakeFetch([{ status: 401, body: null }, { status: 401, body: null }, { status: 200, body: PAGE }], twice))).toBeNull();
    expect(twice).toHaveLength(2);
  });

  test("no grant, no network or a body this build cannot read is the control plane's to answer", async () => {
    expect(await folderNotesThroughGateway({ url: URL_, token: async () => { throw new Error("Not authenticated"); }, folder: "", subfolders: false, cursor: undefined, fetchImpl: fakeFetch([]) })).toBeNull();
    expect(await ask(fakeFetch([]))).toBeNull();
    expect(await ask(fakeFetch([{ status: 200, body: { ...PAGE, notes: [{ path: 3, props: "{}" }] } }]))).toBeNull();
    expect(folderNotesAnswer({ ...PAGE, kind: "file" })).toBeNull();
  });
});

describe("a page's front notes and description through the gateway", () => {
  const page = (notes: { path: string; text?: string }[], extra: Record<string, unknown> = {}) => ({
    status: 200,
    body: { ...PAGE, notes: notes.map((each) => ({ ...each, props: JSON.stringify({ heading: each.path }) })), ...extra },
  });

  // Dev, 2026-12-21: "consolidate all the calls into a unified folderPageDataFetch call". A home of thirty folders sent
  // thirty calls; folders that share a parent are now one level listing of that parent, cut to front notes, with words.
  // Sabotage, confirmed: one call per folder again fails "one call per parent…" (three calls sent, not two).
  test("one call per parent for the front notes of its folders, with their about words", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const notes = await frontNotesThroughGateway({
      url: URL_,
      token,
      folders: ["p/a", "p/b", "q"],
      fetchImpl: fakeFetch(
        [
          page([
            { path: "p/about.md" },
            { path: "p/a/about.md", text: "# A\n\nThe A project.\n" },
            { path: "p/b/README.md" },
            { path: "p/c/about.md" },
          ]),
          page([{ path: "q/index.md" }, { path: "r/about.md" }]),
        ],
        sent,
      ),
    });
    expect(notes?.map((each) => each.path)).toEqual(["p/a/about.md", "p/b/README.md", "q/index.md"]);
    expect(notes?.find((each) => each.path === "p/a/about.md")?.text).toBe("# A\n\nThe A project.\n");
    expect(sent.map((each) => JSON.parse(String(each.init.body)))).toEqual([
      { folder: "p", subfolders: false, depth: 1, fronts: true, words: true },
      { folder: "", subfolders: false, depth: 1, fronts: true, words: true },
    ]);
  });

  test("anything less than a whole answer is the control plane's to give", async () => {
    const ask = (answers: { status: number; body: unknown }[]) => frontNotesThroughGateway({ url: URL_, token, folders: ["p/a"], fetchImpl: fakeFetch(answers) });
    expect(await ask([{ status: 409, body: { error: "not_object" } }])).toBeNull();
    expect(await ask([page([{ path: "p/a/about.md" }], { cursor: "p/a/about.md" })])).toBeNull();
    expect(await ask([page([], { missing: ["p/a/about.md"] })])).toBeNull();
  });

  test("a description is a peek, never an open, and only of a Markdown note or a sheet", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const read = { kind: "file", path: "p/a/about.md", text: "# A\n", etag: "raw", visibility: "team", inherited: "team", exception: false, readOnly: false, encrypted: false };
    expect(await peekNoteThroughGateway({ url: "https://gateway.test/files/read", token, path: "p/a/about.md", fetchImpl: fakeFetch([{ status: 200, body: read }], sent) })).toEqual({ text: "# A\n", encrypted: false });
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ path: "p/a/about.md", peek: true });
    // A sheet is peeked too (the Projects panel's pull requests, SUPA-182); a picture is never asked.
    const sheet = { ...read, path: "data/github/pull-requests.csv", text: "repo,number,project\n" };
    expect(await peekNoteThroughGateway({ url: "https://gateway.test/files/read", token, path: "data/github/pull-requests.csv", fetchImpl: fakeFetch([{ status: 200, body: sheet }], sent) })).toEqual({ text: "repo,number,project\n", encrypted: false });
    expect(JSON.parse(String(sent[1].init.body))).toEqual({ path: "data/github/pull-requests.csv", peek: true });
    expect(await peekNoteThroughGateway({ url: "https://gateway.test/files/read", token, path: "p/a/logo.png", fetchImpl: fakeFetch([], sent) })).toBeNull();
    expect(sent).toHaveLength(2);
    expect(await peekNoteThroughGateway({ url: "https://gateway.test/files/read", token, path: "p/a/about.md", fetchImpl: fakeFetch([{ status: 503, body: { error: "unavailable" } }]) })).toBeNull();
  });
});

/**
 * Dev2, 2026-12-16: a folder page reads its own levels (`folderPage/pageCache.ts` `PAGE_DEPTH`), and only a workspace
 * the gateway hands back (`409`) is asked of the control plane. A gateway that is slow or failing is not asked again
 * through Convex, which reaches the same object.
 * Sabotage: answering `null` for a 409 fails "a 409 is the one answer handed back"; dropping `depth` from the body
 * fails "asks for the page's levels".
 */
describe("a folder page's levels", () => {
  test("asks for the page's levels", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const answer = await folderPageThroughGateway({ url: URL_, token, folder: "1-projects", subfolders: true, cursor: undefined, depth: 2, fetchImpl: fakeFetch([{ status: 200, body: PAGE }], sent) });
    expect(answer !== null && "page" in answer).toBe(true);
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ folder: "1-projects", subfolders: true, depth: 2 });
  });

  test("a 409 is the one answer handed back; a failure is none", async () => {
    const ask2 = (status: number) => folderPageThroughGateway({ url: URL_, token, folder: "x", subfolders: false, cursor: undefined, fetchImpl: fakeFetch([{ status, body: { error: "e" } }]) });
    expect(await ask2(409)).toEqual({ handedBack: true });
    expect(await ask2(503)).toBeNull();
    expect(await folderPageThroughGateway({ url: URL_, token, folder: "x", subfolders: false, cursor: undefined, fetchImpl: fakeFetch([]) })).toBeNull();
  });

  // 2026-12-23: once a person's hourly grants ran out, every page opened after drew its folder as "0 active".
  test("with no grant to ask with, the page is handed back too: the gateway was never asked", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const none = async (): Promise<string> => { throw new Error("Too many console grants"); };
    const fetchImpl = fakeFetch([], sent);
    expect(await folderPageThroughGateway({ url: URL_, token: none, folder: "x", subfolders: true, cursor: undefined, depth: 2, fetchImpl })).toEqual({ handedBack: true });
    expect(await frontNotesThroughGateway({ url: URL_, token: none, folders: ["a"], fetchImpl })).toBeNull();
    expect(sent).toHaveLength(0);
  });

  test("a grant the gateway refused and that could not be replaced is a failure, not handed back", async () => {
    const once = async (refresh: false | { rejected: string }): Promise<string> => { if (refresh === false) return "t1"; throw new Error("Too many console grants"); };
    expect(await folderPageThroughGateway({ url: URL_, token: once, folder: "x", subfolders: false, cursor: undefined, fetchImpl: fakeFetch([{ status: 401, body: null }]) })).toBeNull();
  });

  test("front notes throw when the gateway fails, so nobody asks the control plane instead", async () => {
    await expect(frontNotesThroughGateway({ url: URL_, token, folders: ["a"], fetchImpl: fakeFetch([{ status: 503, body: {} }]) })).rejects.toThrow();
    expect(await frontNotesThroughGateway({ url: URL_, token, folders: ["a"], fetchImpl: fakeFetch([{ status: 409, body: {} }]) })).toBeNull();
  });

  test("withinDepth keeps the levels and a deeper folder's front note, as the gateway does", () => {
    expect(withinDepth("p", "p/a.md", 2)).toBe(true);
    expect(withinDepth("p", "p/x/t.md", 2)).toBe(true);
    expect(withinDepth("p", "p/x/y/about.md", 2)).toBe(true);
    expect(withinDepth("p", "p/x/y/t.md", 2)).toBe(false);
    expect(withinDepth("p", "q/a.md", 2)).toBe(false);
    expect(withinDepth("", "a/b.md", 1)).toBe(false);
  });
});

test("a folder page reads its levels, never its subtree", async () => {
  const asked: unknown[][] = [];
  await readFolder({ load: async (...args: unknown[]) => (asked.push(args), { notes: [], complete: true }) } as never, "1-projects", true);
  expect(PAGE_DEPTH).toBe(2);
  expect(asked.some((args) => args[0] === "1-projects" && args[1] === true && args[2] === 2)).toBe(true);
});

/**
 * A level read's lifecycle sheets are kept as each row's lifecycle body (`pageCache.rememberLifecycles`), and a row
 * with none is kept as missing, so no row reads its own lifecycle.csv (Dev2, 2026-12-16).
 * Sabotage: drop the `rememberLifecycles` call in `readFolder` → this case fails (nothing kept).
 */
test("a level read keeps its lifecycle sheets, and the rows with none as missing", async () => {
  const notes = [
    { path: "work/a/about.md", properties: {} },
    { path: "work/b/about.md", properties: {} },
    { path: "work/c.md", properties: {} },
  ];
  const sheets = [
    { path: "work/a/lifecycle.csv", text: "id,step\n1,brief\n" },
    { path: "work/b/lifecycle.csv", text: null },
  ];
  const source = { load: async () => ({ notes, complete: true, sheets }) } as never;
  await readFolder(source, "work", true);
  expect(cachedBody(source, "work/a/lifecycle.csv")).toEqual({ kind: "text", text: "id,step\n1,brief\n" });
  expect(cachedBody(source, "work/b/lifecycle.csv")).toBeUndefined();
  expect(cachedBody(source, "work/c.lifecycle.csv")).toEqual({ kind: "missing" });
  expect(cachedBody(source, "work/lifecycle.csv")).toEqual({ kind: "missing" });
});

test("a level read says it draws from the project index; a whole-subtree one never does", async () => {
  const sent: { url: string; init: RequestInit }[] = [];
  const ask = (depth?: number) =>
    folderPageThroughGateway({ url: URL_, token, folder: "p", subfolders: true, cursor: undefined, ...(depth === undefined ? {} : { depth }), indexed: true, fetchImpl: fakeFetch([{ status: 200, body: PAGE }], sent) });
  await ask(2);
  await ask();
  expect(sent.map((each) => JSON.parse(String(each.init.body)))).toEqual([{ folder: "p", subfolders: true, depth: 2, indexed: true }, { folder: "p", subfolders: true }]);
});

/**
 * SUPA-476, 2026-12-26: a sheet the project index tells of is named, not carried. Its row draws from the index, and an
 * older copy kept here goes, or the row would read its file by name at every change.
 * Sabotage, confirmed: drop `forgetBody` → the old copy stays; keep nothing named → it is kept as missing.
 */
test("a sheet the project index tells of is kept neither as its old words nor as missing", async () => {
  const notes = [{ path: "work/a/about.md", properties: {} }];
  let sheet: { path: string; text: string | null; indexed?: true } = { path: "work/a/lifecycle.csv", text: "id,step\n1,brief\n" };
  const source = { load: async () => ({ notes, complete: true, sheets: [sheet] }) } as never;
  await readFolder(source, "work", true);
  expect(cachedBody(source, "work/a/lifecycle.csv")).toEqual({ kind: "text", text: "id,step\n1,brief\n" });
  sheet = { path: "work/a/lifecycle.csv", text: null, indexed: true };
  await readFolder(source, "work", true);
  expect(cachedBody(source, "work/a/lifecycle.csv")).toBeUndefined();
});

test("the gateway's sheets are read as words, or null where it named one unread", () => {
  const page = folderNotesAnswer({ ...PAGE, sheets: [{ path: "p/lifecycle.csv", text: "x" }, { path: "q/lifecycle.csv", unread: true }, { nope: 1 }] });
  expect(page?.sheets).toEqual([{ path: "p/lifecycle.csv", text: "x" }, { path: "q/lifecycle.csv", text: null }]);
  expect(folderNotesAnswer(PAGE)?.sheets).toBeUndefined();
  expect(folderNotesAnswer({ ...PAGE, sheets: [{ path: "p/lifecycle.csv", indexed: true, etag: "e1" }] })?.sheets).toEqual([{ path: "p/lifecycle.csv", text: null, indexed: true, etag: "e1" }]);
});

/**
 * Dev, 2026-12-21: one call per page. A level read's about words (`words`) are kept as the bodies the page draws, so
 * opening the folder or a subfolder reads none by name.
 * Sabotage, confirmed: drop the `rememberAboutWords` call in `readFolder` → this case fails (nothing kept).
 */
test("a level read keeps the about words it carried, and only an about's", async () => {
  const notes = [
    { path: "work/about.md", properties: {}, text: "# Work\n\nEverything we do.\n" },
    { path: "work/a/about.md", properties: {}, text: "# A\n" },
    { path: "work/b/index.md", properties: {}, text: "# B index\n" },
    { path: "work/c/about.md", properties: {} },
  ];
  const source = { load: async () => ({ notes, complete: true }) } as never;
  await readFolder(source, "work", true);
  expect(cachedBody(source, "work/about.md")).toEqual({ kind: "text", text: "# Work\n\nEverything we do.\n" });
  expect(cachedBody(source, "work/a/about.md")).toEqual({ kind: "text", text: "# A\n" });
  expect(cachedBody(source, "work/b/index.md")).toBeUndefined();
  expect(cachedBody(source, "work/c/about.md")).toBeUndefined();
});


test("project metadata survives the gateway; malformed entries fall back to sheet reads", async () => {
  const lifecycle = { path: "p/lifecycle.csv", own: true, etag: "v1", text: "id,step,state\nqa,QA,waiting\n" };
  const body = { kind: "noteIndex", app: "projects", index: "workspace", version: 1, complete: true, notes: [
    { noteId: "note-p", path: "p/about.md", props: "{}", lifecycle },
    { path: "q/about.md", props: "{}", lifecycle: { ...lifecycle, text: undefined, steps: [] } },
    { path: "r/about.md", props: "{}", lifecycle: { ...lifecycle, sealed: true, text: null } },
  ] };
  const sent: { url: string; init: RequestInit }[] = [];
  const notes = await projectNotesThroughGateway({ mcpEndpoint: "https://gateway.test/mcp", token, fetchImpl: fakeFetch([{ status: 200, body }], sent) });
  expect(sent).toHaveLength(1);
  expect(sent[0].url).toBe("https://gateway.test/files/index");
  expect(JSON.parse(String(sent[0].init.body))).toEqual({ app: "projects", index: "workspace", version: 1 });
  expect(notes?.[0].noteId).toBe("note-p");
  expect(notes?.[0].lifecycle).toEqual(lifecycle);
  expect(notes?.[1].lifecycle).toBeUndefined();
  expect(notes?.[2].lifecycle).toEqual({ ...lifecycle, sealed: true, text: null });
});

describe("the areas' about notes for the org chart", () => {
  const about = (path: string) => ({ path, props: JSON.stringify({ properties: { position: "lead" }, heading: null, lede: null }) });
  const abouts = (answers: { status: number; body: unknown }[], sent: { url: string; init: RequestInit }[] = []) =>
    aboutNotesThroughGateway({ url: URL_, token, folder: "areas", fetchImpl: fakeFetch(answers, sent) });

  test("is one ask with no depth, page after page, so a deep area is never cut off", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const list = await abouts(
      [
        { status: 200, body: { ...PAGE, notes: [about("areas/a/about.md")], cursor: "areas/a/about.md" } },
        { status: 200, body: { ...PAGE, notes: [about("areas/b/c/d/e/about.md")] } },
      ],
      sent,
    );
    expect(list?.notes.map((note) => note.path)).toEqual(["areas/a/about.md", "areas/b/c/d/e/about.md"]);
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ folder: "areas", subfolders: true, abouts: true });
  });

  test("is handed back by a gateway that does not serve it, and a failed one throws", async () => {
    expect(await abouts([{ status: 409, body: { error: "not_object" } }])).toBeNull();
    expect(await abouts([{ status: 400, body: { error: "invalid_request" } }])).toBeNull();
    await expect(abouts([{ status: 503, body: { error: "unavailable" } }])).rejects.toThrow("about_notes_unavailable");
  });
});

test("the SDK queries the signed-in folder route and never turns a failed query into a listing", async () => {
  const sent: { url: string; init: RequestInit }[] = [];
  const body = { kind: "noteQuery", rows: [], nextCursor: null };
  const args = { token, mcpEndpoint: "https://gateway.test/mcp", fetchImpl: fakeFetch([
    { status: 401, body: {} }, { status: 200, body }, { status: 409, body: { error: "stale_cursor" } },
  ], sent) };
  const input = { folder: "products", where: { price: { lt: 50 } } };
  expect(await queryNotesThroughGateway(args, input)).toEqual(body);
  expect(sent[1].url).toBe(URL_);
  expect(JSON.parse(String(sent[1].init.body)).query.where).toEqual(input.where);
  await expect(queryNotesThroughGateway(args, input)).rejects.toThrow("stale_cursor");
  expect(sent.length).toBe(3);
});

test("a refused query remains refused if renewal fails", async () => {
  const args = {
    mcpEndpoint: "https://gateway.test/mcp",
    token: async (refresh: false | { rejected: string }) => {
      if (refresh) throw new Error("expired");
      return token(false);
    },
    fetchImpl: fakeFetch([{ status: 401, body: {} }]),
  };
  await expect(queryNotesThroughGateway(args, { folder: "projects" })).rejects.toThrow("folder_query_refused");
});

test("no answer is told apart from an answer that says the query can't be served", async () => {
  const args = { mcpEndpoint: "https://gateway.test/mcp", token };
  const input = { folder: "projects" };
  const failing = async () => { throw new TypeError("Failed to fetch"); };
  await expect(queryNotesThroughGateway({ ...args, fetchImpl: failing as unknown as typeof fetch }, input)).rejects.toThrow("note_query_unreached");
  const unserved = fakeFetch([{ status: 503, body: { error: "note_query_unavailable" } }]);
  await expect(queryNotesThroughGateway({ ...args, fetchImpl: unserved }, input)).rejects.toThrow("note_query_unavailable");
});

test("the on-demand folder client uses the same SDK query and Projects reader", async () => {
  const gateway = await folderGateway();
  expect(gateway.queryNotesThroughGateway).toBe(queryNotesThroughGateway);
  expect(gateway.projectNotesThroughGateway).toBe(projectNotesThroughGateway);
});
