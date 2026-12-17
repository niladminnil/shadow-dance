"""Optional offline MediaPipe video -> pose track. See docs/rd/MOCAP.md."""
import argparse
import json
import math
from pathlib import Path



def extract(video, model, fps, max_frames):
    import cv2
    import mediapipe as mp

    vision = mp.tasks.vision
    config = vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_buffer=model.read_bytes()),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
    )
    stream = cv2.VideoCapture(str(video.resolve()))
    frames = []
    detected = 0
    try:
        source_fps = stream.get(cv2.CAP_PROP_FPS)
        if not stream.isOpened() or not math.isfinite(source_fps) or source_fps <= 0:
            raise ValueError("Cannot read local video or determine frame rate")
        next_sample = 0.0
        index = 0
        previous_ms = -1
        with vision.PoseLandmarker.create_from_options(config) as detector:
            while True:
                ok, image = stream.read()
                if not ok:
                    break
                h, w = image.shape[:2]
                if not index:
                    width, height = w, h
                elif (width, height) != (w, h):
                    raise ValueError("Video resolution changed")
                ms = stream.get(cv2.CAP_PROP_POS_MSEC)
                if index == 0:
                    start = ms if math.isfinite(ms) else 0
                stamp = round(ms - start) if math.isfinite(ms) else -1
                if stamp <= previous_ms:
                    stamp = round(index * 1000 / source_fps)
                if stamp <= previous_ms:
                    raise ValueError("Non-monotone video timestamps")
                previous_ms = stamp
                index += 1
                if stamp + 0.5 < next_sample:
                    continue
                if len(frames) >= max_frames:
                    raise ValueError("Too many samples. Trim the video or reduce --fps.")
                rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
                frame = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                result = detector.detect_for_video(frame, stamp)
                points = [None] * 33
                if result.pose_landmarks:
                    detected += 1
                    points = [[p.x, p.y, p.visibility] for p in result.pose_landmarks[0]]
                frames.append({"time": stamp / 1000, "points": points})
                next_sample = (math.floor((stamp + 0.5) * fps / 1000) + 1) * 1000 / fps
        expected = stream.get(cv2.CAP_PROP_FRAME_COUNT)
        if expected > index + 1:
            raise ValueError(f"Video ended early after {index} / {expected:g} frames")
    finally:
        stream.release()
    if len(frames) < 2 or detected < 2:
        raise ValueError("Need at least two samples with a visible person")
    return dict(format="shadow-dance-pose", version=1, width=width, height=height,
                fps=min(fps, source_fps), detected=detected, frames=frames)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--model", type=Path, required=True, help="local Pose Landmarker .task file")
    parser.add_argument("--fps", type=float, default=24, help="sampling ceiling, 1 to 120")
    parser.add_argument("--max-frames", type=int, default=7200)
    args = parser.parse_args()
    if not 1 <= args.fps <= 120 or not 2 <= args.max_frames <= 7200:
        parser.error("Expected --fps 1..120 and --max-frames 2..7200")
    if args.output.exists() or not args.video.is_file() or not args.model.is_file():
        parser.error("Provide local video and model files and an unused output path")
    data = extract(args.video, args.model, args.fps, args.max_frames)
    encoded = json.dumps(data, allow_nan=False, separators=(',', ':'))
    with args.output.open('x', encoding='utf-8') as dest:
        dest.write(encoded)
    print(f"{data['detected']} detections in {len(data['frames'])} samples -> {args.output}")


if __name__ == "__main__":
    main()
