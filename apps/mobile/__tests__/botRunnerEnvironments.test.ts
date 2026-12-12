/**
 * @jest-environment jsdom
 */

/**
 * A CLOUDFLARE BOT'S ENVIRONMENT, KEPT WORKSPACE AND HEALTH, AS THE FIXED MOCKS DRAW THEM.
 *
 * `projects/bot-runner` (SUPA-208), the environments mocks after their UI review: the Environment row picks one of the
 * person's environments or No environment; the Workspace row says whether its files carry over and Start fresh next
 * run acts at once with an Undo line, the reset going only once Undo can no longer take it back; the health line in
 * the panel's health block says Needs you, why, and the one fix for its cause; the Bots page lists environments, and
 * their editor says each mistake under its field without disabling Save.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../features/design/clipboard", () => ({ writeClipboard: async () => true }));
jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
// The URL's query as the console reads it: a link's `?environment=` (bot_run's secret-link).
let mockQuery: Record<string, string> = {};
jest.mock("expo-router", () => ({ useGlobalSearchParams: () => mockQuery }));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No gateway in a test");
  },
}));

import { parseEnvironment } from "@context/shared/src/botEnvironment.cjs";
import { canonicalHrefFor } from "../features/console/noteLink";
import { checkForm, EMPTY_FORM, environmentsIn, formOf, noteOf, summaryWords } from "../features/console/files/folderPage/areas/environments";
import { healthLine, workspaceWords } from "../features/console/files/folderPage/areas/runHealth";
import { botRunIOOver, runStatusOf } from "../features/console/files/folderPage/areas/useBotRunIO";
import { UNDO_MS } from "../features/console/files/folderPage/areas/useBotRun";
import type { ListNote } from "../features/console/files/listBlock/model";
import { CARD, fakeIO, page, panel, status } from "./botRunner/fixtures";
import { all, one, press, strip, type } from "./projectPage/fixtures";

afterEach(() => {
  jest.useRealTimers();
  mockQuery = {};
});

const HOUR = 3_600_000;
/** `type` for a multi-line field, which react-native-web draws as a textarea. */
const typeArea = async (area: HTMLElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, value);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const later = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await act(async () => {
    await Promise.resolve();
  });
};

describe("the gateway's workspace", () => {
  test("status reads whether the workspace is kept, and reset posts its op", async () => {
    const kept = runStatusOf({ on: true, run: { state: "idle", workspace: { kept: true, at: 1_700_000_000_000 } }, key: {} });
    expect(kept?.on === true && kept.run.workspace).toEqual({ kept: true, at: 1_700_000_000_000 });
    const older = runStatusOf({ on: true, run: { state: "idle" }, key: {} });
    expect(older?.on === true && older.run.workspace).toEqual({ kept: false, at: null });
    const bodies: unknown[] = [];
    const io = botRunIOOver(async (body) => (bodies.push(body), { status: 200, body: { ok: true, dropped: true } }));
    expect(await io.reset("steve-jobs")).toEqual({ dropped: true });
    expect(bodies).toEqual([{ op: "reset", bot: "steve-jobs" }]);
  });

  test("the row's words: kept since its last run, fresh next run, or nothing kept", () => {
    const now = Date.parse("2026-12-12T15:00:00Z");
    expect(workspaceWords({ kept: true, at: now - 2 * HOUR }, false, now)).toBe("Kept · last run 2 hr ago");
    expect(workspaceWords({ kept: true, at: now - 2 * HOUR }, true, now)).toBe("Fresh next run");
    expect(workspaceWords({ kept: false, at: null }, false, now)).toBe("Nothing kept");
  });
});

