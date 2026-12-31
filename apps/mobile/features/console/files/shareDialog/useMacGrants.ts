import { useCallback, useEffect, useRef, useState } from "react";
import { listOf, type Directory, type MacAccess } from "../device/macSharing";
import type { MacSharingDoor } from "../fileBrowser/useMacSharing";
import type { GrantWrite } from "./grants";
import type { ShareGrants } from "./useShareGrants";

/** `useShareGrants` for a workspace on a Mac: nothing here reaches the control plane. `undefined` while loading, `null` when it can't be read. */
export function useMacGrants(door: MacSharingDoor, path: string, directory: Directory): ShareGrants | null | undefined {
  const [held, setHeld] = useState<{ path: string; now: MacAccess | null }>();
  const [saving, setSaving] = useState(false);
  const latest = useRef({ door, path });
  latest.current = { door, path };

  const read = useCallback(async () => {
    const now = await door.read(path).catch(() => null);
    // An answer for a place no longer on screen is nobody's.
    if (latest.current.door === door && latest.current.path === path) setHeld({ path, now });
  }, [door, path]);
  useEffect(() => void read(), [read]);

  const save = useCallback(
    async (write: GrantWrite, expected: number) => {
      setSaving(true);
      try {
        const said = await door.save(path, write, expected, directory);
        // Read again whatever came of it, so the next change starts from what is there.
        await read();
        return said;
      } finally {
        setSaving(false);
      }
    },
    [directory, door, path, read],
  );
  if (held?.path !== path) return undefined;
  return held.now === null ? null : { list: listOf(held.now, directory), save, saving, onMac: true };
}
