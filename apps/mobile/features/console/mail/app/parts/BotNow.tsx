/** How a bot is doing, in its panel: what it is up to or what is wrong, and the model it runs on. */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import type { StatusTone } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useColors } from "../../../../design/theme";
import type { BotSign } from "@context/shared/src/botSign.cjs";
import { statusWords, triesAgain } from "../data/botState";
import { useMailLook } from "./look";
import { Fact, Section } from "./Section";

/**
 * `known` is what its card and check-ins say, for a bot whose state is not told here. `where` is which computer it runs on
 * or waits for, said before either. `trouble` is what is wrong and
 * its fix, in place of the status line. `children` go under its status.
 */
export function BotNow({ sign, known, where = null, tone, trouble, children }: { sign: BotSign | undefined; known: string | null; where?: string | null; /** The icon `known` draws. */ tone?: StatusTone; trouble?: ReactNode; children?: ReactNode }) {
  const colors = useColors();
  const look = useMailLook();
  const status = where ?? statusWords(sign) ?? known;
  const again = triesAgain(sign);
  return (
    <>
      {status === null && !trouble && !children ? null : (
        <Section head="Now" testID="agent-mail-bot-now">
          {trouble ? <View style={styles.line}>{trouble}</View> : status === null ? null : <Fact label="Status" value={status} tone={tone} testID="agent-mail-bot-status" />}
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
