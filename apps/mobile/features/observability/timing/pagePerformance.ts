import { preferences } from "../preferences";
import { noteTiming, now } from "./queue";

// Only remember a bounded set of in-memory fingerprints for content routes in this app session.
// No address, fingerprint or page identity is included in a timing.
const recent = new Set<number>();
let watching = false;

export function watchPerformance(): () => void {
  watching = true;
  return () => {
    watching = false;
    recent.clear();
  };
}

export function returning(path: string): boolean {
  if (!watching || !preferences().crashReports || /^\/(login|signin|logout|$)/.test(path)) {
    recent.clear();
    return false;
  }
  if (!/^\/(console|note|mail)\//.test(path)) return false;
  let hash = 0;
  for (let i = 0; i < path.length; i++) hash = (Math.imul(hash, 31) + path.charCodeAt(i)) | 0;
  const seen = recent.delete(hash);
  recent.add(hash);
  if (recent.size > 64) recent.delete(recent.values().next().value!);
  return seen;
}

export function nextFrame(at: number): void {
  if (!watching || !preferences().crashReports || typeof requestAnimationFrame !== "function") return;
  requestAnimationFrame(() => {
    if (watching) noteTiming({ kind: "wait", name: "tap-frame", end: "ok" }, at);
  });
}

/** A structural blank on web and desktop. No DOM content or attribute is collected. */
export function watchPageRoot(path: string): () => void {
  if (typeof document === "undefined" || !preferences().crashReports || !/^\/(console|note|mail)\//.test(path)) return () => {};
  const at = now();
  const timer = setTimeout(() => {
    const root = document.getElementById("root");
    if (root) noteTiming({ kind: "wait", name: "page-root", end: root.childElementCount ? "ok" : "failed" }, at);
  }, 1500);
  return () => clearTimeout(timer);
}
