/**
 * The two origins a run needs: the one the shell is pinned to, and a stranger.
 *
 * Offline is this server going away on the port the shell knows. Electron's
 * check used `--proxy-server`, which is a Chromium switch; a closed port is
 * offline to every shell.
 */

import { createServer } from "node:http";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

export async function probeBundle() {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("./probe.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    target: "safari15",
  });
  return result.outputFiles[0].text;
}

/** Shaped like the console's own build, because a shell keeps the build files a page names. */
const SCRIPT = "/_expo/static/js/web/probe.js";
/** The page carries its own query, because a copy may be opened at another address. */
const page = (query) => `<!doctype html><html lang="en" data-query="${query.replace(/[&"<]/g, (each) => `&#${each.charCodeAt(0)};`)}"><head><meta charset="utf-8"><title>Context</title></head>
<body><div id="root"><p>Verifying this shell.</p></div><script src="${SCRIPT}"></script></body></html>`;

export class Origin {
  #server = null;
  #script;
  #waiting = [];
  reports = [];
  requests = [];
  port = 0;

  constructor(script) {
    this.#script = script;
  }

  get url() {
    return `http://127.0.0.1:${this.port}`;
  }

  /** Start, on the port this origin already had if it has had one. */
  async start() {
    this.#server = createServer((request, response) => this.#answer(request, response));
    await new Promise((resolve, reject) => {
      this.#server.once("error", reject);
      this.#server.listen(this.port, "127.0.0.1", resolve);
    });
    this.port = this.#server.address().port;
    return this;
  }

  async stop() {
    const server = this.#server;
    this.#server = null;
    if (server === null) return;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }

  /** The first report of `kind`, already in or still to come; `null` at the limit. */
  async report(kind, limitMs = 30_000) {
    const seen = this.reports.find((each) => each.kind === kind);
    if (seen !== undefined) return seen;
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), limitMs);
      this.#waiting.push({ kind, resolve: (value) => (clearTimeout(timer), resolve(value)) });
    });
  }

  forget() {
    this.reports = [];
    this.requests = [];
  }

  #answer(request, response) {
    const url = new URL(request.url, this.url);
    this.requests.push(url.pathname + url.search);
    if (url.pathname === "/__report") {
      let text = "";
      request.on("data", (chunk) => (text += chunk));
      request.on("end", () => {
        response.writeHead(204, { "access-control-allow-origin": "*" }).end();
        // A page that navigates mid-post leaves an empty body behind.
        if (text === "") return;
        const report = { ...JSON.parse(text), atMs: Date.now() };
        this.reports.push(report);
        for (const each of this.#waiting.filter((one) => one.kind === report.kind)) each.resolve(report);
        this.#waiting = this.#waiting.filter((one) => one.kind !== report.kind);
      });
      return;
    }
    if (url.pathname === "/__redirect") {
      response.writeHead(302, { location: url.searchParams.get("to") ?? "/" }).end();
      return;
    }
    const script = url.pathname === SCRIPT;
    if (!script && url.pathname !== "/") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "content-type": script ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8",
      // The console's own header, which a mirror once refused by mistake.
      "cache-control": "must-revalidate, private, max-age=0",
    });
    response.end(script ? this.#script : page(url.search));
  }
}
