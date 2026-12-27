/**
 * The Organization app, `/org/<workspace>` (Seyi's approved mock, 2026-12-25): one chart of the positions with the areas
 * each runs and how they stand, and the same people as an office. The list on the left says how much each card shows,
 * whose team it is and what needs a look; pressing anyone or any area opens its panel on the right. Changes are kept
 * back until Publish, and every one of them is a line of a note an agent can write the same way (`publishPlan.ts`).
 */
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../design/components/Button";
import { EmptyState } from "../../design/components/EmptyState";
import { Loading } from "../../design/components/Loading";
import { Text } from "../../design/components/Text";
import { ToastHost } from "../../design/components/Toast";
import { useThemedStyles, type Colors } from "../../design/theme";
import { space } from "../../design/tokens";
import type { Listings } from "../files/data/useDataWorkspace";
import type { FolderPageHost } from "../files/folderPage/useFolderPage";
import { useMailRoute } from "../mailPage/MailRouteContext";
import type { OrgRoute } from "../orgPage/OrgRouteContext";
import { usePositionMail } from "../orgPage/positionMailClient";
import { usePlace } from "../orgPage/peopleNames";
import { setOrgDraft, useOrgDraft } from "./draft";
import { lostEdits } from "./edits";
import { OrgBar } from "./OrgBar";
import { OrgChart } from "./chart/OrgChart";
import { TOOLS } from "./chart/sizes";
import { OrgOffice } from "./office/OrgOffice";
import { OrgSide } from "./OrgSide";
import { OrgOverlays } from "./panel/OrgOverlays";
import { OrgPanel } from "./panel/OrgPanel";
import { ORG_HOME } from "./orgAddress";
import { OrgUiContext, useOrgUi, type OrgUiInput } from "./orgUi";
import { useOrgData, type OrgRead } from "./useOrgData";
import { usePublish, type Publishing } from "./usePublish";
import { counted } from "./readingWords";
import { useKeepDraft } from "./useKeepDraft";

export function OrgApp({ route, compact, host, listings, onOpen }: { route: OrgRoute; compact: boolean; host?: FolderPageHost; listings?: Listings; onOpen?: (path: string) => void }) {
  const context = useMemo(() => ({ id: route.workspaceId, slug: route.slug ?? "", ...(route.role === undefined ? {} : { role: route.role }) }), [route.workspaceId, route.slug, route.role]);
  const data = useOrgData(context, host, listings);
  const publishing = usePublish(context, data);
  const mail = usePositionMail(context);
  const mailRoute = useMailRoute();
  const place = usePlace();
  const [now] = useState(() => Date.now());
  if (data.read.kind !== "ready" || data.read.model.seats.length === 0) return <OrgAppUnready read={data.read} reload={data.reload} />;
  return (
    <OrgAppView
      model={data.read.model}
      live={data.live}
      {...(data.replay === undefined ? {} : { replay: data.replay })}
      holders={data.holders}
      projects={data.projects}
      readProjects={data.readProjects}
      reading={data.reading}
      metricNames={data.metricNames}
      workspace={{ id: context.id, name: place.name }}
      me={host?.me === undefined ? null : (data.holders.find((holder) => holder.kind === "human" && host.me!.includes(holder.name))?.id ?? null)}
      address={route.address ?? ORG_HOME}
      go={route.go ?? (() => undefined)}
      canEdit={host?.source.setProperties !== undefined && (route.role === "owner" || route.role === "editor")}
      compact={compact}
      now={data.live?.at ?? now}
      mail={async (seat, text) => {
        const sent = await mail(seat, text);
        return "error" in sent && typeof sent.error === "string" ? sent.error : null;
      }}
      {...(mailRoute === undefined ? {} : { openMail: mailRoute.openMail })}
      {...(onOpen === undefined ? {} : { openNote: onOpen })}
      publishing={publishing}
      reload={data.reload}
      areasFailed={data.areasFailed}
    />
  );
}

/** The page with no chart to draw: still reading, couldn't be read, or no positions yet. The fixture draws these too. */
export function OrgAppUnready({ read, reload }: { read: OrgRead; reload: () => Promise<void> }) {
  const styles = useThemedStyles(makeStyles);
  if (read.kind === "loading")
    return (
      <View style={styles.page}>
        <Loading place="pane" words="Loading the organization" testID="org-app-loading" />
      </View>
    );
  if (read.kind === "failed")
    return (
      <View style={[styles.page, styles.said]} testID="org-app-failed">
        <Text variant="paneSub" style={styles.crit}>{read.said}</Text>
        {/* A button stands at the top of a row unless told otherwise, so its box is what the column centres. */}
        <View style={styles.retry} testID="org-app-retry-box">
          <Button label="Try again" onPress={() => void reload()} testID="org-app-retry" />
        </View>
      </View>
    );
  return (
    <View style={[styles.page, styles.said]}>
      <EmptyState
        icon="people"
        headline="No positions yet"
        detail="A position is a folder in organization/positions/ whose about.md gives its title, who holds it and whom it reports to."
        testID="org-app-empty"
      />
    </View>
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
    // A line about one change offers to undo it, which is no longer on offer once publishing starts.
    ui.toasts.forEach((toast) => ui.dropToast(toast.id));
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
  // Over the chart, clear of its key and zoom; on a phone a line as wide as the glass, whatever page is up.
  const toasts = <ToastHost toasts={[...ui.toasts]} onDismiss={ui.dropToast} {...(phone ? { strip: true } : { bottomInset: ui.view === "office" ? 0 : TOOLS })} />;
  const page = (
    <View style={styles.main}>
      <OrgBar publishing={publishing} onPublish={() => void publish()} onDrop={() => void drop()} areasFailed={areasFailed} />
      <View style={styles.view}>{ui.view === "office" ? <OrgOffice /> : <OrgChart />}</View>
      {phone ? null : toasts}
    </View>
  );
  return (
    <OrgUiContext.Provider value={shared}>
      <View style={styles.page} testID="org-app">
        {phone ? ui.open !== null ? <OrgPanel /> : ui.deep ? page : <OrgSide /> : (
          <>
            <OrgSide />
            {page}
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
    said: { flexDirection: "column", alignItems: "center", justifyContent: "center", gap: space.x4, padding: space.x8 },
    retry: { alignSelf: "center" },
    crit: { color: colors.critText },
  });
