/**
 * The Organization app, `/org/<workspace>` (Seyi's approved mock, 2026-12-25): one chart of the positions with the areas
 * each runs and how they stand, and the same people as an office. The list on the left says how much each card shows,
 * whose team it is and what needs a look; pressing anyone or any area opens its panel on the right. Changes are kept
 * back until Publish, and every one of them is a line of a note an agent can write the same way (`publishPlan.ts`).
 */
import { useMemo, useState, type ReactElement } from "react";
import { StyleSheet, View } from "react-native";
import { ToastHost } from "@context/organization/host/draw";
import type { FolderPageHost, Listings } from "@context/organization/host/folder";
import { useMailRoute } from "@context/organization/host/places";
import { PhoneWorkTop } from "@context/organization/host/shell";
import { answered, Page, unanswered } from "@context/sdk/page";
import { Button, type Colors, EmptyState, space, Text, useThemedStyles } from "@context/sdk/screens";
import type { OrgRoute } from "../page/OrgRouteContext";
import { usePositionMail } from "../page/positionMailClient";
import { usePlace } from "../page/peopleNames";
import { setOrgDraft, useOrgDraft } from "./draft";
import { lostEdits } from "./edits";
import { OrgBar } from "./OrgBar";
import { ChartCanvas } from "./chart/ChartCanvas";
import { PHONE_TOOLS, TOOLS } from "./chart/sizes";
import { OrgOffice } from "./office/OrgOffice";
import { OrgSide } from "./OrgSide";
import { OrgPhone } from "./phone/OrgPhone";
import { usePhoneFoot } from "./phone/usePhoneFoot";
import { OrgOverlays } from "./panel/OrgOverlays";
import { OrgPanel } from "./panel/OrgPanel";
import { ORG_HOME } from "./orgAddress";
import { OrgUiContext, useOrgUi, type OrgUiInput } from "./orgUi";
import { useOrgData } from "./useOrgData";
import { usePublish, type Publishing } from "./usePublish";
import { counted } from "./readingWords";
import { useKeepDraft } from "./useKeepDraft";

export function OrgApp({ route, compact, host: given, listings, onOpen }: { route: OrgRoute; compact: boolean; host?: FolderPageHost; listings?: Listings; onOpen?: (path: string) => void }) {
  const context = useMemo(() => ({ id: route.workspaceId, slug: route.slug ?? "", ...(route.role === undefined ? {} : { role: route.role }) }), [route.workspaceId, route.slug, route.role]);
  // The route and the file browser can change workspace on different renders.
  const host = given?.workspaceId === context.id ? given : undefined;
  const data = useOrgData(context, host, listings);
  const publishing = usePublish(context, data);
  const mail = usePositionMail(context);
  const mailRoute = useMailRoute();
  const place = usePlace();
  const [now] = useState(() => Date.now());
  const saveProperties = host?.source.setProperties;
  const styles = useThemedStyles(makeStyles);
  // A phone has its own way to the Projects over the app, whatever came of the read.
  const over = compact ? <PhoneWorkTop /> : null;
  // Asked again, it waits as it did the first time: the failed page would stand there as if nothing was pressed.
  const [tried, setTried] = useState(0);
  const whole = (page: ReactElement | null) => (
    <View style={[styles.page, styles.down, compact && styles.ground]}>
      <Page name="organization" of={JSON.stringify([context.id, tried])} head={over} {...(route.role === undefined ? {} : { as: route.role })} needs={{ page: page === null ? unanswered<ReactElement | null>() : answered(page) }} words="Opening the organization" remembered={false} fills>
        {(values) => values.page}
      </Page>
    </View>
  );
  if (data.read.kind === "loading") return whole(null);
  if (data.read.kind === "failed")
    return whole(
      <View style={[styles.page, styles.down, compact && styles.ground]}>
        {over}
        <View style={styles.said} testID="org-app-failed">
          <Text variant="paneSub" style={styles.crit}>{data.read.said}</Text>
          <Button label="Try again" onPress={() => (setTried(tried + 1), void data.reload())} testID="org-app-retry" />
        </View>
      </View>
    );
  if (data.read.model.seats.length === 0)
    return whole(
      <View style={[styles.page, styles.down, compact && styles.ground]}>
        {over}
        <View style={styles.said}>
          <EmptyState
            icon="people"
            headline="No positions yet"
            detail="A position is a folder in organization/positions/ whose about.md gives its title, who holds it and whom it reports to."
            testID="org-app-empty"
          />
        </View>
      </View>
    );
  return whole(
    <OrgAppView
      model={data.read.model}
      live={data.live}
      {...(data.replay === undefined ? {} : { replay: data.replay })}
      holders={data.holders}
      projects={data.projects}
      {...(host?.source.queryNotes === undefined ? {} : { projectSource: host.source })}
      readProjects={data.readProjects}
      reading={data.reading}
      metricNames={data.metricNames}
      workspace={{ id: context.id, name: place.name }}
      me={host?.me === undefined ? null : (data.holders.find((holder) => holder.kind === "human" && host.me!.includes(holder.name))?.id ?? null)}
      address={route.address ?? ORG_HOME}
      go={route.go ?? (() => undefined)}
      canEdit={host?.source.setProperties !== undefined && (route.role === "owner" || route.role === "editor")}
      spending={data.live?.spending ?? null}
      canChangeSpending={route.role === "owner" && host?.source.setProperties !== undefined}
      saveSpending={saveProperties === undefined || route.role !== "owner" ? undefined : async (dollars) => {
        // A workspace with no bots/about.md yet gets one: the notes folder does not make that file for every workspace.
        const why = await saveProperties("bots/about.md", [["daily_total", dollars === null ? null : String(dollars)]], { create: true }).catch(() => "That change could not be saved.");
        if (why === null) await data.reload().catch(() => undefined);
        return why;
      }}
      areasOn={data.areasOn}
      compact={compact}
      now={data.live?.at ?? now}
      mail={async (seat, text) => {
        const sent = await mail(seat, text);
        return "error" in sent && typeof sent.error === "string" ? sent.error : null;
      }}
      {...(mailRoute === undefined ? {} : { openMail: mailRoute.openHome })}
      {...(onOpen === undefined ? {} : { openNote: onOpen })}
      publishing={publishing}
      reload={data.reload}
      areasFailed={data.areasFailed}
    />,
  );
}

