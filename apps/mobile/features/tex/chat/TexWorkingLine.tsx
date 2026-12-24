import { useEffect, useState } from "react";
import { StyleSheet } from "react-native";
import { Loading } from "../../design/components/Loading";
import { space } from "../../design/tokens";
import { LONG_TURN_MS, TEX_STILL_WORKING, TEX_WORKING } from "./appChatRun";

/**
 * The one line under the chat while Tex works: the # writing itself, and that Tex is on it. It never says which step
 * Tex is on or how long it has been (Dev, 2026-12-24: "nobody cares about the exact steps its taking"). After a minute
 * the words change once, so a slow answer does not look like a stuck one.
 */
export function TexWorkingLine({ since, testID }: { /** When the turn began, in epoch milliseconds. */ since: number; testID?: string }) {
  const [long, setLong] = useState(() => Date.now() - since >= LONG_TURN_MS);
  useEffect(() => {
    const left = since + LONG_TURN_MS - Date.now();
    setLong(left <= 0);
    if (left <= 0) return;
    const timer = setTimeout(() => setLong(true), left);
    return () => clearTimeout(timer);
  }, [since]);
  return <Loading words={long ? TEX_STILL_WORKING : TEX_WORKING} size="chat" style={styles.line} testID={testID} />;
}

const styles = StyleSheet.create({
  line: { alignSelf: "flex-start", minHeight: 32, paddingVertical: 0, marginTop: space.x2 },
});
