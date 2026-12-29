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

import { loginsGithub, loginsGiven, loginsLets, loginsLetsAll, loginsStand, loginsWords } from "../features/console/files/folderPage/areas/BotLogins";
import { theEnvironment, titleOf } from "../features/console/files/folderPage/areas/environments";
import { COMPUTER_NOTE, placeStatus, waitingReason } from "../features/console/files/folderPage/areas/botComputers";
import type { RunStatus } from "../features/console/files/folderPage/areas/runSetup";
import { botRunIOOver, type BotLogins, type BotRunIO, type Refused } from "../features/console/files/folderPage/areas/useBotRunIO";
import { CARD, fakeIO, panel, status } from "./botRunner/fixtures";
import { all, one, press, strip } from "./projectPage/fixtures";

const ON_COMPUTER = { ...CARD, runs_on: "computer", environment: "prod" };
const LOGINS: BotLogins = { version: "a".repeat(64), approved: false, changed: null, approvedAt: null, environment: "prod", hosts: ["api.anthropic.com", "api.example.org"], repos: [] };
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

  describe("before its answer", () => {
    const never = () => new Promise<never>(() => undefined);
    const slow = (run?: RunStatus) => ({ ...gateway(LOGINS, run).run, logins: never });
    const failing = (run?: RunStatus) => gateway({ error: "Check your connection, then try again." }, run).run;
    /** The last answer this person had, for another bot of theirs. */
    const before = (answer: BotLogins | null, me?: string) => panel({ run: gateway(answer).run, props: me === undefined ? ON_COMPUTER : { ...ON_COMPUTER, belongs_to: me }, ...(me === undefined ? {} : { me }) });
    const drawn = (container: HTMLElement) => all("bot-run-row-logins", container).length;

    test("both rows are there at once where it is expected, with nothing said in Logins", async () => {
      await before(null);
      const waits = await panel({ run: slow(WAITING), props: ON_COMPUTER });
      await before(LOGINS);
      const next = await panel({ run: slow(), props: ON_COMPUTER });
      for (const { container } of [waits, next]) {
        expect(drawn(container)).toBe(1);
        expect(all("bot-run-row-environment", container)).toHaveLength(1);
        expect(all("bot-run-value-logins", container)).toHaveLength(0);
        expect(all("bot-run-computer-note", container)).toHaveLength(0);
      }
      await press(one("bot-panel-approve-logins", waits.container));
      expect(strip(one("bot-run-logins", waits.container).textContent)).toContain("Checking");
      expect(all("bot-run-logins-approve", waits.container)).toHaveLength(0);
    });

    test("a cloud bot or a colleague's draws none after a bot that has it", async () => {
      await before(LOGINS);
      const cloud = await panel({ run: slow(), props: { ...CARD, environment: "prod" } });
      const theirs = await panel({ run: slow(), props: ON_COMPUTER, me: "@ade" });
      expect([drawn(cloud.container), drawn(theirs.container)]).toEqual([0, 0]);
    });

    test("one person's answer never draws it for the next to sign in", async () => {
      await before(LOGINS);
      const other = await panel({ run: slow(), props: { ...ON_COMPUTER, belongs_to: "@ade" }, me: "@ade" });
      // Theirs, on a computer and asked for: only whose answer it was keeps the row away.
      expect(all("bot-run-row-computer", other.container)).toHaveLength(1);
      expect(drawn(other.container)).toBe(0);
    });

    test("an answer that it is off clears it, and then neither line is said until the next answer", async () => {
      await before(LOGINS);
      await before(null);
      const { container } = await panel({ run: slow(), props: ON_COMPUTER });
      expect(drawn(container)).toBe(0);
      expect(all("bot-run-computer-note", container)).toHaveLength(0);
    });

    test("a failed check draws it only where it is expected", async () => {
      await before(null);
      expect(drawn((await panel({ run: failing(), props: ON_COMPUTER })).container)).toBe(0);
      expect(row((await panel({ run: failing(WAITING), props: ON_COMPUTER })).container)).toBe("Couldn't be checked");
      await before(LOGINS);
      expect(row((await panel({ run: failing(), props: ON_COMPUTER })).container)).toBe("Couldn't be checked");
    });
  });

  test("says what the runs may use and what isn't covered, approves the version shown, and takes it back", async () => {
    const opened: string[] = [];
    const { run } = gateway();
    const { container } = await panel({ run, props: ON_COMPUTER, open: (path) => opened.push(path) });
    expect(row(container)).toBe("Needs your approval");
    expect(strip(one("bot-run-value-environment", container).textContent)).toBe("Prod");
    // The row says where the logins stay, so the line about a computer's own sign-in isn't there beside it.
    expect(all("bot-run-computer-note", container)).toHaveLength(0);
    await press(one("bot-run-row-logins", container));
    expect(strip(one("bot-run-logins-given", container).textContent)).toContain("Claude and api.example.org");
    const uncovered = strip(one("bot-run-logins-not-covered", container).textContent);
    for (const word of ["MEMORY.md", "mail", "other notes beside its card"]) expect(uncovered).toContain(word);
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
    const { run, state } = gateway({ error: "This couldn't be checked just now." }, WAITING);
    const { container } = await panel({ run, props: ON_COMPUTER });
    expect(row(container)).toBe("Couldn't be checked");
    await press(one("bot-run-row-logins", container));
    expect(all("bot-run-logins-approve", container)).toHaveLength(0);
    state.now = LOGINS;
    await press(one("bot-run-logins-again", container));
    expect(all("bot-run-logins-approve", container)).toHaveLength(1);
  });

  test("a bot on Tex's system that answers on a computer has the row, and is approved there", async () => {
    const TEX = { ...ON_COMPUTER, system: "tex", harness: "codex", computer: "srv-1" };
    for (const only_my_computers of ["on", "off"]) {
      const { run } = gateway();
      const { container } = await panel({ run, props: { ...TEX, only_my_computers } });
      expect(row(container)).toBe("Needs your approval");
      expect(all("bot-run-row-environment", container)).toHaveLength(1);
      await press(one("bot-run-row-logins", container));
      await press(one("bot-run-logins-approve", container));
      expect(asked(run, "approve")).toEqual([["approve", "steve-jobs", LOGINS.version]]);
      expect(row(container)).toBe("Approved");
    }
    const cloud = gateway();
    await panel({ run: cloud.run, props: { ...TEX, runs_on: "cloudflare" } });
    const theirs = gateway();
    const other = await panel({ run: theirs.run, props: TEX, me: "@ade" });
    expect(all("bot-run-row-logins", other.container)).toHaveLength(0);
    expect([...asked(cloud.run, "logins"), ...asked(theirs.run, "logins")]).toEqual([]);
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
  expect(loginsLets("Ledger", null, true)).toBe("Lets Ledger run on the server its card names with its card as it is now. That server is somebody else's. Whoever runs it could read what Ledger writes there and its conversation, kept for up to a week, and use its logins while it works.");
  expect(loginsGiven({ hosts: [], environment: null })).toBe("No logins are saved for it yet.");
  expect(loginsGiven({ hosts: [], environment: "prod" })).toBe("No logins are saved for this environment yet. It can use any you save later, without asking you again.");
  // Every website is named, that one saved later counts too, and that a run may do there whatever the login allows.
  expect(loginsGiven({ hosts: ["api.anthropic.com", "a.example", "b.example", "c.example"], environment: "prod" })).toBe("It can use your saved logins for Claude, a.example, b.example and c.example, and any you save for this environment later, and do anything there that those logins allow. The logins stay in Context and are never sent to the computer.");
});

