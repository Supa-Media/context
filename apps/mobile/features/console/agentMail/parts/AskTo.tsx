/**
 * Over the box in a group chat: who the message asks (SUPA-493; Dev, 2026-12-27: "yeah tag makes more sense"). A tag in
 * the words picks them too. A new topic can ask several, each in a thread of their own; a reply asks one. With no one
 * picked the message asks nobody, and the line under it says so before it is sent.
 */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { Menu } from "../../../design/components/Menu";
import { useMenuAnchor } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { NO_ONE } from "../data/asking";
import { namesOf, shownName } from "../data/names";
import type { MailParty } from "../data/types";
import { useMailLook } from "./look";

const NOBODY = "to-no-one";

export function AskTo({ parties, asked, several, onAsk }: { parties: readonly MailParty[]; asked: readonly string[]; /** More than one can be picked. */ several: boolean; onAsk: (asked: readonly string[]) => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const trigger = useMenuAnchor();
  const [menu, setMenu] = useState<Anchor | null>(null);
  const names = asked.length === 0 ? "no one" : namesOf(asked.flatMap((id) => parties.find((each) => each.id === id) ?? []));
  return (
    <View style={styles.line} testID="agent-mail-ask-to">
      <Text style={[styles.muted, { fontSize: look.sub }]}>To</Text>
      <View ref={trigger.ref}>
        <Button kind="quiet" size={look.compact ? "lg" : "sm"} label={names} accessibilityLabel={`To ${names}. Change who this asks`} hasPopup="menu" expanded={menu !== null} onPress={() => trigger.measure(setMenu)} icon={({ size, color }) => <Icon name="chevronDown" size={size} color={color} />} testID="agent-mail-ask-to-pick" />
      </View>
      {asked.length > 0 ? null : <Text role="status" style={[styles.warn, { fontSize: look.sub }]} testID="agent-mail-ask-to-no-one">{NO_ONE}</Text>}
      {menu === null ? null : (
        <Menu<string>
          items={[
            ...parties.map((each) => ({ id: each.id, label: shownName(each), checked: asked.includes(each.id), testID: `agent-mail-ask-to-${each.id}` })),
            { id: NOBODY, label: "No one, just an update", checked: asked.length === 0, separatorBefore: true, testID: "agent-mail-ask-to-nobody" },
          ]}
          anchor={menu}
          onSelect={(id) => {
            setMenu(null);
            onAsk(id === NOBODY ? [] : !several ? [id] : asked.includes(id) ? asked.filter((each) => each !== id) : [...asked, id]);
          }}
          onDismiss={() => setMenu(null)}
        />
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    line: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2, paddingBottom: space.x2 },
    muted: { color: colors.muted },
    warn: { color: colors.text2, flexShrink: 1 },
  });
