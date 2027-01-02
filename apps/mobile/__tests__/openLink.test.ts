/**
 * The app's asks about a share link (`features/share/openLink.ts`): as whom, and what each answer becomes.
 *
 * SABOTAGE: call `view: null` unavailable for everybody, and "nobody signed in" fails; read a 503 as a refusal, and
 * "nothing could say" fails; drop the second ask after a 401, and "a refused sign-in" fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("../features/console/placeholderData", () => ({ MCP_ENDPOINT: "https://mcp.example.test/mcp" }));
jest.mock("convex/react", () => ({ useQueries: () => ({}), useAction: () => null, useConvex: () => null }));
jest.mock("@convex-dev/auth/react", () => ({ useAuthToken: () => null }));

import { openLink, openLinkPicture, type Reader } from "../features/share/openLink";
import { isNotAuthenticated, resolveShareView } from "../features/share/share";

const TOKEN = `cst1.ws1.${"a".repeat(43)}`;
const NOTE = { opens: "content", kind: "note", path: "plan.md", entryPath: "plan.md", text: "# Plan", entries: [], openToAnyone: true, collecting: false, mayEdit: false, workspace: null };
const nobody: Reader = { signedIn: false, signIn: null };
const nora: Reader = { signedIn: true, signIn: async (again) => (again ? "fresh" : "held") };
const newcomer: Reader = { signedIn: true, signIn: null };
const unminted: Reader = { signedIn: true, signIn: async () => { throw new Error("NOT_READY"); } };
const real = globalThis.fetch;
let sent: { url: string; body: unknown; as: string | undefined }[] = [];

function answers(...replies: { status?: number; body?: unknown }[]) {
  globalThis.fetch = (async (url: string, init: { body: string; headers: Record<string, string> }) => {
    sent.push({ url, body: JSON.parse(init.body), as: init.headers.Authorization });
    const { status = 200, body = {} } = replies[Math.min(sent.length, replies.length) - 1];
    return { ok: status === 200, status, json: async () => body, arrayBuffer: async () => new ArrayBuffer(2), headers: new Map([["Content-Type", "image/png"]]) };
  }) as never;
}
const refusalOf = (ask: Promise<unknown>) => ask.then(() => null, (error: unknown) => error as Error);
const screenFor = (note: Error | null, isAuthenticated: boolean) =>
  resolveShareView({ token: TOKEN, segment: TOKEN, auth: { isLoading: false, isAuthenticated }, note: note ?? undefined, requestedPath: null }).kind;

beforeEach(() => { sent = []; });
afterEach(() => { globalThis.fetch = real; });

describe("opening a link", () => {
  test("nobody signed in reads a public link as nobody", async () => {
    answers({ body: { view: NOTE } });
    const opened = await openLink({ token: TOKEN, path: "a.md" }, nobody);
    expect(opened).toMatchObject({ kind: "content", note: { text: "# Plan", openToAnyone: true, editableInContext: null } });
    expect(sent).toEqual([{ url: "https://mcp.example.test/share/open", body: { token: TOKEN, path: "a.md" }, as: undefined }]);
  });

  test("an answer of nothing is a sign-in for nobody signed in, and the one refusal for somebody who is", async () => {
    answers({ body: { view: null } });
    const anonymous = await refusalOf(openLink({ token: TOKEN }, nobody));
    expect(isNotAuthenticated(anonymous)).toBe(true);
    expect(screenFor(anonymous, false)).toBe("signIn");
    expect(screenFor(await refusalOf(openLink({ token: TOKEN }, nora)), true)).toBe("unavailable");
  });

  test("somebody signed in with no workspace, or whose sign-in failed, still reads a public link", async () => {
    for (const reader of [newcomer, unminted]) {
      answers({ body: { view: NOTE } });
      sent = [];
      expect(await openLink({ token: TOKEN }, reader)).toMatchObject({ kind: "content" });
      expect(sent.map(({ as }) => as)).toEqual([undefined]);
    }
  });

  test("where nothing opens for nobody, neither is sent to a sign-in they already have", async () => {
    answers({ body: { view: null } });
    expect(screenFor(await refusalOf(openLink({ token: TOKEN }, newcomer)), true)).toBe("setup");
    expect(screenFor(await refusalOf(openLink({ token: TOKEN }, unminted)), true)).toBe("unreached");
  });

  test("a site's link says where the site serves it", async () => {
    answers({ body: { view: NOTE } });
    await openLink({ handle: "nora", slug: "intake", routePath: "/" }, nobody);
    expect(sent[0].body).toEqual({ handle: "nora", slug: "intake", routePath: "/" });
  });

  test("when nothing could say, the page offers another try and never says the link is gone", async () => {
    for (const reply of [{ status: 503 }, { body: {} }]) {
      answers(reply);
      expect(screenFor(await refusalOf(openLink({ token: TOKEN }, nobody)), false)).toBe("unreached");
    }
    globalThis.fetch = (async () => { throw new TypeError("offline"); }) as never;
    expect(screenFor(await refusalOf(openLink({ token: TOKEN }, nora)), true)).toBe("unreached");
  });

  test("a refused sign-in is renewed and asked once more", async () => {
    answers({ status: 401 }, { body: { view: NOTE } });
    await openLink({ handle: "nora", slug: "intake" }, nora);
    expect(sent.map(({ as }) => as)).toEqual(["Bearer held", "Bearer fresh"]);
    expect(sent[1].body).toEqual({ handle: "nora", slug: "intake" });
  });

  test("the team's link says where the note is, and only in a workspace the reader has", async () => {
    answers({ body: { view: { opens: "place", kind: "note", path: "team/plan.md", workspace: "atlas" } } });
    expect(await openLink({ token: TOKEN }, nora)).toEqual({ kind: "place", workspace: "atlas", path: "team/plan.md" });
    answers({ body: { view: { opens: "place", kind: "note", path: "team/plan.md", workspace: null } } });
    sent = [];
    expect(screenFor(await refusalOf(openLink({ token: TOKEN }, nora)), true)).toBe("unavailable");
  });

  test("somebody who may edit is told where; nobody else is named a workspace", async () => {
    answers({ body: { view: { ...NOTE, mayEdit: true, workspace: "atlas" } } });
    expect(await openLink({ token: TOKEN }, nora)).toMatchObject({ note: { editableInContext: "atlas" } });
    answers({ body: { view: { ...NOTE, workspace: "atlas" } } });
    sent = [];
    expect(await openLink({ token: TOKEN }, nora)).toMatchObject({ note: { editableInContext: null } });
  });

  test("a picture is its bytes, or refused", async () => {
    answers({});
    expect(await openLinkPicture({ token: TOKEN, leaf: "a.png" }, nobody)).toMatchObject({ contentType: "image/png" });
    expect(sent[0]).toMatchObject({ url: "https://mcp.example.test/share/picture", body: { token: TOKEN, leaf: "a.png" } });
    answers({ status: 404 });
    sent = [];
    expect(await refusalOf(openLinkPicture({ token: TOKEN, leaf: "a.png" }, nobody))).toBeInstanceOf(Error);
  });
});
