import type { FolderListSource, ListNote, PropertyValue } from "@context/sdk/folder";
import type { ReachKind } from "@context/shared/src/areaBots.cjs";
import type { Seat } from "@context/shared/src/areaLines.cjs";
import type { BotCard } from "@context/shared/src/botFolders.cjs";
import type { BotRuntime } from "@context/shared/src/botPresence.cjs";
import type { Face } from "./faces";

export type { FileEntry, FolderListSource, ListNote, PropertyValue } from "@context/sdk/folder";
export type PropertyChanges = readonly (readonly [string, PropertyValue | null])[];
export function toFileError(problem: unknown): { code: string };
export function isReadCancelled(error: unknown): boolean;
export function projectsFolderNow(): string;
export function cachedFolder(source: FolderListSource, folder: string): { notes: readonly ListNote[] } | undefined;
export function readFolder(source: FolderListSource, folder: string, fresh?: boolean): Promise<{ notes: readonly ListNote[]; complete: boolean }>;

/**
 * The folder reads, and who may own a note. Without `searchOwners` nobody can be told to have left the workspace, and
 * the environments of people who left would be offered again.
 */
export interface BotsSource extends FolderListSource {
  searchOwners?: OwnerSearch;
}

/** The directory can offer writes only where its host supplies them. */
export interface FolderPageHost {
  readonly workspaceId: string;
  readonly botOwnerHandle?: string | undefined;
  readonly botsOnTex?: { readonly tex: boolean };
  readonly source: BotsSource & {
    setProperty?(path: string, key: string, value: string | null): Promise<string | null>;
    readPicture?(notePath: string, leaf: string): Promise<string | null>;
    storePicture?(picture: { bytes: ArrayBuffer; contentType: string }): Promise<{ leaf: string } | { error: string }>;
  };
  readonly tasks?: {
    io: {
      create(path: string, text: string): Promise<unknown>;
      makeFolder?(path: string): Promise<unknown>;
    };
    refresh(paths: string[]): void;
  };
}

export interface AreaNode {
  readonly seat: Pick<Seat, "folder" | "name" | "ownOwner" | "delegate" | "owner" | "modes">;
  readonly areas: readonly AreaNode[];
}
export interface AreaReader {
  areaTree(folder: string, root: string, notes: readonly ListNote[]): AreaNode;
}
export const AREAS: AreaReader | null;
export function useAreasOn(): boolean | "pending";
export function areaTitle(name: string): string;

export const BOTS_FOLDER: "bots";
export function botsFolder(root: string): string;
export function botsFolderOfBot(root: string, path: string, notes?: readonly ListNote[]): string | null;
export function botCardsIn(root: string, notes: readonly ListNote[]): readonly BotCard[];
export function isBotCardPath(root: string, path: string): boolean;
export function cardSlug(holder: string): string;
export function agentName(typed: string): { name: string } | { problem: string };
export type OwnerSearch = (query: string, prefer: readonly string[]) => Promise<{ people: readonly { value: string }[]; truncated: boolean }>;

/** A new bot keeps the other fields of the card the console supplied. */
export interface Card {
  readonly holder: string;
  readonly kind: "person" | "agent";
  readonly bot: string;
  readonly belongsTo: string;
  readonly reach: ReachKind;
  readonly assistant?: string;
  readonly avatar: string;
  readonly runtime?: BotRuntime;
  readonly checksEvery?: number;
  readonly managedBatch?: number;
  readonly paused?: boolean;
}
export function cardOf(holder: string, kind: Card["kind"], root: string, notes: readonly ListNote[], path?: string): Card & { readonly path: string };

interface Holders {
  cardChanges(card: Card): PropertyChanges;
  useHolders(input: {
    root: string;
    folder: string;
    notes: readonly ListNote[];
    agents: readonly string[];
    people: OwnerSearch;
    faceOf(owner: string | null): Face;
    host?: FolderPageHost | undefined;
    directory?: { readonly me?: string | undefined } | undefined;
  }): {
    cardNotes: readonly ListNote[];
    cardFor(holder: string, kind: "agent"): { creates: boolean };
    faceOf(owner: string | null): Face;
    senderFace(sender: string): Face | null;
    me: string | undefined;
  };
}
export const cardChanges: Holders["cardChanges"];
export const useHolders: Holders["useHolders"];

export function clockAt(ms: number, now: number): string;
export function useAreaRoutineState(asking: boolean, paths: string): { state: RoutineStateNow };
export type RoutineStateNow = "loading" | null | {
  /** Supplied by pages that pass along the whole week. */
  readonly week?: string;
  readonly usage?: readonly unknown[];
  readonly routines: readonly {
    bot: string | null;
    lastAt: number | null;
    answeredAt: number | null;
    outcome: "sent" | "held" | "no_bot" | "failed" | null;
  }[];
  readonly checks: readonly { bot: string; at: number }[];
  readonly inbox?: readonly { bot: string; count: number; unread: number; unreadSince?: number }[];
  readonly feedback?: readonly BotFeedback[];
  readonly scorecards?: readonly BotScorecard[];
  readonly obligations?: ObligationWindows;
};

export interface ScorecardWindow {
  readonly days: number;
  readonly requests: number;
  readonly answers: number;
  readonly requestsPerDay: number;
  readonly answersPerDay: number;
  readonly answered: number;
  readonly closed: number;
  readonly waiting: number;
  readonly averageMs: number | null;
  readonly medianMs: number | null;
  readonly p90Ms: number | null;
  readonly notes: number;
  readonly routines: number;
}

export interface BotScorecard {
  readonly bot: string;
  readonly open: number;
  readonly oldestAt: number | null;
  readonly windows: readonly ScorecardWindow[];
  readonly days: readonly { day: string; requests: number; answers: number }[];
}

/**
 * A kudos or critique one bot gave another (`apps/mcp/src/workspaceStore/botFeedback.js`). The gateway sends these
 * only to a person who may change the workspace, in the app; no bot reads them.
 */
export interface BotFeedback {
  readonly giver: string;
  readonly recipient: string;
  readonly day: string;
  readonly kind: "kudos" | "critique";
  readonly reason: string;
  readonly evidence: string;
  readonly link: string | null;
  readonly at: number;
}

export interface BotObligations {
  readonly bot: string;
  readonly opened: number;
  readonly fulfilled: number;
  readonly cleared: number;
  readonly reassigned: number;
  readonly stale: number;
  readonly open: number;
  readonly oldestOpenMs: number | null;
  readonly medianMs: number | null;
  readonly p95Ms: number | null;
  readonly flags: readonly ("stalled" | "silent" | "overloaded" | "split")[];
}

/** The two windows the gateway sends. */
export interface ObligationWindows {
  readonly day: readonly BotObligations[];
  readonly week: readonly BotObligations[];
}
