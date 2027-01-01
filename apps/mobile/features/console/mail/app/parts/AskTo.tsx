/**
 * Over the box in a group chat: who the message asks (SUPA-493; Dev, 2026-12-27: "yeah tag makes more sense"). A tag in
 * the words picks them too. A new topic can ask several, each in a thread of their own; a reply asks one. With no one
 * picked the message asks nobody, and the line under it says so before it is sent.
 */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Menu } from "../../../../design/components/Menu";
import { useMenuAnchor } from "../../../../design/components/menuAnchor";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { NO_ONE } from "../data/asking";
import { allNames, shownName } from "../data/names";
import type { MailParty } from "../data/types";
import { useMailLook } from "./look";

const NOBODY = "to-no-one";
/** As many letters of names as fit on the button at a phone's width. */
const FITS = 30;

export function AskTo({ parties, asked, several, tagged = [], onAsk }: { parties: readonly MailParty[]; asked: readonly string[]; /** More than one can be picked. */ several: boolean; /** Those tagged in the words, who are who it asks: the words are what changes them. */ tagged?: readonly string[]; onAsk: (asked: readonly string[]) => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const colors = useColors();
  const trigger = useMenuAnchor();
  const [menu, setMenu] = useState<Anchor | null>(null);
  const called = (ids: readonly string[]) => ids.flatMap((id) => parties.find((each) => each.id === id) ?? []);
  const all = allNames(called(asked));
  const long = asked.length > 1 && all.length > FITS;
  // Every name is in view: more than fit on the button are written out beside it.
  const names = asked.length === 0 ? "no one" : long ? `${asked.length} names` : all;
  if (tagged.length > 0) {
    const left = called(tagged.filter((id) => !asked.includes(id)));
    return (
      <View style={styles.line} testID="agent-mail-ask-to">
        <Text role="status" style={[styles.muted, styles.warn, { fontSize: look.sub }]} testID="agent-mail-ask-to-tagged">{`To ${all}${left.length === 0 ? "" : `. A reply asks one, so ${allNames(left)} won’t be asked.`}`}</Text>
      </View>
    );
  }
  return (
    <View style={styles.line} testID="agent-mail-ask-to">
      <Text style={[styles.muted, { fontSize: look.sub }]}>To</Text>
      <View ref={trigger.ref} style={styles.key}>
        <Button kind="quiet" size={look.compact ? "lg" : "sm"} label={names} accessibilityLabel={`To ${all || names}. Change who this asks`} hasPopup="menu" expanded={menu !== null} onPress={() => trigger.measure(setMenu)} trailing={<Icon name="chevronDown" size={look.icon} color={colors.accent} />} testID="agent-mail-ask-to-pick" />
      </View>
      {asked.length > 0 ? null : <Text role="status" style={[styles.warn, { fontSize: look.sub }]} testID="agent-mail-ask-to-no-one">{NO_ONE}</Text>}
      {!long ? null : <Text style={[styles.warn, { fontSize: look.sub }]} testID="agent-mail-ask-to-names">{all}</Text>}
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
    key: { maxWidth: "100%", flexShrink: 1 },
    muted: { color: colors.muted },
    warn: { color: colors.text2, flexShrink: 1 },
  });
