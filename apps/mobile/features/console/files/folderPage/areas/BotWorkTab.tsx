/** The Activity tab of a bot on Tex's system: its work list, or what the tab shows today where there is no list to read. */

import type { ReactNode } from "react";
import { EmptyState } from "../../../../design/components/EmptyState";
import { Loading } from "../../../../design/components/Loading";
import { BotWorkList } from "./BotWorkList";
import type { Bot } from "./bots";
import { useBotWork } from "./useBotWork";
import type { BotRunIO } from "./useBotRunIO";

export function BotWorkTab({ io, bot, mayAct, onSolid, otherwise }: { io: BotRunIO | undefined; bot: Bot; mayAct: boolean; onSolid: (on: boolean) => void; otherwise: ReactNode }) {
  const { work, act, reload } = useBotWork(io, bot.slug);
  if (work.state === "none") return <>{otherwise}</>;
  if (work.state === "loading") return <Loading words={`Reading what ${bot.name} is working on`} />;
  if (work.state === "failed") return <EmptyState headline="Couldn't read its work" detail={work.why} action={{ label: "Try again", onPress: () => void reload(), testID: "bot-work-again" }} testID="bot-work-failed" />;
  return <BotWorkList bot={bot.name} items={work.items} mayAct={mayAct} act={act} onSolid={onSolid} />;
}