describe("Start fresh next run", () => {
  test("acts at once with an Undo line, and the reset goes once Undo can no longer take it back", async () => {
    const io = fakeIO(status("idle", 0));
    const { container } = await panel({ run: io });
    expect(strip(one("bot-run-value-workspace", container).textContent)).toBe("Kept · last run 2 hr ago");
    await press(one("bot-run-row-workspace", container));
    expect(strip(one("bot-run-editor-workspace", container).textContent)).toContain("Its files, installs and checkouts carry over to the next run.");
    // No Keep / Start fresh choice and no Save: one quiet button that acts.
    expect(all("bot-run-workspace-save", container)).toHaveLength(0);
    jest.useFakeTimers();
    await press(one("bot-run-workspace-fresh", container));
    expect(strip(one("bot-run-value-workspace", container).textContent)).toBe("Fresh next run");
    expect(strip(one("bot-run-workspace-undo", container).textContent)).toBe("Next run starts freshUndo");
    expect(io.calls.filter(([op]) => op === "reset")).toEqual([]);
    await later(UNDO_MS);
    expect(io.calls.filter(([op]) => op === "reset")).toEqual([["reset", "steve-jobs"]]);
    expect(all("bot-run-workspace-undo", container)).toHaveLength(0);
    expect(strip(one("bot-run-value-workspace", container).textContent)).toBe("Fresh next run");
  });

  test("Undo inside the window means the reset never goes", async () => {
    const io = fakeIO(status("idle", 0));
    const { container } = await panel({ run: io });
    await press(one("bot-run-row-workspace", container));
    jest.useFakeTimers();
    await press(one("bot-run-workspace-fresh", container));
    await press(one("bot-run-workspace-undo-undo", container));
    expect(strip(one("bot-run-value-workspace", container).textContent)).toBe("Kept · last run 2 hr ago");
    await later(UNDO_MS * 2);
    expect(io.calls.filter(([op]) => op === "reset")).toEqual([]);
  });
});

describe("the health line's fix, per cause", () => {
  const sick = (why: string, words: string) => fakeIO(status("idle", 0, { ok: false, why, words }));

  test("each cause reads in a few words with its one fix", () => {
    expect(healthLine({ ok: true })).toBeNull();
    expect(healthLine({ ok: false, why: "no sign-in", words: "x" })).toEqual({ reason: "No model sign-in", fix: "reconnect" });
    expect(healthLine({ ok: false, why: "no access", words: "x" })).toEqual({ reason: "Context couldn't sign it in", fix: "keys" });
    expect(healthLine({ ok: false, why: "failing", words: "Its last 4 runs failed, the last with: exit 1." })).toEqual({ reason: "Last 4 runs failed", fix: "last-run" });
    expect(healthLine({ ok: false, why: "stuck", words: "Its mail has waited 40 minutes and no run has started." })).toEqual({ reason: "Mail waiting 40 min", fix: "fresh" });
    expect(healthLine({ ok: false, why: "unknown", words: "It needs a look." })).toEqual({ reason: "It needs a look.", fix: null });
  });

  test("Reconnect opens Billing's sign-in; Check keys opens Keys", async () => {
    const signIn = await panel({ run: sick("no sign-in", "x") });
    expect(strip(one("bot-run-health-fix", signIn.container).textContent)).toBe("Reconnect");
    await press(one("bot-run-health-fix", signIn.container));
    expect(all("bot-run-editor-billing", signIn.container)).toHaveLength(1);
    const access = await panel({ run: sick("no access", "x") });
    expect(strip(one("bot-run-health-fix", access.container).textContent)).toBe("Check keys");
    await press(one("bot-run-health-fix", access.container));
    expect(all("bot-run-editor-keys", access.container)).toHaveLength(1);
  });

  test("Open last run opens its newest transcript", async () => {
    const opened: string[] = [];
    const runs = ["2026-12-12T09-00-00Z", "2026-12-12T11-30-00Z"].map((at) => ({ path: `bots/steve-jobs/sessions/${at}.md`, properties: {} }));
    const { container } = await panel({ run: sick("failing", "Its last 3 runs failed."), notes: runs, open: (path) => opened.push(path) });
    expect(strip(one("bot-run-health", container).textContent)).toBe("Needs you · Last 3 runs failed · Open last run");
    await press(one("bot-run-health-fix", container));
    expect(opened).toEqual(["bots/steve-jobs/sessions/2026-12-12T11-30-00Z.md"]);
  });

  test("a stuck bot's Start fresh next run resets its workspace, with the Undo line where the fix was", async () => {
    const io = sick("stuck", "Its mail has waited 40 minutes and no run has started.");
    const { container } = await panel({ run: io });
    expect(strip(one("bot-run-health", container).textContent)).toBe("Needs you · Mail waiting 40 min · Start fresh next run");
    jest.useFakeTimers();
    await press(one("bot-run-health-fix", container));
    expect(all("bot-run-health-fix", container)).toHaveLength(0);
    expect(strip(one("bot-run-health-undo", container).textContent)).toBe("Next run starts freshUndo");
    await later(UNDO_MS);
    expect(io.calls.filter(([op]) => op === "reset")).toEqual([["reset", "steve-jobs"]]);
  });
});

