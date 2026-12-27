/**
 * How a coordinator (`coordinator.mjs`) gives its model one turn, per harness (SUPA-325). An entry has:
 *   program                 the command a turn runs
 *   prepare(options)        once, before the first turn: writes what the program reads and returns what `args` needs
 *   args(prepared, options) the arguments of one turn, with no tool but Context and the thread tools
 *   env(prepared)           what a turn's environment has besides the run's own
 *   tool(row)               the tool a line of a turn's output says it calls, or undefined
 *   outcome(result, prepared, session)   what the turn did (`turnOutcome`'s shape)
 *   drop(id, prepared, env) deletes a session that was replaced, so the kept workspace doesn't grow with every trim
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { midTurnOn, midTurnSettings } from "./midTurnPeople.mjs";
import { addUsage, changes, noUsage, turnOutcome } from "./coordinatorWake.mjs";

const entries = (dir) => (existsSync(dir) ? readdirSync(dir) : []);

/** The `claude -p` arguments of one turn: no built-in tool, only Context and the thread tools, everything else denied. */
export function claudeArgs({ model, prompt, mcpConfig, session, settings = null }) {
  return ["-p", ...(session.resume ? ["--resume", session.id] : ["--session-id", session.id]),
    "--model", model, "--append-system-prompt", prompt, "--output-format", "stream-json", "--verbose", "--max-turns", "30",
    "--tools", "", "--mcp-config", mcpConfig, "--strict-mcp-config", "--setting-sources", "", ...(settings ? ["--settings", settings] : []),
    "--permission-mode", "dontAsk", "--allowedTools", "mcp__context", "mcp__threads"];
}

const claude = {
  program: "claude",
  prepare({ dir, env, lib, servers, prompt }) {
    const mcpConfig = join(dir, "coordinator-mcp.json");
    writeFileSync(mcpConfig, JSON.stringify({ mcpServers: servers }), { mode: 0o600 });
    // A person who writes mid-turn is told to the turn that is going (`midTurnPeople.mjs`).
    const settings = lib && midTurnOn(env) ? join(dir, "coordinator-settings.json") : null;
    if (settings) writeFileSync(settings, JSON.stringify(midTurnSettings(lib, dir)), { mode: 0o600 });
    return { mcpConfig, prompt, settings };
  },
  args: ({ mcpConfig, prompt, settings }, { model, session }) => claudeArgs({ model, prompt, mcpConfig, session, settings }),
  env: () => ({ ENABLE_TOOL_SEARCH: "false" }),
  tool: (row) => (row?.type === "assistant" && Array.isArray(row.message?.content) ? row.message.content.findLast((c) => c?.type === "tool_use")?.name : undefined),
  outcome: (result) => turnOutcome(result),
  drop(id, _prepared, env) {
    const projects = join(env.CLAUDE_CONFIG_DIR || join(env.HOME ?? "/nonexistent", ".claude"), "projects");
    for (const project of entries(projects)) for (const name of [id + ".jsonl", id]) rmSync(join(projects, project, name), { recursive: true, force: true });
  },
};

/**
 * Codex's own tools, by the feature each is behind. `apply_patch` has none: the read-only sandbox refuses it.
 * `code_mode_host` is not here: these models call every tool, Context and the threads too, from a script it runs, and
 * without it they have none at all.
 */
const CODEX_OFF = ["shell_tool", "unified_exec", "view_image", "image_generation", "browser_use", "computer_use",
  "in_app_browser", "goals", "sleep_tool", "hooks", "shell_snapshot", "tool_suggest", "skill_mcp_dependency_install", "apps", "plugins", "enable_request_compression"];

/** The coordinator's `config.toml`. JSON strings and arrays of them are TOML ones too. */
export function codexConfig({ servers, prompt }) {
  const text = (value) => JSON.stringify(String(value));
  const { context, threads } = servers;
  return [
    'approval_policy = "never"', 'sandbox_mode = "read-only"', 'web_search = "disabled"', 'model_reasoning_effort = "low"',
    "model_auto_compact_token_limit = 100000", `developer_instructions = ${text(prompt)}`,
    "[features]", ...CODEX_OFF.map((name) => `${name} = false`),
    "[agents]", "enabled = false",
    // Nobody is there to approve a call, and a refused reply is a person left waiting: what each server may do is
    // bounded by the server itself, the run's grant for Context and the ledger for the threads.
    ...(context ? ["[mcp_servers.context]", "required = true", `url = ${text(context.url)}`, 'bearer_token_env_var = "CONTEXT_TOKEN"', 'default_tools_approval_mode = "approve"'] : []),
    "[mcp_servers.threads]", "required = true", `command = ${text(threads.command)}`, `args = ${JSON.stringify(threads.args)}`, 'default_tools_approval_mode = "approve"',
    "[mcp_servers.threads.env]", ...Object.entries(threads.env).map(([name, value]) => `${name} = ${text(value)}`),
  ].join("\n") + "\n";
}

