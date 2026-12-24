/** Which chats show their closed threads, read the first time a chat's are asked for. */

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { ChatThreads, MailStore } from "./store";

type Shown = Readonly<Record<string, boolean>>;

export function useClosedShown(store: MailStore, chat: string | null, threads: ChatThreads | undefined): [Shown, Dispatch<SetStateAction<Shown>>] {
  const [shown, setShown] = useState<Shown>({});
  const wanted = chat !== null && shown[chat] === true && threads !== undefined && threads.closedCount > 0 && threads.closed.rows === null && !threads.closed.loading && !threads.closed.failed;
  useEffect(() => {
    if (wanted) void store.readClosed(chat!);
  }, [wanted, chat, store]);
  return [shown, setShown];
}
