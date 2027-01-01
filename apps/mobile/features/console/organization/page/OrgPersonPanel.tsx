import { useEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { GroupHeading, ListGroup, ListRow, ROW_FACE, RowFact } from "../../../design/components/ListRow";
import { StatusWords } from "../../../design/components/StatusWords";
import { Text } from "../../../design/components/Text";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { radii, space } from "../../../design/tokens";
import { officeArt } from "../../../design/tokens/officeColors";
import { useMailRoute } from "../../mail/page/MailRouteContext";
import type { CastMember } from "../office/officeCast";
import { OfficeAvatar } from "../office/OfficeFloor";
import type { OfficeSelection } from "../office/officeModel";
import type { KnownHolder } from "./orgPanelFacts";

type PersonTab = "overview" | "owes" | "bots";

/**
 * A person's side panel, laid out as Dev2's approved mock draws it: their card, Owes / Overdue / Bots, Mail them or
 * ask their assistant instead, then Overview (their seats, assistant and what they wait on), Owes (each seat's open
 * asks) and Bots (who acts for them). Everything shown is read from the live office; nothing is made up for the look.
 * The seats editor is the Overview's body (`SeatSettingsView`, handed in as `seats`).
 */
export function OrgPersonPanel({
  known,
  head,
  memberOf,
  onPick,
  seats,
}: {
  known: KnownHolder;
  head: ReactNode;
  /** A holder's figure in the office, for the Bots list. */
  memberOf: (id: string) => CastMember | null;
  onPick: (selection: OfficeSelection) => void;
  /** The seats editor, given what to draw before and after its own rows. */
  seats: (lead: ReactNode, tail: ReactNode) => ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  const [tab, setTab] = useState<PersonTab>("overview");
  // Overview draws the switch inside the seats editor and the other tabs don't, so switching redraws it: the
  // keyboard goes back to the tab just picked (web; a phone app's focus is the system's).
  const switched = useRef(false);
  useEffect(() => {
    if (switched.current && typeof document !== "undefined") document.querySelector<HTMLElement>(`[data-testid="org-person-tab-${tab}"]`)?.focus();
  }, [tab]);
  const mail = useMailRoute();
  const assistant = known.assistants[0] ?? null;
  const owing = known.seats.filter((s) => s.obligations.open > 0);
  const top = (
    <>
      {head}
      <View style={styles.top} testID="org-panel-person">
        <View style={styles.figures}>
          <Figure value={known.open} words="Owes" />
          <Figure value={known.overdue} words="Overdue" hot={known.overdue > 0} />
          <Figure value={known.assistants.length} words="Bots" />
        </View>
        {mail !== undefined || assistant !== null ? (
          <View style={styles.acts}>
            {mail !== undefined ? <Button kind="primary" label={`Mail ${known.name}`} onPress={mail.openMail} testID="org-panel-mail" /> : null}
            {assistant !== null ? (
              <Button kind="quiet" label={`Ask ${assistant.name} instead`} onPress={() => onPick({ kind: "actor", id: assistant.id })} testID="org-panel-ask" />
            ) : null}
          </View>
        ) : null}
        <ViewSwitch<PersonTab>
          options={[
            { value: "overview", label: "Overview" },
            { value: "owes", label: `Owes · ${known.open}` },
            { value: "bots", label: `Bots · ${known.assistants.length}` },
          ]}
          value={tab}
          onChange={(next) => {
            switched.current = true;
            setTab(next);
          }}
          label="Show"
          optionTestID={(value) => `org-person-tab-${value}`}
        />
      </View>
    </>
  );
  if (tab === "overview") {
    const tail = (
      <>
        <View>
          <GroupHeading>Assistant</GroupHeading>
          {assistant === null ? (
            <Text variant="rowSub">No assistant. Their mail and asks come to them.</Text>
          ) : (
            <ListGroup>
              {known.assistants.map((a) => (
                <ListRow
                  key={a.id}
                  face={<Mini member={memberOf(a.id)} />}
                  title={a.name}
                  sub="Holds assistant powers for them"
                  onPress={() => onPick({ kind: "actor", id: a.id })}
                  testID={`org-panel-assistant-${a.id}`}
                />
              ))}
            </ListGroup>
          )}
        </View>
        <View>
          <GroupHeading>Waiting on others</GroupHeading>
          {known.waiting === 0 ? (
            <Text variant="rowSub">Nothing open.</Text>
          ) : (
            <ListGroup>
              {known.seats
                .filter((s) => s.obligations.waiting > 0)
                .map((s) => (
                  <ListRow
                    key={s.id}
                    title={s.title ?? s.id}
                    sub={<RowFact wrap>Asks this seat sent that others owe</RowFact>}
                    side={<StatusWords tone="waiting">{`${s.obligations.waiting} waiting`}</StatusWords>}
                  />
                ))}
            </ListGroup>
          )}
        </View>
      </>
    );
    return <>{seats(top, tail)}</>;
  }
  return (
    <ScrollView contentContainerStyle={styles.body}>
      {top}
      {tab === "owes" ? (
        <View style={styles.section} testID="org-person-owes">
          {owing.length === 0 ? (
            <Text variant="rowSub">They owe nothing right now.</Text>
          ) : (
            <ListGroup>
              {owing.map((s) => (
                <ListRow
                  key={s.id}
                  title={s.title ?? s.id}
                  sub={<RowFact wrap>{`${s.obligations.open} open · ${s.obligations.working} working · ${s.obligations.waiting} waiting`}</RowFact>}
                  side={s.obligations.overdue > 0 ? <StatusWords tone="blocked">{`${s.obligations.overdue} overdue`}</StatusWords> : <StatusWords tone="waiting">Open</StatusWords>}
                />
              ))}
            </ListGroup>
          )}
          <Text variant="rowSub">{assistant !== null ? `${assistant.name} can close routine ones with its powers.` : "Only they can close these."}</Text>
        </View>
      ) : (
        <View style={styles.section} testID="org-person-bots">
          {known.assistants.length === 0 ? (
            <Text variant="rowSub">No bot acts for them.</Text>
          ) : (
            <ListGroup>
              {known.assistants.map((a) => {
                const member = memberOf(a.id);
                return (
                  <ListRow
                    key={a.id}
                    face={<Mini member={member} />}
                    title={a.name}
                    sub={member !== null ? <BotState status={member.status} /> : "Assistant"}
                    label={member !== null ? `${a.name}, ${stateWords(member.status)}` : undefined}
                    onPress={() => onPick({ kind: "actor", id: a.id })}
                    testID={`org-panel-bot-${a.id}`}
                  />
                );
              })}
            </ListGroup>
          )}
        </View>
      )}
    </ScrollView>
  );
}

function stateWords(status: string): string {
  if (status === "offline") return "Offline";
  if (status === "paused") return "Paused";
  if (status === "never") return "Not started";
  return status === "idle" ? "Idle, answers its mail" : "Online";
}

export function BotState({ status }: { status: string }) {
  const words = stateWords(status);
  if (status === "never") return <Text variant="rowSub">{words}</Text>;
  return <StatusWords tone={status === "offline" ? "blocked" : status === "paused" ? "waiting" : "ok"}>{words}</StatusWords>;
}

function Mini({ member }: { member: CastMember | null }) {
  const styles = useThemedStyles(makeStyles);
  return <View style={styles.mini}>{member !== null ? <OfficeAvatar member={member} size={24} /> : null}</View>;
}

function Figure({ value, words, hot = false }: { value: number | string; words: string; hot?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.figure}>
      <Text variant="rowSub">{words}</Text>
      <Text variant="paneTitle" style={hot ? styles.hot : undefined}>
        {value}
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    body: { paddingHorizontal: space.x4, paddingTop: space.x4, paddingBottom: space.x6, gap: space.x5 },
    top: { gap: space.x4 },
    figures: { flexDirection: "row", gap: space.x2 },
    figure: { flex: 1, minWidth: 0, paddingVertical: space.x2, paddingHorizontal: space.x3, borderRadius: radii.popup, borderWidth: 1, borderColor: colors.line },
    hot: { color: colors.critText },
    acts: { flexDirection: "row", flexWrap: "wrap", gap: space.x2 },
    section: { gap: space.x2 },
    // Office art stays light in both schemes: its tile is the art's paper.
    mini: { width: ROW_FACE, height: ROW_FACE, borderRadius: radii.control, backgroundColor: officeArt.bubble, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  });
