/**
 * @jest-environment jsdom
 */

/**
 * Every other place that says who wrote or did something follows #280's rule (Seyi, 2026-12-05): a bot is its own name
 * and picture, an unbound connection is its person ("@nora" with their face), and never an app's name (Claude, Cursor,
 * Codex, ChatGPT) or a robot. `docs/decisions/app-and-console/agent-identity.md`.
 *
 * ## Sabotage record (each applied, run, the named case seen failing, reverted)
 *
 *   `isAppName` always false                                    → "an old comment signed with an app's name reads 'An agent'"
 *   `readerOf` naming `${read.name}'s ${client}` again          → "a receipt names the bot, else the person"
 *   `drawFace` drawing the robot for an agent again             → "the map draws a bot by its logo or the faceless mark, a person by their face"
 *   `hubFrom` matching agents against client names again        → "the map hub lists who is at work, never the app"
 *   `activityActor` naming the client id again                  → "the activity trail names the bot, else the person, never a client id"
 *   `helperWords` returning "Claude via Grok Bot" again         → "a helper shows as its bot"
 *   `appWords` naming the app again                             → "a mail line's subtitle names whose connection wrote it"
 *   `folderHead.actorOf` naming `via` again                     → "a folder's faces: an unbound connection is '@ada (unbound)'"
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { authorShown } from "../features/console/files/comments/dom";
import { agentShown, clearBots, isAppName, setBots } from "../features/console/faces/botIdentity";
import { helperWords } from "../features/console/faces/helperName";
import { readerOf, type MailRead } from "../../../packages/mail/screens/page/receipts";
import { appWords, senderWords } from "../../../packages/mail/screens/page/MailMessage";
import { nameOf } from "../../../packages/mail/screens/page/model";
import { hubFrom } from "../features/console/map/live/mapHub";
import { drawFace, DEFAULT_LOOK, type Style } from "../features/console/map/live/engine/draw/primitives";
import { activityActor } from "../features/console/advanced/auditActivity";
import { auditActorLabel, type ConsoleAuditEvent } from "../features/console/advanced/advanced";
import { folderActivity } from "../features/console/home/folderHead";
import { helpersOf } from "../features/console/files/folderPage/bots/botHelpers";

const LOGO = "data:image/png;base64,AAAA";

afterEach(() => clearBots());

const withFinance = () => setBots([{ name: "Finance", keys: ["finance", "Finance"], src: LOGO }]);

describe("comments", () => {
  test("an old comment signed with an app's name reads 'An agent'; people, bots and Tex are as signed", () => {
    expect(authorShown("Cursor")).toBe("An agent");
    expect(authorShown("Claude Code")).toBe("An agent");
    expect(authorShown("@nora")).toBe("@nora");
    expect(authorShown("Tex")).toBe("Tex");
    expect(authorShown("Steve Jobs")).toBe("Steve Jobs");
    // A bot named like an app is its own name.
    setBots([{ name: "Codex", keys: ["codex"], src: null }]);
    expect(authorShown("Codex")).toBe("Codex");
  });

  test("app names are recognised, bots and people are not", () => {
    for (const app of ["Claude", "claude-code", "Cursor", "Grok Build", "Codex CLI", "ChatGPT", "VS Code", "Gemini CLI", "@nora's agent"]) expect(isAppName(app)).toBe(true);
    for (const who of ["Finance", "Grok Bot", "@nora", "Tex", "Claude via Grok Bot"]) expect(isAppName(who)).toBe(false);
    expect(agentShown("Cursor")).toEqual({ kind: "bot", bot: { name: "An agent", src: null } });
  });
});

describe("mail", () => {
  const read = (overrides: Partial<MailRead>): MailRead => ({ name: "@nora", by: "ai", clientName: "Cursor", at: "2026-12-05T10:00:00.000Z", ...overrides });

  // Seyi, 2026-12-05: an AI bound as no bot is "@nora (unbound)", never the app and never the person's plain handle.
  // Sabotage: returning read.name as the label again fails this.
  test("a receipt names the bot, else '@nora (unbound)', never '@nora's Cursor' or plain '@nora'", () => {
    expect(readerOf(read({}), []).label).toBe("@nora (unbound)");
    expect(readerOf(read({}), []).face).toEqual({ name: "@nora", app: null });
    expect(readerOf(read({}), []).unbound).toBe("@nora");
    // A person's own read is the person.
    expect(readerOf(read({ by: "person", clientName: null }), []).label).toBe("@nora");
    expect(readerOf(read({ by: "person", clientName: null }), []).unbound).toBeUndefined();
    // A bound bot reads under its own name.
    expect(readerOf(read({ clientName: "Finance" }), []).label).toBe("Finance");
    // The directory by the gateway's key.
    withFinance();
    expect(readerOf(read({ clientName: "Cursor", bot: "finance" }), []).label).toBe("Finance");
    expect(readerOf(read({ name: null }), []).label).toBe("An agent");
  });

  test("a mail line's subtitle names whose connection wrote it, never the app", () => {
    expect(appWords("Cursor · @nora")).toBe("@nora");
    expect(appWords("Claude Code")).toBeNull();
    expect(senderWords("cursor", "Cursor · @nora")).toBe("@nora");
    expect(senderWords("finance", "Cursor · @nora")).toBe("Finance");
  });

  test("a helper shows as its bot, never 'Claude via Grok Bot'", () => {
    expect(helperWords("claude-via-grok-bot-a3f1")).toBe("Grok Bot");
    expect(helperWords("Claude via Grok Bot")).toBe("Grok Bot");
    expect(helperWords("claude-via-grok-bot-a3f1", "Grok Bot")).toBe("Grok Bot");
    expect(nameOf("claude-via-grok-bot-a3f1")).toBe("Grok Bot");
    const notes = [{ path: "bots/grok-bot/helpers/2026-12-05-fix.md", properties: { kind: "helper", helper: "Claude", task: "Fix search", status: "working" }, heading: null }];
    const [helper] = helpersOf({ name: "Grok Bot", card: { path: "bots/grok-bot/about.md" } }, notes as never, Date.parse("2026-12-05T10:00:00Z"));
    expect(helper?.name).toBe("Grok Bot");
  });
});

/** A 2D context that records what was drawn: images, text, and whether a robot's eyes (small arcs) were drawn. */
function recordingCtx(): { ctx: CanvasRenderingContext2D; images: unknown[]; texts: string[] } {
  const images: unknown[] = [];
  const texts: string[] = [];
  const noop = () => {};
  const ctx = new Proxy(
    {
      drawImage: (img: unknown) => images.push(img),
      fillText: (text: string) => texts.push(text),
      measureText: (text: string) => ({ width: text.length * 6 }),
    } as Record<string, unknown>,
    { get: (target, key) => (key in target ? target[key as string] : noop), set: () => true },
  );
  return { ctx: ctx as unknown as CanvasRenderingContext2D, images, texts };
}

