/**
 * WHERE A BOT ON TEX CAN RUN ITS THREADS, AND WHAT EACH PLACE CAN DO (SUPA-367,
 * docs/decisions/app-and-console/runners.md): the bot's own environment and the computers its card lets it use, as
 * `tex_bot { op: "runners" }` answers them. Tex states its own Worker and box itself.
 *
 * Facts for Tex's code: names of tools, repositories and computers, counts, a word for why one is closed, and the last
 * reported runner readings (load, free disk, and bounded health with timestamps and freshness). Never a sign-in, a
 * secret, a variable or a host.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import nodeRunner from "../../../../packages/shared/src/texContract/nodeRunner.cjs";
import { call } from "../machines/jobCalls.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { listMeta } from "../vault/entries.js";
import { environmentOf } from "./environment.js";
import { environmentSignInFacts, environmentSignInsOn, ownSignInPresent } from "./environmentSignIns.js";
import { loginsFor, readForLogins } from "./computerLogins.js";
import { environmentNeedsSecrets } from "./machineRunGate.js";
import { cardOnOurModels, helpersBoxOn } from "./onTex.js";
import { runnerBound } from "./runnerClient.js";
import { boxPropsOf, helperComputerOf } from "./texBotCard.js";
import { keyOf, vaultFor } from "./workspaceEnvironments.js";

const { boxFor, fallbacksOf, runSettings } = botRunner;
/** The tools a helper can be started with in a bot's box; Antigravity can't be messaged or stopped there. */
const BOX_ENGINES = ["claude-code", "codex"];
const INTERNET = { full: "full", allowlist: "listed", none: "none" };

/** The bot's own box: its card's environment, or the box a bot with none gets, which has the whole internet. */
async function environmentRunner({ store, session, env, bot, card, picked, settings }) {
  const { environment } = picked;
  // The gate `tex_bot_box` holds a start to: any other card has its box to itself, and Tex starts nothing in it.
  const open = cardOnOurModels(card) && helpersBoxOn(session);
  // The tools the box itself would pick from.
  const lines = boxPropsOf(card.props);
  const chain = [runSettings(lines), ...fallbacksOf(lines)].map(({ harness }) => harness);
  const tools = BOX_ENGINES.filter((engine) => chain.includes(engine));
  const facts = environment && environmentSignInsOn(env) ? await environmentSignInFacts(vaultFor(store, environment.payer), environment.name) : [];
  const signedIn = await Promise.all(tools.map(async (engine) => ({ engine, own: await ownSignInPresent(store, bot, engine), shared: facts.find((fact) => fact.harness === engine) })));
  const usable = signedIn.filter(({ own, shared }) => own || shared?.connected === true);
  const resting = usable.length > 0 && usable.every(({ own, shared }) => !own && shared.resting === true);
  return {
    id: nodeRunner.runnerId("environment"),
    place: "environment",
    computer: null,
    name: environment?.name ?? "",
    engines: usable.map(({ engine }) => engine),
    machine: true,
    internet: environment ? INTERNET[environment.network] ?? null : "full",
    // With no environment, or one that lists none, which repositories it reaches is GitHub's to say.
    repos: environment?.repos?.length > 0 ? environment.repos : null,
    pays: "environment",
    memoryMb: boxFor(settings.helperLimit).memoryGiB * 1024,
    resumes: true,
    online: runnerBound(env),
    // How many may run at once is the work list's own count, against the card's helper limit.
    room: null,
    freeMb: null,
    closed: !open ? "off" : picked.skip ? "badEnvironment" : resting ? "plan_limit" : null,
  };
}

/**
 * What a start on a computer would ask with where logins may be used there (`machines/botHelpers.js`): the version its
 * person approves, the environment, and which tools that environment has a login for. A place that would refuse the start
 * then says so here, and a server with nothing signed in is offered for the tools Context adds a login for.
 */
async function loginsAsked(card, { store, session, env, needs, readNote, listVault, callWorkspace }) {
  const read = await readForLogins(card, { store, session, env, readNote, callWorkspace });
  if (read.skip) throw new Error("card unread");
  const logins = needs || read.environment?.flash ? await loginsFor(store, read.environment, env, { list: listVault }) : null;
  return { ...(read.environment?.flash ? { flash: true } : {}), version: read.version, wide: read.wide, environment: keyOf(read.environment), logins: logins !== null, loginTools: ["claude", "codex"].filter((tool) => logins?.[tool] !== undefined) };
}

/**
 * `card` is the caller's own, read now (`texBotCard`); `store` reads as the bot's person. Throws when something could not
 * be read, so a bot whose vault is briefly out of reach is asked about again and never told that it has nowhere to run.
 */
export async function botRunners({ store, session, env, bot, card }, { readNote = readNoteForGateway, listVault = listMeta, callWorkspace = call } = {}) {
  const settings = runSettings(card.props);
  const picked = await environmentOf(card, { store, session, readNote, env, callWorkspace });
  const flash = settings.runsOn === "computer" && ["openrouter-key", "deepseek-key"].includes(settings.billing);
  if (flash && picked.skip) return [];
  const box = flash ? null : await environmentRunner({ store, session, env, bot, card, picked, settings });
  const machineId = helperComputerOf(card.props);
  if (machineId === null) return flash ? [] : [box];
  const needs = flash || !picked.skip && (await environmentNeedsSecrets(store, picked.environment, { list: listVault }));
  const asked = picked.skip ? {} : await loginsAsked(card, { store, session, env, needs, readNote, listVault, callWorkspace });
  if (flash && !asked.flash) return [];
  const answer = await callWorkspace(env, session.workspaceId, "ws.machine.runners", { bot: { ownerId: session.actorUserId, name: bot }, machineId, ...asked });
  if (answer?.ok !== true) throw new Error("computers unread");
  // The rules a start on a computer is held to (`machines/botHelpers.js`): no secret goes there, so a
  // bot that needs one is offered only a computer kept for its person's bots, and never a colleague's for `only_my_computers`.
  const barred = picked.skip ? "badEnvironment" : needs ? "needsSecrets" : null;
  if (asked.flash) {
    // Same choices as assignBotHelper: no box, other engine or borrowed computer.
    return answer.runners.filter((r) => r.mine && r.dedicated && r.engines.includes("claude-code"))
      .map(({ mine: _mine, dedicated: _dedicated, ...runner }) => ({ ...runner, pays: null, engines: ["claude-code"] }));
  }
  const computers = settings.onlyMyComputers ? answer.runners.filter((runner) => runner.mine) : answer.runners;
  const open = (dedicated) => barred === null || (barred === "needsSecrets" && dedicated === true);
  return [...computers.map(({ mine: _mine, dedicated, ...runner }) => (open(dedicated) ? runner : { ...runner, closed: barred })), box];
}
