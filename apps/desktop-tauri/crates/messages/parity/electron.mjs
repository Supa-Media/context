// The Electron app's backup, run until there is nothing left to do. The twin of `examples/copy_all.rs`.
import { DesktopStore } from "../../../../desktop/src/main/store.ts";
import { MessagesBackupService, backupBridgeStatus, machineLabel } from "../../../../desktop/src/main/messagesBackup.ts";

const [gateway, data] = process.argv.slice(2);
const service = new MessagesBackupService({
  store: new DesktopStore(data),
  connection: { baseUrl: () => gateway, token: async () => "token-1" },
  settings: () => ({ messagesBackup: true, messagesBackupPictures: true, messagesBackupVideos: process.env.VIDEOS !== undefined }),
  observeChatDb: () => ({ close() {} }),
});
do await service.runNow();
while (service.status().phase === "copying");
service.stop();
console.log(JSON.stringify(backupBridgeStatus(service.status(), machineLabel("Sams-Mac.local"))));
