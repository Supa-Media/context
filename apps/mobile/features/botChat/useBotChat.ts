/**
 * The live half of a person's chat with a bot (SUPA-267): reads their agent-mail note with it, polls it for the bot's
 * answer, and sends a line through the gateway's chat ticket (`bot_run` op `chat`) so the line is urgent server-side.
 *
 * The order of a send is the rule the gateway's tests pin (`apps/mcp/src/botRunner/appRoute.js` `chatTicket`): ask for
 * the ticket first, then save one mail line signed with the ticket's own sender and time, through the ordinary note
 * write with the version just read. Nothing here decides the line is urgent; a client cannot, by design (brief rule 2).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { toFileError } from "../console/files/browser/errors";
import type { ReplyTarget } from "../tex/chat/TexChatComposer";
import type { BotRunIO } from "../console/files/folderPage/areas/useBotRunIO";
import { previewUrlOf, revokeUrl } from "../tex/chat/appChatPictures";
import { chatEntriesOf, lastMine, withChatLine, withPicturesText, type BotChatEntry, type BotReach } from "./botChatModel";
import type { BotChatViewModel } from "./BotChatView";

/** How often the note is read while the reader waits on an answer, and otherwise. */
export const WAITING_POLL_MS = 5_000;
export const IDLE_POLL_MS = 30_000;

export interface ChatNoteIO {
  read(path: string): Promise<{ text: string; etag?: string }>;
  write(path: string, text: string, expectedEtag: string): Promise<unknown>;
  /** Starts the note; only for one the reader's notes list doesn't hold yet. */
  create(path: string, text: string): Promise<unknown>;
}

/**
 * Pictures in the chat (Dev, 2026-12-20): `store` keeps one in the workspace and gives the leaf the line embeds;
 * `read` gives a picture the note embeds as a URL to draw, read through that note. Absent where the reader can't add
 * pictures, and the chat then has no attach key.
 */
export interface ChatPictureIO {
  store(picture: Blob): Promise<{ leaf: string } | { error: string }>;
  read(leaf: string): Promise<string | null>;
}

/** The person's line while it is saved: its words, the pictures it carries, and the leaves of those already stored. */
interface Pending {
  readonly text: string;
  readonly at: number;
  readonly failed: boolean;
  readonly pictures: readonly Blob[];
  readonly previews: readonly string[];
  readonly leaves: readonly string[] | null;
}

export interface BotChatInput {
  /** The bot's mail name (`helper-bot`) and shown name. */
  readonly slug: string;
  readonly name: string;
  /** The names its lines are signed with: its mail name, and its helpers'. */
  readonly signs: readonly string[];
  /** Whether a mail name is one of the bot's helpers (`helperName.ts`), whose lines are the bot's too. */
  readonly isHelper?: (from: string) => boolean;
  /** The reader's `@handle`. */
  readonly me: string;
  /** Their note with the bot, `bots/<bot>/mail/<handle>.md`. */
  readonly path: string;
  /**
   * Whether the reader's notes list holds the note. Only a hint: the Bots page lists two levels down, and a mail note
   * under a bot's folder (bots/<owner>/<bot>/mail/) is deeper, so an existing note is often missing from it. The chat
   * always reads the note itself and lets the server say whether it is there.
   */
  readonly exists: boolean;
  readonly reach: BotReach;
  readonly checksEvery?: number | null;
  /** The runner's newest run start, epoch ms, when the reader may read it. */
  readonly lastRunAt: number | null;
  readonly io: ChatNoteIO;
  readonly run: Pick<BotRunIO, "chat">;
  readonly pictures?: ChatPictureIO;
  /**
   * A helper's thread (Dev, 2026-12-21): the line goes straight into the helper's own note, addressed to its mail name,
   * signed with the reader's `@handle` and the time now, with no chat ticket, since the ticket is for the reader's own
   * note with the bot. The note is the helper's, so it is never started here.
   */
  readonly direct?: { readonly to: string };
  /** Hears the note's text each time it is read or saved, for what the chat draws beside it (a helper's progress). */
  readonly onText?: (text: string) => void;
}

/** A refusal in words for the person (the gateway's own sentence, or ours); anything else shows the plain line. */
class Said extends Error {}

