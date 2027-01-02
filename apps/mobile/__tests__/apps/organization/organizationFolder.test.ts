/** @jest-environment jsdom */

import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { OrganizationFolder } from "../../../../../packages/organization/screens/settings/OrganizationFolder";
import { PositionInbox } from "../../../../../packages/organization/screens/settings/PositionInbox";
import { writePositionFields } from "../../../../../packages/organization/screens/settings/positionNote";
import type { ConsoleContext } from "../../../features/console/types";

jest.mock("../../../features/agent/useConsoleGrant", () => {
  const mint = async ({ workspaceId }: { workspaceId: string }) => ({
    accessToken: `token-${workspaceId}`,
  });
  return { useConsoleGrant: () => mint };
});

const mockReadNote = jest.fn<(options: unknown) => Promise<unknown>>();
const mockWriteNote = jest.fn<(options: unknown) => Promise<unknown>>();
jest.mock("../../../features/console/files/useReadNote", () => ({ useReadNote: () => mockReadNote }));
jest.mock("../../../features/console/files/useWriteNote", () => ({ useWriteNote: () => mockWriteNote }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const context: ConsoleContext = {
  id: "workspace-id",
  slug: "team",
  displayName: "Team",
  role: "owner",
  kind: "shared",
  status: "ok",
};
const response = (status: number, body: object) => ({ status, json: async () => body }) as Response;
const chart = {
  positions: [{ id: "lead", title: "Product lead", actor: "Taylor", kind: "human", areas: ["Reply speed"] }],
  links: [],
  rules: [{ project: "private project", step: "publish", area: "Reply speed", decision: "release" }],
  authorizedHumans: {},
};

test("the folder loads the signed-in chart and exposes only chart browsing even for an owner", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const fetchOriginal = globalThis.fetch;
  let attempt = 0;
  globalThis.fetch = async (url, init) => {
    expect(url).toEqual(expect.stringContaining("/@team/files/project-authority"));
    expect(init?.headers).toMatchObject({ authorization: "Bearer token-workspace-id" });
    expect(JSON.parse(String(init?.body))).toEqual({ workspaceId: "workspace-id", action: "chart" });
    return ++attempt === 1 ? response(403, {}) : response(200, { chart, version: 3 });
  };
  try {
    await act(async () => root.render(createElement(OrganizationFolder, { context })));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("eligible reviewer");
    const retry = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find(
      (control) => control.textContent === "Retry",
    );
    expect(retry).toBeDefined();
    await act(async () => retry?.click());
    expect(host.textContent).toContain("Product lead");
    const press = (label: string) => {
      const control = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
      if (!control) throw new Error(`Missing control: ${label}`);
      act(() => control.click());
    };
    press("Responsibilities");
    press("Reply speed");
    expect(host.textContent).toContain("Reply speed");
    expect(host.textContent).not.toMatch(/Transfer area|Edit positions|Approvals|private project/);
    expect(attempt).toBe(2);
  } finally {
    act(() => root.unmount());
    globalThis.fetch = fetchOriginal;
  }
});

test("an old workspace chart cannot replace a new workspace's empty state", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const fetchOriginal = globalThis.fetch;
  let resolveOld: (value: Response) => void = () => {};
  const old = new Promise<Response>((resolve) => {
    resolveOld = resolve;
  });
  globalThis.fetch = async (url) =>
    String(url).includes("/@team/") ? old : response(200, { chart: null, version: 0 });
  try {
    await act(async () => root.render(createElement(OrganizationFolder, { context })));
    expect(host.textContent).toContain("Loading organization");
    await act(async () =>
      root.render(createElement(OrganizationFolder, { context: { ...context, id: "new-id", slug: "new" } })),
    );
    expect(host.textContent).toContain("No chart yet");
    await act(async () => resolveOld(response(200, { chart, version: 3 })));
    expect(host.textContent).toContain("No chart yet");
    expect(host.textContent).not.toContain("Product lead");
  } finally {
    act(() => root.unmount());
    globalThis.fetch = fetchOriginal;
  }
});

test("position updates preserve unfamiliar metadata, comments and the note body", () => {
  const original =
    '\uFEFF---\r\nid: lead\r\nactor: "taylor" # previous occupant\r\nlayout:\n  nested: true\n---\r\n\r\n# Organization\r\n';
  expect(writePositionFields(original, { actor: null, title: "Lead #1" })).toBe(
    '\uFEFF---\r\nid: lead\r\n # previous occupant\r\nlayout:\n  nested: true\ntitle: "Lead #1"\r\n---\r\n\r\n# Organization\r\n',
  );
  expect(writePositionFields("---\n---\n", { id: "lead", kind: "human", actor: null })).toBe(
    '---\nid: "lead"\nkind: "human"\n---\n',
  );
});

