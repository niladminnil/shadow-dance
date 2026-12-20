"""Small Python 3.9+ interface to an already running Shadow Dance CLI host."""
from contextlib import contextmanager
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


class EditError(RuntimeError):
    """CLI failure, stale plan or verification mismatch."""


@dataclass(frozen=True)
class Plan:
    before: str
    after: str
    diff: dict
    frames: list
    _request: str  # Snapshot the script and verified hashes, independent of caller edits.


class ShadowDance:
    def __init__(self, cli=None, *, env=None):
        root = Path(__file__).resolve().parents[1]
        self.cli = tuple(cli or ("node", str(root / "cli" / "animcli.mjs")))
        self.env = dict(os.environ if env is None else env)
        for key in ("ANIMCLI_START_REPLY", "ANIMCLI_TXN_TOKEN"):
            self.env.pop(key, None)

    def _call(self, *args, txn=None):
        env = self.env if txn is None else dict(self.env, ANIMCLI_TXN_TOKEN=txn)
        result = subprocess.run([*self.cli, *args], env=env, capture_output=True,
                                timeout=90, encoding="utf-8", stdin=subprocess.DEVNULL)
        try:
            data = json.loads(result.stdout)
        except ValueError as exc:
            raise EditError("Invalid CLI response") from exc
        if result.returncode or not data.get("ok"):
            error = data.get("error")
            if not error and isinstance(data.get("result"), list):
                error = next((step["error"] for step in data["result"] if not step["ok"]), None)
            raise EditError((error or {}).get("message", "CLI failed"))
        return data["result"]

    def info(self):
        return self._call("exec", "projectInfo")

    def _workflow(self, request, *, preview, txn=None):
        batch = [{"name": "workflow.run", "args": request, "dryRun": preview}]
        with TemporaryDirectory() as temp:
            script = Path(temp, "batch.json")
            script.write_text(json.dumps(batch, allow_nan=False), encoding="utf-8")
            return self._call("batch", "--file", str(script), txn=txn)[0]["result"]

    def preview(self, commands, checks, *, adjust=None):
        """Run dependent edits together without changing the session."""
        request = {"commands": list(commands), "checks": list(checks)}
        if adjust is not None:
            request["adjust"] = adjust
        report = self._workflow(request, preview=True)
        correction = report["result"].get("adjustment")
        if correction:
            request = json.loads(json.dumps(request))
            step = request["commands"][correction["step"]]
            step["args"][correction["field"]] = correction["value"]
        request.pop("adjust", None)
        frames = report["result"]["frames"]
        request["expectedHash"] = report["contentHash"]
        request["checks"] = [dict(check, pixelHash=frame["pixelHash"])
                             for check, frame in zip(request["checks"], frames)]
        return Plan(report["contentHash"], report["contentHashAfter"], report["diff"],
                    frames, json.dumps(request, allow_nan=False))

    @contextmanager
    def _transaction(self, expected):
        started = self._call("txn", "begin")
        txn = started["token"]
        try:
            if started["contentHash"] != expected:
                raise EditError("The project has changed. Preview the edits again.")
            yield txn
            self._call("txn", "commit", txn=txn)
        except BaseException:
            self._call("txn", "rollback", txn=txn)
            raise

    def commit(self, plan):
        """Apply exactly one reviewed workflow in memory."""
        if plan.after == plan.before:
            raise EditError("Empty edit")
        with self._transaction(plan.before) as txn:
            report = self._workflow(json.loads(plan._request), preview=False, txn=txn)
            if report["contentHashAfter"] != plan.after:
                raise EditError("The edit differs from the preview")
        return report

    def render(self, plan, index=0):
        """Return PNG bytes after matching the selected preview frame."""
        frame = plan.frames[index]
        with TemporaryDirectory() as temp:
            png = Path(temp, "frame.png")
            result = self._call("render", "frame", "--anim", frame["anim"],
                                "--time", str(frame["time"]), "--width", str(frame["width"]),
                                "--height", str(frame["height"]), "--out", str(png))
            image = png.read_bytes()
        digest = hashlib.sha256(image).hexdigest()
        if digest != result["pixelHash"] or digest != frame["pixelHash"]:
            raise EditError("PNG differs from the verified frame")
        return image

    def undo(self, plan):
        """Undo the batch only if doing so restores the preview's starting document."""
        if plan.after == plan.before:
            raise EditError("Empty edit")
        with self._transaction(plan.after) as txn:
            change = self._call("exec", "undo", txn=txn)
            if change["contentHashAfter"] != plan.before:
                raise EditError("Latest history entry differs from this batch")
        return change


class EditorSession:
    """Artist-approved edits on the open GUI document. One producer per session."""

    def __init__(self, folder):
        self.folder = Path(folder)
        self.session = self.info()["session"]

    def info(self):
        data = json.loads((self.folder / "session.json").read_text(encoding="utf-8"))
        if data.get("format") != "shadow-history/1":
            raise EditError("Unsupported session")
        if getattr(self, "session", data["session"]) != data["session"]:
            raise EditError("Session changed")
        return data

    def propose(self, commands=(), checks=(), *, adjust=None, action="edit", revision=None, output=None):
        """Send one proposal or write it for manual import. No edits until approval."""
        import uuid
        if action not in ("edit", "undo", "redo"):
            raise EditError("Unknown operation")
        info = self.info()
        token = uuid.uuid4().hex
        request = dict(id=token, session=self.session, action=action, adjust=adjust,
                       revision=info["revision"] if revision is None else revision,
                       commands=list(commands), checks=list(checks))
        raw = json.dumps(request, allow_nan=False, ensure_ascii=False)
        if len(raw.encode()) > 2097152:
            raise EditError("Maximum request size is 2 MiB")
        if output:
            with Path(output).open("x", encoding="utf-8") as file:
                file.write(raw)
        else:
            target = self.folder / "request.json"
            if target.exists():
                old = json.loads(target.read_text(encoding="utf-8"))
                if not (self.folder / ("reply-" + old["id"] + ".json")).is_file():
                    raise EditError("Previous proposal is still pending")
            temp = self.folder / (token + ".tmp")
            with temp.open("x", encoding="utf-8") as file:
                file.write(raw)
            os.replace(temp, target)
        return token

    def wait(self, token, timeout=90):
        """Timeout leaves a proposal pending. A closed dialog needs a new session."""
        import time
        import re
        if not re.fullmatch("[0-9a-f]{32}", token):
            raise EditError("Invalid proposal id")
        file = self.folder / ("reply-" + token + ".json")
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if file.is_file() and file.stat().st_size:
                result = json.loads(file.read_text(encoding="utf-8"))
                if result.get("id") != token:
                    raise EditError("Unexpected reply")
                return result
            time.sleep(.2)
        raise TimeoutError("Pending approval or editor session closed")


if __name__ == "__main__":
    print(json.dumps(ShadowDance().info(), indent=2))
