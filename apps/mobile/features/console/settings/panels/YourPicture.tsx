import { ROW_FACE } from "../../../design/components/ListRow";
import { useState } from "react";
import { useConvex } from "convex/react";

import { api } from "@context/convex/_generated/api";
import { FaceView } from "../../faces/PersonFace";
import { useMyFace } from "../../faces/useFace";
import { RowButton, RowButtons, RowDetail, RowProblem, SettingsRow } from "../rows/SettingsRow";
import { pickSquarePhoto } from "./pickSquarePhotoEntry";

/**
 * The Picture row: the face other people see beside your name.
 *
 * It is your personal workspace's icon unless you upload a photo, which then
 * wins and is saved with your account rather than in any bucket, so it shows
 * wherever your notes are stored (Dev2, 2026-09-28). With neither, you are the
 * brush drawing on your handle's colour. It lives on Settings › Profile, because it
 * is the person's, not the workspace's; the workspace picture is on General.
 */
export function YourPicture() {
  const mine = useMyFace();
  /*
    `useConvex` rather than `useAction`, because this panel is also mounted
    where no backend is (the landing page's console, the demo), and
    `useAction` throws there. With no client there is nothing to upload to,
    so the section is absent.
  */
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (convex === undefined) return null;

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      const message = (failure as { data?: { message?: string } })?.data?.message;
      setError(message ?? "That didn’t save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function upload() {
    const picked = await pickSquarePhoto();
    if (picked.kind === "canceled") return;
    if (picked.kind === "error") {
      setError(picked.message);
      return;
    }
    await run(() =>
      convex!.action(api.functions.faces.setMyPhoto, { bytes: picked.bytes, contentType: picked.contentType }),
    );
  }

  const startUpload = () => void upload();
  return (
    <>
      <SettingsRow
        title="Picture"
        value={mine.uploaded ? "Your photo" : mine.face === undefined ? null : "Your workspace's picture"}
        picture={<FaceView face={mine.face} name={mine.handle} size={ROW_FACE} testID="your-picture-face" />}
        testID="your-picture"
        control={
          <RowButton
            label={open ? "Close" : "Change"}
            accessibilityLabel="Change your picture"
            disabled={busy}
            // With no photo of their own there is one thing to do, so Change does it.
            onPress={mine.uploaded ? () => setOpen(!open) : startUpload}
            testID={mine.uploaded ? "your-picture-change" : "your-picture-upload"}
          />
        }
      />
      {open && mine.uploaded ? (
        <RowDetail>
          <RowButtons>
            <RowButton label="New photo" onPress={startUpload} disabled={busy} testID="your-picture-upload" />
            <RowButton
              label="Remove"
              accessibilityLabel="Remove your photo"
              onPress={() => void run(() => convex.mutation(api.functions.faces.clearMyPhoto, {}))}
              disabled={busy}
              testID="your-picture-clear"
            />
          </RowButtons>
        </RowDetail>
      ) : null}
      {error === null ? null : <RowProblem testID="your-picture-error">{error}</RowProblem>}
    </>
  );
}
