/**
 * @jest-environment jsdom
 */

/**
 * AGENT MAIL SAYS THE SAME OF A BOT ON TEX'S SYSTEM AS THE BOTS PAGE (SUPA-367; one-bot-panel.md).
 *
 * Its panel has the bot's own "How it runs" rows when its card says Tex, and the runner's facts when it doesn't. Sabotage: returning
 * the plain view from `useLiveBot` fails the first test; ignoring the card's `system:` fails the second. Fake names only.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("convex/react", () => {
  const client = { watchQuery: () => ({ localQueryResult: () => [], onUpdate: () => () => undefined }) };
  return { useQuery: () => [], useAction: () => async () => null, useMutation: () => async () => null, useConvex: () => client, useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) };
});
jest.mock("../../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No gateway in a test");
  },
}));

import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useLiveBot } from "../../../../packages/mail/screens/app/live/useLiveBot";
import { BotDetails } from "../../../../packages/mail/screens/app/parts/BotDetails";
import type { MailParty } from "../../../../packages/mail/screens/app/data/types";
import type { FolderListSource, ListNote, ListSource } from "../../features/console/files/listBlock/model";
import { all, one, press, strip } from "../projectPage/fixtures";

const CARD: ListNote = { path: "bots/nora/wren/about.md", properties: { kind: "agent", holder: "Wren", bot: "claude", belongs_to: "@nora", system: "tex", harness: "claude-code", runs_on: "computer", computer: "any" } };
const PARTY = { id: "wren", name: "Wren", kind: "bot" } as unknown as MailParty;

let unmount: (() => void) | null = null;
afterEach(() => unmount?.());

async function draw(card = CARD) {
  const writes: unknown[] = [];
  const source = { load: async (folder: string) => ({ notes: folder.startsWith("bots") ? [card] : [], complete: true }) as unknown as ListSource, setProperties: async (path: string, changes: unknown) => (writes.push([path, changes]), null) } as unknown as FolderListSource;
  const Panel = () => {
    const bot = useLiveBot({ party: PARTY, workspaceId: "w1", workspace: "acme", me: "@nora", source, canEdit: true, onOpen: () => undefined });
    return createElement(BotDetails, { face: null, name: "Wren", seat: "", sign: undefined, bot, file: null, onFile: () => undefined, links: [] });
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
  await act(async () => root.render(createElement(Panel)));
  for (let i = 0; i < 3; i += 1) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  return { container, writes };
}

test("its panel is the Bots page's: how it runs, and a change written to its card", async () => {
  const { container, writes } = await draw();
  expect(strip(one("agent-mail-bot-status", container).textContent)).toBe("StatusAnswers on any of your computers");
  await press(one("bot-tab-settings", container));
  expect(all("bot-answers", container)).toHaveLength(1);
  await press(one("bot-answers-only-switch", container));
  expect(writes).toEqual([["bots/nora/wren/about.md", [["only_my_computers", "on"]]]]);
});

test("one still on the bot runner has nothing new drawn", async () => {
  const { container } = await draw({ ...CARD, properties: { ...CARD.properties, system: "runner" } });
  expect(strip(container.textContent)).toContain("Settings");
  expect(all("bot-answers", container)).toHaveLength(0);
  expect(all("bot-work", container)).toHaveLength(0);
});
