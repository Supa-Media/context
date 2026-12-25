/**
 * @jest-environment jsdom
 */

/**
 * A PERSON APPROVES A BOT'S LOGINS ON THEIR OWN COMPUTER, AND CAN TAKE IT BACK
 * (docs/decisions/app-and-console/computer-logins.md).
 *
 * The Logins row is there only once the gateway says so. It approves the version it showed, says what the approval does
 * not cover, and shows the changed one when the gateway refuses.
 */

import { describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../features/design/clipboard", () => ({ writeClipboard: async () => true }));
jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No gateway in a test");
  },
}));

import { loginsGiven, loginsLets, loginsStand, loginsWords } from "../features/console/files/folderPage/areas/BotLogins";
import { COMPUTER_LOGINS_NOTE, COMPUTER_NOTE, placeStatus, waitingReason } from "../features/console/files/folderPage/areas/botComputers";
import type { RunStatus } from "../features/console/files/folderPage/areas/runSetup";
import { botRunIOOver, type BotLogins, type BotRunIO, type Refused } from "../features/console/files/folderPage/areas/useBotRunIO";
import { CARD, fakeIO, panel, status } from "./botRunner/fixtures";
import { all, one, press, strip } from "./projectPage/fixtures";

const ON_COMPUTER = { ...CARD, runs_on: "computer", environment: "prod" };
const LOGINS: BotLogins = { version: "a".repeat(64), approved: false, changed: null, approvedAt: null, environment: "prod", hosts: ["api.anthropic.com", "api.example.org"] };
const WAITING = { ...status("idle", 0), place: { computer: null, waiting: { since: 1, reason: "loginApproval" } } } as RunStatus;

/** A gateway that keeps one approval; `now` is what its notes are at. */
function gateway(answer: BotLogins | null | Refused = LOGINS, run: RunStatus = status("idle", 0)) {
  const io = fakeIO(run);
  const state = { now: answer, approved: null as string | null };
  const logins: Pick<BotRunIO, "logins" | "loginsApprove" | "loginsWithdraw"> = {
    logins: async (bot) => {
      io.calls.push(["logins", bot]);
      return state.now === null || "error" in state.now ? state.now : { ...state.now, approved: state.now.approved || state.approved === state.now.version };
    },
    loginsApprove: async (bot, version) => {
      io.calls.push(["approve", bot, version]);
      if (state.now === null || "error" in state.now || state.now.version !== version) return { error: "It changed since you opened this." };
      state.approved = version;
      return { ok: true };
    },
    loginsWithdraw: async (bot) => {
      io.calls.push(["withdraw", bot]);
      state.approved = null;
      return { ok: true };
    },
  };
  return { state, run: { ...io, ...logins, computers: async () => [] } };
}
const row = (container: HTMLElement) => strip(one("bot-run-value-logins", container).textContent);
const asked = (io: { calls: unknown[][] }, what: string) => io.calls.filter(([name]) => name === what);

describe("the Logins row", () => {
  test("is not drawn while it is off, on a gateway without it, in the cloud, or for somebody else", async () => {
    const off = await panel({ run: gateway(null).run, props: ON_COMPUTER });
    expect(all("bot-run-row-logins", off.container)).toHaveLength(0);
    expect(all("bot-run-row-environment", off.container)).toHaveLength(0);
    expect(strip(one("bot-run-computer-note", off.container).textContent)).toBe(COMPUTER_NOTE);
    const older = await panel({ run: { ...fakeIO(status("idle", 0)), computers: async () => [] }, props: ON_COMPUTER });
    expect(all("bot-run-row-logins", older.container)).toHaveLength(0);
    const cloud = gateway();
    await panel({ run: cloud.run, props: { ...CARD, environment: "prod" } });
    const theirs = gateway();
    await panel({ run: theirs.run, props: ON_COMPUTER, me: "@ade" });
    expect([...asked(cloud.run, "logins"), ...asked(theirs.run, "logins")]).toEqual([]);
  });

  test("says what the runs may use and what isn't covered, approves the version shown, and takes it back", async () => {
    const opened: string[] = [];
    const { run } = gateway();
    const { container } = await panel({ run, props: ON_COMPUTER, open: (path) => opened.push(path) });
    expect(row(container)).toBe("Needs your approval");
    expect(strip(one("bot-run-value-environment", container).textContent)).toBe("Prod");
    expect(strip(one("bot-run-computer-note", container).textContent)).toBe(COMPUTER_LOGINS_NOTE);
    await press(one("bot-run-row-logins", container));
    expect(strip(one("bot-run-logins-given", container).textContent)).toContain("Claude and api.example.org");
    const uncovered = strip(one("bot-run-logins-not-covered", container).textContent);
    for (const word of ["MEMORY.md", "mail"]) expect(uncovered).toContain(word);
    await press(one("bot-run-logins-card", container));
    await press(one("bot-run-logins-environment", container));
    expect(opened).toEqual(["bots/steve-jobs/about.md", "bots/environments/prod.md"]);

    const before = asked(run, "status").length;
    await press(one("bot-run-logins-approve", container));
    expect(asked(run, "approve")).toEqual([["approve", "steve-jobs", LOGINS.version]]);
    expect(row(container)).toBe("Approved");
    // What it waits for may have changed, so the panel's status is read again at once.
    expect(asked(run, "status").length).toBe(before + 1);
    expect(all("bot-run-logins-approve", container)).toHaveLength(0);
    await press(one("bot-run-logins-withdraw", container));
    expect(asked(run, "withdraw")).toHaveLength(1);
    expect(row(container)).toBe("Needs your approval");
  });

  test("a note that changed after it was shown is refused, and the new version is what is approved next", async () => {
    const { run, state } = gateway();
    const { container } = await panel({ run, props: ON_COMPUTER });
    await press(one("bot-run-row-logins", container));
    state.now = { ...LOGINS, version: "b".repeat(64), changed: "card", approvedAt: Date.now() };
    await press(one("bot-run-logins-approve", container));
    expect(strip(one("bot-run-logins-problem", container).textContent)).toBe("It changed since you opened this.");
    expect(row(container)).toBe("Changed, needs your approval");
    await press(one("bot-run-logins-approve", container));
    expect(asked(run, "approve").map(([, , version]) => version)).toEqual([LOGINS.version, "b".repeat(64)]);
    expect(row(container)).toBe("Approved");
  });

  test("is open again when its person comes back from reading one of its notes, once", async () => {
    const { run } = gateway();
    const first = await panel({ run, props: ON_COMPUTER, open: () => undefined });
    await press(one("bot-run-row-logins", first.container));
    await press(one("bot-run-logins-card", first.container));
    const back = await panel({ run, props: ON_COMPUTER });
    expect(all("bot-run-logins-approve", back.container)).toHaveLength(1);
    const later = await panel({ run, props: ON_COMPUTER });
    expect(all("bot-run-logins-approve", later.container)).toHaveLength(0);
  });

  test("one that couldn't be read says so, approves nothing, and can be tried again", async () => {
    const { run, state } = gateway({ error: "This couldn't be checked just now." });
    const { container } = await panel({ run, props: ON_COMPUTER });
    expect(row(container)).toBe("Couldn't be checked");
    await press(one("bot-run-row-logins", container));
    expect(all("bot-run-logins-approve", container)).toHaveLength(0);
    state.now = LOGINS;
    await press(one("bot-run-logins-again", container));
    expect(all("bot-run-logins-approve", container)).toHaveLength(1);
  });

  test("a bot waiting for the approval says so, and its fix opens the row", async () => {
    const { container } = await panel({ run: gateway(LOGINS, WAITING).run, props: ON_COMPUTER });
    expect(strip(one("bot-panel-place", container).textContent)).toBe("Waiting for your approval");
    expect(all("bot-run-logins", container)).toHaveLength(0);
    await press(one("bot-panel-approve-logins", container));
    expect(all("bot-run-logins-approve", container)).toHaveLength(1);
  });
});

