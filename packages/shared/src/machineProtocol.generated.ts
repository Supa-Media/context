/**
 * Generated from machineProtocol.schema.json by
 * packages/shared/scripts/machineProtocolTypes.mjs. Do not edit by hand:
 * change the schema and run the script.
 */

/* eslint-disable */

export const MACHINE_PROTOCOL_VERSION = 1 as const;

/** The protocol version both sides speak. */
export type ProtocolVersion = 1;

/** An opaque identifier minted by the gateway: a machine, job, run or message id. */
export type Id = string;

/** Milliseconds since the Unix epoch. */
export type Timestamp = number;

/** The coding tool a run starts. A slot is compute, not a tool: any slot runs either. antigravity and pi are named here for the engine choice both sides share, and no runner starts them yet: it refuses one with `tool`. pi is our own models, whose key goes to no computer, so the gateway never sends it. */
export type Tool = "claude" | "codex" | "antigravity" | "pi";

/** How much the coding tool may do without asking. edits: edit files in the run's folder and run allowlisted shell commands. read: read only. full: whatever the tool allows, plain Claude Code or Codex as in the person's own terminal; what Tex sends for every run the owner lets in. */
export type PermissionMode = "read" | "edits" | "full";

/** A delivered note-mail line. note: FYI. ask: needs an answer. Interrupts travel as their own message, never as a kind here. */
export type MessageKind = "note" | "ask";

/** Why the runner would not start or continue an assignment. Each names the local rule that held. */
export type RefusalCode = "busy" | "folder" | "tool" | "not_ready" | "memory" | "limit_day" | "limit_week" | "limit_others" | "plan_limit" | "rule" | "unknown_run" | "bad_message" | "inUse";

/** How a run ended. finished: the tool returned its answer. failed: it exited with an error. cancelled: the server cancelled it. limit: a time or usage limit killed it. lost: the runner restarted and could not find the process. */
export type Outcome = "finished" | "failed" | "cancelled" | "limit" | "lost";

export type ToolFact = {
  name: string;
  installed: boolean;
  signedIn: boolean;
  version?: string;
};

/** What the runner reports about its machine, never the contents of anything: the basis of the slot counts and the good-at note. */
export type MachineFacts = {
  os: "macos" | "linux" | "windows";
  osVersion?: string;
  arch: string;
  chip?: string;
  memoryMb: number;
  cores: number;
  gpu?: string;
  hasScreen?: boolean;
  tools: ToolFact[];
  /** Repository names (owner/name or folder name) found in the allowlisted folders. Never paths outside them. */
  repos?: string[];
  /** The coding tools this runner can sign in when the owner asks from the app (`signIn`). */
  signIn?: Tool[];
  /** The coding tools this runner can install when the owner asks from the app (`install`). */
  install?: Tool[];
  /** This runner can keep a workspace's notes on its computer when the owner moves one there (`host`). An older runner does not know the frame, so the gateway sends it only when this is true. */
  hosts?: boolean;
  /** This runner takes an assignment's `settings` (model, wait after the answer, system prompt). An older runner refuses a field it does not know, so the gateway sends them only when this is true. */
  runSettings?: boolean;
  /** This runner enforces `rules.when` (it can tell whether the computer is being used). An older runner refuses a field it does not know, so the gateway sends `when` only when this is true, and treats `away` as `never` for a runner without it. */
  whenRule?: boolean;
  /** This runner takes an assignment whose `kind` is `bot`. The gateway sends `kind` only when this is true, and refuses a bot run for a runner without it. */
  botRuns?: boolean;
  /** This runner takes an assignment whose `kind` is `turn`, and its `system`. The gateway refuses a turn for a runner without it. */
  turnRuns?: boolean;
  /** This runner takes an assignment whose `kind` is `helper`, its `forBot` and its `system`. The gateway refuses a helper for a runner without it. */
  helperRuns?: boolean;
  /** This runner takes an assignment's `logins`: it sends the run's requests for those websites to Context, signed with this computer's key, and Context adds the login. The gateway sends `logins` to no runner without it. */
  loginForwarder?: boolean;
  /** This runner answers a message or an interrupt that carries `ack` with `delivered`. An older runner refuses a field it does not know, so the gateway sends `ack` only when this is true. */
  messageAcks?: boolean;
  /** This runner answers `checkRun` with `runState`. An older runner closes the connection on a message it does not know, so the gateway sends it only when this is true. */
  runChecks?: boolean;
  /** This runner keeps each run to the memory its assignment gives it (`memoryMb`) and works out its own room by memory. The gateway sends `memoryMb` only when this is true. */
  sizedRuns?: boolean;
  /** The memory this runner keeps for each run, in MB, where that is less than the most a run may use (`memoryMb`). The gateway counts its room with the same number; without it, each run is counted as the most it may use. */
  keepsMb?: number;
  /** This runner puts an assignment's `environment` in the run's own box and holds the run to its network rule. The gateway sends `environment` to no runner without it. */
  environments?: boolean;
};

