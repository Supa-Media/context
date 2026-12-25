// Stands in for the gateway's /files/attachment on this machine: keeps the bytes, says what they are, hands them back.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
const held = new Map();
let mode = "ok";
let yes = false;
const clock = () => new Date().toISOString().slice(11, 23);
const log = (said, line = `${clock()} ${said}`) => (console.log(line), appendFileSync("/tmp/out/store.log", `${line}\n`));
// A gap here is this process not being run at all: the machine, not the app.
let beat = Date.now();
setInterval(() => { const late = Date.now() - beat - 500; if (late > 1000) log(`server was frozen ${late} ms`); beat = Date.now(); }, 500);
let asks = 0;
createServer((ask, answer) => {
  const from = Date.now(), n = (asks += 1), ping = ask.url === "/ping";
  if (!ping) log(`#${n} begins, says ${ask.headers["content-length"] ?? "?"} bytes`);
  ask.on("aborted", () => log(`#${n} given up by the sender after ${Date.now() - from} ms`));
  answer.on("close", () => { if (!answer.writableEnded && mode === "slow") log(`#${n} given up while it waited for its answer`); });
  const parts = [];
  ask.on("data", (part) => parts.push(part));
  ask.on("end", () => {
    const body = Buffer.concat(parts);
    if (ping) return answer.end("ok");
    if (ask.url === "/asked") return log(`the key heard a press; the account says ${yes ? "yes" : "no"}`), answer.end(yes ? "yes" : "no");
    if (ask.url === "/account/reset") return (yes = false), log("account reset"), answer.end("ok");
    if (ask.url.startsWith("/account/")) {
      const said = ask.url.slice(9);
      // The yes arrives but its answer never does, and the no never arrives: the app is closed first.
      if (mode === "late") return log(said === "yes" ? "the yes landed, unanswered" : "a no was lost"), void (said === "yes" && (yes = true));
      return (yes = said === "yes"), log(`account says ${said}`), answer.end("ok");
    }
    if (!(ask.headers["content-type"] ?? "").startsWith("application/json")) log(`#${n} all here after ${Date.now() - from} ms`);
    if (ask.url === "/mode") return (mode = body.toString()), log(`mode ${mode}`), answer.end("ok");
    if (ask.url === "/api/action") {
      const { audioBase64: base64, mimeType, durationMs } = JSON.parse(body.toString()).args[0];
      const sound = Buffer.from(base64, "base64");
      log(`speech ${mimeType}, ${durationMs} ms, ${sound.length} bytes, box "${sound.subarray(4, 8)}", mode ${mode}`);
      if (mode === "drop") return ask.socket.destroy();
      return setTimeout(() => (answer.writeHead(200, { "content-type": "application/json" }), answer.end(JSON.stringify({ status: "success", value: { segments: mode === "silent" ? [] : [{ text: "The slipway is clear." }] }, logLines: [] }))), mode === "slow" ? 6000 : 0);
    }
    const type = ask.headers["content-type"] ?? "";
    if (type.startsWith("application/json")) {
      const { leaf } = JSON.parse(body.toString());
      const had = held.get(leaf);
      log(`read ${leaf} ${had ? had.body.length : "missing"}`);
      answer.writeHead(had ? 200 : 404, { "content-type": had?.type ?? "text/plain" });
      return answer.end(had?.body);
    }
    if (mode === "drop") return log("dropped an upload"), ask.socket.destroy();
    const magic = body.subarray(0, 4).toString("hex");
    const kind = magic.startsWith("ffd8") ? "jpeg" : magic === "89504e47" ? "png" : body.subarray(0, 4).toString() === "%PDF" ? "pdf" : `unknown ${magic}`;
    const hash = createHash("sha256").update(body).digest("hex");
    const picture = kind === "jpeg" || kind === "png";
    const leaf = picture ? `upload-${hash.slice(0, 16)}.${kind === "png" ? "png" : "jpg"}` : `file-${hash.slice(0, 32)}.pdf`;
    const refused = picture && body.length > 5_000_000;
    log(`store as ${type}: really ${kind}, ${body.length} bytes${refused ? ", REFUSED over 5 MB" : ""}`);
    if (!refused) held.set(leaf, { type, body });
    setTimeout(() => {
      answer.writeHead(refused ? 413 : 200, { "content-type": "application/json" });
      answer.end(JSON.stringify(refused ? { problem: "That picture is over 5 MB." } : { ok: true, leaf }));
    }, mode === "slow" ? 12_000 : 0);
  });
}).listen(4777, "127.0.0.1", () => log("store up"));
