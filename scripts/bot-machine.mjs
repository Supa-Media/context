/**
 * What a bot runs on its own machine, and what it leaves to GitHub (SUPA-403,
 * docs/decisions/testing/ci-pipelines.md#bot-machines-leave-full-runs-to-github).
 *
 * A bot's machine is billed by the processor second. GitHub runs the tests a
 * change reaches before a merge, and every suite on main before a deploy. A person's computer is never a bot machine,
 * so nothing here changes what a person runs.
 *
 * The build lock on a bot's machine (`infra/bot-runner/src/heavy-lock.sh`)
 * asks this file before it starts a heavy command in this repository:
 *
 *   node scripts/bot-machine.mjs refuse <command> [arguments...]
 *
 * It exits 3 with the reason when the command is a whole suite or an app
 * export, and 0 for anything else. `BOT_FULL_RUN="<why>"` runs it anyway and
 * prints the reason. The rule is off unless the machine sets BOT_LEAVE_FULL_RUNS=1
 * (the runner's switch, set per machine); HEAVY_LOCK=0 turns it off too.
 *
 * `pnpm run build:e2e-web` is a whole export and is allowed on purpose: it is
 * how a bot gets a local app to take screenshots of.
 */
import { existsSync, realpathSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** The suites that cost minutes of processor time. A small package's own `pnpm test` stays local. */
const SUITES = { "@context/mcp": "apps/mcp", "@context/convex": "apps/convex", "@context/mobile": "apps/mobile" };
const RUNNERS = new Set(["test", "t", "test:unit", "test:watch", "jest", "vitest"]);
const TAKES_VALUE = new Set(["--config", "-c", "--reporter", "--reporters", "--maxWorkers", "-w", "--shard", "--project", "-t", "--testNamePattern", "--testTimeout", "--pool"]);
/** Words after a runner that do not narrow it. `integration` does: `pnpm check` runs that gateway suite whole. */
const MODES = new Set(["run", "watch", "--", "unit", "jest", "vitest", "test"]);
const NARROWS = /^(-o$|--(changed|changedSince|lastCommit|findRelatedTests|onlyChanged|testPathPatterns?|listTests|help|version|showConfig)(=|$))/;

/**
 * The bot runner sets INBOX_BOT and keeps its run in /tmp/botrun (BOT_RUN_DIR in a test); both, so a person's stray
 * variable is not enough. The rule is opt-in: BOT_LEAVE_FULL_RUNS=1 turns it on for a machine (off by default, SUPA-403
 * decision (b)). HEAVY_LOCK=0, the runner's switch for the build lock, turns it off too.
 */
export function onBotMachine(env = process.env, runDir = env.BOT_RUN_DIR || "/tmp/botrun") {
  return Boolean(env.INBOX_BOT) && !env.CI && env.BOT_LEAVE_FULL_RUNS === "1" && env.HEAVY_LOCK !== "0" && existsSync(runDir);
}

/** The reason a bot gave for a full run, or "" when it gave none. */
export function fullRunReason(env = process.env) {
  return (env.BOT_FULL_RUN ?? "").trim();
}

/** The large suite a pnpm or turbo filter names, by package name, by the end of it, or by folder; undefined for another. */
const suiteOf = (filter) => {
  const name = filter.replace(/^\.\.\.|\.\.\.$/g, "").replace(/^[{]?(\.\/)?|[}]?$/g, "");
  return SUITES[name] ?? SUITES[`@context/${name}`] ?? Object.values(SUITES).find((path) => path === name);
};

/** What a command would run in full ("the apps/mcp tests"), or null when it is narrow or not a suite. */
export function fullRun(command, args, cwd = process.cwd(), root = ROOT) {
  let dir = cwd;
  let filter = null;
  const words = ["pnpm", "npm", "npx", "yarn"].includes(command) ? [] : [command];
  for (let i = 0; i < args.length; i++) {
    const [flag, inline] = args[i].split(/=(.*)/s);
    if (words.length === 0 && ["-C", "--dir"].includes(flag)) dir = resolve(cwd, inline ?? args[++i] ?? "");
    else if (flag === "--prefix") dir = resolve(cwd, inline ?? args[++i] ?? "");
    else if (flag === "--filter" || (words.length === 0 && flag === "-F")) filter = inline ?? args[++i] ?? "";
    else if (words.length > 0 || !args[i].startsWith("-")) words.push(args[i]);
  }
  while (["run", "exec", "dlx", "run-script", "turbo"].includes(words[0])) words.shift();
  if (words[0] === "expo" && words[1] === "export") return "an app export";
  if (!RUNNERS.has(words[0])) return null;
  const rest = words.slice(1);
  for (let i = 0; i < rest.length; i++) {
    if (TAKES_VALUE.has(rest[i])) i++;
    else if (NARROWS.test(rest[i]) || rest[i] === "list") return null;
    else if (!rest[i].startsWith("-") && !MODES.has(rest[i])) return null;
  }
  if (filter !== null) {
    const suite = suiteOf(filter);
    return suite ? `the ${suite} tests` : null;
  }
  const at = relative(root, dir).replaceAll("\\", "/");
  if (at === "") return "every test in the repository";
  const suite = Object.values(SUITES).find((path) => at === path || at.startsWith(`${path}/`));
  return suite ? `the ${suite} tests` : null;
}

/** The words a refused bot reads: what to do instead, then the way through. */
export function refusal(what) {
  return `Not started: this would run ${what} on a bot's machine. GitHub runs the tests a change reaches before a merge, and every suite on main after it.\n` +
    "Name the test files you need (`pnpm exec jest <file>`, `pnpm exec vitest run <file>`, `node test/run.mjs unit --only <file>`), or run every suite on GitHub for your branch: `gh workflow run full-checks.yml --ref <branch>`.\n" +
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
  const what = onBotMachine() ? fullRun(process.argv[3] ?? "", process.argv.slice(4)) : null;
  if (what && fullRunReason()) console.error(`Running ${what} in full on a bot's machine. The reason given: ${fullRunReason()}`);
  else if (what) {
    console.error(refusal(what));
    process.exitCode = 3;
  }
}
