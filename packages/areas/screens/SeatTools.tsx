/** What a row and a box both draw of an area: who holds it, its •••, and its menu on a right-click. */
import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useRightClick } from "@context/sdk/folder/parts";
import { Button, EmptyState, Icon } from "@context/sdk/screens";
import type { AreasPageProps, Seat } from "./contract";

/** "Ada + Atlas": the owner, and who acts for them. */
export function holders(seat: Seat, label: AreasPageProps["label"]): string {
  if (seat.owner === null) return "No owner";
  return `${label(seat.owner)}${seat.delegate === null ? "" : ` + ${seat.delegate}`}`;
}

/** "3 sub-areas". */
export function countWords(count: number, one = "sub-area"): string {
  return `${count} ${one}${count === 1 ? "" : "s"}`;
}

export function SeatMore({ seat, title, compact, onMenu, testID }: Pick<AreasPageProps, "compact" | "onMenu"> & { seat: Seat; title: string; testID?: string }) {
  return (
    <Button
      kind="icon"
      size={compact ? "lg" : "sm"}
      hasPopup="menu"
      label={`Options for ${title}`}
      icon={({ size, color }) => <Icon name="more" size={size} color={color} />}
      onPress={(event) => onMenu(seat, event)}
      testID={testID}
    />
  );
}

export function SeatArea({ seat, onMenu, style, children, testID }: Pick<AreasPageProps, "onMenu"> & { seat: Seat; style?: StyleProp<ViewStyle>; children: ReactNode; testID?: string }) {
  const { ref } = useRightClick((at) => {
    onMenu(seat, at);
    return true;
  });
  return (
    <View ref={ref as never} style={style} testID={testID}>
      {children}
    </View>
  );
}

/** The open area holds no others. */
export function NoAreas({ tree, inside, onAdd }: Pick<AreasPageProps, "tree" | "inside" | "onAdd">) {
  return (
    <EmptyState
      headline={inside ? "No sub-areas yet" : "No areas yet"}
      detail={inside ? "Split this area where a part of it needs its own owner or its own number." : "An area is a part of the work with one owner and one number to watch."}
      {...(onAdd === null ? {} : { action: { label: addWords(inside), onPress: () => onAdd(tree.seat), testID: "area-add" } })}
    />
  );
}

export const addWords = (inside: boolean) => (inside ? "Add a sub-area" : "Add an area");

/** What a screen reader hears of an area: who holds it and how to reach them, then its number. */
export function spokenArea(page: Pick<AreasPageProps, "label" | "reach">, seat: Seat, title: string, number: string): string {
  const reach = seat.owner === null ? "" : page.reach(seat.owner);
  return [title, holders(seat, page.label), reach, number].filter((each) => each !== "").join(", ");
}
