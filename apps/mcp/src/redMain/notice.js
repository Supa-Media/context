/**
 * What the red-main mail says and who gets it (docs/decisions/testing/red-main-mail.md). Everything here is the
 * gateway's own: the caller names runs, commits and a kind, and nothing it sends is ever a word, a name or an address.
 */

import { REPOSITORY } from "../search/testSet/oidc.js";

/** The kinds, and which event may ask for each: a red main is only ever told by the full run that failed. */
export const KINDS = Object.freeze({
  red: { event: "workflow_run", drill: false, late: false },
  "still-red": { event: "workflow_run", drill: false, late: true },
  "drill-red": { event: "workflow_dispatch", drill: true, late: false },
  "drill-still-red": { event: "workflow_dispatch", drill: true, late: true },
});

/** The DevOps lead's position, Bug Basher's: the reminder, and anything the gateway can't place. */
export const DEVOPS_LEAD = "pos-6";

/**
 * Each bot's position, by the folder its branches are in. Every merge is made by one shared GitHub login, so the
 * branch is the only thing that names a bot. A branch not listed (a person's session, say) is nobody's: DevOps lead.
 */
export const BRANCH_POSITIONS = Object.freeze({
  anvil: "pos-27",
  "bug-basher": "pos-6",
  closer: "pos-25",
  forge: "pos-24",
  "grok-bot": "pos-9",
  linus: "pos-26",
  "mr-beast": "pos-13",
  mrbeast: "pos-13",
  steve: "pos-20",
  "steve-jobs": "pos-20",
  "tex-worker": "pos-19",
  torvalds: "pos-3",
  urkel: "pos-4",
  wh: "pos-23",
  workhorse: "pos-23",
});

/** The position whose bot made `branch`, or null. */
export function positionOfBranch(branch) {
  const [folder, ...rest] = typeof branch === "string" ? branch.split("/") : [];
  return rest.length > 0 && Object.hasOwn(BRANCH_POSITIONS, folder) ? BRANCH_POSITIONS[folder] : null;
}

export const MAX_SUSPECTS = 20;
const RUN = /^[1-9]\d{0,19}$/;
const SHA = /^[0-9a-f]{40}$/;
const FIELDS = new Set(["kind", "run", "green", "suspects"]);

/**
 * The notice asked for: `{kind, run, green, suspects}`, or `{problem}`. `run` is the red run, `green` the last green
 * one or null, `suspects` the merges between them, oldest first. Any other field is refused, not ignored, so a caller
 * that tries to name a recipient or say something hears that it can't.
 */
export function readNotice(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return { problem: "not a notice" };
  if (Object.keys(body).some((name) => !FIELDS.has(name))) return { problem: "a notice has only a kind, a run, a green run and suspects" };
  const { kind, run, green = null, suspects } = body;
  if (typeof kind !== "string" || !Object.hasOwn(KINDS, kind)) return { problem: "no such kind of notice" };
  if (typeof run !== "string" || !RUN.test(run)) return { problem: "the run is not a run id" };
  if (green !== null && (typeof green !== "string" || !RUN.test(green))) return { problem: "the green run is not a run id" };
  if (!Array.isArray(suspects) || suspects.length > MAX_SUSPECTS || !suspects.every((sha) => typeof sha === "string" && SHA.test(sha))) return { problem: `suspects are up to ${MAX_SUSPECTS} commit ids` };
  return { kind, run, green, suspects: [...new Set(suspects)] };
}

const web = `https://github.com/${REPOSITORY}`;
const runLink = (id, words) => `[${words}](${web}/actions/runs/${id})`;
const mergeLink = ({ sha, pr }) => (pr === null ? `[${sha.slice(0, 7)}](${web}/commit/${sha})` : `[context#${pr}](${web}/pull/${pr})`);
const mergeName = ({ sha, pr }) => (pr === null ? sha.slice(0, 7) : `context#${pr}`);

/** How every line of a notice opens. No other line holds it, so a mailbox that does has this notice already. */
export const noticeTopic = ({ kind, run }) => `[topic: ${KINDS[kind].drill ? "Test: " : ""}${KINDS[kind].late ? "Main is still red" : "Main is red"}, run ${run}]`;

/**
 * The words for one recipient. `merges` is every suspect as `{sha, pr, position}`; `position` is who is written to;
 * `missed` is the positions whose bot could not be written to, which the DevOps lead is told.
 */
export function noticeText({ kind, run, green, merges, position, missed = [] }) {
  const { drill, late } = KINDS[kind];
  const lead = position === DEVOPS_LEAD;
  const mine = merges.filter((merge) => merge.position === position);
  const unknown = merges.filter((merge) => merge.position === null);
  const unreached = merges.filter((merge) => missed.includes(merge.position));
  // A merge is a link the first time it is named and plain after that: with `MAX_SUSPECTS` of them linked twice, the
  // notice was longer than a mail may be, and could never be sent.
  const linked = new Set();
  const listed = (some) => some.map((merge) => (linked.has(merge.sha) ? mergeName(merge) : linked.add(merge.sha) && mergeLink(merge))).join(", ");
  const lines = [];
  if (drill) lines.push("**This is a test of the red-main mail. Main is not red.** Please reply here that it arrived, and do nothing else. A real one would say:", "");
  lines.push(late ? `**Main is still red, 30 minutes after ${runLink(run, "this full run")} failed.** Nothing new deploys until a full run passes.` : `**Main is red: ${runLink(run, "this full run")} failed.** Nothing new deploys until a full run passes.`);
  lines.push("");
  if (late) {
    lines.push("It's yours as DevOps lead now: revert the merge that broke it, or work out which one did.");
  } else {
    if (mine.length > 0) lines.push(`You merged ${listed(mine)}, which may have broken it. You have 30 minutes from when the run failed to revert it or fix it. If the failure looks random, re-run the failed jobs once first.`);
    if (lead && unknown.length > 0) lines.push(`I can't tell which bot merged ${listed(unknown)}. Please find who did; they have the same 30 minutes.`);
    if (lead && merges.length === 0) lines.push("I can't tell which merge broke it, so nobody else was written to.");
    if (lead && unreached.length > 0) lines.push(`I couldn't write to the bot that merged ${listed(unreached)}. Please tell them; they have 30 minutes from when the run failed.`);
  }
  lines.push("");
  lines.push(`- **Merges since the last green run:** ${merges.length === 0 ? "not known" : listed(merges)}`);
  lines.push(`- **Last green run:** ${green === null ? "not known" : runLink(green, "this one")}`);
  lines.push(`- **The revert:** with one suspect, a draft opens by itself, and marking it ready undoes the merge. With several, [the revert workflow](${web}/actions/workflows/revert-red-main.yml) lists the command for each.`);
  return `${noticeTopic({ kind, run })} ${lines.join("\n")}`;
}

/** Who is written to, before anyone's mailbox is looked up. */
export function positionsFor(kind, merges) {
  if (KINDS[kind].late || merges.length === 0) return [DEVOPS_LEAD];
  return [...new Set(merges.map((merge) => merge.position ?? DEVOPS_LEAD))];
}
