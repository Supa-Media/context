import type { CalendarEvent } from "./protocol";
import { getDesktopBridge } from "@context/desktop-bridge";
import { useEffect, useRef } from "react";
import { useTheme } from "../design/theme";
import { useAppChat } from "../tex/chat/useAppChat";
import { recordings } from "./recordings";
import { meetings, recordElapsedMs, type MeetingsSnapshot } from "./controller";
import { clock } from "./format";
import { meetingQuestion, overlayAction } from "./overlay";

type MacPanel = (state: object) => Promise<unknown>;

export function useMeetingOverlay(workspaceId: string | null, endpoint: string, start: () => void, join: (event: CalendarEvent, alreadyOpened: boolean) => void, snapshot: MeetingsSnapshot) {
  const panel = (getDesktopBridge() as { meetingPanel?: MacPanel } | null)?.meetingPanel;
  const enabled = !!panel && !!workspaceId && snapshot.status === "ready";
  const id = snapshot.live?.session.id ?? "";
  const preview = recordings.live.usePreview(enabled ? id : "");
  const dark = useTheme().scheme === "dark";
  const chat = useAppChat({ workspaceId, endpoint, floating: true, enabled: enabled && !!id });
  const now = useRef({ chat, preview, start, join, dark });
  useEffect(() => { now.current = { chat, preview, start, join, dark }; });

  useEffect(() => {
    if (!enabled || !panel) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let pending: { msgId?: string; expires: number } | undefined;
    let answer = "", accepted = "", submission = "";
    const tick = async () => {
      const live = meetings.getSnapshot().live;
      if ((live?.session.id ?? "") !== id || disposed) return;
      const current = now.current;
      const view = current.chat;
      if (pending) {
        const { msgId, expires } = pending;
        const index = msgId ? view.lines.findIndex(row => "id" in row && row.id === msgId) : -1;
        const next = index >= 0 ? view.lines[index + 1] : undefined;
        const failed = !msgId && !view.unread && !view.sending && view.error;
        if (failed || next || Date.now() > expires) {
          answer = failed || (!msgId && "Tex hasn’t confirmed delivery. Check the conversation before retrying.") || (next?.who === "tex" && (!next.replyTo || next.replyTo.id === msgId) && next.text) || "See the conversation in Tex.";
          pending = undefined;
        }
      }
      const session = live?.session;
      const state = {
        id, capture: live?.localQueue ?? id, dark: current.dark, answer, accepted, submission, busy: !!pending,
        paused: session?.state === "paused",
        title: session?.title ?? "",
        time: live ? clock(recordElapsedMs(live, Date.now())) : "",
        words: session?.transcript.slice(-4).map(part => part.text).join(" ").slice(-600) ?? "",
        interim: current.preview.slice(-600),
      };
      // Capture binding and window wake can briefly race the first poll.
      // A failed read is not a failed send. Keep tracking any accepted turn.
      const frame = await panel(state).catch(() => null);
      const action = overlayAction(frame, id);
      if (disposed || !action || (meetings.getSnapshot().live?.session.id ?? "") !== id) return;
      if (action.action === "start") {
        const event = "event" in action ? action.event : undefined;
        if (event) now.current.join(event, true);
        else now.current.start();
      }
      if (action.action === "pause") await meetings.pause();
      if (action.action === "resume") await meetings.resume();
      if (action.action === "stop") await meetings.end();
      const latest = meetings.getSnapshot().live?.session;
      if ("text" in action && action.text && latest && !pending) {
        submission = action.submission ?? "";
        accepted = "";
        const { chat, preview } = now.current;
        if (!chat.available || chat.phase !== "listed" || chat.sending || chat.busy || chat.unread) {
          answer = "Tex isn’t ready. Try again in a moment.";
          return;
        }
        const ask = meetingQuestion(action.text, latest.title, latest.attendees.map(a => a.name || "").filter(Boolean),
          latest.transcript.map(part => part.text).join("\n"), preview);
        const turn: { msgId?: string; expires: number } = { expires: Date.now() + 90000 };
        pending = turn;
        answer = "Asking Tex…";
        chat.send(ask.text, {
          accepted: msgId => { if (pending === turn) { turn.msgId = msgId; accepted = submission; } },
          files: [Object.assign(new Blob([ask.attachment], { type: "text/plain" }), { name: "live-transcript.txt" })],
          seen: { selection: ask.selection },
        });
      }
    };
    function poll() {
      void tick().catch(() => {
        if (pending && !pending.msgId) {
          pending = undefined;
          answer = "Tex couldn’t send the transcript. Your question is still here.";
        } else if (!pending) answer = "Check the recording in Context to continue.";
      })
        .finally(() => { if (!disposed) timer = setTimeout(poll, id ? 350 : 900); });
    }
    poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [enabled, panel, id, workspaceId, endpoint]);
}
