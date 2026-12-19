"""
FaceSwap service (CPU). Private service for Pixeldraw, same pattern as VoiceStudio.

  GET  /health                -> {"ok": true, "loaded": bool}
  POST /swap  (multipart)     -> JPEG bytes
        source   image with the face to use
        target   image whose face(s) get replaced
        which    "largest" (default) | "all"   (which faces in the target to replace)

  POST /video (multipart)     -> {"id"}   source (image), target (video), which
  GET  /jobs/{id}             -> {"status": running|done|error, "progress": 0..1, "error"?}
  GET  /jobs/{id}/result      -> MP4 bytes when done (audio kept)

Auth: Authorization: Bearer $FACESWAP_API_KEY
Models load on the first request (keeps idle memory low) and are cached under $DATA_DIR.
Env: FACESWAP_API_KEY (required), DATA_DIR (default /data), INSWAPPER_URL (weights download URL)

LICENCE: insightface models (buffalo_l, inswapper_128) and FaceFusion HyperSwap are for
non-commercial / research use only. Personal use only; do not offer as a paid feature.
Env: SWAP_MODEL (hyperswap_1b_256 default | hyperswap_1c_256 | inswapper_128)
"""
import os
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.request
import uuid

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response

API_KEY = os.getenv("FACESWAP_API_KEY", "")
DATA = os.getenv("DATA_DIR", "/data")
MODEL_URL = os.getenv(
    "INSWAPPER_URL",
    "https://huggingface.co/ezioruan/inswapper_128.onnx/resolve/main/inswapper_128.onnx",
)
MODEL_PATH = os.path.join(DATA, "models", "inswapper_128.onnx")
# Which swapper to use: "hyperswap_1b_256" (default, higher quality, 256px) or "inswapper_128"
SWAP_MODEL = os.getenv("SWAP_MODEL", "hyperswap_1b_256")
HYPER_URL = os.getenv(
    "HYPERSWAP_URL",
    f"https://github.com/facefusion/facefusion-assets/releases/download/models-3.3.0/{SWAP_MODEL}.onnx",
)
HYPER_PATH = os.path.join(DATA, "models", f"{SWAP_MODEL}.onnx")
MAX_SIDE = 1536
VIDEO_MAX_SECONDS = float(os.getenv("VIDEO_MAX_SECONDS", "60"))
VIDEO_MAX_SIDE = 720
VIDEO_FPS_CAP = 24
JOB_KEEP_SECONDS = 60 * 60
PROVIDERS = ["CPUExecutionProvider"]

app = FastAPI()
_lock = threading.Lock()     # one swap at a time (CPU + RAM)
_analyser = None
_swapper = None


def _check(auth: str | None):
    if not API_KEY or auth != f"Bearer {API_KEY}":
        raise HTTPException(status_code=401, detail="Unauthorized")


def _ensure_weights(path: str = MODEL_PATH, url: str = MODEL_URL):
    if os.path.exists(path) and os.path.getsize(path) > 100_000_000:
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".part"
    urllib.request.urlretrieve(url, tmp)
    os.replace(tmp, path)


# 5-point face template (fraction of the crop) FaceFusion uses for 256px swappers
_TEMPLATE_256 = np.array(
    [[0.36167656, 0.40387734], [0.63696719, 0.40235469], [0.50019687, 0.56044219],
     [0.38710391, 0.72160547], [0.61507734, 0.72034453]], dtype=np.float32)


