// Runs under the locked-down agy user via /usr/local/bin/agy-run so BOT_USER cannot read AGY_HOME (0700).
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function cliSettings(servers, probe = false) {
  const native = ["command(*)", "read_file(*)", "write_file(*)"];
  return {
    useG1Credits: false,
    permissions: {
      allow: [...Object.keys(servers).map((name) => "mcp(" + name + "/*)"), ...(probe ? [] : native)],
      deny: [
        ...(probe ? native : []),
        "read_url(*)",
        "execute_url(*)",
      ],
    },
  };
}
export function agyCommand(model, servers, seconds, prompt, probe = false) {
  if (
    typeof model !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(model)
  )
    throw Error("Model required");
  return [
    "--disable-slash-commands",
    "--model",
    model,
    "--output-format",
    "stream-json",
    "--print-timeout",
    seconds + "s",
    "--settings",
    JSON.stringify(cliSettings(servers, probe)),
    "--print=" + prompt,
  ];
}
export async function headless({
  home,
  model,
  servers,
  prompt,
  seconds,
  probe = false,
  helper = false,
  onEvent,
}) {
  const config = join(home, ".gemini/config");
  mkdirSync(config, { recursive: true, mode: 0o700 });
  if (!helper) writeFileSync(
    join(config, "mcp_config.json"),
    JSON.stringify({ mcpServers: servers }),
    { mode: 0o600 },
  );
  const env = {
    ...(probe ? { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" } : process.env),
    HOME: home,
  };
  // Helper worktrees are owned by bot, while Antigravity runs commands as agy; trust only this helper's worktree.
  const worktree = process.env.HELPER_WORKTREE;
  if (typeof worktree === "string" && worktree !== "") {
    const trusted = new Set([worktree]);
    if (process.cwd().startsWith(worktree + "/")) trusted.add(process.cwd());
    try {
      for (const entry of readdirSync(worktree, { withFileTypes: true })) {
        if (entry.isDirectory()) trusted.add(worktree + "/" + entry.name);
      }
    } catch { /* no child repositories to add */ }
    const list = [...trusted];
    env.GIT_CONFIG_COUNT = String(list.length);
    list.forEach((dir, index) => {
      env[`GIT_CONFIG_KEY_${index}`] = "safe.directory";
      env[`GIT_CONFIG_VALUE_${index}`] = dir;
    });
  }
  for (const name of [
    "SSL_CERT_FILE",
    "GRPC_DEFAULT_SSL_ROOTS_FILE_PATH",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "NO_PROXY",
    "INBOX_BOT",
    "INBOX_HELPER_LIMIT",
    "SLOW_INBOX_READ",
    "NODE_EXTRA_CA_CERTS",
    "HELPER_WORKTREE",
  ]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const proc = spawn("agy", agyCommand(model, servers, seconds, prompt, probe), {
    env,
    stdio: ["pipe", "pipe", "ignore"],
    timeout: (seconds + 10) * 1000,
    killSignal: "SIGKILL",
  });
  const exit = new Promise((resolve) => {
    proc.once("error", () => resolve(127));
    proc.once("close", (code) => resolve(code ?? 124));
  });
  proc.stdin.on("error", () => {});
  proc.stdin.end();
  let final,
    malformed = false;
  for await (const line of createInterface({ input: proc.stdout })) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      if (event.event === "result") final = event.result;
      onEvent(event);
    } catch {
      malformed = true;
    }
  }
  const code = await exit;
  return (
    code || (malformed || final?.status !== "SUCCESS" || final.error ? 1 : 0)
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const probe = process.argv[2] === "probe";
  const helper = process.argv[2] === "helper";
  const servers = {};
  if (!probe) {
    const { url } = JSON.parse(readFileSync("/tmp/botrun/mcp.json", "utf8"))
      .mcpServers.context;
    servers.context = {
      serverUrl: url,
      headers: { Authorization: "Bearer placeholder-injected" },
    };
    servers.inbox = { command: "node", args: ["/usr/local/lib/agy-inbox.mjs"] };
  }
  const prompt = probe
    ? "Reply with only OK. Do not use tools."
    : readFileSync(helper ? 0 : "/tmp/botrun/prompt.txt", "utf8");
  let verified = false;
  const status = await headless({
    home: process.env.HOME,
    model: process.env.MODEL,
    servers,
    prompt,
    probe,
    helper,
    seconds: probe ? 50 : 3000,
    onEvent(event) {
      if (event.event === "result") {
        const r = event.result;
        verified = r?.response?.trim() === "OK";
        if (!probe) {
          const errText = typeof r?.error === "string" ? r.error : "";
          const limited = /quota|resource.?exhausted|rate.?limit|\b429\b/i.test(errText);
          console.log(
            JSON.stringify({
              type: "result",
              is_error: r?.status !== "SUCCESS" || !!r?.error,
              ...(limited ? { limited: true } : {}),
              usage: r?.usage,
              num_turns: r?.num_turns,
              event: "result",
              result: {
                status:
                  r?.status === "SUCCESS" && !r.error ? "SUCCESS" : "ERROR",
                num_turns: r?.num_turns,
                usage: r?.usage,
                response: r?.response?.slice(0, 8000),
              },
            }),
          );
        }
      } else if (
        !probe &&
        event.event === "step_update" &&
        event.step_update?.step_type === "tool" &&
        event.step_update.state === "DONE"
      ) {
        const name = event.step_update.tool_name;
        if (/^[\w.-]{1,120}$/.test(name))
          console.log(JSON.stringify({ event: "tool", name }));
      }
    },
  });
  process.exitCode = status || (probe && !verified ? 1 : 0);
}
