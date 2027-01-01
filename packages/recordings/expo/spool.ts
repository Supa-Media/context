import { Directory, File, Paths } from "expo-file-system";
import {
  byMeetingThenIndex,
  spoolChanged,
  type AudioSpool,
  type ChunkPlacement,
  type SpoolSource,
  type SpooledChunk,
} from "../spoolShared";
import { chunkIdFor } from "../chunks.js";
import { copied, halfCopied, protect, recover, isCloudWav } from "./activeWav";
import { sweepLeftovers } from "./recordingFiles";
import { pendingFile, pendingIndex, recoverAndroid, removePending, stage } from "./androidFile";
import { WAV_MIME } from "../wav";

/**
 * The spool on a phone: files under `<documents>/meeting-audio/<meetingId>/`.
 *
 * `spool.ts` has the argument for keeping audio at all. What is decided here is
 * where and how, and each choice has a failure it avoids:
 *
 * - **Documents, not caches.** iOS and Android both reserve the right to empty a
 *   cache directory when the device is short of space, and `sweepLeftovers`
 *   empties `<caches>/ExpoAudio` after recovery. Audio that has not been transcribed is
 *   the only copy of those minutes of somebody's meeting; it lives where only
 *   this app deletes things. The cost, stated: an iOS document directory is
 *   included in the person's own device backup unless excluded, and this
 *   version of `expo-file-system` exposes no way to exclude it. It is their
 *   backup of their meeting — the same place their other app data goes — and a
 *   chunk is gone from the device the moment its words land.
 * - **The file name is the index.** `<index>_<offsetMs>_<durationMs>.<ext>` —
 *   no manifest, so a crash can never leave a manifest and the files
 *   disagreeing. A name that does not parse is not ours and is left alone.
 * - **Written beside, then moved in.** Bytes go to `<name>.part` and are renamed
 *   once complete, so a crash mid-write leaves a `.part` that is never sent,
 *   rather than a truncated WAVE the transcriber would turn into half a
 *   sentence. A finished recording (Android's `.m4a`) is simply moved: it is
 *   already whole, and a rename is the cheapest write there is.
 * - **The epoch is checked on both sides of the write.** Before, so a recorder
 *   still running after a sign-out writes nothing; after, so a write that was
 *   already under way when the session ended is taken back. The same two checks
 *   `features/offline` makes for a note body, for the same measured reason.
 */


const NAME = /^(\d{1,6})_(\d{1,10})_(\d{1,10})\.(wav|m4a|localwav)$/;
const EXTENSION: Record<string, string> = { [WAV_MIME]: "wav", "audio/mp4": "m4a" };
const MIME: Record<string, string> = { wav: WAV_MIME, m4a: "audio/mp4" };