const palette = new Proxy({ agent: new Proxy({}, { get: () => "#123456" }) } as Record<string, unknown>, { get: (target, key) => (key in target ? target[key as string] : "#000000") });

describe("the live map", () => {
  test("the map draws a bot by its logo or the faceless mark, a person by their face", () => {
    const picture = { picture: true };
    const asked: Array<{ kind: string; name: string }> = [];
    const style: Style = { palette: palette as never, font: "sans-serif", look: DEFAULT_LOOK, faceFor: (who) => (asked.push({ kind: who.kind, name: who.name }), who.kind === "agent" && who.name === "Finance" ? (picture as never) : null) };
    // A bot with a logo: the logo.
    const one = recordingCtx();
    drawFace(one.ctx, { id: "a:1", kind: "agent", name: "Finance", bot: "finance" }, 0, 0, 1, style);
    expect(one.images).toEqual([picture]);
    // A bot with none: its initial.
    const two = recordingCtx();
    drawFace(two.ctx, { id: "a:2", kind: "agent", name: "Billy" }, 0, 0, 1, style);
    expect(two.texts.some((text) => text.includes("B"))).toBe(false); // never a letter tile (UI guide 3)
    // An unbound connection, and an older gateway's possessive: the person's own face.
    asked.length = 0;
    drawFace(recordingCtx().ctx, { id: "a:3", kind: "agent", name: "@nora's Cursor" }, 0, 0, 1, style);
    expect(asked).toEqual([{ kind: "person", name: "@nora" }]);
    // An app's name alone: the faceless mark, never a letter and never the app's.
    const four = recordingCtx();
    drawFace(four.ctx, { id: "a:4", kind: "agent", name: "Claude" }, 0, 0, 1, style);
    expect(four.texts.some((text) => text.includes("A"))).toBe(false);
    expect(four.texts.some((text) => text.includes("C"))).toBe(false);
  });

  test("the map hub lists who is at work, never the app", () => {
    const hub = hubFrom({
      contexts: [{ id: "ws-a", slug: "nora" }, { id: "ws-b", slug: "supa" }],
      members: new Map(),
      working: [
        { name: "Finance", bot: "finance", workspaceId: "ws-b" },
        { name: "Finance", bot: "finance", workspaceId: "ws-a" },
        { name: "@nora", workspaceId: "ws-a" },
        { name: "@nora's Context (this app)", workspaceId: "ws-a" },
        { name: "Elsewhere", workspaceId: "ws-unknown" },
      ],
    });
    expect(hub.agents).toEqual([
      { id: "agent:finance", name: "Finance", bot: "finance", workspaceIds: ["ws-b", "ws-a"] },
      { id: "agent:@nora", name: "@nora", workspaceIds: ["ws-a"] },
    ]);
  });
});

