/** What Mail reads for the bot on the other side of a conversation. */
import type { ReactNode } from "react";
import type { StatusTone } from "@context/sdk/screens";
import type { ReachKind } from "@context/shared/src/areaBots.cjs";
import type { BotRuntime } from "@context/shared/src/botPresence.cjs";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import type { FolderListSource, ListNote } from "./notes";

export interface Bot {
  readonly name: string;
  readonly slug: string;
  readonly card: {
    readonly path: string;
    readonly bot: string;
    readonly reach: ReachKind;
    readonly runtime?: BotRuntime;
    readonly checksEvery?: number;
    readonly paused?: boolean;
    readonly managedBatch?: number;
  };
  readonly mine: boolean;
  readonly whose: string;
  readonly areas: readonly { readonly folder: string }[];
  readonly run?: RunSettings;
  readonly environment?: string | null;
}
export interface HookRow { readonly bot: string }
export interface Helper {
  readonly path: string;
  readonly task: string;
}
export interface BotHealth {
  readonly tone: "ok" | "warn" | "crit" | "quiet";
  readonly word: string;
  readonly bad: boolean;
}
interface Presence {
  readonly minutes?: number;
  readonly paused?: boolean;
  readonly managedBatch?: number;
}

export const BOTS_FOLDER: string;
export function askToAddBot(workspaceId: string): void;
export function legacyBotsFolder(root: string): string;
export function useNotesIn(source: FolderListSource | undefined, folders: readonly string[]): readonly ListNote[] | null;
export function useNotesUnder(source: FolderListSource | undefined, folder: string | null, held: readonly ListNote[]): readonly ListNote[];
export function useBotHelperNotes(source: FolderListSource | undefined, card: string | undefined, held: readonly ListNote[]): readonly ListNote[];
export function helpersOf(bot: Bot, notes: readonly ListNote[]): Helper[];
export function useThreads(paths: readonly string[], read: FolderListSource["readBody"]): ReadonlyMap<string, object>;
export function environmentFolderOf(card: string): string | null;
export function environmentsIn(folder: string | null, notes: readonly ListNote[]): readonly object[];
export function othersEnvironments(source: FolderListSource, card: string, cards: readonly ListNote[]): Promise<readonly object[]>;

/** The runner's answer, also supplied by the sample mailbox. */
export interface RunNow {
  readonly state: "idle" | "waiting" | "running" | "paused" | "off";
  readonly spentUsd: number;
  readonly raisedUsd: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly runsToday: number;
  readonly lastRunAt: number | null;
  readonly lastError: string | null;
  readonly unread?: true;
  readonly health: { readonly ok: true } | { readonly ok: false; readonly why: string; readonly words: string };
  readonly workspace: { readonly kept: boolean; readonly at: number | null };
}
export interface RunPlace {
  readonly computer: { readonly id: string; readonly name: string } | null;
  readonly waiting: { readonly since: number; readonly reason?: string } | null;
  readonly chosen?: { readonly id: string; readonly name: string | null };
}
export interface RunKey {
  readonly saved: boolean;
  readonly billing: string | null;
  readonly ends: string | null;
}
export interface FreshControl {
  readonly fresh: "no" | "pending" | "done";
  readonly freshProblem: string | null;
  startFresh(): void;
  undoFresh(): void;
}
export interface BotRunIO {
  wake(bot: string): Promise<{ ok: true } | { error: string }>;
}
interface Runner extends FreshControl {
  readonly status: undefined | null | { on: false } | { on: true; manual?: true; run: RunNow; key: RunKey; place?: RunPlace };
  raise(): Promise<string | null>;
  sealed(key: RunKey): void;
}
export function useBotRunIO(workspaceId: string): BotRunIO | undefined;
export function runOfCard(properties: Record<string, never>, app: string): RunSettings;
export function serverFlash(run: RunSettings): boolean;
export function harnessWords(run: RunSettings): string;
export function placeStatus(place: RunPlace | null, running: boolean): { tone: StatusTone; words: string; more?: string } | null;
export function idlePlace(place: RunPlace | null): string | null;
export function healthLine(health: RunNow["health"]): { reason: string } | null;
export function agoWords(at: number): string;

/** The area reader, routine state and lookups travel from one host call to the next intact. */
export const AREAS: object | null;
type Routines = object | "loading" | null;
export function useAreaRoutineState(asking: boolean, again: string): { state: Routines };
export interface Conversation { readonly path: string }
interface Directory {
  botsOf(root: string, notes: readonly ListNote[], me: string | undefined, areas?: typeof AREAS): Bot[];
  withHooks(bots: readonly Bot[], hooked: ReadonlySet<string> | undefined): Bot[];
  conversationsOf(root: string, notes: readonly ListNote[], bots: readonly Bot[], me: string | undefined, areas?: typeof AREAS): Conversation[];
  mailOfBot(bot: Bot, conversations: readonly Conversation[]): Conversation[];
  botLookups(rows: readonly HookRow[] | undefined, state: Routines, now: number): object;
  BotLookupsScope(props: { lookups: object | undefined; children: ReactNode }): ReactNode;
  botHealth(row: HookRow | null, runs: readonly object[], now: number, facts?: Presence & { reach?: string | null }): BotHealth;
  isLive(helper: Helper): boolean;
  useBotRun(io: BotRunIO | undefined, bot: string): Runner;
}
export function cardPresence(card: Bot["card"]): Presence;
export const botsOf: Directory["botsOf"];
export const withHooks: Directory["withHooks"];
export const conversationsOf: Directory["conversationsOf"];
export const mailOfBot: Directory["mailOfBot"];
export const botLookups: Directory["botLookups"];
export const BotLookupsScope: Directory["BotLookupsScope"];
export const botHealth: Directory["botHealth"];
export const isLive: Directory["isLive"];
export const useBotRun: Directory["useBotRun"];
