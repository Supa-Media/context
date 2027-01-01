/** New section: its name, which is all one is. It is made as the chat goes in it. */

import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { densityFor } from "../../../../app/frame";
import { Button } from "../../../../design/components/Button";
import { Dialog, DialogActions } from "../../../../design/components/Dialog";
import { TextField } from "../../../../design/components/Input";
import { MAX_SECTION_NAME, sectionNamed } from "../data/pins";

export function NameSection({ chat, names, onName, onCancel }: {
  /** Who the chat is with, or what it is called. */
  chat: string;
  /** Those there are: one of them by name is that one. */
  names: readonly string[];
  onName: (name: string) => void;
  onCancel: () => void;
}) {
  const [said, setSaid] = useState("");
  const phone = densityFor(useWindowDimensions().width) === "compact";
  const name = sectionNamed(said, names);
  const make = () => name !== null && onName(name);
  return (
    <Dialog title="New section" onClose={onCancel} sheet={phone}>
      <TextField label="Section name" labelHidden size="lg" autoFocus value={said} onChangeText={setSaid} onSubmitEditing={make} maxLength={MAX_SECTION_NAME} placeholder="Section name" hint={`${chat} moves into it.`} testID="agent-mail-section-name" />
      <DialogActions>
        <Button label="Cancel" variant="dialog" onPress={onCancel} />
        <Button label="Create" variant="dialogPrimary" disabled={name === null} onPress={make} testID="agent-mail-section-make" />
      </DialogActions>
    </Dialog>
  );
}
