import { PCM_PROCESSOR } from "./preload";

// One tap per live graph. Disconnect at pause, Stop, or a switch of inputs.
// Loading the worklet must never delay the primary recorder.
const modules = new WeakMap<AudioContext, Promise<void>>();
export function listenForCheckpoints(
  context: AudioContext, stream: MediaStream,
  accept: (bytes: Uint8Array) => void, failed: () => void,
): () => void {
  let closed = false;
  let source: MediaStreamAudioSourceNode | undefined;
  let node: AudioWorkletNode | undefined;
  async function attach() {
    let loaded = modules.get(context);
    if (!loaded) {
      loaded = context.audioWorklet.addModule(PCM_PROCESSOR);
      modules.set(context, loaded);
    }
    await loaded;
    if (closed) return;
    source = context.createMediaStreamSource(stream);
    node = new AudioWorkletNode(context, "context-meeting-pcm", { numberOfOutputs: 0 });
    node.port.onmessage = event => { if (!closed) accept(new Uint8Array(event.data)); };
    node.onprocessorerror = () => { if (!closed) failed(); };
    source.connect(node);
  }
  void attach().catch(() => { if (!closed) failed(); });
  return () => {
    closed = true;
    source?.disconnect();
    node?.port.close();
    node?.disconnect();
  };
}
