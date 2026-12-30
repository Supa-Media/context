import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FileBrowser } from "../browser";
import { Confirm } from "../Dialogs";
import { checkingLine } from "../fileBrowser/openingNotice";
import type { ArchiveOpens } from "../fileBrowser/useOpeningNotice";
import { sharesBreakingWarning, sharesBreakingWarningMany } from "../shares";

/**
 * The archive dialog, for one thing or several.
 *
 * "Nothing is deleted" is true of the bytes and was false of the access: a share is stored against the path, so
 * archiving takes every outstanding link with it. And somebody new may be able to open it in the Archive. Both are
 * said here, after the reassurance people came for, so that archiving asks once.
 *
 * Who that is takes a moment, so its line is there from the start and says so. Archive pressed before then waits for
 * it: with nobody new it goes on, and with somebody it takes a second press, once they have been named. After the yes
 * the dialog stays, busy, until the archive's own check is done (`ArchiveHow.asker`), and Cancel still stops it. An
 * archive that would be refused closes it: why has been said.
 */
export function ArchiveConfirm({ files, paths, onClose }: { files: FileBrowser; paths: readonly string[]; onClose: () => void }) {
  /** Undefined while it is being found out. */
  const [opens, setOpens] = useState<Exclude<ArchiveOpens, "refused"> | undefined>(undefined);
  const [held, setHeld] = useState(false);
  const [pressed, setPressed] = useState(false);
  const live = useRef(true);
  const stop = useRef<AbortController | null>(null);

  const archive = (known: Exclude<ArchiveOpens, "refused">) => {
    const told = known === null ? {} : { told: known.told };
    // Without a check of its own (the demo), there is nothing to stay open for.
    if (files.archiveOpens === undefined) onClose();
    else stop.current = new AbortController();
    const how = stop.current === null ? told : { ...told, asker: { signal: stop.current.signal, settled: () => live.current && onClose() } };
    if (paths.length === 1) files.archive(paths[0]!, how);
    else files.archiveMany(paths, how);
  };
  const now = useRef({ paths, archiveOpens: files.archiveOpens, onClose, archive, pressed });
  now.current = { ...now.current, onClose, archive, pressed };

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  // Before it is painted, so a dialog with nothing to find out never says it is looking.
  useLayoutEffect(() => {
    let wanted = true;
    const asked = now.current.archiveOpens?.(now.current.paths) ?? null;
    if (asked === null) return setOpens(null);
    setHeld(true);
    void asked.then((answer) => {
      if (!wanted) return;
      if (answer === "refused") return now.current.onClose();
      setOpens(answer);
      if (!now.current.pressed) return;
      if (answer === null) now.current.archive(null);
      else setPressed(false);
    });
    return () => {
      wanted = false;
    };
  }, []);

  const one = paths.length === 1;
  const checking = checkingLine(paths.length);
  return (
    <Confirm
      title={one ? "Archive this?" : "Archive these?"}
      body={[
        one
          ? `${paths[0]!} moves into the archive with its original path kept inside, so you can move it straight back. Nothing is deleted.`
          : `These ${paths.length} items move into the archive with their original paths kept inside, so you can move them straight back. Nothing is deleted.`,
        one ? sharesBreakingWarning(files.shares, paths[0]!, "Archiving") : sharesBreakingWarningMany(files.shares, paths, "Archiving"),
      ]
        .filter(Boolean)
        .join(" ")}
      holdLine={held}
      line={!held ? undefined : opens === undefined ? checking : opens?.line}
      confirmLabel="Archive"
      busy={pressed ? checking : null}
      onCancel={() => {
        stop.current?.abort();
        onClose();
      }}
      onConfirm={() => {
        setPressed(true);
        if (opens !== undefined) archive(opens);
      }}
    />
  );
}
