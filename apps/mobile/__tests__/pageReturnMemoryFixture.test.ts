/**
 * @jest-environment jsdom
 */

/**
 * THE SUPA-527 FIXTURE TIMING HARNESS (route A): the fixture-only `flags=` allow-list, the sample arithmetic and pass
 * verdict against the project's acceptance thresholds, and the router-href Mail address parser the fixture shell uses
 * for `routeMail`. These are tests of fixture code only; the measured run itself happens in the dev-slot Browser CI
 * build at the exact head and is synthetic fixture evidence, not live authentication, production delivery or
 * integrations.
 *
 * SABOTAGE: raise RETURN_MEDIAN_MS / RETURN_P95_MS / FIRST_OPEN_MAIL_P95_MS above the samples and the threshold tests
 * fail; drop blankFrames from noEmptyFrame and the empty-frame test fails; drop any check from the pass expression and
 * its failing test fails; drop the allow-list guard in fixtureFlags and the unknown-flag test fails.
 */
import { expect, test } from "@jest/globals";
import { FIXTURE_FLAGS, fixtureFlags } from "../features/e2e/fixtureFlags";
import {
  FIRST_OPEN_MAIL_P95_MS,
  RETURN_MEDIAN_MS,
  RETURN_P95_MS,
  buildHarnessResult,
  mailAddressFromHref,
  median,
  percentile,
  summarize,
  type BehaviourChecks,
  type SwitchSample,
} from "../features/e2e/pageReturnHarness";
import { MAIL_HOME, mailHref, sameAddress, type MailAddress } from "../features/console/mail/page/mailAddress";

const goodChecks: BehaviourChecks = {
  draftKept: true,
  notesScrollKept: true,
  mailScrollKept: true,
  accountChangeCleared: true,
  workspaceChangeCleared: true,
};

const sample = (kind: SwitchSample["kind"], direction: SwitchSample["direction"], ms: number, blankFrames = 0): SwitchSample => ({
  kind,
  direction,
  ms,
  frames: Math.max(1, Math.ceil(ms / 16)),
  blankFrames,
});

const resultWith = (samples: SwitchSample[], checks: BehaviourChecks = goodChecks, error?: string) =>
  buildHarnessResult({
    samples,
    checks,
    details: null,
    viewport: { width: 390, height: 844, phone: true },
    flags: [FIXTURE_FLAGS[1]],
    trials: 3,
    cycles: 1,
    startedAt: "2026-12-31T00:00:00.000Z",
    durationMs: 1234.5,
    ...(error === undefined ? {} : { error }),
  });

test("fixture flags keep fixes=on and add only allow-listed flags from flags=", () => {
  expect(fixtureFlags({})).toEqual([]);
  expect(fixtureFlags({ fixes: "on" })).toEqual(["mobile.small-page-fixes"]);
  expect(fixtureFlags({ flags: "app.page-return-memory" })).toEqual(["app.page-return-memory"]);
  expect(fixtureFlags({ fixes: "on", flags: "app.page-return-memory, app.page-return-memory" })).toEqual([
    "mobile.small-page-fixes",
    "app.page-return-memory",
  ]);
  expect(fixtureFlags({ flags: "not.a-flag, app.page-return-memory, ,staff.everything" })).toEqual(["app.page-return-memory"]);
  expect(fixtureFlags({ fixes: "off", flags: "unknown" })).toEqual([]);
  expect(FIXTURE_FLAGS).toContain("app.page-return-memory");
});

test("median and nearest-rank p95 summarise samples", () => {
  expect(percentile([], 95)).toBe(0);
  expect(median([])).toBe(0);
  expect(median([1, 2, 3])).toBe(2);
  expect(median([1, 2, 3, 4])).toBe(2.5);
  const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
  expect(percentile(twenty, 95)).toBe(19);
  expect(percentile(twenty, 50)).toBe(10);
  expect(summarize([10, 20, 30, 40])).toEqual({ n: 4, medianMs: 25, p95Ms: 40, maxMs: 40, minMs: 10 });
});

