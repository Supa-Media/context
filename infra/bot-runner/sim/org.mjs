/**
 * The made-up organization the joined simulation runs (`join.mjs`), the rates it is fitted to, and the policy changes it
 * can try. Names are made up; the shape (seats, areas, 2 approvals, 30 minutes to escalate) follows a real one.
 */
import { FLEET } from "./days.mjs";

const OPUS = "claude-opus-5-5";
const seat = (id, parent, actor, kind, areas = []) => ({ id, parent, actor, kind, areas });

/** The random days' five bots and two more, so every specialist seat is held. */
export const BOTS = Object.freeze([
  ...FLEET,
  { mail: "birch", name: "Birch", owner: "@lin", model: OPUS, helpers: 10, batch: 2, limit: 200 },
  { mail: "flint", name: "Flint", owner: "@nora", model: OPUS, helpers: 10, batch: 2, limit: 400, warm: 30 },
]);
/** Who gets a project's pull requests to build, in turn. */
export const BUILDERS = Object.freeze(["flint", "harbor", "tinder"]);
export const BUILDER_SEAT = "software-engineer";

const POSITIONS = Object.freeze([
  seat("founder", null, "nora", "human", ["company"]),
  seat("partner", "founder", "lin", "human", ["product"]),
  seat("executive-assistant", "founder", "ledger", "bot"),
  seat("product-lead", "partner", "birch", "bot"),
  seat("growth-lead", "partner", "maple", "bot", ["growth"]),
  seat("cto", "founder", "quill", "bot", ["engineering"]),
  seat("devops-lead", "cto", "harbor", "bot", ["devops"]),
  seat("quality-lead", "cto", "tinder", "bot"),
  seat(BUILDER_SEAT, "cto", "flint", "bot"),
]);
const assistant = (from, to, grantor) => ({ from, to, areas: [], actions: [], exclusions: [], expiresAt: null, source: "chart", grantor, powers: ["personal", "routine"], grantedBy: to });
const LINKS = Object.freeze([assistant("executive-assistant", "founder", "nora"), assistant("product-lead", "partner", "lin")]);

const VOTERS = Object.freeze({
  company: ["executive-assistant", "product-lead", "cto"],
  product: ["product-lead", "quality-lead", "devops-lead"],
  growth: ["growth-lead", "executive-assistant", "product-lead"],
  engineering: ["cto", "devops-lead", "quality-lead", "product-lead"],
  devops: ["cto", "devops-lead", "quality-lead", "product-lead"],
});
export const AREAS = Object.freeze(Object.keys(VOTERS));
const policiesWith = ({ approvals = 2, escalate = "30m" } = {}) => Object.fromEntries(Object.entries(VOTERS).map(([area, voters]) => [area,
  `---\narea: ${area}\ndecision: routine_change\nbot_approvals: ${approvals}\neligible_positions: [${voters.join(", ")}]\nallow_proposer_vote: false\nescalate_after: ${escalate}\n---\n\n# Routine\n`]));

export const ORGANIZATION = Object.freeze({ positions: POSITIONS, links: LINKS, policies: policiesWith(), checkIn: null, practice: {}, grounding: null });
/** Who votes on an area's projects. */
export const votersOf = (area) => VOTERS[area];
/** Every seat that judges projects: all bots but the builder. */
export const SPECIALISTS = Object.freeze(POSITIONS.filter((each) => each.kind === "bot" && each.id !== BUILDER_SEAT).map((each) => each.id));

/**
 * What a real organization of this shape did from Dec 15 to 23, 2026 (nine days, counted from its project notes and
 * merged pull requests). They replace `CALIBRATED_DEFAULTS` of the policy simulator, which were measured two weeks
 * earlier and no longer hold: then 5 projects a day were opened and 40% never finished.
 */
export const MEASURED = Object.freeze({
  openedPerDay: 10.6, // 95 projects opened
  finishedPerDay: 7, // 63 of those already finished
  setAsideShare: 0.1, // 9 of the 95 sit in the backlog
  pullsPerProject: 3.2, // 203 pull requests over the 63 finished projects
  otherPullsPerDay: 62, // 558 more on long-running projects or on none
});

/** What nobody has measured. Every one is printed under a report. */
export const ASSUMED = Object.freeze({
  /** Pull requests in a small, medium and large project: 3.4 on average, beside the 3.2 measured. */
  pulls: Object.freeze({ S: 1, M: 4, L: 10 }),
  /** Pull requests of one project built at the same time. */
  together: 2,
  /** Projects a person must release themselves. */
  personReleases: 0.1,
});

/**
 * How long 44 of the 55 projects started and finished Dec 17 to 23, 2026 really took, in hours. Only the day a project
 * began is written down, so its start is the latest it could be: counted from the start of that day instead, the
 * average is 41.5 and the middle one 31.8.
 */
export const TIMED = Object.freeze({
  days: 7, projects: 44, average: 25.6, median: 13.4, averageAtMost: 41.5, medianAtMost: 31.8,
  building: 9.3, // 1.7 before the first pull request and 7.6 from there to the last merge
  approving: 2.1, // after the last merge, waiting for a late yes on the brief
  closing: 13.2, // the last check and closing; 1.1 more went to the deploy and the hour it is watched
  after: Object.freeze({ average: 16.4, median: 8.7, overDay: 8 / 44 }), // everything after the last merge
  unchecked: 13 / 44, // closed without the last check
});

