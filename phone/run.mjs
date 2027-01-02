/**
 * Runs the steps of the phone work, so a thread never has to remember where it is (phone/RULES.md).
 *
 *   node phone/run.mjs next <folder>                    the next step, in full
 *   node phone/run.mjs prove <folder> <step>            proves it; when it passes, commits it and tries to push
 *   node phone/run.mjs park <folder> <step> "<why>"     after three failed proofs: keeps the attempt, undoes it, moves on
 *   node phone/run.mjs again <folder> <step> "<why>"    opens a parked step once more, where the planner's RULES.md allows it
 *   node phone/run.mjs fix <folder> "<what>"            after a review: proves every finished step again, then commits and pushes
 *   node phone/run.mjs status                           every folder, from GitHub where it can be read, else from here
 *   node phone/run.mjs start                            the commit everybody started from
 */
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.PHONE_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const TRIES = 3;
const PROOF_MINUTES = 15;
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
const tryGit = (...args) => { try { return git(...args); } catch { return null; } };
const stop = (words) => { console.error(words); process.exit(1); };

const FOLDERS = readdirSync("phone").filter((name) => existsSync(`phone/${name}/steps.json`)).sort();
const SEALED_AT = git("log", "-1", "--format=%H", "--", "phone/SEALED").trim();
/** A part written later starts from a newer commit of main, named in its own steps.json as `from`. */
const fromOf = (folder) => (folder && existsSync(`phone/${folder}/steps.json`) ? JSON.parse(readFileSync(`phone/${folder}/steps.json`, "utf8")).from : undefined);
const START = fromOf(process.argv[3]) ?? SEALED_AT;
const KIT = "origin/claude/project-thread-icei9h";
const branchOf = (folder) => `codex/phone-${folder}`;
const progressFile = (folder) => `phone/${folder}/PROGRESS.json`;
const planOf = (folder) => (FOLDERS.includes(folder) ? JSON.parse(readFileSync(`phone/${folder}/steps.json`, "utf8")) : stop(`No such folder. There are: ${FOLDERS.join(", ")}`));
const progressOf = (folder) => (existsSync(progressFile(folder)) ? JSON.parse(readFileSync(progressFile(folder), "utf8")) : {});
const keep = (folder, progress) => writeFileSync(progressFile(folder), `${JSON.stringify(progress, null, 2)}\n`);
const stateOf = (progress, step) => progress[step.id]?.state ?? "open";
const now = () => new Date().toISOString();