/** Only on a bot's work, on a computer its owner keeps for their own bots: the websites whose login Context adds. The runner sends the run's requests for them to `url` (`machineOutSigningText`) and nothing else there. No login is here, and none reaches the computer. */
export type RunLogins = {
  url: string;
  /** Exact names. */
  hosts: string[];
  /** What Claude Code is to believe it runs on: a sign-in or an API key. Absent: neither is saved. */
  claude?: "sign-in" | "key";
  /** The same for Codex: a ChatGPT sign-in or an API key. */
  codex?: "sign-in" | "key";
};

/** What the bot's environment asks for, from the words its owner approved. Only on a run in a box of its own (`environments`). */
export type RunEnvironment = {
  /** What the run may reach besides its logins' websites and Context: nothing, `hosts`, or everything. */
  network: "none" | "allowlist" | "full";
  /** Each a name, or `*.` and a name for everything under it. */
  hosts?: string[];
  /** `owner/name` on GitHub, cloned into ~/work. */
  repos?: string[];
  /** A bash script, run in ~/work after the repositories are there. */
  setup?: string;
  variables?: Array<{
    name: string;
    value: string;
  }>;
};

/** How the run's tool runs, from the gateway's production note, so it changes without a runner release. Each absent field keeps the runner's built-in value. */
export type RunSettings = {
  /** The model Claude Code runs on. */
  claudeModel?: string;
  /** The model Codex runs on. */
  codexModel?: string;
  /** How long the tool may take to exit after its answer before what it left running is stopped. */
  afterAnswerMs?: number;
  /** The system prompt; {machine}, {job} and {part} are filled in by the runner. */
  systemPrompt?: string;
};

/** Slot counts the runner works out from memory and cores. recommended: for a machine the person also uses. most: for a machine that only runs Tex. Never over 8. */
export type SlotCounts = {
  recommended: number;
  most: number;
};

/** The machine's limits, enforced on the machine as well as in the gateway. */
export type Limits = {
  slots: number;
  /** Agent time per day, summed over runs, in the owner's time zone. */
  dayMs: number;
  weekMs: number;
  /** Agent time other people's asks may use per day, inside dayMs. */
  othersDayMs: number;
  othersRunsPerDay: number;
  /** Longest a machine job may run, end to end: 4 hours by default, at most 24. */
  longestRunMs: number;
  /** Optional weekly token ceiling; absent means off. */
  weekTokens?: number;
  pauseNearPlanLimit: boolean;
  keepOneForOwner?: boolean;
  timeZone?: string;
};

/** The runner's local copy of what the owner allowed. The runner refuses an assignment these do not allow, even one the gateway sent. */
export type Rules = {
  /** Absolute folder paths on the machine a run may start under. Runs never start in a home folder itself. */
  folders: string[];
  tools: Tool[];
  limits: Limits;
  /** Whether the owner's own runs may use the screen. Never for others. */
  computerUse: boolean;
  /** No longer read: every run loads its folder's own .claude settings, as plain Claude Code does. Kept so older gateways' rules frames stay valid. */
  trustedRepos?: string[];
  /** When work the owner did not ask for themselves (a bot run, somebody else's job) may start. never: nothing starts, the owner's own ask included. away: only while the computer is not being used (no keyboard or pointer input for five minutes, or no screen session at all), and never on battery; the runner refuses with `inUse` otherwise. always, or absent: any time. A limit only stops new work. */
  when?: "never" | "away" | "always";
};

