/**
 * Which threads a run is on now, for the signs under a message on the Agent Mail page (SUPA-290: "I also want to see
 * that it is working"). `runner.js` sends what `workOf` returns when a run starts, moves and ends; the workspace's
 * object turns each note and thread into the page's own thread and shows it only to someone who may read that note.
 *
 *   how "quick"    the reply slot has the message and is writing an answer (`humanReply.mjs`)
 *       "run"      the run was started for this thread; it ends when the bot answers there
 *       "main"     the run holds a claim on this thread (`work.mjs`), which outlasts an answer
 *       "stopped"  the run ended badly and left this thread unanswered
 *
 * A step is the bot's own words about its work. One helper can hold rows from several notes, and its step may be about
 * any of them, so a step is sent only where every row it holds is in one note: then whoever may read the thread may
 * read what the step is about.
 */

import { RUN_DIR } from "./container.js";
import { HUMAN_ACTIVE, HUMAN_INBOX, REPLY_TIMEOUT_MS } from "./humanReplyPlan.mjs";
import { fromPerson } from "./personFirst.mjs";

/** How long one report stays true unless it is sent again; a running bot sends again well inside it. */
export const WORK_KEPT_MS = 12 * 60_000;
/** A reply slot's whole time, its kill grace included. */
export const QUICK_KEPT_MS = REPLY_TIMEOUT_MS + 15_000;
/** How long an unanswered thread is said to have stopped, unless the bot takes it up or answers. */
export const STOPPED_KEPT_MS = 24 * 60 * 60_000;
export const MAX_WORK = 20;
const MAX_ROWS = 60;
const MAX_STEP = 80;
/** How much of the end of the main session's log says what it is doing now. */
const TAIL_BYTES = 128 * 1024;

/**
 * What a coordinator is doing, by the tool its main session last called: these words and no others. The box is
 * untrusted and a call's own words could be about any note, so only a tool's name is taken, and only to look it up.
 */
const DOING = Object.freeze({
  mcp__context__orient: "Reading notes", mcp__context__fetch: "Reading notes", mcp__context__search: "Searching notes", mcp__context__write: "Saving a note",
  mcp__threads__start_thread: "Starting a helper", mcp__threads__resume_thread: "Starting a helper", mcp__threads__nudge_thread: "Checking on its helpers",
  mcp__threads__check_work: "Checking on its helpers", mcp__threads__find_threads: "Checking on its helpers", mcp__threads__read_report: "Checking on its helpers",
  mcp__threads__check_pull_request: "Checking a pull request", waiting: "Waiting on its helpers",
  Read: "Reading files", Grep: "Reading files", Glob: "Reading files", Bash: "Running commands", WebSearch: "Searching the web", WebFetch: "Searching the web",
});

const THREAD = /^t_[a-z0-9]{1,16}$/;
const at = (item) => ({ note: item.note, thread: item.thread });
const placed = (item) => item !== null && typeof item === "object" && typeof item.note === "string" && item.note !== "" && item.note.length <= 512 && !/[\u0000-\u001f]/.test(item.note) && typeof item.thread === "string" && THREAD.test(item.thread);
const same = (a, b) => a.note === b.note && a.thread === b.thread;

/**
 * A line for the poll (`scripts.js` `pollCommand`): `work {"claims":[…],"quick":[…],"steps":{…}}`, names and ids only
 * beside the steps, and no step at all where the rows are too many to say whose it is. Runs in the box, so it leans on nothing but Node, and prints nothing where the files are not there.
 */
export function workLine() {
  return `node -e '${workScript().replaceAll("'", "'\\''")}' 2>/dev/null || true`;
}

/** `workLine`'s script over a run's folder; the simulated box runs it over its own (`sim/box.mjs`). */
export function workScript(dir = RUN_DIR) {
  return (
    `const fs=require("fs"),D=${JSON.stringify(dir)};const read=p=>{try{return JSON.parse(fs.readFileSync(p,"utf8"))}catch{return null}};` +
    `const jobs=Object.values((read(D+"/tasks.json")||{}).jobs||{}).filter(j=>j&&j.status==="claimed"&&j.route);` +
    `const claims=jobs.slice(0,${MAX_ROWS}).map(j=>({note:j.route.note,thread:j.route.thread,group:j.group}));` +
    `const quick=[];for(const d of ${JSON.stringify([HUMAN_ACTIVE, HUMAN_INBOX].map((each) => each.replace(RUN_DIR, dir)))}){let names=[];try{names=fs.readdirSync(d).filter(n=>n.endsWith(".json"))}catch{}` +
    `for(const n of names.slice(0,${MAX_WORK})){const i=read(d+"/"+n);if(i)quick.push({note:i.note,thread:i.thread})}}` +
    `const held=new Set(claims.map(c=>"t-"+c.group)),steps={};if(jobs.length<=${MAX_ROWS})for(const t of (read(D+"/threads.json")||{}).threads||[]){if(!held.has(t.id)||t.endedAt)continue;` +
    `const s=(t.steps||[]).find(s=>s&&s.state==="doing");if(s)steps[t.id.slice(2)]=String(s.text).slice(0,${MAX_STEP})}` +
    // The main session's last call, from the end of its log: a finished turn is it waiting, where a helper is running.
    `let doing;try{const p=D+"/out.jsonl",z=fs.statSync(p).size,n=Math.min(z,${TAIL_BYTES}),b=Buffer.alloc(n),f=fs.openSync(p,"r");fs.readSync(f,b,0,n,z-n);fs.closeSync(f);` +
    `for(const l of b.toString("utf8").split("\\n").reverse()){let r;try{r=JSON.parse(l)}catch{continue}if(!r||r.parent_tool_use_id)continue;` +
    `if(r.type==="result"){if(((read(D+"/threads.json")||{}).threads||[]).some(t=>t&&!t.endedAt))doing="waiting";break}` +
    `const u=r.type==="assistant"&&Array.isArray(r.message&&r.message.content)&&r.message.content.filter(c=>c&&c.type==="tool_use").pop();if(u){doing=String(u.name).slice(0,80);break}}}catch{}` +
    `if(claims.length||quick.length||doing)console.log("\\nwork "+JSON.stringify({claims,quick,steps,doing}));`
  );
}

