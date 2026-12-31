/**
 * Whom a lifecycle's open steps wait on, worked out from its steps and who has which inbox now (`lifecycleAsks.js` says
 * the rules). It reads no table and keeps nothing: the steps come from a sheet's text or from its rows (`stepsKept.js`).
 */

import areaBots from "../../shared/src/areaBots.cjs";
import mailRoles from "../../shared/src/mailRoles.cjs";
import botFolders from "../../shared/src/botFolders.cjs";
import { parseDue } from "../../shared/src/dueWords.cjs";
import { plainName, sameName, shortWords } from "../../shared/src/plainWords.cjs";
import { closed, currentSteps, LIFECYCLE_FILE, namesIn, responsibleOwner, waitsOn } from "../rules/lifecycleSteps.js";
import { assigneeOf, isFinished } from "../rules/ownedProjects.js";
import { stepInteraction } from "./ownSteps.js";

const { mailJoinName } = areaBots;
const { cardMailName } = botFolders;
const { holderOfArea } = mailRoles;

export function stepRouting({ props: propsAt, people, bots, areasRoot, holderOf, pinnedOn, waitingOnOn }) {
  /** The mail name of the bot a name reaches, or null for a person, Tex or nobody. */
  function botOf(name) {
    const directory = bots();
    const card = directory?.cardOfMail?.(mailJoinName(name)) ?? directory?.cardOf?.(name) ?? null;
    if (card === null) return null;
    const mail = cardMailName(card);
    return typeof mail === "string" && mail !== "" && mail !== "tex" ? mail : null;
  }

  /** The note a sheet's project is: its folder's `about.md`, or the one note beside the sheet. */
  const aboutOf = (sheetPath) => (sheetPath.endsWith(`/${LIFECYCLE_FILE}`) ? `${sheetPath.slice(0, -LIFECYCLE_FILE.length)}about.md` : `${sheetPath.slice(0, -(LIFECYCLE_FILE.length + 1))}.md`);

  /** Whose inbox a name reaches: `{bot, via}` (via: the person it is for), or null. */
  function inboxOf(name) {
    const bot = botOf(name);
    if (bot !== null) return { bot, via: null };
    const person = people.named(name);
    if (person === null) return null;
    const delegate = people.botOf(person);
    return delegate === null ? null : { bot: delegate, via: plainName(name), person };
  }

  /**
   * The bot holding the area a project names (`area:` on its about.md, or on its one note), as its mail name, or null.
   * Read as mail routing reads an area (`mailRoles.cjs` `holderOfArea`): a bot owner, or a person owner's area bot.
   */
  function areaHolderOf(sheetPath) {
    if (typeof sheetPath !== "string") return null;
    const said = propsAt(aboutOf(sheetPath))?.area;
    const root = areasRoot();
    if (typeof said !== "string" || typeof root !== "string" || root === "") return null;
    const area = said.trim().replace(/^\/+|\/+$/g, "").replace(/\/about\.md$/i, "");
    if (area === "") return null;
    const folder = area.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? area : `${root}/${area}`;
    const props = propsAt(`${folder}/about.md`);
    if (props == null || props.area === false) return null;
    const holder = holderOfArea(props);
    return holder === null ? null : botOf(holder);
  }

  /**
   * Who sent a lifecycle ask: the step's first owner with an inbox (as its bot mail name), else the holder of the
   * project's area, else Hermes (the lifecycle runner's operations seat) when its card is here, else null. Never a plain
   * owner name with no inbox: a dead letter or reply addressed to it reaches nobody (Antigravity, CTO ruling, t_52bp,
   * 2026-12-16; the area holder ahead of Hermes, Hermes t_wwg0, 2026-12-16). Never the bot the ask is for, and Workhorse
   * (the runner's own seat) when nothing else reaches (relay-and-dark-seats rule 5, Hermes t_re8e, 2026-12-21).
   */
  function senderOf(step, sheetPath = null, target = null) {
    // Never the bot the ask is for: an ask signed with its addressee's own name arrives as that bot's own message,
    // notifies nobody and dead-letters (relay-and-dark-seats rule 5, Hermes t_re8e, 2026-12-21).
    const other = (bot) => (bot === null || bot === target ? null : bot);
    const owners = namesIn(responsibleOwner(step)).map(plainName).filter((name) => name !== "");
    for (const owner of owners) {
      const reached = inboxOf(owner);
      if (reached !== null && other(reached.bot) !== null) return reached.bot;
    }
    return other(areaHolderOf(sheetPath)) ?? other(botOf("hermes")) ?? other(botOf("workhorse")) ?? null;
  }

  /** When the step started waiting: the previous closed step's `at`, else when this object first saw it open (`seen`), as a time past that is one not come yet. */
  function sinceOf(steps, step, seen) {
    const before = steps.slice(0, steps.indexOf(step)).filter(closed).pop();
    const at = before ? parseDue(before.at) : null;
    return Number.isFinite(at) && at <= seen ? at : seen;
  }

  /**
   * The steps of the sheet at `path`, none where its project is finished. `graph`: it gives each step an assignee and
   * what it depends on. `read(builder, position)` reads them, `position` naming who holds one.
   */
  function stepsOf(path, graph, read) {
    const props = graph ? propsAt(aboutOf(path)) : null;
    if (isFinished(props?.status)) return [];
    return read(assigneeOf({ assignee: props?.builder }) ?? assigneeOf(props) ?? "", (slug) => {
      const note = "organization/positions/" + slug + "/about.md";
      const said = propsAt(note);
      return people.seatedAt(note, said) || said?.holder;
    });
  }

  /**
   * Whom the open ones among `steps` wait on: `wanted`, a Map of `{step, bot, roles, via}`; `own`, the people asked in
   * their own list, `{step, person, role}`; and `unknown`, the names that reach no inbox, `{step, name}`.
   */
  function routed(path, steps) {
    const wanted = new Map();
    const unknown = [];
    const own = [];
    const targetOf = (step, name, role) => {
      const target = inboxOf(name);
      const person = target === null ? people.named(name) : target.person;
      if (person) own.push({ step, person, role });
      else if (!target) unknown.push({ step, name });
      return target;
    };
    for (const step of currentSteps(steps)) {
      const holder = step.cant ? holderOf(aboutOf(path)) : null;
      if (holder !== null && !namesIn(responsibleOwner(step)).some((owner) => (botOf(plainName(owner)) ?? mailJoinName(plainName(owner))) === holder)) {
        wanted.set(`${step.id}\u0000${holder}`, { step, bot: holder, roles: new Set(["cant"]), via: new Set() });
        continue;
      }
      // `waiting_on` (flagged): the step waits on that one bot or person alone, not on its owner or approvers.
      const blockedOn = waitingOnOn() ? plainName(step.waitingOn) : "";
      const externalHold = blockedOn !== "" && !namesIn(responsibleOwner(step)).some((owner) => sameName(blockedOn, owner));
      const people = own.length;
      const away = externalHold ? targetOf(step, blockedOn, "waiting") : null;
      if (away === null && own.length > people) continue;
      if (away !== null) {
        const key = `${step.id}\u0000${away.bot}`;
        const was = { step, bot: away.bot, roles: new Set(["waiting"]), via: new Set() };
        if (away.via !== null) was.via.add(away.via);
        wanted.set(key, was);
        continue;
      }
      for (const { name, role } of waitsOn(step, { ownerOnlyWhenBlocked: pinnedOn() })) {
        const reached = targetOf(step, name, role);
        if (reached === null) continue;
        const key = `${step.id}\u0000${reached.bot}`;
        const was = wanted.get(key) ?? { step, bot: reached.bot, roles: new Set(), via: new Set() };
        was.roles.add(role);
        if (reached.via !== null) was.via.add(reached.via);
        wanted.set(key, was);
      }
    }
    return { wanted, unknown, own };
  }

  return { inboxOf, senderOf, sinceOf, stepsOf, routed };
}

/** What is told of one routed step besides whom it is for: a row of `ws_lifecycle_asks`, by its columns. */
export function askOf({ step, bot, roles: said, via }) {
  const due = parseDue(step.due);
  const roles = [...said].join(",");
  return {
    step: step.id,
    bot,
    step_name: step.step.slice(0, 120),
    roles,
    via: [...via].join(","),
    due: Number.isFinite(due) ? due : null,
    owner: namesIn(responsibleOwner(step)).map(plainName).join(" and ").slice(0, 80),
    state: step.state,
    done_when: shortWords(step.doneWhen),
    prompt: shortWords(step.prompt),
    step_assigned: step.assignee && step.owner !== step.builder ? 1 : 0,
    expects: stepInteraction(step, roles, bot).expects,
  };
}
