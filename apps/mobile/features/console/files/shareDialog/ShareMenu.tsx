import type { IconName } from "../../../design/components/icons/names";

/*
  The share dialog's menu items. The menus themselves are the shared `Menu`
  (UI guide 3-components, "Menu"), opened from the trigger in `ShareDialog`, and
  this file no longer draws anything. It keeps the item shape the dialog's
  callers build their menus from; `ShareDialog` maps each item onto a `MenuItem`.
*/

export interface ShareMenuItem {
  id: string;
  label: string;
  detail?: string;
  icon?: IconName;
  /** Radio items: `true` draws the tick, `false` reserves its gutter. */
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  testID?: string;
  onPress: () => void;
}
