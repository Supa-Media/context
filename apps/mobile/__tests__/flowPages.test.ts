/**
 * The pages outside Settings are settings pages with a way through them
 * (docs/decisions/app-and-console/settings-one-page.md, 2026-12-22). A step
 * that draws its own card, intro or radio list is the look the owner sent
 * back, so a screen here may not import one.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "@jest/globals";

const FEATURES = join(__dirname, "../features");

const SCREENS = [
  "invite/InviteScreen.tsx",
  "consent/ConsentScreen.tsx",
  "auth/AccountSetupScreen.tsx",
  "auth/CodeStep.tsx",
  "onboarding/redesign/ForkStep.tsx",
  "onboarding/steps/NameStep.tsx",
  "onboarding/steps/StorageStep.tsx",
  "onboarding/steps/ConnectProgress.tsx",
  "onboarding/steps/PointAtBucket.tsx",
  "onboarding/steps/ManagedSettling.tsx",
  "workspace/CreateWorkspaceScreen.tsx",
  "workspace/steps/WorkspaceNameStep.tsx",
  "workspace/steps/WorkspaceStorageStep.tsx",
  "workspace/steps/WorkspaceLayoutStep.tsx",
  "workspace/steps/WorkspaceImageStep.tsx",
  "workspace/steps/WorkspacePeopleStep.tsx",
  "workspace/steps/WorkspaceDoneStep.tsx",
  "console/files/data/ConnectSource.tsx",
  "console/files/data/GithubConnect.tsx",
  "console/files/data/ShopifyConnect.tsx",
  "console/storage/VaultImport.tsx",
  "console/storage/StorageChoice.tsx",
  "console/storage/ConnectForm.tsx",
  "agentSetup/ui/GuideFrame.tsx",
  "agentSetup/ui/ConnectSteps.tsx",
  "agentSetup/ui/BringStep.tsx",
  "agentSetup/ui/parts.tsx",
  "console/shared/SharedPane.tsx",
  "console/activity/ActivityPage.tsx",
  "console/activity/ActivityRows.tsx",
  "console/panes/browsePane/NotFoundNote.tsx",
];

const BANNED = [/components\/Card"/, /components\/Hint"/, /components\/Field"/, /components\/Pill"/, /components\/EmptyState"/, /\bChoiceGroup\b/, /\bCheckGroup\b/];

describe("a page outside Settings is drawn from the settings rows", () => {
  test.each(SCREENS)("%s draws no card, hint, pill or radio list", (screen) => {
    const file = join(FEATURES, screen);
    expect(existsSync(file)).toBe(true);
    const source = readFileSync(file, "utf8");
    expect(BANNED.filter((pattern) => pattern.test(source)).map(String)).toEqual([]);
  });

  test("and it is built on the shared frame or rows", () => {
    const loose = SCREENS.filter((screen) => !/flow\/Flow"|SettingsRow"/.test(readFileSync(join(FEATURES, screen), "utf8")));
    expect(loose).toEqual([]);
  });
});