describe("environments", () => {
  const WEB = { path: "bots/environments/web-app.md", properties: { network: "allowlist", hosts: ["registry.npmjs.org"], repos: ["example-org/web", "example-org/shared"] } };

  test("the list says each one's network, repos and secrets, and which bots use it; none says so", async () => {
    const io = fakeIO(status("idle", 0));
    const container = await page(io, { props: { ...CARD, environment: "web-app" }, notes: [WEB] });
    expect(strip(one("bots-environment-summary-web-app", container).textContent)).toBe("Only these hosts · 2 repos · 1 secret");
    expect(strip(one("bots-environment-web-app", container).textContent)).toContain("Used by Steve Jobs");
    const empty = await page(fakeIO(status("idle", 0)));
    expect(strip(one("bots-environments-empty", empty).textContent)).toBe("No environments yet.");
    expect(summaryWords({ name: "research", path: "", network: "full", hosts: [], repos: [] })).toBe("Any host");
  });

  test("the editor says each mistake under its field, keeps Save pressable, and moves to the first one", async () => {
    const created: Array<[string, string]> = [];
    const container = await page(fakeIO(status("idle", 0)), { notes: [WEB], create: async (path, text) => created.push([path, text]) });
    await press(one("bots-environment-new", container));
    await type(one("env-name", container), "Web app");
    await press(one("env-network-allowlist", container).firstElementChild as HTMLElement);
    await typeArea(one("env-hosts", container), "registry.npmjs.org\napi example.com");
    await typeArea(one("env-variables", container), "NODE_ENV=production\nLOG_LEVEL");
    await press(one("env-save", container));
    const text = strip(one("env-panel", container).textContent);
    expect(text).toContain("You already have an environment called Web app.");
    expect(text).toContain('"api example.com" isn\'t a host. Remove the space.');
    expect(text).toContain("Line 2 needs KEY=value.");
    expect(strip(one("env-variables-help", container).textContent)).toBe("Bots can read these. Put API keys in Network secrets.");
    expect(one("env-save", container).getAttribute("aria-disabled")).not.toBe("true");
    expect(document.activeElement).toBe(one("env-name", container));
    expect(created).toEqual([]);

    await type(one("env-name", container), "Docs site");
    await typeArea(one("env-hosts", container), "registry.npmjs.org");
    await typeArea(one("env-variables", container), "NODE_ENV=production");
    await press(one("env-save", container));
    expect(created.map(([path]) => path)).toEqual(["bots/environments/docs-site.md"]);
    expect(parseEnvironment(created[0]![1], "docs-site")).toEqual({ environment: { name: "docs-site", network: "allowlist", hosts: ["registry.npmjs.org"], repos: [], setup: "", variables: { NODE_ENV: "production" } } });
  });

  test("the bot's Environment list counts each one's secrets, as the page's list does", async () => {
    const { container } = await panel({ run: fakeIO(status("idle", 0)), props: { ...CARD, environment: "web-app" }, notes: [WEB] });
    await press(one("bot-run-row-environment", container));
    expect(strip(one("bot-run-editor-environment", container).textContent)).toContain("Only these hosts · 2 repos · 1 secret");
  });

  test("the most used environment is listed first, then by name", () => {
    const notes: ListNote[] = [
      { path: "bots/a/about.md", properties: { environment: "web-app" } },
      { path: "bots/environments/research.md", properties: { network: "full" } },
      { path: "bots/environments/web-app.md", properties: {} },
      { path: "bots/environments/docs.md", properties: {} },
    ];
    expect(environmentsIn("bots/environments", notes).map((each) => each.name)).toEqual(["web-app", "docs", "research"]);
  });

  test("the note it writes reads back as the same environment", () => {
    const form = { ...EMPTY_FORM, title: "Web app", network: "allowlist" as const, hosts: "registry.npmjs.org\n*.pypi.org", setup: "pnpm install\npnpm build", variables: "NODE_ENV=production", repos: ["example-org/web"] };
    expect(checkForm(form, [])).toEqual({});
    expect(formOf("web-app", noteOf(form))).toEqual(form);
    expect(checkForm({ ...form, variables: "API_TOKEN=abcdefghijklmnopqrstuvwxyz123456" }, []).variables).toBe("Line 1 looks like a secret. Put it in Network secrets.");
  });
});

