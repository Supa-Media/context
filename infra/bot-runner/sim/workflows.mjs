/**
 * Cloudflare Workflows, played on the simulated clock: enough of them to run an orchestrator's own Workflow classes.
 *
 * As the documentation says (developers.cloudflare.com/workflows, read 2026-12-24): a finished step's answer is kept and
 * never worked out again; a step that throws is tried again (5 more times from 10 seconds, doubling, 10 minutes each);
 * an event sent early waits for its `waitForEvent`; a wait that runs out throws. When its object restarts, `run` starts
 * from the top over the kept steps, so a step cut off part way runs twice, which is the fault worth finding.
 *
 * Not played: pause, resume, restart, rollbacks, streams, schedules and account limits.
 */
import { NonRetryableError } from "./stubs/cloudflareWorkflows.mjs";
import { Scope, runIn } from "./clock.mjs";

const UNITS = { second: 1000, minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 604_800_000 };
const DAY = UNITS.day;
export const RETRIES = Object.freeze({ limit: 5, delay: 10_000, backoff: "exponential" });
const STEP_TIMEOUT = 10 * UNITS.minute;
const MAX_STEPS = 10_000;
const MAX_BYTES = 1024 * 1024;
const EVENT_TYPE = /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,99}$/;
const [CREATE_MS, EVENT_MS, STEP_MS] = [100, 50, 20];
const never = new Promise(() => {});

/** Milliseconds of a number or of words such as "10 minutes". */
export function durationOf(value) {
  if (Number.isFinite(value) && value >= 0) return value;
  const [, count, unit] = /^(\d+(?:\.\d+)?) (second|minute|hour|day|week)s?$/.exec(value) ?? [];
  if (!unit) throw new TypeError(`not a duration: ${value}`);
  return Number(count) * UNITS[unit];
}

/** A value as the engine keeps it: a copy, plain data, at most 1 MiB. */
function kept(value) {
  const copy = structuredClone(value);
  if ((JSON.stringify(copy) ?? "").length > MAX_BYTES) throw new NonRetryableError("a step's answer or an event is over 1 MiB");
  return copy;
}

/** `work`, whose caller never hears back once `scope` has ended: code of an old life goes no further. */
export const living = (scope, work) => async (...args) => {
  if (!scope.alive) return never;
  try {
    const answer = await work(...args);
    return scope.alive ? answer : never;
  } catch (error) {
    if (!scope.alive) return never;
    throw error;
  }
};

class Instance {
  constructor(flows, name, Class, { id, params }) {
    Object.assign(this, { flows, name, Class, id, params: kept(params ?? {}), createdAt: flows.clock.now, status: "queued", steps: new Map(), events: [], waits: [], output: null, error: null });
  }

  get over() {
    return ["complete", "errored", "terminated"].includes(this.status);
  }

