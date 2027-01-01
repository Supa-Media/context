/**
 * Who holds things here, as a page draws them: their cards, their faces and the reader's own handle. The Areas page and
 * the bots page both draw holders, so this is beside their folders and needs neither.
 */

import { useCallback, useEffect, useState } from "react";
import { useScheme } from "../../../design/theme";
import type { ListNote } from "../listBlock/model";
import type { OwnerSearch } from "../owners";
import { noteAvatar, themedCardKey } from "../../faces/botPictures";
import { botIdentityFor, shownAgentName } from "../../faces/botIdentity";
import type { Face } from "./Glyphs";
import { avatarFor, cardOf, cardPath, cardSlug, type Card } from "./cards";
import { useAreaCards } from "./useAreaCards";
import type { FolderPageHost } from "./useFolderPage";

export interface HoldersInput {
  /** The Areas folder, by job; the cards sit beside it. */
  root: string;
  folder: string;
  notes: readonly ListNote[];
  /** The workspace's agents (`agents:`). */
  agents: readonly string[];
  people: OwnerSearch;
  /** A holder's face before their card is read. */
  faceOf: (owner: string | null) => Face;
  host?: FolderPageHost;
  /** The bots page's one-level directory: it holds the cards and the reader's handle already, so neither is read. */
  directory?: { readonly me?: string };
}

export interface Holders {
  /** The page's notes with the cards beside them. */
  cardNotes: readonly ListNote[];
  cardFor: (holder: string, kind: Card["kind"]) => ReturnType<typeof cardOf>;
  faceOf: (owner: string | null) => Face;
  /** A mail note's sender by the note's name: a bot's face, or null for anybody else. */
  senderFace: (sender: string) => Face | null;
  /** The reader's own `@handle`. */
  me: string | undefined;
}

/** The reader's handle as each owner search last gave it: going between the Areas and bots folders draws theirs at once. */
const handles = new WeakMap<OwnerSearch, string | undefined>();

export function useHolders({ root, folder, notes, agents, people, faceOf: plainFace, host, directory }: HoldersInput): Holders {
  // Who a new conversation in an area's mail is from: the reader's own @handle, as the owner search knows them.
  const [handleFound, setMyHandle] = useState<string | undefined>(() => handles.get(people));
  useEffect(() => {
    if (directory) return;
    let live = true;
    people("", [])
      .then((found) => {
        const mine = found.people.find((person) => person.isMe && person.value.startsWith("@"))?.value;
        handles.set(people, mine);
        if (live) setMyHandle(mine);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [people, directory]);
  const myHandle = directory ? directory.me : handleFound;

  // The `people/` cards sit beside the areas, so an area's own page reads them from the Areas folder.
  const cardNotes = useAreaCards(directory ? undefined : host?.source, root, folder, notes);
  const cardFor = useCallback(
    (holder: string, kind: Card["kind"]) => cardOf(holder, kind, root, cardNotes),
    [root, cardNotes],
  );
  // A bot whose card names its logo is drawn as that logo, read through its card (the owner, 2026-11-25).
  const readPicture = host?.source.readPicture;
  const keptPicture = host?.source.keptPicture;
  // A logo made for one theme is drawn by its card's other one in the other (Dev, 2026-11-27).
  const scheme = useScheme();
  const faceOf = useCallback(
    (owner: string | null): Face => {
      const plain = plainFace(owner);
      // An agent with no logo here is its character, never the robot (Seyi, 2026-12-05).
      const face: Face = owner !== null && plain.kind === "agent" && plain.picture === undefined ? { kind: "agent", name: botIdentityFor(owner)?.name ?? shownAgentName(owner) } : plain;
      if (owner === null || readPicture === undefined) return face;
      // A bot is known by its card too: `Tex Quality · Tex reply quality` is on the agents list as Tex Quality (Dev, 2026-11-26).
      const written = cardFor(owner, "agent");
      if (face.kind !== "agent" && (written.creates || written.kind !== "agent")) return face;
      const avatar = avatarFor(written, scheme);
      // A bot with no logo is its character, never the robot (Seyi, 2026-12-05): it still has a name.
      const shown = botIdentityFor(owner)?.name ?? shownAgentName(owner);
      if (avatar === "") return { kind: "bot", name: shown, src: null };
      const card = cardPath(root, owner, cardNotes);
      const workspace = host?.workspaceId ?? "";
      // Agent Mail draws this bot from here without reading its card again (`botPictures.ts`), in either theme.
      noteAvatar(themedCardKey(`${workspace}|${card}`, "light"), avatarFor(written, "light"));
      noteAvatar(themedCardKey(`${workspace}|${card}`, "dark"), avatarFor(written, "dark"));
      return {
        kind: "agent",
        name: shown,
        picture: { key: `${workspace}|${avatar}`, read: () => readPicture(card, avatar), ...(keptPicture === undefined ? {} : { kept: () => keptPicture(avatar) }) },
      };
    },
    [plainFace, readPicture, keptPicture, cardFor, root, cardNotes, host?.workspaceId, scheme],
  );
  // A mail note is named for its sender (`pipeline`): a bot's is drawn with its face.
  const senderFace = useCallback(
    (sender: string): Face | null => {
      const agent = agents.find((name) => cardSlug(name) === sender || name.toLowerCase() === sender.toLowerCase());
      return agent === undefined ? null : faceOf(agent);
    },
    [agents, faceOf],
  );
  return { cardNotes, cardFor, faceOf, senderFace, me: myHandle };
}
