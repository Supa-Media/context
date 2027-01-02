/** The settings and work shown beside a bot's chat. */
import type { ReactNode } from "react";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import type { Bot, BotRunIO, Conversation, FreshControl, Helper, RunKey, RunNow, useThreads } from "./bots";
import type { ListNote, PropertyChanges } from "./notes";
import type { MailTypes } from "./start";

type BotView = MailTypes extends { BotView: infer View } ? View : unknown;
type Write = (changes: PropertyChanges) => Promise<string | null>;
type Raise = () => Promise<string | null>;
type Row = "harness" | "order" | "model" | "batch" | "box" | "helpers" | "billing" | "keys" | "runs_on" | "computer" | "environment" | "workspace" | "logins";

export interface BotRunRowsProps {
  slug: string;
  mine?: boolean;
  readOnly?: boolean;
  run: RunSettings;
  environment: string | null;
  sealedKey: RunKey;
  io: BotRunIO;
  write: Write;
  onSealed(key: RunKey): void;
  environments: readonly object[];
  othersEnvironments?(): Promise<readonly object[]>;
  workspace: RunNow["workspace"] | undefined;
  fresh: FreshControl;
  only?: readonly Row[];
  names?: Partial<Record<"model" | "runs_on", string>>;
}

interface Spending {
  run: RunSettings;
  now: RunNow;
  editable: boolean;
}
export function BotSpend(props: Spending & { onRaise: Raise }): ReactNode;
export function BotLimit(props: Spending & { onLimit(dollars: number): Promise<string | null> }): ReactNode;

interface More {
  bot: Bot;
  root: string;
  notes: readonly ListNote[];
  mail: readonly Conversation[];
  threads: ReturnType<typeof useThreads>;
  canEdit: boolean;
  me?: string;
  create?(path: string, text: string): Promise<unknown>;
  io?: {
    read(path: string): Promise<{ text: string; etag?: string }>;
    write(path: string, text: string, expectedEtag: string): Promise<unknown>;
  };
  workspace?: string;
  workspaceId?: string;
  chooseMany(target: string, changes: PropertyChanges, creates?: boolean): Promise<string | null>;
  open(path: string): void;
  openMail(path: string): void;
  managed: boolean;
}

/** Mail passes the bot, its helpers and the runner's controls back to their own rows. */
interface Cards {
  BotHelpers(props: { helpers: readonly Helper[]; now: number; open(helper: Helper): void; selected: string | null; preview?: boolean }): ReactNode;
  BotMore(props: More): ReactNode;
  BotRunRows(props: BotRunRowsProps): ReactNode;
  useTexBot(bot: Bot | null, properties: Record<string, unknown>, io: BotRunIO | undefined): object | null;
  texBotView(tex: object, view: BotView, settings: {
    editable: boolean;
    write: Write;
    rows: Omit<BotRunRowsProps, "only"> | null;
    now?: RunNow | null;
    onRaise?: Raise;
  }): BotView;
}
export const BotHelpers: Cards["BotHelpers"];
export const BotMore: Cards["BotMore"];
export const BotRunRows: Cards["BotRunRows"];
export const useTexBot: Cards["useTexBot"];
export const texBotView: Cards["texBotView"];