test("GitHub is said apart from the saved logins, with every repository by name", () => {
  const repos = ["acme/site", "acme/app"];
  expect(loginsGithub({ hosts: ["github.com", "api.github.com", "a.example"], repos })).toBe(
    "On GitHub it uses Context's access, not a login of yours, and only in the repositories below. It can read and change their code and releases, open and merge their pull requests, and change, start and stop their workflows. A workflow can use the secrets saved in its repository. If you're signed in to GitHub on this computer yourself, or have an SSH key for it there, the bot could still use that.",
  );
  // Access that comes later needs a new yes, so none of what it would allow is said yet.
  expect(loginsGithub({ hosts: ["a.example"], repos })).toBe("Context has no GitHub access for it yet, so it can use any GitHub sign-in or SSH key this computer has. If that changes, you'll be asked again first.");
  expect(loginsGithub({ hosts: [], repos: [] })).toBe("Context gives it no GitHub access, because no repositories are listed for it. It can still use any GitHub sign-in or SSH key this computer has.");
  expect(loginsGiven({ hosts: ["github.com", "api.github.com", "a.example"], environment: "prod" })).toContain("your saved logins for a.example, and any");
  expect(loginsGiven({ hosts: ["github.com", "api.github.com"], environment: "prod" })).toContain("No logins are saved");
});

