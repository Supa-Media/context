import { createContext, useContext, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import type { PickedFile } from "./appChatFiles";
import type { AppChatView } from "./appChatView";
import type { EditTarget, ReplyTarget } from "./TexChatComposer";

/**
 * WHERE THE CHAT WITH TEX LIVES ON A PHONE.
 *
 * There Tex is a page of Mail, and Mail goes when another tab is opened. What is being said must not go with it: a text
 * still sending, one that failed and waits for Send again, an open edit, a reply and what is half written are all there
 * on the way back. So the shell around the tabs keeps the one chat from the first time it is opened, and the page only
 * draws it. Elsewhere there is no home, and a chat is kept by the panel it stands in.
 */
export interface TexHome {
  /** The chat of this workspace as it stands, or null until it is kept (`keep`). */
  viewOf: (workspaceId: string) => AppChatView | null;
  keep: (chat: KeptChat) => void;
  /** What is in the box of this workspace's chat, written to as it changes. */
  boxOf: (workspaceId: string) => TexBox;
}

/** `Keeper` runs the chat and draws nothing. It comes with the chat's own code, so the shell does not load that first. */
export interface KeptChat {
  readonly workspaceId: string;
  readonly endpoint: string;
  readonly Keeper: ComponentType<KeeperProps>;
}
export interface KeeperProps {
  workspaceId: string;
  endpoint: string;
  onView: (view: AppChatView) => void;
}

export interface TexBox {
  text: string;
  pictures: readonly Blob[];
  files: readonly PickedFile[];
  reply: ReplyTarget | null;
  /** The row being edited; `text` is then its words as they are now. */
  edit: EditTarget | null;
}
const emptyBox = (): TexBox => ({ text: "", pictures: [], files: [], reply: null, edit: null });

const TexHomeContext = createContext<TexHome | null>(null);
export const useTexHome = (): TexHome | null => useContext(TexHomeContext);

export function TexHomeProvider({ children }: { children: ReactNode }) {
  const [kept, setKept] = useState<KeptChat | null>(null);
  const [shown, setShown] = useState<{ workspaceId: string; view: AppChatView } | null>(null);
  const boxes = useRef(new Map<string, TexBox>());
  const home = useMemo<TexHome>(
    () => ({
      viewOf: (workspaceId) => (shown?.workspaceId === workspaceId ? shown.view : null),
      keep: (chat) => setKept((was) => (was !== null && was.workspaceId === chat.workspaceId && was.endpoint === chat.endpoint ? was : chat)),
      boxOf: (workspaceId) => {
        const box = boxes.current.get(workspaceId) ?? emptyBox();
        boxes.current.set(workspaceId, box);
        return box;
      },
    }),
    [shown],
  );
  return (
    <TexHomeContext.Provider value={home}>
      {children}
      {kept === null ? null : <kept.Keeper key={kept.workspaceId} workspaceId={kept.workspaceId} endpoint={kept.endpoint} onView={(view) => setShown({ workspaceId: kept.workspaceId, view })} />}
    </TexHomeContext.Provider>
  );
}
