"""Exercise the Python example using a disposable host and bundled sample."""
from contextlib import contextmanager
from dataclasses import replace
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
import unittest

from shadow_dance import EditError, ShadowDance

ROOT = Path(__file__).resolve().parents[1]
CLI = ([str(Path(os.environ["OSSA_TEST_CLI"]).resolve())] if os.environ.get("OSSA_TEST_CLI")
       else ["node", str(ROOT / "cli" / "animcli.mjs")])
SAMPLE = ROOT / "samples" / "paper-robot" / "paper-robot.json"


@contextmanager
def isolated_session(work):
    # This test only owns the instance started here. Never discover another one.
    env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "USERPROFILE", "HOME",
           "LOCALAPPDATA", "APPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "ProgramW6432",
           "COMSPEC", "PATHEXT", "LANG") if k in os.environ}
    env.update(TEMP=str(work), TMP=str(work), TMPDIR=str(work),
               OSSA_RUNTIME_DIR=str(work), ANIMCLI_TOKEN_DIR=str(work))

    def invoke(*args):
        proc = subprocess.run([*CLI, *args], env=env, cwd=ROOT, capture_output=True,
                              timeout=90, encoding="utf-8")
        answer = json.loads(proc.stdout)
        if proc.returncode or not answer["ok"]:
            raise RuntimeError(answer.get("error", {}).get("message", "CLI failed"))
        return answer

    started = invoke("server", "start", "--allow", str(SAMPLE.parent))
    locator = Path(started["tokenFile"]).resolve()
    if locator.parent != work.resolve():
        raise RuntimeError("Unexpected test instance directory")
    env["ANIMCLI_TOKEN_FILE"] = str(locator)
    try:
        if invoke("server", "status")["pid"] != started["pid"]:
            raise RuntimeError("Unexpected test instance")
        invoke("project", "open", str(SAMPLE))
        yield env, invoke
    finally:
        if not invoke("server", "stop")["stopped"]:
            raise RuntimeError("Test host did not stop")
        for _ in range(100):
            if not locator.exists():
                break
            time.sleep(0.05)


@contextmanager
def isolated_directory():
    folder = TemporaryDirectory(prefix="shadow-python-")
    try:
        yield Path(folder.name)
    finally:
        # Windows may release Edge profile handles after the host confirms stop.
        deadline = time.monotonic() + 10
        while True:
            try:
                folder.cleanup()
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.1)


class PythonExampleTest(unittest.TestCase):
    def test_workflow(self):
        with isolated_directory() as work:
            with isolated_session(work) as (env, _):
                app = ShadowDance(CLI, env=env)
                initial = app.info()
                self.assertIn("walk", initial["animations"])
                steps = [{"name": "bone.create", "args": {"name": "sampleDot", "parent": "torso"}},
                         {"name": "bone.update", "args": {"name": "sampleDot", "x": 27}}]
                check = {"anim": "walk", "time": 0.25, "width": 128, "height": 128}
                with self.assertRaises(EditError):
                    app.preview(steps, [dict(check, pixelHash="incorrect")])
                search = [{"name":"bone.update","args":{"name":"root","x":50}}]
                corrected = app.preview(search, [dict(check, maxChanged=0)],
                                        adjust={"step":0,"field":"x","min":0,"max":50,"increment":25})
                self.assertEqual(corrected.frames[0]["changedPixels"], 0)
                self.assertEqual(search[0]["args"]["x"], 50)
                self.assertEqual(app.info()["contentHash"], initial["contentHash"])
                moved = app.preview(search, [dict(check, minChanged=10, tolerance=1)])
                app.commit(moved)
                self.assertTrue(app.render(moved).startswith(b"\x89PNG"))
                app.undo(moved)
                plan = app.preview(steps, [check])
                self.assertEqual(plan.before, initial["contentHash"])
                self.assertNotEqual(plan.before, plan.after)
                self.assertEqual(app.info()["contentHash"], plan.before)
                steps.clear()
                with self.assertRaises(EditError):
                    app.commit(replace(plan, after="unexpected change"))
                self.assertEqual(app.info()["contentHash"], plan.before)
                committed = app.commit(plan)
                self.assertEqual(committed["result"]["steps"], 2)
                self.assertEqual(app.info()["bones"], initial["bones"] + 1)
                self.assertTrue(app.render(plan).startswith(b"\x89PNG\r\n\x1a\n"))
                with self.assertRaises(EditError):
                    app.commit(plan)
                self.assertEqual(app.info()["contentHash"], plan.after)
                with self.assertRaises(EditError):
                    app.undo(replace(plan, before="wrong target"))
                self.assertEqual(app.info()["contentHash"], plan.after)
                app.undo(plan)
                self.assertEqual(app.info()["contentHash"], plan.before)
                with self.assertRaises(EditError):
                    app.undo(plan)
                self.assertEqual(app.info()["contentHash"], plan.before)


if __name__ == "__main__":
    unittest.main()
