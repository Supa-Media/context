import type { ReactNode } from "react";
import { View } from "react-native";
import { OwnerFace } from "@context/bots/host/faces";
import { areaTitle } from "@context/bots/host/folder";
import { Icon, ListGroup, ListRow, Loading, ROW_FACE, Text } from "@context/sdk/screens";
import { botPlaceWords } from "./botPlace";
import type { Bot } from "./bots";
import type { BotsPageProps } from "./BotsPage";
import type { BotDirectory } from "./useBotDirectory";

interface Props extends Pick<BotsPageProps, "faceOf" | "open"> {
  directory: BotDirectory;
  bots: readonly Bot[];
  adder: ReactNode;
  selected: string | null;
  onBot: (bot: Bot) => void;
}

/** No per-row subscriptions, thread previews, area summaries or status calls. */
export function BotDirectoryRows({ directory, bots, open, faceOf, onBot, adder, selected }: Props) {
  const { folders, cards, create, waiting, problem } = directory;
  const byPath = new Map(cards.map(row => [row.path, row]));
  return (
    <View testID="bots-directory">
      {!folders.length && !bots.length ? <Text variant="treeMeta">No bots yet.</Text> : null}
      <ListGroup>
        {folders.map(row => (
          <ListRow key={row.path} icon="folder" title={areaTitle(row.name)} side={<Icon name="chevronRight" size={16} />}
            onPress={() => open(row.path)} testID={`bots-folder-${row.path}`} />
        ))}
        {bots.map(bot => {
          const card = byPath.get(bot.card.path);
          return (
            <ListRow key={card?.noteId ?? bot.card.path} title={bot.name}
              face={<OwnerFace face={faceOf(bot.ownerLine)} size={ROW_FACE} />}
              sub={botPlaceWords(card?.properties, bot.mine)} picked={bot.slug === selected}
              onPress={() => onBot(bot)} testID={`areas-bot-${bot.name}`} />
          );
        })}
        {create ? <ListRow icon="plus" title="Create bot" onPress={create} idle={waiting} testID="bots-create" /> : null}
        {adder}
      </ListGroup>
      {waiting ? <Loading words="Opening" /> : null}
      {problem ? <Text role="alert">{problem}</Text> : null}
    </View>
  );
}
