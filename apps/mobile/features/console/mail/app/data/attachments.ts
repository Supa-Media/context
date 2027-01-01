/**
 * Files going into a message (SUPA-290). One starts uploading the moment it is added, and stays where it is in the
 * draft while it does, so a draft put away and opened again still has it. The message names it once it is stored
 * (`noteFiles.cjs`).
 */

import { kindOfFileName, MAX_NOTE_FILE_BYTES, NOTE_FILE_KINDS } from "@context/shared/src/noteFiles.cjs";
import { previewUrlOf, revokeUrl, shrinkPicture } from "../../../../tex/chat/appChatPictures";
import { makeSmaller } from "./smaller";

export type Stored = { ok: true; leaf: string } | { ok: false; problem: string };

/** A file the phone app was handed: where its own copy is, which is what is sent and drawn. */
export interface OnPhone {
  uri: string;
  name: string;
  type: string;
  /** In bytes, or 0 where the picker did not say. */
  size: number;
}
/** What a picker, a paste or a drop hands over. */
export type Picked = File | OnPhone;
/** What is stored and drawn: a browser's bytes, or the phone's own copy. */
export type Held = Blob | OnPhone;
export const onPhone = (held: Held): held is OnPhone => "uri" in held;

/** Where files are kept, or absent where this page can keep none. */
export interface FilesPort {
  /** Stores one file's bytes, sent as `type`. `gone` says it was removed: in the phone app it then stops, or never starts. */
  store: (file: Held, type: string, gone?: AbortSignal) => Promise<Stored>;
  /** One file's bytes, through the note that names it; null when it did not open. */
  read: (note: string, leaf: string, signal?: AbortSignal) => Promise<Blob | null>;
}

/** The most files one message carries. */
export const MOST_FILES = 10;
/** The biggest picture the phone app makes smaller: past this, holding it could close the app. */
const MOST_ON_PHONE = 40_000_000;
/** A picture bigger than this is made smaller on the device before it goes: the store takes 5 MB. */
const SEND_AS_IS = 4_500_000;
const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/heif"];

/** What the phone's file picker offers, which goes by type. A kind it shows and a message can't take is said in words. */
export const PICK_TYPES: readonly string[] = [...PICTURES, ...NOTE_FILE_KINDS.map((kind) => kind.type), "application/json", "text/markdown"];
/** What the browser's picker offers. */
export const PICK = [...PICTURES, ".pdf", ".docx", ".xlsx", ".xls", ".odt", ".ods", ".csv", ".tsv", ".txt", ".md", ".json", ".log"].join(",");

export const FILE_SAY = {
  kind: (name: string) => `${name} can't be attached. Save it as a PDF and try again.`,
  big: (name: string) => `${name} is over 10 MB.`,
  bigPicture: (name: string) => `${name} is over 40 MB.`,
  open: "That didn’t open. Try again.",
  many: `A message holds ${MOST_FILES} files.`,
  picture: "This picture can't be read.",
  failed: "Didn’t upload",
} as const;

/** The bytes of what was just sent from here, so the reader's own message shows its pictures before the server has it. */
const sentHere = new Map<string, Held>();
const KEPT_HERE = 20;
function keepHere(leaf: string, held: Held) {
  sentHere.delete(leaf);
  sentHere.set(leaf, held);
  if (sentHere.size > KEPT_HERE) sentHere.delete(sentHere.keys().next().value!);
}
export const heldHere = (leaf: string): Held | null => sentHere.get(leaf) ?? null;

let made = 0;

/** One file in a draft, and how its upload stands. */
export class Upload {
  readonly id = `file-${(made += 1)}`;
  readonly picture: boolean;
  readonly preview: string | null;
  state: { is: "sending" } | { is: "stored"; leaf: string } | { is: "failed"; problem: string } = { is: "sending" };
  /** Settles when the upload does, either way. */
  settled: Promise<void>;
  private readonly ears = new Set<() => void>();
  private readonly gone = new AbortController();

  constructor(
    readonly file: Held,
    readonly name: string,
    private readonly port: FilesPort,
  ) {
    this.picture = file.type.startsWith("image/");
    this.preview = !this.picture ? null : onPhone(file) ? file.uri : previewUrlOf(file);
    this.settled = this.send();
  }
  retry = () => {
    this.put({ is: "sending" });
    this.settled = this.send();
  };
  onChange = (hear: () => void) => {
    this.ears.add(hear);
    return () => void this.ears.delete(hear);
  };
  /** It was taken out of the draft, or its message went. */
  release = () => {
    this.gone.abort();
    if (this.preview !== null && !onPhone(this.file)) revokeUrl(this.preview);
  };
  private put(state: Upload["state"]) {
    this.state = state;
    this.ears.forEach((hear) => hear());
  }
  private async send() {
    const { file } = this;
    // A size of 0 is one the phone's picker did not know.
    const asItIs = !this.picture || (file.size > 0 && file.size <= SEND_AS_IS && PICTURES.includes(file.type));
    const body = asItIs ? file : await (onPhone(file) ? makeSmaller(file) : shrinkPicture(file));
    if (this.gone.signal.aborted) return;
    if (body === null) return this.put({ is: "failed", problem: FILE_SAY.picture });
    const type = this.picture ? body.type : kindOfFileName(this.name)!.type;
    const stored = await this.port.store(body, type, this.gone.signal).catch((): Stored => ({ ok: false, problem: FILE_SAY.failed }));
    if (!stored.ok) return this.put({ is: "failed", problem: stored.problem });
    keepHere(stored.leaf, body);
    this.put({ is: "stored", leaf: stored.leaf });
  }
}

/** The files among `picked` a message can take, uploading, and why the first one left out was. */
export function takeFiles(picked: readonly Picked[], had: number, port: FilesPort): { files: Upload[]; say: string | null } {
  const files: Upload[] = [];
  let say: string | null = null;
  for (const file of picked) {
    const picture = file.type.startsWith("image/") && file.type !== "image/svg+xml";
    const name = file.name.trim() || (picture ? "Picture" : "File");
    if (!picture && kindOfFileName(name) === null) say ??= FILE_SAY.kind(name);
    else if (picture && onPhone(file) && file.size > MOST_ON_PHONE) say ??= FILE_SAY.bigPicture(name);
    // In a browser a picture is made smaller before it goes, however big it is.
    else if (!picture && file.size > MAX_NOTE_FILE_BYTES) say ??= FILE_SAY.big(name);
    else if (had + files.length >= MOST_FILES) say ??= FILE_SAY.many;
    else files.push(new Upload(file, name, port));
  }
  return { files, say };
}
