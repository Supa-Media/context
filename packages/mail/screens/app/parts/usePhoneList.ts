import type { RefObject } from "react";
import type { View } from "react-native";
import { useKeepsFocus } from "@context/mail/host/draw";
import { usePhoneMailList } from "@context/mail/host/start";

type OpenNew = NonNullable<Parameters<typeof usePhoneMailList>[1]>;

/** Mail's list as one of the phone's tabs: `shown` for the bar of tabs, and the keyboard back on Search once `searching` ends. */
export function usePhoneList({ root, inShell, shown, searching, openNew }: { root: RefObject<View | null>; inShell: boolean; shown: boolean; searching: boolean; openNew: OpenNew }): void {
  useKeepsFocus(root, inShell ? String(searching) : "", '[data-testid="agent-mail-find"]');
  usePhoneMailList(inShell && shown, openNew);
}
