"""Local console harness. Rust owns notes. No account, pairing or production calls."""

import argparse, http.client, json, os, secrets, subprocess, threading, uuid, signal
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse
from contextlib import ExitStack
from getpass import getpass
from copy_workspace import validate_folder, writable_copy

here = Path(__file__).resolve().parent
binary = here.parents[1] / "target/release/context"
public = here.parents[2] / "apps/mobile/public"
assets = {
    "/": here / "index.html",
    "/main.js": here / "dist/main.js",
    "/main.css": here / "dist/main.css",
}
for item in [
    *public.glob("*.woff2"),
    public / "libron.css",
    public / "context-fonts.css",
]:
    assets["/" + item.name] = item


for lang, package in (("en-US", "dictionary-en"), ("en-GB", "dictionary-en-gb")):
    for suffix in ("aff", "dic"):
        assets[f"/spelling/{lang}.{suffix}"] = (
            public.parent / "node_modules" / package / ("index." + suffix)
        )


class Workspace:
    def __init__(self, key, name, folder):
        self.id, self.name = key, name
        self.token = secrets.token_hex(32)
        self.reader = None
        env = {"CONTEXT_TOKEN": self.token}
        self.proc = subprocess.Popen(
            [binary, folder, "view" if key == "supa" else "serve", "0"],
            env=env,
            stderr=subprocess.PIPE,
            text=True,
        )
        line = self.proc.stderr.readline()
        if "http://127.0.0.1:" not in line:
            raise RuntimeError("Cannot open workspace")
        self.port = urlparse(line.split()[-1]).port

    def close(self):
        self.proc.terminate()
        self.proc.wait()

    def execute(self, command):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=45)
        try:
            connection.request(
                "POST",
                "/v1/execute",
                json.dumps(command),
                {
                    "Authorization": "Bearer " + self.token,
                    "Content-Type": "application/json",
                },
            )
            r = connection.getresponse()
            return r.status, r.read()
        finally:
            connection.close()


class Console(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, data=None, mime="application/json"):
        raw = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        )
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def valid(self):
        host = self.headers.get("Host", "")
        return host.split(":")[0] in ("127.0.0.1", "localhost") and self.headers.get(
            "Origin"
        ) in (None, "http://" + host)

    def do_GET(self):
        f = assets.get(self.path)
        if not self.valid() or not f:
            return self.reply(404)
        self.reply(
            200,
            f.read_bytes(),
            {
                ".js": "text/javascript",
                ".css": "text/css",
                ".html": "text/html",
                ".woff2": "font/woff2",
                ".aff": "text/plain",
                ".dic": "text/plain",
            }[f.suffix],
        )

    def do_POST(self):
        if not self.valid():
            return self.reply(403)
        token = self.headers.get("Authorization", "")
        if not token.startswith("Bearer ") or not token.isascii():
            return self.reply(401)
        token = token[7:]
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 4 * 1024 * 1024:
                return self.reply(400)
            args = json.loads(self.rfile.read(length))
            if not isinstance(args, dict):
                return self.reply(400)
            with lock:
                admin = secrets.compare_digest(token, owner)
                allowed = {
                    k: w
                    for k, w in spaces.items()
                    if admin or (w.reader and secrets.compare_digest(token, w.reader))
                }
                if not allowed:
                    return self.reply(401)
                if self.path == "/catalog":
                    return self.reply(
                        200,
                        dict(
                            owner=admin,
                            spaces=[
                                dict(
                                    id=w.id,
                                    name=w.name,
                                    online=bool(w.reader),
                                    editable=admin and w.id != "supa",
                                    canShare=admin
                                    and w.id not in ("supa", "supa-local"),
                                )
                                for w in allowed.values()
                            ],
                        ),
                    )
                if self.path == "/create" and admin:
                    name = args.get("name")
                    if (
                        not isinstance(name, str)
                        or not name.strip()
                        or len(name) > 48
                        or not name.isprintable()
                    ):
                        return self.reply(400)
                    name = name.strip()
                    if any(
                        w.name.casefold() == name.casefold() for w in spaces.values()
                    ):
                        return self.reply(409)
                    key = uuid.uuid4().hex
                    folder = home / key
                    folder.mkdir(mode=0o700)
                    subprocess.run(
                        [binary, folder, "exec"],
                        input=json.dumps(
                            dict(
                                op="create",
                                kind="note",
                                name="Welcome.md",
                                private=True,
                                markdown="# Welcome\n\nThis workspace lives on this computer.",
                            )
                        ).encode(),
                        check=True,
                        capture_output=True,
                    )
                    (folder / "name").write_text(name)
                    register(key, name, folder)
                    return self.reply(200, dict(id=key))
                ws = allowed.get(args.get("id"))
                if not ws:
                    return self.reply(403)
                if (
                    self.path == "/access"
                    and admin
                    and ws.id not in ("supa", "supa-local")
                ):
                    ws.reader = (
                        secrets.token_urlsafe(24) if args.get("allow") is True else None
                    )
                    return self.reply(200, dict(code=ws.reader))
                command = args.get("command", {})
                allowed_ops = {"list", "query", "read"}
                if admin and ws.id != "supa":
                    allowed_ops.update(("save", "create", "move", "history"))
                if self.path != "/execute" or command.get("op") not in allowed_ops:
                    return self.reply(403)
                status, body = ws.execute(command)
                if not admin and not ws.reader:
                    return self.reply(403)
            return self.reply(status, body)
        except (ValueError, TypeError, AttributeError):
            self.reply(400)
        except (OSError, subprocess.SubprocessError, http.client.HTTPException):
            self.reply(503)


if __name__ == "__main__":
    os.umask(0o077)
    p = argparse.ArgumentParser()
    p.add_argument("copy", type=Path)
    p.add_argument("home", type=Path)
    p.add_argument("--port", type=int, default=7411)
    p.add_argument("--writable-copy", action="store_true")
    args = p.parse_args()
    owner = os.environ.pop("LOCAL_CONSOLE_CODE", None) or getpass(
        "Local console code: "
    )
    if not owner.isascii() or not owner.isalnum() or len(owner) < 16:
        raise SystemExit("Use 16+ random ASCII letters and digits")
    home = args.home.resolve()
    if here.parents[2] in [home, *home.parents]:
        raise SystemExit("Choose storage outside the checkout")
    source = args.copy.resolve(strict=True)
    if source == home or source in home.parents or home in source.parents:
        raise SystemExit(
            "Keep the import and writable workspaces in separate directories"
        )
    home.mkdir(mode=0o700, parents=True, exist_ok=True)
    spaces = {}
    lock = threading.Lock()
    signal.signal(signal.SIGTERM, lambda *_: exit(0))
    with ExitStack() as stack:

        def register(key, name, folder):
            w = Workspace(key, name, folder)
            stack.callback(w.close)
            spaces[key] = w

        if args.writable_copy:
            register("supa-local", "Supa · Local", writable_copy(source, home))
        register("supa", "Supa", source)
        for path in home.iterdir():
            if (
                not path.is_symlink()
                and len(path.name) == 32
                and (path / "name").is_file()
            ):
                validate_folder(path, source / "workspace.sqlite")
                register(path.name, (path / "name").read_text(), path)
        with ThreadingHTTPServer(("127.0.0.1", args.port), Console) as s:
            print("Local console ready", s.server_port, flush=True)
            s.serve_forever()
