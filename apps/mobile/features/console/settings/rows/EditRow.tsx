import { useState } from "react";
import { TextField } from "../../../design/components/Input";
import { RowButton, RowButtons, RowDetail, SettingsRow, type SettingsRowProps } from "./SettingsRow";

/**
 * A row whose value is typed: it shows the value, and Change opens the box in
 * place with Save and Cancel (the settings board's "Pressing Change edits in
 * place"). `onSave` throws to refuse; its message, or a plain one, is said
 * under the box, which stays open with what was typed.
 */
export function EditRow({
  title,
  label = title,
  value,
  empty,
  onSave,
  maxLength,
  buttonLabel = `Change ${title.toLowerCase()}`,
  fieldTestID,
  ...row
}: Pick<SettingsRowProps, "icon" | "picture" | "testID"> & {
  title: string;
  /** The box's own label, when the row's title is not enough. */
  label?: string;
  /** `null` is still loading. */
  value: string | null;
  /** What to say when Save is pressed with nothing typed. */
  empty: string;
  onSave: (next: string) => Promise<unknown>;
  maxLength?: number;
  buttonLabel?: string;
  fieldTestID: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const close = () => {
    setDraft(null);
    setError(undefined);
  };

  const save = async () => {
    const next = (draft ?? "").trim();
    if (saving) return;
    if (next === value) return close();
    if (next === "") return setError(empty);
    setSaving(true);
    setError(undefined);
    try {
      await onSave(next);
      close();
    } catch (failure) {
      const message = (failure as { data?: { message?: string } })?.data?.message;
      setError(message ?? "That didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <SettingsRow
        {...row}
        title={title}
        value={value ?? "Loading"}
        valueTestID={`${fieldTestID}-value`}
        control={
          draft === null ? (
            <RowButton label="Change" accessibilityLabel={buttonLabel} disabled={value === null} onPress={() => setDraft(value)} testID={`${fieldTestID}-change`} />
          ) : null
        }
      />
      {draft === null ? null : (
        <RowDetail>
          <TextField
            label={label}
            value={draft}
            onChangeText={(next) => {
              setDraft(next);
              setError(undefined);
            }}
            onSubmitEditing={() => void save()}
            autoFocus
            {...(maxLength === undefined ? {} : { maxLength })}
            error={error}
            testID={fieldTestID}
          />
          <RowButtons>
            <RowButton label={saving ? "Saving" : "Save"} disabled={saving} onPress={() => void save()} testID={`${fieldTestID}-save`} />
            <RowButton label="Cancel" disabled={saving} onPress={close} testID={`${fieldTestID}-cancel`} />
          </RowButtons>
        </RowDetail>
      )}
    </>
  );
}
