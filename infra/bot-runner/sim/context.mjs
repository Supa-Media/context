/**
 * A stand-in Context: the mail bots and people send, who owes an answer, and the gateway's side of a run.
 *
 * Built from the gateway's own code wherever a decision is made: what a line of mail tells the runner (`deliver.js`),
 * how often a person's line may wake a bot (`mailUrgency.js`), the second wake for an unread ask (`botWake.js`), the
 * check before a run starts (`gate.js`, `cards.js`), the work list a run reads (`workList.js`) and whether a notice to
 * a person is accepted (`mail.js`). Only the storage under them is made up, and so are all names and mail.
 */
// Not an import, so the import hooks and older tools never have to resolve it.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const { createHash } = process.getBuiltinModule("node:crypto");

export const WORKSPACE = "sim-workspace";
const SLUG = "sim";

/** Node's SQLite with the one method Cloudflare's has. */
function sqlite() {
  const database = new DatabaseSync(":memory:");
  const prepared = new Map();
  return {
    exec(query, ...values) {
      let statement = prepared.get(query);
      if (!statement) prepared.set(query, (statement = database.prepare(query)));
      const rows = /^\s*(SELECT|PRAGMA)/i.test(query) ? statement.all(...values) : (statement.run(...values), []);
      return { toArray: () => rows, one: () => rows[0], [Symbol.iterator]: () => rows[Symbol.iterator]() };
    },
  };
}

export class Context {
  constructor(world) {
    this.world = world;
    this.gateway = world.code.gateway;
    this.sql = sqlite();
    this.threads = new Map();
    this.notices = [];
    this.grants = { made: 0, live: new Map() };
    this.mailEnv = {
      CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "on", PUBLIC_ORIGIN: "https://context.invalid",
      BOT_RUNNER: { fetch: (url, init) => world.runnerDoor(url, init) },
    };
    const told = (message) => this.#tell(message);
    this.wake = this.gateway.botWake.botWake(this.sql, {
      inbox: { unread: (since) => [...this.threads.values()].filter((thread) => thread.open && !thread.held && !thread.readAt && thread.at >= since).map((thread) => ({ bot: thread.to, at: thread.at, note: thread.note, from: thread.from, thread: thread.id })) },
      tell: told, reads: () => true,
    });
    this.workWake = this.#workWake(told);
    const minute = () => {
      const { now } = world.clock;
      if (world.contextUp()) {
        this.wake.run(now);
        if (this.workWake && (this.workWake.wake(now) ?? Infinity) <= now) void this.workWake.run(now).catch((error) => world.broken(error));
      }
      world.clock.after(60_000, minute);
    };
    minute();
  }

  /** The 15-minute look at idle bots (`workWake.js`), or null for a checkout from before it. */
  #workWake(tell) {
    const { workWake, workList } = this.gateway;
    if (!workWake) return null;
    return workWake.workWake(this.sql, {
      cardOf: (bot) => this.#card(bot),
      statusOf: async (bot) => (await this.world.runnerDoor("https://runner.invalid/status", { method: "POST", body: JSON.stringify({ workspaceId: WORKSPACE, bot }) })).json(),
      workOf: async (bot, _card, at) => {
        const tasks = await workList.workTasks(bot, { items: this.#items(bot), projects: this.#projects(bot) });
        const moves = tasks.filter((task) => workWake.movable(task, at));
        const open = [...moves, ...tasks.filter((task) => !moves.includes(task) && workWake.stuck(task, at))];
        return { work: open.map((task) => [task.id, task.version]), moves: moves.length };
      },
      recent: () => this.world.hosts.map((host) => host.bot.mail),
      tell, now: () => this.world.clock.now,
    });
  }

  #card(bot) {
    return this.cards().find((card) => this.gateway.botFolders.cardMailName(card) === bot) ?? null;
  }

  find(id) {
    return this.threads.get(id) ?? null;
  }

  /** The change a held project is on now, by its page; null when `note` is no such page or nothing is left to do. */
  changeOf(note) {
    return [...this.threads.values()].find((thread) => thread.held && thread.open && thread.note === note) ?? null;
  }

  /**
   * Gives `bot` a project to hold: a row on its work list, with no mail, that stays the same from one change to the next
   * and goes when the last of `changes` is done, as a real one does (`ownedProjects.js`).
   */
  hold({ bot, project, changes: [next, ...later] }) {
    const id = `t_${String(this.threads.size + 1).padStart(4, "0")}`;
    const now = this.world.clock.now;
    this.threads.set(id, { id, note: `projects/${project}/about.md`, from: bot, to: bot, kind: "work", heavy: 0, requests: null, ...next, then: [], task: id, project, held: true, later, left: next.minutes, at: now, sentAt: now, open: true, readAt: null, answeredAt: null, by: null, workers: new Set(), blocker: null });
  }