export function createExpoSpool({
  currentAccount, currentTypingEpoch, homeOf, isMeetingId, linkWav, root: ROOT,
}: import("../spoolShared").SpoolScope & {
  linkWav(source: string, destination: string): boolean;
  root: string;
}) {
  function root(): Directory {
    return new Directory(Paths.document, ROOT);
  }

  function meetingDirectory(meetingId: string): Directory {
    return new Directory(Paths.document, ROOT, meetingId);
  }

  function nameFor(placement: ChunkPlacement, extension: string): string {
    return `${placement.index}_${Math.max(0, Math.round(placement.offsetMs))}_${Math.max(
      0,
      Math.round(placement.durationMs),
    )}.${extension}`;
  }

  const OWNER = /^([A-Za-z0-9_-]{1,64})\.account$/;

  function ownerIn(items: readonly (File | Directory)[]): string | null {
    for (const item of items) {
      const match = OWNER.exec(item.name);
      if (match !== null) return match[1] ?? null;
    }
    return null;
  }

  function chunkFrom(meetingId: string, file: File, account: string | null): SpooledChunk | null {
    const match = NAME.exec(file.name);
    if (match === null) return null;
    const index = Number(match[1]);
    return {
      meetingId,
      index,
      chunkId: chunkIdFor(meetingId, index),
      offsetMs: Number(match[2]),
      durationMs: Number(match[3]),
      mimeType: MIME[match[4] ?? ""] ?? WAV_MIME,
      ...(match[4] === "localwav" ? { localOnly: true } : {}),
      key: file.uri,
      account,
    };
  }

  function quietly(work: () => void): void {
    try {
      work();
    } catch {
      // A delete of something already gone, or a path this build cannot open.
    }
  }

  function clear(dir: Directory) {
    for (const item of dir.list()) if (item instanceof File) removePending(item);
    dir.delete();
  }

  function tidy(meetingId: string): void {
    quietly(() => {
      const directory = meetingDirectory(meetingId);
      if (directory.exists && directory.list().every((item) => OWNER.test(item.name))) directory.delete();
    });
  }


  function list(): SpooledChunk[] {
    const found: SpooledChunk[] = [];
    try {
      const top = root();
      if (!top.exists) return found;
      for (const entry of top.list()) {
        if (!(entry instanceof Directory) || !isMeetingId(entry.name)) continue;
        const items = entry.list();
        const account = ownerIn(items);
        const pending = new Set(items.flatMap(item => item instanceof File ? [pendingIndex(item)] : []));
        for (const item of items) {
          if (!(item instanceof File)) continue;
          const chunk = chunkFrom(entry.name, item, account);
          if (chunk !== null && !pending.has(chunk.index)) found.push(chunk);
        }
      }
    } catch {
      /*
        A directory that cannot be listed right now. Answered as what was found
        so far rather than thrown: this runs from a render path (the counts)
        and from a drain, and neither can do anything with a throw. Nothing is
        deleted on this path, so a listing that failed loses nothing.
      */
    }
    return found.sort(byMeetingThenIndex);
  }

  const live = new Set<string>();
  /**
   * Every account's, in Meetings' folder and in every other recording's (`connectNativeDriver`): the recorder writes them
   * all to one cache, and a file somebody else still needs is not this one's to clear.
   */
  function androidMeetings(): ReadonlySet<string> {
    const names = new Set<string>();
    for (const top of new Directory(Paths.document).list()) {
      if (!(top instanceof Directory) || !/^(meeting-audio$|recordings-)/.test(top.name)) continue;
      for (const dir of top.list()) if (dir instanceof Directory) for (const item of dir.list()) {
        const name = item instanceof File && pendingFile(item);
        if (name) names.add(name);
      }
    }
    return names;
  }

  function recoverAll(elsewhere?: ReadonlySet<string>) {
    const account = currentAccount();
    if (!account || !root().exists) return;
    for (const dir of root().list()) {
      if (!(dir instanceof Directory) || !isMeetingId(dir.name) || elsewhere?.has(dir.name)) continue;
      const items = dir.list();
      if (ownerIn(items) !== account) continue;
      for (const item of items) {
        if (!(item instanceof File) || live.has(item.uri)) continue;
        try {
          if (halfCopied(item.name)) { item.delete(); continue; }
          if (item.name.endsWith(".pending")) recoverAndroid(dir, item, account, spool, currentTypingEpoch());
          else recover(dir, item, account, spool, currentTypingEpoch());
        } catch {
          // Keep this marker visible for retry. A damaged recording must
          // never hold up a different meeting's healthy audio.
        }
      }
      tidy(dir.name);
    }
  }

  const spool = {
    interruptedWavs() {
      const account = currentAccount();
      if (!account || !root().exists) return [];
      const meetings: string[] = [];
      for (const dir of root().list()) {
        if (!(dir instanceof Directory) || !isMeetingId(dir.name)) continue;
        const items = dir.list();
        if (ownerIn(items) !== account) continue;
        if (items.some(item => item instanceof File && (item.name.endsWith(".active") || item.name.endsWith(".pending")) && !live.has(item.uri))) {
          meetings.push(dir.name);
        }
      }
      return meetings;
    },
    protectAndroid(source, placement, epoch) {
      const account = homeOf(placement.account ?? null);
      if (!account || account !== currentAccount() || epoch !== currentTypingEpoch() ||
          !isMeetingId(placement.meetingId)) throw Error("Recording scope changed");
      const dir = meetingDirectory(placement.meetingId);
      dir.create({ intermediates: true, idempotent: true });
      const previous = ownerIn(dir.list());
      if (previous && previous !== account) throw Error("Recording owner changed");
      if (!previous) new File(dir, account + ".account").create();
      return stage(dir, source, placement, live);
    },
    protectWav(source, placement, epoch) {
      const home = () => {
        const account = homeOf(placement.account ?? null);
        if (!account || !isMeetingId(placement.meetingId) || epoch !== currentTypingEpoch() ||
            account !== currentAccount()) return null;
        const directory = meetingDirectory(placement.meetingId);
        directory.create({ intermediates: true, idempotent: true });
        const previous = ownerIn(directory.list());
        if (previous !== null && previous !== account) return null;
        const owner = new File(directory, account + ".account");
        if (!owner.exists) owner.create();
        return directory;
      };
      try {
        const directory = home();
        return directory && (protect(directory, source, placement, live, linkWav) ?? copied(home, placement, live));
      } catch { return null; }
    },

    async restore(elsewhere?: ReadonlySet<string>) {
      try { recoverAll(elsewhere); }
      // Last: what is recovered is read from its protected copy, and what could not be stays there for the next try.
      finally { sweepLeftovers(false, androidMeetings); }
    },

    keep(placement, source: SpoolSource, epoch) {
      if (!isMeetingId(placement.meetingId)) return null;
      const extension = EXTENSION[source.mimeType];
      if (extension === undefined) return null;
      if (epoch !== currentTypingEpoch()) return null;

      const account = homeOf(placement.account === undefined ? currentAccount() : placement.account);
      let target: File | null = null;
      let part: File | null = null;
      try {
        const directory = meetingDirectory(placement.meetingId);
        directory.create({ intermediates: true, idempotent: true });
        if (account !== null) {
          const owner = new File(directory, `${account}.account`);
          if (!owner.exists) owner.create();
        }
        target = new File(directory, nameFor(placement, placement.localOnly ? "localwav" : extension));
        if (target.exists) return null;
        if (source.kind === "bytes") {
          part = new File(directory, `${target.name}.part`);
          part.create({ overwrite: true });
          part.write(source.bytes);
          part.move(target);
        } else {
          new File(source.uri).move(target);
        }
      } catch {
        /*
          Nothing kept, and nothing half-kept. For a file source the recording
          is still where it was, so the caller's old path — send it once, delete
          it — is still available to it; that is why this answers `null` rather
          than throwing.
        */
        if (part !== null) quietly(() => part?.delete());
        // The destination may be a previously committed file. Never erase it on a failed move.
        tidy(placement.meetingId);
        return null;
      }

      // The second check. See the header.
      if (epoch !== currentTypingEpoch()) {
        quietly(() => target?.delete());
        tidy(placement.meetingId);
        return null;
      }

      const chunk = chunkFrom(placement.meetingId, target, account);
      spoolChanged();
      return chunk;
    },

    list,

    async read(chunk) {
      return new File(chunk.key).base64();
    },

    confirm(chunk) {
      quietly(() => new File(chunk.key).delete());
      tidy(chunk.meetingId);
      spoolChanged();
    },

    forgetMeeting(meetingId) {
      if (!isMeetingId(meetingId)) return;
      const directory = meetingDirectory(meetingId);
      if (directory.exists) clear(directory);
      // Tried again at the next launch: a file here may be another meeting's, so it never holds up this discard.
      sweepLeftovers(false, androidMeetings);
      if (directory.exists) throw Error("Removal pending");
      spoolChanged();
    },

    moveAccount(from, into) {
      quietly(() => {
        const top = root();
        if (!top.exists) return;
        for (const entry of top.list()) {
          if (!(entry instanceof Directory) || ownerIn(entry.list()) !== from) continue;
          quietly(() => new File(entry, `${from}.account`).move(new File(entry, `${into}.account`)));
        }
      });
      spoolChanged();
    },

    forgetAll(account, cloudOnly = false) {
      const elsewhere = sweepLeftovers(!cloudOnly, androidMeetings);
      if (account === null) return { left: elsewhere };
      if (cloudOnly) {
        let left = elsewhere;
        try {
          if (root().exists) for (const dir of root().list()) {
            if (!(dir instanceof Directory) || ownerIn(dir.list()) !== account) continue;
            for (const item of dir.list()) {
              if (item instanceof File && item.name.endsWith(".pending")) {
                try { removePending(item); } catch { left++; }
              }
              if (item instanceof File && (isCloudWav(item.name) || halfCopied(item.name))) {
                try { item.delete(); } catch { left++; }
              }
            }
          }
        } catch { left++; }
        const eligible = (row: SpooledChunk) => row.account === account && !row.localOnly;
        for (const row of list().filter(eligible)) quietly(() => new File(row.key).delete());
        spoolChanged();
        return { left: left + list().filter(eligible).length };
      }
      quietly(() => {
        const top = root();
        if (!top.exists) return;
        for (const entry of top.list()) {
          if (entry instanceof Directory && ownerIn(entry.list()) === account) quietly(() => clear(entry));
        }
      });
      spoolChanged();
      /*
        Re-listed rather than trusted, the stance `features/offline/forget.ts`
        takes for every clear it makes: a delete that did not land must be able
        to say so. `.part` files are not chunks and are not counted, but they
        live inside the directory that was just deleted, so a clear that worked
        took them too.
      */
      let left = elsewhere + list().filter((chunk) => chunk.account === account).length;
      try {
        if (root().exists) for (const dir of root().list()) {
          if (!(dir instanceof Directory) || ownerIn(dir.list()) !== account) continue;
          left += dir.list().filter(item => item.name.endsWith(".pending") || item.name.endsWith(".active")).length;
        }
      } catch { left++; }
      return { left };
    },
  } satisfies AudioSpool;
  return spool;
}
