/**
 * Storage: the artifact's `P.storage`, the backup encryption rollout (`managedEncryption`), the same one the Estate card
 * reads.
 */
import { useMutation, useQueries } from "convex/react";
import { useMemo } from "react";
import { api } from "@context/convex/_generated/api";
import { LOAD_FAILED, failureLine, type RolloutStatus } from "../../encryption";
import { confirmBox, esc, legend, panel, pill, waitBox } from "../kit";
import { S, render, toast } from "../state";
import type { ConsolePage } from "../types";

type Loaded<T> = T | Error | undefined;
export type StorageData = {
  rollout: Loaded<RolloutStatus>;
  retry: (a: { workspaceId: string }) => Promise<unknown>;
  pause: (a: { reason: string }) => Promise<unknown>;
  resume: (a: Record<string, never>) => Promise<unknown>;
};

const count = (n: number) => n.toLocaleString("en-US");
const pct = (n: number, total: number) => (total > 0 ? (n / total) * 100 : 0);
/** A thrown error's words for a toast: the server's message when it has one, short. */
const errorWords = (e: unknown) => {
  const data = (e as { data?: { message?: unknown } })?.data;
  const message = typeof data?.message === "string" ? data.message : (e as { message?: unknown })?.message;
  return typeof message === "string" && message.length > 0 ? message.slice(0, 160) : "That didn't work. Try again.";
};
const ok = <T,>(v: Loaded<T>): T | undefined => (v instanceof Error ? undefined : v);

function useStorageData(): StorageData {
  const specs = useMemo(() => ({ rollout: { query: api.functions.managedEncryption.rolloutStatus, args: {} } }), []);
  const got = useQueries(specs);
  return {
    rollout: got.rollout as Loaded<RolloutStatus>,
    retry: useMutation(api.functions.managedEncryption.retryWorkspace) as unknown as StorageData["retry"],
    pause: useMutation(api.functions.managedEncryption.pauseRollout) as StorageData["pause"],
    resume: useMutation(api.functions.managedEncryption.resumeRollout) as StorageData["resume"],
  };
}

const LOADING = waitBox();

/** The encryption panel's pill: the rollout's state, in the artifact's words. */
function rolloutPill(r: RolloutStatus) {
  switch (r.state) {
    case "running":
      return pill("Running", "ok");
    case "paused":
      return pill("Paused", "warn");
    case "complete":
      return pill("Complete", "ok");
    case "failed":
      return pill("Failed check", "bad");
    default:
      return pill("Off");
  }
}

function encryptionPanel(d: StorageData | undefined) {
  const r = ok(d?.rollout);
  if (!r) return panel("ws-enc", "Backup encryption", "", d?.rollout instanceof Error ? `<div class="empty">${esc(LOAD_FAILED)}</div>` : LOADING);
  const c = r.counts;
  const active = c.encrypting + c.checking;
  const items: Array<[string, string]> = [
    ["ok", `Encrypted ${count(c.encrypted)}`],
    ["c1", `Encrypting ${count(active)}`],
    ["c6", `Waiting ${count(c.waiting)}`],
    ["bad", `Needs attention ${count(c.failed)}`],
  ];
  const sum = c.encrypted + active + c.waiting + c.failed || 1;
  const bar = `<div class="share"><i style="width:${pct(c.encrypted, sum)}%;background:var(--ok)"></i><i style="width:${pct(active, sum)}%;background:var(--muted)"></i><i style="width:${pct(c.waiting, sum)}%;background:var(--c6)"></i><i style="width:${pct(c.failed, sum)}%;background:var(--bad)"></i></div>`;
  const facts = `<div class="facts"><div><div class="l">Files done</div><div class="v">${count(r.files.done)} of ${count(r.files.total)}</div></div></div>`;
  const failed = r.workspaces
    .filter((w) => w.state === "failed")
    .map(
      (w) =>
        `<div class="banner" style="margin-top:10px"><span class="tx">@${esc(w.slug)}: ${pill(failureLine(w.errorCode), "bad")}</span><button class="ghost" data-act="retry" data-id="${esc(w.workspaceId)}">Retry</button></div>`,
    )
    .join("");
  const paused = r.state === "paused";
  const running = r.state === "running";
  const control = S.confirm === "pause" && running
    ? `<input class="search" id="why" placeholder="Why pause?" style="max-width:180px">${confirmBox("New saves go to backup unsealed.", "Pause", "pause", "")}`
    : running
      ? `<button class="ghost" data-act="askpause">Pause</button>`
      : paused
        ? `<button class="ghost" data-act="resume">Resume</button>`
        : "";
  return panel("ws-enc", "Backup encryption", rolloutPill(r), `${bar}${legend("enc", items)}${facts}${failed}`, control);
}

const storage: ConsolePage<StorageData> = {
  key: "storage",
  windowed: false,
  useData: useStorageData,
  render: (d) => encryptionPanel(d),
  acts: {
    async retry(e, d) {
      const id = e.dataset.id;
      if (!d || !id) return;
      const slug = ok(d.rollout)?.workspaces.find((w) => w.workspaceId === id)?.slug ?? id;
      try {
        await d.retry({ workspaceId: id });
        toast(`Retrying @${slug}`);
      } catch (err) {
        toast(errorWords(err));
      }
      render();
    },
    askpause() {
      S.confirm = "pause";
      render();
      // The clicked button is gone after the redraw, so the field is found from the page, not from it.
      setTimeout(() => document.querySelector<HTMLInputElement>("#pgin #why")?.focus(), 0);
    },
    async pause(e, d) {
      const why = (e.closest(".sc")?.querySelector("#why") as HTMLInputElement | null)?.value.trim() ?? "";
      if (!why) return toast("Say why, in one line");
      if (!d) return;
      try {
        await d.pause({ reason: why });
        S.confirm = null;
        toast("Encryption paused");
      } catch (err) {
        toast(errorWords(err));
      }
      render();
    },
    async resume(_e, d) {
      if (!d) return;
      try {
        await d.resume({});
        toast("Encryption resumed");
      } catch (err) {
        toast(errorWords(err));
      }
      render();
    },
  },
};

/** Typed as `ConsolePage<StorageData>` above; the registry holds every page as `ConsolePage` (see `types.ts`). */
export const storagePage = storage as ConsolePage;
