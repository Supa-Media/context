/**
 * Files going into a message (SUPA-290). One starts uploading the moment it is added, and stays where it is in the
 * draft while it does, so a draft put away and opened again still has it. The message names it once it is stored
 * (`noteFiles.cjs`).
 */

import { kindOfFileName, MAX_NOTE_FILE_BYTES } from "@context/shared/src/noteFiles.cjs";
import { previewUrlOf, revokeUrl, shrinkPicture } from "../../../tex/chat/appChatPictures";

export type Stored = { ok: true; leaf: string } | { ok: false; problem: string };

/** Where files are kept, or absent where this page can keep none. */
export interface FilesPort {
  /** Stores one file's bytes, sent as `type`. */
  store: (file: Blob, type: string) => Promise<Stored>;
  /** One file's bytes, through the note that names it; null when it did not open. */
  read: (note: string, leaf: string) => Promise<Blob | null>;
}

/** The most files one message carries. */
export const MOST_FILES = 10;
/** A picture bigger than this is made smaller on the device before it goes: the store takes 5 MB. */
const SEND_AS_IS = 4_500_000;
const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/heif"];

/** What the picker offers. */
export const PICK = [...PICTURES, ".pdf", ".docx", ".xlsx", ".xls", ".odt", ".ods", ".csv", ".tsv", ".txt", ".md", ".json", ".log"].join(",");

export const FILE_SAY = {
  kind: (name: string) => `${name} can't be attached. Save it as a PDF and try again.`,
  big: (name: string) => `${name} is over 10 MB.`,
  many: `A message holds ${MOST_FILES} files.`,
  picture: "This picture can't be read.",
  failed: "Didn’t upload",
} as const;

/** The bytes of what was just sent from here, so the reader's own message shows its pictures before the server has it. */
const sentHere = new Map<string, Blob>();
const KEPT_HERE = 20;
function keepHere(leaf: string, blob: Blob) {
  sentHere.delete(leaf);
  sentHere.set(leaf, blob);
  if (sentHere.size > KEPT_HERE) sentHere.delete(sentHere.keys().next().value!);
}
export const heldHere = (leaf: string): Blob | null => sentHere.get(leaf) ?? null;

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

  constructor(
    readonly file: Blob,
    readonly name: string,
    private readonly port: FilesPort,
  ) {
    this.picture = file.type.startsWith("image/");
    this.preview = this.picture ? previewUrlOf(file) : null;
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
    if (this.preview !== null) revokeUrl(this.preview);
  };
  private put(state: Upload["state"]) {
    this.state = state;
    this.ears.forEach((hear) => hear());
  }
  private async send() {
    const asIs = !this.picture || (this.file.size <= SEND_AS_IS && PICTURES.includes(this.file.type));
    const body = asIs ? this.file : await shrinkPicture(this.file);
    if (body === null) return this.put({ is: "failed", problem: FILE_SAY.picture });
    const type = this.picture ? body.type : kindOfFileName(this.name)!.type;
    const stored = await this.port.store(body, type).catch((): Stored => ({ ok: false, problem: FILE_SAY.failed }));
    if (!stored.ok) return this.put({ is: "failed", problem: stored.problem });
    keepHere(stored.leaf, body);
    this.put({ is: "stored", leaf: stored.leaf });
  }
}

/** The files among `picked` a message can take, uploading, and why the first one left out was. */
export function takeFiles(picked: readonly File[], had: number, port: FilesPort): { files: Upload[]; say: string | null } {
  const files: Upload[] = [];
  let say: string | null = null;
  for (const file of picked) {
    const picture = file.type.startsWith("image/") && file.type !== "image/svg+xml";
    const name = file.name.trim() || (picture ? "Picture" : "File");
    if (!picture && kindOfFileName(name) === null) say ??= FILE_SAY.kind(name);
    // A picture is made smaller before it goes, however big it is.
    else if (!picture && file.size > MAX_NOTE_FILE_BYTES) say ??= FILE_SAY.big(name);
    else if (had + files.length >= MOST_FILES) say ??= FILE_SAY.many;
    else files.push(new Upload(file, name, port));
  }
  return { files, say };
}
