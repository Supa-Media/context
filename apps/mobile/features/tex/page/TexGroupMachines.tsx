import { StyleSheet, View } from "react-native";
import { NO_GROUP_LENDING_FLAG } from "@context/shared/src/texContract/computerTool.cjs";
import { useFlagWhereConnected } from "../../flags/useFlag";
import { Switch } from "../../design/components/Switch";
import { useThemedStyles } from "../../design/theme";
import type { ViewProps } from "./TexPageBody";
import { Button, DotLine, machineIcon, Stepper } from "./TexMachineParts";
import { Icon } from "../../design/components/Icon";
import { ListRow as KitRow } from "../../design/components/ListRow";
import { Ghost, InList, ListBox, ListRow, SectionHead, T } from "./TexPageParts";
import { TexSelect, type SelectOption } from "./TexSelect";
import { useTexList, useTexMachines } from "./useTexPage";
import { dotOf, hereOf, whoLabel } from "./texMachineFormat";
import type { Machine, MachineChat, MachineState, MachineWho } from "./texMachineTypes";

/** The indent of a machine's own settings, under its header row, on every width. */
const NEST_INDENT = 36;
const PERSON = "person:";

/**
 * Group settings › Machines (design spec screen 4, `04-group-machines`). Each of
 * the person's connected machines, with its settings for this one group chat:
 * who may send it work, whether to ask first, and how many of its slots this
 * chat may use. A machine not yet in the chat gets one outlined button to add it.
 * Draws nothing when the gateway answers no machines, or none is connected, and
 * nothing where lending has ended (`tex.no-group-lending`, SUPA-367).
 */
export function GroupMachines(props: ViewProps) {
  return useFlagWhereConnected(NO_GROUP_LENDING_FLAG) ? null : <LentMachines {...props} />;
}

function LentMachines(props: ViewProps) {
  const { source, page, chat } = props;
  const machines = useTexMachines(source, chat, page.changes);
  const { read } = useTexList(source, chat, "settings", page.changes);
  const mine = machines?.kind === "ok" ? machines.value.machines.filter((m) => m.state !== "pending") : [];
  if (mine.length === 0) return null;
  // The chat's people by handle when the gateway names them; a rule keeps ids, and only a handle reads back to one.
  const people = machines?.kind === "ok" && machines.value.chatPeople ? machines.value.chatPeople : ((read?.kind === "ok" ? read.value.people : undefined) ?? []).filter((p) => p !== "You");

  return (
    <View style={{ gap: 8 }} testID="tex-group-machines">
      <SectionHead>Machines</SectionHead>
      <ListBox>
        {mine.map((m) => (
          <MachineBlock key={m.id} m={m} chat={chat} page={page} people={people} indent={NEST_INDENT} />
        ))}
      </ListBox>
    </View>
  );
}

/** One machine's header, and beneath it its settings for this chat (or the add button when it is not in the chat). */
function MachineBlock({
  m,
  chat,
  page,
  people,
  indent,
}: {
  m: Machine;
  chat: string;
  page: ViewProps["page"];
  people: string[];
  indent: number;
}) {
  const base = `tex-group-machine-${m.id}`;
  const c = m.chats.find((x) => x.key === chat);
  const sub = `Yours · ${stateWord(m.state)}${c ? ` · ${m.running.length} of ${m.slots} busy` : " · not in this chat"}`;

  return (
    <>
      <KitRow
        title={m.name}
        sub={<DotLine tone={dotOf(m.state)}>{sub}</DotLine>}
        icon={machineIcon("machine")}
        {...(c ? {} : { side: <Button label="Add to this chat" look="outline" onPress={() => void page.act({ type: "machine.chat.add", id: m.id, chat })} testID={`${base}-add`} /> })}
        testID={base}
      />
      {c ? <ChatSettings m={m} c={c} base={base} chat={chat} page={page} people={people} indent={indent} /> : null}
    </>
  );
}

/** The settings for one machine in one chat, and the fixed line about what others may use. */
function ChatSettings({
  m,
  c,
  base,
  chat,
  page,
  people,
  indent,
}: {
  m: Machine;
  c: MachineChat;
  base: string;
  chat: string;
  page: ViewProps["page"];
  people: string[];
  indent: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const save = (values: { who?: MachineWho; askFirst?: boolean; slots?: number }) => void page.act({ type: "machine.chat", id: m.id, chat, values });
  const whoOptions: SelectOption[] = [
    { key: "me", label: "Only you" },
    { key: "everyone", label: "Everyone here" },
    ...people.map((p) => ({ key: `${PERSON}${p}`, label: p })),
  ];
  const key = c.who === "me" || c.who === "everyone" ? c.who : Array.isArray(c.who) && c.who.length === 1 ? `${PERSON}${c.who[0]}` : "";
  const selected = whoOptions.some((o) => o.key === key) ? key : whoLabel(c.who);
  const lockFor = m.kind === "cli" ? "this computer's" : "this Mac's";

  return (
    <>
      <View style={{ paddingLeft: indent }}>
        <ListRow
          title="Who can send it work"
          sub="Besides you"
          testID={`${base}-who-row`}
          right={
            <TexSelect
              look="sel"
              label="Who can send it work"
              options={whoOptions}
              selected={selected}
              onPick={(pick) => save({ who: pick === "me" || pick === "everyone" ? pick : [pick.slice(PERSON.length)] })}
              testID={`${base}-who`}
            />
          }
        />
        {c.who !== "me" ? (
          <ListRow
            title="Ask me first"
            sub="When someone else sends it work"
            testID={`${base}-ask-row`}
            right={<Switch label="Ask me first" value={c.askFirst} onValueChange={(askFirst) => save({ askFirst })} style={{ alignSelf: "center" }} testID={`${base}-ask`} />}
          />
        ) : null}
        <ListRow
          title="Slots for this chat"
          sub={`Of the ${m.slots} on ${hereOf(m)}`}
          testID={`${base}-slots-row`}
          right={<Stepper value={c.slots} min={1} max={m.slots} label="slots for this chat" onChange={(slots) => save({ slots })} testID={`${base}-slots`} />}
        />
        <InList testID={`${base}-lock-row`}>
          <View style={styles.lock}>
            <View style={styles.lockIcon}>
              <Icon name="lock" size={16} />
            </View>
            <T size={13} tone="muted" style={{ flexShrink: 1 }} testID={`${base}-lock`}>
              {`Others' jobs stay in ${lockFor} chosen folders. Computer use is only for your own asks.`}
            </T>
          </View>
          <Ghost label="Remove from this chat" danger onPress={() => void page.act({ type: "machine.chat.remove", id: m.id, chat })} testID={`${base}-remove`} />
        </InList>
      </View>
    </>
  );
}

/** The state's word in the header line: `Online`, `Offline`, `Paused`, `Not ready`. */
function stateWord(state: MachineState): string {
  if (state === "online") return "Online";
  if (state === "offline") return "Offline";
  if (state === "paused") return "Paused";
  return "Not ready";
}

const makeStyles = () =>
  StyleSheet.create({
    lock: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
    lockIcon: { marginTop: 3 },
  });
