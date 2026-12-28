/**
 * What happens in a simulated day: a random one from a seed, or a short named one that plays a single known failure.
 * Names, notes and mail are made up; a message is only a time, a sender and how much work it asks for.
 */
import { seeded } from "./clock.mjs";
import { World } from "./world.mjs";

const PEOPLE = ["@nora", "@lin"];
const OPUS = "claude-opus-5-5";
const SONNET = "claude-sonnet-5-5";
/** Sized like the real fleet on Dec 23, 2026: one lead with 20 helpers, builders with 10. */
export const FLEET = Object.freeze([
  { mail: "ledger", name: "Ledger", owner: "@nora", model: OPUS, helpers: 20, batch: 5, limit: 400, warm: 30 },
  { mail: "harbor", name: "Harbor", owner: "@nora", model: OPUS, helpers: 10, batch: 2, limit: 200, warm: 30 },
  { mail: "quill", name: "Quill", owner: "@nora", model: SONNET, helpers: 10, batch: 2, limit: 200 },
  { mail: "tinder", name: "Tinder", owner: "@nora", model: SONNET, helpers: 10, batch: 2, limit: 200 },
  { mail: "maple", name: "Maple", owner: "@lin", model: SONNET, helpers: 6, batch: 15, limit: 100 },
]);
const LEAD = FLEET[0].mail;
/** Mail stops this long before the day ends (a quarter of a short day), so what is still open at the end was left, not late. */
const QUIET_MINUTES = 120;
/** Tasks in one project; it is finished when all of them are. */
export const PROJECT_TASKS = 4;
/** How many projects one bot's `related` asks are about. */
export const RELATED_PROJECTS = 6;
export const TROUBLE = Object.freeze(["offline", "memory", "limit", "provider", "slow", "outage", "restart", "rename", "no-start", "hang", "hang-main", "duplicate"]);

/** How long one piece of work takes a helper: small, medium or large, half of them with a long command in it. */
export function pieceOfWork(random) {
  const [size, low, high] = random.pick([["small", 4, 10], ["medium", 10, 30], ["medium", 10, 30], ["large", 30, 60]]);
  return { size, minutes: random.whole(low, high), heavy: random.chance(0.5) ? random.whole(2, 8) : 0 };
}

/** One piece of work, and often a second bot's check at the end. */
function workFor(random, to, builders) {
  const { size, minutes, heavy } = pieceOfWork(random);
  const reviewer = random.pick(builders.filter((mail) => mail !== to));
  return { kind: "work", to, size, minutes, heavy, then: random.chance(0.5) ? [{ to: reviewer, size: "medium", minutes: random.whole(5, 12) }] : [] };
}

/**
 * A whole random day. The seed fixes all of it, trouble included. `bots` are led by the first of them, and `work`
 * hands out work until that minute of the day in place of the random tasks. Each builder also holds `projects` of them,
 * and gets `related` small asks: three quarters are open as the day starts, the others come through it, all on 6 projects.
 * `loose` of them are about no project and a minute or two each, half of them open as the day starts.
 */
export function randomDay(code, { seed, hours = 8, trouble = true, bots = FLEET, work: handOut, projects = 0, related = 0, loose = 0, ...options }) {
  const world = new World(code, { seed, bots, ...options });
  const [lead, ...builders] = bots.map((bot) => bot.mail);
  const random = seeded(seed * 7919 + 17);
  const open = hours * 60 - Math.min(QUIET_MINUTES, hours * 15);
  const at = (minute, work) => world.clock.at(world.start + minute * 60_000, work);
  const spread = (perHour, plan) => {
    for (let minute = random.between(0, 60 / perHour); minute < open; minute += random.between(0.4, 1.6) * (60 / perHour)) plan(minute);
  };
  spread(4, (minute) => {
    const [from, to] = [random.pick(PEOPLE), random.chance(0.5) ? lead : random.pick(builders)];
    at(minute, () => message(world, from, to));
  });
  let tasks = 0;
  if (handOut) handOut(world, open);
  else spread(8, (minute) => {
    const work = workFor(random, random.pick(builders), builders);
    const project = `project ${Math.floor(tasks / PROJECT_TASKS) + 1}`;
    tasks += 1;
    at(minute, () => world.context.send({ from: lead, ...work, project }));
  });
  spread(8, (minute) => {
    const from = random.pick(builders);
    const to = random.chance(0.5) ? lead : random.pick(builders.filter((mail) => mail !== from));
    at(minute, () => world.context.send({ from, to, kind: "question" }));
  });
  // Projects the builders hold all day, one change after another, which nobody mails them about.
  for (const bot of builders) for (let i = 1; i <= projects; i += 1) world.context.hold({ bot, project: `${bot}-plan-${i}`, changes: Array.from({ length: hours * 4 }, () => pieceOfWork(random)) });
  for (const bot of builders) for (let i = 0; i < related; i += 1) {
    const ask = { from: lead, to: bot, kind: "work", size: "small", minutes: random.whole(2, 8), project: `${bot}-shared-${random.whole(1, RELATED_PROJECTS)}`, related: true };
    at(i < related * 0.75 ? random.between(0, 2) : random.between(5, open), () => world.context.send(ask));
  }
  // Small asks about no project, each a minute or two of work.
  for (const bot of builders) for (let i = 0; i < loose; i += 1) {
    const ask = { from: lead, to: bot, kind: "work", size: "small", minutes: random.whole(1, 2), loose: true };
    at(i < loose * 0.5 ? random.between(0, 2) : random.between(5, open), () => world.context.send(ask));
  }
  if (trouble) {
    // One of each kind, at a random moment, to a random bot.
    for (const kind of TROUBLE) world.fault(random.whole(10, open), kind, random.pick(bots).mail, random.whole(...({ outage: [1, 4], limit: [60, 120] }[kind] ?? [10, 30])));
  }
  return { world, minutes: hours * 60 };
}

