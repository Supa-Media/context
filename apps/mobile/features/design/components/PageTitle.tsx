import type { ReactNode } from "react";
import type { StyleProp, TextStyle } from "react-native";
import { Text } from "./Text";

/**
 * The one page title: Libron at 600, 30 on a pointer and 28 on a phone, the
 * way the note page draws its heading (the approved mock, Dec 9; UI guide,
 * 1-foundations type). Every page heading uses this: folder pages, Projects,
 * Areas, Data, Settings and its pages, Agent Mail, the vault, the trash.
 *
 * Never a lowercase sans heading: a folder's own lowercase name is shown with
 * its first letter capitalised (`pageTitleText`), as the mock's "Archive" is.
 */
export function PageTitle({
  children,
  compact = false,
  level = 1,
  numberOfLines,
  style,
  testID,
}: {
  children: ReactNode;
  /** A phone's layout. */
  compact?: boolean;
  /** The heading level a screen reader announces. */
  level?: 1 | 2;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
  testID?: string;
}) {
  return (
    <Text
      variant={compact ? "pageTitleTouch" : "pageTitle"}
      role="heading"
      aria-level={level}
      {...(numberOfLines === undefined ? {} : { numberOfLines })}
      style={style}
      {...(testID === undefined ? {} : { testID })}
    >
      {children}
    </Text>
  );
}

/**
 * A folder or place name as a page title: an all-lowercase name gets a capital
 * first letter ("archive" reads "Archive"); a name somebody cased themselves
 * ("iPhone notes", "README") is left exactly as they wrote it.
 */
export function pageTitleText(name: string): string {
  if (name === "" || name !== name.toLowerCase()) return name;
  return name.charAt(0).toUpperCase() + name.slice(1);
}