test("where the approval stands names the note that changed and when the yes was given", () => {
  const approvedAt = Date.UTC(2026, 11, 25, 19, 15);
  const stand = (approved: boolean, changed: BotLogins["changed"], at: number | null = approvedAt, environment: string | null = "prod", hosts: string[] = []) => loginsStand({ approved, changed, approvedAt: at, environment, hosts, repos: ["acme/site"] }, "America/New_York");
  expect(stand(false, null, null)).toBe("Any change to its card or its environment note needs your approval again before it next starts there.");
  expect(stand(false, null, null, null)).toBe("Any change to its card needs your approval again before it next starts there.");
  expect(stand(false, "card")).toBe("Its card changed since you approved it on Dec 25 at 2:15 PM. It won't start there until you approve it again.");
  expect(stand(false, "environment")).toContain("Its environment changed since");
  expect(stand(false, "both")).toContain("Its card and environment changed since");
  expect(stand(true, null)).toBe("Approved Dec 25 at 2:15 PM. If you take it back, it can't start there, and a run going now loses its logins.");
  expect(stand(true, null, approvedAt, "prod", ["github.com"])).toContain("a run going now loses its logins and the GitHub access Context gives it.");
  expect(stand(false, "github")).toContain("Context's GitHub access for it changed since");
});

test("every repository is listed where Context has GitHub access, and none is where it has not", async () => {
  const repos = ["acme/site", "acme/app"];
  for (const [hosts, listed] of [[["github.com", "api.github.com"], true], [[], false]] as const) {
    const { container } = await panel({ run: gateway({ ...LOGINS, hosts, repos }).run, props: ON_COMPUTER });
    await press(one("bot-run-row-logins", container));
    const text = strip(one("bot-run-logins", container).textContent);
    for (const repo of repos) expect(text.includes(repo)).toBe(listed);
  }
});

test("the gateway's answers: off is no row, and anything unclear is a problem and never an approval", async () => {
  const over = (answer: { status: number; body: unknown } | null) => botRunIOOver(async () => answer);
  expect(await over({ status: 200, body: { on: false } }).logins!("b")).toBeNull();
  expect(await over({ status: 400, body: {} }).logins!("b")).toBeNull();
  for (const answer of [null, { status: 500, body: {} }, { status: 200, body: { on: true } }]) expect(await over(answer).logins!("b")).toHaveProperty("error");
  expect(await over({ status: 200, body: { on: true, version: "v", approved: "yes" } }).logins!("b")).toEqual({ version: "v", approved: false, changed: null, approvedAt: null, environment: null, hosts: [], repos: [] });
  expect(await over({ status: 409, body: { message: "Look at it again." } }).loginsApprove!("b", "v")).toEqual({ error: "Look at it again." });
  expect(await over({ status: 200, body: {} }).loginsWithdraw!("b")).toHaveProperty("error");
});

test("one bot can keep approval across instruction edits by the owner's bots and connected AIs", async () => {
  const retained = { ...LOGINS, approved: true, keepInstructions: true };
  const read = (body: unknown) => botRunIOOver(async () => ({ status: 200, body })).logins!("b");
  expect(await read(retained)).toEqual(retained);
  expect(await read({ ...retained, approved: false })).not.toHaveProperty("keepInstructions");
  expect(await read({ ...retained, keepInstructions: "yes" })).not.toHaveProperty("keepInstructions");
  const { container } = await panel({ run: gateway(retained).run, props: ON_COMPUTER });
  await press(one("bot-run-row-logins", container));
  const words = strip(one("bot-run-logins-lets", container).textContent);
  expect(words).toContain("Your bots and connected AIs can edit its instructions without asking again");
  expect(words).toContain("settings or environment need your approval again");
  expect(all("bot-run-logins-withdraw", container)).toHaveLength(1);
});

