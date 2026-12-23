/** Permission prompts at the top of "Waiting on you", in the row every ask is drawn in. They run out, so they come first. */

import { isTex, type Prompt, type PromptsPort } from "../data/prompts";
import { rowTime } from "../data/words";
import { DidNotLoad } from "./Bits";
import { MailFace, TexFace } from "./Faces";
import { Row } from "./Topics";

export const askerFace = (asker: string, size: number) => (isTex(asker) ? <TexFace size={size} /> : <MailFace party={{ id: asker, name: asker, seat: "", kind: "app" }} size={size} />);

export function PromptRows({ prompts, port, now, open, narrow, onPrompt }: { prompts: readonly Prompt[]; port: PromptsPort; now: number; open: string | null; narrow: boolean; onPrompt: (prompt: Prompt) => void }) {
  return (
    <>
      {prompts.map((each) => {
        const from = `${each.personal ? "Personal · " : ""}${each.asker}`;
        // Beside an open one there is room for less: whose it is and who asks stay whole.
        const line = narrow && each.personal ? from : `Needs your OK · ${from}`;
        const time = rowTime(new Date(each.createdAt).toISOString(), now);
        return <Row key={each.id} title={each.title} line={line} waiting={false} time={time} on={open === each.id} narrow={narrow} face={askerFace(each.asker, 36)} label={[each.title, `Needs your OK · ${from}`, time].join(". ")} onPress={() => onPrompt(each)} testID={`agent-mail-prompt-${each.id}`} />;
      })}
      {port.failed ? <DidNotLoad what="Some permission prompts" retry={port.retry} /> : null}
    </>
  );
}