class HyperSwap:
    """FaceFusion HyperSwap (256px). Same .get(img, target_face, source_face) call as inswapper."""

    SIZE = 256

    def __init__(self, path: str):
        import onnxruntime as ort
        self.sess = ort.InferenceSession(path, providers=PROVIDERS)
        edge = np.ones((self.SIZE, self.SIZE), np.float32)
        m = int(self.SIZE * 0.08)
        edge[:m], edge[-m:], edge[:, :m], edge[:, -m:] = 0, 0, 0, 0
        self.box = cv2.GaussianBlur(edge, (0, 0), self.SIZE * 0.03)

    def get(self, img, target_face, source_face, paste_back=True):
        n = self.SIZE
        M, _ = cv2.estimateAffinePartial2D(
            target_face.kps.astype(np.float32), _TEMPLATE_256 * n, method=cv2.RANSAC, ransacReprojThreshold=100)
        if M is None:
            return img
        crop = cv2.warpAffine(img, M, (n, n), borderMode=cv2.BORDER_REPLICATE, flags=cv2.INTER_AREA)
        x = (crop[:, :, ::-1].astype(np.float32) / 255.0 - 0.5) / 0.5
        x = x.transpose(2, 0, 1)[None]
        emb = np.asarray(source_face.embedding, np.float32).reshape(1, -1)
        emb = emb / np.linalg.norm(emb)
        out, mask = self.sess.run(None, {"source": emb, "target": x})
        face = (np.clip(out[0].transpose(1, 2, 0) * 0.5 + 0.5, 0, 1)[:, :, ::-1] * 255).astype(np.uint8)
        mask = np.clip(mask[0, 0], 0, 1) * self.box
        inv = cv2.invertAffineTransform(M)
        h, w = img.shape[:2]
        face_full = cv2.warpAffine(face, inv, (w, h), flags=cv2.INTER_LINEAR, borderValue=0)
        mask_full = cv2.warpAffine(mask, inv, (w, h), flags=cv2.INTER_LINEAR, borderValue=0)[:, :, None]
        res = img.astype(np.float32) * (1 - mask_full) + face_full.astype(np.float32) * mask_full
        return np.clip(res, 0, 255).astype(np.uint8)


def _load():
    global _analyser, _swapper
    if _analyser is not None and _swapper is not None:
        return
    import insightface
    from insightface.app import FaceAnalysis

    a = FaceAnalysis(name="buffalo_l", root=os.path.join(DATA, "insightface"), providers=PROVIDERS)
    a.prepare(ctx_id=-1, det_size=(640, 640))
    if SWAP_MODEL == "inswapper_128":
        _ensure_weights()
        _swapper = insightface.model_zoo.get_model(MODEL_PATH, providers=PROVIDERS)
    else:
        _ensure_weights(HYPER_PATH, HYPER_URL)
        _swapper = HyperSwap(HYPER_PATH)
    _analyser = a


def _decode(data: bytes, label: str) -> np.ndarray:
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail=f"The {label} image could not be read")
    h, w = img.shape[:2]
    scale = MAX_SIDE / max(h, w)
    if scale < 1:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    return img


def _area(f) -> float:
    x1, y1, x2, y2 = f.bbox
    return float((x2 - x1) * (y2 - y1))


def _apply(img: np.ndarray, src_face, which: str) -> np.ndarray:
    """Swap src_face onto the face(s) in img. Caller holds _lock. No face -> img unchanged."""
    faces = _analyser.get(img)
    if not faces:
        return img
    targets = sorted(faces, key=_area, reverse=True)
    if which != "all":
        targets = targets[:1]
    out = img.copy()
    for f in targets:
        out = _swapper.get(out, f, src_face, paste_back=True)
    return out


# ── video jobs ──────────────────────────────────────────────────────────────
_jobs: dict = {}
_video_busy = False


def _sweep():
    now = time.time()
    for jid in [k for k, j in _jobs.items() if now - j["created"] > JOB_KEEP_SECONDS]:
        shutil.rmtree(_jobs[jid]["dir"], ignore_errors=True)
        _jobs.pop(jid, None)


