import { Pressable, StyleSheet, View } from "react-native";
import type { IconName } from "../../design/components/icons/names";
import { ListGroup, ListRow as KitRow, RowFact } from "../../design/components/ListRow";
import { PageTitle } from "../../design/components/PageTitle";
import { useThemedStyles, type Colors } from "../../design/theme";
import {
  Figure,
  ListBox,
  ListRow,
  More,
  SectionHead,
  T,
  useNow,
  useWide,
} from "./TexPageParts";
import { TexSelect } from "./TexSelect";
import { TexHistoryLines } from "../history/TexHistoryLines";
import { ConversationsPeek } from "../conversations/ConversationsPage";
import { PagesPeek } from "../pages/PagesPeek";
import type { ViewProps } from "./TexPageBody";
import { MachineAskCard } from "./TexMachineAsk";
import { MinionPool } from "./TexMinionPool";
import { MinionFigure } from "./TexMinionFigure";
import { activityOf } from "./minionProps";
import {
  advisorLine,
  busyLine,
  minionMood,
  endedLine,
  heading,
  mailcheckLine,
  slotLine,
  statusLine,
  tileLines,
} from "./texPageFormat";
import type { Overview, Slot } from "./texPageTypes";
import { useContactNames } from "../contacts/useContactNames";
import { radii } from "../../design/tokens/radii";

/** The Tex page's first screen, the mock's `template#page` and `#page-g`. */
export function TexHome({
  source,
  chat,
  go,
  page,
  group,
  overview,
  pickChat,
  openNote,
  openFiles,
}: ViewProps & { overview: Overview; pickChat: (chatKey: string) => void }) {
  const wide = useWide();
  const now = useNow();
  const styles = useThemedStyles(makeStyles);
  const lines = tileLines(overview.tiles, group !== null, new Date(now));
  // With "Names from my contacts" on, opening the page syncs guests' names now and then (`useContactNames`).
  useContactNames(group === null ? source : null);
  // A tile's line is drawn once it is known; until then a quiet bar, and after `TILES_WAIT_MS` the title alone.
  const known = (view: TileView) => (view === "computer" ? page.tiles.computer : page.tiles.lines);
  const strip = tilesFor(group !== null).map(({ view, title, icon }) => (
    <KitRow
      key={view}
      title={title}
      icon={icon}
      side={
        known(view) ? (
          <RowFact>{lines[view]}</RowFact>
        ) : page.tiles.waiting ? (
          <View testID={`tex-tile-${view}-wait`} style={styles.tileWait} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        ) : null
      }
      label={known(view) ? `${title}, ${lines[view]}` : title}
      onPress={() => go({ view })}
      testID={`tex-tile-${view}`}
    />
  ));

  return (
    <>
      <View style={styles.top}>
        <Figure mood="calm" size={wide ? 72 : 56} />
        <View style={styles.heading}>
          <PageTitle compact={!wide}>{heading(overview.chat)}</PageTitle>
          <T size={13} tone="muted" style={{ marginTop: 2 }}>
            {statusLine(overview)}
          </T>
        </View>
        <TexSelect
          look="pick"
          label="Which chat"
          testID="tex-chat-picker"
          selected={overview.chat.key}
          options={overview.chats.map((c) => ({ key: c.key, label: c.name }))}
          onPick={pickChat}
        />
      </View>

      {(overview.asks ?? []).map((ask) => (
        <MachineAskCard key={ask.job} ask={ask} page={page} />
      ))}

      {/* The kit's rows, one per place: no cards, nothing that runs off a phone's edge. */}
      <ListGroup testID="tex-strip">{strip}</ListGroup>

      <ConversationsPeek source={source} chat={chat} go={go} />

      <PagesPeek source={source} chat={chat} openNote={openNote} />

      <View>
        <SectionHead>History</SectionHead>
        <TexHistoryLines
          source={source}
          chat={chat}
          group={group !== null}
          mini={{ openFull: (history) => go({ view: "history", history }) }}
        />
      </View>

      {overview.places ? (
        <MinionPool overview={overview} now={now} wide={wide} go={go} />
      ) : (
        <View style={styles.column}>
          <View style={styles.busy}>
            <SectionHead>{busyLine(overview.minions)}</SectionHead>
          </View>
          <View style={wide ? styles.rowGap : styles.columnGap}>
            {overview.minions.map((slot) => (
              <Minion key={slot.slot} slot={slot} now={now} wide={wide} go={go} />
            ))}
          </View>
        </View>
      )}

      <View>
        <SectionHead>Earlier today</SectionHead>
        {overview.earlier.length === 0 ? (
          <T size={13} tone="muted">
            Nothing finished today.
          </T>
        ) : (
          <ListBox>
            {overview.earlier.map((job) => (
              <ListRow
                key={job.id}
                title={job.title}
                sub={job.ranOn}
                right={<RowFact>{endedLine(job, now)}</RowFact>}
                onPress={() => go({ job: job.id })}
                testID={`tex-earlier-${job.id}`}
              />
            ))}
          </ListBox>
        )}
        {overview.earlierWeek > overview.earlier.length ? (
          <More onPress={() => go({ view: "jobs" })} testID="tex-more-jobs">
            {`Show all ${overview.earlierWeek} from this week`}
          </More>
        ) : null}
      </View>

      <View>
        <SectionHead>Behind the scenes</SectionHead>
        <ListBox>
          <ListRow title="Advisor" sub={advisorLine(overview.behind.advisor)} onPress={() => go({ view: "advisor" })} testID="tex-behind-advisor" />
          <ListRow title="Email check" sub={mailcheckLine(overview.behind.mailcheck)} onPress={() => go({ view: "mailcheck" })} testID="tex-behind-mailcheck" />
          <ListRow title="What Tex sees" sub="The chat as Tex reads it on the next text" onPress={() => go({ view: "sees" })} testID="tex-behind-sees" />
          {openFiles ? <ListRow title="Files" sub="Everything Tex keeps for you, by folder" onPress={openFiles} testID="tex-behind-files" /> : null}
        </ListBox>
      </View>
    </>
  );
}