/** What the box said, checked, since the box is untrusted: `{claims, quick, steps}`, empty where it said nothing. */
export function boxWork(output) {
  const line = String(output ?? "").split("\n").find((each) => each.startsWith("work "));
  let raw = null;
  try {
    raw = JSON.parse(line?.slice(5) ?? "null");
  } catch {
    raw = null;
  }
  const rows = (value) => (Array.isArray(value) ? value.filter(placed).slice(0, MAX_ROWS) : []);
  const steps = new Map();
  for (const [group, text] of Object.entries(raw?.steps ?? {})) {
    const said = typeof text === "string" ? text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, MAX_STEP) : "";
    if (said !== "") steps.set(group, said);
  }
  // Every row a helper holds counts for whose step it is, one with no thread of its own too.
  const notes = new Map();
  for (const claim of Array.isArray(raw?.claims) ? raw.claims : []) {
    const group = String(claim?.group);
    notes.set(group, new Set([...(notes.get(group) ?? []), typeof claim?.note === "string" ? claim.note : ""]));
  }
  return {
    claims: rows(raw?.claims).map((claim) => ({ ...at(claim), ...(notes.get(String(claim.group))?.size === 1 && steps.has(String(claim.group)) ? { step: steps.get(String(claim.group)) } : {}) })),
    quick: rows(raw?.quick).map(at),
    ...(typeof raw?.doing === "string" && Object.hasOwn(DOING, raw.doing) ? { doing: DOING[raw.doing] } : {}),
  };
}

/**
 * What a run is on now: `[{note, thread, how, since, until, step?}]`, one a thread, at most `MAX_WORK`. A claim says
 * more than the reply slot, and the slot more than that the run was started for it. `stopped` is what earlier runs left
 * (`stoppedWork`): it stays until this run takes the thread up. With no run, only that.
 */
export function workOf({ run = null, box = { claims: [], quick: [] }, stopped = [], now = Date.now() } = {}) {
  const work = [];
  const add = (item, more) => {
    if (work.length < MAX_WORK && placed(item) && !work.some((each) => same(each, item))) work.push({ ...at(item), ...more });
  };
  if (run !== null) {
    const since = Number.isSafeInteger(run.startedAt) ? run.startedAt : now;
    const until = now + WORK_KEPT_MS;
    // A thread the slot is answering says so even while the run holds it: an answer is on its way. It is given the
    // run's own start, the same in every report, so the time the page counts never goes back.
    for (const item of box.quick) add(item, { how: "quick", since, until: now + QUICK_KEPT_MS });
    for (const claim of box.claims) add(claim, { how: "main", since, until, ...(claim.step === undefined ? {} : { step: claim.step }) });
    // A run a person's message started is for that message until it answers (`fastPath`). Any other run with a list
    // of work says which threads it has taken; one without a list has all it was given. A coordinator answers a person
    // itself, or hands it to a thread with no claim, so its list would say nothing of the message it is on.
    if (run.scope || run.coordinator || !run.unified) for (const ask of (run.asks ?? []).filter(fromPerson)) add(ask, { how: "run", since, until, ...(run.coordinator && box.doing ? { step: box.doing } : {}) });
  }
  for (const each of stopped) if (each.until > now) add(each, { how: "stopped", since: each.since, until: each.until });
  return work;
}

/**
 * What is left to say of a run that ended: the person's threads it had and did not finish, where it failed or was
 * stopped. A run that ended as it should says nothing: it answered, or chose not to. `queued` are asks another run
 * takes up at once, which have not stopped.
 */
export function stoppedWork({ run, box = { claims: [], quick: [] }, failed, queued = [], stopped = [], now = Date.now() }) {
  const before = stopped.filter((each) => each.until > now);
  if (failed !== true || !run) return before;
  const held = workOf({ run, box, now });
  const people = (run.asks ?? []).filter(fromPerson).filter(placed);
  const left = held.filter((each) => people.some((ask) => same(ask, each)) && !queued.some((item) => placed(item) && same(item, each)));
  return [...left.map((each) => ({ ...at(each), since: now, until: now + STOPPED_KEPT_MS })), ...before.filter((each) => !left.some((item) => same(item, each)))].slice(0, MAX_WORK);
}
