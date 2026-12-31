export type WorkspaceLocationId = "cloud" | "mac";

export interface LocationProps {
  deviceSharing: boolean;
  onLeave: () => void;
  value: WorkspaceLocationId;
  onChange: (value: WorkspaceLocationId) => void;
  onContinue: () => void;
}
