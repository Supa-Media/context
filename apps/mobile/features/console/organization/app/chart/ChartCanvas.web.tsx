import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { View } from "react-native";
import { useColors } from "../../../../design/theme";
import { radii, space } from "../../../../design/tokens";
import { areaIn, metricIn, seatIn, type OrgModel } from "../model";
import { FootFade } from "../../../phoneShell/PageFades";
import { useOrg } from "../orgUi";
import { usePhoneFoot } from "../phone/usePhoneFoot";
import { ChartCardView, type Hauled } from "./ChartCards";
import { ChartKey } from "./ChartKey";
import { ChartLines } from "./ChartLines";
import { ChartPeek } from "./ChartPeek.web";
import { ChartTools } from "./ChartTools";
import { canLift, dropOf } from "./drops";
import type { ChartCard } from "./forest";
import { PANEL, PHONE_TOOLS } from "./sizes";
import { openOn, useStill } from "./still";
import { usePaper } from "./usePaper.web";
import { usePlan } from "./usePlan";
import { usePointer } from "./usePointer.web";
import type { Size } from "./view";

/** A window being dragged to another size is laid out once it rests. */
const RESTS_MS = 60;
/** With less room than this beside the zoom buttons, what the drawings mean is left out. */
const KEY_NEEDS = 620;
/** Two presses further apart than this, in time or on the screen, are two presses. */
const DOUBLE_MS = 600;
const DOUBLE_PX = 8;
const PRESSES = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"] as const;

/**
 * The chart in a browser, a computer's or a phone's: paper that is dragged, scrolled and zoomed, with the cards on it. Cards, areas and metrics are
 * carried from one place to another by whoever may edit; everything a drag does is in the menus too.
 */
export function ChartCanvas() {
  const ui = useOrg();
  const colors = useColors();
  const still = useStill(ui);
  const now = useRef(ui);
  now.current = ui;
  const phoneFoot = usePhoneFoot();
  const { box, wide, measure } = useRoom(ui.open !== null && !ui.compact, ui.compact ? phoneFoot + PHONE_TOOLS : undefined);
  const made = usePlan(box);
  const plan = made?.plan ?? null;
  const held = useRef(false);
  const { paper, world, view, move, zoom, fit, settle, press: pressOn, onFocus } = usePaper(plan, box, held);
  const name = ui.workspace.name;
  const hauled = usePointer({
    paper,
    view,
    move,
    canLift: (each) => ui.canEdit && !(each.kind === "seat" && each.id === ui.team?.id) && canLift(ui.model, each, name),
    canDrop: (each, onto) => dropOf(ui.model, each, onto, name) !== null,
    drop: (each, onto) => {
      const to = dropOf(ui.model, each, onto, name);
      if (to !== null) ui.edit(to.edit, to.said);
    },
    openRest: ui.toggleRest,
    ground: colors.cardSurface,
  });
  const carrying = hauled !== null;
  held.current = carrying;
  useEffect(() => {
    if (!carrying) return;
    pressOn(null);
    return settle;
  }, [carrying, settle, pressOn]);

  /*
    Two presses rename it there. The panel can slide in under the second, so the first says which card it was on, and the
    second is kept from whatever the panel put there: a double press on a card at the right pressed "Only this team".
  */
  const pressed = useRef({ id: "", at: 0 });
  const spot = useRef({ x: 0, y: 0, at: 0 });
  const press = useCallback((id: string) => {
    pressed.current = { id, at: Date.now() };
    now.current.openPanel({ kind: "seat", id });
  }, []);
  useEffect(() => {
    const twice = () => {
      const { id, at } = pressed.current;
      if (Date.now() - at < DOUBLE_MS && now.current.canEdit && !now.current.compact && seatIn(now.current.model, id)?.writable === true) now.current.setNaming(id);
      pressed.current = { id: "", at: 0 };
    };
    const second = (e: globalThis.MouseEvent) => {
      const { x, y, at } = spot.current;
      if (now.current.compact || Date.now() - at >= DOUBLE_MS || Math.hypot(e.clientX - x, e.clientY - y) > DOUBLE_PX) return;
      if (paper.current === null || paper.current.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "click") twice();
    };
    for (const type of PRESSES) window.addEventListener(type, second, true);
    window.addEventListener("dblclick", twice);
    return () => {
      for (const type of PRESSES) window.removeEventListener(type, second, true);
      window.removeEventListener("dblclick", twice);
    };
  }, [paper]);

  const hold = useCallback(
    (node: HTMLDivElement | null) => {
      paper.current = node;
      measure(node);
    },
    [paper, measure],
  );

  // Clear of a phone's bar of tabs, which floats over the paper.
  const up = ui.compact ? { bottom: phoneFoot } : null;
  const menu = (e: MouseEvent) => {
    const at = (e.target as Element).closest<HTMLElement>("[data-metric], [data-area], [data-seat]");
    if (at === null || !ui.canEdit) return;
    e.preventDefault();
    const { metric, area, seat } = at.dataset;
    const point = { x: e.clientX, y: e.clientY };
    if (metric !== undefined) ui.askMenu({ kind: "metric", id: metric }, point);
    else if (area !== undefined) ui.askMenu({ kind: "area", id: area }, point);
    else ui.askMenu({ kind: "seat", id: seat! }, point);
  };

  return (
    <div
      ref={hold}
      role="region"
      aria-label="Organization chart"
      style={sheet}
      onContextMenu={menu}
      onFocus={onFocus}
      onPointerDownCapture={(e) => {
        spot.current = { x: e.clientX, y: e.clientY, at: Date.now() };
        pressOn(e.target);
      }}
      data-testid="org-chart"
    >
      <div ref={world} style={{ ...paperStyle, width: plan?.w ?? 0, height: plan?.h ?? 0 }} data-testid="org-world">
        {made === null ? null : (
          <>
            <div data-lines=""><ChartLines plan={made.plan} /></div>
            {made.plan.nodes.map((node) => (
              <ChartCardView
                key={node.key}
                node={node}
                rows={made.rowsOf(node.key)}
                hauled={concerns(hauled, node.card, ui.model)}
                onPressSeat={press}
                still={still}
                open={openOn(ui, node.card)}
                naming={node.key === `seat:${ui.naming}` ? ui.naming : null}
              />
            ))}
          </>
        )}
      </div>
      {ui.compact ? <FootFade over={PHONE_TOOLS} /> : null}
      {ui.show.areas ? (
        <div data-still="tools" style={{ ...corner, ...up, left: space.x4, background: ui.compact ? colors.ground : colors.noteSheet, borderRadius: radii.xs }}>
          <ChartKey meanings={ui.compact || wide >= KEY_NEEDS} touch={ui.compact} />
        </div>
      ) : null}
      <div data-still="tools" style={{ ...corner, ...up, right: space.x4 }}>
        <View><ChartTools zoom={zoom} fit={fit} touch={ui.compact} /></View>
      </div>
      <ChartPeek world={world} off={carrying} />
    </div>
  );
}

