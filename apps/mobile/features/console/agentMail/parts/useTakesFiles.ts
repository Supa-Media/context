/** Files pasted into the reply box, or dropped anywhere on the thread it answers. The browser's own; a phone has neither. */

import { useEffect, useRef, useState, type RefObject } from "react";
import type { View } from "react-native";

/** Marks the part of the page a file may be dropped on, for the box inside it. */
export const DROP_AREA = { dataSet: { mailDrop: "" } } as object;

/**
 * Words copied from a document or a sheet come with a picture of themselves, and it is the words that are wanted. A
 * picture copied off a page comes with its HTML and no words.
 */
export function pastedFiles(data: DataTransfer | null): File[] {
  if (data === null) return [];
  const files = [...data.files];
  const types = [...data.types];
  return files.length > 0 && types.includes("text/html") && types.includes("text/plain") ? [] : files;
}

const hasFiles = (event: DragEvent) => [...(event.dataTransfer?.types ?? [])].includes("Files");

/** `take` gets what lands; null takes nothing. Answers whether a file is being held over it now. */
export function useTakesFiles(box: RefObject<View | null>, take: ((files: File[]) => void) | null): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(take);
  latest.current = take;
  const on = take !== null;
  useEffect(() => {
    const node = box.current as unknown as HTMLElement | null;
    if (!on || node === null || typeof node.addEventListener !== "function") return;
    const area = node.closest<HTMLElement>("[data-mail-drop]") ?? node;
    const paste = (event: ClipboardEvent) => {
      const files = pastedFiles(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      latest.current?.(files);
    };
    const drag = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      // Without this the browser opens the file in the page's place, and what was written is lost.
      event.preventDefault();
      setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (!area.contains(event.relatedTarget as Node | null)) setOver(false);
    };
    const drop = (event: DragEvent) => {
      setOver(false);
      if (!hasFiles(event)) return;
      event.preventDefault();
      latest.current?.([...(event.dataTransfer?.files ?? [])]);
    };
    node.addEventListener("paste", paste);
    area.addEventListener("dragover", drag);
    area.addEventListener("dragleave", leave);
    area.addEventListener("drop", drop);
    return () => {
      node.removeEventListener("paste", paste);
      area.removeEventListener("dragover", drag);
      area.removeEventListener("dragleave", leave);
      area.removeEventListener("drop", drop);
    };
  }, [box, on]);
  return over;
}

/** Whether this surface can pick a file. */
export const CAN_PICK = typeof document !== "undefined";

export function pickFiles(accept: string, onPicked: (files: File[]) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = true;
  input.onchange = () => {
    const picked = [...(input.files ?? [])];
    if (picked.length > 0) onPicked(picked);
  };
  input.click();
}
