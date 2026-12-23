/** The steps of `mail-story.mjs`, in the order they happen. A step throws what went wrong, or `NotBuilt`. */
import { connect, openMail, pressTime, put, until, wait } from "./mail-story-hands.mjs";

const must = (held, words) => {
  if (!held) throw new Error(words);
};
const short = (value) => JSON.stringify(value ?? null).slice(0, 220);
const fence = (title, lines) => `---\ncreated: 2026-12-20\nmodified: 2026-12-23\n---\n# ${title}\n\n\`\`\`mail\n${lines.join("\n")}\n\`\`\`\n`;
const ask = (at, from, to, topic, text) => `- ${new Date(at).toISOString()} ${from} (${from} · @alpha) to ${to} [ask]: [topic: ${topic}] ${text}`;

/** An ask's subject; one sent without a subject has none. */
const named = (each) => each.topic ?? "";
/** The owner's own asks of this run, read as the page reads them. */
const mine = async (stage, mail = stage.mail) => (await mail.asks()).you.filter((each) => named(each).includes(stage.tag));
const find = async (stage, words, mail = stage.mail) => until(async () => (await mine(stage, mail)).find((each) => named(each).includes(words)));
const gone = async (stage, words) => until(async () => ((await mine(stage)).some((each) => named(each).includes(words)) ? null : true));

/** Bots that can stand in when one has asked its twenty for the hour. */
const HANDS = ["marlowe", "quill", "juniper", "fern", "compost", "moss-checker", "otto", "trellis", "ledger", "nettle", "wheelbarrow"];
/**
 * One ask from a bot to the owner's position, sent as the bot sends it; answers the bot that sent it. A bot may send
 * twenty an hour to one position, so a run soon after others has another bot ask, unless the step needs `from` itself.
 */
async function sendAsk(stage, from, topic, { only = false, ...more } = {}) {
  let sent;
  for (const name of only ? [from] : [from, ...HANDS.filter((each) => each !== from)]) {
    const bot = await stage.bot(name);
    sent = await bot.mail("inbox/mail/direct", { to: "role:pos-1", kind: "ask", topic: `${topic} ${stage.tag}`, text: `${topic}: may I go ahead?`, used: 0, ...more });
    if (sent.ok) return bot;
    if (!/already sent 20/.test(sent.text)) break;
  }
  throw new Error(`${from} could not ask: ${sent.text.slice(0, 200)}`);
}

/** A phone's row menu. A row that moves as another ask lands takes the press elsewhere, so it is pressed again. */
async function openMenu({ mail }, one) {
  const item = mail.id(`agent-mail-ask-${one.ask}-select`);
  for (let press = 0; press < 3 && (await item.count()) === 0; press += 1) {
    await mail.id(`agent-mail-ask-${one.ask}-more`).click();
    await item.waitFor({ timeout: 2_000 }).catch(() => {});
  }
}
/** Opens a row's box by hand: hover and press on a computer, the row's menu on a phone. */
async function openBox({ mail, phone }, one, kind) {
  await mail.row(one).scrollIntoViewIfNeeded();
  if (phone) await openMenu({ mail }, one);
  else await mail.row(one).hover();
  await mail.id(`agent-mail-ask-${one.ask}-${kind}`).click();
}
async function closeByHand(stage, one, why) {
  await openBox(stage, one, "close");
  await stage.mail.id("agent-mail-ask-why").fill(why);
  await stage.mail.id("agent-mail-ask-close").click();
  await stage.mail.row(one).waitFor({ state: "detached", timeout: 15_000 });
}
/** The rows are fetched as the page is told of them, so a new ask is waited for. */
const shown = async (stage, one) => {
  await stage.mail.toAsks();
  await stage.mail.row(one).waitFor({ timeout: 20_000 });
  return stage.mail.row(one);
};
const jsonOf = ({ ok, text }, what) => {
  must(ok, `${what}: ${text.slice(0, 200)}`);
  return JSON.parse(text.split("\n").find((line) => line.startsWith("{")));
};
/** What a bot's own check of its inbox says. */
const check = async (bot) => (await bot.call("orient", { for: bot.bot, check: true })).text;
/** How many asks a check says are on the owner, or null where it has no such section. */
const onOwner = (said) => {
  const found = /^Asks on @alpha, not on you \((\d+)\)/m.exec(said);
  return found === null ? null : Number(found[1]);
};
const unknown = (text) => /has no action|must be one of|op is |unknown|takes .*, not /i.test(text);

