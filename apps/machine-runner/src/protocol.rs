//! The messages between this runner and the workspace object that owns the
//! machine, mirroring `packages/shared/src/machineProtocol.schema.json`.
//!
//! The schema is the only definition. These types follow it field for field,
//! closed like it (`deny_unknown_fields`), and `tests/protocol_schema.rs`
//! reads and re-writes every example in `machineProtocol.examples.json` and
//! checks every message the schema names has a type here.
//!
//! Nothing the gateway can send runs a command: an assignment's brief is words
//! for the agent, and every assignment is checked against the local rules
//! (`rules.rs`) before anything starts.

mod hosting;
pub use hosting::{Host, HostOp, Hosted};

use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u32 = 1;

/// `helloSigningText` in `machineProtocol.cjs`: bound to the purpose and the
/// machine, so a pairing signature or another machine's never passes.
pub fn hello_signing_text(machine_id: &str, nonce: &str) -> String {
    format!("context-machine-hello:v{PROTOCOL_VERSION}:{machine_id}:{nonce}")
}

/// `pairSigningText` in `machineProtocol.cjs`.
pub fn pair_signing_text(pairing_id: &str) -> String {
    format!("context-machine-pair:v{PROTOCOL_VERSION}:{pairing_id}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tool {
    Claude,
    Codex,
    /// Named for the engine choice both sides share; no runner starts it yet.
    Antigravity,
    /// Our own models, whose key goes to no computer: always refused here.
    Pi,
}

impl Tool {
    pub fn name(self) -> &'static str {
        match self {
            Tool::Claude => "claude",
            Tool::Codex => "codex",
            Tool::Antigravity => "antigravity",
            Tool::Pi => "pi",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PermissionMode {
    Read,
    Edits,
    Full,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MessageKind {
    Note,
    Ask,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RefusalCode {
    Busy,
    Folder,
    Tool,
    NotReady,
    Memory,
    LimitDay,
    LimitWeek,
    LimitOthers,
    PlanLimit,
    Rule,
    UnknownRun,
    BadMessage,
    /// The owner said "when I'm away" and the computer is being used, or is on battery.
    #[serde(rename = "inUse")]
    InUse,
}

/// When work the owner did not ask for themselves may start on this computer
/// (`Rules.when`). Absent means `always`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum When {
    Never,
    Away,
    Always,
}

impl When {
    pub fn name(self) -> &'static str {
        match self {
            When::Never => "never",
            When::Away => "away",
            When::Always => "always",
        }
    }
}

/// What an assignment is (`Assign.kind`): a part of one of Tex's jobs, a run
/// of one of the workspace's bots, one attempt at a message of the owner's own
/// chat, or one run of an orchestrator's helper. Absent means `job`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AssignKind {
    Job,
    Bot,
    Turn,
    Helper,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Finished,
    Failed,
    Cancelled,
    Limit,
    Lost,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ToolFact {
    pub name: String,
    pub installed: bool,
    pub signed_in: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Os {
    Macos,
    Linux,
    Windows,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MachineFacts {
    pub os: Os,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub os_version: Option<String>,
    pub arch: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chip: Option<String>,
    pub memory_mb: u64,
    pub cores: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gpu: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub has_screen: Option<bool>,
    pub tools: Vec<ToolFact>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repos: Option<Vec<String>>,
    /// The tools this runner can sign in from the app (`signIn`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sign_in: Option<Vec<Tool>>,
    /// The tools this runner can install from the app (`install`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub install: Option<Vec<Tool>>,
    /// This runner can keep a workspace's notes on its computer (`host`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hosts: Option<bool>,
    /// This runner takes an assignment's `settings`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_settings: Option<bool>,
    /// This runner enforces `Rules.when`, so the gateway may send `away`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when_rule: Option<bool>,
    /// This runner takes an assignment's `kind`, so it can run a bot.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_runs: Option<bool>,
    /// This runner takes a `turn` (`Assign.kind`) and its `system`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_runs: Option<bool>,
    /// This runner takes a `helper` (`Assign.kind`), its `forBot` and its `system`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub helper_runs: Option<bool>,
    /// This runner answers a message that carries `ack` with `delivered`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message_acks: Option<bool>,
    /// This runner answers `checkRun` with `runState`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_checks: Option<bool>,
    /// This runner takes an assignment's `logins`: it has a forwarder that never holds one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub login_forwarder: Option<bool>,
    /// This runner keeps each run to its `memory_mb` and works out its own room.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sized_runs: Option<bool>,
    /// The memory it keeps for each run, in MB, where that is less than the most a run may use.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keeps_mb: Option<u64>,
    /// This runner puts a run's `environment` in its box, and holds the run to its network rule.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub environments: Option<bool>,
}

/// How a run's tool runs, from the gateway's production note, so it changes
/// without a runner release. Each absent field keeps the built-in value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claude_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codex_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after_answer_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub system_prompt: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SlotCounts {
    pub recommended: u32,
    pub most: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Limits {
    pub slots: u32,
    pub day_ms: u64,
    pub week_ms: u64,
    pub others_day_ms: u64,
    pub others_runs_per_day: u32,
    pub longest_run_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub week_tokens: Option<u64>,
    pub pause_near_plan_limit: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keep_one_for_owner: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time_zone: Option<String>,
}

const HOUR_MS: u64 = 60 * 60 * 1000;

impl Default for Limits {
    /// `DEFAULT_LIMITS` in `machineProtocol.cjs`.
    fn default() -> Self {
        Limits {
            slots: 2,
            day_ms: 4 * HOUR_MS,
            week_ms: 20 * HOUR_MS,
            others_day_ms: 2 * HOUR_MS,
            others_runs_per_day: 10,
            longest_run_ms: 4 * HOUR_MS,
            week_tokens: None,
            pause_near_plan_limit: true,
            keep_one_for_owner: None,
            time_zone: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Rules {
    pub folders: Vec<String>,
    pub tools: Vec<Tool>,
    pub limits: Limits,
    pub computer_use: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trusted_repos: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
}

impl Rules {
    /// The `when` rule in effect: absent reads as `always`.
    pub fn when(&self) -> When {
        self.when.unwrap_or(When::Always)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunGrant {
    pub token: String,
    pub expires_at: u64,
    pub mcp_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Assign {
    pub run_id: String,
    pub job_id: String,
    pub part: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub tool: Tool,
    pub folder: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo: Option<String>,
    pub permission: PermissionMode,
    pub brief: String,
    pub done_when: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub advice: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume_session: Option<String>,
    pub grant: RunGrant,
    pub deadline: u64,
    pub from_owner: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asker: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chat: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settings: Option<RunSettings>,
    pub network: bool,
    pub helpers: bool,
    pub computer_use: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<AssignKind>,
    /// Only on a helper: the work is a workspace bot's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub for_bot: Option<bool>,
    /// The most memory the run may use. Without it, it is run as heavy work.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_mb: Option<u64>,
    /// Only on a turn or a helper: the whole system prompt.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub system: Option<String>,
    /// The environment's logins this run may use, through its forwarder (`forwarder.rs`). Never a login itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logins: Option<Logins>,
    /// What to put in the run's box (`boxes/environment.rs`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub environment: Option<RunEnvironment>,
}

/// What a bot's environment asks for: only for a run in a box.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunEnvironment {
    pub network: NetworkRule,
    /// The websites `allowlist` lets through, each a name or `*.` and a name.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hosts: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub repos: Vec<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub setup: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub variables: Vec<Variable>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum NetworkRule {
    None,
    Allowlist,
    Full,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Variable {
    pub name: String,
    pub value: String,
}

impl RunEnvironment {
    /// The only websites the run may reach besides its logins' and Context; None is all of them.
    pub fn only(&self) -> Option<Vec<String>> {
        match self.network {
            NetworkRule::Full => None,
            NetworkRule::Allowlist => Some(self.hosts.clone()),
            NetworkRule::None => Some(vec![]),
        }
    }
}

/// Which of the environment's logins a run may use, and where Context adds them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Logins {
    pub url: String,
    /// The websites whose requests go to Context.
    pub hosts: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claude: Option<LoginKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codex: Option<LoginKind>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum LoginKind {
    SignIn,
    Key,
}

impl Assign {
    /// A workspace bot's work, its helpers' too: everything that holds a bot's
    /// run (`rules::check`, `confine::needed`) asks this.
    pub fn is_bot(&self) -> bool {
        match self.kind {
            Some(AssignKind::Bot) => true,
            Some(AssignKind::Helper) => self.for_bot == Some(true),
            _ => false,
        }
    }

    /// A run an orchestrator in the cloud drives: a turn or a helper.
    pub fn is_node(&self) -> bool {
        matches!(self.kind, Some(AssignKind::Turn | AssignKind::Helper))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Deliver {
    pub run_id: String,
    pub message_id: String,
    pub kind: MessageKind,
    pub from: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<u64>,
    /// Answer with `delivered`, and take the id once.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ack: Option<bool>,
}

/// Mail for the machine itself, not one run: a session on it joined a note's
/// mail as this device. Kept in the inbox until that session was shown it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Mail {
    pub message_id: String,
    pub kind: MessageKind,
    pub from: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    pub path: String,
    pub at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Interrupt {
    pub run_id: String,
    pub message_id: String,
    pub from: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ack: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CancelReason {
    Stopped,
    Limit,
    Removed,
    Disconnected,
    Superseded,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Cancel {
    pub run_id: String,
    pub reason: CancelReason,
}

/// Asks how one run is, of the runner itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckRun {
    pub run_id: String,
    pub ask_id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunPhase {
    /// Its loop answered just now.
    Running,
    /// Over; its result is sent again.
    Ended,
    /// This runner holds no such run.
    Unknown,
}

/// The answer to `checkRun`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunState {
    pub ask_id: String,
    pub run_id: String,
    pub state: RunPhase,
    /// How long the tool has said nothing, while running.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idle_ms: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DeliveredState {
    /// In the tool's session, which does not say the model has read it.
    Written,
    /// Held until the tool's turn, or the step it interrupts, ends.
    Queued,
    /// The run ended first; nobody will read it.
    Gone,
}

/// What became of a message that asked for an `ack`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Delivered {
    pub run_id: String,
    pub message_id: String,
    pub state: DeliveredState,
}

/// The owner signs a coding tool in from the app: without a code, start the
/// tool's own sign-in and send its link; with one, hand the tool that code.
/// The code is never kept or logged.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SignIn {
    pub sign_in_id: String,
    pub tool: Tool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

impl std::fmt::Debug for SignIn {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SignIn")
            .field("sign_in_id", &self.sign_in_id)
            .field("tool", &self.tool)
            .field("code", &self.code.as_ref().map(|_| "<withheld>"))
            .finish()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SignInStep {
    Link,
    Done,
    Failed,
}

/// Where a sign-in from the app has got to; a fresh status follows an ending.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SignInState {
    pub sign_in_id: String,
    pub tool: Tool,
    pub state: SignInStep,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// A one-time code the owner types on that page (a device sign-in, such as Codex's).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The owner installs a coding tool from the app: the maker's own published
/// build for this computer, checked against its published checksum. The frame
/// names only the tool; what is downloaded and run is fixed in the runner.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Install {
    pub install_id: String,
    pub tool: Tool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InstallStep {
    Working,
    Done,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InstallPhase {
    Finding,
    Downloading,
    Checking,
    Unpacking,
}

/// Where an install from the app has got to; a fresh status follows an ending.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstallState {
    pub install_id: String,
    pub tool: Tool,
    pub state: InstallStep,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step: Option<InstallPhase>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub percent: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Challenge {
    pub protocol: u32,
    pub nonce: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Welcome {
    pub machine_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub rules: Rules,
    pub keep_runs: Vec<String>,
    /// The server offers the optional `healthV1` readings on this connection. Absent for an older server, and an
    /// older runner refuses this field, so the server sends it only to an allowlisted runner version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub health_status_v1: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RulesChanged {
    pub rules: Rules,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GoodbyeReason {
    Revoked,
    Replaced,
    BadSignature,
    Protocol,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Goodbye {
    pub reason: GoodbyeReason,
}

/// Every frame the workspace object sends.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ServerMsg {
    Challenge(Challenge),
    Welcome(Welcome),
    Rules(RulesChanged),
    Assign(Box<Assign>),
    Message(Deliver),
    Mail(Mail),
    Interrupt(Interrupt),
    Cancel(Cancel),
    CheckRun(CheckRun),
    SignIn(SignIn),
    Install(Install),
    Host(Host),
    Goodbye(Goodbye),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HeldRun {
    pub run_id: String,
    pub alive: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_step: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Hello {
    pub protocol: u32,
    pub machine_id: String,
    pub signature: String,
    pub runner: String,
    pub facts: MachineFacts,
    pub slots: SlotCounts,
    pub runs: Vec<HeldRun>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Accept {
    pub run_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Refuse {
    pub run_id: String,
    pub code: RefusalCode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub until: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Session {
    pub run_id: String,
    pub session: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Step {
    pub run_id: String,
    pub seq: u64,
    pub tool: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    pub at: u64,
}

/// What the coding tool said or thought, for the chat's history (`said`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SaidKind {
    Text,
    Thinking,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Said {
    pub run_id: String,
    pub seq: u64,
    pub kind: SaidKind,
    pub text: String,
    pub at: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TokenUsage {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_read: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_write: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Usage {
    pub run_id: String,
    pub wall_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tokens: Option<TokenUsage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub busy: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_limited: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_resets_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_utilization: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_window: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunResult {
    pub run_id: String,
    pub outcome: Outcome,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answer: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_step: Option<u64>,
    pub wall_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// A turn's or a helper's steps that came back marked as failed, the newest 200.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failed_steps: Option<Vec<u64>>,
    /// Each tool and action whose every call failed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failed_calls: Option<Vec<CallName>>,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CallName {
    pub tool: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NotReady {
    NoTool,
    SignedOut,
    Memory,
    Paused,
}

// Not Eq: `load` is a float.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Status {
    pub ready: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub not_ready: Option<NotReady>,
    pub busy: u32,
    pub free_memory_mb: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paused_until: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tools: Option<Vec<ToolFact>>,
    /// The one-minute load average. Optional: a system without one sends none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub load: Option<f64>,
    /// Free space on the root filesystem, in MiB. Optional, as `load` is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub free_disk_mb: Option<u64>,
    /// Optional bounded health readings, sent only when this runner's own health flag is on and the current
    /// connection's welcome advertised `healthStatusV1`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub health_v1: Option<HealthV1>,
}

/// One timestamped sample of the runner host's health (`machineProtocol.schema.json` `HealthV1`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HealthV1 {
    pub sampled_at_ms: u64,
    pub sample_interval_ms: u64,
    pub cpu_percent: Option<f64>,
    pub memory: HealthMemory,
    pub root_disk: HealthRootDisk,
    pub processes: Option<Vec<HealthProcess>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HealthMemory {
    #[serde(rename = "totalMiB")]
    pub total_mib: Option<u64>,
    #[serde(rename = "availableMiB")]
    pub available_mib: Option<u64>,
    pub used_percent: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HealthRootDisk {
    #[serde(rename = "totalMiB")]
    pub total_mib: Option<u64>,
    #[serde(rename = "availableMiB")]
    pub available_mib: Option<u64>,
    pub used_percent: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HealthProcess {
    pub pid: u32,
    pub name: String,
    pub cpu_percent: Option<f64>,
    #[serde(rename = "rssMiB")]
    pub rss_mib: Option<u64>,
}

/// Every frame a runner sends.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum RunnerMsg {
    Hello(Box<Hello>),
    Accept(Accept),
    Refuse(Refuse),
    Session(Session),
    Step(Step),
    Said(Said),
    Usage(Usage),
    Result(RunResult),
    Status(Status),
    SignInState(SignInState),
    InstallState(InstallState),
    Hosted(Hosted),
    Delivered(Delivered),
    RunState(RunState),
}

// Pairing, over HTTPS.

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PairStart {
    pub public_key: String,
    pub name: String,
    pub facts: MachineFacts,
    /// Only the system service's own pairing says it (`guard::install`). Without it Context sends this computer no bot's
    /// run, turn or helper and no login.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PairStarted {
    pub pairing_id: String,
    pub code: String,
    pub approve_url: String,
    pub expires_at: u64,
    pub poll_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PairPoll {
    pub pairing_id: String,
    pub signature: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PairState {
    Waiting,
    Approved,
    Declined,
    Expired,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PairStatus {
    pub status: PairState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grant: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub socket_url: Option<String>,
}

/// The schema's `Id`: what the gateway mints for machines, jobs, runs and
/// messages. Run and job ids become folder names, so this is checked before
/// any is used.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

#[cfg(test)]
mod schema_examples;

#[cfg(test)]
mod tests;
