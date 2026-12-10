import { ScrollView, View } from "react-native";
import { Text } from "../design/components/Text";
import { useColors } from "../design/theme";
import { CellDisplay } from "../console/files/sheet/CellDisplay";
import { PersonFace } from "../console/faces/PersonFace";

/**
 * Someone's picture with no photo or workspace icon: the Supa mark on the
 * handle's colour, never a letter (UI/UX guide, 3-components, "Someone's
 * picture"). Shows a sheet's person column and the face at the guide's three
 * sizes, as the vault's people rows (28) and the admin account head (28) draw
 * it. Invented names only; nothing here reads the control plane.
 *
 * `/e2e-fixture?screen=faces`
 */
const PEOPLE = ["Ada Lovelace", "Lin Park", "Jon Reyes", "Maya Okafor"];

export function FacesFixture() {
  const colors = useColors();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ground }} contentContainerStyle={{ padding: 24, gap: 20, maxWidth: 720 }} testID="faces-fixture">
      <Text variant="eyebrow">Sheet · Owner column</Text>
      <View style={{ gap: 10 }}>
        {PEOPLE.map((name) => (
          <View key={name} style={{ height: 28, justifyContent: "center" }}>
            <CellDisplay type="person" text={name} optionIndex={0} />
          </View>
        ))}
      </View>
      <Text variant="eyebrow">Face at 20 / 24 / 28</Text>
      {PEOPLE.map((name) => (
        <View key={name} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <PersonFace name={name} size={20} />
          <PersonFace name={name} size={24} />
          <PersonFace name={name} size={28} />
          <Text>{name}</Text>
        </View>
      ))}
    </ScrollView>
  );
}
