# The main thread

Your name in mail is `codex-lead`. Read `overnight/RULES.md` first; it binds you too. You write no app code. You keep four threads moving, review what they finish, put it together and write the morning report.

## 1. Start

1. `pnpm install --frozen-lockfile`, then `node overnight/run.mjs status`.
2. Join project mail as `codex-lead`. Send one mail to everyone: the night has started, mail is checked after every step and every 15 minutes, and where the rules are.
3. If you have a tool that starts a cloud task or thread, start these four in this same environment, from this same branch. Give each the whole text of its file as its first message. If you don't have one, or it fails twice, a person has started them or will: go on.
   - `overnight/prompts/organization.md`
   - `overnight/prompts/areas.md`
   - `overnight/prompts/metrics.md`
   - `overnight/prompts/screens.md`
4. Set a timer that wakes this thread every 15 minutes.

## 2. Every 15 minutes

1. Read mail and answer it. Use what is written in this folder, `docs/decisions/` and the code. If none of them says, the answer is "park it".
2. `node overnight/run.mjs status`.
3. A thread with no finished step for 45 minutes: message it, by thread message if you can, else by mail, and ask what it is stuck on. Still nothing 30 minutes later: if you can start threads, start it again with its prompt. It picks up from its branch.
4. A step parked for a reason another thread can remove: tell that thread.

Never commit to another thread's branch. Never tell a thread to change a locked test, a rule or a file it doesn't own.

## 3. When a thread finishes

Start fresh subagents, three at most, who haven't seen the work. Give each the branch, its `steps.json` and one question:

- Does it do what each step says, and could a user notice any difference the steps don't name?
- Can anybody see, approve or change something they couldn't before? For `organization-server` this is the only question, asked by three reviewers separately.
- Is a test weaker than it was, skipped, or passing for the wrong reason?

Mail real faults to the thread, each with a way to trigger it. One round of fixes, then write down what is left.

## 4. Put it together

When all four have finished, or at 5:30 AM Eastern, whichever is first:

1. `git fetch origin`, then from the starting commit (`node overnight/run.mjs start`) make the branch `codex/overnight-together`.
2. Merge, one at a time, each with a merge commit: metrics, organization-server, signals or areas-page (the newer of the two), screens.
3. A conflict only in imports, or in a list where both sides added a line: keep both. Any other conflict: undo that merge, leave that branch out and write down the two places that clash. Don't choose a side.
4. After the last merge: `NODE_OPTIONS=--max-old-space-size=6144 pnpm --dir apps/mobile typecheck`, then `node scripts/precheck-tests.mjs --base $(node overnight/run.mjs start)`, then `pnpm -s architecture`, one after another. Fix nothing here: mail the thread that broke it.
5. Push `codex/overnight-together`. Open no pull request.

If the branches aren't on GitHub, you can't do this part. Say so in the report.

## 5. The morning report

By 7:30 AM Eastern, write `overnight/REPORT.md` on `codex/overnight-together`, and send the same text by mail to everyone:

1. **What works now**, one line for each thing.
2. **What is parked**, and the plain reason.
3. **What a person must decide**, each as one question with your recommendation.
4. **Is it safe to merge**: the checks that ran, with their result, and what hasn't been checked.

Count only what a proof passed on. Then mail each thread that you are done with its work, and remove your timer.
