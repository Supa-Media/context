/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://context.lc/"}
 */

/**
 * One row per Google account, and nothing on it that is a setting.
 *
 * This card was drawn three times on one page — once under Email, once under
 * Calendar, once under Chats — and each copy carried a destination field per
 * service, a six-button schedule picker and its own Disconnect. Two accounts
 * meant six cards and eighteen interval buttons for two values.
 *
 * What this file pins is the shape that replaced it (the owner's pick, board 2,
 * 2026-10-17), and the claims that are easy to lose while simplifying:
 *
 *  1. **An account is one row**: the address, one sentence and a mark per
 *     service with its own dot. Folders and times are behind its "…" menu.
 *  2. **The account's health is the account's** — a stale grant is on the row,
 *     and so is a service that stopped, by name, rather than "Syncing."
 *  3. **A broken account carries its own Reconnect** on the row, as well as in
 *     the menu, which goes to Google with that address as the login hint.
 *  4. **Disconnect is an account action** and says so before the second press.
 *  5. **The owner gate survived the rewrite**: no `actions`, no controls at
 *     all, rather than controls that are disabled.
 *  6. **A disconnected account never says Connected** (2026-10-30): its row
 *     stays, its marks go neutral, and it offers Reconnect and nothing that
 *     needs a grant it no longer has.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider } from "../features/design/theme";
import { serviceTone } from "../features/console/google/googleStatus";
import {
  GoogleConnectionsCard,
  accountStatus,
  type GoogleActions,
  type GoogleConnection,
  type GoogleSyncSchedule,
} from "../features/console/google/GoogleConnectionsCard";

/** A connection that has actually read mail. */
const SYNCING: GoogleSyncSchedule = {
  intervalMinutes: 5,
  everSynced: true,
  cursorReady: true,
  catchingUp: false,
  lastAttemptAt: Date.parse("2026-09-09T09:00:00.000Z"),
  nextDueAt: Date.parse("2026-09-09T09:05:00.000Z"),
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockStartCalls: unknown[] = [];
const mockNavigations: string[] = [];
let mockAiAccess: Array<{ connectionId: string; address: string; aiAccess: string; missing?: Array<{ product: string; reads: boolean }> }> = [];

jest.mock("convex/react", () => ({
  useAction: () => (args: unknown) => {
    mockStartCalls.push(args);
    return Promise.resolve({
      authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=google-state",
      completionSecret: "completion-secret",
    });
  },
  useQuery: () => mockAiAccess,
}));

jest.mock("../features/console/google/leaveForGoogle", () => ({
  leaveForGoogle: (url: string) => {
    mockNavigations.push(url);
  },
}));

function connection(overrides: Partial<GoogleConnection> = {}): GoogleConnection {
  return {
    connectionId: "google_1",
    email: "person@example.invalid",
    syncServices: { gmail: true, calendar: true, chat: true },
    syncStatus: "active",
    sync: SYNCING,
    gmail: {
      backfillDays: 0,
      folders: ["inbox"],
      destinationFolder: "0-inbox/email/person-at-example-invalid",
      destinationPath: "0-inbox/email/person-at-example-invalid/YYYY/MM/YYYY-MM-DD.md",
      historyCursorReady: true,
    },
    ...overrides,
  };
}

const disconnects: string[] = [];
const actions: GoogleActions = {
  workspaceId: "ws_1",
  disconnect: async (connectionId: string) => {
    disconnects.push(connectionId);
    return null;
  },
};

function render(node: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onCaughtError: () => {}, onUncaughtError: () => {} });
  act(() => {
    root.render(
      createElement(SafeAreaProvider, {
        initialMetrics: {
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, left: 0, right: 0, bottom: 0 },
        },
        children: createElement(ThemeProvider, { scheme: "dark", children: node }),
      }),
    );
  });
  return {
    container,
    text: () => container.textContent ?? "",
    click: async (testID: string) => {
      // The "…" menu renders in a portal, outside the card's container.
      const element = document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
      if (!element) throw new Error(`missing ${testID}`);
      await act(async () => {
        element.click();
      });
    },
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe("an account is one row", () => {
  test("the row is the address, once, and names no folder: nothing lands in one", () => {
    const screen = render(
      createElement(GoogleConnectionsCard, { connections: [connection()], actions }),
    );
    expect(screen.text().match(/person@example\.invalid/g)).toHaveLength(1);
    expect(screen.text()).not.toContain("0-inbox/email/person-at-example-invalid");
    screen.unmount();
  });

  test("Manage names each granted service, and none of the rest", async () => {
    const screen = render(createElement(GoogleConnectionsCard, {
      connections: [connection({ syncServices: { gmail: true, calendar: true, chat: false } })],
      actions,
    }));
    await screen.click("google-account-google_1");
    expect(screen.text()).toContain("Email connected, Calendar connected");
    expect(screen.text()).not.toContain("Chat connected");
    screen.unmount();
  });

  test("Manage says each service is connected in words", async () => {
    const screen = render(createElement(GoogleConnectionsCard, {
      connections: [connection({
        gmail: {
          backfillDays: 0, folders: ["inbox"], destinationFolder: "0-inbox/email/person",
          destinationPath: "x", historyCursorReady: true, lastSyncedAt: Date.now() - 60_000, lastFailure: "Google rate-limited this mailbox.",
        },
        calendar: { destinationFolder: "0-inbox/calendar", destinationPath: "x", syncCursorReady: true, lastSyncedAt: Date.now() - 60_000 },
      })],
      actions,
    }));
    await screen.click("google-account-google_1");
    expect(screen.text()).toContain("Email connected, Calendar connected, Chat connected");
    screen.unmount();
  });
});

describe("nothing is copied, so nothing is behind", () => {
  /*
    Mail, calendar and chat are read from Google when asked and never copied
    into notes (owner, 2026-10-21). The row says "Connected" where it said
    "Up to date · 3:57 PM", and the card says what Context does now.
  */
  test("a connected account says Connected, however long ago its last copy ran", () => {
    const old = connection({
      syncStatus: "error",
      lastError: "Google is briefly unavailable.",
      gmail: {
        backfillDays: 0, folders: ["inbox"], destinationFolder: "0-inbox/email/person",
        destinationPath: "x", historyCursorReady: true, lastSyncedAt: Date.now() - 9 * 24 * 60 * 60 * 1000,
        lastFailure: "Google rate-limited this mailbox.",
      },
    });
    const screen = render(createElement(GoogleConnectionsCard, { connections: [old], actions }));
    expect(screen.text()).toContain("Connected");
    expect(screen.text()).not.toContain("Up to date");
    expect(screen.text()).not.toContain("not synced");
    expect(screen.text()).not.toContain("retrying");
    expect(screen.container.querySelector('[data-testid^="reconnect-google-"]')).toBeNull();
    screen.unmount();
  });

  // The card's promise matches the privacy policy: Google content is
  // read live and never copied in automatically, but what Tex says back, the
  // quotes it uses and notes the person keeps do stay.
  test("Read says nothing is copied in automatically, and what is kept", async () => {
    const screen = render(createElement(GoogleConnectionsCard, { connections: [connection()], actions }));
    expect(screen.text()).not.toContain("Your AI reads mail");
    await screen.click("google-data-use");
    expect(screen.text()).toContain("Your AI reads mail, calendar and chat from Google when you ask, and during check-ins and routines you allow. Nothing is copied into your notes in bulk; Tex's replies, the quotes and sources they use, check-in records and any note you save stay until you delete them.");
    expect(screen.text()).not.toContain("Nothing is copied into your notes.");
    expect(screen.text()).not.toContain("land in your inbox folder");
    screen.unmount();
  });
});

describe("nothing on the row is a setting", () => {
  test("no destination field, no schedule picker", async () => {
    const screen = render(
      createElement(GoogleConnectionsCard, { connections: [connection()], actions }),
    );
    expect(screen.text()).not.toContain("Where it lands");
    expect(screen.text()).not.toContain("Sync schedule");
    expect(screen.container.querySelector('[data-testid^="edit-google-"]')).toBeNull();
    expect(screen.container.querySelector('[data-testid^="google-sync-interval-"]')).toBeNull();
    screen.unmount();
  });

  test("and no product toggles on the way in: Google is asked for all three at once", async () => {
    mockStartCalls.length = 0;
    const screen = render(createElement(GoogleConnectionsCard, { connections: [], actions }));
    await screen.click("connect-google");
    expect(mockStartCalls[0]).toMatchObject({
      syncServices: { gmail: true, calendar: true, chat: true },
    });
    expect(mockStartCalls[0]).not.toHaveProperty("loginHint");
    screen.unmount();
  });
});

describe("the account's health belongs to the account", () => {
  test("a healthy account says Connected", () => {
    expect(accountStatus(connection())).toEqual({ tone: "ok", text: "Connected" });
  });

  test("a grant that needs reconnecting is critical, and says it in one short line", () => {
    const stale = connection({
      syncStatus: "reconnect_required",
      lastError: "Google needs to be reconnected before this mailbox can sync.",
    });
    expect(accountStatus(stale)).toEqual({ tone: "crit", text: "Google wants you to sign in again." });
  });

  // @blessing, 2026-10-23: Settings said Connected while Tex could only read her calendar.
  test("a service Context can only read is said on the row, with a Reconnect, never just Connected", () => {
    const readOnly = connection({ readOnly: ["calendar"] });
    expect(accountStatus(readOnly)).toEqual({ tone: "warn", text: "Calendar read only. Reconnect and tick Select all." });
    expect(accountStatus(connection({ readOnly: [] }))).toEqual({ tone: "ok", text: "Connected" });
    const screen = render(createElement(GoogleConnectionsCard, { connections: [readOnly], actions }));
    expect(screen.text()).toContain("Calendar read only.");
    screen.unmount();
  });

  test("a failure left by the last copying pass is not news: nothing is copied any more", () => {
    expect(accountStatus(connection({ syncStatus: "error", lastError: "Google refused this mailbox." }))).toEqual({
      tone: "ok",
      text: "Connected",
    });
    const full = connection({ syncStatus: "error", errorCode: "MAIL_QUOTA_EXCEEDED" });
    expect(accountStatus(full)).toEqual({ tone: "ok", text: "Connected" });
    const fresh = connection({ sync: { ...SYNCING, everSynced: false, cursorReady: false } });
    expect(accountStatus(fresh)).toEqual({ tone: "ok", text: "Connected" });
  });

  test("the reason reaches the row itself rather than a panel somebody has to open", () => {
    const screen = render(
      createElement(GoogleConnectionsCard, {
        connections: [connection({ syncStatus: "reconnect_required" })],
        actions,
      }),
    );
    expect(screen.text()).toContain("Google wants you to sign in again.");
    screen.unmount();
  });
});

describe("reconnect is on the broken row", () => {
  test("it goes to Google for all three products with that account's address as the hint", async () => {
    mockStartCalls.length = 0;
    const screen = render(createElement(GoogleConnectionsCard, {
      connections: [connection(), connection({
        connectionId: "google_2", email: "stale@example.invalid", syncStatus: "reconnect_required",
      })],
      actions,
    }));
    await screen.click("reconnect-google-google_2");
    await screen.click("continue-google-google_2");
    await act(async () => {});
    expect(mockStartCalls[0]).toMatchObject({
      workspaceId: "ws_1",
      syncServices: { gmail: true, calendar: true, chat: true },
      loginHint: "stale@example.invalid",
    });
    screen.unmount();
  });

  test("...and the menu offers the same reconnect on any account", async () => {
    mockStartCalls.length = 0;
    const screen = render(
      createElement(GoogleConnectionsCard, { connections: [connection()], actions }),
    );
    await screen.click("google-account-google_1");
    await screen.click("menu-reconnect-google_1");
    await screen.click("continue-google-google_1");
    await act(async () => {});
    expect(mockStartCalls[0]).toMatchObject({ loginHint: "person@example.invalid" });
    screen.unmount();
  });

  test("a live account is told which boxes to tick before it leaves for Google (Billy, 2026-12-01)", async () => {
    mockStartCalls.length = 0;
    const screen = render(createElement(GoogleConnectionsCard, { connections: [connection()], actions }));
    await screen.click("google-account-google_1");
    await screen.click("menu-reconnect-google_1");
    await act(async () => {});
    expect(mockStartCalls).toHaveLength(0);
    expect(screen.text()).toContain(
      "On Google's page, tick every box so Email, Calendar and Chat keep working. If you leave one out, Context keeps what it has and changes nothing.",
    );
    await screen.click("cancel-reconnect-google_1");
    expect(screen.text()).not.toContain("tick every box");
    expect(mockStartCalls).toHaveLength(0);
    screen.unmount();
  });

  test("a grant Google cut short names what it left out, not just sign in again (Billy, 2026-12-01)", () => {
    const screen = render(createElement(GoogleConnectionsCard, {
      connections: [connection({ syncStatus: "reconnect_required", errorCode: "SCOPES_INCOMPLETE", leftOut: ["calendar"] })],
      actions,
    }));
    expect(screen.text()).toContain("Google left out Calendar. Reconnect and tick every box.");
    expect(screen.text()).not.toContain("sign in again");
    screen.unmount();
  });

  test("a reconnect Google answered with less says what it left out, and that nothing changed", () => {
    const screen = render(createElement(GoogleConnectionsCard, {
      connections: [connection({ narrowed: { at: 1, missing: [{ product: "calendar", reads: false }, { product: "gmail", reads: true }] } })],
      actions,
    }));
    expect(screen.text()).toContain("Connected. Your last reconnect left out reading Calendar and changes in Email, so nothing changed.");
    screen.unmount();
  });

  test("a healthy account has no Reconnect on its row", () => {
    const screen = render(
      createElement(GoogleConnectionsCard, { connections: [connection()], actions }),
    );
    expect(screen.container.querySelector('[data-testid^="reconnect-google-"]')).toBeNull();
    screen.unmount();
  });

  test("a rate-limited service is not a reason to put Reconnect on the row", () => {
    const screen = render(createElement(GoogleConnectionsCard, {
      connections: [connection({
        gmail: {
          backfillDays: 0, folders: ["inbox"], destinationFolder: "0-inbox/email/person",
          destinationPath: "x", historyCursorReady: true, lastFailure: "Google rate-limited this mailbox.",
        },
      })],
      actions,
    }));
    expect(screen.container.querySelector('[data-testid^="reconnect-google-"]')).toBeNull();
    screen.unmount();
  });
});

describe("allowing AI access", () => {
  /*
    Once AI reads Google through its own client, an account the person
    connected for themselves still needs that second yes before Tex or any AI
    can read it (functions/googleClients.ts). The row says so and carries it.
  */
  afterEach(() => {
    mockAiAccess = [];
  });

  test("an account AI cannot read yet says so, and its Allow goes to the agent consent for that account", async () => {
    mockAiAccess = [{ connectionId: "google_1", address: "person@example.invalid", aiAccess: "needed" }];
    mockStartCalls.length = 0;
    const screen = render(createElement(GoogleConnectionsCard, { connections: [connection()], actions }));
    expect(screen.text()).toContain("Connected. Your AI can't read it until you allow it.");
    await screen.click("allow-ai-google-google_1");
    expect(mockStartCalls).toEqual([
      { workspaceId: "ws_1", connectionId: "google_1", redirectUri: "https://context.lc/connect/google" },
    ]);
    screen.unmount();
  });

  test("a partial AI consent names only what it leaves out, since AI reads the rest (Dev, 2026-12-01)", () => {
    mockAiAccess = [{ connectionId: "google_1", address: "person@example.invalid", aiAccess: "needed", missing: [{ product: "chat", reads: false }, { product: "calendar", reads: true }] }];
    const screen = render(createElement(GoogleConnectionsCard, { connections: [connection()], actions }));
    expect(screen.text()).toContain("Connected. Your AI can't read Chat or make changes in Calendar until you allow it.");
    expect(screen.text()).not.toContain("can't read it");
    screen.unmount();
  });

  test("before the switch, allowing AI access is offered in the menu, not as a problem on the row", async () => {
    mockAiAccess = [{ connectionId: "google_1", address: "person@example.invalid", aiAccess: "available" }];
    const screen = render(createElement(GoogleConnectionsCard, { connections: [connection()], actions }));
    expect(screen.text()).not.toContain("allow it");
    await screen.click("google-account-google_1");
    expect(document.querySelector('[data-testid="menu-allow-ai-google_1"]')).not.toBeNull();
    screen.unmount();
  });

  test("disconnecting says Google ends Context's access to the account", async () => {
    const screen = render(createElement(GoogleConnectionsCard, { connections: [connection()], actions }));
    await screen.click("google-account-google_1");
    await screen.click("menu-disconnect-google_1");
    expect(screen.text()).toContain("Google ends Context's access to this account, for you and your AI.");
    screen.unmount();
  });

  test("an account AI already reads, or with no agent client, says nothing about it", () => {
    for (const aiAccess of ["granted", "not_needed"]) {
      mockAiAccess = [{ connectionId: "google_1", address: "person@example.invalid", aiAccess }];
      const screen = render(createElement(GoogleConnectionsCard, { connections: [connection()], actions }));
      expect(screen.text()).not.toContain("allow it");
      expect(screen.container.querySelector('[data-testid^="allow-ai-google-"]')).toBeNull();
      screen.unmount();
    }
  });
});

describe("disconnect is an account action", () => {
  test("it lives in the menu, and asks before it acts", async () => {
    disconnects.length = 0;
    const screen = render(
      createElement(GoogleConnectionsCard, { connections: [connection()], actions }),
    );
    expect(screen.container.querySelector('[data-testid="disconnect-google-google_1"]')).toBeNull();
    await screen.click("google-account-google_1");
    await screen.click("menu-disconnect-google_1");
    expect(disconnects).toEqual([]);
    expect(screen.text()).toContain("Email, Calendar and Chat stop for person@example.invalid");
    await screen.click("disconnect-google-google_1");
    expect(disconnects).toEqual(["google_1"]);
    screen.unmount();
  });

  test("...and Keep it backs out without disconnecting", async () => {
    disconnects.length = 0;
    const screen = render(
      createElement(GoogleConnectionsCard, { connections: [connection()], actions }),
    );
    await screen.click("google-account-google_1");
    await screen.click("menu-disconnect-google_1");
    await screen.click("keep-google-google_1");
    expect(disconnects).toEqual([]);
    expect(screen.container.querySelector('[data-testid="disconnect-google-google_1"]')).toBeNull();
    screen.unmount();
  });

  test("the spoken label carries the same consequence the sighted reader gets", async () => {
    const screen = render(
      createElement(GoogleConnectionsCard, { connections: [connection()], actions }),
    );
    await screen.click("google-account-google_1");
    await screen.click("menu-disconnect-google_1");
    const button = screen.container.querySelector('[data-testid="disconnect-google-google_1"]');
    expect(button?.getAttribute("aria-label")).toContain("stops Email, Calendar and Chat");
    screen.unmount();
  });
});

describe("a disconnected account says so", () => {
  /*
    The row is kept after Disconnect (the notes copied from it before are
    still the owner's to find and delete), and the list reports it as
    syncStatus "disconnected". It used to fall through to Connected with green
    marks while Tex said no Gmail was connected.
  */
  const gone = () => connection({ syncStatus: "disconnected" });
  afterEach(() => {
    mockAiAccess = [];
  });

  test("its sentence says Disconnected, never Connected", () => {
    expect(accountStatus(gone())).toEqual({ tone: "off", text: "Disconnected. Context and your AI no longer read this account." });
    const screen = render(createElement(GoogleConnectionsCard, { connections: [gone()], actions }));
    expect(screen.text()).toContain("Disconnected. Context and your AI no longer read this account.");
    expect(screen.text()).not.toMatch(/(?<!Dis)Connected/);
    screen.unmount();
  });

  test("its services say disconnected in words", async () => {
    const screen = render(createElement(GoogleConnectionsCard, { connections: [gone()], actions }));
    await screen.click("google-account-google_1");
    expect(screen.text()).toContain("Email disconnected, Calendar disconnected, Chat disconnected");
    expect(screen.container.innerHTML).not.toContain("Email connected");
    screen.unmount();
    // Each dot's tone: muted for a disconnected account, whatever else the row once said.
    for (const service of ["gmail", "calendar", "chat"] as const) {
      expect(serviceTone(gone(), service)).toBe("neutral");
      expect(serviceTone(connection({ syncStatus: "disconnected", readOnly: ["gmail"] }), service)).toBe("neutral");
      expect(serviceTone(connection(), service)).toBe("ok");
    }
  });

  test("it offers Reconnect for that address, and neither Allow AI access nor Disconnect", async () => {
    mockAiAccess = [{ connectionId: "google_1", address: "person@example.invalid", aiAccess: "needed" }];
    mockStartCalls.length = 0;
    mockNavigations.length = 0;
    const screen = render(createElement(GoogleConnectionsCard, { connections: [gone()], actions }));
    expect(screen.text()).not.toContain("allow it");
    expect(screen.container.querySelector('[data-testid^="allow-ai-google-"]')).toBeNull();
    await screen.click("google-account-google_1");
    expect(document.querySelector('[data-testid="menu-reconnect-google_1"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="menu-allow-ai-google_1"]')).toBeNull();
    expect(document.querySelector('[data-testid="menu-disconnect-google_1"]')).toBeNull();
    screen.unmount();
    const again = render(createElement(GoogleConnectionsCard, { connections: [gone()], actions }));
    await again.click("reconnect-google-google_1");
    await act(async () => {});
    expect(mockStartCalls).toHaveLength(1);
    expect(mockStartCalls[0]).toMatchObject({
      workspaceId: "ws_1",
      syncServices: { gmail: true, calendar: true, chat: true },
      loginHint: "person@example.invalid",
    });
    again.unmount();
  });

  test("a live account beside it keeps its own Connected and Disconnect", async () => {
    const live = connection({ connectionId: "google_2", email: "other@example.invalid" });
    const screen = render(createElement(GoogleConnectionsCard, { connections: [gone(), live], actions }));
    expect(screen.text()).toContain("other@example.invalid");
    expect(screen.text()).toMatch(/(?<!Dis)Connected/);
    await screen.click("google-account-google_2");
    expect(document.querySelector('[data-testid="menu-disconnect-google_2"]')).not.toBeNull();
    screen.unmount();
  });
});

describe("the owner gate", () => {
  test("no actions means no Add, Reconnect or Disconnect at all, rather than disabled ones", async () => {
    const screen = render(createElement(GoogleConnectionsCard, {
      connections: [connection({ syncStatus: "reconnect_required" })],
    }));
    expect(document.querySelector('[data-testid="connect-google"]')).toBeNull();
    expect(document.querySelector('[data-testid*="reconnect-google_1"], [data-testid^="reconnect-google-"]')).toBeNull();
    // Nothing left in the menu for them, so no menu.
    expect(document.querySelector('[data-testid="google-account-google_1"]')).toBeNull();
    await screen.click("google-data-use");
    expect(screen.text()).toContain("Only an owner can connect or remove Google accounts");
    screen.unmount();
  });

  test("an empty list offers Connect rather than a sentence about having none", () => {
    const screen = render(createElement(GoogleConnectionsCard, { connections: [], actions }));
    const connect = screen.container.querySelector('[data-testid="connect-google"]');
    expect(connect?.textContent).toBe("Connect");
    expect(connect?.getAttribute("aria-label")).toBe("Connect Google");
    expect(screen.text()).not.toContain("No Google account connected yet");
    screen.unmount();
  });

  test("loading says so rather than claiming there is nothing", () => {
    const screen = render(
      createElement(GoogleConnectionsCard, { connections: [], actions, loading: true }),
    );
    expect(screen.text()).toContain("GoogleLoading");
    expect(screen.text()).not.toContain("Not connected");
    expect(screen.container.querySelector('[data-testid="connect-google"]')).toBeNull();
    expect(screen.text()).not.toContain("No Google account connected yet");
    screen.unmount();
  });
});
