import { downloadName, ZipTooLarge } from "./zip";

export interface Downloads {
  /**
   * Put this note, or this whole folder, on the person's own disk.
   *
   * Non-negotiable #1's last step, and the one that was missing: the console
   * could read a note and could not hand it to you, so getting your own
   * writing out meant opening the bucket somewhere else. A folder comes as a
   * `.zip` of every note in it **this caller can see** — the same set the
   * listing shows, because the same manifest decides both.
   *
   * **Not gated on `canEdit`.** The exit is never gated and never degraded, so
   * a read-only member and a viewer of the pinned context download exactly what
   * they can read. It is a bulk read, not a write, and it asks the server
   * nothing the row's own Open does not.
   */
  download: (path: string, kind: "file" | "folder", contents?: "images") => void;
  /** Live progress for the current workspace, independent of transient notices. */
  workspaceExport?: WorkspaceExport;
  imageExport?: WorkspaceExport;
  /**
   * Whether this console can hand a file to the device.
   *
   * **Not a permission.** Downloading is a read and non-negotiable #1 says the
   * exit is never gated — a `member` in somebody else's context and a viewer of
   * the pinned one both download what they can see. What this answers is
   * whether there is a bucket behind the console at all: the landing page's
   * demo has none, and its `FileBrowser` methods are no-ops, so a Download
   * there would be a control that silently does nothing.
   */
  canDownload: boolean;
}

export function exportName(slug: string, now = new Date()) {
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, "0")).join("-");
  return downloadName(slug, "-" + day + ".zip");
}

type Receipt = { bytes: Uint8Array | null; summary: string; partial: boolean };
type Snapshot = {
  name: string;
  state: "running" | "complete" | "partial" | "failed" | "canceled";
  stage: string;
  detail: string;
  hidden: boolean;
};

export class ExportProblem extends Error {}

/** One per archive type per workspace in the signed-in file browser. Only the receipt survives delivery. */
export class WorkspaceExport {
  private current: Snapshot | null = null;
  private controller?: AbortController;
  private listeners = new Set<() => void>();
  snapshot = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(change: Partial<Snapshot>) {
    if (!this.current) return;
    this.current = { ...this.current, ...change };
    this.listeners.forEach(listener => listener());
  }

  hide = () => this.publish({ hidden: true });
  show = () => this.publish({ hidden: false });
  cancel = () => {
    if (this.current?.state !== "running") return;
    this.controller?.abort();
    this.publish({ state: "canceled", stage: "Canceled", detail: "No ZIP was sent.", hidden: false });
  };

  start(
    name: string,
    prepare: (signal: AbortSignal, report: (stage: string) => void) => Promise<Receipt>,
    send: (name: string, bytes: Uint8Array, type: string) => boolean,
  ) {
    if (this.current?.state === "running") return this.show();
    this.controller = new AbortController();
    const { signal } = this.controller;
    this.current = { name, stage: "Listing files", state: "running", detail: "Keep this tab open until the ZIP is ready.", hidden: false };
    this.publish({});
    // Publish the lock synchronously. Start I/O on the next turn, even on a warm cache.
    setTimeout(async () => {
      if (signal.aborted) return;
      let delivering = false;
      try {
        const result = await prepare(signal, stage => {
          if (!signal.aborted) this.publish({ stage });
        });
        if (signal.aborted) return;
        if (result.bytes === null) {
          this.publish({ state: "complete", stage: "No images to download", detail: result.summary, hidden: false });
          return;
        }
        delivering = true;
        if (!send(name, result.bytes, "application/zip")) throw new Error();
        this.publish({
          // Hide applies to progress. Always surface the receipt, especially omissions.
          hidden: false,
          state: result.partial ? "partial" : "complete",
          stage: result.partial ? "Partial ZIP sent to browser" : "Sent to browser",
          detail: result.summary + " Check Downloads. If nothing appears, allow downloads and try again.",
        });
      } catch (error) {
        if (signal.aborted) return;
        const detail = delivering ? "Allow downloads or open Context in another browser and try again."
          : error instanceof ExportProblem ? error.message
          : error instanceof ZipTooLarge ? "This ZIP is too large. Download smaller folders."
          : "Check your connection and try again.";
        this.publish({ hidden: false, state: "failed", stage: "Download failed", detail: "No ZIP was sent. " + detail });
      }
    }, 0);
  }
}
