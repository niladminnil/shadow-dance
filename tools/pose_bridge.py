"""Opt-in CPU inference for the Shadow Dance capture panel. No web control of paths or programs."""
import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import hmac
import json
from pathlib import Path
import re
import secrets


class Frames(BaseHTTPRequestHandler):
    # A single-threaded server serializes model use. Each request has fixed geometry,
    # exact length and a bounded read time. Never log bearer codes or image data.
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def log_message(self, *args):
        pass

    def accepts(self):
        return (self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}" and
                re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}", self.headers.get("Origin", "")) and
                self.path in ["/ready", "/frame"])

    def reply(self, status, result=None):
        payload = b'' if result is None else json.dumps(result, allow_nan=False, separators=(',', ':')).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        if self.accepts():
            self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Pose-Size")
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.send_header("Access-Control-Max-Age", "120")
        self.end_headers()
        if payload:
            self.wfile.write(payload)

    def do_OPTIONS(self):
        self.reply(204 if self.accepts() else 403)

    def do_POST(self):
        auth = self.headers.get("Authorization", "").encode("latin1")
        if not self.accepts() or not hmac.compare_digest(auth, self.server.authorization):
            return self.reply(403)
        if self.path == "/ready":
            return self.reply(200, {"protocol": "shadow-pose-1"})
        dims = re.fullmatch(r"([0-9]{1,4})x([0-9]{1,4})", self.headers.get("X-Pose-Size", ""))
        if not dims:
            return self.reply(400)
        w, h = map(int, dims.groups())
        if (min(w, h) < 1 or max(w, h) > 4096 or w*h > 4096*2160 or
                self.headers.get('Content-Length') != str(w*h*4) or
                self.headers.get('Content-Type') != 'application/octet-stream'):
            return self.reply(400)
        pixels = self.rfile.read(w*h*4)
        if len(pixels) != w*h*4:
            return self.reply(400)
        try:
            points = self.server.run_pose(pixels, w, h)
        except (ValueError, RuntimeError):
            return self.reply(422)
        self.reply(200, {"poses": points})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True, type=Path, help="Local MediaPipe Pose Landmarker .task model")
    args = parser.parse_args()
    if not args.model.is_file():
        parser.error("Missing local .task model")
    import numpy as np
    import mediapipe as mp

    vision = mp.tasks.vision
    # IMAGE avoids temporal state leaking across seeks, takes, cancellations or clients.
    config = vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_buffer=args.model.read_bytes()),
        running_mode=vision.RunningMode.IMAGE, num_poses=3)
    with vision.PoseLandmarker.create_from_options(config) as detector:
        def run_pose(pixels, w, h):
            rgba = np.frombuffer(pixels, dtype=np.uint8).reshape((h, w, 4))
            rgb = np.ascontiguousarray(rgba[:, :, :3])
            result = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
            return [[[p.x, p.y, p.visibility] for p in pose] for pose in result.pose_landmarks]

        with HTTPServer(("127.0.0.1", 0), Frames) as local:
            code = secrets.token_urlsafe(24)
            local.authorization = ("Bearer " + code).encode("ascii")
            local.run_pose = run_pose
            print(f"Shadow Dance | {local.server_port}:{code}", flush=True)
            try:
                local.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