type TileView = "routines" | "checkins" | "about" | "computer" | "settings";

const tilesFor = (group: boolean): { view: TileView; title: string; icon: IconName }[] => [
  { view: "routines", title: "Routines", icon: "calendar" },
  { view: "checkins", title: "Check-ins", icon: "clock" },
  { view: "about", title: group ? "About the group" : "About you", icon: group ? "people" : "person" },
  { view: "computer", title: "Tex's computer", icon: "laptop" },
  { view: "settings", title: group ? "Group settings" : "Settings", icon: "sliders" },
];

export function Minion({ slot, now, wide, go }: { slot: Slot; now: number; wide: boolean; go: ViewProps["go"] }) {
  const styles = useThemedStyles(makeStyles);
  const { job } = slot;
  const s = job ? slotLine(job, now) : null;
  const body = (
    <>
      {job ? (
        <MinionFigure activity={activityOf(job)} trouble={job.failedSteps > 0} size={wide ? 64 : 52} testID={`tex-minion-figure-${slot.place ?? "cloud"}-${slot.slot}`} />
      ) : (
        <Figure mood={minionMood(job)} size={wide ? 64 : 52} testID={`tex-minion-figure-${slot.place ?? "cloud"}-${slot.slot}`} />
      )}
      <View style={styles.minionText}>
        <T size={13} tone="muted">
          {`Minion ${slot.slot}`}
        </T>
        <T weight="600" tone={job ? "text" : "muted"}>
          {job ? job.title : "Free"}
        </T>
        {s ? (
          <T size={13} tone={s.warn ? "warn" : "muted"}>
            {s.text}
            {s.failed ? (
              <>
                {" · "}
                <T size={13} tone="crit">
                  {s.failed}
                </T>
              </>
            ) : null}
          </T>
        ) : (
          <T size={13} tone="muted">
            Ready for the next job
          </T>
        )}
      </View>
    </>
  );
  const frame = [styles.slot, wide ? styles.slotWide : styles.slotPhone];
  if (job === null) {
    return (
      <View style={[...frame, styles.free]} testID={`tex-slot-${slot.slot}`}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Minion ${slot.slot}: ${job.title}. ${s ? s.text.replace(/\u00a0/g, " ") : ""}${s?.failed ? `. ${s.failed}` : ""}`}
      onPress={() => go({ job: job.id })}
      style={frame}
      testID={`tex-slot-${slot.slot}`}
    >
      {body}
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    top: { flexDirection: "row", alignItems: "center", gap: 14 },
    heading: { flex: 1, minWidth: 0 },
    tileWait: { width: 56, height: 8, borderRadius: 4, backgroundColor: colors.surface3 },
    column: { gap: 10 },
    busy: { marginBottom: -4 },
    columnGap: { gap: 10 },
    rowGap: { flexDirection: "row", gap: 10 },
    slot: {
      borderWidth: 1,
      borderColor: colors.lineStrong,
      borderRadius: radii.popup,
      minWidth: 0,
    },
    slotPhone: { flexDirection: "row", alignItems: "center", gap: 12, padding: 18 },
    slotWide: { flex: 1, flexDirection: "column", alignItems: "flex-start", gap: 12, padding: 18 },
    free: { borderStyle: "dashed", borderColor: colors.controlLine, backgroundColor: "transparent" },
    minionText: { gap: 2, minWidth: 0, flexShrink: 1 },
  });
