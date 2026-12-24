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

export const ORGANIZATION = Object.freeze({ positions: POSITIONS, links: LINKS, policies: policiesWith() });

/**
 * What a real organization of this shape did from Dec 15 to 23, 2026 (nine days, counted from its project notes and
 * merged pull requests). They replace `CALIBRATED_DEFAULTS` of the policy simulator, which were measured two weeks
 * earlier and no longer hold: then 5 projects a day were opened and 40% never finished.
 */
export const MEASURED = Object.freeze({
  openedPerDay: 10.6, // 95 projects opened
  finishedPerDay: 7, // 63 of those already finished
  setAsideShare: 0.1, // 9 of the 95 sit in the backlog
  medianHours: 36, // only 14 finished projects carry both dates, in whole days: 1 to 2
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
  /** Messages people write to bots in an hour they are awake. */
  messagesPerHour: 4,
  /**
   * Fitted to `MEASURED` (`pnpm sim:org --fit`): projects that sit idle for a while, and the median hours they do. It
   * stands for every wait the two simulators do not explain, so it is a finding as much as a setting.
   */
  parkRate: 0.8,
  parkHours: 36,
});

/** How a project's quality is scored, out of 100 (Dev, 2026-12-23): specialists' comments that changed it, a person's review most. */
export const QUALITY = Object.freeze({
  person: 50, // a person reviewed it
  changed: 15, // each specialist whose comment changed it
  commented: 5, // each specialist who commented and changed nothing
  changeShare: 0.4, // assumed: comments that change a project; a vote against always does
});

const policy = (options) => (input) => ({ ...input, policies: policiesWith(options) });
/** Policy changes to try by name; `change` answers the organization with it made. */
export const POLICY_CHANGES = Object.freeze({
  "one-approval": { about: "1 bot approval instead of 2", change: policy({ approvals: 1 }) },
  "three-approvals": { about: "3 bot approvals instead of 2", change: policy({ approvals: 3 }) },
  "slow-escalation": { about: "a stuck vote goes to a person after 4 hours instead of 30 minutes", change: policy({ escalate: "4h" }) },
  "people-sign-briefs": { about: "people sign their own areas' briefs, with no assistant doing it for them", change: (input) => ({ ...input, links: [] }) },
  "people-release": { about: "a person releases every project", change: (input) => ({ ...input, personReleases: 1 }) },
});
