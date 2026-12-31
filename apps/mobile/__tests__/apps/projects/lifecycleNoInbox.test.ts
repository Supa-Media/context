/**
 * @jest-environment jsdom
 */

/**
 * A lifecycle step nobody receives (SUPA-201, Steve Jobs, 2026-12-09): when an open step waits on a name that reaches
 * no inbox, the project's Status section says so under its track, "Step waits on X, who has no inbox", with the
 * waiting mark and no chip, from the gateway's list (`/files/lifecycle-unknown`).
 *
 * Sabotage: drop the `currentSteps` filter in `noInboxLines` and "a step that moved on clears its warning" fails; drop
 * the path check in `readNoInbox` and "only the sheet asked for" fails; render the lines for a not-started section and
 * "nothing for a project that has not started" fails.
 */
import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { STEPS_VERSIONS } from "@context/projects/tests/stepsVersions";
import { noInboxLines, parseLifecycle } from "@context/projects/screens/logic/lifecycle";
import { askNoInbox, lifecycleUnknownUrl, readNoInbox } from "../../../features/console/files/folderPage/projects/lifecycleNoInbox";

let roots: Root[] = [];
afterEach(() => {
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
});

const HEAD = "id,step,type,owner,approvers,template,done when,prompt,state,by,at,link,approved";
const csv = (...rows: string[]) => parseLifecycle([HEAD, ...rows].join("\n"));
const SHEET = "projects/harbor/lifecycle.csv";

describe("the warning words", () => {
  test("one line per name an open step waits on, in step order, each name once", () => {
    const steps = csv(
      "code,Code complete,blocking,Ada,,,merged,,done,Ada,,,",
      'ux,UX review,verification,Ada,"Lint Bot",,85,,active,,,,',
      'qa,QA,verification,Ada,"Grace",,passes,,active,,,,',
      "live,Live,blocking,Ada,,,deployed,,waiting,,,,",
    );
    const lines = noInboxLines(steps, [
      { step: "qa", name: "Grace" },
      { step: "ux", name: "Lint Bot" },
      { step: "qa", name: "Grace" },
    ]);
    expect(lines).toEqual(["Step waits on Lint Bot, who has no inbox", "Step waits on Grace, who has no inbox"]);
  });

  test("a step that moved on clears its warning before the gateway catches up", () => {
    const steps = csv('brief,Write the brief,blocking,Ada,"Grace",,all,,done,Ada,,,Grace', "code,Code complete,blocking,Ada,,,merged,,active,,,,");
    expect(noInboxLines(steps, [{ step: "brief", name: "Grace" }])).toEqual([]);
  });
});

describe("the gateway's answer", () => {
  test("only the sheet asked for, rows with a step and a name", () => {
    const body = {
      served: true,
      unknown: [
        { path: SHEET, step: "brief", stepName: "Write the brief", name: " Grace " },
        { path: "projects/other/lifecycle.csv", step: "brief", name: "Lin" },
        { path: SHEET, step: "", name: "Bo" },
        { path: SHEET, step: "qa", name: 3 },
        null,
      ],
    };
    expect(readNoInbox(body, SHEET)).toEqual([{ step: "brief", name: "Grace" }]);
    expect(readNoInbox({ served: false }, SHEET)).toBeNull();
    expect(readNoInbox(null, SHEET)).toBeNull();
  });

  test("the address is the open workspace's, on the gateway's own origin", () => {
    expect(lifecycleUnknownUrl("https://mcp.example.com/mcp", "acme")).toBe("https://mcp.example.com/@acme/files/lifecycle-unknown");
    expect(lifecycleUnknownUrl("https://mcp.example.com/mcp", "../x")).toBeNull();
    expect(lifecycleUnknownUrl("not a url", "acme")).toBeNull();
  });

  test("asks with the workspace and the sheet, and reads the answer", async () => {
    const sent: unknown[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return { status: 200, json: async () => ({ served: true, unknown: [{ path: SHEET, step: "brief", name: "Grace" }] }) };
    }) as unknown as typeof fetch;
    const found = await askNoInbox({ url: "https://mcp.example.com/@acme/files/lifecycle-unknown", workspaceId: "ws-a", path: SHEET, token: async () => "t", fetchImpl });
    expect(found).toEqual([{ step: "brief", name: "Grace" }]);
    expect(sent).toEqual([{ workspaceId: "ws-a", path: SHEET }]);
  });
});

describe.each(STEPS_VERSIONS)("the steps, %s", (_version, LifecycleStatus) => {
  async function draw(props: Record<string, unknown>): Promise<HTMLElement> {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(createElement(LifecycleStatus, { me: [], onOpen: () => {}, ...props } as unknown as Parameters<typeof LifecycleStatus>[0]));
    });
    return container;
  }

  describe("the Status section", () => {
    const steps = csv('brief,Write the brief,blocking,Ada,"Bo; Grace",,all,,active,,,,Bo', "code,Code complete,blocking,Ada,,,merged,,waiting,,,,");

    test("says who the open step waits on that has no inbox, as words with no tinted box", async () => {
      const box = await draw({ steps, noInbox: [{ step: "brief", name: "Grace" }] });
      const line = box.querySelector('[data-testid="lifecycle-no-inbox"]') as HTMLElement | null;
      expect(line?.textContent).toBe("Step waits on Grace, who has no inbox");
      expect(getComputedStyle(line!).backgroundColor).toMatch(/^(|transparent|rgba\(0, 0, 0, 0\))$/);
      // Under the track, inside the section's one status line.
      expect(box.querySelector('[data-testid^="lifecycle-blocker"]')?.contains(line)).toBe(true);
    });

    test("nothing when every name reaches an inbox", async () => {
      const box = await draw({ steps });
      expect(box.querySelector('[data-testid="lifecycle-no-inbox"]')).toBeNull();
    });

    test("nothing for a project that has not started", async () => {
      const box = await draw({ steps, from: "projects/lifecycle.csv", noInbox: [{ step: "brief", name: "Grace" }] });
      expect(box.querySelector('[data-testid="lifecycle-no-inbox"]')).toBeNull();
    });
  });
});

describe("a parked step names nobody missed", () => {
  test("no no-inbox line for a parked step's names", () => {
    const steps = parseLifecycle(["id,step,type,owner,approvers,state,link", "brief,Write the brief,blocking,Grace,Lin,parked,Dec 14 review"].join("\n"));
    expect(noInboxLines(steps, [{ step: "brief", name: "Grace" }])).toEqual([]);
  });
});
