#!/usr/bin/env node
/**
 * Fills a preview's Lumio workspace with mail shaped like a real one's (`mail-shape.mjs`), as its owner Alpha, so Agent
 * Mail can be looked at in the whole signed-in app on any pull request's preview (SUPA-292):
 *
 *   node packages/sandbox/src/agent-sign-in.mjs keygen          # then Actions → Preview agent sign-in, persona alpha
 *   node packages/sandbox/src/agent-sign-in.mjs open "<line>"   # writes the storage state
 *   node packages/sandbox/src/mail-shape-seed.mjs [--state FILE] [--at 2026-12-23T01:00:00Z] [--notes 1200] [--messages 33000]
 *
 * Run again with the same `--at` it writes only what is missing. It saves through the preview's gateway, the way the app
 * does, and only to a `pr<N>` preview: the sign-in's own checks refuse any other address, and so does this.
 */
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gatewayNoteWriter } from "../../../scripts/gateway-read-note.mjs";
import { BOTS, facePng, mailNotes, pageNotes, peopleNotes } from "./mail-shape.mjs";

const SLUG = "lumio";
const AT_ONCE = 16;
const TRIES = 5;
/** Refusals that mean the note is there already: an earlier run wrote it. */
const THERE = new Set(["CONFLICT"]);

/** The signed-in preview in a Playwright storage state (`agent-sign-in.mjs open`): its Convex URL, its token and whose it is. */
export function sessionOf(state) {
  const [{ origin, localStorage } = {}] = state?.origins ?? [];
  if (!/^https:\/\/context-router-pr[1-9][0-9]{0,6}\.[a-z0-9-]+\.workers\.dev$/.test(origin ?? "")) throw new Error("That storage state is not a preview's.");
  const kept = (localStorage ?? []).find((item) => item.name.startsWith("__convexAuthJWT_https"));
  const deployment = /^__convexAuthJWT_https([a-z0-9]+)convexcloud$/.exec(kept?.name ?? "")?.[1];
  if (deployment === undefined) throw new Error("That storage state holds no session.");
  const claims = JSON.parse(Buffer.from(kept.value.split(".")[1], "base64url").toString("utf8"));
  return { origin, convexUrl: claims.iss?.replace(/\.convex\.site$/, ".convex.cloud"), token: kept.value, account: String(claims.sub).split("|")[0] };
}

/** Save each note, `AT_ONCE` at a time; `{ written, there }`. A busy or dropped save is tried again, then thrown. */
export async function saveAll(notes, write, { log = () => {}, pause = (ms) => new Promise((done) => setTimeout(done, ms)) } = {}) {
  const queue = notes.values();
  const count = { written: 0, there: 0 };
  const work = async () => {
    for (const { path, text } of queue) {
      for (let attempt = 1; ; attempt += 1) {
        try {
          await write(path, text);
          count.written += 1;
          break;
        } catch (error) {
          if (THERE.has(error?.data?.code)) {
            count.there += 1;
            break;
          }
          if (attempt === TRIES) throw new Error(`${path}: ${error?.data?.code ?? error?.message ?? "failed"}`);
          await pause(1000 * 2 ** attempt);
        }
      }
      const done = count.written + count.there;
      if (done % 100 === 0) log(`${done} of ${notes.length} notes`);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return count;
}

async function main(args) {
  const flag = (name, otherwise) => (args.includes(name) ? args[args.indexOf(name) + 1] : otherwise);
  const session = sessionOf(JSON.parse(readFileSync(flag("--state", join(tmpdir(), "context-agent-sign-in-state.json")), "utf8")));
  const now = Date.parse(flag("--at", new Date().toISOString()));
  if (!Number.isFinite(now)) throw new Error("--at is a time, such as 2026-12-23T01:00:00Z.");
  const [{ ConvexHttpClient }, { makeFunctionReference: ref }] = await Promise.all([import("convex/browser"), import("convex/server")]);
  const client = new ConvexHttpClient(session.convexUrl, { logger: false });
  client.setAuth(session.token);
  const workspace = (await client.query(ref("functions/workspaces:listMyWorkspaces"), {})).find((each) => each.slug === SLUG);
  if (workspace?.role !== "owner") throw new Error(`Sign in as ${SLUG}'s owner, alpha.`);
  const reader = { owner: "alpha", handle: "@alpha", now };
  const mail = mailNotes({ ...reader, notes: Number(flag("--notes", 1200)), messages: Number(flag("--messages", 33_000)) });
  const save = gatewayNoteWriter(session.origin.replace("//context-router-", "//context-mcp-"));
  const write = (path, text) => save(client, { workspaceId: workspace.workspaceId, path, text });
  // Every fourth bot keeps the default face, as some do in a real workspace.
  const faces = Object.fromEntries(await Promise.all(BOTS.filter((_, n) => n % 4 !== 3).map(async ({ id }) => {
    const { leaf } = await client.action(ref("functions/files:storeNoteImage"), { workspaceId: workspace.workspaceId, bytes: new Uint8Array(facePng(id)).buffer, contentType: "image/png" });
    return [id, leaf];
  })));
  const people = await saveAll(peopleNotes({ ...reader, account: session.account, faces }), write);
  const saved = await saveAll(mail, write, { log: console.log });
  const pages = await saveAll(pageNotes(reader), write);
  console.log(`People: ${people.written} written, ${people.there} already there. Pages that ask: ${pages.written} written, ${pages.there} already there. Mail as of ${new Date(now).toISOString()}: ${saved.written} notes written, ${saved.there} already there, ${mail.reduce((sum, note) => sum + note.messages, 0)} messages in ${mail.reduce((sum, note) => sum + note.threads, 0)} threads.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`mail-shape-seed: ${error.message}`);
    process.exitCode = 1;
  });
}
