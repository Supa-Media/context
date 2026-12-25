# A card chooses which helper classes a bot may use (SUPA-459, Seyi, 2026-12-25)

Seyi: "we need to be able to control that setting on the bot card, for some bots we want their helpers to only be smart
models, some bots we want them only small models, some we want them to choose the best model for the job more or less
than a model". The card's `helper_models:` line is that setting, read by `packages/shared/src/modelClasses.cjs` for
every harness. `lite` and `small` are one class; `heavy` and `large` are one class. Card keys `model_lite:` and
`model_heavy:` name the same models as `model_small:` and `model_large:`.

- A fixed tier (`lite`, `medium`, `heavy`) puts every helper on that class.
- A ceiling (`medium or less`, `sonnet or less`, `<= medium`, `up to medium`) keeps classes at or below it.
- A floor (`medium or more`, `>= medium`) raises classes below it.
- With no line, helpers may use any class at or below the card's own `model:`, so a Sonnet card does not start a
  helper on Opus and an Opus card still starts a small helper on Haiku.

From 2026-12-24 until this change, unnamed helper sizes, coordinator turns and the quick-reply slot ran on the card's
own model (context#1557). Those turns and the reply slot run on the resulting small class again. `people.md` is still
given to every coordinator turn and every thread.

Reversing it: `infra/bot-runner/test/modelClasses.test.mjs` fails.
