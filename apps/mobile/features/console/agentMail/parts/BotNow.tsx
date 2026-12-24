/** How the bot a chat is with is doing, in its details: what it is up to or what is wrong, and the model it runs on. */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useColors } from "../../../design/theme";
import { botStateOf, statusWords, triesAgain, useBotStates } from "../data/botState";
import type { MailParty } from "../data/types";
import { useMailLook } from "./look";
import { Fact, Section } from "./Section";

/** `known` is what its card and check-ins say, for a bot whose state is not told here. `children` go under its status. */
export function BotNow({ party, known, children }: { party: MailParty; known: string | null; children?: ReactNode }) {
  useBotStates();
  const colors = useColors();
  const look = useMailLook();
  const sign = botStateOf(party);
  const status = statusWords(sign) ?? known;
  const again = triesAgain(sign);
  return (
    <>
      {status === null && !children ? null : (
        <Section head="Now" testID="agent-mail-bot-now">
          {status === null ? null : <Fact label="Status" value={status} testID="agent-mail-bot-status" />}
          {children}
        </Section>
      )}
      {sign?.model === undefined ? null : (
        <Section head="Runs on" testID="agent-mail-bot-model">
          <Fact label="Model" value={sign.first === undefined ? sign.model : `${sign.model}, its backup`} />
          {sign.first !== undefined ? <Fact label="First choice" value={sign.first} /> : sign.backup === undefined ? null : <Fact label="Backup" value={sign.backup ?? "None"} />}
          {again === null ? null : (
            <View style={styles.line}>
              <Text style={{ color: colors.muted, fontSize: look.meta, lineHeight: 18 }}>{again}</Text>
            </View>
          )}
        </Section>
      )}
    </>
  );
}

const styles = StyleSheet.create({ line: { paddingHorizontal: space.x5, paddingTop: space.x1 } });