/** A person's message, with what its bot was doing as it arrived, so a gap can say so. */
function message(world, from, to) {
  const { box, state } = world.host(to);
  const helpers = box?.helpers().length ?? 0;
  const doing = state === "paused" ? "the bot was paused" : !box || (!box.main && helpers === 0) ? "" : box.main ? "mid-run" : `the main session had ended, ${helpers} helper${helpers === 1 ? "" : "s"} still running`;
  const thread = world.context.send({ from, to, kind: "message" });
  thread.while = doing;
  return thread;
}

/** Runs `work` once `ready` is true, looked at every 10 seconds. */
function when(world, ready, work) {
  const look = () => (ready() ? work() : world.clock.after(10_000, look));
  look();
}

const small = (work, bots = FLEET.slice(0, 3)) => ({ bots, ...work });

/** Each one failure seen in production. `play` sets it up; the day's score and gaps say whether it still happens. */
export const SCENARIOS = Object.freeze({
  "after-main": small({
    about: "A person writes after the main session ends while helpers still run (Dec 23, 2026, 7:39 PM ET)",
    minutes: 150,
    play(world) {
      for (let i = 0; i < 4; i += 1) world.context.send({ from: LEAD, to: "harbor", kind: "work", size: "large", minutes: 50 });
      // New work after minute 15 makes it a short run: the main session is told to finish, its helpers go on.
      world.clock.after(20 * 60_000, () => world.context.send({ from: LEAD, to: "harbor", kind: "work", minutes: 15 }));
      const host = world.host("harbor");
      when(world, () => host.box && !host.box.main && host.box.helpers().length > 0, () => world.clock.after(120_000, () => message(world, "@nora", "harbor")));
    },
  }),
  "mid-run": small({
    about: "A person writes while the main session works",
    minutes: 90,
    play(world) {
      for (let i = 0; i < 3; i += 1) world.context.send({ from: LEAD, to: "harbor", kind: "work", minutes: 25 });
      when(world, () => world.host("harbor").box?.helpers().length > 0, () => world.clock.after(60_000, () => message(world, "@nora", "harbor")));
    },
  }),
  renamed: small({
    about: "A bot's folder is renamed and then a person writes to it",
    minutes: 60,
    play(world) {
      world.fault(1, "rename", "quill");
      world.clock.after(5 * 60_000, () => message(world, "@nora", "quill"));
    },
  }),
  paused: small({
    about: "A bot stops at its daily limit and its person should hear of it",
    minutes: 120,
    play(world) {
      world.context.send({ from: LEAD, to: "quill", kind: "work", minutes: 20 });
      world.fault(5, "limit", "quill");
      world.clock.after(50 * 60_000, () => world.context.send({ from: LEAD, to: "quill", kind: "question" }));
    },
  }),
  hung: small({
    about: "A helper goes silent and never ends",
    minutes: 150,
    play(world) {
      world.context.send({ from: LEAD, to: "harbor", kind: "work", minutes: 20 });
      world.fault(6, "hang", "harbor");
    },
  }),
  "hung-thread": small({
    about: "A thread of a bot with `coordinator: on` goes silent: its bot should hear within 10 minutes 30 seconds",
    minutes: 150,
    play(world) {
      const host = world.host("harbor");
      host.card = { ...host.card, coordinator: "on" };
      world.context.send({ from: LEAD, to: "harbor", kind: "work", minutes: 20 });
      world.fault(6, "hang", "harbor");
    },
  }),
  coordinator: small({
    about: "A person writes to a bot with `coordinator: on`, once while its threads work and once after new work came",
    minutes: 150,
    play(world) {
      const host = world.host("harbor");
      host.card = { ...host.card, coordinator: "on" };
      for (let i = 0; i < 4; i += 1) world.context.send({ from: LEAD, to: "harbor", kind: "work", size: "large", minutes: 50 });
      world.clock.after(20 * 60_000, () => world.context.send({ from: LEAD, to: "harbor", kind: "work", minutes: 15 }));
      for (const minute of [12, 35]) world.clock.after(minute * 60_000, () => message(world, "@nora", "harbor"));
    },
  }),
  "thread-message": small({
    about: "A thread messages one thread that works and one that has ended: the first reads it, the coordinator hears of the other",
    minutes: 120,
    play(world) {
      const host = world.host("harbor");
      host.card = { ...host.card, coordinator: "on" };
      for (const minutes of [5, 50, 50]) world.context.send({ from: LEAD, to: "harbor", kind: "work", size: "large", minutes });
      world.fault(30, "message", "harbor");
    },
  }),
  "left-work": small({
    about: "A bot's sessions end with its work left until the runner stops retrying, so it is idle with open asks (Dec 24, 2026, 12:32 AM ET)",
    minutes: 240,
    play(world) {
      // The first run and the runner's own three retries.
      world.host("harbor").leaves = 4;
      for (let i = 0; i < 3; i += 1) world.context.send({ from: LEAD, to: "harbor", kind: "work", minutes: 20 });
    },
  }),
  "stuck-work": small({
    about: "A bot leaves the same work every time: it should be tried again a few times in 8 hours, not every 15 minutes",
    minutes: 480,
    play(world) {
      world.host("harbor").leaves = Infinity;
      for (let i = 0; i < 3; i += 1) world.context.send({ from: LEAD, to: "harbor", kind: "work", minutes: 20 });
    },
  }),
  "old-thread": small({
    about: "A runner is deployed after a thread finished, then a person asks its bot for one more change: the thread is reopened with its conversation",
    minutes: 120,
    play(world) {
      const host = world.host("harbor");
      host.card = { ...host.card, coordinator: "on" };
      world.context.send({ from: LEAD, to: "harbor", kind: "work", size: "large", minutes: 10 });
      world.fault(60, "deploy", "harbor");
      world.clock.after(65 * 60_000, () => {
        message(world, "@nora", "harbor").reopen = true;
        world.stalled(host, "old thread").reopens = true;
      });
    },
  }),
  "next-change": small({
    about: "A bot holds a project of four changes and nobody mails it: each should follow the last, not wait for an hourly look",
    minutes: 240,
    play(world) {
      const host = world.host("harbor");
      host.card = { ...host.card, coordinator: "on" };
      world.context.hold({ bot: "harbor", project: "harbor-plan", changes: Array.from({ length: 4 }, () => ({ size: "medium", minutes: 20 })) });
      // What wakes it the first time.
      world.context.send({ from: LEAD, to: "harbor", kind: "question" });
    },
  }),
  "left-slots": small({
    about: "A bot with ten free helpers and ten pieces of work starts none of them by itself (Dec 25, 2026)",
    minutes: 120,
    starts: 0,
    play(world) {
      const host = world.host("harbor");
      host.card = { ...host.card, coordinator: "on" };
      for (let i = 0; i < 10; i += 1) world.context.send({ from: LEAD, to: "harbor", kind: "work", minutes: 25 });
    },
  }),
  restart: small({
    about: "A deploy restarts the runner mid-run, just as a person writes",
    minutes: 90,
    play(world) {
      world.context.send({ from: LEAD, to: "harbor", kind: "work", minutes: 25 });
      world.fault(10, "restart", "harbor");
      world.clock.after(10 * 60_000, () => message(world, "@nora", "harbor"));
    },
  }),
});

export function namedDay(code, name, options) {
  const scenario = SCENARIOS[name];
  if (!scenario) throw new Error(`no scenario called "${name}": pick one of ${Object.keys(SCENARIOS).join(", ")}`);
  const world = new World(code, { bots: scenario.bots, starts: scenario.starts, ...options });
  scenario.play(world);
  return { world, minutes: scenario.minutes };
}
