/** The pieces shared by the Areas pages. The host supplies each drawing, including the marks on the tape. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { areasType, layout, PageTitle, pointerType, space, Text, useColors } from "@context/sdk/screens";
import type { AppArea, Drawings, State } from "./contract";

export const SIDE_WIDTH = 11 * space.x6;
export const groupNames: Record<State, string> = { slipping: "Slipping", quiet: "No check-in", fine: "Doing fine" };

export function AreaBar({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  const colors = useColors();
  return (
    <View style={[styles.bar, compact ? styles.phoneBar : styles.desktopBar, { borderBottomColor: colors.line }]}>
      {children}
    </View>
  );
}

export function AreaTitle({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  return <PageTitle compact={compact} style={compact ? styles.phoneTitle : styles.title}>{children}</PageTitle>;
}

/** Keep the value and the aim together when a long aim takes a second line. */
export function AreaTape({ area, draw }: { area: AppArea; draw: Drawings }) {
  const colors = useColors();
  const { number, standing, weeks } = area;
  const previous = weeks[weeks.length - 2];
  const value = number?.value ?? (standing.state === "fine" ? "Good" : standing.quiet || "Slipping");
  const detail = number?.aim ?? (previous ? `${previous.toLowerCase()} last time` : "");
  return (
    <View style={styles.tape}>
      <draw.Tape seed={area.folder}>
        <Text style={[styles.measure, { color: colors.muted }]}>
          <Text style={[styles.value, { color: colors.text }]}>{value}</Text>
          {detail ? ` · ${detail}` : null}
        </Text>
      </draw.Tape>
    </View>
  );
}

/** The short version in a row shows only the five most recent weeks. */
export function Weeks({ area, draw, thin = false, compact = false }: {
  area: AppArea;
  draw: Drawings;
  thin?: boolean;
  compact?: boolean;
}) {
  const colors = useColors();
  const weeks = thin ? area.weeks.slice(-5) : area.weeks;
  if (!weeks.length) return null;
  return (
    <View style={styles.history}>
      <View style={styles.spread}>
        {weeks.map((week, index) => {
          const state = week === null ? "quiet" : week === "Good" ? "fine" : "slipping";
          const seed = `${area.folder}-week-${index}`;
          return <draw.Ring key={seed} seed={seed} state={state} part={state === "fine" ? 1 : state === "quiet" ? 0 : 0.5} size={thin ? space.x4 : space.x6} />;
        })}
      </View>
      {!thin && !compact ? (
        <View style={styles.spread}>
          {weeks.length > 1 ? <Text variant="meta" style={{ color: colors.muted }}>{area.weeksFrom}</Text> : null}
          <Text variant="meta" style={{ color: colors.muted }}>{area.weeksTo}</Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * A page that took the place of the control somebody pressed takes the keyboard too, once for each `step`.
 * Focus that is somewhere real already, such as the file list, stays where it is.
 */
export function useLanding(step: unknown) {
  const ref = useRef<View>(null);
  useEffect(() => {
    const page = (globalThis as { document?: { activeElement: unknown; body: unknown } }).document;
    if (!page || (page.activeElement && page.activeElement !== page.body)) return;
    const box = ref.current as unknown as { focus?: (how: object) => void; style?: { outline: string } } | null;
    // It is the page, not a control, so it gets no ring.
    if (box?.style) box.style.outline = "none";
    box?.focus?.({ preventScroll: true });
  }, [step]);
  return { ref, tabIndex: -1 as const };
}

/** A day inside a sentence: "said today", "said Monday". */
export const inWords = (day: string) => day === "Today" || day === "Yesterday" ? day.toLowerCase() : day;

/** A second press can arrive before the button draws disabled. Guard the call itself too. */
export function useSave() {
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function save(write: () => Promise<string | null>): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true;
    setSaving(true);
    setProblem(null);
    try {
      const refusal = await write();
      setProblem(refusal);
      return refusal === null;
    } catch {
      setProblem("That didn’t save. Try again.");
      return false;
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }
  return { saving, problem, setProblem, save };
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: layout.phoneTopBar },
  desktopBar: { paddingLeft: layout.notePadX, paddingRight: space.x5, borderBottomWidth: StyleSheet.hairlineWidth },
  phoneBar: { paddingHorizontal: space.x4 },
  title: { fontSize: (pointerType.title + pointerType.noteTitle) / 2, lineHeight: space.x8 + space.x2, flexShrink: 1 },
  phoneTitle: { flexShrink: 1 },
  tape: { alignSelf: "flex-start", maxWidth: "100%" },
  measure: { fontSize: areasType.value, lineHeight: space.x5, flexShrink: 1 },
  value: { fontSize: areasType.value, fontWeight: "600" },
  history: { gap: space.x3 },
  spread: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" },
});