  /** A new life: `run` from the top, over the steps already kept. */
  start() {
    if (this.over) return;
    this.scope?.end();
    this.scope = new Scope();
    this.waits = [];
    this.status = "running";
    const { scope } = this;
    const event = { payload: structuredClone(this.params), timestamp: new Date(this.createdAt), instanceId: this.id, workflowName: this.name };
    const end = (status, fields) => {
      if (!scope.alive) return;
      Object.assign(this, { status, ...fields });
      scope.end();
    };
    void runIn(scope, async () => new this.Class({}, this.flows.envFor(scope)).run(event, this.#step(scope)))
      .then((output) => end("complete", { output }), (error) => {
        if (scope.alive) this.flows.failed(`${this.name} ${this.id}`, error);
        end("errored", { error: { name: error?.name ?? "Error", message: String(error?.message ?? error) } });
      });
  }

  #step(scope) {
    const { clock } = this.flows;
    const counts = new Map();
    /** The step's record, one per name and turn; `work` fills it in the first time. */
    const once = (name, work) => living(scope, async () => {
      const turn = (counts.get(name) ?? 0) + 1;
      counts.set(name, turn);
      const key = `${name}-${turn}`;
      if (!this.steps.has(key) && this.steps.size >= MAX_STEPS) throw new Error("a Workflow has at most 10,000 steps");
      const record = this.steps.get(key) ?? {};
      this.steps.set(key, record);
      if (!record.done) {
        const settle = (fields) => { if (scope.alive) Object.assign(record, { done: true, ...fields }); };
        await work(record, turn).then((value) => settle({ value: kept(value) })).catch((error) => settle({ error }));
        await clock.sleep(STEP_MS);
      }
      if (record.error) throw record.error;
      return structuredClone(record.value);
    })();
    return {
      do: (name, ...rest) => {
        const [config, work] = typeof rest[0] === "function" ? [{}, rest[0]] : rest;
        const { limit, delay, backoff } = { ...RETRIES, ...config.retries };
        return once(name, async (_record, count) => {
          for (let attempt = 1; ; attempt += 1) {
            try {
              return await Promise.race([
                (async () => work({ step: { name, count }, attempt, config }))(),
                clock.sleep(durationOf(config.timeout ?? STEP_TIMEOUT)).then(() => { throw new Error(`the step "${name}" timed out`); }),
              ]);
            } catch (error) {
              if (error?.name === "NonRetryableError" || attempt > limit) throw error;
              await clock.sleep(durationOf(delay) * { constant: 1, linear: attempt, exponential: 2 ** (attempt - 1) }[backoff]);
            }
          }
        });
      },
      sleep: (name, duration) => once(name, async (record) => {
        record.until ??= clock.now + durationOf(duration);
        await clock.sleep(record.until - clock.now);
      }),
      sleepUntil: (name, at) => once(name, () => clock.sleep(Number(new Date(at)) - clock.now)),
      waitForEvent: (name, { type, timeout = DAY }) => once(name, async (record) => {
        if (!EVENT_TYPE.test(type)) throw new Error("workflow.invalid_event_type");
        record.until ??= clock.now + Math.max(UNITS.second, durationOf(timeout));
        const early = this.events.findIndex((event) => event.type === type);
        if (early >= 0) return this.events.splice(early, 1)[0];
        return new Promise((resolve, reject) => {
          const wait = { type, resolve };
          this.waits.push(wait);
          clock.after(record.until - clock.now, () => {
            if (!this.waits.includes(wait)) return;
            this.waits.splice(this.waits.indexOf(wait), 1);
            reject(Object.assign(new Error(`the wait "${name}" ran out`), { name: "WorkflowTimeoutError" }));
          });
        });
      }),
    };
  }

  /** What `create` and `get` hand out. */
  handle() {
    const { clock } = this.flows;
    return {
      id: this.id,
      status: async () => ({ status: this.waits.length && !this.over ? "waiting" : this.status, output: this.output, error: this.error }),
      sendEvent: async ({ type, payload }) => {
        if (!EVENT_TYPE.test(type)) throw new Error("workflow.invalid_event_type");
        const event = kept({ type, payload, timestamp: new Date(clock.now) });
        await clock.sleep(EVENT_MS);
        if (this.over) throw new Error("(instance.not_running) the instance is over");
        const wait = this.waits.findIndex((each) => each.type === type);
        if (wait >= 0) this.waits.splice(wait, 1)[0].resolve(event);
        else this.events.push(event);
      },
      terminate: async () => {
        if (this.over) throw new Error("(instance.not_running) the instance is over");
        this.status = "terminated";
        this.scope?.end();
      },
    };
  }
}

/** One bot's Workflows. `envFor(scope)` is what each life of an instance gets; `failed` hears of one that threw. */
export class Workflows {
  constructor({ clock, envFor, failed }) {
    Object.assign(this, { clock, envFor, failed });
    this.instances = new Map();
  }

  binding(name, Class) {
    const create = async ({ id = crypto.randomUUID(), params } = {}) => {
      if (typeof id !== "string" || !/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,99}$/.test(id)) throw new Error("(instance.invalid_id) not an instance id");
      const key = `${name}/${id}`;
      if (this.instances.has(key)) throw new Error("(instance.already_exists) that id is taken");
      const instance = new Instance(this, name, Class, { id, params });
      this.instances.set(key, instance);
      // Not the caller's scope: the instance goes on when the object that made it restarts.
      runIn(null, () => this.clock.after(CREATE_MS, () => { if (instance.status === "queued") instance.start(); }));
      return instance.handle();
    };
    return {
      create,
      createBatch: (batch) => Promise.all(batch.map(create)),
      get: async (id) => {
        const instance = this.instances.get(`${name}/${id}`);
        if (!instance) throw new Error("(instance.not_found) no such instance");
        return instance.handle();
      },
    };
  }

  /** Everything still going starts a new life, as after a deploy. */
  restart() {
    for (const instance of this.instances.values()) if (instance.scope) instance.start();
  }

  end() {
    for (const { scope } of this.instances.values()) scope?.end();
  }
}
