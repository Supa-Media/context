import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import type { RunComputer } from "./botComputers";
import type { WorkAct, WorkItem } from "./botWork";
import type { OpenRouterModel } from "./openRouterModels";
import type { ProviderId, RunOrder } from "./runOrder";
import type { RunStatus } from "./runSetup";

export type Refused = { readonly error: string; readonly retryAt?: number };

export interface SharedLoginCount {
  readonly count: number;
  readonly healthy: number;
  readonly nextAt: number | null;
  readonly models?: readonly string[];
}
export interface TestedProvider {
  readonly id: string;
  readonly name: string;
  readonly harness: string;
  readonly model?: string;
}

export interface SetupAnswer {
  error?: string;
  warning?: string;
  previous?: string;
  connected?: boolean;
  revision?: string;
  state?: string;
  loginId?: string;
  code?: string;
  models?: string[];
  testId?: string;
  current?: RunSettings;
  active?: { harness: string; model: string };
  ok?: boolean;
  openRouter?: { saved: boolean; recipients?: string[] };
  /** Account pool returned by environment-status. */
  signIns?: Array<{
    harness: string;
    accounts: Array<{ account: string; connected: boolean; resting: boolean; restingUntil: number | null }>;
  }>;
  /** Browser/device details returned by environment-login-start. */
  url?: string;
  account?: string;
  /** A shared-login limit's next free time, in milliseconds. */
  retryAt?: number;
  /** SUPA-361: shared login counts per provider, own sign-ins, environment, changeability. */
  shared?: { readonly claude: SharedLoginCount; readonly codex: SharedLoginCount; readonly google: SharedLoginCount };
  own?: { readonly claude: boolean; readonly codex: boolean; readonly google: boolean };
  environment?: string | null;
  canChange?: boolean;
  /** SUPA-361 shared mode: the Anthropic model a switch to shared Claude uses (status.previous stays exact). */
  claudeTarget?: string;
  /** What a passed test will try on the next run, main first. */
  tries?: readonly TestedProvider[];
  cardHadFallbacks?: boolean;
  sharedOnly?: boolean;
  oldMain?: string;
  newMain?: string;
}
export type ManagedSetup = (body: Record<string, string>) => Promise<SetupAnswer>;

