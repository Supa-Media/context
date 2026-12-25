/**
 * A gateway and its sign-in server, enough of both for one machine to connect
 * and send a meeting.
 *
 * It checks what a real one checks (the PKCE proof, the resource, the bearer)
 * and writes down everything it was sent. `portal` makes it answer like a
 * hotel's Wi-Fi page: 200, HTML, and nothing was received.
 */

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const NOTE = "inbox/meetings/2026-12-24-verify-0000.md";

/** What was sent about one meeting, in order: `session`, `transcribe`, `segments`, `finalize`. */
export function kindsOf({ received }, id) {
  const about = received.filter((each) => each.body.sessionId === id || each.body.id === id);
  return about.map((each) => (each.path.endsWith("/sessions") ? "session" : each.path.split("/").at(-1)));
}

/** Whose words one meeting's note got: `mic` is the person, `system` the others. */
export function channelsOf({ received }, id) {
  const words = received.filter((each) => each.path.endsWith("/segments") && each.body.sessionId === id).flatMap((each) => each.body.segments);
  return [...new Set(words.map((each) => each.channel))].sort();
}

export class Gateway {
  #server;
  #parked = new Map();
  #codes = new Map();
  #access = `at_${randomBytes(12).toString("hex")}`;
  #console;
  portal = false;
  /** Takes meetings and no audio, as when the network drops partway. */
  deaf = false;
  registration = null;
  refusals = [];
  authorize = null;
  /** What arrived, in order: `{ path, body, authorized }`. */
  received = [];
  /** Every path anything asked for, WebSockets included. */
  paths = [];

  /** `consoleUrl` is where a parked approval is sent to be answered. */
  constructor(consoleUrl) {
    this.#console = consoleUrl;
  }

  get url() {
    return `http://127.0.0.1:${this.#server.address().port}`;
  }

  get endpoint() {
    return `${this.url}/mcp`;
  }

  get secrets() {
    return [this.#access];
  }

  async start() {
    this.#server = createServer((request, response) => {
      let text = "";
      request.on("data", (chunk) => (text += chunk));
      request.on("end", () => this.#answer(request, text, response));
    });
    await new Promise((resolve) => this.#server.listen(0, "127.0.0.1", resolve));
    return this;
  }

  async stop() {
    this.#server.closeAllConnections();
    await new Promise((resolve) => this.#server.close(resolve));
  }

  #answer(request, text, response) {
    const url = new URL(request.url, this.url);
    this.paths.push(url.pathname);
    const json = (status, body) =>
      response.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*" }).end(JSON.stringify(body));

    if (url.pathname.startsWith("/.well-known/oauth-protected-resource"))
      return json(200, { resource: this.endpoint, authorization_servers: [this.url] });
    if (url.pathname.startsWith("/.well-known/oauth-authorization-server"))
      return json(200, {
        issuer: this.url,
        authorization_endpoint: `${this.url}/authorize`,
        token_endpoint: `${this.url}/token`,
        registration_endpoint: `${this.url}/register`,
      });
    if (url.pathname === "/register") {
      this.registration = JSON.parse(text);
      return json(201, { client_id: "verify-client" });
    }
    if (url.pathname === "/authorize") {
      const id = randomBytes(16).toString("hex");
      this.authorize = Object.fromEntries(url.searchParams);
      this.#parked.set(id, this.authorize);
      return response.writeHead(302, { location: `${this.#console}/authorize?request_id=${id}` }).end();
    }
    // The console's own session approving: it answers with where to go next.
    if (url.pathname === "/__approve") {
      const asked = this.#parked.get(url.searchParams.get("request_id"));
      if (asked === undefined) return json(404, {});
      const code = randomBytes(16).toString("hex");
      this.#codes.set(code, asked);
      const back = new URL(asked.redirect_uri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", asked.state);
      return json(200, { redirect: back.href });
    }
    if (url.pathname === "/__portal") {
      this.portal = url.searchParams.get("on") === "true";
      return json(200, {});
    }
    if (url.pathname === "/__deaf") {
      this.deaf = url.searchParams.get("on") === "true";
      return json(200, {});
    }
    if (url.pathname.endsWith("/transcribe")) {
      if (this.deaf) return request.socket.destroy();
      this.received.push({ path: url.pathname, body: { sessionId: url.pathname.split("/").at(-2) }, authorized: request.headers.authorization === `Bearer ${this.#access}` });
      return json(200, { segments: [{ text: "late words" }], refusedSegments: 0 });
    }
    if (url.pathname === "/token") return this.#token(new URLSearchParams(text), json);
    if (request.method === "POST" && url.pathname.includes("/meetings/")) {
      if (this.portal) return response.writeHead(200, { "content-type": "text/html" }).end("<h1>Accept the terms to continue</h1>");
      this.received.push({ path: url.pathname, body: JSON.parse(text), authorized: request.headers.authorization === `Bearer ${this.#access}` });
      return json(200, { ok: true, ...(url.pathname.endsWith("/finalize") ? { notePath: NOTE } : {}) });
    }
    return json(404, { error: "not_found" });
  }

  #token(form, json) {
    const asked = this.#codes.get(form.get("code"));
    this.#codes.delete(form.get("code"));
    const proof = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
    const wrong =
      asked === undefined ? "code" : proof !== asked.code_challenge ? "code_verifier" : form.get("redirect_uri") !== asked.redirect_uri ? "redirect_uri" : null;
    if (wrong !== null) {
      this.refusals.push(wrong);
      return json(400, { error: "invalid_grant" });
    }
    return json(200, { access_token: this.#access, refresh_token: `rt_${randomBytes(12).toString("hex")}`, expires_in: 3600, scope: asked.scope });
  }
}
