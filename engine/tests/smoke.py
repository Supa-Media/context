"""Exercise the compiled server and CLI against disposable local data."""
import json
import os
import secrets
import subprocess
import tempfile
import urllib.error
import urllib.request

binary = os.environ.get("CONTEXT_BIN", "target/debug/context")
owner, guest = secrets.token_hex(24), secrets.token_hex(24)
with tempfile.TemporaryDirectory() as root:
    server = subprocess.Popen(
        [binary, root, "serve", "0"], stderr=subprocess.PIPE, text=True,
        env=dict(os.environ, CONTEXT_TOKEN=owner, CONTEXT_GUEST_TOKEN=guest))
    try:
        url = server.stderr.readline().strip().split()[-1]
        assert url.startswith("http://127.0.0.1:")

        def call(op, token=owner, status=200, **args):
            request = urllib.request.Request(url, json.dumps(dict(op=op, **args)).encode(),
                {"Authorization": "Bearer " + token, "Content-Type": "application/json"})
            try:
                response = urllib.request.urlopen(request, timeout=5)
            except urllib.error.HTTPError as error:
                response = error
            with response:
                data = json.load(response)
                assert response.status == status, data
                return data.get("result")

        call("list", "wrong", 401)
        private = call("create", name="Private", kind="folder", private=True)["id"]
        folder = call("create", name="Meetings", kind="folder")["id"]
        note = call("create", name="Review.md", parent=folder, kind="note",
                    markdown="---\nteam: product\n---\nWeekly review")["id"]
        assert call("query", guest, properties={"team": "product"})[0]["id"] == note
        call("delete", guest, 403, id=note, expected=1)
        call("move", id=folder, expected=1, name="Archived", parent=private)
        call("read", guest, 404, id=note)
        assert call("query", guest, text="review") == []
        assert call("read", id=note)["node"]["path"] == "Private/Archived/Review.md"
    finally:
        server.terminate()
        server.wait(timeout=5)

    def cli(directory, *args):
        return json.loads(subprocess.check_output([binary, directory, *args]))["result"]

    cli(root, "export", root + "/snapshot")
    cli(root + "/copy", "import", root + "/snapshot")
    read = json.dumps(dict(op="read", id=note))
    assert cli(root, "exec", read) == cli(root + "/copy", "exec", read)
    print("HTTP, access changes, restart and CLI snapshot round trip passed")

    missing = root + "/missing"
    backup = root + "/empty"
    typo = subprocess.run([binary, missing, "export", backup], capture_output=True)
    assert typo.returncode != 0 and not os.path.exists(missing) and not os.path.exists(backup)
