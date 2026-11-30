/** Types for `texSettings.cjs`; see that file. Data only: the titles and lines are Tex's. */

export type TexSettingWhere = "1:1" | "group";

export interface TexSetting {
  key: string;
  /** The settings page section it sits in. */
  section: string;
  where: readonly TexSettingWhere[];
  /** Whether Tex changes it from a text. */
  byText: boolean;
  /** The `send` action that changes it, when `byText`. */
  via?: string;
  /** Where in the app it changes, when it doesn't by text. */
  appPath?: string;
}

export declare const TEX_SETTINGS: readonly TexSetting[];
export declare const WHERE: readonly TexSettingWhere[];
export declare function texSetting(key: string): TexSetting | null;
