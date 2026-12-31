/**
 * `@context/desktop-bridge` — the surface between the one UI and the shell.
 *
 * One import for `apps/mobile` (which asks) and for `apps/desktop` (which
 * answers). `apps/mcp` imports none of it, and that is a check rather than a
 * sentence: `scripts/check-gateway-imports.mjs` refuses any specifier naming
 * this package from the gateway's tree, self-tested, run by `mcp.yml` on every
 * pull request. The gateway is a dependency-free Workers bundle that writes
 * meetings into a customer's bucket; an Electron-shaped IPC contract has no
 * business in its dependency graph.
 *
 * See `src/contract.ts` for the shape and `src/bridge.ts` for the one function
 * that reaches for `window.desktop`.
 */

export {
  BRIDGE_CHANNEL_NAMES,
  BRIDGE_CHANNELS,
  BRIDGE_VERSION,
  CAPABILITY_NAMES,
  MEETING_WRITE_KINDS,
  MIN_BRIDGE_VERSION,
  NO_CAPABILITIES,
  TRAY_COMMANDS,
  capabilitiesFrom,
} from "./contract.ts";

export type {
  AudioLevel,
  CaptureFault,
  CaptureStarted,
  CaptureState,
  CaptureStateUpdate,
  CaptureSummary,
  ConnectionView,
  DesktopBridge,
  LocalNotes,
  LocalNotesReply,
  MoveWorkspace,
  MoveWorkspaceReply,
  MoveWorkspaceRequest,
  DesktopCapabilities,
  DesktopPlatform,
  DesktopShell,
  DetectionView,
  ImessageStatus,
  LocalAgentAsk,
  LocalAgentReply,
  LocalAgentStatus,
  MachineApprovalResult,
  MeetingWrite,
  MeetingWriteAck,
  MeetingWriteKind,
  MessagesBackupDownload,
  MessagesBackupFiles,
  MessagesBackupFilesChoice,
  MessagesBackupPhase,
  ImessageSending,
  MessagesBackupView,
  MessagesLivePhase,
  MessagesLiveView,
  OutboxStatus,
  PendingMachineApproval,
  SpellingCheck,
  MachineRunState,
  MachineRunStatus,
  UpcomingMeetings,
  UpcomingMeetingView,
  StartCaptureRequest,
  TranscribesAt,
  TranscriptSegment,
  TrayCommand,
  Unsubscribe,
} from "./contract.ts";

export {
  getDesktopBridge,
  inspectDesktopBridge,
  isSupportedBridgeVersion,
} from "./bridge.ts";

export type { BridgeRefusal, BridgeScope } from "./bridge.ts";

export {
  SHELL_MIN_PAGE_WIDTH_PX,
  SHELL_TITLE_BAND_LEAD_PX,
  SHELL_TITLE_BAND_PX,
  SHELL_TRAFFIC_LIGHTS,
} from "./layout.ts";
export type { ShellTrafficLightsPosition } from "./layout.ts";

export { machineFoldersFrom, machineIdFrom, machineStatusFrom, MAX_MACHINE_FOLDERS } from "./machine.ts";

export { offlineStoreOf } from "./offlineStore.ts";
export type { NotesCopy, OfflineStoreBridge, UnsentRow, UnsentStore } from "./offlineStore.ts";
