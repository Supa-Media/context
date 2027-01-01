/** Hands what the page was given to the parts that reach for it: where files go, how speech becomes words, which links are notes. */

import type { ReactNode } from "react";
import { KeyboardRoomMade } from "../../../../design/keyboardRoom";
import { SpeechContext } from "../../../../voice/phone/speechPort";
import { NoteLinksContext } from "../data/noteLinks";
import type { MailPorts } from "../ports";
import { FilesContext } from "./filesPort";
import { useCutTitles } from "./cutTitles";

export function Handed({ ports, children }: { ports: Pick<MailPorts, "files" | "speech" | "links">; children: ReactNode }) {
  useCutTitles();
  return (
    <FilesContext.Provider value={ports.files ?? null}>
      <SpeechContext.Provider value={ports.speech ?? null}>
        <KeyboardRoomMade.Provider value>
          <NoteLinksContext.Provider value={ports.links ?? null}>{children}</NoteLinksContext.Provider>
        </KeyboardRoomMade.Provider>
      </SpeechContext.Provider>
    </FilesContext.Provider>
  );
}
