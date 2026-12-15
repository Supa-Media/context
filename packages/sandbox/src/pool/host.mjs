import { WorkerEntrypoint } from "cloudflare:workers";
import { GATEWAY_BINDINGS, physicalName } from "./registry.mjs";
import { LiveTicketObject } from "../../../../apps/mcp/src/live/ticket.js";
import { GmailPushMailboxObject } from "../../../../apps/mcp/src/gmailPush/mailbox.js";
import { SearchQualityKeyObject } from "../../../../apps/mcp/src/search/qualityKeyObject.js";
import { SearchTestSetObject } from "../../../../apps/mcp/src/search/testSet/store.js";
import creditRest from "../../../shared/src/models/creditRest.cjs";
import { Emulators } from "../../../emulators/src/worker.mjs";
import { emulatorRequest } from "./emulator.js";
export { Registry } from "./registry.mjs";

const { CREDIT_REST_OBJECT, CreditRestObject } = creditRest;
const CREDIT_ACTIONS = new Set(["/claim", "/spent", "/clear"]);

export default { fetch() { return new Response(null, { status: 404 }); } };

export class PreviewPool extends WorkerEntrypoint {
  async forward(binding, name, request) {
    const tenant = this.ctx.props?.tenant;
    if (!validTenant(tenant) ||
        !GATEWAY_BINDINGS.includes(binding) || typeof name !== "string" || !name || name.length > 200 ||
        !(request instanceof Request) || request.headers.has("x-preview-purge") ||
        (binding === "CREDIT_REST" && (name !== CREDIT_REST_OBJECT || !validCreditRequest(request)))) {
      return new Response(null, { status: 403 });
    }
    return forward(this.env, tenant, binding, name, request);
  }
}

export class PreviewCredit extends WorkerEntrypoint {
  async fetch(request) {
    const tenant = this.ctx.props?.tenant;
    if (!validTenant(tenant) || !validCreditRequest(request)) {
      return new Response(null, { status: 403 });
    }
    return forward(this.env, tenant, "CREDIT_REST", CREDIT_REST_OBJECT, request);
  }
}

function validTenant(tenant) {
  return typeof tenant === "string" && /^pr[1-9]\d{0,6}$/.test(tenant);
}

function validCreditRequest(request) {
  return request instanceof Request && request.method === "POST" &&
    !request.headers.has("x-preview-purge") && CREDIT_ACTIONS.has(new URL(request.url).pathname);
}

export class PreviewEmulator extends WorkerEntrypoint {
  async fetch(request) {
    const props = this.ctx.props;
    const forwarded = emulatorRequest(props, request);
    if (!forwarded) return new Response(null, { status: 403 });
    return forward(this.env, props.tenant, "EMULATORS", "all", forwarded);
  }
}

async function forward(env, tenant, binding, name, request) {
  const location = { locationHint: "enam" };
  const index = env.REGISTRY.getByName(tenant, location);
  const admission = await index.fetch("https://pool.invalid/register", {
    method: "POST", body: JSON.stringify({ binding, name }),
  });
  if (admission.status !== 204) return new Response(null, { status: 403 });
  const header = admission.headers.get("x-preview-generation") ?? "";
  const generation = Number(header);
  if (!/^(0|[1-9][0-9]*)$/.test(header) || !Number.isSafeInteger(generation)) {
    return new Response(null, { status: 403 });
  }
  return env[binding].getByName(physicalName(tenant, name, generation), location).fetch(request);
}

// Native storage and alarms stay with one implementation per named object.
// An old request already past registration cannot resurrect a purged object.
function disposable(Implementation) {
  return class {
    constructor(state) {
      this.state = state;
      this.object = new Implementation(state, {});
    }
    fetch(request) {
      return this.state.blockConcurrencyWhile(async () => {
        const storage = this.state.storage;
        if (request.headers.get("x-preview-purge") === "1") {
          // Persist revocation first, including across an interrupted storage drain.
          await storage.put("preview:revoked", true);
          await storage.deleteAlarm();
          for (;;) {
            const batch = await storage.list({ limit: 100 });
            const keys = [...batch.keys()].filter(key => key !== "preview:revoked");
            if (!keys.length) break;
            await storage.delete(keys);
          }
          return new Response(null, { status: 204 });
        }
        if (await storage.get("preview:revoked")) return new Response(null, { status: 410 });
        return this.object.fetch(request);
      });
    }
    async alarm() {
      await this.state.blockConcurrencyWhile(async () => {
        if (!(await this.state.storage.get("preview:revoked"))) await this.object.alarm?.();
      });
    }
  };
}
export const PoolTicket = disposable(LiveTicketObject);
export const PoolMailbox = disposable(GmailPushMailboxObject);
export const PoolQuality = disposable(SearchQualityKeyObject);
export const PoolTestSet = disposable(SearchTestSetObject);
export const PoolCredit = disposable(CreditRestObject);
export const PoolEmulators = disposable(Emulators);