/** The app over what was read; the fixture draws this with a made-up company. */
export function OrgAppView({ publishing, reload, areasFailed = false, ...input }: OrgUiInput & { publishing: Publishing; reload: () => Promise<void>; areasFailed?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const workspaceId = input.workspace.id;
  const { edits, settling } = useOrgDraft(workspaceId);
  useKeepDraft(edits.length > 0 || publishing.busy);
  const ui = useOrgUi(input);
  const publish = async () => {
    // What a change was about can go away, or get another name, while the change waits. Then it is said, not counted.
    const lost = publishing.left === null ? lostEdits(ui.base, ui.edits) : 0;
    const [next, count] = [ui.model, ui.edits.length - lost];
    const why = lost === 0 ? "" : `${counted(lost, "change")} no longer fit, because somebody changed the same thing first.`;
    // The last change's own Undo goes with the press: half published, it would take back a change already written.
    ui.clearToasts();
    if (!(await publishing.publish(ui.base, next))) return;
    setOrgDraft(workspaceId, ({ published }) => ({ edits: [], settling: next, published: published + 1 }));
    ui.close();
    ui.say([count === 0 ? "" : `Published ${counted(count, "change")}.`, why].filter(Boolean).join(" "), lost === 0 ? {} : { tone: "warn" });
    await reload().catch(() => undefined);
    setOrgDraft(workspaceId, () => ({ settling: null }));
  };
  /** Half published: the rest can only be tried again or dropped, so no step is ever written twice. */
  const drop = async () => {
    setOrgDraft(workspaceId, () => ({ edits: [] }));
    await publishing.drop();
    await reload();
  };
  const locked = publishing.busy || publishing.left !== null || settling !== null;
  const shared = useMemo(() => (locked ? { ...ui, canEdit: false } : ui), [ui, locked]);
  const phone = input.compact;
  const foot = usePhoneFoot();
  const over = ui.open !== null || ui.listing;
  // Over the chart, clear of its key and zoom; on a phone a line as wide as the glass, clear of the bar of tabs too.
  const toasts = <ToastHost toasts={[...ui.toasts]} onDismiss={ui.dropToast} {...(phone ? { strip: true, bottomInset: over ? 0 : foot + (ui.view === "office" ? space.x4 : PHONE_TOOLS + space.x4) } : { bottomInset: ui.view === "office" ? 0 : TOOLS })} />;
  const bar = { publishing, onPublish: () => void publish(), onDrop: () => void drop(), areasFailed };
  const drawn = ui.view === "office" ? <OrgOffice /> : <ChartCanvas />;
  return (
    <OrgUiContext.Provider value={shared}>
      <View style={[styles.page, phone && styles.ground]} testID="org-app">
        {phone ? (
          <OrgPhone bar={bar}>{drawn}</OrgPhone>
        ) : (
          <>
            <OrgSide />
            <View style={styles.main}>
              <OrgBar {...bar} />
              <View style={styles.view}>{drawn}</View>
              {toasts}
            </View>
            {ui.open === null ? null : <OrgPanel />}
          </>
        )}
        <OrgOverlays />
        {phone ? toasts : null}
      </View>
    </OrgUiContext.Provider>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, minHeight: 0, flexDirection: "row", backgroundColor: colors.noteSheet },
    main: { flex: 1, minWidth: 0 },
    view: { flex: 1, minHeight: 0 },
    ground: { backgroundColor: colors.ground },
    down: { flexDirection: "column" },
    said: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.x4, padding: space.x8 },
    crit: { color: colors.critText },
  });