/** A grant minted for one job part, scoped to the job's own grant (the group's for a group's job), never carrying send actions. The runner writes it into a 0600 MCP config file, never argv or the environment, and deletes it when the part ends. */
export type RunGrant = {
  token: string;
  expiresAt: Timestamp;
  mcpUrl: string;
};

/** Start, or carry on, one part of a job in a slot. */
export type Assign = {
  type: "assign";
  runId: Id;
  jobId: Id;
  /** Which fifteen-minute part of the job this is, from 1. */
  part: number;
  title?: string;
  tool: Tool;
  /** One of the rules' folders, or the word @work for the runner's own work folder in its app data when the owner chose none. */
  folder: string;
  /** A repo the job names: the tool starts in its checkout under the folder, or in the folder itself, told to clone it, when it is not there. */
  repo?: string;
  permission: PermissionMode;
  /** Words handed to the agent, never a shell line. On a resumed job part `advice` is sent in its place; a turn or helper always sends it. */
  brief: string;
  doneWhen: string;
  /** The advisor's words for a part after the first, sent as the next message of the same session. */
  advice?: string;
  /** The CLI session id to resume, kept from an earlier part or before a disconnect. */
  resumeSession?: string;
  grant: RunGrant;
  /** When this part must end; the runner kills the run at this time. */
  deadline: Timestamp;
  /** Whether the machine's owner asked for this job. Other people's runs never get computer use or the kept slot. */
  fromOwner: boolean;
  /** Who asked, as shown to the owner (a handle or name). */
  asker?: string;
  /** The chat the job belongs to, as shown to the owner. */
  chat?: string;
  settings?: RunSettings;
  logins?: RunLogins;
  environment?: RunEnvironment;
  /** What this assignment is. job, or absent: a part of a job somebody asked Tex for. bot: a run of a workspace's bot, governed by the rules' `when` whoever owns the bot, never by a chat's rule. turn: one attempt (`part`) at answering one message of the machine owner's own chat; refused unless `fromOwner`. helper: one run (`part`) of a piece of work an orchestrator started, the owner's own or, with `forBot`, a bot's. For a turn and a helper, a newer part of the same `jobId` replaces an older one still running. */
  kind?: "job" | "bot" | "turn" | "helper";
  /** Only on a helper: the work is a workspace bot's, so the run is held to every rule a `bot` run is. A helper without it is the machine owner's own work, and refused unless `fromOwner`. */
  forBot?: boolean;
  /** The most memory the run may use, in MB. Sent only to a runner whose facts say `sizedRuns`; one without it is run as heavy work. */
  memoryMb?: number;
  /** Only on a turn or a helper: the whole system prompt, in place of the runner's own words. The runner keeps it in a 0600 file while the run lasts, never in argv. */
  system?: string;
  /** Whether the run may reach the network. Off for others' runs unless the owner turned it on for that chat. */
  network: boolean;
  /** Whether the tool may start its own subagents inside the session. */
  helpers: boolean;
  computerUse: boolean;
};

/** A note-mail line for a running run, written into its session as the next user message at its next step boundary. */
export type Deliver = {
  type: "message";
  runId: Id;
  messageId: Id;
  kind: MessageKind;
  from: string;
  text: string;
  /** The app the sender wrote from, for an agent; absent for Tex or a person. */
  app?: string;
  /** The note whose mail block holds this line. */
  path?: string;
  /** Answer with `delivered`, and take a message id once however often it is sent. */
  ack?: boolean;
  at?: Timestamp;
};

/** A note-mail line for the machine itself, not for one run: mail to a mailbox joined from a session on this machine (a Claude Code or Codex session in a cloud VM). The runner keeps it in its inbox until that session has been shown it. Words for an agent, never a command. */
export type Mail = {
  type: "mail";
  messageId: Id;
  kind: MessageKind;
  from: string;
  /** The mailbox name it was sent to, or everyone. */
  to?: string;
  text: string;
  /** The app the sender wrote from, for an agent; absent for Tex or a person. */
  app?: string;
  /** The note whose mail block holds this line, its record. */
  path: string;
  at: Timestamp;
};

