import { Linking } from "react-native";

export function openMessages(href: string): void {
  void Linking.openURL(href).catch(() => undefined);
}