export interface BotRunIO {
  managed?: ManagedSetup;
  shareOpenRouter?(bot: string, environment: string, recipient: string, allow: boolean): Promise<boolean>;
  /** In-memory mail when the bot panel has no live workspace. */
  readonly mail?: { read(path: string): Promise<{ text: string; etag?: string }>; write(path: string, text: string, expectedEtag?: string): Promise<unknown> };
  /**
   * The computers of the bot's workspace the reader can see, for a bot that runs on one (`runs_on: computer`) or that
   * Tex answers for; null
   * where they couldn't be read. Absent where there are none to ask for, and the card then offers no computer.
   */
  computers?: () => Promise<readonly RunComputer[] | null>;
  /** The bot's run and its sealed key, `{ on: false }` while the runner is off, or null when it couldn't be read. */
  status(bot: string): Promise<RunStatus | null>;
  /** The bot's work list (SUPA-367), or null from a gateway that has none to give. Absent with no gateway to ask. */
  work?: (bot: string) => Promise<{ items: readonly WorkItem[] } | Refused | null>;
  /** Answers, approves, stops or restarts one item. */
  workAct?: (bot: string, id: string, act: WorkAct) => Promise<{ ok: true } | Refused>;
  /** Every model an OpenRouter key can run the bot on, or null when the list couldn't be read. */
  openRouterModels?: (bot: string) => Promise<readonly OpenRouterModel[] | null>;
  /** Drops the bot's kept workspace, so its next run starts from a fresh container. */
  wake(bot: string): Promise<{ ok: true } | Refused>;
  urgent(bot: string): Promise<{ sender: string; at: string; path: string } | Refused>;
  /**
   * The app chat's ticket (SUPA-267): stages the reader's next line to any bot they can mail as urgent, and answers the
   * sender, time and note path that line must carry. The gateway decides all three from the session.
   */
  chat(bot: string): Promise<{ sender: string; at: string; path: string } | Refused>;
  reset(bot: string): Promise<{ dropped: boolean } | Refused>;
  /** Adds the raise step to today's limit. */
  raise(bot: string): Promise<{ raisedUsd: number } | Refused>;
  /** Seals a new API key (or a Claude token) for the bot; answers its last four characters. */
  key(bot: string, billing: string, secret: string): Promise<{ ends: string | null } | Refused>;
  /** Starts a Claude sign-in: the page to open, and the id the code is finished with. */
  loginStart(bot: string): Promise<{ loginId: string; url: string } | Refused>;
  loginFinish(bot: string, loginId: string, code: string): Promise<{ ends: string | null } | Refused>;
  /** Whether a bot's logins on its person's computer are approved (`BotLogins.tsx`); null while that is off. */
  logins?: (bot: string) => Promise<BotLogins | null | Refused>;
  /** Approves the version that was shown, or takes the approval back. */
  loginsApprove?: (bot: string, version: string) => Promise<{ ok: true } | Refused>;
  loginsWithdraw?: (bot: string) => Promise<{ ok: true } | Refused>;
  /** An environment's network secrets: hosts and headers, never a value. */
  secrets(bot: string, environment: string): Promise<{ secrets: NetworkSecret[] } | Refused>;
  /** Seals a network secret for one host of the environment (`header` Authorization and `scheme` Bearer when left out). */
  saveSecret(bot: string, secret: NewNetworkSecret): Promise<{ host: string } | Refused>;
  removeSecret(bot: string, environment: string, host: string): Promise<{ removed: boolean } | Refused>;
  /** The model providers its runs try, in the gateway's order; on `environment` (null for none) instead of its card's when given. */
  order?(bot: string, environment?: string | null): Promise<RunOrder | Refused>;
  /** Saves its backups in order; `stale` when the card changed since `revision`. */
  saveOrder?(bot: string, backups: readonly ProviderId[], revision: string): Promise<{ order: RunOrder | null } | (Refused & { stale?: boolean })>;
}

/** The person's yes to a bot's card and environment, on their own computer. */
export interface BotLogins {
  /** The hash of the card and environment as they are now: what Approve approves. */
  readonly version: string;
  readonly approved: boolean;
  /** What changed since the person's last yes, `github` being Context's access to it and `others` a card saved by somebody else or in the app; null when nothing did, or there was none. */
  readonly changed: "card" | "environment" | "both" | "github" | "others" | null;
  /** When that yes was, in milliseconds. */
  readonly approvedAt: number | null;
  readonly environment: string | null;
  /** Whose environment it is (`@ada`), when another person's: the logins are theirs. */
  readonly environmentOwner?: string;
  /** The websites a login is saved for there. */
  readonly hosts: readonly string[];
  /** The environment's GitHub repositories, as `owner/name`. */
  readonly repos: readonly string[];
  /** Its card names a server that somebody else keeps for every bot here. */
  readonly theirServer?: boolean;
  /** Approve covers all of the person's bots in this environment: their own server, kept for bots. */
  readonly all?: boolean;
  /** Such an approval holds now. */
  readonly byAll?: boolean;
  /** Taking it back takes back every bot's. */
  readonly backAll?: boolean;
  /** Approval for this bot follows instruction edits by the owner's bots and connected AI clients. */
  readonly keepInstructions?: boolean;
}

/** A network secret as the gateway lists it: Cloudflare adds `header` to the bot's requests to `host`. */
export interface NetworkSecret {
  readonly environment: string;
  readonly host: string;
  readonly header: string;
  readonly scheme: string;
}
export interface NewNetworkSecret {
  readonly environment: string;
  readonly host: string;
  readonly header?: string;
  readonly scheme?: string;
  readonly secret: string;
}