describe("Settings, Activity", () => {
  const event = (overrides: Partial<ConsoleAuditEvent>): ConsoleAuditEvent => ({ eventId: "e", action: "file.write", paths: [], at: 0, ...overrides });

  test("the activity trail names the bot, else the person, never a client id", () => {
    const names = new Map([["u1", "Nora"]]);
    expect(activityActor(event({ actorUserId: "u1", actorClientId: "mcp_client_cursor", actorBot: "Finance" }), names)).toEqual({ name: "Finance", isAgent: true });
    expect(activityActor(event({ actorUserId: "u1", actorClientId: "mcp_client_cursor" }), names)).toEqual({ name: "Nora", isAgent: false });
    expect(activityActor(event({ actorClientId: "mcp_client_cursor" }), names)).toEqual({ name: "An agent", isAgent: true });
    expect(activityActor(event({ actorClientId: "context_texts" }), names)).toEqual({ name: "Tex", isAgent: true });
    expect(auditActorLabel(event({ actorClientId: "mcp_client_cursor" }))).toBe("An agent");
    expect(auditActorLabel(event({ actorClientId: "mcp_client_cursor", actorBot: "Finance" }))).toBe("Finance");
  });
});

describe("a folder's faces", () => {
  // Seyi, 2026-12-05: "I'm not an agent". Sabotage: an unbound connection drawn as `person:@ada` again fails this.
  test("a folder's faces: an unbound connection is '@ada (unbound)', a bot its own, Tex its name", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    const entry = (overrides: Record<string, unknown>) => ({ at: "2026-12-05T11:00:00.000Z", kind: "revised", paths: ["clients/acme/brief.md"], n: 1, vis: "team", by: "@ada", via: null, note: null, ...overrides });
    const view = folderActivity([entry({ via: "Cursor" }), entry({ at: "2026-12-05T10:00:00.000Z", via: "Tex" })] as never, "clients", now);
    expect(view.actors).toEqual([
      { key: "unbound:@ada", name: "@ada (unbound)", agent: true },
      { key: "agent:tex", name: "Tex", agent: true },
    ]);
    expect(view.latest?.text).toBe("@ada (unbound) changed brief");
  });
});