def _run_video(jid: str, which: str):
    global _video_busy
    j = _jobs[jid]
    d = j["dir"]
    try:
        with _lock:
            _load()
            src = cv2.imread(os.path.join(d, "source"))
            faces = _analyser.get(src) if src is not None else []
        if not faces:
            raise ValueError("No face found in the face photo")
        src_face = max(faces, key=_area)

        cap = cv2.VideoCapture(os.path.join(d, "target"))
        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        scale = min(1.0, VIDEO_MAX_SIDE / max(w, h))
        ow, oh = max(2, int(w * scale) // 2 * 2), max(2, int(h * scale) // 2 * 2)
        step = max(1, round(fps / VIDEO_FPS_CAP))
        expected = max(1, total // step)

        silent = os.path.join(d, "silent.mp4")
        writer = cv2.VideoWriter(silent, cv2.VideoWriter_fourcc(*"mp4v"), fps / step, (ow, oh))
        i = done = 0
        while True:
            ok, fr = cap.read()
            if not ok:
                break
            if i % step == 0:
                if (ow, oh) != (w, h):
                    fr = cv2.resize(fr, (ow, oh), interpolation=cv2.INTER_AREA)
                try:
                    with _lock:                    # lets photo swaps interleave
                        fr = _apply(fr, src_face, which)
                except Exception:
                    pass                           # keep the original frame
                writer.write(fr)
                done += 1
                j["progress"] = min(0.97, done / expected)
            i += 1
        writer.release()
        cap.release()
        if done == 0:
            raise ValueError("The video could not be read")

        final = os.path.join(d, "result.mp4")
        cmd = ["ffmpeg", "-y", "-i", silent, "-i", os.path.join(d, "target"),
               "-map", "0:v", "-map", "1:a?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-movflags", "+faststart", final]
        p = subprocess.run(cmd, capture_output=True, timeout=1800)
        if p.returncode != 0 or not os.path.exists(final):
            raise RuntimeError("Could not finish the video")
        j.update(status="done", progress=1.0, path=final)
    except Exception as e:
        j.update(status="error", error=str(e)[:200] or "Video face swap failed")
    finally:
        _video_busy = False


@app.post("/video")
async def video(
    source: UploadFile = File(...),
    target: UploadFile = File(...),
    which: str = Form("largest"),
    authorization: str | None = Header(None),
):
    global _video_busy
    _check(authorization)
    _sweep()
    if _video_busy:
        return JSONResponse({"error": "Another video is being processed. Try again when it finishes."}, status_code=429)

    d = tempfile.mkdtemp(prefix="vid_", dir=DATA if os.path.isdir(DATA) else None)
    with open(os.path.join(d, "source"), "wb") as f:
        f.write(await source.read())
    with open(os.path.join(d, "target"), "wb") as f:
        while chunk := await target.read(1024 * 1024):
            f.write(chunk)

    cap = cv2.VideoCapture(os.path.join(d, "target"))
    fps = cap.get(cv2.CAP_PROP_FPS) or 0
    frames = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    cap.release()
    if not fps or not frames:
        shutil.rmtree(d, ignore_errors=True)
        return JSONResponse({"error": "That video could not be read"}, status_code=400)
    if frames / fps > VIDEO_MAX_SECONDS + 0.5:
        shutil.rmtree(d, ignore_errors=True)
        return JSONResponse({"error": f"Video is too long (max {int(VIDEO_MAX_SECONDS)} seconds)"}, status_code=400)

    jid = uuid.uuid4().hex
    _jobs[jid] = {"status": "running", "progress": 0.0, "created": time.time(), "dir": d}
    _video_busy = True
    threading.Thread(target=_run_video, args=(jid, "all" if which == "all" else "largest"), daemon=True).start()
    return {"id": jid}


@app.get("/jobs/{jid}")
def job_status(jid: str, authorization: str | None = Header(None)):
    _check(authorization)
    j = _jobs.get(jid)
    if not j:
        return JSONResponse({"status": "lost", "error": "That job was lost (the service restarted)"}, status_code=404)
    return {"status": j["status"], "progress": j.get("progress", 0), "error": j.get("error")}


@app.get("/jobs/{jid}/result")
def job_result(jid: str, authorization: str | None = Header(None)):
    _check(authorization)
    j = _jobs.get(jid)
    if not j or j["status"] != "done":
        raise HTTPException(status_code=404, detail="Not ready")
    return FileResponse(j["path"], media_type="video/mp4", filename="face-swap.mp4")


@app.get("/health")
def health():
    return {"ok": True, "loaded": _swapper is not None}


@app.post("/swap")
async def swap(
    source: UploadFile = File(...),
    target: UploadFile = File(...),
    which: str = Form("largest"),
    authorization: str | None = Header(None),
):
    _check(authorization)
    src_img = _decode(await source.read(), "face")
    dst_img = _decode(await target.read(), "target")

    with _lock:
        try:
            _load()
        except Exception as e:  # weights missing / download blocked
            return JSONResponse({"error": f"Models are not ready: {str(e)[:160]}"}, status_code=503)

        src_faces = _analyser.get(src_img)
        if not src_faces:
            return JSONResponse({"error": "No face found in the face photo"}, status_code=422)
        src_face = max(src_faces, key=_area)

        if not _analyser.get(dst_img):
            return JSONResponse({"error": "No face found in the target photo"}, status_code=422)
        out = _apply(dst_img, src_face, which)

    ok, buf = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, 95])
    if not ok:
        return JSONResponse({"error": "Could not encode the result"}, status_code=500)
    return Response(content=buf.tobytes(), media_type="image/jpeg")