test("a run within every threshold and behaviour check passes, with returns split by direction and frames counted", () => {
  const samples: SwitchSample[] = [
    sample("first-open", "notes->mail", 420),
    sample("return", "mail->notes", 90),
    sample("return", "notes->mail", 120),
    sample("return", "mail->notes", 140),
    sample("return", "notes->mail", 160),
    sample("return", "mail->notes", 180),
  ];
  const result = resultWith(samples);
  expect(result.pass).toBe(true);
  expect(result.synthetic).toBe(true);
  expect(result.label).toContain("not live authentication");
  expect(result.label).toContain("not production delivery");
  expect(result.label).toContain("not integrations");
  expect(result.firstOpenMail).toMatchObject({ n: 1, p95Ms: 420, medianMs: 420 });
  expect(result.returns).toMatchObject({ n: 5, medianMs: 140, p95Ms: 180 });
  expect(result.notesReturn.n).toBe(3);
  expect(result.mailReturn.n).toBe(2);
  expect(result.frames.blank).toBe(0);
  expect(result.frames.total).toBe(samples.reduce((sum, each) => sum + each.frames, 0));
  expect(result.checks).toMatchObject({
    noEmptyFrame: true,
    returnMedian: true,
    returnP95: true,
    firstOpenP95: true,
  });
});

test("a return median over 300 ms, a return p95 over 1 s or a first-open Mail p95 over 2 s fails", () => {
  expect(RETURN_MEDIAN_MS).toBe(300);
  expect(RETURN_P95_MS).toBe(1000);
  expect(FIRST_OPEN_MAIL_P95_MS).toBe(2000);
  const slowMedian = resultWith([sample("first-open", "notes->mail", 100), sample("return", "mail->notes", 301)]);
  expect(slowMedian.checks.returnMedian).toBe(false);
  expect(slowMedian.pass).toBe(false);

  const slowP95 = resultWith([
    sample("first-open", "notes->mail", 100),
    ...Array.from({ length: 18 }, () => sample("return", "notes->mail", 100)),
    sample("return", "notes->mail", 1200),
    sample("return", "notes->mail", 1200),
  ]);
  expect(slowP95.returns.p95Ms).toBeGreaterThan(1000);
  expect(slowP95.checks.returnP95).toBe(false);
  expect(slowP95.pass).toBe(false);

  const slowFirst = resultWith([sample("first-open", "notes->mail", 2001), sample("return", "mail->notes", 100)]);
  expect(slowFirst.firstOpenMail.p95Ms).toBe(2001);
  expect(slowFirst.checks.firstOpenP95).toBe(false);
  expect(slowFirst.pass).toBe(false);
});

test("any blank frame, a failed behaviour check, missing samples or an error fails the run", () => {
  const base = [sample("first-open", "notes->mail", 100), sample("return", "mail->notes", 100)];
  const blank = resultWith([base[0]!, base[1]!, sample("return", "notes->mail", 100, 2)]);
  expect(blank.frames.blank).toBe(2);
  expect(blank.checks.noEmptyFrame).toBe(false);
  expect(blank.pass).toBe(false);

  for (const key of Object.keys(goodChecks) as (keyof BehaviourChecks)[]) {
    const failed = resultWith(base, { ...goodChecks, [key]: false });
    expect(failed.pass).toBe(false);
    expect(failed.checks[key]).toBe(false);
  }

  const empty = resultWith([]);
  expect(empty.pass).toBe(false);
  expect(empty.checks.noEmptyFrame).toBe(false);
  expect(empty.firstOpenMail.n).toBe(0);

  const errored = resultWith(base, goodChecks, "timed out waiting for Mail");
  expect(errored.error).toBe("timed out waiting for Mail");
  expect(errored.pass).toBe(false);
});

test("the fixture router reads the Mail address routeMail writes back from its href", () => {
  const cases: MailAddress[] = [
    MAIL_HOME,
    { ...MAIL_HOME, view: "asks", note: "inbox/mail/direct/ada--marlow/abc.md", thread: "t_1" },
    { ...MAIL_HOME, view: "team", find: "timber" },
    { ...MAIL_HOME, view: "closed", note: "inbox/mail/direct/ada--marlow/abc.md", page: "projects/slipway/plan.md" },
    { ...MAIL_HOME, to: "@marlow" },
  ];
  for (const address of cases) {
    const parsed = mailAddressFromHref(mailHref("harbor-crew", address));
    expect(parsed).not.toBeNull();
    expect(sameAddress(parsed!, address)).toBe(true);
  }
  expect(mailAddressFromHref(mailHref("harbor-crew"))).toEqual(MAIL_HOME);
  expect(mailAddressFromHref("/console/harbor-crew/notes/a.md")).toBeNull();
  expect(mailAddressFromHref("/mail/harbor-crew?view=asks&thread=t_2")).toEqual({ ...MAIL_HOME, view: "asks", thread: null, note: null });
});
