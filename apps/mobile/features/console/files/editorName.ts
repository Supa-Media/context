import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/**
 * What the note's text box is called.
 *
 * CodeMirror's content element is the thing with `role="textbox"` and the
 * keyboard focus, so the name has to be on it: a label on the box drawn round
 * the editor names nothing, and a screen reader said "edit text" for every
 * note. Both hosts set it, the web page directly and the phone's web view over
 * the bridge (`note-name`), and again when another note opens in the same
 * editor.
 */
export const setEditorName = StateEffect.define<string>();

const nameField = StateField.define<string>({
  create: () => "",
  update: (name, transaction) => {
    for (const effect of transaction.effects) if (effect.is(setEditorName)) return effect.value;
    return name;
  },
});

export function editorName(): Extension {
  return [
    nameField,
    // The field is named inside the function so the attribute follows it on every update.
    EditorView.contentAttributes.of((view): Record<string, string> => {
      const name = view.state.field(nameField, false) ?? "";
      return name === "" ? {} : { "aria-label": name };
    }),
  ];
}
