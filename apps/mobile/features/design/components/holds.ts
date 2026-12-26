import { Platform } from "react-native";

/**
 * `accessible` for a view that only holds other things: a dialog's backdrop and its card. A phone reads an
 * accessible view as one element and skips everything in it, so VoiceOver found "Close" and nothing else in the
 * share dialog (SUPA-344). A browser is left as it was.
 */
export const HOLDS: boolean | undefined = Platform.OS === "web" ? undefined : false;
