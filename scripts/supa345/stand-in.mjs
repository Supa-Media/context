// Local stand-in for the console page and the gateway, for the SUPA-345 service checks.
// Serves a page that asks the app's bridge for this Mac's runner status and posts it back,
// and answers the runner's pairing calls, writing down every request.
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";

const port = Number(process.argv[2] ?? 48731);
const log = process.argv[3] ?? "/tmp/supa345-server.log";
const note = (line) => appendFileSync(log, `${new Date().toISOString()} ${line}\n`);

const page = (label) => `<!doctype html><html><body><pre id="out">waiting</pre><script>
const label = ${JSON.stringify(label)};
const send = (body) => fetch("/__report", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ label, ...body }) });
let n = 0;
async function tick() {
  n++;
  try {
    const d = window.desktop;
    if (!d || !d.machine) { await send({ n, bridge: !!d, machine: !!(d && d.machine) }); }
    else {
      const status = await d.machine.status();
      let id = null; try { id = d.machine.id ? await d.machine.id() : null; } catch (e) { id = "error " + e; }
      document.getElementById("out").textContent = JSON.stringify(status);
      await send({ n, status, id });
    }
  } catch (e) { await send({ n, error: String(e) }); }
  setTimeout(tick, 1000);
}
tick();
</script></body></html>`;

const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/__report") {
      note(`REPORT ${body}`);
      res.writeHead(204).end();
      return;
    }
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      res.writeHead(200, { "content-type": "text/html" }).end(page(url.searchParams.get("case") ?? ""));
      return;
    }
    note(`REQUEST ${req.method} ${req.url} auth=${req.headers.authorization ? "bearer" : "none"} body=${body.slice(0, 200)}`);
    if (url.pathname.endsWith("/machines/leave")) {
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
      return;
    }
    res.writeHead(404, { "content-type": "application/json" }).end("{}");
  });
}).listen(port, "127.0.0.1", () => note(`LISTENING ${port}`));

// Hold the runner's socket open, so a runner that starts stays connected.
server.on("upgrade", (req, socket) => {
  const key = req.headers["sec-websocket-key"] ?? "";
  const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  note(`UPGRADE ${req.url} auth=${req.headers.authorization ? "bearer" : "none"}`);
  socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
  socket.on("data", () => {});
  socket.on("error", () => {});
  socket.on("close", () => note(`SOCKET CLOSED ${req.url}`));
});
