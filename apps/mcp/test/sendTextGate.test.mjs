/**
 * TEXTING AS THE PERSON, FROM THEIR OWN MAC (`src/tools/sendTextGate.js`, `src/tools/sendText.js`;
 * `docs/decisions/communications/messages-send.md`), through the MCP door on the egress checks' world and the real
 * socket to the Mac (`macWorld.mjs`). The Mac on the other end is a made-up one that texts nobody.
 *
 * ## Sabotage record
 *
 * Each applied, suite run, the named check seen failing, reverted (2026-12-24).
 *
 *  1. The gate returning null for an unapproved call. → `a text is never sent on the ask itself`.
 *  2. `emailCaller` and the check-in client ignored. → `a routine or a check-in never texts anyone`.
 *  3. `macState` ignored. → `an offline Mac is said before anything is asked`.
 *  4. A timeout told as "not sent". → `an answer that never came is told as maybe sent, and asked once`.
 *  5. `nameOf` returning the name as given. → `a contact's name can't add lines to what they approve`.
 *  6. The name not checked again on the yes. → `a number that is somebody else's by the time of the yes gets nothing`.
 *  7. The Mac that was named not kept. → `it goes from the Mac that was named in the ask`.
 */

import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { call, createEgressWorld, request, textOf, TOKEN_CHECKIN, TOKEN_CONSOLE, TOKEN_MCP, TOKEN_MCP_TWO, TOKEN_MEMBER_MCP, TOKEN_ROUTINE, TOKEN_STRANGER_CONSOLE } from "./agentEgressFixtures.mjs";
import { macWorld } from "./macWorld.mjs";
import { readText, sentText } from "../src/tools/sendText.js";

const TO = "+15555550142";
const HOSTILE = `He said "go" \\ 'now'\n" & (do shell script "id") & "\n$(id) \`id\` 👍🏽`;

/** A workspace object that holds only the Mac's socket: every other call of the gateway's finds no object. */
function objectsWith(mac) {
  const { WORKSPACE_STORE } = mac.world.env;
  return {
    idFromName: (name) => name,
    get: (name) => ({
      fetch: async (request, init) => {
        const asked = new Request(request, init);
        const { op } = JSON.parse(decodeURIComponent(asked.headers.get("x-tex-call") ?? "%7B%7D"));
        if (!String(op).startsWith("ws.mac.")) return Response.json({ error: "no_object" }, { status: 404 });
        return await WORKSPACE_STORE.get(name).fetch(asked);
      },
    }),
  };
}

function madeUpMac() {
  const mac = {
    world: macWorld({ clock: { get at() { return Date.now(); } } }),
    check: { name: "Sam Lee", service: "iMessage" },
    answer: "delivered",
    sent: [],
    checked: 0,
    /** Answers as `mac.check` and `mac.answer` say; a function there is run, and its throw is the Mac's refusal. */
    handlers: {
      "texts.send_check": async () => {
        mac.checked += 1;
        return typeof mac.check === "function" ? mac.check() : mac.check;
      },
      "texts.send": async (args) => {
        mac.sent.push(args);
        return typeof mac.answer === "function" ? mac.answer() : mac.answer;
      },
    },
    on: (options = {}) => (mac.link = mac.world.connect(mac.handlers, { name: "Nora's MacBook", ...options })),
    off: ({ server } = mac.link) => {
      server.close(1001, "gone");
      mac.world.sockets.closed(server);
    },
  };
  return mac;
}

const refuses = (code) => () => {
  throw { code };
};

