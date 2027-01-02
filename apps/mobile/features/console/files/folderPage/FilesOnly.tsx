import type { ComponentProps, ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { space } from "../../../design/tokens";
import { FolderHead } from "./Head";

/** The Projects folder while its app is off or not known yet: its title and its files, and nothing of the app's read. */
export function FilesOnly({ fallbackTitle, icon, compact, titleActions, rule, files }: {
  fallbackTitle: string;
  icon?: ComponentProps<typeof FolderHead>["icon"];
  compact: boolean;
  titleActions?: ReactNode;
  rule: ReactNode;
  files: ReactNode;
}) {
  return (
    <>
      <FolderHead title={fallbackTitle} icon={icon ?? null} switcher={null} large={compact} actions={titleActions} plain>
        {rule}
      </FolderHead>
      <View style={styles.contents}>{files}</View>
    </>
  );
}

const styles = StyleSheet.create({ contents: { marginTop: space.x3 } });
