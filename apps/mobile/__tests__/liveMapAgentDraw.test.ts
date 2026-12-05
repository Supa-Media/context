/**
 * THE CANVAS DRAWS EACH AGENT AS WHO IT IS (Seyi, 2026-12-05, replacing the
 * owner's robot tinted by which AI it is, 2026-10-09).
 *
 * A bot is its own logo, or its initial on a tile in its own colour (by its
 * name, `botTint`); an unbound connection is its person's face; the texting
 * assistant is a round teal badge. Never a robot, and never a tint chosen by
 * the app. Driven on the fake canvas through the public engine, so what is
 * asserted is what is painted.
 *
 * ## Sabotage record
 *
 *   `drawFace` tinting by `agentPaint` again                     "a bot is its initial on its own colour" fails
 *   `drawFace` drawing an unbound connection as a tile again     "an unbound connection is its person's face" fails
 *   engine ignores the texting assistant's badge                 "the texting assistant is teal" fails
 */
import { describe, expect, test } from "@jest/globals";
import { createMapEngine, type MapData } from "../features/console/map/live/engine";
import type { MapActor } from "../features/console/map/live/engine/timeline";
import { botTint, DEFAULT_LOOK } from "../features/console/map/live/engine/draw/primitives";
import { WHO, ev, fakeCanvas, para, palette } from "./liveMapFixture";

const NOW = Date.UTC(2026, 9, 9, 12, 0, 0);
const ws = para("ws-a", "Personal", 12);
const plan = ws.nodes.find((n) => n.path.startsWith("1-projects/launch/"))!.path;
const inbox = ws.nodes.filter((n) => n.path.startsWith("0-inbox/")).map((n) => n.path);

const agent = (id: string, name: string, path: string): MapActor => ({
  id,
  kind: "agent",
  name,
  path,
  doing: "read",
  at: NOW,
  reads: [],
  workspaceId: "ws-a",
});
const finance = agent("a:finance", "Finance", plan);
const texting = agent("a:texts", "@seyi's Texts (iMessage)", inbox[1]!);
const cursor = agent("a:cursor", "@maya's Cursor", inbox[4]!);
const claude = agent("a:claude", "Claude", inbox[6]!);
const maya: MapActor = { ...WHO.maya, path: inbox[3]!, doing: "read", at: NOW, workspaceId: "ws-a" };

function drawn(actors: MapActor[]) {
  const canvas = fakeCanvas(1000, 700);
  const engine = createMapEngine(canvas, {
    now: () => NOW,
    requestFrame: () => 1,
    cancelFrame: () => {},
    reducedMotion: true,
    onFollow: () => {},
  });
  engine.resize(1000, 700, 1);
  const data: MapData = {
    graphs: [ws],
    actors,
    events: [ev.read(NOW - 5_000, "ws-a", plan)],
    scope: { kind: "one", workspaceId: "ws-a" },
    view: "map",
    clock: { kind: "live" },
    palette,
    selfId: null,
  };
  engine.setData(data);
  canvas.ctx.calls.length = 0;
  engine.renderAt(NOW);
  const fills = canvas.ctx.calls.filter((c) => c.op === "fill").map((c) => c.fillStyle);
  const texts = canvas.ctx.calls.filter((c) => c.op === "fillText").map((c) => String(c.args[0]).replace(/[\u2066-\u2069]/g, ""));
  engine.destroy();
  return { fills, texts };
}

describe("the canvas draws each agent as who it is", () => {
  const style = { palette, font: "", faceFor: null, look: DEFAULT_LOOK };

  test("a bot is its initial on its own colour, never an app's tint", () => {
    const { fills, texts } = drawn([finance]);
    expect(fills).toContain(botTint("Finance", style));
    expect(texts).toContain("F");
    for (const tint of [palette.agent.agentClaude, palette.agent.agentCodex, palette.agent.agentChatgpt]) expect(fills).not.toContain(tint);
  });

  test("an app's name alone is 'An agent', never the app's colour", () => {
    const { fills, texts } = drawn([claude]);
    expect(fills).not.toContain(palette.agent.agentClaude);
    expect(texts).toContain("A");
  });

  test("an unbound connection is its person's face", () => {
    const { fills } = drawn([cursor]);
    expect(fills).toContain(palette.faceGround);
  });

  test("the texting assistant is the teal badge, not a robot tile", () => {
    const { fills } = drawn([texting]);
    expect(fills).toContain(palette.agent.agentContext);
    expect(fills).not.toContain(palette.agent.agentClaude);
  });

  test("a person is still drawn with the faces' ground, not an AI's tint", () => {
    const { fills } = drawn([maya]);
    expect(fills).toContain(palette.faceGround);
    for (const tint of [palette.agent.agentClaude, palette.agent.agentCodex, palette.agent.agentContext]) {
      expect(fills).not.toContain(tint);
    }
  });
});