export function useBotChat(input: BotChatInput): BotChatViewModel {
  const { path, me, slug, name } = input;
  // Held, so a caller's new IO object each render never restarts the polling.
  const ioRef = useRef(input.io);
  ioRef.current = input.io;
  const runRef = useRef(input.run);
  runRef.current = input.run;
  const [entries, setEntries] = useState<readonly BotChatEntry[]>([]);
  const [phase, setPhase] = useState<"idle" | "listed">("idle");
  const [pending, setPendingState] = useState<Pending | null>(null);
  const picturesRef = useRef(input.pictures);
  picturesRef.current = input.pictures;
  // A sent picture's preview stays until the saved line replaces it; then its object URL is let go.
  const pendingRef = useRef<Pending | null>(null);
  const setPending = (next: Pending | null) => {
    const before = pendingRef.current;
    if (before !== null && before.previews !== next?.previews) before.previews.forEach(revokeUrl);
    pendingRef.current = next;
    setPendingState(next);
  };
  useEffect(() => () => pendingRef.current?.previews.forEach(revokeUrl), []);
  const pictureUrl = usePictureUrls(path, input.pictures);
  const [error, setError] = useState<string | null>(null);
  const signs = useRef(input.signs);
  signs.current = input.signs;
  const helper = useRef(input.isHelper);
  helper.current = input.isHelper;
  const onText = useRef(input.onText);
  onText.current = input.onText;
  const direct = useRef(input.direct);
  direct.current = input.direct;
  const entriesOf = (text: string) => {
    onText.current?.(text);
    return chatEntriesOf(text, me, signs.current, (from) => helper.current?.(from) === true);
  };

  const read = useCallback(async () => {
    // Always read the note, whatever the notes list says: a list that lacks an existing note showed its chat empty.
    try {
      const found = await ioRef.current.read(path);
      setEntries(entriesOf(found.text));
      setPhase("listed");
    } catch (problem) {
      // Not there yet: an empty chat. Any other failure keeps what is shown and tries again on the next poll.
      if (toFileError(problem).code !== "FILE_NOT_FOUND") return;
      setEntries([]);
      setPhase("listed");
    }
    // entriesOf reads only refs and me.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, me]);

  const mine = lastMine(entries);
  const waiting = mine !== null && !entries.some((entry) => entry.kind === "row" && entry.row.who === "tex" && entry.row.at >= mine.at);
  useEffect(() => {
    void read();
    const timer = setInterval(() => void read(), waiting ? WAITING_POLL_MS : IDLE_POLL_MS);
    return () => clearInterval(timer);
  }, [read, waiting]);

  const deliver = useCallback(
    async (text: string, pictures: readonly Blob[], previews: readonly string[], stored: readonly string[] | null) => {
      setError(null);
      let leaves = stored;
      setPending({ text, at: Date.now(), failed: false, pictures, previews, leaves });
      try {
        // Pictures first: a line is never saved naming a picture that isn't kept. Each is kept once, then a retry
        // reuses its leaf.
        if (leaves === null) {
          const io = picturesRef.current;
          if (pictures.length > 0 && io === undefined) throw new Said("Pictures can't be sent from here.");
          const kept: string[] = [];
          for (const picture of pictures) {
            const result = await io!.store(picture);
            if ("error" in result) throw new Said(result.error);
            kept.push(result.leaf);
          }
          leaves = kept;
        }
        const to = direct.current?.to ?? slug;
        const ticket = direct.current !== undefined ? { path, sender: me.toLowerCase(), at: new Date().toISOString() } : await runRef.current.chat(slug);
        if ("error" in ticket) throw new Said(ticket.error);
        // The ticket names the note and the sender from the session; a mismatch means this chat is not that thread.
        if (ticket.path !== path || ticket.sender !== me.toLowerCase()) throw new Said("Reopen the chat and try again.");
        // The note is always read, whatever the notes list says. An existing note is saved back with the version read,
        // so a line the bot wrote meanwhile is never lost; only the server's "not there" (FILE_NOT_FOUND) starts a new
        // note, and a read that fails any other way is a failed send, never a fresh note over the old one.
        let current: { text: string; etag?: string } | null;
        try {
          current = await ioRef.current.read(path);
        } catch (problem) {
          if (toFileError(problem).code !== "FILE_NOT_FOUND" || direct.current !== undefined) throw problem;
          current = null;
        }
        if (current !== null && !current.etag) throw new Said("Couldn't read the chat. Try again.");
        const next = withChatLine(current?.text ?? null, { from: ticket.sender, bot: to, botName: name, at: ticket.at, text: withPicturesText(text, leaves) });
        if ("error" in next) throw new Said(next.error);
        if (current === null) {
          await ioRef.current.create(path, next.text);
        } else await ioRef.current.write(path, next.text, current.etag!);
        // What was saved shows at once; the next poll brings anything the bot wrote since.
        setEntries(entriesOf(next.text));
        setPending(null);
      } catch (problem) {
        setPending({ text, at: Date.now(), failed: true, pictures, previews, leaves });
        setError(problem instanceof Said && problem.message !== "" ? problem.message : "That didn't send. Try again.");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path, me, slug, name],
  );

  const send = useCallback(
    (text: string, replyTo: ReplyTarget | null, pictures: readonly Blob[] = []) => {
      const quoted = replyTo === null || text.trim() === "" ? text : `> ${replyTo.text.split("\n")[0]}\n\n${text}`;
      const previews = pictures.flatMap((picture) => previewUrlOf(picture) ?? []);
      void deliver(quoted, pictures, previews, null);
    },
    [deliver],
  );

  return {
    name,
    reach: input.reach,
    checksEvery: input.checksEvery ?? null,
    phase,
    entries,
    pending: pending === null ? null : { text: pending.text, at: pending.at, failed: pending.failed, previews: pending.previews },
    canAttach: input.pictures !== undefined,
    pictureUrl,
    woke: mine !== null && input.lastRunAt !== null && input.lastRunAt >= mine.at,
    error,
    send,
    retry: () => {
      if (pending !== null) void deliver(pending.text, pending.pictures, pending.previews, pending.leaves);
    },
  };
}

/**
 * Each picture a line embeds, as a URL to draw: read once through the chat's note, then kept for as long as the chat
 * is open. A picture that fails stays failed rather than being asked for again on every poll.
 */
function usePictureUrls(path: string, io: ChatPictureIO | undefined): (leaf: string) => string | null {
  const [, setVersion] = useState(0);
  const urls = useRef(new Map<string, string | null | "loading">());
  const ioRef = useRef(io);
  ioRef.current = io;
  useEffect(() => {
    urls.current = new Map();
    setVersion((version) => version + 1);
  }, [path]);
  return useCallback(
    (leaf: string) => {
      // A picture still being sent is drawn from this device.
      if (leaf.startsWith("blob:") || leaf.startsWith("data:")) return leaf;
      const known = urls.current.get(leaf);
      if (known !== undefined) return known === "loading" ? null : known;
      const reader = ioRef.current;
      if (reader === undefined) return null;
      const held = urls.current;
      held.set(leaf, "loading");
      void reader
        .read(leaf)
        .catch(() => null)
        .then((url) => {
          if (urls.current !== held) return;
          held.set(leaf, url);
          setVersion((version) => version + 1);
        });
      return null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path],
  );
}