/** Commits everything, or only `paths`. */
function commit(words, paths = null) {
  git("add", ...(paths === null ? ["-A"] : ["--", ...paths]));
  const only = paths === null ? [] : ["--", ...paths];
  if (!git("diff", "HEAD", "--name-only", ...only).trim()) return;
  const who = tryGit("config", "user.email")?.trim() ? [] : ["-c", "user.name=Codex", "-c", "user.email=codex@example.invalid"];
  git(...who, "commit", "-q", "-m", words, ...only);
}
function push(folder) {
  const went = spawnSync("git", ["push", "origin", `HEAD:refs/heads/${branchOf(folder)}`], { encoding: "utf8", timeout: 90_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  console.log(went.status === 0 ? `Pushed to ${branchOf(folder)}.` : "Couldn't push. That is fine: the work is committed here. Go on to the next step.");
}

const testsOf = (folder, under = `phone/${folder}/tests`) => (existsSync(under) ? readdirSync(under, { withFileTypes: true }).flatMap((entry) => {
  const path = join(under, entry.name);
  return entry.isDirectory() ? testsOf(folder, path) : [[path, relative(`phone/${folder}/tests`, path)]];
}) : []);

/** The agreed tests, put where they belong and committed, so a step starts from a clean tree. */
function placeTests(folder) {
  const tests = testsOf(folder);
  for (const [from, to] of tests) { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); }
  if (tests.length) commit(`Bring in the agreed tests of ${folder}`, tests.map(([, to]) => to));
}

const matcher = (glob) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, "[^/]*").replace(/\0/g, ".*")}$`);

/** Every file changed since the start that isn't this folder's to change. */
function strays(folder, plan) {
  const mine = [...plan.owns, ...testsOf(folder).map(([, to]) => to), `phone/${folder}/PROGRESS.json`, `phone/${folder}/PROGRESS.md`, `phone/${folder}/parked/**`, ...(plan.after ?? []).flatMap((other) => [...planOf(other).owns, ...testsOf(other).map(([, to]) => to), `phone/${other}/PROGRESS.*`, `phone/${other}/parked/**`])].map(matcher);
  const made = git("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean);
  const changed = [...git("diff", "--name-only", "--no-renames", "-z", START).split("\0").filter(Boolean), ...made];
  // The planner's own updates to this kit, taken from its branch word for word, are nobody's stray.
  const fromKit = (file) => (file.startsWith("phone/") || (START !== SEALED_AT && file === "AGENTS.md")) && (file !== "phone/SEALED" || START !== SEALED_AT) && existsSync(file) && tryGit("rev-parse", `${KIT}:${file}`)?.trim() === git("hash-object", file).trim();
  const pathLine = plan.pathLinesOnly ? new RegExp(plan.pathLinesOnly) : null;
  const others = changed.filter((file) => !mine.some((pattern) => pattern.test(file)) && !fromKit(file));
  if (pathLine === null) return others;
  // One diff for all of them: one for each file took minutes on a move of hundreds.
  const whole = git("-c", "core.quotePath=false", "diff", "-U0", "--no-renames", START);
  const added = new Map(whole.split(/^diff --git /m).slice(1).map((part) => [/^\+\+\+ b\/(.*)$/m.exec(part)?.[1], part.split("\n").filter((line) => /^\+(?!\+\+ )/.test(line) && line.trim() !== "+")]));
  return others.filter((file) => file.startsWith("phone/") || made.includes(file) || !existsSync(file) || !(added.get(file) ?? [""]).every((line) => pathLine.test(line)));
}

function next(folder) {
  const plan = planOf(folder), progress = progressOf(folder);
  if (plan.waitsFor) return console.log(`NOTHING TO DO in ${folder}: ${plan.waitsFor}`);
  const done = (id) => progress[id]?.state === "done";
  const step = plan.steps.find((each) => stateOf(progress, each) === "open" && each.needs.every(done));
  if (!step) {
    const left = plan.steps.filter((each) => !done(each.id));
    if (left.length === 0 && plan.later?.length) console.log(`FINISHED for now: every open step of ${folder} is done. Not open yet, don't start them:\n${plan.later.map((each) => `  ${each}`).join("\n")}`);
    else console.log(left.length === 0 ? `FINISHED: every step of ${folder} is done.` : `FINISHED as far as it goes. Parked or waiting on a parked step: ${left.map((each) => each.id).join(", ")}.`);
    return;
  }
  placeTests(folder);
  console.log([`STEP ${step.id}: ${step.title}`, "", `The goal of ${folder}: ${plan.goal}`, "", "Read first:", ...step.read.map((file) => `  ${file}`), "", "Do:", `  ${step.do}`, "", "What goes wrong first:", `  ${step.breaks}`, "", "It is done when these pass:", ...step.prove.map((line) => `  ${line}`),
    "", `Failed proofs so far: ${progress[step.id]?.tries ?? 0} of ${TRIES}.`, `Then run: node phone/run.mjs prove ${folder} ${step.id}`].join("\n"));
}

function prove(folder, id) {
  const plan = planOf(folder), progress = progressOf(folder);
  const step = plan.steps.find((each) => each.id === id) ?? stop(`No step ${id}. There are: ${plan.steps.map((each) => each.id).join(", ")}`);
  if (stateOf(progress, step) === "done") return console.log("Done already. Run `next`.");
  const missing = step.needs.filter((need) => progress[need]?.state !== "done");
  if (missing.length) stop(`Not yet: ${missing.join(", ")} comes first. Run \`next\`.`);
  placeTests(folder);
  const stray = strays(folder, plan);
  if (stray.length) stop(`These files aren't yours to change. Put each back with \`git checkout ${START.slice(0, 9)} -- <file>\`, or delete it if it is new. This doesn't count as a try.\n${stray.slice(0, 40).map((file) => `  ${file}`).join("\n")}`);
  let failed = null;
  for (const line of step.prove) {
    console.log(`\n$ ${line}`);
    const ran = spawnSync("bash", ["-eo", "pipefail", "-c", line], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, START }, timeout: PROOF_MINUTES * 60_000 });
    if (ran.status !== 0) { failed = ran.status === null ? `${line} (stopped after ${PROOF_MINUTES} minutes)` : line; break; }
  }
  const tries = (progress[id]?.tries ?? 0) + (failed === null ? 0 : 1);
  if (failed !== null) {
    keep(folder, { ...progress, [id]: { ...progress[id], state: "open", tries, failed, at: now() } });
    commit(`Note a failed proof of ${folder}/${id}`, [progressFile(folder)]);
    stop(`\nFAILED, try ${tries} of ${TRIES}: ${failed}\n${tries < TRIES ? "Read the first error, find the cause, and try a different way." : `That was the last try. Run: node phone/run.mjs park ${folder} ${id} "<what you found, in one plain sentence>"`}`);
  }
  // A proof may rewrite a file, so look again at what is about to be committed.
  const made = strays(folder, plan);
  if (made.length) stop(`The proof changed files that aren't yours: ${made.slice(0, 40).join(", ")}`);
  keep(folder, { ...progress, [id]: { ...(progress[id]?.again ? { again: progress[id].again } : {}), state: "done", tries, at: now() } });
  commit(`${step.title}\n\nPhone step ${folder}/${id}.`);
  console.log(`\nDONE: ${step.title}`);
  push(folder);
  console.log(`Now run: node phone/run.mjs next ${folder}`);
}

function park(folder, id, why) {
  const plan = planOf(folder), progress = progressOf(folder);
  if (!plan.steps.some((each) => each.id === id) || !why?.trim()) stop("Say which step and why, in one plain sentence.");
  const was = progress[id] ?? {};
  if (was.state === "done") stop("That step is done.");
  if ((was.tries ?? 0) < TRIES) stop(`Only ${was.tries ?? 0} of ${TRIES} tries so far. Try another way first.`);
  git("add", "-A");
  git("reset", "-q", "--", progressFile(folder));
  const attempt = git("diff", "--cached", "--binary", "HEAD");
  git("reset", "-q", "--hard", "HEAD");
  if (attempt.trim()) {
    mkdirSync(`phone/${folder}/parked`, { recursive: true });
    writeFileSync(`phone/${folder}/parked/${id}.patch`, attempt);
  }
  keep(folder, { ...progress, [id]: { ...was, state: "parked", why: why.trim(), at: now() } });
  commit(`Park ${folder}/${id} for a person to look at\n\n${why.trim()}`);
  console.log(`Parked. The attempt is in phone/${folder}/parked/${id}.patch, and the tree is back at the last finished step.`);
  push(folder);
  next(folder);
}

/** One more chance, and only one, for a step whose proof failed for a reason that isn't its code. */
function again(folder, id, why) {
  const progress = progressOf(folder), was = progress[id] ?? {};
  if (was.state !== "parked" || !why?.trim()) stop("Only a parked step can be opened again. Say which, and why in one plain sentence.");
  if (was.again) stop("That step has had its second chance. Leave it parked.");
  if (!(planOf(folder).again ?? []).includes(id)) stop("The plan doesn't allow that step a second chance. Leave it parked.");
  keep(folder, { ...progress, [id]: { state: "open", tries: 0, again: why.trim(), parkedFor: was.why, at: now() } });
  commit(`Open ${folder}/${id} once more\n\n${why.trim()}`);
  next(folder);
}

