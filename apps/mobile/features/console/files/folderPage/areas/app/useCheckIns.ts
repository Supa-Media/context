/** A check-in declares its own answer sheet. Read both as this reader, including after submitting without opening the note. */
import { useEffect, useReducer, useState } from "react";
import type { DataSource } from "../../../data/sources";
import type { ReadBody } from "../useReadings";
import { checkInSources, readCheckIn, type ReadCheckIn } from "./areasModel";

async function readOne(source: DataSource, read: ReadBody, signal: AbortSignal): Promise<ReadCheckIn | null> {
  const note = await read(source.aboutPath, { signal });
  if (signal.aborted || !note || note.encrypted) return null;
  const form = readCheckIn(source, note.text, null);
  if (!form || "problem" in form) return null;
  const sheet = await read(form.checkIn.responses, { signal });
  if (signal.aborted || sheet?.encrypted) return null;
  if (!sheet) return form;
  const parsed = readCheckIn(source, note.text, sheet.text);
  return parsed && !("problem" in parsed) ? parsed : null;
}

export function useCheckIns(sources: readonly DataSource[], read: ReadBody | undefined) {
  const [round, refresh] = useReducer((n: number) => n + 1, 0);
  const [loaded, setLoaded] = useState<{ read: ReadBody; items: ReadCheckIn[] } | null>(null);
  useEffect(() => {
    if (!read) return;
    const controller = new AbortController();
    const { signal } = controller;
    const reads = checkInSources(sources).map((source) => readOne(source, read, signal).catch(() => null));
    void Promise.all(reads).then((results) => {
      if (!signal.aborted) setLoaded({ read, items: results.filter((item) => item !== null) });
    });
    return () => controller.abort();
  }, [sources, read, round]);

  // Keep the note mounted through its own saves, but never keep another reader's answers or a removed source.
  const visible = new Set(checkInSources(sources).map((source) => source.aboutPath));
  const checkIns = loaded?.read === read && loaded ? loaded.items.filter((item) => visible.has(item.aboutPath)) : [];
  return { checkIns, refresh };
}
