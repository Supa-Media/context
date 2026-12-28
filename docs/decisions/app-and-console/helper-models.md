# A card chooses which helper classes a bot may use (SUPA-459, Seyi, 2026-12-25)

Seyi: "we need to be able to control that setting on the bot card, for some bots we want their helpers to only be smart
models, some bots we want them only small models, some we want them to choose the best model for the job more or less
than a model". Later the same day: "lets use small, medium, and large if thats already the abstraction". The card's
`helper_models:` line is that setting, read by `packages/shared/src/modelClasses.cjs` for every harness. The class
names stay `small`, `medium` and `large`. Card keys stay `model_small:`, `model_medium:` and `model_large:`.

- A fixed tier (`small`, `medium`, `large`) puts every helper on that class.
- A ceiling (`medium or less`, `sonnet or less`, `<= medium`, `up to medium`) keeps classes at or below it.
- A floor (`medium or more`, `>= medium`) raises classes below it.
- With no line, helpers may use any class at or below the card's own `model:`, so a Sonnet card does not start a
  helper on Opus and an Opus card still starts a small helper on Haiku.

From 2026-12-24 until this change, unnamed helper sizes, coordinator turns and the quick-reply slot ran on the card's
own model (context#1557). Those turns and the reply slot run on the resulting small class again. `people.md` is still
given to every coordinator turn and every thread.

On a computer (`apps/mcp/src/machines/botHelpers.js`) a coordinator's turn and a light helper run on the small class too,
where the card names `model_small:`. Any other start there runs on `model:`: Tex doesn't yet say a helper's size.

## A model of its own for answering people (Seyi, 2026-12-27)

Seyi: "I kind of want torvalds to respond to my messages using a smart model though", after most bots moved to Haiku to
save the Claude plan. `model_people:` on a coordinator's card names that model, and its other work keeps the cheap one.

- It is used on a computer for a start Tex marks `person: true` on `/agent/machine/assign`: a turn that reads a person's
  message, a turn woken by a thread that did a waiting person's ask, and a thread holding a person's row, because threads
  often send the result themselves. Any person counts, not only the bot's own.
- With no line, or one its tool can't run, everything is as above. `helper_models:` does not move it: it is no class.
- The mark only picks between models the card itself names, so a wrong one costs money and opens nothing.
- A cloud run (`runs_on: cloudflare`) does not read the line.

Reversing it: `apps/mcp/test/machineBotHelpers.test.mjs` ("what answers a person") fails.

Reversing the classes: `infra/bot-runner/test/modelClasses.test.mjs` fails.

## DeepSeek on an OpenRouter key

**A DeepSeek card can be paid with an OpenRouter key** (Seyi, 2026-12-27, for a test on one bot). A saved key that
starts with `sk-or-` sends the run to `openrouter.ai` instead of `api.deepseek.com`. The intercept writes the model
and the companies that may serve it on every request (`infra/bot-runner/src/openRouter.js`): DeepSeek Flash alone,
from two US companies, and only while OpenRouter lists them as keeping nothing. Left to choose, OpenRouter picks by the
price of new text, and most of a bot's text is cached: the lowest price for new text cost more for a real day than
DeepSeek itself. The box can't widen it: the key opens nothing but messages, and tools OpenRouter would run itself, web search among them,
are left out. An environment's own `openrouter.ai` secret isn't the bot's key and goes out untouched. V4 Pro is refused.

## Any model OpenRouter lists

**A card can name any model OpenRouter lists** (Seyi, 2026-12-27: "we should support openrouter natively, so we can
select from any of the openrouter supported models"), with `billing: openrouter-key` and `model:` as OpenRouter names
it (`z-ai/glm-5.4`). The gateway reads OpenRouter's lists live (`apps/mcp/src/botRunner/openRouterCatalog.js`), so a new
model needs no release, and gives the run three things: the model, who may serve it, and its price. The DeepSeek card
above is unchanged.

- **Private wherever it can be.** A model that a US company serves, in no place OpenRouter names outside the US, and
  that it lists as keeping nothing, runs only there. Most companies name no place, so this is about who holds the notes
  and for how long, not where: only 37 of 147 such models had a company that says it is in the US (2026-12-27). "Safety retention" isn't that: `zdr: true` allows it by default,
  and it stores requests whether flagged or not. An offer's tag also reaches every offer whose tag begins with it, so a
  tag that would reach an unsafe one is left out.
- **The rest run too** (Seyi, 2026-12-27, choosing all of them over private US hosts only). Their host may be outside
  the US or keep the notes. Requests still ask for no company that collects data (`data_collection: "deny"`).
- **Never unpriced.** Our own list has no price for these, and a model with none counted as $0, so a daily limit would
  never have stopped it. A run is priced at the dearest of the offers it may use, and one with no price doesn't start.
- **Set for the whole run.** A refresh renews a run's other keys and leaves this one, so a run never moves to another
  model, company or price halfway.
- **One model a run.** Helpers of every class run the card's model: the intercept sets it on every request.
- **Picked by searching** (mocks approved by Seyi, 2026-12-27). A card billed to an OpenRouter key searches the whole list
  in its Model row (`OpenRouterPicker.tsx`), with each price; the gateway's `openrouter-models` answers it, for an agent
  too (`bot_run`). One with no private offer says "Host may keep notes" under its name and again below the list once
  picked. OpenRouter is a billing any card can choose; Add a bot doesn't offer it yet.
- **Work waits.** A model nobody offers for a moment, or a list that can't be read, keeps the bot's queue and tries again:
  a routine or a wake has no other copy.

Reversing it: `apps/mcp/test/openRouterCatalog.test.mjs`, `apps/mobile/__tests__/openRouterPicker.test.ts` and `infra/bot-runner/test/openRouter.test.mjs` fail.