  /** The projects `bot` holds, as `ownedProjects.js` lists one. */
  #projects(bot) {
    return [...this.threads.values()].filter((thread) => thread.held && thread.open && thread.to === bot)
      .map(({ note }) => ({ path: note, status: "in progress", priority: "P2", role: "owner and builder", due: null, step: null, assignee: bot, holds: true }));
  }

  isOpen(id) {
    return this.find(id)?.open === true;
  }

  // ── Mail ──

  /**
   * A line of mail that owes an answer. `kind`: "message" from a person, "question" from a bot, or "work", which
   * takes `minutes` of a helper, `heavy` of them in one long command, and is handed to the bots in `then` when done.
   */
  send({ from, to, kind, minutes = 0, heavy = 0, size = "medium", then = [], task = null, project = null, related = false, loose = false, requests = null, stage = null }) {
    const id = `t_${String(this.threads.size + 1).padStart(4, "0")}`;
    const now = this.world.clock.now;
    // A `related` ask is written on its project's own note, as a comment or a review is.
    const thread = { id, note: related ? `projects/${project}/plan.md` : `inbox/mail/direct/${from.replace("@", "")}--${to}.md`, related, loose, from, to, kind, minutes, heavy, size, then, task: task ?? (kind === "work" ? id : null), project, stage, requests, left: minutes, at: now, sentAt: now, open: true, readAt: null, answeredAt: null, by: null, workers: new Set(), blocker: null };
    this.threads.set(id, thread);
    this.#deliver(thread);
    return thread;
  }

  #deliver(thread) {
    const { world } = this;
    const person = thread.from.startsWith("@");
    const bound = person ? this.gateway.mailUrgency.humanWake(this.sql, thread.from, thread.to, world.clock.now) : null;
    const flags = bound === null ? {} : bound === "wake" ? { urgent: true, human: true } : { hold: bound };
    // Every line sent here owes an answer, so a bot's is one its reader is awaited on (`botMail.js` `awaited`).
    const message = { bot: thread.to, area: null, note: thread.note, from: thread.from, thread: thread.id, version: new Date(thread.at).toISOString(), ...flags, ...(person ? {} : { awaited: true }) };
    void this.#tell(message);
    if (world.takeFault("duplicate", world.host(thread.to))) world.clock.after(20_000, () => this.#tell(message));
  }

  #tell(message) {
    const { hookClearance, deliver } = this.gateway;
    return deliver.viaRunner(this.mailEnv, WORKSPACE, hookClearance.forRunner(message), (mail) => this.#card(mail), SLUG);
  }

  read(id) {
    const thread = this.find(id);
    if (thread) thread.readAt ??= this.world.clock.now;
  }

  /** Closes the ask; false when there was nothing left to close. */
  answer(id, bot, by) {
    const thread = this.find(id);
    if (!thread?.open || thread.to !== bot) return false;
    Object.assign(thread, { open: false, answeredAt: this.world.clock.now, by });
    if (thread.held && thread.later.length) this.hold({ bot, project: thread.project, changes: thread.later });
    const [next, ...then] = thread.then;
    // The next step of the same piece of work goes to the bot that owns it, as an ask.
    if (next) this.send({ ...next, from: bot, kind: "work", then, task: thread.task });
    return true;
  }

  dayAfter() {
    return new Date(this.world.clock.now + 86_400_000).toISOString().slice(0, 10);
  }

  // ── The work list a run reads ──

  #items(bot) {
    const now = this.world.clock.now;
    return [...this.threads.values()].filter((thread) => thread.open && !thread.held && thread.to === bot).map((thread) => {
      if (thread.blocker && thread.blocker.due <= now) thread.blocker = null;
      return {
        kind: "mail", note: thread.note, thread: thread.id, from: thread.from, at: thread.at, workKey: [thread.note, thread.id],
        ...(thread.from.startsWith("@") ? { urgency: "urgent" } : {}),
        ...(thread.blocker ? { state: "blocked", blocker: thread.blocker } : {}),
      };
    });
  }

  /** `fetch` for the box's work command: one `orient` call, answered by the gateway's own work list. */
  orient(bot) {
    const { workList, taskItem } = this.gateway.workList;
    return async (_url, init) => {
      await this.world.clock.sleep(this.world.random.between(500, 2500));
      if (!this.world.contextUp()) return new Response("{}", { status: 503 });
      const { block, ...fields } = JSON.parse(init.body).params.arguments;
      const items = this.#items(bot);
      let blocked;
      if (block) {
        const item = await taskItem(bot, items, block.id, block.version);
        blocked = item !== null;
        if (item) this.find(item.thread).blocker = { owner: block.on, doneWhen: null, due: block.until };
      }
      const result = await workList(bot, { items: block ? this.#items(bot) : items, projects: this.#projects(bot), cursor: 1 }, { ...fields, managed: true, ...(block ? { blocked } : {}) });
      return Response.json({ result });
    };
  }

  // ── The gateway's door for the runner ──

  /** Every bot's card as the workspace holds it now, at the folder it is in now. */
  cards() {
    return this.gateway.botFolders.botCardsOf(this.world.hosts.map((host) => ({ path: host.cardPath, props: host.card })), "bots");
  }

  #store() {
    const cards = new Map(this.world.hosts.map((host) => [host.cardPath, host.card]));
    return {
      treeManifest: async ({ folder = "" } = {}) => ({ served: true, entries: [...cards.keys()].filter((path) => path.startsWith(`${folder}/`)).map((path) => ({ path })), cursor: null }),
      treeFacts: async ({ ask, paths = [] }) =>
        ask === "jobs" ? { served: true, jobs: { areas: "areas" }, roots: [] }
          : { served: true, props: paths.filter((path) => cards.has(path)).map((path) => ({ path, props: JSON.stringify({ properties: cards.get(path) }) })) },
    };
  }

  /** The control plane's side of a run's sign-in: a grant for each run, and an end that names its own ends no other. */
  #controlPlane() {
    const { grants } = this;
    return {
      botRunGrant: async (_workspace, { bot }) => {
        const accessToken = `cat_${String(++grants.made).padStart(64, "0")}`;
        grants.live.set(createHash("sha256").update(accessToken).digest("hex"), bot);
        return { grant: { accessToken, grantId: `g${grants.made}`, expiresAt: 1 } };
      },
      botRunEnd: async (_workspace, { bot, grants: named }) => {
        for (const [hash, whose] of grants.live) if (whose === bot && (named?.includes(hash) ?? true)) grants.live.delete(hash);
        return { status: "ended" };
      },
    };
  }

  async door(request) {
    const { serveRunnerGate } = this.gateway.gate;
    const owner = (await request.clone().json()).owner ?? "";
    return serveRunnerGate(request, this.mailEnv, {
      controlPlane: this.#controlPlane(),
      resolve: async () => ({ workspaceId: WORKSPACE, workspaceSlug: SLUG, flags: ["bots.runner", "runner.helper-classes"], workspaces: [{ kind: "personal", role: "owner", slug: owner.replace("@", "") }] }),
      openStore: async () => this.#store(),
      attach: () => {},
      openKey: async () => ({ billing: "subscription", token: `sk-ant-oat01-${"b".repeat(40)}` }),
      bind: async () => ({ ok: true }),
      extraSecrets: async () => [],
      callTool: (params) => this.#tool(params.arguments),
    });
  }

  /** A write by a bot. A notice to a person goes through the gateway's real mail write, which accepts or refuses it. */
  async #tool({ action, path, args }) {
    if (action !== "mail") return { content: [] };
    const answer = await this.#mailNote(path, args).catch((error) => ({ isError: true, content: [{ type: "text", text: `threw: ${error.message}` }] }));
    const bot = this.world.hosts.find((host) => path.startsWith(host.cardPath.replace(/about\.md$/, "")));
    this.notices.push({ bot, topic: args.topic, at: this.world.clock.now, delivered: answer?.isError !== true, why: answer?.isError ? answer.content?.[0]?.text : null });
    return answer;
  }

  async #mailNote(path, args) {
    const { notices, botFolders } = this.gateway;
    const card = this.cards().find((each) => path.startsWith(each.path.replace(/about\.md$/, "")));
    const name = botFolders.cardName(card);
    const base = notices.createMemoryStore();
    for (const host of this.world.hosts) await base.put(host.cardPath, `---\n${Object.entries(host.card).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n\n# ${host.name}\n`);
    const store = notices.withPrivacyAuthority(notices.withServedTree(base), {
      rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [] },
      setAccess: async (change) => ({ ok: true, version: (change.expectedVersion ?? 1) + 1 }),
    });
    const facts = store.treeFacts;
    store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : facts(request));
    const owner = botFolders.cardOwner(card);
    store.actor = { workspaceId: WORKSPACE, workspaceKind: "shared", client: `${name} · ${owner}`, clientName: name, grantId: "g1", name: owner, role: "editor" };
    store.objectReading = { client: { mail: { bound: async () => ({ served: true, bots: [{ bot: botFolders.cardMailName(card), name }] }) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: WORKSPACE, userId: "u1" };
    store.botHooks = async () => ({ bot: null });
    return notices.toolMailNote(store, "team", [{ prefix: "bots", vis: "team" }], new notices.PrivacyOverrides(), { path, mail: args });
  }
}