test.each([false, true])(
  "an editor saves through the note writer only if the chart etag is current (%s stale)",
  async (stale) => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const fetchOriginal = globalThis.fetch;
    const onPositionsChanged = jest.fn();
    const path = "organization/positions/lead/about.md";
    const etag = "version-3";
    const original = "---\nkind: human\ntitle: Product lead\nstatus: active\n---\n\nNotes.\n";
    globalThis.fetch = async () =>
      response(200, {
        chart: { ...chart, positions: [{ ...chart.positions[0], noteWritable: true, path, etag }] },
        canCreate: true,
        issues: ["One note needs review."],
        version: 3,
      });
    mockReadNote.mockReset().mockResolvedValue({ text: original, etag: stale ? "version-4" : etag });
    mockWriteNote.mockReset().mockResolvedValue({});
    const press = async (label: string) => {
      const button = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find(
        (control) => control.textContent === label || control.getAttribute("aria-label") === label,
      );
      if (!button) throw new Error(`Missing control: ${label}`);
      await act(async () => button.click());
    };
    try {
      await act(async () =>
        root.render(
          createElement(OrganizationFolder, {
            context: { ...context, role: "editor" },
            onPositionsChanged,
          }),
        ),
      );
      expect(host.textContent).toContain("One note needs review.");
      expect(host.textContent).toContain("Create position");
      await press("Product lead");
      await press("Edit position");
      const title = host.querySelector<HTMLInputElement>('input[aria-label="Title (optional)"]')!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Updated");
        title.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await press("Save position");
      expect(mockReadNote).toHaveBeenCalledWith({ workspaceId: context.id, path });
      if (stale) {
        expect(host.querySelector('[role="alert"]')?.textContent).toContain("position note changed");
        expect(mockWriteNote).not.toHaveBeenCalled();
        expect(onPositionsChanged).not.toHaveBeenCalled();
      } else {
        expect(mockWriteNote).toHaveBeenCalledWith({
          workspaceId: context.id,
          path,
          expectedEtag: etag,
          text: original.replace("Product lead", '"Updated"'),
        });
        expect(onPositionsChanged).toHaveBeenCalledTimes(1);
      }
    } finally {
      act(() => root.unmount());
      globalThis.fetch = fetchOriginal;
    }
  },
);

test("an empty chart allows authorized creation without a replacement etag", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async () => response(200, { chart: null, version: 0, canCreate: true });
  mockReadNote.mockClear();
  mockWriteNote.mockClear().mockResolvedValue({});
  const press = async (label: string) => {
    const button = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find(
      (control) => control.textContent === label,
    );
    if (!button) throw new Error(`Missing control: ${label}`);
    await act(async () => button.click());
  };
  try {
    await act(async () => root.render(createElement(OrganizationFolder, { context })));
    expect(host.textContent).toContain("No chart yet");
    await press("Create position");
    const id = host.querySelector<HTMLInputElement>('input[aria-label="Position ID"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(id, "new-position");
      id.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Save position");
    expect(mockReadNote).not.toHaveBeenCalled();
    expect(mockWriteNote).toHaveBeenCalledWith({
      workspaceId: context.id,
      path: "organization/positions/new-position/about.md",
      text: '---\nid: "new-position"\nkind: "human"\n---\n',
    });
  } finally {
    act(() => root.unmount());
    globalThis.fetch = fetchOriginal;
  }
});

test("position inbox loads only on request and identifies the source thread", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const original = globalThis.fetch;
  const calls: unknown[] = [];
  globalThis.fetch = async (_url, init) => {
    calls.push(JSON.parse(String(init?.body)));
    return response(200,{chart,version:3,inbox:{threads:[{path:"areas/example/mail/a.md",from:"alex",thread:"t_demo",open:true,at:1}],more:false}});
  };
  try {
    const show = (canRead:boolean) => act(async () => root.render(createElement(PositionInbox, {workspaceId:context.id,slug:context.slug,position:"new-seat",version:3,canRead})));
    await show(false);
    expect(host.textContent).toContain("role:new-seat");
    expect(host.textContent).not.toContain("Open inbox");
    await show(true);
    expect(calls).toHaveLength(0);
    await act(async()=>host.querySelector<HTMLElement>('[role="button"]')?.click());
    expect(calls).toEqual([{workspaceId:context.id,action:"chart",position:"new-seat",offset:0}]);
    expect(host.textContent).toContain("t_demo");
    await show(false);
    expect(host.textContent).not.toContain("t_demo");
  } finally {
    globalThis.fetch=original;
    act(()=>root.unmount());
  }
});