/** Fixes from a review, to steps already done: everything those steps proved has to hold still. */
function fix(folder, what) {
  if (!what?.trim()) stop("Say what was fixed, in one plain sentence.");
  const plan = planOf(folder), progress = progressOf(folder);
  const finished = plan.steps.filter((step) => stateOf(progress, step) === "done");
  if (!finished.length) stop("No step is done yet, so there is nothing to fix.");
  placeTests(folder);
  const check = () => { const stray = strays(folder, plan); if (stray.length) stop(`These files aren't yours to change:\n${stray.slice(0, 40).map((file) => `  ${file}`).join("\n")}`); };
  check();
  for (const line of new Set(finished.flatMap((step) => step.prove))) {
    console.log(`\n$ ${line}`);
    const ran = spawnSync("bash", ["-eo", "pipefail", "-c", line], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, START }, timeout: PROOF_MINUTES * 60_000 });
    if (ran.status !== 0) stop(`\nFAILED: ${line}\nNothing is committed. Find the cause and run fix again, or undo the fix.`);
  }
  check();
  commit(`${what.trim()}\n\nA fix after review, in ${folder}.`);
  push(folder);
}

function status() {
  for (const folder of FOLDERS) {
    const plan = planOf(folder);
    const there = tryGit("fetch", "-q", "origin", branchOf(folder)) === null ? null : tryGit("show", `FETCH_HEAD:${progressFile(folder)}`);
    const progress = there === null ? progressOf(folder) : JSON.parse(there);
    const last = Object.values(progress).map((each) => each.at).sort().at(-1);
    const quiet = last ? `${Math.round((Date.now() - Date.parse(last)) / 60_000)} minutes since its last step` : "nothing finished yet";
    console.log(`\n${folder} (${plan.waitsFor ?? `${there === null ? "read here, its branch isn't on GitHub" : "from GitHub"}; ${quiet}`})`);
    for (const step of plan.steps) {
      const { state = "open", why, failed, tries = 0 } = progress[step.id] ?? {};
      console.log(`  ${state.padEnd(6)} ${step.id}: ${step.title}${why ? `. Parked: ${why}` : failed ? `. ${tries} failed: ${failed}` : ""}`);
    }
  }
}

const [command, folder, id, why] = process.argv.slice(2);
if (command === "start") console.log(START);
else if (command === "status") status();
else if (command === "next" && folder) next(folder);
else if (command === "prove" && folder && id) prove(folder, id);
else if (command === "park" && folder && id) park(folder, id, why);
else if (command === "again" && folder && id) again(folder, id, why);
else if (command === "fix" && folder) fix(folder, id);
else stop("node phone/run.mjs next <folder> | prove <folder> <step> | park <folder> <step> \"<why>\" | again <folder> <step> \"<why>\" | fix <folder> \"<what>\" | status | start");
