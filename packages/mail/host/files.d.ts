/** The browser's file chooser returns only files the reader picked. */
export function chooseFiles(options: { accept: string; multiple: true }, chosen: (files: File[]) => void): void;
