import type { NeedsMore, Nothing } from "../needsMore";
import { EditorView } from "@codemirror/view";
import type { CommentsAsk } from "@context/mail/host/comments";
import { follow as followThread } from "../../files/comments/commentsRoute";
import { startComment } from "../../files/comments/extension";

export { askLine, mayResolve } from "../../files/comments/askState";
export type { CommentsAsk };
export { delegateLabel } from "../../files/comments/mentions";
export type { MentionRow } from "../../files/comments/mentions";
export { commenterFor } from "../../files/comments/model";
export { useCommentsAsk } from "../../files/comments/useCommentsAsk";
export { useNoteComments } from "../../files/comments/useNoteComments";
export { commentFromQuery, wantThreadIn } from "../../files/comments/wantedThread";

/** Mail only asks for the whole inbox, including after a mute or unsubscribe. */
export function follow(ask: CommentsAsk, path: string, mode: "mute" | "unsubscribe", thread?: string) {
  return followThread(({ follow }) => {
    if (follow?.mode !== "mute" && follow?.mode !== "unsubscribe") return Promise.resolve(null);
    return ask({ filter: "all", follow: { ...follow, mode: follow.mode } });
  }, path, mode, thread);
}

/** Starts a comment on the words selected in the editor inside `host`; false when none are. */
export function commentIn(host: unknown): (() => boolean) | undefined {
  if (typeof HTMLElement === "undefined" || !(host instanceof HTMLElement)) return undefined;
  return () => {
    const dom = host.querySelector<HTMLElement>(".cm-editor");
    const view = dom === null ? null : EditorView.findFromDOM(dom);
    return view !== null && startComment(view);
  };
}

type Fits<Host extends Contract, Contract> = Host;
export type HostComments = Fits<typeof import("./comments"), typeof import("@context/mail/host/comments")>;
export type HostCommentsAsks = Nothing<NeedsMore<typeof import("./comments"), typeof import("@context/mail/host/comments")>>;
