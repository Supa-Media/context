/**
 * @jest-environment jsdom
 */

/**
 * AGENT MAIL'S MORE SETTINGS ARE THE BOTS PAGE'S.
 *
 * Seyi, 2026-12-24: "can we use the same bot panel as the /mail page?" The panel was one, but Agent Mail's More settings
 * left out where a bot works, its routines, its backup and Refresh. They are the same rows now, over what Agent Mail
 * reads for itself. Sabotage: not asking for the area's own routines folder fails the first test; drawing before the
 * areas are read fails the second. Fake names only.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { LiveBotMore } from "../../../../packages/mail/screens/app/live/LiveBotMore";
import { botsOf } from "../../features/console/files/folderPage/bots/bots";
import type { FolderListSource, ListNote, ListSource } from "../../features/console/files/listBlock/model";
import { one, strip } from "../projectPage/fixtures";

jest.mock("../../../../packages/mail/screens/page/useMailIO", () => ({ useMailIO: () => ({}) }));
jest.mock("../../features/console/files/useWriteNote", () => ({ useWriteNote: () => async () => undefined }));
jest.mock("../../features/console/files/folderPage/useAreaRoutineState", () => ({ useAreaRoutineState: () => ({ state: null }) }));

const CARD: ListNote = { path: "bots/nora/wren/about.md", properties: { kind: "agent", holder: "Wren", bot: "claude", belongs_to: "@nora", reach: "mail" } };
const AREA: ListNote = { path: "areas/garden/about.md", properties: { owner: "Wren" } };
const ROUTINE: ListNote = { path: "areas/garden/routines/every-day/water-the-beds.md", properties: {} };

let unmount: (() => void) | null = null;
afterEach(() => unmount?.());

async function draw(load: (folder: string) => Promise<ListSource | null>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
  const source: FolderListSource = { load };
  const bot = botsOf("areas", [CARD], "@nora")[0]!;
  await act(async () => root.render(createElement(LiveBotMore, { bot, root: "areas", held: [CARD], hooks: [], source, workspaceId: "w1", workspace: "acme", me: "@nora", canEdit: true, managed: true, open: () => undefined })));
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  return container;
}
const listed = (notes: ListNote[]) => ({ notes, complete: true }) as unknown as ListSource;

describe("a bot's More settings in Agent Mail", () => {
  test("says where it works, its routines, its backup, and offers Refresh", async () => {
    // As a folder page reads: the routine is too deep for the areas' own read.
    const container = await draw(async (folder) => listed(folder === "areas" ? [AREA] : folder === "areas/garden/routines" ? [ROUTINE] : []));
    const words = strip(one("bot-more", container).textContent);
    expect(words).toContain("Works inGarden");
    expect(words).toContain("Routines1");
    expect(words).toContain("Backup botNone");
    expect(one("bot-panel-refresh", container)).not.toBeNull();
  });

  test("claims nothing about where it works before the areas are read", async () => {
    const container = await draw(() => new Promise(() => undefined));
    expect(container.querySelector('[data-testid="bot-more"]')).toBeNull();
    expect(strip(container.textContent)).not.toContain("No area yet");
  });
});
