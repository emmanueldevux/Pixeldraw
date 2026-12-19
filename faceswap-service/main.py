"""
FaceSwap service (CPU). Private service for Pixeldraw, same pattern as VoiceStudio.

  GET  /health                -> {"ok": true, "loaded": bool}
  POST /swap  (multipart)     -> JPEG bytes
        source   image with the face to use
        target   image whose face(s) get replaced
        which    "largest" (default) | "all"   (which faces in the target to replace)

Auth: Authorization: Bearer $FACESWAP_API_KEY
Models load on the first request (keeps idle memory low) and are cached under $DATA_DIR.
Env: FACESWAP_API_KEY (required), DATA_DIR (default /data), INSWAPPER_URL (weights download URL)

LICENCE: insightface's pretrained models (buffalo_l and inswapper_128) are for
non-commercial research use only. Do not offer this publicly as a paid feature.
"""
import os
import threading
import urllib.request

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse, Response

API_KEY = os.getenv("FACESWAP_API_KEY", "")
DATA = os.getenv("DATA_DIR", "/data")
MODEL_URL = os.getenv(
    "INSWAPPER_URL",
    "https://huggingface.co/ezioruan/inswapper_128.onnx/resolve/main/inswapper_128.onnx",
)
MODEL_PATH = os.path.join(DATA, "models", "inswapper_128.onnx")
MAX_SIDE = 1536
PROVIDERS = ["CPUExecutionProvider"]

app = FastAPI()
_lock = threading.Lock()     # one swap at a time (CPU + RAM)
_analyser = None
_swapper = None


def _check(auth: str | None):
    if not API_KEY or auth != f"Bearer {API_KEY}":
        raise HTTPException(status_code=401, detail="Unauthorized")


def _ensure_weights():
    if os.path.exists(MODEL_PATH) and os.path.getsize(MODEL_PATH) > 100_000_000:
        return
    os.makedirs(os.path.dirname(MODEL_PATH), exist_ok=True)
    tmp = MODEL_PATH + ".part"
    urllib.request.urlretrieve(MODEL_URL, tmp)
    os.replace(tmp, MODEL_PATH)


def _load():
    global _analyser, _swapper
    if _analyser is not None and _swapper is not None:
        return
    import insightface
    from insightface.app import FaceAnalysis

    _ensure_weights()
    a = FaceAnalysis(name="buffalo_l", root=os.path.join(DATA, "insightface"), providers=PROVIDERS)
    a.prepare(ctx_id=-1, det_size=(640, 640))
    _swapper = insightface.model_zoo.get_model(MODEL_PATH, providers=PROVIDERS)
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

        dst_faces = _analyser.get(dst_img)
        if not dst_faces:
            return JSONResponse({"error": "No face found in the target photo"}, status_code=422)
        targets = sorted(dst_faces, key=_area, reverse=True)
        if which != "all":
            targets = targets[:1]

        out = dst_img.copy()
        for f in targets:
            out = _swapper.get(out, f, src_face, paste_back=True)

    ok, buf = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, 95])
    if not ok:
        return JSONResponse({"error": "Could not encode the result"}, status_code=500)
    return Response(content=buf.tobytes(), media_type="image/jpeg")
