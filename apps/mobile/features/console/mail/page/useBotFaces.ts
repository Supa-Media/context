/**
 * Faces for Agent Mail: a person by their own face, a bot by the logo its card names, anyone else as an agent. One
 * card read per bot for the whole page (the list's rows and the open thread draw the same faces), none at all for a
 * bot the Areas page already drew this session (`botPictures.ts`; Dev2, 2026-11-26: "can we have it be instant? like
 * the person images? also for mail we should show the images on the left").
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { knownAvatar, readAvatar, readPicture, themedCardKey, type FacePicture } from "../../faces/botPictures";
import { useScheme } from "../../../design/theme";
import type { Face } from "../../files/folderPage/Glyphs";
import { cardSlug } from "../../files/folderPage/cards";
import { avatarOf, botCardOf, isPersonName, type Conversation } from "./model";
import { botIdentityFor, botsVersion, isAppName, shownAgentName, subscribeBots } from "../../faces/botIdentity";
import { isContextSender } from "../../faces/ContextFace";
import { helperOfBot, helperParts } from "../../faces/helperName";
import { splitApp } from "@context/shared/src/mail.cjs";
import type { MailNoteIO } from "./MailThread";

/** A mail name as words: `grok-bot` → "Grok Bot". */
function titleOf(slug: string): string {
  return slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Each bot this mail is with, by its mail name, and its card: `grok-bot` → `bots/grok-bot/about.md`. */
export function botCardsOf(conversations: readonly Pick<Conversation, "path" | "place">[]): Map<string, string> {
  const cards = new Map<string, string>();
  for (const each of conversations) {
    const card = botCardOf(each);
    if (card !== null && each.place.kind === "bot" && !cards.has(each.place.bot)) cards.set(each.place.bot, card);
  }
  return cards;
}

/**
 * `name`'s face, and `app` the app its line was signed with (`Claude Code · @seyi`): a bot with a card, or one the
 * workspace's bot directory knows, is drawn by its own logo, else its character; a sender named for its app is its
 * person's face. Never an app's mark or a robot (Seyi, 2026-12-05, replacing Dev's Claude mark of 2026-11-26).
 */
export type FaceOf = ((name: string, app?: string | null) => Face) & {
  /** Whether `name` is a bot with a card here: its lines are its own, so the app it wrote from is not said beside it. */
  readonly isBot?: (name: string) => boolean;
};

export function useBotFaces(conversations: readonly Conversation[], io: MailNoteIO, workspaceId: string): FaceOf {
  const cards = useMemo(() => botCardsOf(conversations), [conversations]);
  const cardsKey = [...cards].map(([bot, card]) => `${bot}=${card}`).join("\n");
  // A card's dark-screen logo is drawn on a dark screen (Dev, 2026-11-27), so what a card names is kept per theme.
  const scheme = useScheme();
  const cardKey = useCallback((card: string) => themedCardKey(`${workspaceId}|${card}`, scheme), [workspaceId, scheme]);
  const readLeaf = useCallback(
    (card: string) => readAvatar(cardKey(card), async () => {
      const note = await io.read(card);
      return note.encrypted === true ? "" : avatarOf(note.text, scheme);
    }),
    [cardKey, io, scheme],
  );
  // Redrawn as each card answers; what this session already knows is drawn from the first frame, and every card is
  // read again each time the page opens, so a logo changed since is drawn (Dev, 2026-11-26: Agent Mail kept drawing a
  // bot's old logo after its card named a new one).
  const [, setAnswered] = useState(0);
  useEffect(() => {
    let live = true;
    for (const card of cards.values()) {
      const before = knownAvatar(cardKey(card));
      void readLeaf(card).then((leaf) => live && leaf !== before && setAnswered((count) => count + 1));
    }
    return () => {
      live = false;
    };
    // `cardsKey` stands for `cards`, which is a new map whenever the list is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardsKey, cardKey, readLeaf]);

  // The workspace's bots, read once for the console (`faces/useBotDirectory.ts`): a face drawn before they came is drawn again.
  const directory = useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  const faceOf = useCallback(
    (name: string, app?: string | null): Face => {
      if (isPersonName(name)) return { kind: "person", name };
      // A bot's helper (`claude-via-grok-bot-a3f1`): its own mark, with its bot's face at the corner.
      const helper = helperParts(name);
      if (helper !== null && !cards.has(cardSlug(name))) {
        const bot = [...cards.keys()].find((slug) => helperOfBot(helper, slug));
        return { kind: "helper", helper: helper.helper, via: bot === undefined ? { kind: "bot", name: titleOf(helper.bot), src: null } : faceOf(bot) };
      }
      const card = cards.get(cardSlug(name));
      // The workspace's bot directory first (Seyi, 2026-12-05): a bot known by the name its line was signed with is
      // its own name and logo, whatever app it wrote from.
      if (card === undefined) {
        const bot = botIdentityFor(name);
        if (bot !== undefined) return { kind: "bot", name: bot.name, src: bot.src };
      }
      // Context's own mail (its setup checks) is drawn as Context, unless a bot's card is named that.
      if (card === undefined && isContextSender(name, app)) return { kind: "context" };
      // Any other sender with no card: never the app it signed with (a Claude mark, a robot). A sender named for its
      // app ("cursor") is its person's own connection, drawn as them; any other, by its own character.
      if (card === undefined) {
        const signed = splitApp(app ?? null);
        if (signed.owner !== null && (isAppName(name) || (signed.app !== null && cardSlug(signed.app) === cardSlug(name)))) return { kind: "person", name: signed.owner };
        return { kind: "bot", name: shownAgentName(name), src: null };
      }
      const read = io.picture;
      // A bot with a card but no logo (or none readable here): its character, never the robot.
      const shown = botIdentityFor(name)?.name ?? titleOf(name);
      if (read === undefined) return { kind: "bot", name: shown, src: null };
      const leaf = knownAvatar(cardKey(card));
      if (leaf === "") return { kind: "bot", name: shown, src: null };
      const logo = (named: string): FacePicture => ({ key: io.pictureKey?.(named) ?? `${card}|${named}`, read: () => read(card, named) });
      if (leaf !== undefined) return { kind: "agent", name: shown, picture: logo(leaf) };
      // The card isn't read yet: the face waits for it, drawn plain rather than as a robot that then becomes the logo.
      return {
        kind: "agent",
        name: shown,
        picture: {
          key: `${cardKey(card)}|card`,
          read: async () => {
            const named = await readLeaf(card);
            return named === "" ? null : readPicture(logo(named));
          },
        },
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cardsKey, cardKey, io, readLeaf, directory],
  );
  return useMemo(() => Object.assign((name: string, app?: string | null) => faceOf(name, app), { isBot: (name: string) => !isPersonName(name) && (cards.has(cardSlug(name)) || helperParts(name) !== null) }), [faceOf, cards]);
}
