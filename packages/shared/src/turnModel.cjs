"use strict";

/**
 * Which model a bot's own turn runs on, from its card. The gateway starts a turn with it (`apps/mcp/src/machines/
 * botHelpers.js`) and the bot's sign names it (`botSign.cjs`), so the name a person sees is the model that answers.
 */

const botRunner = require("./botRunner.cjs");
const { modelClassesOf, peopleModelOf } = require("./modelClasses.cjs");
const { engineLinesOf } = require("./texContract/engineChoice.cjs");

const { modelOf, ourModelOf, providerOf, runSettings } = botRunner;

/**
 * The model a start on a computer runs on: the card's `model:`, or null for the tool's own. A coordinator's turn and a
 * light helper (`quick`) run on the card's small one where `model_small:` names it, as in the cloud
 * (docs/decisions/app-and-console/helper-models.md). `person` is Tex's word that this start answers a person: where the
 * card names `model_people:`, it runs on that one.
 */
function computerModelOf(props, { quick, person }, settings = runSettings(props)) {
  const main = typeof props?.model === "string" && props.model.trim().toLowerCase() === settings.model ? settings.model : null;
  if (main === null || props.coordinator !== "on") return main;
  const provider = settings.harness === "codex" ? "openai" : providerOf(settings.billing);
  const forPeople = person ? peopleModelOf(props, { harness: settings.harness, provider, modelOf }) : null;
  if (forPeople !== null) return forPeople;
  if (!quick || typeof props.model_small !== "string") return main;
  return modelClassesOf(props, { harness: settings.harness, model: main, provider, modelOf }).small;
}

/** Where Tex runs this bot's turns, "computer" or "worker" (our own models), or null for a bot it doesn't run. */
function texPlaceOf(props) {
  const { system, choice } = engineLinesOf(props, "bot");
  return system === "tex" && (choice?.place === "computer" || choice?.place === "worker") ? choice.place : null;
}

/** The model that answers a person for a bot on Tex, or null where its card names none we know. */
function texTurnModelOf(props) {
  const place = texPlaceOf(props);
  return place === "computer" ? computerModelOf(props, { quick: true, person: true }) : place === "worker" ? ourModelOf(props) : null;
}

module.exports = { computerModelOf, texPlaceOf, texTurnModelOf };