/** Stop the current step now and read this first. Only from Tex or the person, which the gateway checks before sending. */
export type Interrupt = {
  type: "interrupt";
  runId: Id;
  messageId: Id;
  from: string;
  text: string;
  /** Answer with `delivered`, and take a message id once however often it is sent. */
  ack?: boolean;
  /** The note whose mail block holds this line, when it came from mail. */
  path?: string;
};

/** End a run now. The runner kills the tool, deletes the run grant file, and answers with a result. */
export type Cancel = {
  type: "cancel";
  runId: Id;
  reason: "stopped" | "limit" | "removed" | "disconnected" | "superseded";
};

/** Asks the runner itself how one run is, so an open socket is never taken for a live run. Answered with `runState`. */
export type CheckRun = {
  type: "checkRun";
  runId: Id;
  askId: Id;
};

/** The machine's owner signs a coding tool in from the app. Without a code: start the tool's own sign-in and answer with its link. With one: hand the tool the code its sign-in page showed. The code is never kept, by the runner or the workspace object. */
export type SignIn = {
  type: "signIn";
  signInId: Id;
  tool: Tool;
  code?: string;
};

/** The machine's owner installs a coding tool from the app. The runner downloads the maker's own published build for this computer, checks it against the published checksum and puts it where the runner finds it. Nothing in the frame says what to run or where to download from. */
export type Install = {
  type: "install";
  installId: Id;
  tool: Tool;
};

/** The machine's owner moves a workspace to this computer or away from it, from the app. begin: ask Context for a grant that reaches this workspace and nothing else. finish: the owner's yes to that grant. move: one bounded step of the move (`context_device_link::Moves`). leave: give the grant back. Answered with `hosted`. The answer to `finish` works only with a secret this runner made and never sent. */
export type Host = {
  type: "host";
  askId: Id;
  workspaceId: Id;
  op: "begin" | "finish" | "move" | "leave";
  /** With begin: the workspace's name. */
  slug?: string;
  /** With finish: where the approval sends the runner back to. Never kept or logged. */
  answer?: string;
  action?: "plan" | "step" | "cancel" | "status";
  to?: "mac" | "cloud";
  /** The owner's approval of one switch, good once and for a few minutes. */
  approval?: string;
};

/** The first frame on every connection. The runner signs it to prove it holds the machine's private key. */
export type Challenge = {
  type: "challenge";
  protocol: ProtocolVersion;
  nonce: string;
};

/** The hello was accepted. Carries the rules the runner enforces locally and the runs the workspace object still holds for it. */
export type Welcome = {
  type: "welcome";
  machineId: Id;
  name?: string;
  rules: Rules;
  /** Runs the runner reported in its hello that the workspace object still wants. Any other run the runner holds it cancels. */
  keepRuns: Id[];
  /** The server offers the optional `healthV1` status readings on this connection. Sent only when the server health flag is on and the runner's exact version is on the server's allowlist; an older runner refuses a welcome field it does not know, so it stays absent for them. Absent means legacy frames only. */
  healthStatusV1?: boolean;
};

/** The owner changed the machine's settings. Takes effect for new assignments at once; a running run keeps the rules it started with unless a cancel follows. */
export type RulesChanged = {
  type: "rules";
  rules: Rules;
};

/** The workspace object is closing the connection and the runner should not reconnect: the machine was disconnected or its grant revoked. */
export type Goodbye = {
  type: "goodbye";
  reason: "revoked" | "replaced" | "bad_signature" | "protocol";
};

/** Every frame the workspace object sends a runner. Nothing here runs a command: assign hands words to an agent the runner starts under its own rules. */
export type ServerMessage = Challenge | Welcome | RulesChanged | Assign | Deliver | Mail | Interrupt | Cancel | CheckRun | SignIn | Install | Host | Goodbye;

/** A run the runner still has after a reconnect, so the job resumes instead of starting over. */
export type HeldRun = {
  runId: Id;
  /** Whether the tool process is still running. */
  alive: boolean;
  session?: string;
  lastStep?: number;
};

/** The runner's answer to the challenge: the machine id, an Ed25519 signature over helloSigningText(machineId, nonce), and what it can do now. */
export type Hello = {
  type: "hello";
  protocol: ProtocolVersion;
  machineId: Id;
  /** Base64url, no padding. */
  signature: string;
  /** The runner's version. */
  runner: string;
  facts: MachineFacts;
  slots: SlotCounts;
  runs: HeldRun[];
};

