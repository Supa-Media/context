import { AGENT_SETUP_PREVIEWS, type AgentSetupPreviewKey } from "./agentSetupScreens";

/** One screen of the "Connect your AI" guide: `/e2e-fixture?screen=agent-guide&at=<key>`. */
export function AgentGuideFixture({ at }: { at: string | undefined }) {
  const { Component, props } = AGENT_SETUP_PREVIEWS[(at ?? "guide-claude-done") as AgentSetupPreviewKey];
  return <Component {...props} />;
}