describe("one approval for all of a person's bots, on their own server", () => {
  const EVERY: BotLogins = { ...LOGINS, all: true };
  test("says it covers every bot, what is given up, and approves from the button that says so", async () => {
    const { run } = gateway(EVERY);
    const { container } = await panel({ run, props: ON_COMPUTER });
    await press(one("bot-run-row-logins", container));
    const lets = strip(one("bot-run-logins-lets", container).textContent);
    expect(lets).toBe(loginsLetsAll("prod"));
    const given = strip(one("bot-run-logins", container).textContent);
    for (const words of ["They can use your saved logins", "Context gives them no GitHub access", "steer them"]) expect(given).toContain(words);
    for (const words of ["all your bots that use the Prod environment", "any you add later", "without asking you again"]) expect(lets).toContain(words);
    expect(strip(one("bot-run-logins-stand", container).textContent)).toContain("a change to a bot's card that somebody else or Tex makes, or that you make in the app");
    expect(strip(one("bot-run-logins-approve", container).textContent)).toBe("Approve all my bots");
    await press(one("bot-run-logins-approve", container));
    expect(asked(run as never, "approve")).toEqual([["approve", expect.any(String), EVERY.version]]);
  });

  test("a card somebody else changed is asked about for that bot alone", async () => {
    const { container } = await panel({ run: gateway({ ...EVERY, changed: "others", byAll: true, backAll: true }).run, props: ON_COMPUTER });
    await press(one("bot-run-row-logins", container));
    expect(strip(one("bot-run-logins-lets", container).textContent)).toContain("with its card and the Prod environment as they are now");
    expect(strip(one("bot-run-logins-approve", container).textContent)).toBe("Approve");
  });

  test("the words for a card somebody else changed, and for taking every bot's back", () => {
    const at = Date.UTC(2026, 11, 26, 14, 0);
    expect(loginsWords({ status: { ...EVERY, approved: true, byAll: true }, problem: null })).toEqual({ tone: "ok", words: "Approved for all your bots" });
    expect(loginsStand({ ...EVERY, changed: "others", byAll: true, backAll: true, approvedAt: at }, "America/New_York")).toBe("Its card was changed by somebody else, by Tex or in the app since you approved your bots. This one won't start there until you approve it again.");
    expect(loginsStand({ ...EVERY, approved: true, byAll: true, backAll: true, approvedAt: at }, "America/New_York")).toBe("Approved Dec 26 at 9:00 AM, for all your bots in this environment. If you take it back, none of your bots can start there, and those running now lose their logins and the GitHub access Context gives them.");
  });

  test("the gateway's answer is carried, and only an exact yes is one", async () => {
    const over = (body: unknown) => botRunIOOver(async () => ({ status: 200, body })).logins!("b");
    expect(await over({ on: true, version: "v", approved: false, changed: "others", all: true, byAll: true, backAll: true })).toMatchObject({ changed: "others", all: true, byAll: true, backAll: true });
    expect(await over({ on: true, version: "v", all: "yes", byAll: 1 })).not.toHaveProperty("all");
  });
});

test("on another person's environment the logins are said to be theirs", () => {
  const lins = { environment: "lin/web-app", environmentOwner: "@lin" };
  expect(loginsGiven({ hosts: ["api.anthropic.com"], ...lins })).toContain("It can use @lin's saved logins for Claude, and any they save for this environment later");
  expect(loginsGiven({ hosts: ["api.anthropic.com"], ...lins })).toMatch(/Its work counts toward @lin's plans\.$/);
  expect(loginsGiven({ hosts: [], ...lins })).toContain("It can use any @lin saves later");
  expect(titleOf("lin/web-app")).toBe("@lin's Web app");
  expect([theEnvironment("web-app"), theEnvironment("lin/web-app")]).toEqual(["the Web app environment", "@lin's Web app environment"]);
});