/** The saved file of session `id` under `sessions/YYYY/MM/DD`, or null. */
function rolloutOf(sessions, id) {
  const walk = (dir, depth) => {
    for (const name of entries(dir)) {
      if (depth === 3 ? name.endsWith(`-${id}.jsonl`) : /^\d+$/.test(name)) {
        const found = depth === 3 ? join(dir, name) : walk(join(dir, name), depth + 1);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(sessions, 0);
}

/** The session's tokens so far and its last request's, from its saved file: a turn's own events only have the total. */
function countsOf(file) {
  let info = null;
  try {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.includes('"token_count"')) continue;
      try { info = JSON.parse(line).payload?.info ?? info; } catch { /* a line cut short */ }
    }
  } catch { /* no file */ }
  return info;
}

/** Codex's counts as ours: its input count includes the cached part. */
function usageOf(counts) {
  const n = (key) => Math.max(0, Number(counts?.[key]) || 0);
  const cached = n("cached_input_tokens"), written = n("cache_write_input_tokens");
  return { input_tokens: Math.max(0, n("input_tokens") - cached - written), output_tokens: n("output_tokens"), cache_creation_input_tokens: written, cache_read_input_tokens: cached };
}

const CODEX_LIMIT = /usage.limit|quota|rate.limit|too many requests|\b429\b/i;

/** What one `codex exec` turn did. `counts` is the session's total and last request, `before` its total before the turn. */
export function codexOutcome({ stdout = "", code = null, cut = false }, counts, before) {
  let sessionId = null, text = "", acted = false, done = null, error = "", calls = 0, changed = false;
  for (const line of String(stdout).split("\n")) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (row?.type === "thread.started" && typeof row.thread_id === "string") sessionId = row.thread_id;
    if (row?.type === "item.started" || row?.type === "item.completed") {
      if (row.item?.type !== "error") acted = true;
      if (row.type === "item.completed" && row.item?.type === "agent_message" && typeof row.item.text === "string") text = row.item.text.trim();
    }
    if (row?.type === "item.completed" && row.item?.type === "mcp_tool_call" && row.item.status === "completed" && !row.item.error) calls += 1;
    if (row?.type?.startsWith?.("item.") && row.item?.type === "mcp_tool_call") changed ||= changes(`mcp__${row.item.server}__${row.item.tool}`);
    if (row?.type === "turn.completed") done = row;
    if (row?.type === "turn.failed") error = String(row.error?.message ?? "failed");
  }
  const total = usageOf(counts?.total_token_usage ?? done?.usage);
  // A resumed session's total goes on from where it was; one that is smaller is a new count.
  const same = before && Object.keys(total).every((key) => total[key] >= (Number(before[key]) || 0));
  const usage = Object.fromEntries(Object.entries(total).map(([key, value]) => [key, value - (same ? Number(before[key]) || 0 : 0)]));
  return {
    ok: !cut && code === 0 && done !== null && !error, cut, acted, limited: CODEX_LIMIT.test(error), error, sessionId, calls, changed,
    context: Math.max(0, Number(counts?.last_token_usage?.input_tokens) || 0), text: error || text, usage: addUsage(noUsage(), usage), total,
  };
}

const codex = {
  program: "codex",
  /**
   * A CODEX_HOME of its own beside the helpers', so its few tools and their many never mix. It is swept with the run;
   * only its sessions live on, in COORDINATOR_HOME.
   */
  prepare({ dir, home, env, servers, prompt }) {
    const codexHome = join(dir, "coordinator-codex"), sessions = join(home, "codex-sessions");
    mkdirSync(codexHome, { recursive: true, mode: 0o700 });
    mkdirSync(sessions, { recursive: true, mode: 0o700 });
    if (!existsSync(join(codexHome, "sessions"))) symlinkSync(sessions, join(codexHome, "sessions"));
    try { writeFileSync(join(codexHome, "auth.json"), readFileSync(join(env.CODEX_HOME, "auth.json")), { mode: 0o600 }); } catch { /* Codex says so itself */ }
    writeFileSync(join(codexHome, "config.toml"), codexConfig({ servers, prompt }), { mode: 0o600 });
    return { codexHome, sessions };
  },
  args: (_prepared, { model, session }) => ["exec", ...(session.resume ? ["resume"] : []), "--json", "--skip-git-repo-check", "--model", model, ...(session.resume ? [session.id] : []), "-"],
  env: ({ codexHome }) => ({ CODEX_HOME: codexHome }),
  tool: (row) => (row?.type === "item.started" && row.item?.type === "mcp_tool_call" ? `mcp__${row.item.server}__${row.item.tool}` : undefined),
  outcome(result, { sessions }, session) {
    const started = codexOutcome(result, null, null).sessionId ?? session.id;
    const file = started ? rolloutOf(sessions, started) : null;
    return codexOutcome(result, file ? countsOf(file) : null, session.id === started ? session.total : null);
  },
  drop(id, { sessions }) {
    const file = rolloutOf(sessions, id);
    if (file) rmSync(file, { force: true });
  },
};

export const COORDINATOR_MODELS = Object.freeze({ "claude-code": claude, codex });
