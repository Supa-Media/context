import { collectImages, indexImages, withNoteImages, type ImageSources } from "./imageDownload";
import type { FileActionsValues } from "./fileBrowser/useFileActions";
import { archiveEntries, collectNotes, collectOldCopies, pathsUnder } from "./download";
import { collectMessages, messagesFolderFor } from "./messagesDownload";
import { collectChatLedgers, isHistoryView } from "./ledgerDownload";
import { buildZipAsync } from "./zip";
import { ExportProblem } from "./workspaceExport";

type Reads = Pick<FileActionsValues,
  "exportAccessAction" | "notePathsAction" | "readNotesAction" | "listOldCopiesAction" |
  "readOldCopiesAction" | "readMessagesLogAction" | "listChatLedgersAction" |
  "readChatLedgerAction" | "readBotStores" | "exportImageReader"
>;

const count = (n: number, noun: string, plural = noun + "s") =>
  n.toLocaleString("en-US") + " " + (n === 1 ? noun : plural);

type Workspace = NonNullable<FileActionsValues["workspaceId"]>;

async function listArchive(reads: Reads, workspaceId: Workspace, folder: string, signal: AbortSignal) {
  const whole = folder === "";
  const plan = await reads.exportAccessAction({ workspaceId, folder });
  signal.throwIfAborted();
  let paths: string[] | null;
  if (plan.mode === "rows") {
    paths = plan.chunks?.flat() ?? null;
  } else {
    const answer = await reads.notePathsAction({ workspaceId, withSheets: true });
    paths = answer.pathChunks?.flat() ?? answer.paths;
  }
  if (paths === null) throw new ExportProblem("Could not list all files. Try again.");
  const wanted = [...new Set(pathsUnder(paths, folder).filter(p => !whole || !isHistoryView(p)))];
  return { wanted, access: plan.mode === "rows" ? plan.access : null };
}

/** Read each visible note once for references. Never write note bodies or access rules to this ZIP. */
export async function prepareImageArchive(
  reads: Reads, workspaceId: Workspace, signal: AbortSignal, report: (stage: string) => void,
) {
  const { wanted } = await listArchive(reads, workspaceId, "", signal);
  const sources: ImageSources = new Map();
  const progress = (done: number) => report(`Checking ${done.toLocaleString("en-US")} of ${count(wanted.length, "note")} for images`);
  if (wanted.length) progress(0);
  const { missed } = await collectNotes(wanted, async paths =>
    (await reads.readNotesAction({ workspaceId, paths })).results, {
    signal, progress, scan: (path, text) => indexImages(sources, path, text),
  });
  signal.throwIfAborted();
  const images = await collectImages(sources, reads.exportImageReader(workspaceId), signal, report);
  signal.throwIfAborted();
  const missing = sources.size - images.size;
  const omissions = [
    missed.length ? "Could not check " + count(missed.length, "note") + "." : "",
    missing ? "Could not read " + count(missing, "image") + "." : "",
  ].filter(Boolean).join(" ");
  if (!images.size) {
    if (omissions) throw new ExportProblem(omissions + " Try again.");
    return { bytes: null, summary: "No uploaded images found in the notes you can open.", partial: false };
  }
  report("Building ZIP");
  const bytes = await buildZipAsync([...images.values()], signal);
  return { bytes, summary: (count(images.size, "image") + " in the ZIP. " + omissions).trim(), partial: !!omissions };
}

/** Use the original workspace and the server's visible paths throughout, even after navigation. */
export async function prepareArchive(
  reads: Reads,
  workspaceId: NonNullable<FileActionsValues["workspaceId"]>,
  folder: string,
  signal: AbortSignal,
  report: (stage: string) => void,
) {
  function stage(words: string) {
    signal.throwIfAborted();
    report(words);
  }
  const whole = folder === "";
  const { wanted, access } = await listArchive(reads, workspaceId, folder, signal);
  const progress = (done: number) => stage(`Preparing ${done.toLocaleString("en-US")} of ${count(wanted.length, "note")}`);
  if (wanted.length) progress(0);
  const notes = await collectNotes(wanted, async batch =>
    (await reads.readNotesAction({ workspaceId, paths: batch })).results, { signal, progress });
  const omissions: string[] = [];
  const extra = [];
  const details: string[] = [];
  if (notes.missed.length) omissions.push(count(notes.missed.length, "note"));
  if (whole) {
    stage("Collecting old copies");
    const old = await collectOldCopies(
      () => reads.listOldCopiesAction({ workspaceId }).catch(() => null),
      async batch => (await reads.readOldCopiesAction({ workspaceId, paths: batch })).results,
      signal,
    );
    extra.push(...old.entries);
    if (old.entries.length) details.push(count(old.entries.length, "old copy", "old copies"));
    if (old.short) omissions.push("old copies");
    if (old.missed.length) omissions.push(count(old.missed.length, "old copy", "old copies"));

    stage("Collecting Messages");
    const texts = await collectMessages(after => {
      signal.throwIfAborted();
      return reads.readMessagesLogAction({ workspaceId, ...(after === undefined ? {} : { after }) });
    }, messagesFolderFor(notes.entries.map(entry => entry.path)));
    extra.push(...texts.entries);
    if (texts.entries.length) details.push(count(texts.entries.length, "Messages file"));
    if (texts.short) omissions.push("Messages backup");

    stage("Collecting chats");
    const chat = await collectChatLedgers(() => {
      signal.throwIfAborted();
      return reads.listChatLedgersAction({ workspaceId });
    }, (group, after) => {
      signal.throwIfAborted();
      return reads.readChatLedgerAction({ workspaceId, ...(group === undefined ? {} : { chat: group }), ...(after === undefined ? {} : { after }) });
    });
    extra.push(...chat.entries);
    if (chat.short) omissions.push("some or all Tex chats");
    stage("Collecting bot chats");
    const bots = await reads.readBotStores(workspaceId, signal);
    extra.push(...bots.entries);
    if (chat.entries.length) details.push(count(chat.entries.length, "Tex chat"));
    if (bots.entries.length) details.push(count(bots.entries.length, "bot chat"));
    if (bots.short) omissions.push("some or all bot chats");
  }

  // Folder downloads stay self-contained. Settings offers two independent ZIPs.
  const images = whole
    ? { entries: notes.entries, missed: 0 }
    : await withNoteImages(notes.entries, reads.exportImageReader(workspaceId), signal, stage);
  if (images.missed) omissions.push(count(images.missed, "image"));
  if (!notes.entries.length && !extra.length && omissions.length) {
    throw new ExportProblem("Could not read the files. Check your access and try again.");
  }
  stage("Building ZIP");
  const entries = [...archiveEntries(images.entries, access), ...extra];
  const bytes = await buildZipAsync(entries, signal);
  if (access !== null) details.push("access.md");
  const pictures = images.entries.length - notes.entries.length;
  if (pictures) details.unshift(count(pictures, "image"));
  if (notes.entries.length) details.unshift(count(notes.entries.length, "note"));
  const summary = [
    entries.length ? count(entries.length, "file") + " in the ZIP (" + details.join(", ") + ")." : "The ZIP is empty.",
    whole ? "Images are separate. Original links kept." : "",
    omissions.length ? "Could not read " + omissions.join(", ") + "." : "",
  ].filter(Boolean).join(" ");
  return { bytes, summary, partial: omissions.length > 0 };
}