/**
 * How projects are really run (`closing.mjs`). The waits are fitted to `TIMED` (`pnpm sim:org --fit`), whose projects
 * waited for their owner's assistant to close them. Since context#1457 the bot that merges the last change closes the
 * project, within 2 hours; that every bot does so in time is assumed.
 */
export const PRACTICE = Object.freeze({
  briefsLate: 21 / 36, // briefs approved after the first merge; measured
  asksLate: Object.freeze({ medianHours: 1.8, p90Hours: 9 }), // before anybody asks for such an approval
  betweenPulls: Object.freeze({ medianHours: 3, p90Hours: 15 }), // for each pull request after a project's first
  closing: Object.freeze({ medianHours: 6, p90Hours: 48 }), // the last check and closing: a few take days
  closeWithinHours: 2, // a project is closed at most this long after its last merge; null waits for `closing`
});

/**
 * How often a person writes to each seat: the share of days one does, and the messages on such a day. Counted from a
 * real organization's mail, Dec 20 to 23, 2026 (Eastern days). Most seats' talk with people only moved into that mail
 * on Dec 23, so the shares are a floor, and that day was a busy one.
 */
export const PEOPLE_WRITE = Object.freeze({
  cto: { days: 1, messages: 24 },
  "executive-assistant": { days: 0.5, messages: 25 },
  "growth-lead": { days: 0.25, messages: 26 },
  "product-lead": { days: 0.25, messages: 7 },
  [BUILDER_SEAT]: { days: 0.25, messages: 1 },
  "devops-lead": { days: 0, messages: 0 },
  "quality-lead": { days: 0, messages: 0 },
});

/** How a seat's closeness to a person rises and fades (`contact.mjs`). All assumed. */
export const CLOSENESS = Object.freeze({
  halfLifeDays: 3, // without a message, half of it is gone after this long
  gain: 0.5, // the share of the distance left that one message closes
  floor: 0.1, // a seat nobody writes to still knows something from its notes
  drifted: 0.3, // below this a seat is called drifted, and a check-in policy sends it to its person
});

/**
 * How a project's quality is scored, out of 100 (Dev, 2026-12-23): a person's review most, then specialists whose
 * comment changed it, each worth as much as the specialist is close to a person.
 */
export const QUALITY = Object.freeze({
  person: 40, // a person reviewed it
  changed: 20, // a specialist's comment changed it, times that specialist's closeness then
  counted: 3, // the most such specialists counted, the closest first
  commented: 2, // every other specialist who commented
  changeShare: 0.4, // assumed: comments that change a project; a vote against always does
});

/**
 * How well a seat's bot is grounded (`grounding.mjs`): the mean of its measured rates. Real numbers name real bots, so
 * they come in a file (`--grounding`), and a rate or a seat without one is taken as `unmeasured`.
 */
export const GROUNDING = Object.freeze({
  unmeasured: 0.7, // assumed
  rework: 0.5, // assumed: the share of its pull requests a builder with no grounding at all does again
});
export function groundedAt(rates) {
  if (typeof rates === "number") return rates;
  const each = ["read", "kept", "proved"].map((name) => rates?.[name] ?? GROUNDING.unmeasured);
  return each.reduce((sum, rate) => sum + rate, 0) / each.length;
}
/** How many pull requests a project takes beside one done right the first time. */
export const reworkOf = (grounding) => 1 + GROUNDING.rework * (1 - grounding);

const policy = (options) => (input) => ({ ...input, policies: policiesWith(options) });
/** Policy changes to try by name; `change` answers the organization with it made. */
export const POLICY_CHANGES = Object.freeze({
  "one-approval": { about: "1 bot approval instead of 2", change: policy({ approvals: 1 }) },
  "three-approvals": { about: "3 bot approvals instead of 2", change: policy({ approvals: 3 }) },
  "slow-escalation": { about: "a stuck vote goes to a person after 4 hours instead of 30 minutes", change: policy({ escalate: "4h" }) },
  "people-sign-briefs": { about: "people sign their own areas' briefs, with no assistant doing it for them", change: (input) => ({ ...input, links: [] }) },
  "close-by-owner": { about: "every project waiting for its owner's assistant to check and close it, as before Dec 24, 2026", change: (input) => ({ ...input, practice: { closeWithinHours: null } }) },
  "briefs-first": { about: "as written: nothing is built before its brief is approved", change: (input) => ({ ...input, practice: { briefsLate: 0 } }) },
  "check-in-first": { about: "a specialist who has drifted checks in with their person before a project they vote on starts", change: (input) => ({ ...input, checkIn: { before: true } }) },
  "regular-check-ins": { about: "every specialist checks in with their person every 2 days", change: (input) => ({ ...input, checkIn: { everyDays: 2 } }) },
  "well-grounded": { about: "every bot reads the notes first, keeps them up and backs its claims", change: (input) => ({ ...input, grounding: 1 }) },
  "badly-grounded": { about: "bots do that 3 times in 10", change: (input) => ({ ...input, grounding: 0.3 }) },
  "people-release": { about: "a person releases every project", change: (input) => ({ ...input, personReleases: 1 }) },
});
