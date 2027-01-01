import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { PressRow } from "../../../../design/components/PressRow";
import { useSharedReducedMotion } from "../../../../design/components/Reveal";
import { useColors, useThemedStyles } from "../../../../design/theme";
import { space } from "../../../../design/tokens";
import { AreaPill } from "../AreaPill";
import { areaName, areasRunBy, loads, usualLoad } from "../model";
import { useOrg } from "../orgUi";
import { usePhoneFoot } from "../phone/usePhoneFoot";
import { readingLabel } from "../readingWords";
import { DESK_MIDDLE, OfficeDesk } from "./OfficeDesk";
import { Plant, RoomHead, Walls } from "./OfficeFloor";
import { OfficeMail } from "./OfficeMail";
import { HALL, planColumn, planFloor, type FloorPlan, type PlacedDesk } from "./floorPlan";
import { OfficeReplay } from "./OfficeReplay";
import { useFlights, useLiveMail, useReplay } from "./officeTime";
import { deskOf, roomsOf } from "./rooms";

/** Between the floor and the page's edges. */
const EDGE = space.x6;
const PHONE_EDGE = space.x4;

/**
 * The office: the picked team as a flat floor plan. Each team below it has a room, everyone has one desk with what waits
 * on them piled on it, and whoever has nothing waiting and is not at work is on a break. On a phone the rooms are lists, one under another.
 */
