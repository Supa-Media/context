/**
 * @jest-environment jsdom
 */

/**
 * A lifecycle step nobody receives (SUPA-201, Steve Jobs, 2026-12-09): when an open step waits on a name that reaches
 * no inbox, the project's Status section says so under its track, "Step waits on X, who has no inbox", with the
 * waiting mark and no chip, from the Projects app's own read (`packages/projects/unreached.js`).
 *
 * Sabotage: drop the `currentSteps` filter in `noInboxLines` and "a step that moved on clears its warning" fails; drop
 * the `known` check in `readUnreached` and "rows with a step and a name" fails; render the lines for a not-started section and
 * "nothing for a project that has not started" fails.
 */
import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { STEPS_VERSIONS } from "@context/projects/tests/stepsVersions";
import { noInboxLines, parseLifecycle } from "@context/projects/screens/logic/lifecycle";
import { appReadOrigin, appReadSend } from "../../../features/console/files/folderPage/appHost/appReadSend";
import { askUnreached, readUnreached } from "../../../features/console/files/folderPage/appHost/unreachedSteps";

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
  test("rows with a step and a name, and null where it couldn't be looked up", () => {
    const steps = [{ step: "brief", name: " Grace " }, { step: "", name: "Bo" }, { step: "qa", name: 3 }, null];
    expect(readUnreached({ known: true, steps })).toEqual([{ step: "brief", name: "Grace" }]);
    expect(readUnreached({ known: true, steps: [] })).toEqual([]);
    expect(readUnreached({ known: false, steps: [] })).toBeNull();
    expect(readUnreached(null)).toBeNull();
  });

  test("the address is the open workspace's, on the gateway's own origin", () => {
    expect(appReadOrigin("https://mcp.example.com/mcp", "acme")).toBe("https://mcp.example.com/@acme");
    expect(appReadOrigin("https://mcp.example.com/mcp", "../x")).toBeNull();
    expect(appReadOrigin("not a url", "acme")).toBeNull();
  });

  test("asks with the workspace, the read and the sheet; a refusal is no answer", async () => {
    const sent: { url: string; body: unknown }[] = [];
    let status = 200;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) });
      return { status, json: async () => ({ known: true, steps: [{ step: "brief", name: "Grace" }] }) };
    }) as unknown as typeof fetch;
    const send = appReadSend({ origin: "https://mcp.example.com/@acme", workspaceId: "ws-a", token: async () => "t", fetchImpl });
    expect(await askUnreached(send, SHEET)).toEqual([{ step: "brief", name: "Grace" }]);
    expect(sent).toEqual([{ url: "https://mcp.example.com/@acme/files/app-action", body: { workspaceId: "ws-a", app: "projects", action: "unreached", args: { path: SHEET } } }]);
    status = 403;
    expect(await askUnreached(send, SHEET)).toBeNull();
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
