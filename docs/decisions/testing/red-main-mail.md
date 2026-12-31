# A red main mails the bots that must act

Torvalds approved this on 2026-12-25 with five conditions (SUPA-412, fix 7). A pull request waits for one check, so a
merge can turn main red ([ci-pipelines](./ci-pipelines.md#one-check-before-a-merge)), and nothing deploys until it is
green again. On 2026-12-24 main was red for 38 minutes, and only somebody happening to look found it.

## What happens

1. A full run on main fails. `revert-red-main.yml` starts, as before, and opens the draft revert.
2. Its `mail` job tells the gateway at once. The gateway asks each bot that merged one of the suspects to revert or fix
   it within 30 minutes. A merge it can't place goes to the DevOps lead, and the mail says so.
3. Its `mail-if-still-red` job waits until 30 minutes after the run failed and reads main again. If main is still red,
   the gateway asks the DevOps lead to act, with the red run, the last green run and the suspects.

A second red run on an already red main names the first one, so it sends nothing new. The script reads back to the last
green run to find that first one, as far as GitHub lists runs (1,000). The reminder keeps the run it started with and
asks only whether a full run has passed since, so later red, cancelled or timed-out runs don't stop it. Two runs can go
at once, so the older of two red runs can end last; it is then the first one, and its narrower first mail goes out too. The reminder reads main's runs again before it goes,
so it leaves out a merge an older run has cleared since, and only the first red run's job sends one.

## The rules, and what holds each

- **The mail jobs hold no secret.** They have `contents: read` and `id-token: write`, and run main's code. The revert
  job, which holds the admin token, has no `id-token`. Held by `scripts/red-main-mail.test.mjs`.
- **The gateway's address takes one caller.** `POST /internal/red-main/notice` (`apps/mcp/src/redMain/door.js`) takes a
  token GitHub signed, for the audience `context-red-main`, from this repository's `revert-red-main.yml` on main. It
  checks the signature, issuer, audience, expiry, repository, `job_workflow_ref` and `ref` with the Test Set's own check
  (`search/testSet/oidc.js`), and takes each token once.
- **The caller sends only a kind, run ids and 40-hex commit ids.** Any other field is refused. The gateway writes every
  word and never repeats a title or a branch name.
- **Recipients are a fixed list of bot positions** (`BRANCH_POSITIONS` in `redMain/notice.js`). Every merge is made by
  one shared GitHub login, so the gateway reads the pull request's branch and takes the folder it is in. A branch not
  listed, a position held by a person or by nobody, and a failed read all go to the DevOps lead.
- **Each run and kind is sent once**, kept in one small object (`workspaceStore/redMainIndex.js`). It counts as
  sent only when everyone who must hear has. Until then the gateway answers 503, the script tries five times over 3
  minutes 45 seconds, and each try skips a mailbox that has the notice already. A try that died is taken over after two
  minutes. If someone still can't be told, the job fails, where it shows. A read of GitHub that fails is
  tried again the same way, four more times.
- **Off without a merge:** put `mail: off` in the front matter of `organization/policies/devops/red-main-mail.md` in the
  workspace. The gateway reads it on every call. If it can't be read, nothing is sent and the job fails, where it shows.
- **Only production has the address** (`CONTEXT_RED_MAIN_MAIL`).

The refusals are in `apps/mcp/test/redMainMail.test.mjs`: a branch ref, another workflow, a wrong audience, an expired
token, a replay, and a person as recipient.

## How the gateway knows which workspace

The caller has no session, and a workspace id does not belong in a public file. The hourly usage sync runs in the one
workspace `USAGE_WORKSPACE` names, after checking its owner, so each run writes that workspace and owner to the same
small object. The door checks the owner again on every call. Until the first usage run after a deploy, it answers 503.

## Trying it without breaking main

Push a branch with a broken suite, run the full set on it, and give the failed run's id to the workflow on main:

```
gh workflow run full-checks.yml --ref <branch>
gh workflow run revert-red-main.yml --ref main -f drill=<run id>
```

Both mails arrive, the second after 30 minutes, and each opens by saying it is a test. The revert job does not run. A
run started by hand can send only a test: the gateway checks the event GitHub signed.

## What a simplification would cost

- **Mailing from the revert job** would put `id-token: write` beside the admin token.
- **Letting the caller name the bot or the words** would make the address a way to write to anyone's inbox as Context.
- **Waiting in the first job** would send both mails late, and waiting under the revert's concurrency group would hold
  the next revert back for 30 minutes.
- **A switch in the repository** could not be turned off while main is red, which is when it matters.
