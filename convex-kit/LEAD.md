# The lead

Your name in mail is `codex-convex-lead`. Read [RULES.md](./RULES.md) first; it binds you too. You write no code. You keep three threads moving, review what they finish, put it together and write the report.

## 1. Start

1. Set up as RULES.md's "Practical" says, then `node convex-kit/run.mjs status`.
2. Join project mail. Note your start time with `date -u`. Send one mail to each of the three: the run has started, mail is checked after every step and every 15 minutes, and where the rules are.
3. Dev2 starts the other three conversations themselves. You can't start or wake one. Mail and each one's own timer are how you reach it.
4. Set a timer that wakes this conversation every 15 minutes.

## 2. Every 15 minutes

1. Read mail and answer it. Use what is written in this folder, `docs/decisions/` and the code. If none of them says, the answer is "park it".
2. `node convex-kit/run.mjs status`.
3. A thread with no finished step for 45 minutes: mail it and ask what it is stuck on. Still nothing 30 minutes later: mail it once more, write it in the report, and go on with the others.
4. A step parked for a reason another thread can remove: tell that thread.

Never commit to another thread's branch. Never tell a thread to change a locked test, a rule or a file it doesn't own.

## 3. When a thread finishes

"FINISHED for now" counts. Start fresh subagents, three at most, who haven't seen the work. Give each the branch, its `steps.json` and one question:

- Does it do what each step says, and nothing else? For everything deleted: who called it, searched by name in the whole repository? Could anybody using Context notice a difference the steps don't name?
- Could anybody now see a note they may not open, keep access that was taken away, or lose stored text? Look hard at every place where an old answer became "none" or an empty list. Two reviewers ask this separately for `tree` and for `gateway`.
- Is a test weaker than it was, skipped, or passing for the wrong reason? Compare every deleted case with the list in `PROGRESS.md`. A case about who may see or do something may only go if the function it called is gone **and** another test still holds the same rule.

Mail real faults to the thread, each with a way to trigger it. One round of fixes, then write down what is left.

## 4. Put it together

`gateway` starts later than the others: its steps are still being proved, and the planner mails it when they are ready. Put `tree` and `unused` together as soon as both have finished, and report. Add `gateway` in a second round when it has finished, or 12 hours after you started, whichever is first:

1. `git fetch origin`, then from the starting commit (`node convex-kit/run.mjs start`) make the branch `codex/convex-removal-together`.
2. Merge, one at a time, each with a merge commit: tree, unused, gateway. The branches are `codex/convex-removal-<folder>`.
3. `apps/convex/scope.json` and `apps/mcp/test/unit*.list` may conflict. For `scope.json`, take either side and run `node scripts/check-convex-scope.mjs --write`. For the lists, a line stays only if its file exists. A conflict only in imports: keep what the code below uses. Any other conflict: undo that merge, leave that branch out and write down the two places that clash. Don't choose a side.
4. After the last merge, one after another, with `export FULL_TESTS=1`: `node convex-kit/types.mjs`, `cd apps/convex && npx vitest run; cd ../..`, `cd apps/mcp && TEST_STUCK_MS=1500000 node test/run.mjs; cd ../..`, `pnpm -s architecture`, `node scripts/check-convex-scope.mjs`. The two suites take 5 to 15 minutes each. Fix nothing here: mail the thread that broke it.
5. Push `codex/convex-removal-together`. Open no pull request: the planner reviews it and does that.

If the branches aren't on GitHub, you can't do this part. Say so in the report.

## 5. The report

Write `convex-kit/REPORT.md` on `codex/convex-removal-together`, and send the same text by mail to `convex-planner`:

1. **What is gone**, one line for each thing, and how far the three counts of `node scripts/check-convex-scope.mjs` fell.
2. **What is parked**, and the plain reason.
3. **What Dev2 must decide**, each as one question with your recommendation.
4. **Is it safe to merge**: the checks that ran, with their result, and what hasn't been checked. Nobody has tried any of this on production: say so.

Count only what a proof passed on. Then mail each thread that you are done with its work. Remove your timer after the second round.
