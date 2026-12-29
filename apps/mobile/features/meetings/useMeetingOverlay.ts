import { scheduledEvent } from "./shellCalendar";
import type { CalendarEvent } from "./protocol";
import { getDesktopBridge } from "@context/desktop-bridge";
import { useEffect, useRef } from "react";
import { useTheme } from "../design/theme";
import { useAppChat } from "../tex/chat/useAppChat";
import { useMeetingPreview } from "./capture/preview";
import { meetings, recordElapsedMs, type MeetingsSnapshot } from "./controller";
import { clock } from "./format";
import { meetingQuestion, overlayAction } from "./overlay";

type MacPanel = (state: object) => Promise<unknown>;

export function useMeetingOverlay(workspaceId: string | null, endpoint: string, start: () => void, join: (event: CalendarEvent) => void, snapshot: MeetingsSnapshot) {
  const panel = (getDesktopBridge() as { meetingPanel?: MacPanel } | null)?.meetingPanel;
  const enabled = !!panel && !!workspaceId && snapshot.status === "ready";
  const id = snapshot.live?.session.id ?? "";
  const preview = useMeetingPreview(enabled ? id : "");
  const dark = useTheme().scheme === "dark";
  const chat = useAppChat({ workspaceId, endpoint, enabled: enabled && !!id });
  const now = useRef({ chat, preview, start, join, dark });
  useEffect(() => { now.current = { chat, preview, start, join, dark }; });

  useEffect(() => {
    if (!enabled || !panel) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let pending: { text: string; before: Set<string> } | undefined;
    let answer = "";
    const tick = async () => {
      const live = meetings.getSnapshot().live;
      if ((live?.session.id ?? "") !== id || disposed) return;
      const current = now.current;
      const view = current.chat;
      if (pending) {
        const sent = pending;
        const fresh = view.lines.filter(row => "id" in row && !sent.before.has(row.id));
        const index = fresh.findIndex(row => row.who === "me" && row.text === sent.text);
        const next = index >= 0 ? fresh[index + 1] : undefined;
        if (view.error || next) {
          answer = view.error || (next?.who === "tex" && next.text) || "See the conversation in Tex.";
          pending = undefined;
        }
      }
      const session = live?.session;
      const state = {
        id, dark: current.dark, answer, busy: !!pending,
        paused: session?.state === "paused",
        time: live ? clock(recordElapsedMs(live, Date.now())) : "",
        words: session?.transcript.slice(-4).map(part => part.text).join(" ").slice(-600) ?? "",
        interim: current.preview.slice(-600),
      };
      const action = overlayAction(await panel(state), id);
      if (disposed || !action || (meetings.getSnapshot().live?.session.id ?? "") !== id) return;
      if (action.action === "start") {
        const event = "event" in action && action.event ? scheduledEvent(action.event) : undefined;
        if (event) now.current.join(event);
        else now.current.start();
      }
      if (action.action === "pause") await meetings.pause();
      if (action.action === "resume") await meetings.resume();
      if (action.action === "stop") await meetings.end();
      const latest = meetings.getSnapshot().live?.session;
      if ("text" in action && action.text && latest && !pending) {
        const { chat, preview } = now.current;
        if (!chat.available || chat.phase !== "listed" || chat.sending || chat.busy || chat.unread) {
          answer = "Tex isn’t ready. Try again in a moment.";
          return;
        }
        const ask = meetingQuestion(action.text, latest.title, latest.attendees.map(a => a.name || "").filter(Boolean),
          latest.transcript.map(part => part.text).join("\n"), preview);
        pending = { text: ask.text, before: new Set(chat.lines.map(row => "id" in row ? row.id : "")) };
        answer = "Asking Tex…";
        chat.send(ask.text, {
          files: [new File([ask.attachment], "live-transcript.txt", { type: "text/plain" })],
          seen: { selection: ask.selection },
        });
      }
    };
    function poll() {
      void tick().catch(() => { answer = "Couldn’t complete that. Try again."; pending = undefined; })
        .finally(() => { if (!disposed) timer = setTimeout(poll, id ? 350 : 900); });
    }
    poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [enabled, panel, id, workspaceId, endpoint]);
}