/** Only the cards something is carried from or over draw again as it moves. */
function concerns(hauled: Hauled | null, card: ChartCard, model: OrgModel): Hauled | null {
  if (hauled === null || card.kind === "rest") return null;
  const seatOf = (kind: Hauled["kind"], id: string): string | null => (kind === "seat" ? id : ((kind === "area" ? areaIn(model, id) : metricIn(model, id)?.area)?.seat ?? null));
  const own = card.kind === "seat" ? card.id : null;
  const over = hauled.over !== null && seatOf(hauled.kind === "metric" ? "area" : "seat", hauled.over) === own;
  return over || seatOf(hauled.kind, hauled.id) === own ? hauled : null;
}

/**
 * The room the chart has, and the room it would have with no panel open. The chart is laid out for the second, so opening
 * the panel covers part of it and moves nothing.
 */
function useRoom(open: boolean, foot: number | undefined): { box: Size | null; wide: number; measure: (node: HTMLElement | null) => void } {
  const [size, setBox] = useState<Size | null>(null);
  const box = useMemo(() => (size === null || foot === undefined ? size : { ...size, foot }), [size, foot]);
  const [wide, setWide] = useState(0);
  const isOpen = useRef(open);
  isOpen.current = open;
  const stop = useRef<(() => void) | null>(null);
  const measure = useCallback((node: HTMLElement | null) => {
    if (node === null) {
      stop.current?.();
      stop.current = null;
      return;
    }
    if (stop.current !== null) return;
    let [window_, height] = [0, 0];
    const read = () => {
      const size = { width: node.clientWidth, height: node.clientHeight };
      if (size.width === 0 || size.height === 0) return;
      setWide(size.width);
      const resized = window_ !== window.innerWidth || height !== size.height;
      if (isOpen.current && !resized) return;
      [window_, height] = [window.innerWidth, size.height];
      const full = { width: size.width + (isOpen.current ? PANEL : 0), height: size.height };
      setBox((was) => (was !== null && Math.abs(was.width - full.width) < 2 && Math.abs(was.height - full.height) < 2 ? was : full));
    };
    read();
    let later: ReturnType<typeof setTimeout> | undefined;
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      clearTimeout(later);
      later = setTimeout(read, RESTS_MS);
    });
    watch?.observe(node);
    stop.current = () => {
      clearTimeout(later);
      watch?.disconnect();
    };
  }, []);
  return { box, wide, measure };
}

const sheet: CSSProperties = { position: "relative", flex: 1, minHeight: 0, overflow: "hidden", touchAction: "none", cursor: "grab", userSelect: "none", WebkitUserSelect: "none" };
const paperStyle: CSSProperties = { position: "absolute", left: 0, top: 0, transformOrigin: "0 0" };
const corner: CSSProperties = { position: "absolute", bottom: space.x4, cursor: "default", display: "flex" };
