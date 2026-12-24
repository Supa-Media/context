import { StyleSheet, View } from "react-native";
import { useThemedStyles } from "../../design/theme";
import type { ViewProps } from "./TexPageBody";
import { ListBox, SectionHead, SubPage, T, useWide } from "./TexPageParts";
import { ListRow as KitRow, RowFact } from "../../design/components/ListRow";
import { Button, ButtonRow, DotLine, machineIcon, Pips } from "./TexMachineParts";
import { at12, dotOf, poolFoot, rowLine, rowRight } from "./texMachineFormat";
import type { Machine, MachinesPage as MachinesData } from "./texMachineTypes";
import { useTexMachines } from "./useTexPage";
import { Loading } from "../../design/components/Loading";

type Go = ViewProps["go"];

/**
 * Tex › Your machines (artboard `01-machines`, light and dark; screen 8
 * `08-machine-states`, one machine in each state; the empty state under 1).
 * Each machine is one row: its icon, name, state and today's use, then its
 * slot pips and the words beside them (desktop only). A pending machine opens
 * the connect page with a Review link. Tex's cloud sits below, never pressable.
 */
export function MachinesPage(props: ViewProps) {
  const styles = useThemedStyles(makeStyles);
  const wide = useWide();
  const read = useTexMachines(props.source, props.chat, props.page.changes);
  if (read === null) {
    return (
      <Loading words="Loading your computers" place="pane" />
    );
  }
  if (read.kind !== "ok") {
    return <SubPage title="Your machines" lead="Your machines can't be reached right now." testID="tex-machines" />;
  }
  const page = read.value;
  const connect = () => props.go({ view: "connect" });
  // The newest pairing shows as its own row only when no listed machine already is that code.
  const pairing = page.pairing && !page.machines.some((m) => m.code === page.pairing?.code) ? page.pairing : null;
  const hasRows = page.machines.length > 0 || pairing !== null;

  return (
    <SubPage
      title="Your machines"
      lead="Tex can run jobs on your own computers, with the Claude Code and Codex you are signed in to there."
      testID="tex-machines"
    >
      <View style={styles.section}>
        <SectionHead>On your machines</SectionHead>
        {hasRows ? (
          <ListBox>
            {page.machines.map((m) => (
              <MachineRow key={m.id} m={m} wide={wide} go={props.go} />
            ))}
            {pairing ? (
              <KitRow
                title={pairing.name}
                sub={<DotLine tone="warn">{`Wants to connect · asked ${at12(pairing.at)}`}</DotLine>}
                icon={machineIcon("machine")}
                side={<T size={13} tone="link">Review</T>}
                onPress={connect}
                testID="tex-machine-row-pairing"
              />
            ) : null}
          </ListBox>
        ) : (
          <T tone="muted" testID="tex-machines-empty">
            Run coding jobs on your own computer, with your own Claude Code.
          </T>
        )}
      </View>

      <ButtonRow aside="The Mac app, or one command on any computer." hideAsideOnPhone>
        <Button label="Connect a machine" look="primary" onPress={connect} testID="tex-machines-connect" />
      </ButtonRow>

      <View style={styles.section}>
        <SectionHead>In the cloud</SectionHead>
        <ListBox>
          <CloudRow page={page} wide={wide} />
        </ListBox>
      </View>

      <T size={13} tone="muted" testID="tex-machines-foot">
        {poolFoot(page)}
      </T>
    </SubPage>
  );
}

/** One machine's row: a pending one says Review; any other shows its pips, and its words on desktop. */
function MachineRow({ m, wide, go }: { m: Machine; wide: boolean; go: Go }) {
  const styles = useThemedStyles(makeStyles);
  const pending = m.state === "pending";
  const off = m.state === "offline" || m.state === "paused";
  return (
    <KitRow
      title={m.name}
      sub={<DotLine tone={dotOf(m.state)}>{rowLine(m)}</DotLine>}
      icon={machineIcon("machine")}
      side={
        pending ? (
          <T size={13} tone="link">Review</T>
        ) : (
          <View style={styles.right}>
            {/* A machine that cannot take work yet shows its words only, not empty pips. */}
            {m.state === "notReady" ? null : <Pips slots={m.slots} busy={m.running.length} off={off} />}
            {wide ? <RowFact>{rowRight(m)}</RowFact> : null}
          </View>
        )
      }
      onPress={() => go(pending ? { view: "connect" } : { view: "machine", machine: m.id })}
      testID={`tex-machine-row-${m.id}`}
    />
  );
}

/** Tex's cloud: always on, nothing to set, so nothing to press. */
function CloudRow({ page, wide }: { page: MachinesData; wide: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const { slots, busy } = page.cloud;
  return (
    <KitRow
      title="Tex's cloud"
      sub={<RowFact wrap>Always on, on Tex's own computers and browser</RowFact>}
      icon={machineIcon("cloud")}
      side={
        <View style={styles.right}>
          <Pips slots={slots} busy={busy} />
          {wide ? <RowFact>{`${busy} of ${slots} busy`}</RowFact> : null}
        </View>
      }
      testID="tex-machines-cloud"
    />
  );
}

const makeStyles = () =>
  StyleSheet.create({
    section: { gap: 4 },
    right: { flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 0 },
  });