describe("a saved environment, opened", () => {
  const TEXT = '---\nnetwork: allowlist\nhosts: ["registry.npmjs.org", "api.example.com"]\nrepos: ["example-org/web"]\n---\n\n## Setup\n\n```bash\npnpm install\n```\n\n## Variables\n\n```\nNODE_ENV=production\n```\n';
  const WEB = { path: "bots/environments/web-app.md", properties: { network: "allowlist", hosts: ["registry.npmjs.org", "api.example.com"], repos: ["example-org/web"] } };

  test("the editor shows its hosts, setup, variables and repositories, read from its note", async () => {
    const container = await page(fakeIO(status("idle", 0)), { notes: [WEB], read: async (path) => (path === WEB.path ? { text: TEXT, encrypted: false } : null) });
    await press(one("bots-environment-web-app", container));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect((one("env-hosts", container) as HTMLTextAreaElement).value).toBe("registry.npmjs.org\napi.example.com");
    expect((one("env-setup", container) as HTMLTextAreaElement).value).toBe("pnpm install");
    expect((one("env-variables", container) as HTMLTextAreaElement).value).toBe("NODE_ENV=production");
    expect(all("env-repo-example-org/web", container)).toHaveLength(1);
  });

  test("a note that can't be read is never written over with empty boxes", async () => {
    const created: string[] = [];
    const container = await page(fakeIO(status("idle", 0)), { notes: [WEB], read: async () => Promise.reject(new Error("offline")), create: async (path) => created.push(path) });
    await press(one("bots-environment-web-app", container));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    await press(one("env-save", container));
    expect(strip(one("env-panel", container).textContent)).toContain("Its note couldn't be read, so nothing is saved.");
    expect(created).toEqual([]);
  });
});

describe("a secret link: the Bots page opened on an environment's Add secret form", () => {
  const WEB = { path: "bots/environments/web-app.md", properties: { network: "allowlist", hosts: ["registry.npmjs.org"] } };

  test("the link's environment rides to the console address, and a name that can't be one is dropped", () => {
    const address = { slug: "team", path: "bots" };
    expect(canonicalHrefFor(address, "web-app")).toBe("/console/@team?note=bots&environment=web-app");
    for (const bad of ["Web App", "../x", "web&note=x", "about", "", undefined, ["web-app", "x"]]) {
      expect(canonicalHrefFor(address, bad)).toBe("/console/@team?note=bots");
    }
  });

  test("the named environment opens with its secret form, the Value field focused, and no value in the address", async () => {
    mockQuery = { note: "bots", environment: "web-app" };
    const container = await page(fakeIO(status("idle", 0)), { notes: [WEB] });
    expect(all("env-panel", container)).toHaveLength(1);
    expect(all("env-secret-adding", container)).toHaveLength(1);
    expect(document.activeElement).toBe(one("env-secret-value", container));
    // Read once: closing it leaves the page, and the address still naming it doesn't open it again.
    await press(one("env-secret-cancel", container));
    await press(one("env-cancel", container));
    expect(all("env-panel", container)).toHaveLength(0);
    expect(all("bots-environment-web-app", container)).toHaveLength(1);
  });

  test("an environment the page doesn't hold just shows the page", async () => {
    mockQuery = { note: "bots", environment: "docs-site" };
    const container = await page(fakeIO(status("idle", 0)), { notes: [WEB] });
    expect(all("env-panel", container)).toHaveLength(0);
    expect(all("bots-environment-web-app", container)).toHaveLength(1);
    expect(all("areas-bots-view", container)).toHaveLength(1);
  });
});
