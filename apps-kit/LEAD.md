# The lead

Your name in mail is `codex-lead`. Read `apps-kit/RULES.md` first; it binds you too. You write no app code, apart from joining the branches in part 4. You keep the others moving, review what they finish and put it together. Claude, `app-planner`, reads the result and merges it.

| Folder | Conversation | Branch |
|---|---|---|
| `organization-screens` | codex-org-screens | `codex/apps-organization-screens` |
| `organization-apart` | codex-org-server | `codex/apps-organization-apart` |
| `mail-look` | codex-mail-look | `codex/apps-mail-look` |
| `mail-data` | codex-mail-data | `codex/apps-mail-data` |
| `bots-pages` | codex-bots-pages | `codex/apps-bots-pages` |
| `bots-data` | codex-bots-data | `codex/apps-bots-data` |

The branch `codex/apps-organization-server` is left over from a trial. Nobody uses it.

The two Bots folders started later, from a newer commit of this kit. Nobody else needs that commit: don't merge it into another branch, and never take its `START` files.

## 1. Start

1. `pnpm install --frozen-lockfile`, then `node apps-kit/run.mjs status`.
2. Send one mail to everyone: you review, mail is read after every step, and where the rules are. You can't start or wake a conversation. Mail and each one's own timer are how you reach it.
3. Set a timer that wakes this conversation every 30 minutes.

## 2. Every 30 minutes

1. Read mail and answer it. Use what is written in this folder, `docs/decisions/` and the code. If none of them says, the answer is "park it".
2. `node apps-kit/run.mjs status`.
3. A conversation with no finished step for 90 minutes: ask once what it is stuck on. Still nothing 60 minutes later: tell `app-planner` and go on with the others.
4. A step parked for a reason somebody else can remove: tell them.

Never commit to another conversation's branch. Never tell anybody to change a locked test, a rule or a file they don't own.

## 3. When one finishes

Start fresh subagents, three at most, who haven't seen the work. Give each the branch, its `steps.json` and one question:

- Does it do what each step says, and could a person using the app notice any difference?
- Can anybody see, approve or change something they couldn't before? For `organization-apart` this is the only question, asked by three reviewers separately.
- Is a test weaker than it was, lost, or passing for the wrong reason? Is a contract wider than what the screens use?

Mail real faults to the conversation, each with a way to trigger it. One round of fixes, then write down what is left.

## 4. Put each app together

An app is ready when both its branches are finished and reviewed. Don't wait for another app. `organization-apart` already holds `organization-screens` from its step `join-screens` on, so there merging it alone is enough.

1. From the starting commit (`node apps-kit/run.mjs start organization-screens`, `mail-look` or `bots-pages`) make `codex/apps-organization-together`, `codex/apps-mail-together` or `codex/apps-bots-together`, and merge the two branches, each with a merge commit.
2. In `appBoundary.test.ts` both took lines out of the same two lists: keep a line only if both kept it. Any other conflict: work out what each side meant, keep both, and never drop a check.
3. The two halves were typed apart, so the typecheck may now find places where they don't fit. Fix those in the contracts and the `appHosts` files only, by the same rules as the steps (no `any`, no cast through `unknown`).
4. Run, one after another: the app's typecheck, every proof of both folders, `pnpm -s architecture`, and `pnpm --dir apps/mobile lint`.
5. Write `apps-kit/<app>.md`, one page: what works now, what is parked and why, what the reviewers found and what was done, and which checks ran with their result. Say which of them didn't run.
6. Push, and mail `app-planner`: the branch, its last commit and that page's path. Open no pull request.

Claude may answer with faults. Fix them on the together branch, run the proofs they touch and push again.

Your work is finished when `app-planner` writes that all three apps are merged, or 24 hours after the last folder started. Then tell everyone you are done with their work, and remove your timer.