export type Accept = {
  type: "accept";
  runId: Id;
};

export type Refuse = {
  type: "refuse";
  runId: Id;
  code: RefusalCode;
  /** When the refusal stops holding, where the runner knows (a limit's reset). */
  until?: Timestamp;
};

/** The coding tool's own session id, sent as soon as the tool names it, so a disconnect can resume the same session. */
export type Session = {
  type: "session";
  runId: Id;
  session: string;
};

/** One step the agent took: the tool and its target, never a file's contents. */
export type Step = {
  type: "step";
  runId: Id;
  /** Counts from 1 within the run, so a resend after a reconnect is recognised. */
  seq: number;
  tool: string;
  action?: string;
  target?: string;
  at: Timestamp;
};

/** What the coding tool said or thought during a run, for the chat's history. Shares the run's step count, so a resend after a reconnect is recognised. */
export type Said = {
  type: "said";
  runId: Id;
  seq: number;
  kind: "text" | "thinking";
  text: string;
  at: Timestamp;
};

export type TokenUsage = {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
};

/** What a run has spent so far, and the tool's own plan-limit signal when it gave one. */
export type Usage = {
  type: "usage";
  runId: Id;
  wallMs: number;
  tokens?: TokenUsage;
  /** A turn's or a helper's processes used the processor since the last look, though the tool may have said nothing: it is at work, not stuck. Absent otherwise. */
  busy?: boolean;
  /** The tool reported its plan is used up. */
  planLimited?: boolean;
  planResetsAt?: Timestamp;
  /** How much of the plan's current window is used, 0 to 1, when the tool says. */
  planUtilization?: number;
  /** Which plan window the tool reported, such as five_hour or seven_day. */
  planWindow?: string;
};

/** A run ended. The answer is the tool's last message: untrusted words for the advisor and the coordinator. */
export type Result = {
  type: "result";
  runId: Id;
  outcome: Outcome;
  answer?: string;
  session?: string;
  lastStep?: number;
  wallMs: number;
  /** A short reason, never a file's contents or a credential. */
  error?: string;
  /** No longer sent: a run works in the person's own checkout and makes no branch of its own. Kept so older runners' results stay valid. */
  branch?: string;
  /** Only for a turn or a helper: the steps that came back marked as failed, by number, the newest 200. A time-out is marked like a refusal, so a failed step may still have acted. */
  failedSteps?: number[];
  /** Only for a turn or a helper: each tool and action whose every call failed. */
  failedCalls?: Array<{
    tool: string;
    action?: string;
  }>;
};

/** The runner's state, sent after the hello and whenever it changes. */
export type Status = {
  type: "status";
  /** False when neither tool is installed and signed in. */
  ready: boolean;
  notReady?: "no_tool" | "signed_out" | "memory" | "paused";
  busy: number;
  freeMemoryMb: number;
  pausedUntil?: Timestamp;
  tools?: ToolFact[];
  /** The one-minute load average. Optional: a runner that cannot read it sends none. */
  load?: number;
  /** Free space on the root filesystem, in MiB. Optional. */
  freeDiskMb?: number;
  /** Optional bounded health readings, sent only when both the runner's own health flag and the server's negotiated healthStatusV1 capability are on. Absent on legacy connections; each reading is null when it could not be collected, never zero. */
  healthV1?: HealthV1;
};

/** One timestamped sample of the runner host's health: machine-wide CPU utilization, memory and root disk readings, and up to ten ranked process candidates. Read-only; no credentials, command lines, environment or process control. */
export type HealthV1 = {
  /** When the sample was taken, UTC epoch milliseconds. */
  sampledAtMs: number;
  /** The interval between the CPU counter snapshots this sample compares, in milliseconds. */
  sampleIntervalMs: number;
  /** Machine-wide CPU utilization over the sample interval, 0 to 100, or null when unavailable. Idle and iowait count as idle. */
  cpuPercent: number | null;
  memory: HealthMemory;
  rootDisk: HealthRootDisk;
  /** Up to ten potential high CPU or memory consumers, ranked by CPU then memory; null when process collection failed or is unavailable. */
  processes: HealthProcess[] | null;
};

