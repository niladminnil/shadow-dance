"""Optional offline end-to-end smoke. Uses an original geometric test figure."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import cv2
import numpy as np


def fixture(path):
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*'MJPG'), 24, (640, 640))
    assert writer.isOpened(), 'MJPG encoder missing'
    for i in range(48):
        im = np.full((640, 640, 3), 220, np.uint8)
        face, top, jeans = (133, 159, 198), (100, 82, 55), (82, 55, 35)

        def limb(a, b, color, d):
            cv2.line(im, a, b, color, d, cv2.LINE_AA)

        cv2.ellipse(im, (320, 113), (26, 35), 0, 0, 360, face, -1)
        cv2.ellipse(im, (320, 94), (27, 19), 0, 0, 360, (40, 30, 25), -1)
        for x in (308, 331):
            cv2.circle(im, (x, 114), 3, (60, 60, 60), -1)
        limb((313, 134), (327, 134), (30, 50, 110), 2)
        limb((320, 147), (320, 180), face, 24)
        for s in (-1, 1):
            a, b = (320+42*s, 188), (320+s*72, 246)
            c = (320+s*(95+int(36*np.sin(i*.11))), 278+int(28*np.cos(i*.11)))
            limb(a, b, face, 21)
            limb(a, (320+s*58, 218), top, 31)
            limb(b, c, face, 17)
            cv2.circle(im, c, 11, face, -1)
            limb((320+s*20, 322), (320+s*28, 433), jeans, 42)
            limb((320+s*28, 433), (320+s*48, 547), jeans, 32)
            limb((320+s*49, 551), (320+s*69, 556), (40, 40, 50), 21)
        cv2.fillConvexPoly(im, np.array([[268, 171], [372, 171], [359, 303], [281, 303]], np.int32), top)
        cv2.rectangle(im, (280, 302), (360, 343), jeans, -1)
        writer.write(im)
    writer.release()


if __name__ == '__main__':
    tools = Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory() as d:
        video = Path(d) / "motion.avi"
        result = Path(d) / "take.json"
        fixture(video)
        args = [sys.executable, tools / "video_pose.py", video, result, "--model", sys.argv[1]]
        subprocess.run(args, check=True)
        text = result.read_bytes()
        capture = json.loads(text)
        assert len(capture["frames"]) == 48 and capture["detected"] >= 40
        assert subprocess.run(args, capture_output=True).returncode != 0
        assert result.read_bytes() == text
        subprocess.run(["node", tools / "mocap-test.mjs", result], check=True)
