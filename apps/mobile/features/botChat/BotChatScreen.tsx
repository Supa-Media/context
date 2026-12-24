/**
 * The Bots page's chat with one bot (SUPA-267): `BotChatView` fed by `useBotChat`, over the reader's own agent-mail
 * note with the bot. On a phone it takes the page's place with a back chevron; on web it sits in the side panel, the
 * same slot the bot panel uses (chat-ui-spec section 1). Its header opens the bot panel.
 */

import { useState } from "react";
import { useMailIO } from "../console/mailPage/useMailIO";
import { OwnerFace, type Face } from "../console/files/folderPage/Glyphs";
import type { Bot } from "../console/files/folderPage/areas/bots";
import { BotLookupsScope, botStatusNow, cardPresence, unreachable, useBotHealth, type BotLookups } from "../console/files/folderPage/areas/botHealth";
import { texBotStatus, useTexBot } from "../console/files/folderPage/areas/TexBotView";
import { useBotRun } from "../console/files/folderPage/areas/useBotRun";
import type { BotRunIO } from "../console/files/folderPage/areas/useBotRunIO";
import { helperOfBot, helperParts } from "../console/faces/helperName";
import { endedWords, isLive, progressOf, statusWords, type Helper, type HelperStep } from "../console/files/folderPage/areas/botHelpers";
import { BotChatView } from "./BotChatView";
import { reachOf } from "./botChatModel";
import { useBotChat, type ChatNoteIO, type ChatPictureIO } from "./useBotChat";
import { shrinkPicture } from "../tex/chat/appChatPictures";

export interface BotChatScreenProps {
  readonly bot: Bot;
  /** The reader's `@handle`. */
  readonly me: string;
  /** Their note with the bot, `bots/<bot>/mail/<handle>.md`, and whether the notes list holds it yet. */
  readonly path: string;
  readonly exists: boolean;
  readonly run: BotRunIO;
  readonly create: (path: string, text: string) => Promise<unknown>;
  readonly face: Face;
  /** The bot's card, its front matter: what answers it, for a bot on Tex's system. */
  readonly card?: Record<string, unknown>;
  /** Absent in a fixture, where `run.mail` stands in for the workspace's notes. */
  readonly workspaceId?: string;
  readonly lookups?: BotLookups;
  readonly onBack?: () => void;
  /** Drawn in the console's side panel, where Back goes to the bot's profile; else it is a phone's page. */
  readonly inPanel?: boolean;
  readonly onOpenPanel: () => void;
  readonly onOpenThread?: () => void;
  /** Keeps a picture in the workspace (`storeNoteImage`); absent where the reader can't add one, and there is no attach key. */
  readonly storePicture?: (picture: { bytes: ArrayBuffer; contentType: string }) => Promise<{ leaf: string } | { error: string }>;
  /** A picture a note embeds, read through that note (`readNoteImage`), as a URL to draw. */
  readonly readPicture?: (notePath: string, leaf: string) => Promise<string | null>;
  /**
   * One of the bot's helpers, whose thread this is in place of the reader's chat with the bot (Dev, 2026-12-21): `path`
   * is then the helper's own note, and a line goes straight into it, addressed to the helper.
   */
  readonly helper?: Helper;
}

const NO_LINES: Record<string, unknown> = {};

/** How often the open chat reads its bot's runner status. */
export const CHAT_STATUS_MS = 5_000;

