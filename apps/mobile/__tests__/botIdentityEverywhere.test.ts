/**
 * @jest-environment jsdom
 */

/**
 * Every other place that says who wrote or did something follows #280's rule (Seyi, 2026-12-05): a bot is its own name
 * and picture, an unbound connection is its person ("@seyi" with their face), and never an app's name (Claude, Cursor,
 * Codex, ChatGPT) or a robot. `docs/decisions/app-and-console/agent-identity.md`.
 *
 * ## Sabotage record (each applied, run, the named case seen failing, reverted)
 *
 *   `isAppName` always false                                    → "an old comment signed with an app's name reads 'An agent'"
 *   `readerOf` naming `${read.name}'s ${client}` again          → "a receipt names the bot, else the person"
 *   `drawFace` drawing the robot for an agent again             → "the map draws a bot by its logo or initial, a person by their face"
 *   `hubFrom` matching agents against client names again        → "the map hub lists who is at work, never the app"
 *   `activityActor` naming the client id again                  → "the activity trail names the bot, else the person, never a client id"
 *   `helperWords` returning "Claude via Grok Bot" again         → "a helper shows as its bot"
 *   `appWords` naming the app again                             → "a mail line's subtitle names whose connection wrote it"
 *   `folderHead.actorOf` naming `via` again                     → "a folder's faces: an unbound connection is its person"
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { authorShown } from "../features/console/files/comments/dom";
import { agentShown, clearBots, isAppName, setBots } from "../features/console/faces/botIdentity";
import { helperWords } from "../features/console/faces/helperName";
import { readerOf, type MailRead } from "../features/console/mailPage/receipts";
import { appWords, senderWords } from "../features/console/mailPage/MailMessage";
import { nameOf } from "../features/console/mailPage/model";
import { hubFrom } from "../features/console/map/live/mapHub";
import { drawFace, DEFAULT_LOOK, type Style } from "../features/console/map/live/engine/draw/primitives";
import { activityActor } from "../features/console/advanced/auditActivity";
import { auditActorLabel, type ConsoleAuditEvent } from "../features/console/advanced/advanced";
import { folderActivity } from "../features/console/home/folderHead";
import { helpersOf } from "../features/console/files/folderPage/areas/botHelpers";

const LOGO = "data:image/png;base64,AAAA";

afterEach(() => clearBots());

const withFinance = () => setBots([{ name: "Finance", keys: ["finance", "Finance"], src: LOGO }]);

describe("comments", () => {
  test("an old comment signed with an app's name reads 'An agent'; people, bots and Tex are as signed", () => {
    expect(authorShown("Cursor")).toBe("An agent");
    expect(authorShown("Claude Code")).toBe("An agent");
    expect(authorShown("@seyi")).toBe("@seyi");
    expect(authorShown("Tex")).toBe("Tex");
    expect(authorShown("Steve Jobs")).toBe("Steve Jobs");
    // A bot named like an app is its own name.
    setBots([{ name: "Codex", keys: ["codex"], src: null }]);
    expect(authorShown("Codex")).toBe("Codex");
  });

  test("app names are recognised, bots and people are not", () => {
    for (const app of ["Claude", "claude-code", "Cursor", "Codex CLI", "ChatGPT", "VS Code", "Gemini CLI", "@seyi's agent"]) expect(isAppName(app)).toBe(true);
    for (const who of ["Finance", "Grok Bot", "@seyi", "Tex", "Claude via Grok Bot"]) expect(isAppName(who)).toBe(false);
    expect(agentShown("Cursor")).toEqual({ kind: "bot", bot: { name: "An agent", src: null } });
  });
});

describe("mail", () => {
  const read = (overrides: Partial<MailRead>): MailRead => ({ name: "@seyi", by: "ai", clientName: "Cursor", at: "2026-12-05T10:00:00.000Z", ...overrides });

  test("a receipt names the bot, else the person, never '@seyi's Cursor'", () => {
    expect(readerOf(read({}), []).label).toBe("@seyi");
    expect(readerOf(read({}), []).face).toEqual({ name: "@seyi", app: null });
    // A bound bot reads under its own name.
    expect(readerOf(read({ clientName: "Finance" }), []).label).toBe("Finance");
    // The directory by the gateway's key.
    withFinance();
    expect(readerOf(read({ clientName: "Cursor", bot: "finance" }), []).label).toBe("Finance");
    expect(readerOf(read({ name: null }), []).label).toBe("An agent");
  });

  test("a mail line's subtitle names whose connection wrote it, never the app", () => {
    expect(appWords("Cursor · @seyi")).toBe("@seyi");
    expect(appWords("Claude Code")).toBeNull();
    expect(senderWords("cursor", "Cursor · @seyi")).toBe("@seyi");
    expect(senderWords("finance", "Cursor · @seyi")).toBe("Finance");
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
  test("the map draws a bot by its logo or initial, a person by their face", () => {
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
    expect(two.texts.some((text) => text.includes("B"))).toBe(true);
    // An unbound connection, and an older gateway's possessive: the person's own face.
    asked.length = 0;
    drawFace(recordingCtx().ctx, { id: "a:3", kind: "agent", name: "@seyi's Cursor" }, 0, 0, 1, style);
    expect(asked).toEqual([{ kind: "person", name: "@seyi" }]);
    // An app's name alone: "An agent"'s initial, never the app's.
    const four = recordingCtx();
    drawFace(four.ctx, { id: "a:4", kind: "agent", name: "Claude" }, 0, 0, 1, style);
    expect(four.texts.some((text) => text.includes("A"))).toBe(true);
    expect(four.texts.some((text) => text.includes("C"))).toBe(false);
  });

  test("the map hub lists who is at work, never the app", () => {
    const hub = hubFrom({
      contexts: [{ id: "ws-a", slug: "seyi" }, { id: "ws-b", slug: "supa" }],
      members: new Map(),
      working: [
        { name: "Finance", bot: "finance", workspaceId: "ws-b" },
        { name: "Finance", bot: "finance", workspaceId: "ws-a" },
        { name: "@seyi", workspaceId: "ws-a" },
        { name: "@seyi's Context (this app)", workspaceId: "ws-a" },
        { name: "Elsewhere", workspaceId: "ws-unknown" },
      ],
    });
    expect(hub.agents).toEqual([
      { id: "agent:finance", name: "Finance", bot: "finance", workspaceIds: ["ws-b", "ws-a"] },
      // An agent on @seyi's grant with no bot: one agent, keyed and drawn "@seyi (unbound)" (Seyi, 2026-12-05).
      { id: "agent:@seyi (unbound)", name: "@seyi", workspaceIds: ["ws-a"] },
    ]);
  });
});

describe("Settings, Activity", () => {
  const event = (overrides: Partial<ConsoleAuditEvent>): ConsoleAuditEvent => ({ eventId: "e", action: "file.write", paths: [], at: 0, ...overrides });

  test("the activity trail names the bot, else the person, never a client id", () => {
    const names = new Map([["u1", "Seyi"]]);
    expect(activityActor(event({ actorUserId: "u1", actorClientId: "mcp_client_cursor", actorBot: "Finance" }), names)).toEqual({ name: "Finance", isAgent: true });
    expect(activityActor(event({ actorUserId: "u1", actorClientId: "mcp_client_cursor" }), names)).toEqual({ name: "Seyi", isAgent: false });
    expect(activityActor(event({ actorClientId: "mcp_client_cursor" }), names)).toEqual({ name: "An agent", isAgent: true });
    expect(activityActor(event({ actorClientId: "context_texts" }), names)).toEqual({ name: "Tex", isAgent: true });
    expect(auditActorLabel(event({ actorClientId: "mcp_client_cursor" }))).toBe("An agent");
    expect(auditActorLabel(event({ actorClientId: "mcp_client_cursor", actorBot: "Finance" }))).toBe("Finance");
  });
});

describe("a folder's faces", () => {
  test("a folder's faces: an unbound connection is its person, a bot its own, Tex its name", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    const entry = (overrides: Record<string, unknown>) => ({ at: "2026-12-05T11:00:00.000Z", kind: "revised", paths: ["clients/acme/brief.md"], n: 1, vis: "team", by: "@ada", via: null, note: null, ...overrides });
    const view = folderActivity([entry({ via: "Cursor" }), entry({ at: "2026-12-05T10:00:00.000Z", via: "Tex" })] as never, "clients", now);
    expect(view.actors).toEqual([
      { key: "person:@ada", name: "@ada", agent: false },
      { key: "agent:tex", name: "Tex", agent: true },
    ]);
  });
});
