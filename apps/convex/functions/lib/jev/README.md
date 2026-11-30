# Jev smarts

Every feature that asks the decision model anything goes through this folder.
The reasons are in `docs/decisions/storage-and-credentials/inference.md`.

"Jev" is the framework's name: the switches, the `jevUsage` table and these
files keep it. The model behind it has been Cloudflare's Clef since
2026-10-05; it was TypeSafe's Jev before that.

## What the model is

`@cf/cloudflare/clef` on Cloudflare Workers AI, which reads, stores and trains
on nothing it is sent. You give it text (`state`, up to about 100,000
characters) and up to 16 typed questions. It returns answers and never writes text:

| type | criteria | answer |
| --- | --- | --- |
| `noul` (yes/no) | `{ true: "…", false: "…" }` | `{ type: "noul", noul: 0..1 }` |
| `choice` | `{ key: "description", … }`, up to 64 | `{ type: "choice", choice, confidence, probabilities }` |
| `score` | `["level 1", "level 2", …]`, up to 10 | `{ type: "score", score, confidence, legend, probabilities }` |

Each question is `{ type, instructions, criteria }`. It costs $0.24 per
million input tokens.

## Adding a feature

1. Register it in `features.ts`:
   `myFeature: { label, onByDefault: false, dailyCallsPerWorkspace, plan: "premium" }`.
   `plan: "everyone"` lets a free workspace in too, capped at `dailyCallsFree`
   instead (`meetingSummary` is the example). The name is permanent, because
   usage and switches are keyed by it: a feature that is removed leaves its
   name in `RETIRED_JEV_FEATURE_LABELS`, so its old usage rows still read
   (auto-organize and What changed, removed by the owner on 2026-10-17).
2. Ask from an action, never from anywhere else:

   ```ts
   import { withJev, eachLimited } from "./lib/jev/client";

   await withJev(ctx, { feature: "myFeature", workspaceId }, async (jev) => {
     if (!jev) return; // off, not Premium, over the cap, or no Worker configured
     await eachLimited(items, 4, async (item) => {
       const answers = await jev.decide({ state: item.text, questions });
       if (!answers) return; // failed or refused: "no opinion", never a guess
       // read answers[questionName]
     });
   });
   ```

3. Read note text through the file barrier (`files.runFileOperation`) at the
   caller's clearance. Skip encrypted notes. Never store a question, an answer
   or note text in Convex. Anything that names a note goes in the customer's
   bucket under `.context/`.
4. Keep the pure parts (building questions, reading answers) in plain modules
   with tests. `packages/shared/src/iconSuggest.ts` is the worked example.
5. Flip `onByDefault` to `true` in the PR that ships the feature's screens.

Do not call `fetch` on `/decide`, and do not name the model outside this
folder and the Worker. `__tests__/jev.test.ts` fails if you do.

## Usage and cost

- `jevUsage` has one row per UTC day, feature and workspace: calls, failed,
  refused, questions, tokens (estimated as characters ÷ 4), `costMicroUsd`
  and ms.
- `aiModelUsage` splits the same spend by model (one row per UTC day,
  feature, model and workspace), written by `addModelUsage` next to
  `addUsage`. Its costs sum to the `jevUsage` cost for the same report; spend
  from before the table existed has no model rows.
- Staff read `api.functions.admin.jevUsageReport({ days })`, which gives
  totals and daily series per feature, with each switch's state.
- The staff roster (`admin.censusReport`) shows each account's cost over the
  census window, summed over the workspaces it owns (`spend.ts`, read through
  the `by_workspace_day` index under one row budget).
- `JEV_USD_PER_MTOK` in the Convex environment overrides the price.

## Turning it off

- One feature: `admin.setJevSwitch({ feature: "ownerSuggest", off: true })`.
- Everything: `admin.setJevSwitch({ feature: "*", off: true })`.
- Back to the registry default: `off: null`.
- Without the database: set `JEV_DISABLED` to `all` (or `ownerSuggest,other`)
  in the Convex environment.

A switch takes effect on the next `withJev`. A feature whose switch is off
should behave as if it does not exist.

## The one feature that is not asked from an action

`assistant` (Tex's built-in model; Tex is a separate service that reaches
Context through its door) is a chat model with tools, and its tools run in the
gateway, so the gateway makes the Workers AI call. It still goes through this
gate and meter: the gateway asks `/gateway/builtin-model` before the first
round, which counts the turn, and reports token counts afterwards
(`functions/builtinModel.ts`).

`meetingSummary` works the same way for a meeting summary's model call, on the
Anthropic model rather than Workers AI: `/gateway/meeting-summary` before the
call and `/gateway/meeting-summary/usage` after it (`functions/meetingSummary.ts`).
Both features share `turns.ts` for the grant, the count and the record.