test("the words for what it waits for, and for what it may use", () => {
  const fallback = waitingReason(undefined);
  for (const reason of ["loginApproval", "otherEnvironment", "runnerTooOld"]) expect(waitingReason(reason)).not.toBe(fallback);
  expect(placeStatus({ computer: null, waiting: { since: 0, reason: "loginApproval" } }, false)?.short).toBe("Waiting");
  // Nothing is said until it is known.
  expect(loginsWords({ status: undefined, problem: null })).toBeNull();
  expect(loginsLets("Ledger", "prod")).toBe("Lets Ledger run on your computer with its card and the Prod environment as they are now, setup script included.");
  expect(loginsLets("Ledger", null)).toBe("Lets Ledger run on your computer with its card as it is now.");
  expect(loginsGiven({ hosts: [] })).toBe("No logins are saved for it yet.");
  // Every website is named, and that a run may do there whatever the login allows.
  expect(loginsGiven({ hosts: ["api.anthropic.com", "a.example", "b.example", "c.example"] })).toBe("It can use your saved logins for Claude, a.example, b.example and c.example, for anything they allow. The logins stay in Context.");
});

test("where the approval stands names the note that changed and when the yes was given", () => {
  const approvedAt = Date.UTC(2026, 11, 25, 19, 15);
  const stand = (approved: boolean, changed: BotLogins["changed"], at: number | null = approvedAt) => loginsStand({ approved, changed, approvedAt: at }, "America/New_York");
  expect(stand(false, null, null)).toBe("Any change to either note needs your approval again.");
  expect(stand(false, "card")).toBe("Its card changed since you approved it on Dec 25 at 2:15 PM. It won't start there until you approve it again.");
  expect(stand(false, "environment")).toContain("Its environment changed since");
  expect(stand(false, "both")).toContain("Its card and environment changed since");
  expect(stand(true, null)).toBe("Approved Dec 25 at 2:15 PM. If you take it back, it can't start there, and a run going now loses its logins.");
});

test("the gateway's answers: off is no row, and anything unclear is a problem and never an approval", async () => {
  const over = (answer: { status: number; body: unknown } | null) => botRunIOOver(async () => answer);
  expect(await over({ status: 200, body: { on: false } }).logins!("b")).toBeNull();
  expect(await over({ status: 400, body: {} }).logins!("b")).toBeNull();
  for (const answer of [null, { status: 500, body: {} }, { status: 200, body: { on: true } }]) expect(await over(answer).logins!("b")).toHaveProperty("error");
  expect(await over({ status: 200, body: { on: true, version: "v", approved: "yes" } }).logins!("b")).toEqual({ version: "v", approved: false, changed: null, approvedAt: null, environment: null, hosts: [] });
  expect(await over({ status: 409, body: { message: "Look at it again." } }).loginsApprove!("b", "v")).toEqual({ error: "Look at it again." });
  expect(await over({ status: 200, body: {} }).loginsWithdraw!("b")).toHaveProperty("error");
});
