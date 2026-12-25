/**
 * The network between a real `context-machine` and a workspace object's real socket code, for the end-to-end tests: a
 * WebSocket server (RFC 6455 text frames), enough for one runner, handing each frame to `machineSockets.js`.
 */
import { createHash } from "node:crypto";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function frameOf(text, opcode = 1) {
  const payload = Buffer.from(text);
  const head = payload.length < 126 ? Buffer.from([0x80 | opcode, payload.length]) : payload.length < 65536 ? Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 255]) : null;
  if (head === null) throw new Error("frame too long for this shim");
  return Buffer.concat([head, payload]);
}

/** Reads client frames off `socket`, unmasking them; calls `onText` per text frame and `onClose` once. */
function readFrames(socket, { onText, onClose }) {
  let buffered = Buffer.alloc(0);
  let closed = false;
  const close = () => {
    if (!closed) {
      closed = true;
      onClose();
    }
  };
  socket.on("data", (chunk) => {
    buffered = Buffer.concat([buffered, chunk]);
    for (;;) {
      if (buffered.length < 2) return;
      const opcode = buffered[0] & 0x0f;
      let length = buffered[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buffered.length < 4) return;
        length = buffered.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffered.length < 10) return;
        length = Number(buffered.readBigUInt64BE(2));
        offset = 10;
      }
      const masked = (buffered[1] & 0x80) !== 0;
      const maskAt = offset;
      if (masked) offset += 4;
      if (buffered.length < offset + length) return;
      const payload = Buffer.from(buffered.subarray(offset, offset + length));
      if (masked) for (let i = 0; i < payload.length; i += 1) payload[i] ^= buffered[maskAt + (i % 4)];
      buffered = buffered.subarray(offset + length);
      if (opcode === 1) onText(payload.toString("utf8"));
      else if (opcode === 8) {
        socket.end();
        close();
      } else if (opcode === 9) socket.write(frameOf(payload.toString("utf8"), 10));
    }
  });
  // A runner that was killed only ends its side: this end is closed too, as the object's own host closes it.
  socket.on("end", () => {
    socket.end();
    close();
  });
  socket.on("close", close);
  socket.on("error", close);
}

/** The object's end of the socket: the hibernation API's shape, written to the runner's TCP connection. */
export function bridgeOf(socket) {
  return {
    readyState: 1,
    attachment: null,
    sent: [],
    open: false,
    held: [],
    send(text) {
      this.sent.push(JSON.parse(text));
      // The object sends its challenge while accepting, before the 101 is written: held until then.
      if (this.open) socket.write(frameOf(text));
      else this.held.push(text);
    },
    close() {
      this.readyState = 3;
      try {
        socket.write(Buffer.from([0x88, 0]));
        socket.end();
      } catch {
        // Already gone.
      }
    },
    serializeAttachment(value) {
      this.attachment = structuredClone(value);
    },
    deserializeAttachment() {
      return this.attachment;
    },
  };
}

/** Answers the upgrade once the object took the socket, and carries the runner's frames to it. */
export function joinBridge(bridge, socket, req, sockets) {
  const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}${WS_GUID}`).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  bridge.open = true;
  for (const text of bridge.held.splice(0)) socket.write(frameOf(text));
  readFrames(socket, {
    onText: (text) => void sockets.message(bridge, text),
    onClose: () => {
      bridge.readyState = 3;
      void sockets.closed(bridge);
    },
  });
}
