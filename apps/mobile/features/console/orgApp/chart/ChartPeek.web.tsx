import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { useThemedStyles, type Colors, type Shadows } from "../../../design/theme";
import { leading, motion, pointerType, radii, space } from "../../../design/tokens";
import { Trend } from "../../files/folderPage/areas/Trend";
import { areaIn, metricIn } from "../model";
import { useOrg } from "../orgUi";
import { hasNumber, STANDING_WORDS, standingOf, targetSaid } from "../readingWords";

/** Between the pill and this, and this and the window's edge. */
const GAP = space.x1 + 2;
const EDGE = space.x2;

interface Over {
  readonly kind: "area" | "metric";
  readonly id: string;
  readonly element: HTMLElement;
}

/**
 * What a pill's number is, in full, while the pointer rests on it: the reading, its name, its target and how it has gone.
 * Seen only; a screen reader has all of it in the pill's own name, and a press opens the same in the panel.
 */
export function ChartPeek({ world, off }: { world: RefObject<HTMLDivElement | null>; off: boolean }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const [over, setOver] = useState<Over | null>(null);
  const card = useRef<View>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    const host = world.current;
    if (host === null) return;
    let later: ReturnType<typeof setTimeout> | undefined;
    let on: HTMLElement | null = null;
    const hide = () => {
      clearTimeout(later);
      on = null;
      setOver(null);
    };
    const move = (e: PointerEvent) => {
      const element = (e.target as Element).closest<HTMLElement>("[data-area], [data-metric]");
      if (element === on) return;
      hide();
      if (element === null || e.pointerType === "touch" || e.buttons !== 0) return;
      on = element;
      const { area, metric } = element.dataset;
      later = setTimeout(() => setOver({ kind: metric === undefined ? "area" : "metric", id: metric ?? area!, element }), motion.quickMs);
    };
    host.addEventListener("pointerover", move);
    host.addEventListener("pointerleave", hide);
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("wheel", hide, true);
    return () => {
      hide();
      host.removeEventListener("pointerover", move);
      host.removeEventListener("pointerleave", hide);
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("wheel", hide, true);
    };
  }, [world]);

  // Placed once its size is known, before the browser draws it.
  useLayoutEffect(() => {
    if (over === null || card.current === null) return setAt(null);
    const { width, height } = (card.current as unknown as HTMLElement).getBoundingClientRect();
    const pill = over.element.getBoundingClientRect();
    const above = pill.top - height - GAP;
    setAt({ left: Math.max(EDGE, Math.min(window.innerWidth - width - EDGE, pill.left + (pill.width - width) / 2)), top: above < EDGE ? pill.bottom + GAP : above });
  }, [over]);

  const metric = over === null ? undefined : over.kind === "metric" ? metricIn(ui.model, over.id)?.metric : areaIn(ui.model, over.id)?.metrics[0];
  if (over === null || off || (ui.open !== null && ui.open.id === over.id)) return null;
  const reading = metric === undefined ? null : ui.reading(metric);
  const standing = standingOf(reading);
  return createPortal(
    <View ref={card} aria-hidden style={[styles.card, at ?? styles.unplaced]} testID="org-peek">
      {metric === undefined ? (
        <Text style={styles.name}>No metric yet</Text>
      ) : (
        <>
          <Text style={styles.name}>
            {hasNumber(reading) ? <Text style={styles.value}>{`${reading!.value} `}</Text> : null}
            {metric.name}
          </Text>
          <Text style={styles.target}>
            {[metric.target === null ? targetSaid(metric) : `Target ${metric.target}${metric.proposed ? ", not agreed yet" : ""}`, standing === "free" ? "" : STANDING_WORDS[standing].toLowerCase()].filter(Boolean).join(", ")}
          </Text>
          {reading?.trend == null ? null : <View style={styles.trend}><Trend geometry={reading.trend} state={reading.state} width={150} height={34} /></View>}
        </>
      )}
    </View>,
    document.body,
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    card: { position: "fixed" as never, zIndex: 65, maxWidth: 280, pointerEvents: "none", paddingHorizontal: space.x3, paddingVertical: space.x2, borderRadius: radii.xl, backgroundColor: colors.menuSurface, boxShadow: shadows.popup },
    unplaced: { left: 0, top: 0, opacity: 0 },
    name: { fontSize: pointerType.ui, lineHeight: leading(pointerType.ui, 1.5), color: colors.text },
    value: { fontSize: pointerType.lede, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] },
    target: { fontSize: pointerType.meta, lineHeight: leading(pointerType.meta, 1.5), color: colors.muted },
    trend: { marginTop: space.x1 + 2 },
  });
