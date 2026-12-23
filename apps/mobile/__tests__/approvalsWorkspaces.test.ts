/**
 * @jest-environment jsdom
 */

/**
 * THE APPROVALS WHILE THE PERSON'S LIST OF WORKSPACES CHANGES (SUPA-292). That list is live, and a yes can change it:
 * saying yes to making a workspace adds one before the gateway has answered. `approvalsHook.test.ts` holds the rest.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. The other workspaces' ids put back into what starts the hook over, so a yes to making a workspace lost its own
 *     answer when that workspace joined the list (SUPA-292, 2026-12-23).
 *     → **fails**: `a workspace the yes itself makes does not lose the answer`.
 *  2. Those held in a workspace the person has left not dropped at once.
 *     → **fails**: `one held in a workspace the person has left goes at once, and a new one's are listed`.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const mockClient = {};
const mockMint = async () => ({ accessToken: "grant-1", expiresAt: Date.now() + 3_600_000, scopes: [] });
jest.mock("convex/react", () => ({ useConvex: () => mockClient, useAction: () => mockMint }));
jest.mock("@convex-dev/auth/react", () => ({ useAuthToken: () => "session-alpha" }));

import { useApprovals, type ApprovalsView } from "../features/approvals/useApprovals";

interface Answer {
  status: number;
  body: unknown;
}
type Asked = Parameters<typeof useApprovals>[0];

const MCP = "https://mcp.context.test/@nora/mcp";
const NOW = Date.now();
const RECORD = (id: string) => ({ id, summary: `share ${id}`, tool: "create_link", args: { path: `${id}.md` }, audience: null, client: "Claude Desktop", created_at: NOW - 60_000, expires_at: NOW + 600_000 });

/** Answers each request in turn; a `Promise` answer is held until resolved. */
let mockAnswers: Array<Answer | Promise<Answer>> = [];
let root: Root;

beforeEach(() => {
  (globalThis as { fetch?: unknown }).fetch = jest.fn(async () => {
    const answer = await mockAnswers.shift();
    if (answer === undefined) throw new TypeError("network down");
    return { status: answer.status, json: async () => answer.body } as Response;
  });
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

async function flush() {
  for (let i = 0; i < 8; i += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
}

function harness(initial: Asked) {
  let latest: ApprovalsView | null = null;
  function Probe(props: Asked) {
    latest = useApprovals(props);
    return null;
  }
  const render = (props: Asked) => act(() => root.render(createElement(Probe, props)));
  render(initial);
  return { view: () => latest as unknown as ApprovalsView, rerender: render };
}

/** The person's list of workspaces is live, and a yes can change it. */
describe("the person's workspaces changing", () => {
  const MAKES = { workspaceId: "ws_1", workspaceIds: ["ws_1"], endpoint: MCP, enabled: true };
  const APPROVED = { status: 200, body: { status: "approved", summary: "made a workspace", tool: "manage", result: { ok: true, message: "Made it." } } };

  test("a workspace the yes itself makes does not lose the answer", async () => {
    let answer: (value: Answer) => void = () => {};
    mockAnswers = [
      { status: 200, body: { approvals: [RECORD("a")] } },
      new Promise<Answer>((resolve) => {
        answer = resolve;
      }),
      { status: 200, body: { approvals: [] } },
      { status: 200, body: { approvals: [] } },
    ];
    const h = harness(MAKES);
    await flush();
    act(() => h.view().decide("a", "approve"));
    await flush();
    // The new workspace is on the person's list before the gateway has answered.
    h.rerender({ ...MAKES, workspaceIds: ["ws_1", "ws_new"] });
    await flush();
    expect(h.view().items.map((item) => item.id)).toEqual(["a"]);
    expect(h.view().busyId).toBe("a");
    answer(APPROVED);
    await flush();
    expect(h.view().items).toEqual([]);
    expect(h.view().decided.map((each) => [each.approval.id, each.outcome])).toEqual([["a", "approved"]]);
    // And one more, after it: what was answered still says so.
    h.rerender({ ...MAKES, workspaceIds: ["ws_1", "ws_new", "ws_newer"] });
    expect(h.view().decided.map((each) => each.outcome)).toEqual(["approved"]);
  });

  const BESIDE = (workspace: string, id: string) => ({ status: 200, body: { approvals: [RECORD("a")], also: [{ workspace, approvals: [RECORD(id)] }] } });

  test("one held in a workspace the person has left goes at once, and a new one's are listed", async () => {
    mockAnswers = [BESIDE("ws_2", "b")];
    const h = harness({ ...MAKES, workspaceIds: ["ws_1", "ws_2"] });
    await flush();
    expect(h.view().items.map((item) => item.id)).toEqual(["a", "b"]);
    mockAnswers = [BESIDE("ws_3", "c")];
    h.rerender({ ...MAKES, workspaceIds: ["ws_1", "ws_3"] });
    expect(h.view().items.map((item) => item.id)).toEqual(["a"]);
    await flush();
    expect(h.view().items.map((item) => item.id)).toEqual(["a", "c"]);
  });
});
