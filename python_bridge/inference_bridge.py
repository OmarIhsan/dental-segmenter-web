#!/usr/bin/env python3
"""
Local CPU-Only nnU-Net v2 Inference Bridge for dental_segmenter_web.
Mirrors the exact model initialization and predict_single_npy_array parameters
from D:\projects\nnu\dental_segmenter_app.py without modifying the original script.

Usage:
    D:\projects\nnu\.venv\Scripts\python.exe python_bridge\inference_bridge.py
"""

import os
import sys
import time
import json
import base64
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# Strict CPU Runtime Configuration (must precede torch import)
os.environ["CUDA_VISIBLE_DEVICES"] = ""
os.environ["OMP_NUM_THREADS"] = str(min(os.cpu_count() or 4, 8))
os.environ["MKL_NUM_THREADS"] = str(min(os.cpu_count() or 4, 8))

BASE_PROJECT_DIR = Path(r"D:\projects\nnu")
DEFAULT_MODEL_DIR = BASE_PROJECT_DIR / "nnUNet_results" / "Dataset101_DentalCBCT" / "nnUNetTrainer__nnUNetPlans__2d"
DEFAULT_CHECKPOINT = "checkpoint_best.pth"
DEFAULT_FOLD = 0

os.environ.setdefault("nnUNet_raw", str(BASE_PROJECT_DIR / "nnUNet_raw"))
os.environ.setdefault("nnUNet_preprocessed", str(BASE_PROJECT_DIR / "nnUNet_preprocessed"))
os.environ.setdefault("nnUNet_results", str(BASE_PROJECT_DIR / "nnUNet_results"))

import numpy as np
import torch
from nnunetv2.inference.predict_from_raw_data import nnUNetPredictor

torch.set_num_threads(min(os.cpu_count() or 4, 8))

_PREDICTOR = None


def get_predictor():
    global _PREDICTOR
    if _PREDICTOR is not None:
        return _PREDICTOR

    resolved_dir = str(DEFAULT_MODEL_DIR)
    if not (DEFAULT_MODEL_DIR / "dataset.json").exists():
        parent = DEFAULT_MODEL_DIR.parent
        if (parent / "dataset.json").exists():
            resolved_dir = str(parent)

    predictor = nnUNetPredictor(
        tile_step_size=0.5,
        use_gaussian=True,
        use_mirroring=False,
        perform_everything_on_device=False,
        device=torch.device("cpu"),
        verbose=False,
        verbose_preprocessing=False,
        allow_tqdm=False,
    )
    predictor.initialize_from_trained_model_folder(
        resolved_dir,
        use_folds=(DEFAULT_FOLD,),
        checkpoint_name=DEFAULT_CHECKPOINT,
    )
    _PREDICTOR = predictor
    return _PREDICTOR


class BridgeHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {
                "ok": True,
                "device": "cpu",
                "model_dir": str(DEFAULT_MODEL_DIR),
                "checkpoint": DEFAULT_CHECKPOINT,
                "fold": DEFAULT_FOLD,
            })
            return
        self._send_json(404, {"error": "Not Found"})

    def do_POST(self):
        if self.path != "/predict":
            self._send_json(404, {"error": "Not Found"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            w = int(data["width"])
            h = int(data["height"])
            raw_bytes = base64.b64decode(data["raw_gray_b64"])

            raw_arr = np.frombuffer(raw_bytes, dtype=np.uint8).reshape((h, w))
            input_tensor = raw_arr[np.newaxis, np.newaxis, :, :].astype(np.float32)
            properties = {"spacing": (999.0, 1.0, 1.0)}

            t0 = time.time()
            predictor = get_predictor()
            pred_mask = predictor.predict_single_npy_array(
                input_tensor, properties, None, None, False
            )[0].astype(np.uint8)
            dt = round(time.time() - t0, 3)

            pred_b64 = base64.b64encode(pred_mask.tobytes()).decode("ascii")
            self._send_json(200, {
                "pred_mask_b64": pred_b64,
                "inference_time_seconds": dt,
            })
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


def main():
    port = int(os.environ.get("BRIDGE_PORT", "8001"))
    print(f"[BRIDGE] Pre-loading nnUNetPredictor (CPU) from {DEFAULT_MODEL_DIR}...")
    get_predictor()
    print(f"[BRIDGE] Listening on http://127.0.0.1:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), BridgeHandler).serve_forever()


if __name__ == "__main__":
    main()
