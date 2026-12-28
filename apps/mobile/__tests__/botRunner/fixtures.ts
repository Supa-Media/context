/**
 * The bot runner tests' shared pieces: a Cloudflare bot's card, the runner's status, an in-memory `BotRunIO` that
 * records each ask, and the bot panel and Bots page mounted through react-native-web. Fake names and values only.
 */

import { afterEach } from "@jest/globals";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BotPanelOrgProvider, type BotPanelOrg } from "../../features/console/files/folderPage/areas/botPanelOrg";
import { BotPanel } from "../../features/console/files/folderPage/areas/BotPanel";
import { BotsPage } from "../../features/console/files/folderPage/areas/BotsPage";
import { BotLookupsScope, botLookups } from "../../features/console/files/folderPage/areas/botHealth";
import { botsOf } from "../../features/console/files/folderPage/areas/bots";
import type { RunHealth, RunStatus } from "../../features/console/files/folderPage/areas/runSetup";
import type { BotRunIO } from "../../features/console/files/folderPage/areas/useBotRunIO";
import type { FolderListSource, ListNote } from "../../features/console/files/listBlock/model";
import type { PropertyChanges } from "../../features/console/files/folderPage/useFolderPage";
import { one, press, strip } from "../projectPage/fixtures";

export const unmounts: Array<() => void> = [];
afterEach(() => {
  while (unmounts.length > 0) unmounts.pop()!();
});

export const CARD = { holder: "Steve Jobs", kind: "agent", bot: "claude", belongs_to: "@nora", runs_on: "cloudflare", harness: "claude-code", model: "claude-sonnet-5-5", billing: "subscription", plan: "max-20x", daily_limit: "10" };
export const notesWith = (props: Record<string, string>): ListNote[] => [
  { path: "areas/about.md", properties: { agents: ["Steve Jobs"] } },
  { path: "bots/steve-jobs/about.md", properties: props },
];

export const status = (state: "idle" | "paused", spentUsd: number, health: RunHealth = { ok: true }): RunStatus => ({
  on: true,
  run: { state, spentUsd, raisedUsd: 0, tokensIn: 1_200_000, tokensOut: 80_000, runsToday: 3, lastRunAt: null, lastError: null, health, workspace: { kept: true, at: Date.now() - 2 * 3_600_000 } },
  key: { saved: true, billing: "subscription", ends: "x7Qa" },
});

export function fakeIO(answer: RunStatus): BotRunIO & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    status: async (bot) => (calls.push(["status", bot]), answer),
    raise: async (bot) => (calls.push(["raise", bot]), { raisedUsd: 5 }),
    wake: async (bot) => (calls.push(["wake", bot]), { ok: true }),
    urgent: async (bot) => (calls.push(["urgent", bot]), { sender: "@nora", at: new Date().toISOString(), path: "bots/steve-jobs/mail/nora.md" }),
    chat: async (bot) => (calls.push(["chat", bot]), { sender: "@nora", at: new Date().toISOString(), path: "bots/steve-jobs/mail/nora.md" }),
    reset: async (bot) => (calls.push(["reset", bot]), { dropped: true }),
    key: async (bot, billing, secret) => (calls.push(["key", bot, billing, secret]), { ends: secret.slice(-4) }),
    loginStart: async (bot) => (calls.push(["login-start", bot]), { loginId: "l1", url: "about:blank" }),
    loginFinish: async (bot, loginId, code) => (calls.push(["login-finish", bot, loginId, code]), { ends: "abcd" }),
    secrets: async (bot, environment) => (calls.push(["secrets", bot, environment]), { secrets: [{ environment, host: "registry.npmjs.org", header: "Authorization", scheme: "Bearer" }] }),
    saveSecret: async (bot, secret) => (calls.push(["secret", bot, secret]), { host: secret.host }),
    removeSecret: async (bot, environment, host) => (calls.push(["secret-remove", bot, environment, host]), { removed: true }),
  };
}

export async function render(element: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  unmounts.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const lookups = botLookups([], { week: "2026-12-07", routines: [], usage: [], checks: [] }, Date.now());
  await act(async () => root.render(createElement(BotLookupsScope, { lookups, children: element })));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return container;
}

export async function panel(options: { org?: BotPanelOrg; run?: BotRunIO; props?: Record<string, string>; me?: string; notes?: ListNote[]; open?: (path: string) => void; editEnvironment?: (name: string | null) => void; openChat?: () => void } = {}) {
  const writes: Array<[string, PropertyChanges]> = [];
  const notes = [...notesWith(options.props ?? CARD), ...(options.notes ?? [])];
  const bot = botsOf("areas", notes, options.me ?? "@nora")[0]!;
  const element = createElement(BotPanel, {
    bot,
    root: "areas",
    notes,
    conversations: [],
    threads: new Map(),
    width: 360,
    canEdit: true,
    me: options.me ?? "@nora",
    faceOf: () => ({ kind: "person" as const, name: "Nora" }),
    chooseMany: async (target: string, changes: PropertyChanges) => (writes.push([target, changes]), null),
    open: options.open ?? (() => undefined),
    onClose: () => undefined,
    ...(options.editEnvironment === undefined ? {} : { editEnvironment: options.editEnvironment }),
    ...(options.openChat === undefined ? {} : { openChat: options.openChat }),
    ...(options.run === undefined ? {} : { run: options.run }),
  });
  const container = await render(options.org === undefined ? element : createElement(BotPanelOrgProvider, { value: options.org, children: element }));
  // The rest of how it runs is under More settings, already open for a row its person left to read a note.
  if (strip(one("bot-panel-more", container).textContent).includes("More")) await press(one("bot-panel-more", container));
  return { container, writes };
}


/** The Bots page over Nora's one Cloudflare bot and any notes beside it. */
export const page = (io: BotRunIO, options: { me?: string; props?: Record<string, string>; notes?: ListNote[]; compact?: boolean; read?: (path: string) => Promise<{ text: string; encrypted: boolean } | null>; create?: (path: string, text: string) => Promise<unknown>; /** The page's own notes, in place of Nora's card and `notes`. */ all?: ListNote[]; source?: FolderListSource; chooseMany?: (path: string, changes: PropertyChanges) => Promise<string | null>; only?: string; org?: BotPanelOrg; onPanel?: (panel: ((width: number) => ReactNode) | null) => void } = {}) =>
  render(
    createElement(BotPanelOrgProvider, { value: options.org ?? null, children: createElement(BotsPage, {
      root: "areas",
      notes: options.all ?? [...notesWith(options.props ?? CARD), ...(options.notes ?? [])],
      ...(options.source === undefined ? {} : { source: options.source }),
      ...(options.only === undefined ? {} : { only: options.only }),
      ...(options.onPanel === undefined ? {} : { onPanel: options.onPanel }),
      compact: options.compact ?? true,
      canEdit: true,
      me: options.me ?? "@nora",
      faceOf: () => ({ kind: "person" as const, name: "Nora" }),
      label: (owner: string) => owner,
      chooseMany: options.chooseMany ?? (async () => null),
      open: () => undefined,
      run: io,
      ...(options.read === undefined ? {} : { read: options.read }),
      ...(options.create === undefined ? {} : { create: options.create }),
    }) }),
  );