export function OrgOffice() {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const still = useSharedReducedMotion();
  const { model, team, everyone, compact } = ui;
  const flying = !compact && !still;
  const { flights, send, clear } = useFlights();
  const seated = useRef<ReadonlyMap<string, string>>(new Map());
  const replay = useReplay(ui.replay, seated.current, send, clear);
  // A day played again is drawn from its own counts once it is here; everything around the office stays today's.
  const then = replay.snapshot;
  const past = then !== null;
  const load = useMemo(() => (past ? loads(then) : ui.load), [past, then, ui.load]);
  const usual = useMemo(() => (past ? usualLoad(load) : ui.usual), [past, load, ui.usual]);
  const [page, setPage] = useState<{ width: number; height: number } | null>(null);
  // Replay's strip is taller than Live's, and the floor stays as it was laid out, so the same desks are where they were.
  const tall = useRef({ width: 0, height: 0 });
  if (page !== null && (!replay.on || tall.current.width !== page.width)) tall.current = page;
  const height = tall.current.height;
  // A phone's bar of tabs floats over the end of the page: the last row, or the bar that says Live, ends above it.
  const phoneFoot = usePhoneFoot();
  const foot = compact ? phoneFoot : 0;
  const edge = compact ? PHONE_EDGE : EDGE;
  // Who sits where is held from when Replay was pressed, whatever the live office does meanwhile.
  const held = useRef(ui.load);
  if (!replay.on) held.current = ui.load;
  const seating = held.current;
  const rooms = useMemo(() => (team === null ? [] : roomsOf(model, team, everyone, load, seating)), [model, team, everyone, load, seating]);
  const plan = useMemo(() => {
    if (page === null) return null;
    const width = page.width - edge * 2;
    return compact ? planColumn(rooms, width) : planFloor(rooms, { width, height: height - edge * 2 });
  }, [rooms, page, height, compact, edge]);
  const desks = useMemo(() => deskOf(model, rooms), [model, rooms]);
  seated.current = desks;
  useLiveMail(ui.live, desks, !replay.on && flying, send);
  const picked = ui.open?.kind === "seat" ? (desks.get(ui.open.id) ?? null) : null;

  // The desks are many and keep still: what a press does is read when it is pressed.
  const latest = useRef(ui);
  latest.current = ui;
  const onOpen = useCallback((id: string) => latest.current.openPanel({ kind: "seat", id }), []);
  const onMenu = useCallback((id: string, anchor: Anchor) => latest.current.askMenu({ kind: "seat", id }, anchor), []);

  const scroll = useRef<ScrollView | null>(null);
  const scrolled = useRef(0);
  const top = compact || page === null || plan === null ? (compact ? space.x1 : edge) : topOf(plan, height, edge);
  /* Whoever is asked for, or picked, is brought into sight, and again when the panel has made the floor narrower. */
  const wanted = (ui.sight === null ? undefined : desks.get(ui.sight.id)) ?? picked;
  useEffect(() => {
    const desk = plan?.rooms.flatMap((room) => room.desks).find(({ seat }) => seat.id === wanted);
    if (desk === undefined || page === null || plan === null) return;
    const [from, to] = [top + desk.y, top + desk.y + plan.desk.height];
    if (from >= scrolled.current && to <= scrolled.current + page.height) return;
    scroll.current?.scrollTo({ y: Math.max(0, from - (page.height - plan.desk.height) / 2), animated: !still });
    // A reading that arrives redraws the plan, and must not pull back somebody who has scrolled on.
  }, [wanted, ui.sight?.n, page?.width, page === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const trips = useMemo(() => {
    if (plan === null || !flying) return [];
    const at = new Map(plan.rooms.flatMap((room) => room.desks).map((desk: PlacedDesk) => [desk.seat.id, [desk.x + plan.desk.width / 2, desk.y + DESK_MIDDLE] as const]));
    return flights.flatMap(({ key, from, to }) => (at.has(from) && at.has(to) ? [{ key, from: at.get(from)!, to: at.get(to)! }] : []));
  }, [plan, flying, flights]);

  const area = team === null ? undefined : areasRunBy(model, team.id).sort((a, b) => Number(b.id === model.root) - Number(a.id === model.root))[0];
  const metric = area?.metrics[0];
  const called = area === undefined ? "" : areaName(model, area, ui.workspace.name);
  return (
    <View style={styles.page}>
      <ScrollView
        ref={scroll}
        style={styles.page}
        onLayout={({ nativeEvent: { layout } }: LayoutChangeEvent) =>
          setPage((was) => (was?.width === layout.width && was.height === layout.height ? was : { width: layout.width, height: layout.height }))
        }
        onScroll={(event) => void (scrolled.current = event.nativeEvent.contentOffset.y)}
        scrollEventThrottle={64}
        testID="org-office"
      >
        {plan === null || page === null ? null : (
          <View style={{ width: plan.width, height: plan.height, marginTop: top, marginBottom: edge + (replay.can ? 0 : foot), marginLeft: (page.width - plan.width) / 2 }}>
            {plan.rooms.map((room, i) => (
              <View key={room.key} role="group" aria-label={`${room.name}${room.waiting > 0 ? `, ${room.waiting} waiting` : ""}`} style={[styles.at, { left: room.x, top: room.y }]}>
                <RoomHead room={room} past={past} phone={compact} first={i === 0} onTeam={ui.setTeam} />
                {room.desks.map((desk) => (
                  <OfficeDesk
                    key={desk.seat.id}
                    desk={desk}
                    left={desk.x - room.x}
                    top={desk.y - room.y}
                    width={plan.desk.width}
                    height={plan.desk.height}
                    load={desk.seat.holder === null ? undefined : load.get(desk.seat.holder.id)}
                    usual={usual}
                    now={ui.now}
                    picked={desk.seat.id === picked}
                    resting={room.rest && !past}
                    ground={compact ? colors.noteSheet : colors.cardSurface}
                    onOpen={onOpen}
                    onMenu={onMenu}
                  />
                ))}
              </View>
            ))}
            {compact ? null : (
              <>
                {plan.halls.map((hall, i) => (
                  <View key={hall} style={[styles.hall, { top: hall }]}>
                    <Plant />
                    {i > 0 || area === undefined ? null : (
                      <PressRow accessibilityLabel={readingLabel(called, metric, metric === undefined ? null : ui.reading(metric))} onPress={() => ui.openPanel({ kind: "area", id: area.id })} testID="org-office-area">
                        <AreaPill name={called} metric={metric} reading={metric === undefined ? null : ui.reading(metric)} numbers look={ui.pills} />
                      </PressRow>
                    )}
                    <Plant />
                  </View>
                ))}
                <Walls plan={plan} />
                <OfficeMail trips={trips} />
              </>
            )}
          </View>
        )}
      </ScrollView>
      {replay.can ? <OfficeReplay replay={replay} phone={compact} foot={foot} wide={page?.width ?? 0} flying={flying} /> : null}
    </View>
  );
}

/** A floor lower than its page stands in the middle of it. */
const topOf = (plan: FloorPlan, height: number, edge: number): number => Math.max(edge, Math.floor((height - plan.height) / 2));

const makeStyles = () =>
  StyleSheet.create({
    page: { flex: 1 },
    at: { position: "absolute" },
    hall: { position: "absolute", left: 0, right: 0, height: HALL, paddingHorizontal: space.x3, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  });
