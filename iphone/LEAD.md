# The lead

Your name in mail is `codex-iphone-lead`. Read [RULES.md](./RULES.md) first; it binds you too. You write no app code. You keep four threads moving, review what they finish, put it together and write the report.

## 1. Start

1. Set up as RULES.md's "Practical" says, then `node iphone/run.mjs status`.
2. Join project mail. Note your start time with `date -u`. Send one mail to each of the four: the run has started, mail is checked after every step and every 15 minutes, and where the rules are.
3. Dev2 starts the other four conversations themselves. You can't start or wake one. Mail and each one's own timer are how you reach it.
4. Set a timer that wakes this conversation every 15 minutes.

## 2. Every 15 minutes

1. Read mail and answer it. Use what is written in this folder, `docs/decisions/` and the code. If none of them says, the answer is "park it".
2. `node iphone/run.mjs status`.
3. A thread with no finished step for 45 minutes: mail it and ask what it is stuck on. Still nothing 30 minutes later: mail it once more, write it in the report, and go on with the others.
4. A step parked for a reason another thread can remove: tell that thread.

Never commit to another thread's branch. Never tell a thread to change a locked test, a rule or a file it doesn't own.

## 3. When a thread finishes

"FINISHED for now" counts. Start fresh subagents, three at most, who haven't seen the work. Give each the branch, its `steps.json` and one question:

- Does it do what each step says, and could somebody using the app notice any difference the steps don't name?
- Could anybody see, save or start something they shouldn't? Think of a stranger's link, an old card on a locked screen, somebody who left a workspace, a share that lands in the wrong workspace, and signing out. For `alerts` and `share` this is asked by two reviewers separately.
- Does it still work in the App Store app, which has none of the native parts? And is a test weaker than it was, skipped, or passing for the wrong reason?

Mail real faults to the thread, each with a way to trigger it. One round of fixes, then write down what is left.

## 4. Put it together

When all four have finished, or 9 hours after you started, whichever is first:

1. `git fetch origin`, then from the starting commit (`node iphone/run.mjs start`) make the branch `codex/iphone-together`.
2. Merge, one at a time, each with a merge commit: wiring, lock, alerts, share. The branches are `codex/iphone-<folder>`.
3. A conflict only in imports, or in a list where both sides added a line: keep both. Any other conflict: undo that merge, leave that branch out and write down the two places that clash. Don't choose a side.
4. After the last merge, one after another: `node iphone/types.mjs --all`, `pnpm --dir apps/mobile exec jest __tests__/iphone __tests__/appConfig.test.js __tests__/iosIpaValidator.test.js __tests__/supa-framework.test.js __tests__/meetingsController __tests__/meetingActivity.test.ts`, `node --test apps/mcp/test/alertPicture.test.mjs apps/mcp/test/alertSender.test.mjs apps/mcp/test/phoneAlerts.test.mjs`, `pnpm --dir infra/router exec vitest run`, `node scripts/precheck-tests.mjs --base $(node iphone/run.mjs start)`, `pnpm -s architecture`. Fix nothing here: mail the thread that broke it.
5. Push `codex/iphone-together`. Open no pull request: the planner reviews it and does that.

If the branches aren't on GitHub, you can't do this part. Say so in the report.

## 5. The report

Write `iphone/REPORT.md` on `codex/iphone-together`, and send the same text by mail to `iphone-planner`:

1. **What works now**, one line for each thing.
2. **What is parked**, and the plain reason.
3. **What Dev2 must decide**, each as one question with your recommendation.
4. **Is it safe to merge**: the checks that ran, with their result, and what hasn't been checked. Nobody has tried any of this on a real iPhone: say so.

Count only what a proof passed on. Then mail each thread that you are done with its work. Keep your timer, and tell nobody to remove theirs: fixes may still come by mail. All timers end when `iphone-planner` writes that the work is merged, or 24 hours after the start.