/** Host memory in MiB using Linux available-memory semantics. Each reading is null when collection failed; never coerced to zero. */
export type HealthMemory = {
  totalMiB: number | null;
  availableMiB: number | null;
  usedPercent: number | null;
};

/** The runner's root filesystem in MiB. Each reading is null when collection failed; never coerced to zero. */
export type HealthRootDisk = {
  totalMiB: number | null;
  availableMiB: number | null;
  usedPercent: number | null;
};

/** A bounded, sanitized process candidate: pid, short name and CPU/memory readings only. No command line, environment, credentials or process control. */
export type HealthProcess = {
  pid: number;
  /** Sanitized short process name: letters, digits, dot, underscore, plus or hyphen. */
  name: string;
  cpuPercent: number | null;
  rssMiB: number | null;
};

/** Where a sign-in the owner started from the app has got to: `link` carries the tool's sign-in page, `done` and `failed` end it. A fresh status follows an ending. */
export type SignInState = {
  type: "signInState";
  signInId: Id;
  tool: Tool;
  state: "link" | "done" | "failed";
  /** The tool's own sign-in page, on its maker's site. */
  url?: string;
  /** A one-time code the owner types on that page (a device sign-in, such as Codex's). Nothing is pasted back. */
  userCode?: string;
  error?: string;
};

/** Where an install the owner started from the app has got to: `working` with a step and how far, then `done` (with the version) or `failed`. A fresh status follows an ending. */
export type InstallState = {
  type: "installState";
  installId: Id;
  tool: Tool;
  state: "working" | "done" | "failed";
  step?: "finding" | "downloading" | "checking" | "unpacking";
  percent?: number;
  version?: string;
  error?: string;
};

/** The answer to `host`: a status as HTTP has them, and what was found as JSON text. Counts, and the names of notes that could not move; never a note's text. */
export type Hosted = {
  type: "hosted";
  askId: Id;
  status: number;
  body?: string;
};

/** What became of a message that asked for an `ack`. written: in the tool's session, which does not say the model has read it. queued: held until the tool's turn ends (Codex), or until the step it interrupts stops; written or gone follows. gone: the run ended first and nobody will read it. */
export type Delivered = {
  type: "delivered";
  runId: Id;
  messageId: Id;
  state: "written" | "queued" | "gone";
};

/** The answer to `checkRun`. running: its loop answered just now. ended: it is over, and its result is sent again after this. unknown: this runner holds no such run. */
export type RunState = {
  type: "runState";
  askId: Id;
  runId: Id;
  state: "running" | "ended" | "unknown";
  /** Only while running: how long the tool has said nothing and its processes done nothing. */
  idleMs?: number;
};

/** Every frame a runner sends. Anything else closes the connection. */
export type RunnerMessage = Hello | Accept | Refuse | Session | Step | Said | Usage | Result | Status | SignInState | InstallState | Delivered | Hosted | RunState;

/** POST /machines/pair: a runner asks to be paired. The private key never leaves the machine. */
export type PairStart = {
  /** The machine's Ed25519 public key, raw 32 bytes, base64url without padding. */
  publicKey: string;
  name: string;
  facts: MachineFacts;
  /** Sent only when the runner's own system service pairs. Read once, as it is paired: a computer paired without it gets no bot's run, turn or helper and no login. */
  service?: true;
};

export type PairStarted = {
  pairingId: Id;
  /** Shown on both screens to compare, like KQ7-4MP. */
  code: string;
  approveUrl: string;
  expiresAt: Timestamp;
  pollMs: number;
};

/** POST /machines/pair/poll: signed with the machine's key, so only the machine that asked can collect the grant. */
export type PairPoll = {
  pairingId: Id;
  /** Ed25519 over pairSigningText(pairingId), base64url. */
  signature: string;
};

export type PairStatus = {
  status: "waiting" | "approved" | "declined" | "expired";
  machineId?: Id;
  /** The owning workspace's handle, for display. */
  workspace?: string;
  /** The machine grant, bound to its public key. Returned once. */
  grant?: string;
  socketUrl?: string;
};
