"""Exercise the release ABI with synthetic speech on an Apple silicon runner."""
import ctypes
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import wave


def recognize(path):
    model = ctypes.CDLL(path)
    model.context_asr_select.argtypes = [ctypes.c_int32]
    model.context_asr_select.restype = None
    model.context_asr_run.argtypes = [
        ctypes.POINTER(ctypes.c_float), ctypes.c_int32, ctypes.c_int32
    ]
    model.context_asr_run.restype = ctypes.c_void_p
    model.context_asr_select(3)
    deadline = time.monotonic() + 420
    while model.context_asr_status() == -1 and time.monotonic() < deadline:
        time.sleep(1)
    if model.context_asr_status() != 3:
        raise RuntimeError("Parakeet v3 did not load")
    with tempfile.TemporaryDirectory() as folder:
        clip = Path(folder) / "speech.wav"
        subprocess.run(["say", "-o", str(clip), "--data-format=LEI16@16000",
                        "Our next meeting is on Monday morning."], check=True)
        with wave.open(str(clip), "rb") as audio:
            count = audio.getnframes()
            pcm = (ctypes.c_int16 * count).from_buffer_copy(audio.readframes(count))
        samples = (ctypes.c_float * count)(*(s / 32768 for s in pcm))
        ptr = model.context_asr_run(samples, count, 0)
        if not ptr:
            raise RuntimeError("Local decoding failed")
        text = ctypes.string_at(ptr).decode()
        ctypes.CDLL(None).free(ctypes.c_void_p(ptr))
        if "monday" not in text.lower():
            raise RuntimeError("Expected a spoken weekday in the transcript")
        print("Local recognition passed with synthetic speech")


if __name__ == "__main__":
    recognize(sys.argv[1])