function Chat({ io, ...props }: BotChatScreenProps & { io: Omit<ChatNoteIO, "create"> }) {
  const { bot, me, path, exists, run, create, face, storePicture, readPicture } = props;
  const pictures = pictureIO(path, storePicture, readPicture);
  // The runner is read only for the reader's own Context-run bots; anyone else's comes back refused, so it isn't asked.
  const helper = props.helper;
  // A bot on Tex's system says here what its panel says: no runner or webhook speaks for it (SUPA-367).
  const tex = useTexBot(helper === undefined ? bot : null, props.card ?? NO_LINES, run);
  const texNow = tex === null ? null : texBotStatus(tex, props.card?.paused === "true");
  const managed = tex === null && bot.run?.runsOn === "cloudflare";
  // The delivery line follows the run ("Delivered · starting", "Working"), so the chat reads the runner every few
  // seconds, not the panel's once a minute, which left a sent line on "Sent" long after the bot had started.
  const runner = useBotRun(managed && bot.mine ? run : undefined, bot.slug, CHAT_STATUS_MS);
  const status = runner.status?.on === true ? runner.status.run : null;
  const health = useBotHealth(bot.slug, bot.card.reach, cardPresence(bot.card));
  // A helper reads its note's mail at its next check, whatever its bot's runner is doing.
  const reach = helper !== undefined ? "online" : texNow !== null ? (texNow.waits ? "offline" : "online") : reachOf({ managed, runState: status?.state ?? null, via: health?.via ?? null, unreachable: !managed && unreachable(health) });
  const [steps, setSteps] = useState<readonly HelperStep[]>([]);
  const view = useBotChat({
    slug: bot.slug,
    name: bot.shown,
    signs: [bot.slug],
    isHelper: (from) => helperOfBot(helperParts(from), bot.slug),
    me,
    path,
    exists,
    reach,
    checksEvery: bot.card.checksEvery ?? null,
    lastRunAt: status?.lastRunAt ?? null,
    io: { read: io.read, write: io.write, create },
    run,
    ...(pictures === undefined ? {} : { pictures }),
    ...(helper === undefined
      ? {}
      : { direct: { to: helper.mail ?? bot.slug }, onText: (text: string) => setSteps((was) => (sameSteps(was, progressOf(text)) ? was : progressOf(text))) }),
  });
  const shown =
    helper === undefined
      ? view
      : { ...view, helper: { title: helper.task, status: `${bot.shown} · ${isLive(helper) ? statusWords(helper, Date.now()) : helper.status === "done" ? "Done" : "Stopped"}`, steps, ended: isLive(helper) ? null : endedWords(helper), seenAt: helper.seenAt ?? null, afterFinish: helper.live === false } };
  return (
    <BotChatView
      view={shown}
      face={(size) => <OwnerFace face={face} size={size} />}
      onOpenPanel={props.onOpenPanel}
      status={texNow === null ? botStatusNow(health, status?.state) : { word: texNow.words, tone: texNow.tone, waits: texNow.waits }}
      inPanel={props.inPanel === true}
      {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
      {...(props.onOpenThread === undefined ? {} : { onOpenThread: props.onOpenThread })}
      onSetUp={props.onOpenPanel}
    />
  );
}

const sameSteps = (a: readonly HelperStep[], b: readonly HelperStep[]) =>
  a.length === b.length && a.every((step, index) => step.text === b[index]!.text && step.done === b[index]!.done);

function LiveChat(props: BotChatScreenProps & { workspaceId: string }) {
  const io = useMailIO(props.workspaceId);
  const read = async (path: string) => {
    const found = await io.read(path);
    // A sealed note can't be shown or added to here; the chat says it couldn't read rather than writing over it.
    if (found.encrypted === true) throw new Error("Couldn't read the chat. Try again.");
    return found;
  };
  return <Chat {...props} io={{ read, write: (path, text, etag) => io.write(path, text, etag) }} />;
}

export function BotChatScreen({ lookups, ...props }: BotChatScreenProps) {
  const fallback = props.run.mail;
  // Keyed by the note (the bot's chat, or one helper's thread), so nothing one chat holds (a pending line, a reply) shows in another's.
  const body =
    props.workspaceId !== undefined && props.workspaceId !== "" ? (
      <LiveChat key={props.path} {...props} workspaceId={props.workspaceId} />
    ) : fallback !== undefined ? (
      <Chat key={props.path} {...props} io={{ read: fallback.read, write: fallback.write }} />
    ) : null;
  return <BotLookupsScope lookups={lookups}>{body}</BotLookupsScope>;
}

/**
 * Pictures for the chat: each shrunk on this device to a JPEG first (as the Tex chat does), so a phone's 12 MB photo
 * goes as a few hundred KB, then kept in the workspace. Absent unless the reader can both keep and read one.
 */
export function pictureIO(
  path: string,
  store: BotChatScreenProps["storePicture"],
  read: BotChatScreenProps["readPicture"],
): ChatPictureIO | undefined {
  if (store === undefined || read === undefined) return undefined;
  return {
    store: async (picture) => {
      const shrunk = await shrinkPicture(picture);
      if (shrunk === null) return { error: "That picture couldn't be read. Try a JPEG or PNG." };
      return store({ bytes: await shrunk.arrayBuffer(), contentType: "image/jpeg" });
    },
    read: (leaf) => read(path, leaf),
  };
}
