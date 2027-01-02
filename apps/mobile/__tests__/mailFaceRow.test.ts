/**
 * @jest-environment jsdom
 */

/**
 * AGENT MAIL'S FACE ROW: WHO IS TALKING, THEN WHAT THEY SAID.
 *
 * Seyi, via Dev, 2026-11-29: "see your bots horizontally that are active first, click on them and then it filters to
 * their chats, before you click on a main chat you can see a view with their entire combined history"; "there should
 * also be an area view"; "an area is like a sum total of its sub areas ... you click on it and then it expands the sub
 * areas, so I can click on sub areas to just see the sub areas. But if I click on the conglomerate, I see the
 * conglomerate."
 *
 * Sabotage, each confirmed to fail a case here:
 *  - sort the row oldest first and "the newest bot leads" fails;
 *  - drop sub-areas from an area's count and "an area is the sum of its sub-areas" fails;
 *  - let the combined history keep its box and "the combined history is read-only" fails.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("convex/react", () => ({
  useAction: () => async () => ({}),
  useQuery: () => [],
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => ({ accessToken: "fake-token" }),
}));

import { MailPage } from "../../../packages/mail/screens/page/MailPage";
import type { MailRoute } from "../../../packages/mail/screens/page/MailRouteContext";
import { areaFacets, botFacets, botsIn, combinedConversation, facetAge, inFacet, openArea } from "../../../packages/mail/screens/page/facets";
import { conversationsOf, type MailNoteRow } from "../../../packages/mail/screens/page/model";
import { forgetMail } from "../../../packages/mail/screens/page/useMailNotes";
import { all, one, press, strip, windowOf } from "./projectPage/fixtures";

const NOW = Date.parse("2026-11-30T04:00:00.000Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

const ROWS: MailNoteRow[] = [
  { path: "areas/devops/mail/workhorse.md", count: 2, joined: ["workhorse", "pipeline"], last: { at: at(3), from: "pipeline", to: "everyone", used: 0, text: "Live." } },
  { path: "areas/devops/Architecture/mail/workhorse.md", count: 2, joined: ["workhorse", "architect"], last: { at: at(30), from: "architect", to: "workhorse", used: 0, text: "Reviewed." } },
  { path: "areas/devops/Velocity/mail/speed.md", count: 1, joined: ["speed"], last: { at: at(120), from: "speed", to: "everyone", used: 0, text: "p95 410 ms." } },
  { path: "areas/growth/mail/poke.md", count: 1, joined: ["poke"], last: { at: at(60), from: "poke", to: "everyone", used: 0, text: "Video picked." } },
  { path: "bots/grok-bot/mail/nora.md", count: 1, joined: ["@nora", "grok-bot"], last: { at: at(10), from: "grok-bot", to: "everyone", used: 0, text: "On it." } },
  { path: "products/plan.md", count: 1, joined: ["builder"], last: { at: at(5), from: "builder", to: "everyone", used: null, text: "Draft up." } },
];

const TEXT: Record<string, string> = {
  "areas/devops/mail/workhorse.md": `# Mail\n\n\`\`\`mail\n- ${at(20)} workhorse (Workhorse · @nora) to pipeline: Please take PR 12 live.\n- ${at(3)} pipeline (Pipeline · @nora) to everyone: Live.\n\`\`\`\n`,
  "areas/devops/Architecture/mail/workhorse.md": `# Mail\n\n\`\`\`mail\n- ${at(40)} workhorse (Workhorse · @nora) to architect: Review the split?\n- ${at(30)} architect (Architect · @nora) to workhorse: Reviewed.\n\`\`\`\n`,
  "areas/devops/Velocity/mail/speed.md": `# Mail\n\n\`\`\`mail\n- ${at(120)} speed (Speed · @nora) to everyone: p95 410 ms.\n\`\`\`\n`,
};

describe("the row", () => {
  const list = conversationsOf(ROWS, "areas", "@nora");

  test("the newest bot leads, and a bot is every agent in the mail, never a person, Context or a helper", () => {
    expect(botFacets(list, ).map((facet) => facet.key)).toEqual(["pipeline", "workhorse", "builder", "grok-bot", "architect", "poke", "speed"]);
    expect(botsIn({ place: { kind: "note" }, joined: ["@nora", "context", "claude-via-grok-bot-a3f1"], last: null })).toEqual([]);
    expect(botFacets(list).find((facet) => facet.key === "workhorse")!.count).toBe(2);
  });

  test("an area is the sum of its sub-areas, and its sub-areas are listed under it, newest first", () => {
    const areas = areaFacets(list, "areas");
    expect(areas.map((facet) => [facet.key, facet.count])).toEqual([
      ["areas/devops", 3],
      ["areas/growth", 1],
    ]);
    expect(areas[0]!.subs.map((sub) => sub.key)).toEqual(["areas/devops/Architecture", "areas/devops/Velocity"]);
    // The parent's own mail and every sub-area's are its; a sub-area's are only its own.
    expect(list.filter((each) => inFacet(each, "areas", "areas/devops")).map((each) => each.path)).toHaveLength(3);
    expect(list.filter((each) => inFacet(each, "areas", "areas/devops/Velocity")).map((each) => each.path)).toEqual(["areas/devops/Velocity/mail/speed.md"]);
    // Picking a sub-area keeps its parent open.
    expect(openArea(areas, "areas/devops/Velocity")).toBe("areas/devops");
  });

  test("a combined history reads every note of the facet's conversations, as one", () => {
    const facet = areaFacets(list, "areas")[0]!;
    const combined = combinedConversation(facet, list, "areas")!;
    expect([...combined.paths!].sort()).toEqual(["areas/devops/Architecture/mail/workhorse.md", "areas/devops/Velocity/mail/speed.md", "areas/devops/mail/workhorse.md"]);
    expect(combined.title).toBe("Devops");
  });

  test("a face says how long since its newest mail, and Active inside fifteen minutes", () => {
    expect(facetAge(at(3), NOW)).toBe("Active");
    expect(facetAge(at(30), NOW)).toBe("30 min");
    expect(facetAge(at(120), NOW)).toBe("2 h");
  });
});

describe("the page", () => {
  const roots: (() => void)[] = [];
  afterEach(() => {
    for (const unmount of roots.splice(0)) unmount();
  });

  async function mount() {
    forgetMail();
    windowOf(1440);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    const route: MailRoute = { open: true, workspaceId: "ws-faces", me: "@nora", openMail: () => {}, openHome: () => {}, openThread: () => {}, closeMail: () => {}, toggle: () => {} };
    const io = { read: async (path: string) => ({ text: TEXT[path] ?? "# Empty\n", etag: "e", readOnly: false }), write: async () => ({}) };
    const fixture = { load: async () => ({ notes: ROWS, complete: true }), io };
    await act(async () => {
      root.render(createElement(MailPage, { route, compact: false, onOpen: () => {}, onClose: () => {}, fixture }));
    });
    await settle();
  }
  const settle = async () => {
    for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  };

  test("All has no face row; Bots and Areas each have theirs", async () => {
    await mount();
    expect(all("mail-faces-bots")).toHaveLength(0);
    await press(one("mail-tab-mail"));
    await press(one("mail-view-bots"));
    expect(all("mail-faces-bots")).toHaveLength(1);
    expect(all("mail-face-workhorse")).toHaveLength(1);
    await press(one("mail-tab-mail"));
    await press(one("mail-view-areas"));
    expect(all("mail-faces-areas")).toHaveLength(1);
    // Sub-areas wait for their area to be picked.
    expect(all("mail-face-areas/devops/Velocity")).toHaveLength(0);
  });

  test("picking a bot narrows the list to its chats and opens their combined history, read-only", async () => {
    await mount();
    await press(one("mail-tab-mail"));
    await press(one("mail-view-bots"));
    await press(one("mail-face-workhorse"));
    await settle();
    expect(all("mail-combined-row")).toHaveLength(1);
    expect(all("mail-row-areas/devops/mail/workhorse.md")).toHaveLength(1);
    expect(all("mail-row-areas/growth/mail/poke.md")).toHaveLength(0);
    const thread = strip(one("mail-thread").textContent);
    expect(thread).toContain("Please take PR 12 live.");
    expect(thread).toContain("Review the split?");
    expect(thread).toContain("Combined history · 2 chats");
    expect(all("mail-source").length).toBeGreaterThan(0);
    expect(all("mail-input")).toHaveLength(0);
    expect(all("mail-open-note")).toHaveLength(0);
    // A line's chip opens the conversation it is in, with its box.
    await press(all("mail-source")[0]!);
    await settle();
    expect(all("mail-input")).toHaveLength(1);
  });

  test("a note the reader can't open never shows: only listed notes are read, and a refused read is left out", async () => {
    // Billy for App/Web, 2026-11-29: the row and the combined history show only what the reader may already open.
    // The list is the gateway's (`/files/mail`, judged by the object and by canSee); a private note it leaves out is
    // never read here, and a read the app's own note read refuses is dropped.
    TEXT["areas/devops/Secret/mail/workhorse.md"] = `# Mail\n\n\`\`\`mail\n- ${at(1)} workhorse (Workhorse · @nora) to everyone: PRIVATE LINE\n\`\`\`\n`;
    const reads: string[] = [];
    forgetMail();
    windowOf(1440);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    const route: MailRoute = { open: true, workspaceId: "ws-faces-private", me: "@nora", openMail: () => {}, openHome: () => {}, openThread: () => {}, closeMail: () => {}, toggle: () => {} };
    const io = {
      read: async (path: string) => {
        reads.push(path);
        if (path === "areas/devops/Architecture/mail/workhorse.md") throw new Error("forbidden");
        return { text: TEXT[path] ?? "# Empty\n", etag: "e", readOnly: false };
      },
      write: async () => ({}),
    };
    const fixture = { load: async () => ({ notes: ROWS, complete: true }), io };
    await act(async () => {
      root.render(createElement(MailPage, { route, compact: false, onOpen: () => {}, onClose: () => {}, fixture }));
    });
    await settle();
    await press(one("mail-tab-mail"));
    await press(one("mail-view-areas"));
    await press(one("mail-face-areas/devops"));
    await settle();
    const thread = strip(one("mail-thread").textContent);
    expect(reads).not.toContain("areas/devops/Secret/mail/workhorse.md");
    expect(thread).not.toContain("PRIVATE LINE");
    expect(thread).not.toContain("Review the split?");
    expect(thread).toContain("Please take PR 12 live.");
    expect(all("mail-face-areas/devops/Secret")).toHaveLength(0);
  });

  test("picking an area opens its sub-areas; a sub-area shows only its own, and the area again shows them all", async () => {
    await mount();
    await press(one("mail-tab-mail"));
    await press(one("mail-view-areas"));
    await press(one("mail-face-areas/devops"));
    await settle();
    expect(all("mail-face-areas/devops/Velocity")).toHaveLength(1);
    expect(strip(one("mail-thread").textContent)).toContain("p95 410 ms.");
    expect(strip(one("mail-thread").textContent)).toContain("Reviewed.");
    await press(one("mail-face-areas/devops/Velocity"));
    await settle();
    expect(all("mail-row-areas/devops/Velocity/mail/speed.md")).toHaveLength(1);
    expect(all("mail-row-areas/devops/mail/workhorse.md")).toHaveLength(0);
    expect(strip(one("mail-thread").textContent)).not.toContain("Reviewed.");
    await press(one("mail-face-areas/devops"));
    await settle();
    expect(all("mail-row-areas/devops/mail/workhorse.md")).toHaveLength(1);
  });
});
