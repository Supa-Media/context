/**
 * Set one of the person's files on a page's file box the way the device's own
 * picker would: the browser itself sets it with CDP `DOM.setFileInputFiles`,
 * in whichever document holds the box (the page, or a frame: ./cdp.ts,
 * ./cdpFrames.ts), once the file is on the browser's own disk.
 *
 * Added 2026-10-22. Some pickers (React and Angular ones, Google Drive)
 * ignore a file that the browser did not set itself. The page-script way (a
 * DataTransfer, ./picker.ts) is what a browser with no disk of its own to
 * stage on uses (./browse.ts). Browserbase's Session Uploads API, which
 * staged the file, went with Browserbase (2026-12-09).
 *
 * Nothing here keeps the file or logs its name or contents.
 */

type Send = <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;

/**
 * Set `paths` (on the browser's disk) on the box `selector` finds, as the
 * browser, in the document `send` (and `contextId`, for a same-site frame's
 * world) reaches. False when there is no such element; the caller checks the
 * box took the file (./browse.ts).
 */
export async function setFileInput(send: Send, selector: string, paths: string[], contextId: number | null): Promise<boolean> {
  const found = await send<{ result?: { objectId?: string; subtype?: string } }>("Runtime.evaluate", {
    expression: `document.querySelector(${JSON.stringify(selector)})`,
    ...(contextId === null ? {} : { contextId }),
  });
  const objectId = found?.result?.objectId;
  if (typeof objectId !== "string" || found.result?.subtype === "null") return false;
  await send("DOM.setFileInputFiles", { files: paths, objectId });
  return true;
}
