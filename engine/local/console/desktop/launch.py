"""Supervise the isolated desktop profile and the loopback host together."""
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

console = Path(__file__).resolve().parent.parent


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def launch(electron, args, entry=console / "dist/desktop/main.js"):
    code = secrets.token_hex(32)
    host = subprocess.Popen(
        [sys.executable, "-B", console / "host.py", *args, "--port", "0"],
        env={**os.environ, "LOCAL_CONSOLE_CODE": code},
        stdout=subprocess.PIPE,
        text=True,
    )
    try:
        ready = re.fullmatch(r"Local console ready (\d+)", host.stdout.readline().strip())
        if not ready:
            raise SystemExit("The local workspace did not start.")
        with TemporaryDirectory(prefix="context-offline-") as profile:
            app = subprocess.Popen(
                [electron, f"--user-data-dir={profile}", entry],
                stdin=subprocess.PIPE,
            )
            try:
                # Neither the URL, arguments, disk nor the renderer sees the owner code.
                with app.stdin:
                    app.stdin.write(f"{ready[1]} {code}".encode())
                while app.poll() is None:
                    if host.poll() is not None:
                        raise SystemExit("The local workspace stopped.")
                    time.sleep(0.2)
                return app.returncode
            finally:
                stop(app)
    finally:
        stop(host)


if __name__ == "__main__":
    os.umask(0o077)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    try:
        sys.exit(launch(sys.argv[1], sys.argv[2:]))
    except KeyboardInterrupt:
        sys.exit(130)
