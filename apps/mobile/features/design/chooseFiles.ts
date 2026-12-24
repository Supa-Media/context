/**
 * The chooser that is open now, held here until it answers.
 *
 * An input that is on no page and in no variable can be collected while its chooser is still open. WebKit then drops
 * the chooser's answer with it (`~FileInputType` invalidates the chooser), so in Safari and in the Mac app a file
 * picked slowly was sometimes never heard of. Chromium keeps such an input alive by itself.
 */
let open: HTMLInputElement | null = null;

/** The input whose chooser has not answered yet. For the test of the paragraph above. */
export function openChooser(): HTMLInputElement | null {
  return open;
}

/**
 * The browser's own file chooser. `onChosen` gets what was picked, never an empty list; `onCancel` is told when the
 * chooser closed with nothing. Does nothing where there is no document.
 */
export function chooseFiles(
  { accept, multiple = false }: { accept: string; multiple?: boolean },
  onChosen: (files: File[]) => void,
  onCancel: () => void = () => {},
): void {
  if (typeof document === "undefined") return;
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = multiple;
  const answered = (then: () => void) => {
    if (open === input) open = null;
    then();
  };
  input.onchange = () => {
    const files = [...(input.files ?? [])];
    answered(() => (files.length > 0 ? onChosen(files) : onCancel()));
  };
  input.oncancel = () => answered(onCancel);
  open = input;
  input.click();
}
