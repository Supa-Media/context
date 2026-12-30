/**
 * The live office's data, typed by the shape of the live org read (`POST /@<slug>/files/org-live`,
 * `apps/mcp/src/workspaceStore/orgLive.js`). Times are epoch ms. Who stands where is `officeCast.ts`; the canvas is
 * `officeScene.ts`.
 */

export type OrgLiveStatus = "online" | "idle" | "paused" | "offline" | "never";

export interface OrgLivePosition {
  id: string;
  title: string | null;
  areas: readonly string[];
  parent: string | null;
  /** `name`: a bot's card name, when the reader may open its card. A person's handle comes from the members. */
  holder: null | { handle: string; kind: "human" | "bot"; status?: OrgLiveStatus; name?: string };
  obligations: {
    open: number;
    working: number;
    waiting: number;
    overdue: number;
    /** Obligations this seat closed in the last seven days, when the read carries it. */
    closed7d?: number;
    /** When the oldest open one was asked (epoch ms), when the read carries it. */
    oldestAt?: number | null;
  };
  /** The people's seats this seat holds an acting assistant power for, when it holds any. */
  assists?: readonly string[];
}

export interface OrgLiveMail {
  from: string | null;
  to: string;
  at: number;
}

/** A bot the reader may open: its card name, presence and the asks waiting in its mail. */
export interface OrgLiveBot {
  handle: string;
  name?: string;
  status: OrgLiveStatus;
  /** Asks waiting for its answer. */
  owed: number;
}

/** The live org read, when the workspace is served from its object. */
export interface OrgLiveSpending {
  /** Today's cap for all bots together, or null when the workspace sets no total. */
  readonly totalUsd: number | null;
  /** What all the bots have spent today. */
  readonly paidUsd: number;
}

export interface OrgLiveSnapshot {
  at: number;
  positions: readonly OrgLivePosition[];
  mail: readonly OrgLiveMail[];
  /** The bots, when the read carries them (the live read does; a replay folds their status into each holder). */
  bots?: readonly OrgLiveBot[];
  /** All the bots' spend today, or null when the read didn't carry it; unread when it couldn't be read. */
  spending?: OrgLiveSpending | { readonly unread: true } | null;
}

/** What a press on the office opens: a desk is its position, a figure is its holder. */
export type OfficeSelection = { kind: "position"; id: string } | { kind: "actor"; id: string };
