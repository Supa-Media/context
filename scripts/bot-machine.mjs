/**
 * What a bot runs on its own machine, and what it leaves to GitHub (SUPA-403,
 * docs/decisions/testing/ci-pipelines.md#bot-machines-leave-full-runs-to-github).
 *
 * A bot's machine is billed by the processor second, and GitHub runs every
 * suite for a pull request anyway. A person's computer is never a bot machine,
 * so nothing here changes what a person runs.
 *
 * The build lock on a bot's machine (`infra/bot-runner/src/heavy-lock.sh`)
 * asks this file before it starts a heavy command in this repository:
 *
 *   node scripts/bot-machine.mjs refuse <command> [arguments...]
 *
 * It exits 3 with the reason when the command is a whole suite or an app
 * export, and 0 for anything else. `BOT_FULL_RUN="<why>"` runs it anyway.
 */
import { existsSync, realpathSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** The suites that cost minutes of processor time. A small package's own `pnpm test` stays local. */
const SUITES = { "@context/mcp": "apps/mcp", "@context/convex": "apps/convex", "@context/mobile": "apps/mobile" };
const RUNNERS = new Set(["test", "t", "test:unit", "jest", "vitest"]);
const TAKES_VALUE = new Set(["--config", "-c", "--reporter", "--reporters", "--maxWorkers", "-w", "--shard", "--project", "-t", "--testNamePattern", "--testTimeout", "--pool"]);
/** Words after a runner that do not narrow it to some files. */
const MODES = new Set(["run", "watch", "--", "unit", "integration", "jest", "vitest", "test"]);
const NARROWS = /^--(changed|findRelatedTests|onlyChanged|listTests|help|version|showConfig)\b/;

/** The bot runner sets INBOX_BOT and keeps its run in /tmp/botrun; both, so a person's stray variable is not enough. */
export function onBotMachine(env = process.env, runDir = "/tmp/botrun") {
  return Boolean(env.INBOX_BOT) && !env.CI && existsSync(runDir);
}

/** The reason a bot gave for a full run, or "" when it gave none. */
export function fullRunReason(env = process.env) {
  return (env.BOT_FULL_RUN ?? "").trim();
}

/** What a command would run in full ("the apps/mcp tests"), or null when it is narrow or not a suite. */
export function fullRun(command, args, cwd = process.cwd(), root = ROOT) {
  let dir = cwd;
  let filter = null;
  const words = ["pnpm", "npm", "npx", "yarn"].includes(command) ? [] : [command];
  for (let i = 0; i < args.length; i++) {
    const [flag, inline] = args[i].split(/=(.*)/s);
    if (words.length === 0 && ["-C", "--dir", "--prefix"].includes(flag)) dir = resolve(cwd, inline ?? args[++i] ?? "");
    else if (words.length === 0 && ["-F", "--filter"].includes(flag)) filter = inline ?? args[++i] ?? "";
    else if (words.length > 0 || !args[i].startsWith("-")) words.push(args[i]);
  }
  while (["run", "exec", "dlx", "run-script"].includes(words[0])) words.shift();
  if (words[0] === "expo" && words[1] === "export") return "an app export";
  if (!RUNNERS.has(words[0])) return null;
  const rest = words.slice(1);
  for (let i = 0; i < rest.length; i++) {
    if (TAKES_VALUE.has(rest[i])) i++;
    else if (NARROWS.test(rest[i]) || rest[i] === "list") return null;
    else if (!rest[i].startsWith("-") && !MODES.has(rest[i])) return null;
  }
  if (filter !== null) {
    const suite = SUITES[filter.replace(/\.\.\.$/, "")];
    return suite ? `the ${suite} tests` : null;
  }
  const at = relative(root, dir).replaceAll("\\", "/");
  if (at === "") return "every test in the repository";
  const suite = Object.values(SUITES).find((path) => at === path || at.startsWith(`${path}/`));
  return suite ? `the ${suite} tests` : null;
}

/** The words a refused bot reads: what to do instead, then the way through. */
export function refusal(what) {
  return `Not started: this would run ${what} on a bot's machine. GitHub runs it for every pull request that reaches it.\n` +
    "Name the test files you need (`pnpm exec jest <file>`, `pnpm exec vitest run <file>`, `node test/run.mjs unit --only <file>`), or push the draft and read its checks.\n" +
    'If GitHub cannot answer the question, run it again with BOT_FULL_RUN="<why>" in front.';
}

function isDirectRun(moduleUrl, argvPath) {
  try {
    return fileURLToPath(moduleUrl) === realpathSync(argvPath ?? "");
  } catch {
    return false;
  }
}

if (isDirectRun(import.meta.url, process.argv[1]) && process.argv[2] === "refuse") {
  const what = onBotMachine() && !fullRunReason() ? fullRun(process.argv[3] ?? "", process.argv.slice(4)) : null;
  if (what) {
    console.error(refusal(what));
    process.exitCode = 3;
  }
}
