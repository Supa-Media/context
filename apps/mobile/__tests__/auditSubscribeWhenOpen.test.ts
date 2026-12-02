/** @jest-environment jsdom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { getFunctionName } from "convex/server";
import type { RequestForQueries } from "convex/react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useAdvanced } from "../features/console/advanced/useAdvanced";
import type { AdvancedView } from "../features/console/advanced/advanced";

/*
  The audit trail is read only while the Settings section that draws it
  (Activity) is open. A subscription re-sends its whole 200-row answer each
  time a matching audit row changes, so holding it for every owner on every
  console screen paid for a panel nobody had open. These pin when the
  `events` key is in the spec handed to `useQueries` — Convex unsubscribes
  when a key leaves it — and that the owner-only gate is unchanged.
*/

const specs: RequestForQueries[] = [];
let mockAnswer: Record<string, unknown> = {};
jest.mock("convex/react", () => ({
  useConvex: () => ({ mutation: jest.fn() }),
  useAction: () => jest.fn(),
  useQueries: (spec: RequestForQueries) => {
    specs.push(spec);
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(spec)) out[key] = mockAnswer[key];
    return out;
  },
}));

const WORKSPACE = "workspace_1" as Id<"workspaces">;
const ROW = { _id: "event_1", action: "note.write", createdAt: 1 };

let view: AdvancedView;
let rerender: (props: Props) => void;
let cleanup: (() => void) | undefined;

interface Props {
  role: string | undefined;
  auditOpen?: boolean;
  workspaceId?: Id<"workspaces"> | null;
}

function mount(props: Props) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  function Probe(p: Props) {
    view = useAdvanced({
      workspaceId: p.workspaceId === undefined ? WORKSPACE : p.workspaceId,
      role: p.role,
      kind: "shared",
      slug: "@team",
      ...(p.auditOpen === undefined ? {} : { auditOpen: p.auditOpen }),
    });
    return null;
  }
  rerender = (next) => act(() => root.render(createElement(Probe, next)));
  rerender(props);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
}

const lastSpec = () => specs[specs.length - 1];
const named = (spec: RequestForQueries, key: string) => {
  const request = spec[key];
  return request === undefined ? undefined : getFunctionName(request.query);
};

beforeEach(() => {
  specs.length = 0;
  mockAnswer = {};
});
afterEach(() => cleanup?.());

test("closed (the default): no events subscription, nothing loading, billing kept", () => {
  mount({ role: "owner" });
  expect(lastSpec().events).toBeUndefined();
  expect(named(lastSpec(), "billing")).toBe("functions/billing:status");
  expect(lastSpec().billing?.args).toEqual({ workspaceId: WORKSPACE });
  expect(view.audit).toEqual({ events: [], loading: false, failure: null, readOnlyReason: undefined });
});

test("closed explicitly: the same", () => {
  mount({ role: "owner", auditOpen: false });
  expect(lastSpec().events).toBeUndefined();
  expect(view.audit.loading).toBe(false);
  expect(view.audit.events).toEqual([]);
});

test("open, owner: events subscribed with the ceiling, loading until it answers, then the rows", () => {
  mount({ role: "owner", auditOpen: true });
  expect(named(lastSpec(), "events")).toBe("functions/audit:listEvents");
  expect(lastSpec().events?.args).toEqual({ workspaceId: WORKSPACE, limit: 200 });
  expect(named(lastSpec(), "billing")).toBe("functions/billing:status");
  expect(lastSpec().billing?.args).toEqual({ workspaceId: WORKSPACE });
  expect(view.audit.loading).toBe(true);
  expect(view.audit.events).toEqual([]);

  mockAnswer = { events: [ROW] };
  rerender({ role: "owner", auditOpen: true });
  expect(view.audit.loading).toBe(false);
  expect(view.audit.events).toEqual([ROW]);
  expect(view.audit.failure).toBeNull();
});

test.each([["member"], ["editor"], [undefined]])(
  "open, non-owner (%s): nothing subscribed, the same read-only sentence",
  (role) => {
    mount({ role, auditOpen: true });
    expect(lastSpec()).toEqual({});
    expect(view.audit).toEqual({
      events: [],
      loading: false,
      failure: null,
      readOnlyReason: "Only an owner of this context can see its audit trail.",
    });
  },
);

test("non-owner closed: the same read-only sentence as open", () => {
  mount({ role: "member", auditOpen: false });
  expect(lastSpec()).toEqual({});
  expect(view.audit.readOnlyReason).toBe("Only an owner of this context can see its audit trail.");
});

test("no context: nothing subscribed whether open or not", () => {
  mount({ role: "owner", auditOpen: true, workspaceId: null });
  expect(lastSpec()).toEqual({});
  expect(view.audit.loading).toBe(false);
});

test("open then closed: events leaves the spec, billing stays", () => {
  mount({ role: "owner", auditOpen: true });
  expect(lastSpec().events).toBeDefined();
  rerender({ role: "owner", auditOpen: false });
  expect(lastSpec().events).toBeUndefined();
  expect(named(lastSpec(), "billing")).toBe("functions/billing:status");
  expect(view.audit.loading).toBe(false);
  expect(view.audit.events).toEqual([]);
});
