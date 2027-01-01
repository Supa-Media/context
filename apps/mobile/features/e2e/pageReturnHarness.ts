/**
 * The pure half of the SUPA-527 fixture timing harness: thresholds from the project's acceptance, sample summaries,
 * the pass verdict and parsing a Mail address from the router's href. Kept free of React and the DOM so fixture tests
 * can check the arithmetic and the verdict without a browser.
 *
 * Every result it builds is synthetic fixture evidence: made-up personas and notes, a simulated phone viewport (390px)
 * and a 1440px desktop viewport. It is not live authentication, not production delivery and not integrations.
 */

import { mailAddressFrom, type MailAddress } from "../console/mail/page/mailAddress";

/** Acceptance thresholds (projects/backlog/page-return-memory/performance-scope.md). */
export const RETURN_MEDIAN_MS = 300;
export const RETURN_P95_MS = 1_000;
export const FIRST_OPEN_MAIL_P95_MS = 2_000;

export const HARNESS_LABEL =
  "dev-slot synthetic fixture evidence; synthetic notes and made-up personas; not live authentication, not production delivery, not integrations";

export type SwitchDirection = "notes->mail" | "mail->notes";
/** `first-open` is Notes→Mail on a fresh mount with empty page memory; `return` is any later switch between the two. */
export type SwitchKind = "first-open" | "return";

export interface SwitchSample {
  direction: SwitchDirection;
  kind: SwitchKind;
  /** Milliseconds from the switch press to the first animation frame drawing the destination's content. */
  ms: number;
  /** Animation frames sampled from the press until that frame. */
  frames: number;
  /** Frames in that span where the content region was empty (neither page's content present). */
  blankFrames: number;
}

export interface Summary {
  n: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  minMs: number;
}

export interface BehaviourChecks {
  draftKept: boolean;
  notesScrollKept: boolean;
  mailScrollKept: boolean;
  accountChangeCleared: boolean;
  workspaceChangeCleared: boolean;
}

export interface HarnessDetails {
  notesScroller: string;
  notesScrollBefore: number;
  notesScrollAfter: number;
  mailScrollBefore: number;
  mailScrollAfter: number;
  draftWords: string;
  draftAfterReturn: string;
  accountClearCalls: string[];
  workspaceClearCalls: string[];
}

export interface HarnessResult {
  synthetic: true;
  label: string;
  viewport: { width: number; height: number; phone: boolean };
  flags: readonly string[];
  trials: number;
  cycles: number;
  samples: SwitchSample[];
  firstOpenMail: Summary;
  returns: Summary;
  notesReturn: Summary;
  mailReturn: Summary;
  frames: { total: number; blank: number; maxPerSwitch: number };
  checks: BehaviourChecks & { noEmptyFrame: boolean; returnMedian: boolean; returnP95: boolean; firstOpenP95: boolean };
  details: HarnessDetails | null;
  pass: boolean;
  error?: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
}

export const round1 = (value: number): number => Math.round(value * 10) / 10;

