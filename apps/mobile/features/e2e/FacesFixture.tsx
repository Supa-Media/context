import { ScrollView, useWindowDimensions, View } from "react-native";
import { Text } from "../design/components/Text";
import { useColors } from "../design/theme";
import { CellDisplay } from "../console/files/sheet/CellDisplay";
import { PersonFace } from "../console/faces/PersonFace";
import { BotAvatar } from "../console/faces/BotAvatar";

/**
 * Someone's picture with no photo or workspace icon: a brush drawing on the
 * handle's colour, never a letter (UI/UX guide, 3-components, "Someone's
 * picture"). Shows a sheet's people table, the face at the guide's three sizes and
 * bots with no logo, as the vault's people rows (28) and the admin account head (28) draw
 * it. Invented names only; nothing here reads the control plane.
 *
 * `/e2e-fixture?screen=faces`
 */
const PEOPLE = [
  "Ada Lovelace", "Lin Park", "Jon Reyes", "Maya Okafor", "Tomi Adeyemi", "Kim Sato", "Ruth Bell", "Zay Okoro",
  "Bea Lund", "Cal Ortiz", "Dina Haddad", "Eli Moss", "Grace Hart", "Hugo Lam", "Ines Varga", "Jules Noor",
];
const ROLES = ["Owner", "Editor", "Member", "Editor", "Member", "Owner", "Member", "Editor"];
const BOTS = ["Atlas", "Ledger", "Scout", "relay", "Quill", "Muse", "Pixel", "sage"];

/** A row of a sheet's people table: the owner cell, a role and a workspace, as a real sheet draws them. */
function SheetRow({ name, index }: { name: string; index: number }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", height: 32, borderBottomWidth: 1, borderColor: colors.line, gap: 12 }}>
      <View style={{ flex: 2, minWidth: 0 }}>
        <CellDisplay type="person" text={name} optionIndex={0} />
      </View>
      <Text variant="rowSub" style={{ flex: 1 }}>{ROLES[index % ROLES.length]}</Text>
      <Text variant="rowSub" style={{ flex: 1 }}>{index % 3 === 0 ? "@acme" : index % 3 === 1 ? "@town-choir" : "@kim"}</Text>
    </View>
  );
}

export function FacesFixture() {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const phone = width < 700;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ground }} contentContainerStyle={{ padding: phone ? 16 : 32, gap: 24 }} testID="faces-fixture">
      <View style={{ flexDirection: phone ? "column" : "row", gap: 32 }}>
        <View style={{ flex: 3, gap: 8 }}>
          <Text variant="listGroup">Sheet, Owner column</Text>
          {PEOPLE.map((name, index) => (
            <SheetRow key={name} name={name} index={index} />
          ))}
        </View>
        <View style={{ flex: 2, gap: 8 }}>
          <Text variant="listGroup">Faces at 20, 24 and 28</Text>
          {PEOPLE.map((name) => (
            <View key={name} style={{ flexDirection: "row", alignItems: "center", gap: 12, height: 32 }}>
              <PersonFace name={name} size={20} />
              <PersonFace name={name} size={24} />
              <PersonFace name={name} size={28} />
              <Text>{name}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={{ gap: 8 }}>
        <Text variant="listGroup">Bots with no logo</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 20 }}>
          {BOTS.map((name) => (
            <View key={name} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <BotAvatar bot={{ name, src: null }} size={24} />
              <Text>{name}</Text>
            </View>
          ))}
        </View>
      </View>
    </ScrollView>
  );
}
