/**
 * The architecture check as precheck runs it, and the one new exception it lets
 * through (docs/decisions/repository-and-review.md, "No handwritten file over
 * 1,000 lines"): a `generated` entry for a `Cargo.lock` beside its `Cargo.toml`.
 *
 * The tool has one flag, `--allow-generated-change`, which accepts every new
 * `generated` entry and every new `exclude` pattern at once. So precheck passes
 * it only when each new exception is such a lockfile and no pattern is new. One
 * other new exception in the same change, and the flag is left off, so the
 * tool refuses all of them. The flag touches no other rule.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const CONFIG = "architecture.config.json";

/**
 * Local run of the architecture check CI turns on with `architecture-check: true`.
 * The argv lives in `Supa-Media/supa-framework/.github/workflows/ci.yml`
 * (`pnpm exec supa-architecture-check --base origin/<base ref>` on a pull
 * request, and the same command without `--base` on a push). This repository
 * only passes the boolean, so the self-test asserts that input and does not
 * compare this string to itself.
 */
export function architectureCommand(baseRef, allowNewLockfile = false) {
  return `pnpm exec supa-architecture-check --base ${baseRef}${allowNewLockfile ? " --allow-generated-change" : ""}`;
}

/** A tracked `Cargo.lock` with a tracked `Cargo.toml` in the same folder. */
function isCargoLock(path, tracked) {
  if (typeof path !== "string" || !/(^|\/)Cargo\.lock$/.test(path)) return false;
  return tracked.has(path) && tracked.has(path.replace(/Cargo\.lock$/, "Cargo.toml"));
}

/** Whether `head` adds at least one exception to `base`, and every one it adds is a Cargo lockfile. */
export function addsOnlyCargoLocks(base, head, tracked) {
  const lists = [base?.generated, base?.exclude, head?.generated, head?.exclude];
  if (!lists.every(Array.isArray)) return false;
  if (head.exclude.some((pattern) => !base.exclude.includes(pattern))) return false;
  const known = new Set(base.generated.map((entry) => entry?.path));
  const added = head.generated.filter((entry) => !known.has(entry?.path));
  return added.length > 0 && added.every((entry) => isCargoLock(entry?.path, tracked));
}

/** The same question about the checkout at `root`, against `base`, the commit the tool compares with. */
export function newLockfileOnly(root, base) {
  const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  try {
    const before = JSON.parse(git(["show", `${base}:${CONFIG}`]));
    const now = JSON.parse(readFileSync(join(root, CONFIG), "utf8"));
    return addsOnlyCargoLocks(before, now, new Set(git(["ls-files"]).split("\n")));
  } catch {
    // Without both configs there is nothing to compare: the tool runs unflagged and says what is wrong.
    return false;
  }
}

export function assertArchitectureException() {
  const lock = { path: "apps/a/Cargo.lock", reason: "r", command: "c" };
  const entry = (path) => ({ ...lock, path });
  const base = { exclude: ["old/**"], generated: [entry("pnpm-lock.yaml")] };
  const tracked = new Set(["apps/a/Cargo.lock", "apps/a/Cargo.toml", "apps/b/Cargo.lock", "apps/b/src/Cargo.toml", "apps/a/big.ts", "apps/a/NotCargo.lock", "Cargo.lock", "Cargo.toml"]);
  const head = (added, exclude = base.exclude) => ({ exclude, generated: [...base.generated, ...added] });
  const cases = [
    ["a Cargo.lock beside its Cargo.toml", head([lock]), true],
    ["one at the root", head([entry("Cargo.lock")]), true],
    ["nothing new", head([]), false],
    ["a Cargo.lock with no Cargo.toml beside it", head([entry("apps/b/Cargo.lock")]), false],
    ["a Cargo.lock that is not tracked", head([entry("apps/c/Cargo.lock")]), false],
    ["another file", head([entry("apps/a/big.ts")]), false],
    ["a file whose name only ends in Cargo.lock", head([entry("apps/a/NotCargo.lock")]), false],
    ["a pattern", head([entry("apps/*/Cargo.lock")]), false],
    ["a lockfile and another file", head([lock, entry("apps/a/big.ts")]), false],
    ["a lockfile and a new exclude", head([lock], ["old/**", "apps/**"]), false],
    ["a new exclude alone", head([], ["old/**", "apps/**"]), false],
    ["an entry with no path", head([lock, {}]), false],
    ["a config with no lists", {}, false],
  ];
  for (const [name, config, expected] of cases) {
    if (addsOnlyCargoLocks(base, config, tracked) !== expected) {
      throw new Error(`precheck ${expected ? "refuses" : "accepts"} this new architecture exception: ${name}`);
    }
  }
  if (addsOnlyCargoLocks(null, head([lock]), tracked)) throw new Error("precheck accepts an exception with no base to compare with");
  const flag = "--allow-generated-change";
  if (architectureCommand("origin/main").includes(flag) || !architectureCommand("origin/main", true).endsWith(` ${flag}`)) {
    throw new Error("precheck passes the architecture check's exception flag at the wrong time");
  }
}
