/**
 * @jest-environment jsdom
 */

/**
 * THE MAIL PAGE GATHERS EVERY CONVERSATION, AND WRITING THERE IS MAIL.
 *
 * The owner, 2026-11-25: "a mail icon underneath the map that opens up in a full page view - and it can show special
 * views for mail to bots, mail to areas, and other regular notes", boards approved the same night ("yeah mail page
 * looks good"). The files stay where they are; the page gathers the notes with mail the gateway names
 * (`/files/mail`), sorts them into All, Bots, Areas and Notes, reads one like a thread, and appends a reply to the
 * note's own mail block.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - drop the version passed back on a reply and "a reply is appended to the note's mail" fails;
 *  - count the reader's own last message as new and "what is new" fails;
 *  - drop `mail: undefined` from the map's open and "one page in the slot at a time" fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockNoteText: Record<string, string> = {
  "areas/finance/mail/nora.md":
    "# Mail with Finance\n\n```mail\n- 2026-11-25T20:00:00.000Z @nora to everyone: How much this month?\n- 2026-11-25T20:01:00.000Z finance (Grok) to everyone [used 2%]: $512 so far.\n```\n",
};
const mockWrites: { path: string; text: string; expectedEtag?: string }[] = [];
// Who reaches each note, as the read answers it (`effectiveVisibility`); a note not named here answers none.
const mockAudience: Record<string, { visibility: string; exception: boolean }> = {
  "areas/finance/mail/nora.md": { visibility: "team", exception: false },
  "areas/growth/mail/nora.md": { visibility: "private", exception: true },
};
const mockReadNote = jest.fn(async ({ path }: { path: string }) => ({ path, text: mockNoteText[path] ?? "# Empty\n", etag: `etag-${(mockNoteText[path] ?? "").length}`, readOnly: false, encrypted: false, ...(mockAudience[path] ?? {}) }));

const mockWriteNote = async (args: { path: string; text: string; expectedEtag?: string }) => {
  mockWrites.push(args);
  mockNoteText[args.path] = args.text;
  return { etag: "next", conflictCheck: null };
};

// `gatewayActions` answers the app's note reads and saves from these.
jest.mock("convex/react", () => ({
  useAction: (ref: never) => {
    const { getFunctionName } = jest.requireActual<typeof import("convex/server")>("convex/server");
    return getFunctionName(ref) === "functions/files:writeNote" ? mockWriteNote : mockReadNote;
  },
  useQuery: () => [],
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => ({ accessToken: "fake-token" }),
}));

import "./gatewayActions";
import { routeMap } from "../features/console/map/live/route";
import { routeTrash } from "../features/console/trash/TrashRouteContext";
import { mailFromQuery, mailTabLabel, routeMail, takeWantedThread, wantThread, type MailRoute } from "../../../packages/mail/screens/page/MailRouteContext";
import { avatarOf, botCardOf, conversationsOf, groupsFor, messageLines, placeOf, SINCE, type MailNoteRow } from "../../../packages/mail/screens/page/model";
import { END_SLACK, readingAtEnd, withMail } from "../../../packages/mail/screens/page/MailThread";
import { MailPage } from "../../../packages/mail/screens/page/MailPage";
import { forgetMail, mailNotesAnswer } from "../../../packages/mail/screens/page/useMailNotes";
import { all, one, press, strip, windowOf } from "./projectPage/fixtures";
import { rowFaces } from "../../../packages/mail/screens/page/MailPage";
import { ThemeProvider } from "../features/design/theme";
import { noteAvatar, resetBotPictures } from "../features/console/faces/botPictures";

const ROWS: MailNoteRow[] = [
  { path: "areas/finance/mail/nora.md", count: 2, joined: ["@nora", "finance"], last: { at: "2026-11-25T20:01:00.000Z", from: "finance", to: "everyone", used: 2, text: "$512 so far." } },
  { path: "areas/finance/mail/grok-bot.md", count: 2, joined: ["grok-bot", "finance"], last: { at: "2026-11-24T14:02:00.000Z", from: "finance", to: "everyone", used: 1, text: "$512 as of today." } },
  { path: "bots/grok-bot/mail/nora.md", count: 2, joined: ["@nora", "grok-bot"], last: { at: "2026-11-25T19:12:00.000Z", from: "grok-bot", to: "everyone", used: 1, text: "Logo updated." } },
  { path: "products/search/speed-plan.md", count: 2, joined: ["builder", "reviewer"], last: { at: "2026-11-25T18:20:00.000Z", from: "reviewer", to: "builder", used: null, text: "Cold path ok." } },
  { path: "areas/growth/mail/nora.md", count: 1, joined: ["@nora"], last: { at: "2026-11-25T21:00:00.000Z", from: "@nora", to: "everyone", used: null, text: "Any news?" } },
];

describe("what the page gathers", () => {
  test("each note is a bot's mail, an area's, or any other note's", () => {
    expect(placeOf("bots/grok-bot/mail/nora.md", "areas")).toEqual({ kind: "bot", bot: "grok-bot" });
    expect(placeOf("areas/bots/socials/mail/nora.md", "areas")).toEqual({ kind: "bot", bot: "socials" });
    expect(placeOf("areas/finance/mail/nora.md", "areas")).toEqual({ kind: "area", area: "areas/finance" });
    expect(placeOf("products/plan.md", "areas")).toEqual({ kind: "note" });
    expect(placeOf("products/mail/plan.md", "areas")).toEqual({ kind: "note" });
  });

  test("conversations say who is on each side, and Bots, Areas and Notes each gather theirs", () => {
    const list = conversationsOf(ROWS, "areas", "@nora");
    expect(list.map((each) => each.title)).toEqual(["You ↔ Finance", "Grok Bot ↔ Finance", "You ↔ Grok Bot", "Speed Plan", "You ↔ Growth"]);
    expect(groupsFor("all", list)[0]!.conversations.map((each) => each.path)[0]).toBe("areas/growth/mail/nora.md");
    const bots = groupsFor("bots", list);
    expect(bots.map((group) => group.title)).toEqual(["Grok Bot"]);
    // A bot's own mail first, then the area mail it wrote in.
    expect(bots[0]!.conversations.map((each) => each.path)).toEqual(["bots/grok-bot/mail/nora.md", "areas/finance/mail/grok-bot.md"]);
    expect(groupsFor("areas", list).map((group) => group.title)).toEqual(["Growth", "Finance"]);
    expect(groupsFor("notes", list).map((group) => group.conversations.map((each) => each.path))).toEqual([["products/search/speed-plan.md"]]);
  });

  test("what is new: someone else's newest message after the reader last looked, and never their own", () => {
    const seen = new Map([[SINCE, "2026-11-25T00:00:00.000Z"], ["bots/grok-bot/mail/nora.md", "2026-11-25T19:12:00.000Z"]]);
    const fresh = conversationsOf(ROWS, "areas", "@nora", seen).filter((each) => each.fresh).map((each) => each.path);
    expect(fresh).toEqual(["areas/finance/mail/nora.md", "products/search/speed-plan.md"]);
  });

  test("the gateway's answer is read, and anything else is no answer", () => {
    expect(mailNotesAnswer({ kind: "mailNotes", notes: ROWS, complete: true })?.notes).toHaveLength(5);
    expect(mailNotesAnswer({ kind: "folderNotes", notes: [] })).toBeNull();
    expect(mailNotesAnswer({ kind: "mailNotes", notes: [{ path: 3 }] })).toBeNull();
  });

  test("a reply is a signed line appended to the note's mail block", () => {
    const next = withMail(mockNoteText["areas/finance/mail/nora.md"]!, "@nora", "Thanks!");
    expect("text" in next && next.text).toMatch(/\$512 so far\.\n- \S+ @nora to everyone: Thanks!\n```/);
  });
});

describe("the address", () => {
  test("only ?mail=1 opens it", () => {
    expect(mailFromQuery("1")).toBe(true);
    expect(mailFromQuery(["1"])).toBe(true);
    expect(mailFromQuery("yes")).toBe(false);
    expect(mailFromQuery(undefined)).toBe(false);
  });

  test("opening it goes to its own address, and closing goes back to the note behind it", () => {
    const router = { push: jest.fn(), replace: jest.fn() };
    routeMail(router, false, "ws", "supa").toggle();
    expect(router.push).toHaveBeenLastCalledWith("/mail/supa");
    routeMail(router, true, "ws", "supa", { behind: "org/plan.md", cleanUrls: true }).toggle();
    expect(router.push).toHaveBeenLastCalledWith("/console/supa/org/plan.md");
    routeMail(router, true, "ws", "supa", { cleanUrls: true }).closeMail();
    expect(router.push).toHaveBeenLastCalledWith("/console/supa");
    routeMail(router, false, "ws", "supa").openThread("inbox/mail/direct/a.md");
    expect(router.push).toHaveBeenLastCalledWith("/mail/supa/inbox/mail/direct/a.md");
    expect(takeWantedThread()).toBe("inbox/mail/direct/a.md");
  });

  test("one page in the slot at a time: the map and the trash each clear the address Mail had before", () => {
    const setParams = jest.fn();
    routeMap({ setParams, push: jest.fn() }, false).openMap();
    expect(Object.keys(setParams.mock.lastCall![0] as object)).toContain("mail");
    routeTrash({ setParams }, false, "ws").openTrash();
    expect(Object.keys(setParams.mock.lastCall![0] as object)).toContain("mail");
  });
});

describe("the thread reads Slack style", () => {
  const at = (iso: string, from: string) => ({ at: iso, from });
  const NOW = Date.parse("2026-11-26T15:00:00.000Z");

  test("a header when the sender changes, a gap passes or the day turns; a run from one sender sits under one", () => {
    const lines = messageLines(
      [
        at("2026-11-25T18:10:00.000Z", "@nora"),
        at("2026-11-25T18:12:00.000Z", "@nora"),
        at("2026-11-25T18:13:00.000Z", "grok-bot"),
        at("2026-11-25T23:06:00.000Z", "grok-bot"),
        at("2026-11-26T09:00:00.000Z", "grok-bot"),
      ],
      NOW,
    );
    expect(lines.map((line) => line.header)).toEqual([true, false, true, true, true]);
    expect(lines.map((line) => line.day !== null)).toEqual([true, false, false, false, true]);
    expect(lines[4]!.day).toBe("Today");
  });

  test("a conversation stays at its newest line while the reader is at the end, and not once they scroll back", () => {
    // Dev2, 2026-11-28: clicking a mail "opens at the top of the convo and not the end".
    const at = (y: number) => ({ contentOffset: { y }, contentSize: { height: 2000 }, layoutMeasurement: { height: 600 } });
    expect(readingAtEnd(at(1400))).toBe(true);
    expect(readingAtEnd(at(1400 - END_SLACK + 1))).toBe(true);
    expect(readingAtEnd(at(1400 - END_SLACK))).toBe(false);
    expect(readingAtEnd(at(0))).toBe(false);
  });

  test("a bot's logo is read through its card's avatar line, and only a bot's own mail has a card", () => {
    expect(avatarOf("---\nkind: agent\navatar: logo-3f2a.png\n---\n# Grok Bot\n")).toBe("logo-3f2a.png");
    expect(avatarOf("---\navatar: \"logo.png\"\n---\n")).toBe("logo.png");
    expect(avatarOf("# No front matter\navatar: not-this.png\n")).toBe("");
    // A dark screen draws the card's dark-screen logo, and the light one where it names none (Dev, 2026-11-27).
    const both = "---\navatar: black.webp\navatar-dark: white.webp\n---\n";
    expect(avatarOf(both)).toBe("black.webp");
    expect(avatarOf(both, "dark")).toBe("white.webp");
    expect(avatarOf("---\navatar: one.webp\n---\n", "dark")).toBe("one.webp");
    const conversations = conversationsOf(ROWS, "areas", "@nora");
    const grok = conversations.find((each) => each.path === "bots/grok-bot/mail/nora.md")!;
    const finance = conversations.find((each) => each.path === "areas/finance/mail/nora.md")!;
    expect(botCardOf(grok)).toBe("bots/grok-bot/about.md");
    expect(botCardOf(finance)).toBeNull();
  });

  test("while Agent Mail is open the active tab says so; closed, the title being typed shows as before", () => {
    const open: MailRoute = { open: true, workspaceId: "ws", openMail: () => {}, openHome: () => {}, openThread: () => {}, closeMail: () => {}, toggle: () => {} };
    const edit = { path: "notes/a.md", label: "A" };
    expect(mailTabLabel(open, "bots/grok-bot/mail/nora.md", edit)).toEqual({ path: "bots/grok-bot/mail/nora.md", label: "Agent Mail" });
    expect(mailTabLabel({ ...open, open: false }, "notes/a.md", edit)).toBe(edit);
    expect(mailTabLabel(undefined, "notes/a.md", null)).toBeNull();
  });
});

describe("the page", () => {
  const roots: (() => void)[] = [];
  beforeEach(() => {
    forgetMail();
    mockWrites.length = 0;
    // The Mail page's list from the gateway; a note's own read is handed to the control plane's mock (409), as for a
    // workspace whose notes are not in its object.
    (globalThis as { fetch: unknown }).fetch = async (url: string) =>
      String(url).includes("/files/read")
        ? { status: 409, json: async () => ({ error: "not_object" }) }
        : { status: 200, json: async () => ({ kind: "mailNotes", notes: ROWS, complete: true }) };
  });
  afterEach(() => {
    for (const unmount of roots.splice(0)) unmount();
  });

  async function mountPage(compact: boolean, slug?: string) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    const route: MailRoute = { open: true, workspaceId: "ws-test", me: "@nora", ...(slug === undefined ? {} : { slug }), openMail: () => {}, openHome: () => {}, openThread: () => {}, closeMail: () => {}, toggle: () => {} };
    const opened: string[] = [];
    await act(async () => {
      root.render(createElement(MailPage, { route, compact, onOpen: (path: string) => void opened.push(path), onClose: () => {} }));
    });
    for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    return { opened };
  }

  test("a wide page lists every conversation and reads the newest; Notes keeps the other notes", async () => {
    windowOf(1440);
    await mountPage(false);
    expect(all("mail-row-areas/growth/mail/nora.md")).toHaveLength(1);
    expect(all("mail-row-products/search/speed-plan.md")).toHaveLength(1);
    expect(strip(one("mail-thread").textContent)).toContain("Growth");
    await press(one("mail-tab-mail"));
    await press(one("mail-view-notes"));
    expect(all("mail-row-areas/growth/mail/nora.md")).toHaveLength(0);
    expect(all("mail-row-products/search/speed-plan.md")).toHaveLength(1);
  });

  test("a load that failed says so on the All tab, never that there is no mail (Dev, 2026-12-13)", async () => {
    // Dev, 2026-12-13, a screenshot of "No mail or comments yet" over a workspace full of mail: "mail does not work?
    // it always randomly does not work or its super slow to load". The All tab is the one the page opens on.
    windowOf(1440);
    (globalThis as { fetch: unknown }).fetch = async () => ({ status: 503, json: async () => ({ error: "unavailable" }) });
    await mountPage(false);
    expect(strip(one("mail-retrying").textContent)).toContain("Trying again");
    expect(all("mail-empty")).toHaveLength(0);
  });

  test("a workspace whose mail is not gathered says so on the All tab, never that there is no mail", async () => {
    windowOf(1440);
    (globalThis as { fetch: unknown }).fetch = async () => ({ status: 409, json: async () => ({ error: "not_object" }) });
    await mountPage(false);
    expect(all("mail-unavailable")).toHaveLength(1);
    expect(all("mail-empty")).toHaveLength(0);
  });

  test("the box says who can read the mail before anything is sent, from the read's own answer", async () => {
    // Agent mail v2, change 10 (Seyi, 2026-12-05): "every thread shows who can read it before you send".
    windowOf(1440);
    await mountPage(false, "acme");
    await press(one("mail-row-areas/finance/mail/nora.md"));
    for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(strip(one("mail-readers").textContent)).toBe("Everyone in @acme can read this mail · Inherited from its folder");
    await press(one("mail-row-areas/growth/mail/nora.md"));
    for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(strip(one("mail-readers").textContent)).toBe("Only the owners of @acme can read this mail · Set on this note");
    // A read that names no audience says nothing rather than guess.
    await press(one("mail-row-bots/grok-bot/mail/nora.md"));
    for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(all("mail-readers")).toHaveLength(0);
  });

  test("a reply is appended to the note's mail, at the version just read, with no note under the box", async () => {
    windowOf(1440);
    await mountPage(false);
    await press(one("mail-row-areas/finance/mail/nora.md"));
    for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(strip(one("mail-thread").textContent)).toContain("$512 so far.");
    // Dev2, 2026-11-26, on the old "Mail, not a chat…" line under the box: "unnecessary". The page's name says it.
    expect(all("mail-not-chat")).toHaveLength(0);
    // The head names the people and links the note; never the file's path (Dev2: "no need to show the full path").
    expect(strip(one("mail-thread").textContent)).not.toContain("areas/finance/mail/nora.md");
    expect(strip(one("mail-people").textContent)).toContain("You");
    expect(strip(one("mail-open-note").textContent)).toBe("Open note");
    // No usage on the lines or in the head (Dev2, 2026-11-28: "remove the UI on usage, its not really helpful").
    expect(strip(one("mail-thread").textContent)).not.toMatch(/of its week|used this week|usage not said/);
    const input = one("mail-input") as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Thanks!");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press(one("mail-send"));
    for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(mockWrites).toHaveLength(1);
    expect(mockWrites[0]!.path).toBe("areas/finance/mail/nora.md");
    expect(mockWrites[0]!.expectedEtag).toMatch(/^etag-/);
    expect(mockWrites[0]!.text).toMatch(/@nora to everyone: Thanks!\n```/);
  });

  test("a conversation asked for from a bot's panel opens in Agent Mail, before or after the page is up", async () => {
    // Dev2, 2026-11-26: "clicking open your mail doesnt open up in the actual mail page, it opens up the note".
    windowOf(390);
    wantThread("bots/grok-bot/mail/nora.md");
    await mountPage(true);
    expect(all("mail-list")).toHaveLength(0);
    expect(strip(one("mail-thread").textContent)).toContain("Grok Bot");
    await act(async () => wantThread("areas/finance/mail/nora.md"));
    for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(strip(one("mail-thread").textContent)).toContain("$512 so far.");
  });

  test("a wide page has one header row: the list's head and the thread's, with Close in the thread's", async () => {
    windowOf(1440);
    await mountPage(false);
    expect(all("mail-close")).toHaveLength(1);
    expect(one("mail-thread").contains(one("mail-close"))).toBe(true);
  });

  test("each row leads with who the mail is with: the bot first, never the reader beside others", () => {
    const list = conversationsOf(ROWS, "areas", "@nora");
    expect(rowFaces(list[2]!, "@nora")).toEqual(["grok-bot"]);
    expect(rowFaces(list[1]!, "@nora")).toEqual(["grok-bot", "finance"]);
    expect(rowFaces(list[3]!, "@nora")).toEqual(["builder", "reviewer"]);
    // The reader alone in the mail is drawn rather than nothing.
    expect(rowFaces(list[4]!, "@nora")).toEqual(["@nora"]);
  });

  test("a bot's logo is on its rows and in its thread, read once, and at once for a bot already drawn", async () => {
    // Dev2, 2026-11-26: "it takes some time for the bot image to load up, can we have it be instant? ... also for mail
    // we should show the images on the left".
    windowOf(1440);
    resetBotPictures();
    const cardReads: string[] = [];
    const pictureReads: string[] = [];
    const io = {
      read: async (path: string) => {
        if (path.endsWith("about.md")) cardReads.push(path);
        const text = path === "bots/grok-bot/about.md" ? "---\nholder: Grok Bot\nbot: grok\navatar: upload-0123456789abcdef.png\n---\n" : mockNoteText[path] ?? "# Empty\n";
        return { text, etag: "e", readOnly: false };
      },
      write: async () => ({}),
      picture: async (note: string, leaf: string) => {
        pictureReads.push(`${note} ${leaf}`);
        return "data:image/png;base64,AAAA";
      },
      pictureKey: (leaf: string) => `ws-test|${leaf}`,
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    const route: MailRoute = { open: true, workspaceId: "ws-test", me: "@nora", openMail: () => {}, openHome: () => {}, openThread: () => {}, closeMail: () => {}, toggle: () => {} };
    const fixture = { load: async () => ({ notes: ROWS, complete: true }), io };
    const draw = async () => {
      await act(async () => {
        root.render(createElement(MailPage, { route, compact: false, onOpen: () => {}, onClose: () => {}, fixture }));
      });
      for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    };
    await draw();
    expect(one("mail-row-face-bots/grok-bot/mail/nora.md").querySelectorAll('[data-testid="owner-face-logo"]')).toHaveLength(1);
    expect(one("mail-row-face-areas/finance/mail/grok-bot.md").querySelectorAll('[data-testid="owner-face-logo"]')).toHaveLength(1);
    expect(cardReads).toEqual(["bots/grok-bot/about.md"]);
    expect(pictureReads).toEqual(["bots/grok-bot/about.md upload-0123456789abcdef.png"]);
    // Drawn again (the page reopened), the logo is there on the first frame: no picture read, no robot. The card is
    // read again behind it, so a logo changed since is drawn (Dev, 2026-11-26).
    act(() => root.unmount());
    const again = createRoot(container);
    roots.push(() => act(() => again.unmount()));
    await act(async () => {
      again.render(createElement(MailPage, { route, compact: false, onOpen: () => {}, onClose: () => {}, fixture }));
    });
    expect(one("mail-row-face-bots/grok-bot/mail/nora.md").querySelectorAll('[data-testid="owner-face-logo"]')).toHaveLength(1);
    expect(all("owner-face-waiting")).toHaveLength(0);
    expect(pictureReads).toHaveLength(1);
    for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(cardReads).toHaveLength(2);
    expect(pictureReads).toHaveLength(1);
  });

  test("a bot whose card names a dark-screen logo is drawn with it in dark mode and with its own logo in light", async () => {
    // Dev, 2026-11-27: Grok Bot's white logo vanished on a light screen ("is there a way we can get a light mode and
    // dark mode image").
    windowOf(1440);
    const drawn = async (scheme: "light" | "dark") => {
      resetBotPictures();
      const pictureReads: string[] = [];
      const io = {
        read: async (path: string) => {
          const text = path === "bots/grok-bot/about.md" ? "---\nholder: Grok Bot\nbot: grok\navatar: upload-000000000000000b.png\navatar-dark: upload-000000000000000d.png\n---\n" : mockNoteText[path] ?? "# Empty\n";
          return { text, etag: "e", readOnly: false };
        },
        write: async () => ({}),
        picture: async (_note: string, leaf: string) => (pictureReads.push(leaf), "data:image/png;base64,AAAA"),
        pictureKey: (leaf: string) => `ws-test|${leaf}`,
      };
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      roots.push(() => {
        act(() => root.unmount());
        container.remove();
      });
      const route: MailRoute = { open: true, workspaceId: "ws-test", me: "@nora", openMail: () => {}, openHome: () => {}, openThread: () => {}, closeMail: () => {}, toggle: () => {} };
      const fixture = { load: async () => ({ notes: ROWS, complete: true }), io };
      await act(async () => {
        root.render(createElement(ThemeProvider, { scheme, children: createElement(MailPage, { route, compact: false, onOpen: () => {}, onClose: () => {}, fixture }) }));
      });
      for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
      return pictureReads;
    };
    expect(await drawn("dark")).toEqual(["upload-000000000000000d.png"]);
    expect(await drawn("light")).toEqual(["upload-000000000000000b.png"]);
  });

  test("a bot whose card names a new logo is drawn with it the next time the page opens", async () => {
    // Dev, 2026-11-26: Tex Quality's card named its brown logo, and Agent Mail kept drawing the teal one it read first.
    windowOf(1440);
    resetBotPictures();
    noteAvatar("ws-test|bots/grok-bot/about.md", "upload-0123456789abcdef.png");
    const pictureReads: string[] = [];
    const io = {
      read: async (path: string) => ({
        text: path === "bots/grok-bot/about.md" ? "---\nholder: Grok Bot\nbot: grok\navatar: upload-fedcba9876543210.webp\n---\n" : mockNoteText[path] ?? "# Empty\n",
        etag: "e",
        readOnly: false,
      }),
      write: async () => ({}),
      picture: async (note: string, leaf: string) => {
        pictureReads.push(leaf);
        return "data:image/png;base64,AAAA";
      },
      pictureKey: (leaf: string) => `ws-test|${leaf}`,
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    const route: MailRoute = { open: true, workspaceId: "ws-test", me: "@nora", openMail: () => {}, openHome: () => {}, openThread: () => {}, closeMail: () => {}, toggle: () => {} };
    await act(async () => {
      root.render(createElement(MailPage, { route, compact: false, onOpen: () => {}, onClose: () => {}, fixture: { load: async () => ({ notes: ROWS, complete: true }), io } }));
    });
    for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(pictureReads).toContain("upload-fedcba9876543210.webp");
  });

  test("a bot the Areas page already drew is drawn at once in Agent Mail", async () => {
    windowOf(1440);
    resetBotPictures();
    noteAvatar("ws-test|bots/grok-bot/about.md", "upload-0123456789abcdef.png");
    const cardReads: string[] = [];
    const io = {
      read: async (path: string) => {
        if (path.endsWith("about.md")) cardReads.push(path);
        const text = path === "bots/grok-bot/about.md" ? "---\nholder: Grok Bot\nbot: grok\navatar: upload-0123456789abcdef.png\n---\n" : mockNoteText[path] ?? "# Empty\n";
        return { text, etag: "e", readOnly: false };
      },
      write: async () => ({}),
      picture: async () => "data:image/png;base64,AAAA",
      pictureKey: (leaf: string) => `ws-test|${leaf}`,
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    const route: MailRoute = { open: true, workspaceId: "ws-test", me: "@nora", openMail: () => {}, openHome: () => {}, openThread: () => {}, closeMail: () => {}, toggle: () => {} };
    await act(async () => {
      root.render(createElement(MailPage, { route, compact: false, onOpen: () => {}, onClose: () => {}, fixture: { load: async () => ({ notes: ROWS, complete: true }), io } }));
    });
    for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(cardReads).toEqual(["bots/grok-bot/about.md"]);
    expect(one("mail-row-face-bots/grok-bot/mail/nora.md").querySelectorAll('[data-testid="owner-face-logo"]')).toHaveLength(1);
  });

  test("a bot's own line names the bot alone, never the app it wrote from", async () => {
    // Dev, 2026-11-26: "Tex Quality  @nora's Cursor": the bot is who wrote it.
    mockNoteText["bots/grok-bot/mail/nora.md"] = "# Mail with Grok Bot\n\n```mail\n- 2026-11-25T19:10:00.000Z @nora to everyone: New logo?\n- 2026-11-25T19:12:00.000Z grok-bot (Cursor · @nora) to everyone [used 1%]: Logo updated.\n```\n";
    windowOf(1440);
    await mountPage(false);
    await press(one("mail-row-bots/grok-bot/mail/nora.md"));
    for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    const thread = strip(one("mail-thread").textContent);
    expect(thread).toContain("Logo updated.");
    expect(thread).not.toContain("Cursor");
    delete mockNoteText["bots/grok-bot/mail/nora.md"];
  });

  test("a read-only memo says who can post, and takes words only from them (Dev, 2026-11-30)", async () => {
    const before = mockNoteText["areas/finance/mail/nora.md"]!;
    mockNoteText["areas/finance/mail/nora.md"] = `---\nread_only: true\n---\n\n${before}`;
    mockNoteText["areas/finance/about.md"] = '---\nowner: "@wren"\ndelegate: finance\n---\n\n# Finance\n';
    try {
      windowOf(1440);
      await mountPage(false);
      await press(one("mail-row-areas/finance/mail/nora.md"));
      for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
      const input = one("mail-input") as HTMLTextAreaElement;
      expect(input.getAttribute("placeholder")).toBe("Read-only. Only @wren and finance can post here.");
      expect(input.hasAttribute("readonly") || input.disabled).toBe(true);
      // The owner writes there.
      mockNoteText["areas/finance/about.md"] = '---\nowner: "@nora"\n---\n\n# Finance\n';
      roots.splice(0).forEach((unmount) => unmount());
      await mountPage(false);
      await press(one("mail-row-areas/finance/mail/nora.md"));
      for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
      expect((one("mail-input") as HTMLTextAreaElement).getAttribute("placeholder")).not.toMatch(/Read-only/);
    } finally {
      mockNoteText["areas/finance/mail/nora.md"] = before;
      delete mockNoteText["areas/finance/about.md"];
    }
  });

  test("on a phone the list is the page, and a conversation takes the whole screen with a way back", async () => {
    windowOf(390);
    await mountPage(true);
    expect(all("mail-thread")).toHaveLength(0);
    await press(one("mail-row-bots/grok-bot/mail/nora.md"));
    expect(all("mail-list")).toHaveLength(0);
    expect(all("mail-back")).toHaveLength(1);
    await press(one("mail-back"));
    expect(all("mail-list")).toHaveLength(1);
  });
});

// Dev2, 2026-11-28: bots grouped by owner. A bot in an owner's folder is the mail name its own lines are signed with.
describe("a bot in an owner's folder", () => {
  test("is named by its signed mail name, and Wren's Muse is said as such", () => {
    const wrens = placeOf("bots/wren/muse/mail/nora.md", "areas");
    expect(wrens).toEqual({ kind: "bot", bot: "muse", owner: "wren" });
    const row = (path: string, joined: string[]) => ({ path, joined, last: null }) as unknown as MailNoteRow;
    const [mine, noras] = conversationsOf([row("bots/wren/muse/mail/nora.md", ["@nora", "muse-wren"]), row("bots/nora/muse/mail/kim.md", ["@kim", "muse"])], "areas", "@nora");
    expect(mine!.place).toEqual({ kind: "bot", bot: "muse-wren", owner: "wren" });
    expect(mine!.title).toBe("You ↔ Wren's Muse");
    expect(noras!.place).toEqual({ kind: "bot", bot: "muse", owner: "nora" });
    expect(noras!.other).toBe("Muse");
    expect(placeOf("bots/beth/mail/nora.md", "areas")).toEqual({ kind: "bot", bot: "beth" });
  });
});