/** Nearest-rank percentile of an unsorted list; 0 for an empty list. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)));
  return sorted[rank - 1]!;
}

/** Median is the middle value, or the mean of the two middle values for an even count. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function summarize(values: readonly number[]): Summary {
  if (values.length === 0) return { n: 0, medianMs: 0, p95Ms: 0, maxMs: 0, minMs: 0 };
  return {
    n: values.length,
    medianMs: round1(median(values)),
    p95Ms: round1(percentile(values, 95)),
    maxMs: round1(Math.max(...values)),
    minMs: round1(Math.min(...values)),
  };
}

export const EMPTY_BEHAVIOUR: BehaviourChecks = {
  draftKept: false,
  notesScrollKept: false,
  mailScrollKept: false,
  accountChangeCleared: false,
  workspaceChangeCleared: false,
};

export function buildHarnessResult(input: {
  samples: readonly SwitchSample[];
  checks?: BehaviourChecks | null;
  details?: HarnessDetails | null;
  viewport: { width: number; height: number; phone: boolean };
  flags: readonly string[];
  trials: number;
  cycles: number;
  startedAt: string;
  durationMs: number;
  error?: string;
}): HarnessResult {
  const { samples } = input;
  const returns = samples.filter((each) => each.kind === "return").map((each) => each.ms);
  const firstOpen = samples.filter((each) => each.kind === "first-open").map((each) => each.ms);
  const notesReturn = samples.filter((each) => each.kind === "return" && each.direction === "mail->notes").map((each) => each.ms);
  const mailReturn = samples.filter((each) => each.kind === "return" && each.direction === "notes->mail").map((each) => each.ms);
  const firstOpenMail = summarize(firstOpen);
  const returnSummary = summarize(returns);
  const blankFrames = samples.reduce((sum, each) => sum + each.blankFrames, 0);
  const checks = input.checks ?? EMPTY_BEHAVIOUR;
  const noEmptyFrame = samples.length > 0 && blankFrames === 0;
  const returnMedian = returns.length > 0 && returnSummary.medianMs <= RETURN_MEDIAN_MS;
  const returnP95 = returns.length > 0 && returnSummary.p95Ms <= RETURN_P95_MS;
  const firstOpenP95 = firstOpen.length > 0 && firstOpenMail.p95Ms <= FIRST_OPEN_MAIL_P95_MS;
  const error = input.error;
  const pass =
    error === undefined &&
    noEmptyFrame &&
    returnMedian &&
    returnP95 &&
    firstOpenP95 &&
    checks.draftKept &&
    checks.notesScrollKept &&
    checks.mailScrollKept &&
    checks.accountChangeCleared &&
    checks.workspaceChangeCleared;
  return {
    synthetic: true,
    label: HARNESS_LABEL,
    viewport: input.viewport,
    flags: input.flags,
    trials: input.trials,
    cycles: input.cycles,
    samples: [...samples],
    firstOpenMail,
    returns: returnSummary,
    notesReturn: summarize(notesReturn),
    mailReturn: summarize(mailReturn),
    frames: {
      total: samples.reduce((sum, each) => sum + each.frames, 0),
      blank: blankFrames,
      maxPerSwitch: samples.reduce((most, each) => Math.max(most, each.frames), 0),
    },
    checks: { ...checks, noEmptyFrame, returnMedian, returnP95, firstOpenP95 },
    details: input.details ?? null,
    pass,
    ...(error === undefined ? {} : { error }),
    startedAt: input.startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: round1(input.durationMs),
  };
}

/**
 * The Mail address a router href names, as `routeMail` writes it (`mailHref`), or null for a non-Mail page. The
 * fixture's router uses this the way the console's route reads `/mail/<slug>/...`; `readBack` in `mailAddress.ts`
 * does the same round trip from an address.
 */
export function mailAddressFromHref(href: string): MailAddress | null {
  const [path, query = ""] = String(href).split("?");
  if (path === undefined || !path.startsWith("/mail/")) return null;
  const note = path.split("/").slice(3).map(decodeURIComponent);
  return mailAddressFrom({ ...Object.fromEntries(new URLSearchParams(query)), ...(note.length === 0 ? {} : { note }) });
}

/** A compact human summary for the runner's stdout. */
export function describeResult(result: HarnessResult): string {
  const c = result.checks;
  return [
    `pass=${result.pass} viewport=${result.viewport.width}x${result.viewport.height} phone=${result.viewport.phone}`,
    `firstOpenMail p95=${result.firstOpenMail.p95Ms}ms (n=${result.firstOpenMail.n}, max=${result.firstOpenMail.maxMs}ms)`,
    `returns median=${result.returns.medianMs}ms p95=${result.returns.p95Ms}ms (n=${result.returns.n}; notes ${result.notesReturn.medianMs}/${result.notesReturn.p95Ms}ms, mail ${result.mailReturn.medianMs}/${result.mailReturn.p95Ms}ms)`,
    `frames total=${result.frames.total} blank=${result.frames.blank} maxPerSwitch=${result.frames.maxPerSwitch}`,
    `checks draft=${c.draftKept} notesScroll=${c.notesScrollKept} mailScroll=${c.mailScrollKept} accountClear=${c.accountChangeCleared} workspaceClear=${c.workspaceChangeCleared}`,
    `thresholds noEmptyFrame=${c.noEmptyFrame} returnMedian=${c.returnMedian} returnP95=${c.returnP95} firstOpenP95=${c.firstOpenP95}`,
    ...(result.error === undefined ? [] : [`error=${result.error}`]),
  ].join("\n");
}
