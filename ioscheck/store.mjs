// Stands in for the gateway's /files/attachment on this machine: keeps the bytes, says what they are, hands them back.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
const held = new Map();
let mode = "ok";
const log = (line) => (console.log(line), appendFileSync("/tmp/out/store.log", `${line}\n`));
createServer((ask, answer) => {
  const parts = [];
  ask.on("data", (part) => parts.push(part));
  ask.on("end", () => {
    const body = Buffer.concat(parts);
    if (ask.url === "/mode") return (mode = body.toString()), log(`mode ${mode}`), answer.end("ok");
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
