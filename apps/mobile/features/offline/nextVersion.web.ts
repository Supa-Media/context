/**
 * Have the next version's code on this device before it is opened — web, and
 * the Mac app's window, which is this page.
 *
 * `public/sw.js` answers a launch from saved code, but a deploy gives the code
 * new names, so the first launch after one waits for the download again: about
 * 1.4 MB. Somebody who leaves the app open all day is there for most deploys.
 * So an open page asks for the console's document now and then and fetches the
 * code it names, and the worker saves it as it saves any other.
 *
 * Nothing here decides what runs. A navigation still asks the network first,
 * so a launch opens the version the server names; this only makes it likely
 * that its code is already here. Nothing is run or kept but the worker's copy
 * of public build output, and every failure is silence: the next launch then
 * downloads, as it always did.
 */

/** How often an open page looks. A deploy in the last half hour is downloaded at launch, as before. */
export const LOOK_EVERY_MS = 30 * 60 * 1000;

/** The build output a console document loads at once: scripts and styles whose names change with their bytes. */
export function codeNamedBy(html: string): string[] {
  const names = [...html.matchAll(/\s(?:src|href)="(\/_expo\/static\/[\w./-]+\.(?:js|css))"/g)].map((match) => match[1]!);
  return [...new Set(names)].filter((name) => !name.includes(".."));
}

export interface NextVersionPorts {
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** Whether this device already holds a file. */
  held: (path: string) => Promise<boolean>;
  /** Let go of a saved file. */
  drop: (path: string) => Promise<void>;
}

/**
 * One look. `before` is what earlier looks saved: a version nobody opened is
 * let go when a newer one replaces it, or a page left open through a day of
 * deploys would keep them all. Resolves to what is saved now; never rejects.
 */
export async function saveNextVersion({ fetch, held, drop }: NextVersionPorts, before: readonly string[] = []): Promise<string[]> {
  const saved = [...before];
  try {
    // No cookies: the document is the same for everybody, and this has no business being anybody's.
    const page = await fetch("/console", { credentials: "omit", cache: "no-cache" });
    if (!page.ok || !(page.headers.get("Content-Type") ?? "").includes("text/html")) return saved;
    const named = codeNamedBy(await page.text());
    // A page that names no code says nothing about which code is current.
    if (named.length === 0) return saved;
    for (const path of named) {
      if (await held(path)) continue;
      const file = await fetch(path, { credentials: "omit" });
      // Read to the end, or the browser may drop the rest of the download with the response.
      if (!file.ok) return saved;
      await file.arrayBuffer();
      saved.push(path);
    }
    // Only once the newer one is here in full: until then the older is still the better thing to have.
    for (const path of before) {
      if (named.includes(path)) continue;
      await drop(path);
      saved.splice(saved.indexOf(path), 1);
    }
  } catch {
    // Offline, or a server in the middle of a deploy. The next look is soon enough.
  }
  return saved;
}

/** Look every so often while the page is open. Returns the way to stop. */
export function keepNextVersionReady(): () => void {
  if (typeof window === "undefined" || typeof navigator === "undefined") return () => {};
  // The Mac app's offline copy (`app://console`) has no server behind it.
  if (!/^https?:$/.test(window.location.protocol) || !("serviceWorker" in navigator) || !("caches" in window)) return () => {};
  let saved: string[] = [];
  let looking = false;
  const look = async () => {
    // Without the worker in charge of this page nothing would be saved, only downloaded.
    if (looking || navigator.serviceWorker.controller === null || !navigator.onLine) return;
    // Asked to spare the connection: the download waits for the launch that needs it.
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true) return;
    looking = true;
    saved = await saveNextVersion(
      {
        fetch: (path, init) => window.fetch(path, init),
        held: async (path) => (await window.caches.match(path)) !== undefined,
        drop: async (path) => {
          for (const name of await window.caches.keys()) await (await window.caches.open(name)).delete(path);
        },
      },
      saved,
    );
    looking = false;
  };
  const timer = window.setInterval(() => void look(), LOOK_EVERY_MS);
  return () => window.clearInterval(timer);
}
