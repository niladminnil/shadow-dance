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

    def preview(self, commands, checks):
        """Run dependent edits together without changing the session."""
        request = {"commands": list(commands), "checks": list(checks)}
        report = self._workflow(request, preview=True)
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


if __name__ == "__main__":
    print(json.dumps(ShadowDance().info(), indent=2))