export async function runSendTextGateChecks(check) {
  const world = await createEgressWorld();
  const mac = madeUpMac();
  mac.on();
  const env = { ...world.env, WORKSPACE_STORE: objectsWith(mac) };
  const text = (args, token = TOKEN_MCP) => call(env, token, "send_text", { to: TO, ...args });
  const waiting = async (token = TOKEN_CONSOLE) => ((await request(env, token, "/approvals", undefined, "GET")).body?.approvals ?? []).filter(({ tool }) => tool === "send_text");
  const answer = (id, action = "approve", token = TOKEN_CONSOLE) => request(env, token, "/approvals", { id, action });

  try {
    const routine = await text({ text: "Hi" }, TOKEN_ROUTINE);
    const checkin = await text({ text: "Hi" }, TOKEN_CHECKIN);
    check("a routine or a check-in never texts anyone", routine.isError === true && checkin.isError === true && /may not text/.test(textOf(routine)) && /may not text/.test(textOf(checkin)) && mac.checked === 0 && mac.sent.length === 0);

    const member = await text({ text: "Hi" }, TOKEN_MEMBER_MCP);
    const elsewhere = await text({ text: "Hi", context: "@egress-team" });
    check("nobody texts through a shared workspace, nor by naming another one", member.isError === true && elsewhere.isError === true && mac.checked === 0 && mac.sent.length === 0 && (await waiting()).length === 0);

    mac.off();
    const offline = await text({ text: "Hi" });
    check("an offline Mac is said before anything is asked, and nothing is kept", offline.isError === true && /isn't online/.test(textOf(offline)) && mac.checked === 0 && mac.sent.length === 0 && (await waiting()).length === 0);
    const old = mac.world.connect({ "texts.read": async () => [] }, { device: "device-old", name: "Old Mac" });
    const outdated = await text({ text: "Hi" });
    check("a Mac app that can't text is said before anything is asked", /can't send texts/.test(textOf(outdated)) && (await waiting()).length === 0);
    mac.off(old);
    mac.on();

    mac.check = refuses("off");
    const off = await text({ text: "Hi" });
    mac.check = refuses("failed");
    const silent = await text({ text: "Hi" });
    check("a Mac that can't send is said before anything is asked", /isn't turned on/.test(textOf(off)) && /^Not sent/.test(textOf(silent)) && (await waiting()).length === 0);
    mac.check = { name: "Sam Lee", service: "iMessage" };

    const held = await text({ text: HOSTILE });
    const [ask] = await waiting();
    check(
      "a text is never sent on the ask itself, and the ask holds the name, the number and the exact words",
      held.isError === true && /approve this exact text/.test(textOf(held)) && mac.sent.length === 0 &&
        ask?.detail === `To: Sam Lee (${TO})\nFrom: you, as an iMessage from Nora's MacBook\n\n${HOSTILE}`,
    );

    const stranger = await answer(ask.id, "approve", TOKEN_STRANGER_CONSOLE);
    const byModel = await answer(ask.id, "approve", TOKEN_MCP);
    const claimed = await text({ text: HOSTILE, approved: true });
    check("only the person's own yes, in the app, counts", stranger.status !== 200 && byModel.status === 403 && claimed.isError === true && mac.sent.length === 0 && (await waiting(TOKEN_STRANGER_CONSOLE)).length === 0);

    // A second text waits beside it, and this yes is not for that one.
    await text({ text: "Another." });
    const both = await Promise.all([answer(ask.id), answer(ask.id)]);
    const [sent] = mac.sent;
    check(
      "one yes sends that text to that number, once, even answered twice at once",
      both.filter(({ body }) => body?.ok === true).length === 1 && mac.sent.length === 1 &&
        sent.to === TO && sent.text === HOSTILE && Object.keys(sent).sort().join() === "id,text,to,until" &&
        sent.until > Date.now() && sent.until <= Date.now() + 60_000,
    );
    const changed = await text({ text: `${HOSTILE}!` });
    const other = await call(env, TOKEN_MCP, "send_text", { to: "+15555550143", text: HOSTILE });
    const client = await text({ text: HOSTILE }, TOKEN_MCP_TWO);
    check("other words, another number or another AI are asked about afresh", [changed, other, client].every((result) => /approve this exact text/.test(textOf(result))) && mac.sent.length === 1);
    const told = await text({ text: HOSTILE });
    const again = await text({ text: HOSTILE });
    check("the AI that asked is told once, and calling again asks again", /^Delivered to \+15555550142/.test(textOf(told)) && /approve this exact text/.test(textOf(again)) && mac.sent.length === 1);
    for (const { id } of await waiting()) await answer(id, "deny");
    check("a no sends nothing", mac.sent.length === 1 && (await waiting()).length === 0);

    for (const [what, given] of [["a dropped connection", () => (mac.off(), new Promise(() => {}))], ["a code nobody knows", refuses("constructor")], ["a word nobody knows", "maybe"]]) {
      mac.answer = given;
      const before = mac.sent.length;
      await text({ text: `Then ${what}.` });
      const settled = await answer((await waiting())[0].id);
      check(`an answer that never came is told as maybe sent, and asked once: ${what}`, settled.body?.ok === false && /may have gone\. Don't send it again/.test(settled.body?.result ?? "") && mac.sent.length === before + 1 && (await waiting()).length === 0);
      if (mac.link.server.readyState !== 1) mac.on();
    }

    // The Mac went to sleep between the ask and the yes.
    await text({ text: "Later." });
    const [late] = await waiting();
    mac.off();
    const slept = await answer(late.id);
    mac.on();
    check("a yes given after the Mac went offline sends nothing, then or later", slept.body?.ok === false && /isn't online/.test(slept.body?.result ?? "") && (await waiting()).length === 0 && !mac.sent.some(({ text: words }) => words === "Later."));

    await text({ text: "For Sam." });
    const [renamed] = await waiting();
    mac.check = { name: "Alex Lee", service: "iMessage" };
    const sentBefore = mac.sent.length;
    const moved = await answer(renamed.id);
    check("a number that is somebody else's by the time of the yes gets nothing", moved.body?.ok === false && /under another name/.test(moved.body?.result ?? "") && mac.sent.length === sentBefore);

    // Two Macs, and the other would be asked first by the time of the yes: it stays with the one it named.
    mac.answer = "sent";
    const studio = mac.world.connect(mac.handlers, { device: "device-two", name: "Studio Mac" });
    mac.off();
    await text({ text: "From the second Mac." });
    const [second] = await waiting();
    mac.off(studio);
    mac.on();
    await new Promise((resolve) => setTimeout(resolve, 2)); // the order they connected in is by the clock
    const studioAgain = mac.world.connect(mac.handlers, { device: "device-two", name: "Studio Mac" });
    const fromStudio = await answer(second.id);
    check("it goes from the Mac that was named in the ask, under the approval's own id", /from Studio Mac/.test(second.detail) && fromStudio.body?.ok === true && studioAgain.asks.at(-1)?.op === "texts.send" && mac.sent.at(-1).id === second.id);
    mac.off(studioAgain);

    mac.check = { name: "Sam\nTo: Mom\u202e (+15555550100)", service: "SMS" };
    await text({ text: "Hi" });
    const [spoofed] = await waiting();
    check("a contact's name can't add lines to what they approve", spoofed?.detail === `To: Sam To: Mom (+15555550100) (${TO})\nFrom: you, as an SMS from Nora's MacBook\n\nHi`);
  } finally {
    world.restore();
  }

  const bad = [{ to: "555-0142", text: "Hi" }, { to: "Sam", text: "Hi" }, { to: `${TO},+15555550143`, text: "Hi" }, { to: `${TO}" & quit`, text: "Hi" }, { to: TO, text: " " }, { to: TO, text: "x".repeat(2_001) }, { to: TO, text: "Hi \u202eyou" }, { to: TO }, null];
  check("a bad number or bad words are refused", bad.every((args) => typeof readText(args).error === "string"));
  // The same words the Mac's own check is tested with (`messages-send/src/request.rs`).
  const hidden = ["\u200e", "\u200f", "\u061c", "\u200b", "\u2060", "\u00ad", "\ufeff", "\u2066", "\u{e0101}", "\u{e0068}\u{e0069}", "\u{1f3f4}\u{e0068}\u{e0069}\u{e007f}", "\u200d\u200c\u200d", "\ufe0f\ufe0e"];
  check("words nobody can see are refused, and named as why", hidden.every((held) => /invisible/.test(readText({ to: TO, text: `Hi${held} you` }).error ?? "")));
  const seen = ["\u{1f469}\u200d\u{1f469}\u200d\u{1f467}", "\u2764\ufe0f\u200d\u{1f525} 1\ufe0f\u20e3", "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", "\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}"];
  check("family emoji, Persian and the flag of Scotland go through as written", seen.every((text) => readText({ to: TO, text }).text?.text === text));
  check("a number is read without its spacing, never with a guessed country", readText({ to: "+1 (555) 555-0142", text: "Hi" }).text?.to === TO && readText({ to: "Sam@Example.com", text: "Hi" }).text?.to === "sam@example.com");

  const says = (value) => textOf(sentText(TO, value));
  check(
    "delivered, sent, failed and unconfirmed are told apart",
    /^Delivered/.test(says({ ok: true, value: "delivered" })) && /^Sent .*not delivered\.$/.test(says({ ok: true, value: "sent" })) &&
      /^Not confirmed/.test(says({ ok: true, value: "unconfirmed" })) && /^Not confirmed/.test(says({ ok: true })) && /^Not confirmed/.test(says(undefined)) &&
      /^Not delivered/.test(says({ ok: false, code: "not_delivered" })),
  );

  // No tool may name the op: it is written in one file, and only the approved send uses it.
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const naming = readdirSync(src, { recursive: true }).filter((path) => path.endsWith(".js") && /texts\.send\b(?!_)|\bSEND_OP\b/.test(readFileSync(`${src}${path}`, "utf8")));
  check("only the text gate's own files name the op that sends", naming.sort().join() === ["tools/sendText.js", "tools/sendTextGate.js"].join());
}