export const STEPS = [
  {
    name: "A bot and a direct report each ask the owner something",
    always: true,
    run: async (stage) => {
      await sendAsk(stage, "marlowe", "Move the south beds");
      await sendAsk(stage, "juniper", "Order the frost cloth");
      await sendAsk(stage, "fern", "Pick the spring cover");
      await sendAsk(stage, "quill", "Paint the gate green");
      for (const words of ["Move the south beds", "Order the frost cloth", "Pick the spring cover", "Paint the gate green"]) must(await find(stage, words), `"${words}" never reached Asks.`);
    },
  },
  {
    name: "The owner's assistant sees them in its own inbox check, said to be the owner's",
    run: async (stage) => {
      const said = await check(await stage.bot("pip"));
      stage.onOwner = onOwner(said);
      if (stage.onOwner === null) throw new stage.NotBuilt("the assistant's check doesn't list the owner's asks");
      const listed = said.includes(`Order the frost cloth ${stage.tag}`);
      must(listed || /^- and \d+ more/m.test(said), "the new asks are not under it");
      return `"Asks on @alpha, not on you (${stage.onOwner})"${listed ? "" : ", the new ones past the first 20"}`;
    },
  },
  {
    name: "The assistant closes one with a reason",
    run: async (stage) => {
      const pip = await stage.bot("pip");
      const one = await find(stage, "Order the frost cloth");
      const said = await pip.manage("asks", { op: "close", asks: [one.ask], reason: "The cloth came on Monday." });
      if (!said.ok && unknown(said.text)) throw new stage.NotBuilt("an assistant can't close from the asks tool");
      must(jsonOf(said, "close").results?.[0]?.outcome === "closed", said.text.slice(0, 200));
      must(await gone(stage, "Order the frost cloth"), "it is closed and still in Asks");
    },
  },
  {
    name: "The assistant leaves one for the owner, and the row says why; the rest read as not looked at",
    run: async (stage) => {
      const pip = await stage.bot("pip");
      const one = await find(stage, "Move the south beds");
      const list = await pip.manage("asks", { op: "list", for: "@alpha" });
      if (!list.ok && unknown(list.text)) throw new stage.NotBuilt("an assistant can't go through the asks");
      const { at } = jsonOf(list, "list");
      const left = jsonOf(await pip.manage("asks", { op: "leave", asks: [one.ask], seen: at, why: "Your budget, so your call." }), "leave");
      must(["left", "ok"].includes(left.results?.[0]?.outcome), short(left));
      const now = await find(stage, "Move the south beds");
      must(now.looked, "the read doesn't say it was looked at");
      await stage.again();
      const words = await (await shown(stage, now)).innerText();
      if (!words.includes("Your budget, so your call.")) throw new stage.NotBuilt(`the row doesn't show the assistant's reason: ${short(words)}`);
      const other = await stage.mail.row(await find(stage, "Paint the gate green")).innerText();
      must(/looked/i.test(other), `an untouched ask doesn't say nobody has looked: ${short(other)}`);
    },
  },
  {
    name: "A bot closes an ask on itself, and one's superior closes an ask on them",
    run: async (stage) => {
      const [marlowe, quill, fern] = [await stage.bot("marlowe"), await stage.bot("quill"), await stage.bot("fern")];
      const onBot = async (who, topic) => {
        const sent = await fern.mail("inbox/mail/direct", { to: who, kind: "ask", topic: `${topic} ${stage.tag}`, text: `${topic}: can you?`, used: 0 });
        must(sent.ok, `fern could not ask: ${sent.text.slice(0, 200)}`);
        return until(async () => (await stage.mail.asks()).directs.find((each) => named(each).includes(`${topic} ${stage.tag}`)));
      };
      const own = await onBot("role:pos-2", "Count the canes");
      must(own, "the bot's ask is not under Waiting on your directs");
      const byItself = await marlowe.manage("asks", { op: "close", asks: [own.ask], reason: "Counted: forty." });
      if (!byItself.ok && unknown(byItself.text)) throw new stage.NotBuilt("a bot can't close from the asks tool");
      must(jsonOf(byItself, "close").results?.[0]?.outcome === "closed", `a bot could not close its own: ${byItself.text.slice(0, 200)}`);
      const theirs = await onBot("role:pos-3", "Oil the hinges");
      must(theirs, "the second ask is not under Waiting on your directs");
      const bySuperior = await stage.app.manage("asks", { op: "close", asks: [theirs.ask], reason: "I oiled them." });
      must(jsonOf(bySuperior, "close").results?.[0]?.outcome === "closed", `the superior could not close it: ${bySuperior.text.slice(0, 200)}`);
      must(await until(async () => !(await stage.mail.asks()).directs.some((each) => named(each).includes(stage.tag) && /canes|hinges/.test(named(each)))), "closed, and still listed");
      must(!(await check(quill)).includes(`${theirs.thread.split(":")[1]}\n`), "the bot's own check still names the one its superior closed");
    },
  },
  {
    name: "What the assistant has been through leaves its inbox check",
    run: async (stage) => {
      const said = await check(await stage.bot("pip"));
      if (onOwner(said) === null) throw new stage.NotBuilt("the assistant's check doesn't list the owner's asks");
      must(onOwner(said) === stage.onOwner - 2, `it went from ${stage.onOwner} to ${onOwner(said)} after one close and one left`);
      for (const words of ["Order the frost cloth", "Move the south beds"]) must(!said.includes(`${words} ${stage.tag}`), `"${words}" is still in the assistant's inbox`);
    },
  },
  {
    name: "The owner answers one from the list",
    run: async (stage) => {
      const one = await find(stage, "Pick the spring cover");
      await shown(stage, one);
      await openBox(stage, one, "answer");
      const box = stage.mail.id(`agent-mail-ask-${one.ask}-box`).locator("textarea").first();
      await box.fill("The one with the snowdrops.");
      const send = () => (stage.phone ? stage.mail.id(`agent-mail-ask-${one.ask}-box`).getByRole("button").first().click() : box.press("Enter"));
      const took = await pressTime(stage.mail.page, send, { shows: `[data-testid="agent-mail-ask-${one.ask}"]`, gone: true, kept: "snowdrops" });
      stage.times["answer an ask"] = took.shown;
      stage.times["the server has the answer"] = took.server;
      must(await gone(stage, "Pick the spring cover"), "it left the page, and the server still lists it");
      return (await stage.mail.said()) ?? "";
    },
  },
  {
    name: "The owner closes one by hand; an empty reason and a lost connection are both said, and the words stay",
    run: async (stage) => {
      const { mail } = stage;
      const one = await find(stage, "Paint the gate green");
      await shown(stage, one);
      await openBox(stage, one, "close");
      await mail.id("agent-mail-ask-close").click();
      const box = mail.id(`agent-mail-ask-${one.ask}-box`);
      must(/say why/i.test(await box.innerText()), "an empty reason is not refused in words");
      await mail.id("agent-mail-ask-why").fill("Green it is, no answer needed.");
      await mail.context.setOffline(true);
      await mail.id("agent-mail-ask-close").click();
      must(await until(async () => /close/i.test(await box.innerText()) && /try again/i.test(await box.innerText()), 10_000), "offline, the page doesn't say it failed");
      must((await mail.id("agent-mail-ask-why").inputValue()) === "Green it is, no answer needed.", "the words were lost");
      await mail.context.setOffline(false);
      await wait(1_500);
      await stage.timed("close one ask", async () => {
        await mail.id("agent-mail-ask-close").click();
        await mail.row(one).waitFor({ state: "detached", timeout: 15_000 });
      });
      // The row goes at once, so the line first says it is being closed.
      const said = (await until(async () => ((words) => (/told why/i.test(words ?? "") ? words : null))(await mail.said()), 10_000)) ?? (await mail.said());
      must(/told why/i.test(said ?? ""), `the page said ${short(said)}`);
    },
  },
  {
    name: "The owner picks several, closes them with one reason, and undoes it",
    run: async (stage) => {
      for (const n of [1, 2, 3]) await sendAsk(stage, "juniper", `Label tray ${n}`);
      const three = await Promise.all([1, 2, 3].map((n) => find(stage, `Label tray ${n}`)));
      await shown(stage, three[0]);
      const { mail } = stage;
      if (stage.phone) await openMenu(stage, three[0]);
      else await mail.row(three[0]).hover();
      const pick = mail.id(`agent-mail-ask-${three[0].ask}-${stage.phone ? "select" : "pick"}`);
      if (!(await pick.waitFor({ state: "attached", timeout: 5_000 }).then(() => true, () => false))) throw new stage.NotBuilt("asks can't be picked together");
      await pick.click();
      for (const one of three.slice(1)) await (stage.phone ? mail.row(one) : mail.id(`agent-mail-ask-${one.ask}-pick`)).click();
      await mail.id("agent-mail-picking-close").click();
      await mail.id("agent-mail-ask-why").fill("The trays are gone.");
      await mail.id("agent-mail-ask-close").click();
      for (const one of three) await mail.row(one).waitFor({ state: "detached", timeout: 20_000 });
      const undo = mail.page.getByText("Undo", { exact: true }).first();
      await undo.waitFor({ timeout: 15_000 }).catch(() => must(false, "closing several works, and no Undo came"));
      await stage.timed("undo a close of 3", async () => {
        await undo.click();
        // Opened again, a row is a new ask, so it is found by its words.
        for (const n of [1, 2, 3]) await mail.page.locator('[data-testid^="agent-mail-ask-"]').getByText(`Label tray ${n} ${stage.tag}`).first().waitFor({ timeout: 20_000 });
      });
      for (const n of [1, 2, 3]) must(await find(stage, `Label tray ${n}`), `Undo did not bring back number ${n}`);
    },
  },
  ...[15, 50].map((many) => ({
    name: `${many} asks close in one go`,
    run: async (stage) => {
      const now = Date.now();
      await put(stage.owner, `inbox/mail/groups/story-${stage.tag}-${many}.md`, fence(`Story ${stage.tag} ${many}`, Array.from({ length: many }, (_, n) => ask(now - (many - n) * 1_000, n % 2 ? "marlowe" : "quill", "role:pos-1", `Tray ${n + 1} of ${many} ${stage.tag}`, `Is tray ${n + 1} done?`))));
      const all = await until(async () => {
        const got = (await mine(stage)).filter((each) => named(each).includes(` of ${many} `));
        return got.length === many ? got : null;
      }, 20_000);
      must(all, `not all ${many} reached Asks`);
      const said = await stage.timed(`close ${many} asks`, () => stage.mail.ask({ closeAsks: { asks: all.map((each) => each.ask), reason: "All the trays are done." } }));
      const closed = said.results?.filter((each) => each.outcome === "closed").length;
      must(closed === many, `${closed} of ${many} closed: ${short(said.problem ?? said.results?.find((each) => each.outcome !== "closed"))}`);
      must(await gone(stage, ` of ${many} `), "closed, and still in Asks");
    },
  })),
  {
    name: "Whoever asked opens it again with a reason; the owner sees it in Closed for you and back in Asks",
    run: async (stage) => {
      const { mail } = stage;
      const read = await mail.ask({ ask: "closed" });
      if (read.status !== 200) throw new stage.NotBuilt("there is no Closed for you");
      const asker = await sendAsk(stage, "juniper", "Mend the pump");
      const one = await find(stage, "Mend the pump");
      const pip = await stage.bot("pip");
      const shut = await pip.mail(one.note, { close: one.thread.split(":")[1], reason: "Mended last week.", used: 0 });
      must(shut.ok, `the assistant could not close it: ${shut.text.slice(0, 200)}`);
      const row = await until(async () => (await mail.ask({ ask: "closed" })).closed?.find((each) => each.thread === one.thread));
      must(row?.closed_by === "pip", `Closed for you says ${short(row)}`);
      const said = await asker.manage("asks", { op: "reopen", asks: [row.ask], reason: "It leaks again." });
      if (!said.ok && unknown(said.text)) throw new stage.NotBuilt("a bot can't open its ask again; the page can");
      must(jsonOf(said, "reopen").results?.[0]?.outcome !== "refused", said.text.slice(0, 200));
      must(await find(stage, "Mend the pump"), "it is not back in Asks");
      await stage.again();
      await stage.mail.toAsks();
      await stage.mail.id("agent-mail-to-closed").click();
      must((await stage.mail.id(`agent-mail-closed-ask-${row.ask}`).innerText({ timeout: 15_000 })).includes("It leaks again."), "Closed for you doesn't show why it was opened again");
    },
  },
  {
    name: "An approval can't be closed by a bot, on the page or in its mail, and the owner still can",
    run: async (stage) => {
      const path = "organization/policies/company/asks.md";
      await put(stage.owner, path, "---\npolicy: asks\nenforced: true\nwho_can_close: [editors]\nreason_required: true\nwho_can_reopen: [editors]\napprovals_closed_by: [person_asked, asker]\nleft_for_you_needs_reason: true\n---\n# Asks\n\nAn approval is closed by whoever it is on, or whoever asked.\n");
      await sendAsk(stage, "quill", "Spend forty on seed", { approval: true });
      const one = await find(stage, "Spend forty on seed");
      const pip = await stage.bot("pip");
      const thread = one.thread.split(":")[1];
      const held = [];
      const byMail = await pip.mail(one.note, { close: thread, reason: "Closing this.", used: 0 });
      if (byMail.ok) held.push("a bot closed it with a mail close");
      const byTool = await pip.manage("asks", { op: "close", asks: [one.ask], reason: "Closing this." });
      if (byTool.ok && !/refused/.test(byTool.text)) held.push("a bot closed it with the asks tool");
      await pip.mail(one.note, { reply_to: thread, text: "Yes, go ahead.", used: 0 });
      await wait(1_500);
      const still = (await mine(stage)).some((each) => each.thread === one.thread);
      if (!still) held.push("after a bot's close and reply it left Asks");
      must(held.length === 0, held.join("; "));
      const row = await (await shown(stage, one)).innerText();
      must(/approval/i.test(row), `the row doesn't say Approval: ${short(row)}`);
      const done = await stage.mail.ask({ closeAsks: { asks: [one.ask], reason: "Not this month." } });
      must(done.results?.[0]?.outcome === "closed", `the owner could not close it: ${short(done)}`);
    },
  },
  {
    name: "Permission prompts are in Asks: one answered yes, one no, one runs out, and no bot can close one",
    run: async (stage) => {
      const list = async (mail, here = false) => {
        const { approvals, own } = await fetch(`${mail.gateway}/approvals?own=1`, { headers: mail.seen.request.headers }).then((answer) => answer.json());
        return own === undefined ? null : [...approvals, ...(here ? [] : (own?.approvals ?? []))];
      };
      if ((await list(stage.mail)) === null) throw new stage.NotBuilt("Asks doesn't read permission prompts");
      // Claiming a handle is held for the person's yes, in the workspace the asking app opens: two here, one their own.
      const held = {};
      const personal = await connect(stage.owner, stage.mail.gateway, stage.SLUG, { name: "Owner's other app", personal: true });
      for (const [what, app] of [["yes", stage.app], ["no", personal], ["late", stage.app]]) {
        const slug = `plot-${what}-${stage.tag}`;
        await app.call("manage", { action: "create_workspace", args: { name: `Plot ${what} ${stage.tag}`, slug } });
        held[what] = await until(async () => (await list(stage.mail)).find((each) => each.args?.slug === slug));
        must(held[what], `the ${what} prompt was not held`);
      }
      must((await stage.mail.ask({ closeAsks: { asks: [held.yes.id], reason: "Closing." } })).results?.[0]?.outcome === "refused", "the close act took a prompt");
      const pip = await stage.bot("pip");
      await pip.manage("asks", { op: "close", asks: [held.yes.id], reason: "Closing." });
      must(!(await pip.manage("asks", { op: "list", for: "@alpha" })).text.includes(held.yes.id), "a bot's list of asks names the prompt");
      must((await list(stage.mail)).some((each) => each.id === held.yes.id), "a bot closed the prompt");
      if (stage.other !== null) {
        const theirs = await stage.openAs(stage.other);
        const seen = JSON.stringify(await list(theirs));
        await theirs.close();
        must(!seen.includes(stage.tag), "another person is told of it");
      }
      // The late one has the page's own answer say it runs out in a few seconds.
      const ends = Date.now() + 25_000;
      const mail = await stage.again();
      await mail.page.route(/\/approvals(\?|$)/, async (route) => {
        // The page may have moved on while its read was out.
        const answer = await route.fetch().catch(() => null);
        if (answer === null) return;
        const body = await answer.json();
        for (const each of [...(body.approvals ?? []), ...(body.own?.approvals ?? [])]) if (each.id === held.late.id) each.expires_at = ends;
        await route.fulfill({ response: answer, json: body }).catch(() => {});
      });
      await mail.page.reload({ waitUntil: "domcontentloaded" });
      await mail.toAsks();
      const row = (what) => mail.id(`agent-mail-prompt-${held[what].id}`);
      // The prompts in the Asks key: what it says, less the mail asks, which may come and go meanwhile.
      const count = async () => {
        await mail.toKey();
        return Number((await mail.id("agent-mail-asks").innerText()).split("\n")[0]) - (await mail.ask({ ask: "asks" })).counts.you;
      };
      for (const what of ["yes", "late"]) must(/needs your ok/i.test(await row(what).innerText({ timeout: 20_000 })), `the ${what} row doesn't say it needs an OK`);
      // The page draws its saved count first, so the number is taken once it counts every prompt held.
      let before;
      must(await until(async () => (before = await count()) === (await list(mail, true)).length, 20_000), `the key counts ${before} prompts and ${(await list(mail, true)).length} are held here`);
      // Agent Mail is for the workspace that is open: one held in the person's own is not in this one.
      must((await row("no").count()) === 0, "one held in the person's own workspace is in this one's Asks");
      const wrong = [];
      if (stage.phone) await mail.toAsks();
      const answer = async (on, what, key) => {
        await on.id(`agent-mail-prompt-${held[what].id}`).click();
        await on.id(`tex-approval-${key}-${held[what].id}`).click();
        must(await until(async () => !(await list(mail)).some((each) => each.id === held[what].id)), `answering ${what} did not settle it`);
        const state = await until(async () => await on.id(`tex-approval-state-${held[what].id}`).innerText({ timeout: 1_000 }), 5_000);
        if (state !== null && !(what === "yes" ? /approved/i : /declined/i).test(state)) wrong.push(`after answering ${what} the card says "${state}"`);
      };
      await answer(mail, "yes", "approve");
      if (stage.phone) await mail.toAsks();
      must(await until(async () => (await row("late").count()) === 0, 45_000), "one that ran out is still in the list");
      must(await until(async () => (await count()) === before - 2, 10_000), `the count went from ${before} to ${await count()}, not down by two; ${await mail.page.locator('[data-testid^="agent-mail-prompt-"]').count()} rows`);
      await mail.page.unrouteAll({ behavior: "wait" });
      const own = await openMail(stage.owner, stage.owner.own, { phone: stage.phone, empty: true });
      try {
        await own.id("agent-mail-asks").click();
        await own.id(`agent-mail-prompt-${held.no.id}`).waitFor({ timeout: 20_000 });
        await answer(own, "no", "decline");
      } finally {
        await own.close();
      }
      must(wrong.length === 0, wrong.join("; "));
    },
  },
  {
    name: "A rule taught once closes the next ask of its kind, and stops after three reopens",
    run: async (stage) => {
      const said = await stage.app.manage("asks", { op: "teach", name: `Weekly count ${stage.tag}`, from: "ledger", about: `weekly count ${stage.tag}`, then: "close", say: "No reply needed." });
      if (!said.ok && unknown(said.text)) throw new stage.NotBuilt("a rule can't be taught");
      must(said.ok, said.text.slice(0, 200));
      for (let n = 1; n <= 3; n += 1) {
        await sendAsk(stage, "ledger", `Weekly count ${stage.tag} number ${n}`, { only: true });
        await stage.again();
        await stage.mail.toAsks();
        // The rules run behind a read of the page, so the close is read for rather than expected at once.
        const row = await until(async () => {
          await mine(stage);
          return (await stage.mail.ask({ ask: "closed" })).closed?.find((each) => named(each).includes(`number ${n} `) && each.reopened === null);
        });
        must(row, `number ${n} was not closed by the rule`);
        must(row?.rule, `the close doesn't name its rule: ${short(row)}`);
        must((await stage.mail.ask({ reopen: [row.ask] })).results?.[0]?.outcome !== "refused", "its close could not be reopened");
      }
      await sendAsk(stage, "ledger", `Weekly count ${stage.tag} number 4`, { only: true });
      await stage.again();
      await stage.mail.toAsks();
      await wait(5_000);
      must(await find(stage, "number 4"), "after three reopens the rule still closes");
      const { rules } = jsonOf(await stage.app.manage("asks", { op: "rules" }), "rules");
      const kept = rules.find((each) => each.name.includes(stage.tag));
      must(kept, "the rule is gone from the list");
      must(await until(async () => /^rule: off$/m.test((await stage.owner.read(kept.note)).text)), "its note doesn't say it is off");
    },
  },
  {
    name: "Two rules that disagree close nothing",
    run: async (stage) => {
      const teach = (name, more) => stage.app.manage("asks", { op: "teach", name: `${name} ${stage.tag}`, from: "otto", about: `heap turned ${stage.tag}`, ...more });
      const one = await teach("Heap is fine", { then: "close", say: "Thanks." });
      if (!one.ok && unknown(one.text)) throw new stage.NotBuilt("a rule can't be taught");
      must(one.ok, one.text.slice(0, 200));
      const two = await teach("Heap needs a look", { then: "close", say: "Turn it again on Friday." });
      must(two.ok, two.text.slice(0, 200));
      await sendAsk(stage, "otto", `Heap turned ${stage.tag}`, { only: true });
      await stage.again();
      await stage.mail.toAsks();
      await wait(5_000);
      must(await find(stage, "Heap turned"), "one of the two closed it");
    },
  },
  {
    name: "What the owner types reaches a bot as urgent, and marked as the owner's",
    run: async (stage) => {
      const topic = `Water the seedlings ${stage.tag}`;
      const sent = await stage.mail.ask({ start: { to: "pos-2", topic, text: "Please do this first." } });
      must(sent.ok === true, short(sent));
      const marlowe = await stage.bot("marlowe");
      // The check-in names the note and the sender; the work list is where a bot reads what is urgent.
      must(await until(async () => (await check(marlowe)).includes("from @alpha")), "the bot's check doesn't say the owner wrote");
      const work = await until(async () => {
        const items = JSON.stringify(jsonOf(await marlowe.call("orient", { for: "marlowe", check: true, work: true }), "work"));
        return items.includes('"urgent"') ? items : null;
      });
      must(work, "nothing in the bot's work list is urgent");
    },
  },
  {
    name: "Two people closing one ask at once: one closes it, the other is told it was closed",
    run: async (stage) => {
      if (stage.other === null) throw new stage.NotBuilt("needs --other");
      await sendAsk(stage, "quill", "Count the pots");
      const one = await find(stage, "Count the pots");
      const theirs = await stage.openAs(stage.other);
      try {
        const said = await Promise.all([stage.mail, theirs].map((mail) => mail.ask({ closeAsks: { asks: [one.ask], reason: "Counted." } })));
        const outcomes = said.map((each) => each.results?.[0]?.outcome).sort();
        must(outcomes.join() === "already,closed", outcomes.join());
        must((await theirs.asks()).you.every((each) => each.thread !== one.thread), "it is still in the other person's Asks");
      } finally {
        await theirs.close();
      }
    },
  },
  {
    name: "A message that lands during a close is not lost",
    run: async (stage) => {
      const asker = await sendAsk(stage, "quill", "Fix the latch");
      const one = await find(stage, "Fix the latch");
      const thread = one.thread.split(":")[1];
      const [closed, sent] = await Promise.all([stage.mail.ask({ closeAsks: { asks: [one.ask], reason: "Done." } }), asker.mail(one.note, { to: "role:pos-1", kind: "ask", reply_to: thread, text: "Wait, it broke again.", used: 0 })]);
      must(sent.ok || /closed/i.test(sent.text), `the message was refused: ${sent.text.slice(0, 200)}`);
      const read = await stage.mail.ask({ ask: "thread", thread: one.thread });
      must(!sent.ok || JSON.stringify(read.messages).includes("it broke again"), "the message is not in its thread");
      return `${closed.results?.[0]?.outcome}; the message ${sent.ok ? "landed" : "was told the thread is closed"}`;
    },
  },
  {
    name: "Odd asks: no subject, asked twice, an asker who left, one moved to the archive",
    run: async (stage) => {
      const now = Date.now();
      const { tag, owner } = stage;
      const path = `inbox/mail/groups/story-${tag}-odd.md`;
      const twice = now - 60_000;
      const moved = ask(now - 30_000, "marlowe", "role:pos-1", `Moved away ${tag}`, "May this move?");
      const lines = [
        `- ${new Date(now - 90_000).toISOString()} fern (fern · @alpha) to role:pos-1 [ask]: No subject here ${tag}, please answer.`,
        ask(twice, "quill", "role:pos-1", `Asked twice ${tag}`, "First?"),
        `- ${new Date(now - 45_000).toISOString()} quill (quill · @alpha) to role:pos-1 [ask] [re ${new Date(twice).toISOString()}]: Second?`,
        ask(now - 40_000, "bramble", "role:pos-1", `Asker left ${tag}`, "Still wanted?"),
      ];
      await put(owner, path, fence(`Odd ${tag}`, [...lines, moved]));
      must(await find(stage, "Moved away"), "the odd asks never reached Asks");
      await put(owner, path, fence(`Odd ${tag}`, lines));
      must(await gone(stage, "Moved away"), "an ask moved out of its note is still in Asks");
      const listed = (await stage.mail.asks()).you.filter((each) => each.note === path).map((each) => named(each).replace(` ${tag}`, ""));
      must(JSON.stringify(listed.sort()) === JSON.stringify(["Asked twice", "Asker left", "No subject here, please answer."]), `it lists ${short(listed)}`);
    },
  },
  {
    name: "An ask in a note only its owner may open is nowhere for anyone else",
    run: async (stage) => {
      if (stage.other === null) throw new stage.NotBuilt("needs --other");
      await put(stage.owner, `bots/alpha/pip/mail/story-${stage.tag}.md`, fence(`Private ${stage.tag}`, [ask(Date.now() - 5_000, "pip", "@beta-preview", `Hidden one ${stage.tag}`, "Can you see this?")]));
      const theirs = await stage.openAs(stage.other);
      try {
        const { you, directs, team } = await theirs.asks();
        const found = await theirs.ask({ ask: "search", q: `Hidden one ${stage.tag}` });
        must(![...you, ...directs, ...team].some((each) => named(each).includes(stage.tag) && named(each).includes("Hidden one")), "it is in their Asks");
        must((found.hits ?? []).length === 0, "search finds it");
      } finally {
        await theirs.close();
      }
    },
  },
  {
    name: "Someone who can read the note and not edit it can't close its ask",
    run: async (stage) => {
      if (stage.other === null) return "no second person was given";
      const path = `inbox/mail/groups/story-${stage.tag}-read-only.md`;
      await put(stage.owner, path, fence(`Read only ${stage.tag}`, [ask(Date.now() - 1_000, "marlowe", "role:pos-1", `Look only ${stage.tag}`, "Fine by you?")]));
      const shared = await stage.owner.readOnlyFor(path, stage.other.account);
      must(shared.ok, `it could not be shared: ${short(shared)}`);
      const one = await find(stage, "Look only");
      const theirs = await stage.openAs(stage.other);
      const read = await theirs.ask({ ask: "thread", thread: one.thread });
      const said = await theirs.ask({ closeAsks: { asks: [one.ask], reason: "Closing this." } });
      const app = await connect(stage.other, theirs.gateway, stage.SLUG, { name: "Their app" });
      const tool = await app.manage("asks", { op: "close", asks: [one.ask], reason: "Closing this." });
      await theirs.close();
      must(!/"closed"/.test(tool.text), `their app closed it: ${tool.text.slice(0, 200)}`);
      must(read.status === 200, `they can't read it: ${read.status}`);
      must(said.results?.every((each) => each.outcome === "refused") ?? said.status >= 400, `it was closed: ${short(said)}`);
      must(await find(stage, "Look only"), "it left the owner's Asks");
      return short(said.results?.[0]?.why ?? said.problem ?? said.error);
    },
  },
  {
    name: "Agent Mail's own address: a refresh stays, Back steps back, and a link opens only for who may see it",
    run: async (stage) => {
      const mail = await stage.again();
      const { page } = mail;
      if (!new URL(page.url()).pathname.startsWith("/mail/")) throw new stage.NotBuilt("Agent Mail has no address of its own");
      const settled = async () => {
        await mail.id("agent-mail").waitFor({ timeout: 45_000 });
        await wait(2_500);
        return { at: new URL(page.url()).pathname + new URL(page.url()).search, words: (await mail.id("agent-mail").innerText()).replace(/\s+/g, " ").slice(0, 4_000) };
      };
      const wrong = [];
      const views = {};
      const visit = async (name, act) => {
        await act();
        const before = await settled();
        views[name] = before.at;
        await page.reload({ waitUntil: "domcontentloaded" });
        const after = await settled();
        if (after.at !== before.at) wrong.push(`${name}: a refresh went from ${before.at} to ${after.at}`);
        else if (name === "a thread" && !after.words.includes(before.words.slice(-60))) wrong.push(`${name}: a refresh shows something else`);
      };
      await visit("Asks", () => mail.toAsks());
      await visit("Closed for you", () => mail.id("agent-mail-to-closed").click());
      if (stage.phone) await mail.id("agent-mail-closed-back").click().catch(() => {});
      await visit("a chat", async () => {
        await page.goto(`${stage.owner.origin}/mail/${stage.SLUG}`, { waitUntil: "domcontentloaded" });
        await settled();
        // A chat with one thread opens it by itself, so a chat with many.
        await mail.id("agent-mail-chat-pos-1--pos-2").click();
      });
      await visit("a thread", () => page.locator('[data-testid^="agent-mail-topic-"]').first().click());
      const thread = views["a thread"];
      if (thread !== views["a chat"]) {
        await page.goBack();
        if ((await settled()).at === thread) wrong.push("Back stayed on the thread");
        await page.goForward();
        if ((await settled()).at !== thread) wrong.push("Forward didn't return to the thread");
      }
      if (stage.other !== null) {
        const secret = `inbox/mail/groups/story-${stage.tag}-aaaa.md`;
        await put(stage.owner, secret, fence(`Hidden ${stage.tag}`, [ask(Date.now() - 1_000, "marlowe", "role:pos-1", `Hidden link ${stage.tag}`, "Fine?")]));
        await stage.owner.hide(secret);
        const theirs = await stage.openAs(stage.other);
        const seen = async (path) => {
          await theirs.page.goto(`${stage.owner.origin}/mail/${stage.SLUG}/${path}`, { waitUntil: "domcontentloaded" });
          await theirs.id("agent-mail").waitFor({ timeout: 45_000 });
          await wait(4_000);
          return (await theirs.id("agent-mail").innerText()).replace(/story[ -]\S+[ -](aaaa|bbbb)/gi, "NAME");
        };
        const [hidden, missing] = [await seen(secret), await seen(`inbox/mail/groups/story-${stage.tag}-bbbb.md`)];
        await theirs.close();
        if (hidden.includes("Hidden link")) wrong.push("someone who can't see the note was shown its ask");
        if (hidden !== missing) wrong.push("a held-back note and a missing one don't read the same");
      }
      must(wrong.length === 0, wrong.join("; "));
      return Object.keys(views).join(", ");
    },
  },
  {
    name: "A position that changed hands: its asks follow the new holder",
    run: async (stage) => {
      if (stage.other === null) throw new stage.NotBuilt("needs --other");
      const { chart } = jsonOf(await stage.app.manage("project_authority", { action: "chart" }), "chart");
      const about = chart.positions.find((each) => each.id === "pos-14").path;
      const { text } = await stage.owner.read(about);
      const actor = /^actor: (.*)$/m.exec(text)?.[1];
      must(actor, "the market position names no holder");
      await put(stage.owner, `inbox/mail/groups/story-${stage.tag}-hands.md`, fence(`Hands ${stage.tag}`, [ask(Date.now() - 5_000, "quill", "role:pos-14", `Who signs ${stage.tag}`, "Who signs now?")]));
      const held = async () => (await mine(stage)).some((each) => named(each).includes("Who signs"));
      must(!(await held()), "the owner has it before holding the position");
      try {
        await put(stage.owner, about, text.replace(/^actor: .*$/m, `actor: ${stage.owner.account}`));
        must(await until(held), "the new holder doesn't have it");
      } finally {
        await put(stage.owner, about, text);
      }
      must(await until(async () => !(await held())), "handed back, it stays with the last holder");
    },
  },
  {
    name: "Asks and its number agree with every thread that waits on the owner",
    run: async (stage) => {
      const { you, directs, team, first } = await stage.mail.asks();
      const all = [...you, ...directs, ...team].map((each) => each.ask);
      must(new Set(all).size === all.length, "an ask is listed twice");
      must(first.counts.you === you.length, `it counts ${first.counts.you} and lists ${you.length}`);
      const waiting = [];
      for (const { chat, last_at: last } of (await stage.mail.chats()).chats) if (last !== null) waiting.push(...(await stage.mail.threads(chat)).threads.filter((each) => each.waiting_on === "pos-1" || each.waiting_on === "@alpha"));
      const listed = new Set(you.map((each) => each.thread));
      const missing = waiting.filter((each) => !listed.has(each.thread));
      must(missing.length === 0, `${missing.length} threads say they wait on the owner and are not in Asks: ${short(missing.slice(0, 3).map((each) => each.topic))}`);
      return `${you.length} on the owner, ${directs.length} on directs, ${team.length} on the team`;
    },
  },
  {
    name: "Every direct report is listed once, with or without mail",
    run: async (stage) => {
      const chart = jsonOf(await stage.app.manage("project_authority", { action: "chart" }), "chart").chart.positions;
      const wanted = chart.filter((each) => each.parent === "pos-1").map((each) => each.title);
      // A pinned direct comes again at its own place in a later page of the read; the page draws it once.
      const { chats } = await stage.mail.chats();
      const direct = chats.filter((each, at) => each.section === "directs" && each.with.length === 1 && chats.findIndex((other) => other.chat === each.chat) === at);
      const seats = direct.filter((each) => !each.title).map((each) => each.with[0].seat);
      const missing = wanted.filter((title) => !seats.includes(title));
      const twice = seats.filter((seat, at) => seats.indexOf(seat) !== at);
      must(missing.length === 0 && twice.length === 0, `missing ${short(missing)}, twice ${short(twice)}`);
      return `${wanted.length} reports`;
    },
  },
  {
    name: "One page load takes one access token, and nothing it read failed",
    run: async (stage) => {
      const mail = await stage.again();
      await wait(3_000);
      must(mail.seen.tokens === 1, `${mail.seen.tokens} tokens for one load`);
      must(mail.seen.failed.length === 0, `reads failed: ${short(mail.seen.failed)}`);
      const held = new Set((await mail.chats()).chats.filter((each) => each.last_at !== null).map((each) => `agent-mail-chat-${each.chat}`));
      const listed = await mail.page.locator('[data-testid^="agent-mail-chat-"]').evaluateAll((rows) => rows.map((row) => row.dataset.testid));
      const chat = mail.id(listed.find((each) => held.has(each)));
      stage.times["open a chat"] = (await pressTime(mail.page, () => chat.click(), { shows: '[data-testid^="agent-mail-topic-"]' })).shown;
    },
  },
  {
    name: "Three hundred asks on one person all arrive, counted right",
    run: async (stage) => {
      const now = Date.now();
      const many = 300;
      const topicEnd = `of three hundred ${stage.tag}`;
      const topic = (n) => `Row ${n} ${topicEnd}`;
      await Promise.all(Array.from({ length: 6 }, (_, k) => put(stage.owner, `inbox/mail/groups/story-${stage.tag}-many-${k}.md`, fence(`Many ${stage.tag} ${k}`, Array.from({ length: 50 }, (__, n) => ask(now - (many - k * 50 - n) * 1_000, "marlowe", "role:pos-1", topic(k * 50 + n + 1), "Done?"))))));
      const got = await until(async () => {
        const all = await stage.mail.asks();
        return all.you.filter((each) => named(each).includes(topicEnd)).length === many ? all : null;
      }, 60_000);
      must(got, "not all 300 reached Asks");
      must(got.first.counts.you === got.you.length, `it counts ${got.first.counts.you} and lists ${got.you.length}`);
      const mail = await stage.again();
      await stage.timed("first list with 300 more asks", async () => mail.toAsks());
      const shownCount = await mail.id("agent-mail-asks").innerText();
      const ids = got.you.filter((each) => named(each).includes(topicEnd)).map((each) => each.ask);
      for (let at = 0; at < ids.length; at += 50) await mail.ask({ closeAsks: { asks: ids.slice(at, at + 50), reason: "All done." } });
      return `the key says ${shownCount.split("\n")[0]}`;
    },
  },
];
