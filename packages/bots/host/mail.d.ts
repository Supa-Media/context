/** The bot panel shared with Mail, and the conversations Bots can read and update. */
import type { ReactNode } from "react";
import type { ListNote } from "@context/sdk/folder";
import type { StatusTone } from "@context/sdk/screens";
import type { BotSign } from "@context/shared/src/botSign.cjs";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import type { BotRuntime } from "@context/shared/src/botPresence.cjs";
import type { Network } from "@context/shared/src/botEnvironment.cjs";
import type { PropertyChanges } from "./folder";

export interface Thread {
  readonly refreshedAt?: string | null;
}
export function threadOf(text: string): Thread;
export function senderOf(path: string): string;
type Written = { text: string } | { error: string };
export function firstMailNote(bot: string, sender: string, words: string): Written;
export function withMail(text: string, from: string, words: string): Written;
export function useMailIO(workspaceId: string): {
  read(path: string): Promise<{ text: string; etag: string; encrypted?: boolean }>;
  write(path: string, text: string, expectedEtag?: string): Promise<unknown>;
};

/** For a first message Bots keeps the home address and sets only the recipient. */
export const MAIL_HOME: { readonly to: string | null };
export function useMailRoute(): {
  openThread(path: string): void;
  go?(address: typeof MAIL_HOME, how: "push"): void;
} | undefined;

export function useMailLook(): { compact: boolean; row: number; sub: number; meta: number };
export function CloseKey(props: { label: string; onPress: () => void; testID: string }): ReactNode;
export function Fact(props: { label: string; value: string }): ReactNode;
export function Section(props: { head: string; children: ReactNode }): ReactNode;

/** Bots owns these values. The panel carries them back to Bots without calling the runner. */
export interface PanelValues {}
type Carried<K extends string> = K extends keyof PanelValues ? PanelValues[K] : object;
interface Live {
  run: Carried<"run"> & { readonly workspace: { readonly kept: boolean; readonly at: number | null } };
  place: Carried<"place">;
  key: Carried<"key">;
}
type Seat = { title: string; path: string };
type CardOwner = { name: string; slug: string; card: { path: string } };
export const POSITIONS: string;
export const OUTSIDE_HINT: string;
interface PanelData {
  seatsOf(bot: CardOwner, notes: readonly ListNote[]): Seat[];
  filesOf(bot: CardOwner, seats: readonly Seat[], notes: readonly ListNote[]): BotView["files"];
  outsideFacts(bot: { whose: string; card: { runtime?: BotRuntime } }, settings: RunSettings, hooked: boolean): BotView["facts"];
  statusOf(run: Live["run"] | null, health: { tone: string; bad: boolean; word: string } | null, paused: boolean, place: NonNullable<Live["place"]> | null): BotView["status"];
}
export const seatsOf: PanelData["seatsOf"];
export const filesOf: PanelData["filesOf"];
export const outsideFacts: PanelData["outsideFacts"];
export const statusOf: PanelData["statusOf"];

/** The panel passes its own editable rows through Mail to the Bots controls. */
interface RunRows {
  slug: string;
  run: RunSettings;
  environment: string | null;
  sealedKey: Live["key"];
  io: Carried<"io">;
  write(changes: PropertyChanges): Promise<string | null>;
  onSealed(key: Live["key"]): void;
  environments: readonly { name: string; path: string; network: Network; hosts: readonly string[]; repos: readonly string[] }[];
  workspace: Live["run"]["workspace"] | undefined;
  fresh: {
    readonly fresh: "no" | "pending" | "done";
    readonly freshProblem: string | null;
    startFresh(): void;
    undoFresh(): void;
  };
}

interface Helper {
  path: string;
  helper: string;
  name: string;
  task: string;
  status: "working" | "waiting" | "done" | "stopped";
  startedAt: number | null;
  endedAt: number | null;
  progress: string | null;
  usage: number | null;
  mail: string | null;
}

export interface BotView {
  status: { tone: StatusTone; words: string } | null;
  trouble?: ReactNode;
  paused: boolean;
  onChat?: () => void;
  onWake?: () => Promise<string | null>;
  onPause?: () => Promise<string | null>;
  helpers?: readonly Helper[];
  files: { of: string; what: "the position" | "the bot"; rows: { label: "Agent file" | "Memory"; path: string | null }[] }[];
  run?: {
    rows: RunRows;
    now: Live["run"];
    editable: boolean;
    onLimit(dollars: number): Promise<string | null>;
    onRaise?: () => Promise<string | null>;
  };
  facts: { label: string; value: string }[];
  hint?: string;
  askMore?: number;
  more?: ReactNode;
  work?: (preview: boolean) => ReactNode;
  spend?: ReactNode;
  settings?: ReactNode;
}

export interface PanelLink {
  label: string;
  onPress: () => void;
  testID: string;
}
export function BotDetails(props: {
  face: ReactNode;
  name: string | null;
  seat: string;
  sign: BotSign;
  bot: BotView | undefined;
  file: null;
  onFile: (file: { path: string }) => void;
  onHelper: (path: string) => void;
  links: readonly PanelLink[];
  children: ReactNode;
}): ReactNode;
