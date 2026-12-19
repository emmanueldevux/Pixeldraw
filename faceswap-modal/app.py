"""
FaceSwap on Modal (GPU). Same HTTP API as faceswap-service (Railway), so Pixeldraw's proxy works unchanged:

  GET  /health
  POST /swap   (multipart: source, target, which)   -> JPEG
  POST /video  (multipart: source, target, which)   -> {"id"}
  GET  /jobs/{id}                                   -> {"status": running|done|error, "progress", "error"?}
  GET  /jobs/{id}/result                            -> MP4
Auth: Authorization: Bearer $FACESWAP_API_KEY (Modal secret "faceswap-api-key").

Models: FaceFusion HyperSwap 1b (256px) + insightface buffalo_l. Both are non-commercial / research only:
personal use only.
Deploy: modal deploy app.py --env Makesocial   (IMAGE_ID below is the prebuilt GPU image)
"""
import os
import shutil
import subprocess
import tempfile
import time
import uuid

import modal

IMAGE_ID = os.environ.get("FACESWAP_IMAGE_ID", "im-AhdzwCK8mVBXzpeSXIDmhb")

app = modal.App("faceswap")
image = modal.Image.from_id(IMAGE_ID)
secret = modal.Secret.from_name("faceswap-api-key")
status = modal.Dict.from_name("faceswap-jobs", create_if_missing=True)

VIDEO_MAX_SIDE = 720
VIDEO_FPS_CAP = 24
MAX_SIDE = 1536

_TEMPLATE_256 = [[0.36167656, 0.40387734], [0.63696719, 0.40235469], [0.50019687, 0.56044219],
                 [0.38710391, 0.72160547], [0.61507734, 0.72034453]]


@app.cls(image=image, gpu="L4", scaledown_window=120, timeout=3 * 3600)
class Swapper:
    @modal.enter()
    def load(self):
        import cv2
        import numpy as np
        import onnxruntime as ort
        from insightface.app import FaceAnalysis

        if hasattr(ort, "preload_dlls"):
            ort.preload_dlls()
        self.cv2, self.np = cv2, np
        providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
        self.analyser = FaceAnalysis(name="buffalo_l", root="/models/insightface", providers=providers)
        self.analyser.prepare(ctx_id=0, det_size=(640, 640))
        self.sess = ort.InferenceSession("/models/hyperswap_1b_256.onnx", providers=providers)
        self.providers = self.sess.get_providers()
        n = 256
        edge = np.ones((n, n), np.float32)
        m = int(n * 0.08)
        edge[:m], edge[-m:], edge[:, :m], edge[:, -m:] = 0, 0, 0, 0
        self.box = cv2.GaussianBlur(edge, (0, 0), n * 0.03)
        self.template = np.array(_TEMPLATE_256, np.float32)

    # ── helpers ────────────────────────────────────────────────────────────
    def _area(self, f):
        x1, y1, x2, y2 = f.bbox
        return float((x2 - x1) * (y2 - y1))

    def _decode(self, data: bytes, label: str):
        cv2, np = self.cv2, self.np
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError(f"The {label} image could not be read")
        h, w = img.shape[:2]
        s = MAX_SIDE / max(h, w)
        if s < 1:
            img = cv2.resize(img, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA)
        return img

    def _swap_one(self, img, target_face, source_face):
        cv2, np = self.cv2, self.np
        n = 256
        M, _ = cv2.estimateAffinePartial2D(
            target_face.kps.astype(np.float32), self.template * n, method=cv2.RANSAC, ransacReprojThreshold=100)
        if M is None:
            return img
        crop = cv2.warpAffine(img, M, (n, n), borderMode=cv2.BORDER_REPLICATE, flags=cv2.INTER_AREA)
        x = ((crop[:, :, ::-1].astype(np.float32) / 255.0 - 0.5) / 0.5).transpose(2, 0, 1)[None]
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

    def _apply(self, img, src_face, which):
        faces = self.analyser.get(img)
        if not faces:
            return img
        targets = sorted(faces, key=self._area, reverse=True)
        if which != "all":
            targets = targets[:1]
        out = img.copy()
        for f in targets:
            out = self._swap_one(out, f, src_face)
        return out

    # ── image ──────────────────────────────────────────────────────────────
    @modal.method()
    def swap_image(self, source: bytes, target: bytes, which: str = "largest") -> bytes:
        cv2 = self.cv2
        src = self._decode(source, "face")
        dst = self._decode(target, "target")
        sf = self.analyser.get(src)
        if not sf:
            raise ValueError("No face found in the face photo")
        if not self.analyser.get(dst):
            raise ValueError("No face found in the target photo")
        out = self._apply(dst, max(sf, key=self._area), which)
        ok, buf = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, 95])
        if not ok:
            raise RuntimeError("Could not encode the result")
        return buf.tobytes()

    # ── video ──────────────────────────────────────────────────────────────
    @modal.method()
    def swap_video(self, job_id: str, source: bytes, video: bytes, which: str = "largest",
                   max_seconds: float = 60.0) -> bytes:
        cv2 = self.cv2
        d = tempfile.mkdtemp(prefix="vid_")
        try:
            status[f"st:{job_id}"] = {"status": "running", "progress": 0.0}
            src = self._decode(source, "face")
            sf = self.analyser.get(src)
            if not sf:
                raise ValueError("No face found in the face photo")
            src_face = max(sf, key=self._area)

            vpath = os.path.join(d, "target")
            with open(vpath, "wb") as f:
                f.write(video)
            cap = cv2.VideoCapture(vpath)
            fps = cap.get(cv2.CAP_PROP_FPS) or 0
            total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 0
            if not fps or not total:
                raise ValueError("That video could not be read")
            if total / fps > max_seconds + 0.5:
                raise ValueError(f"Video is too long (max {int(max_seconds)} seconds)")
            w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
            scale = min(1.0, VIDEO_MAX_SIDE / max(w, h))
            ow, oh = max(2, int(w * scale) // 2 * 2), max(2, int(h * scale) // 2 * 2)
            step = max(1, round(fps / VIDEO_FPS_CAP))
            expected = max(1, total // step)

            silent = os.path.join(d, "silent.mp4")
            writer = cv2.VideoWriter(silent, cv2.VideoWriter_fourcc(*"mp4v"), fps / step, (ow, oh))
            i = done = 0
            last = 0.0
            while True:
                ok, fr = cap.read()
                if not ok:
                    break
                if i % step == 0:
                    if (ow, oh) != (w, h):
                        fr = cv2.resize(fr, (ow, oh), interpolation=cv2.INTER_AREA)
                    try:
                        fr = self._apply(fr, src_face, which)
                    except Exception:
                        pass
                    writer.write(fr)
                    done += 1
                    now = time.time()
                    if now - last > 3:
                        last = now
                        status[f"st:{job_id}"] = {"status": "running", "progress": min(0.97, done / expected)}
                i += 1
            writer.release()
            cap.release()
            if done == 0:
                raise ValueError("The video could not be read")

            final = os.path.join(d, "result.mp4")
            cmd = ["ffmpeg", "-y", "-i", silent, "-i", vpath, "-map", "0:v", "-map", "1:a?",
                   "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
                   "-c:a", "aac", "-shortest", "-movflags", "+faststart", final]
            p = subprocess.run(cmd, capture_output=True, timeout=1800)
            if p.returncode != 0 or not os.path.exists(final):
                raise RuntimeError("Could not finish the video")
            with open(final, "rb") as f:
                data = f.read()
            status[f"st:{job_id}"] = {"status": "done", "progress": 1.0}
            return data
        except Exception as e:
            status[f"st:{job_id}"] = {"status": "error", "progress": 0.0, "error": str(e)[:200] or "Video face swap failed"}
            return b""
        finally:
            shutil.rmtree(d, ignore_errors=True)

    @modal.method()
    def info(self) -> dict:
        return {"providers": self.providers, "detector": self.analyser.det_model.session.get_providers()}


# ── web API (same contract as the Railway service) ───────────────────────────
@app.function(image=image, secrets=[secret], timeout=900)
@modal.asgi_app()
def web():
    from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
    from fastapi.responses import JSONResponse, Response

    api = FastAPI()

    def check(auth):
        key = os.environ.get("FACESWAP_API_KEY", "")
        if not key or auth != f"Bearer {key}":
            raise HTTPException(status_code=401, detail="Unauthorized")

    @api.get("/health")
    def health():
        return {"ok": True}

    @api.post("/swap")
    async def swap(source: UploadFile = File(...), target: UploadFile = File(...),
                   which: str = Form("largest"), authorization: str | None = Header(None)):
        check(authorization)
        try:
            data = await Swapper().swap_image.remote.aio(await source.read(), await target.read(),
                                                         "all" if which == "all" else "largest")
        except Exception as e:
            msg = str(e)
            if "No face found" in msg or "could not be read" in msg:
                return JSONResponse({"error": msg[:160]}, status_code=422)
            return JSONResponse({"error": "Face swap failed"}, status_code=500)
        return Response(content=data, media_type="image/jpeg")

    @api.post("/video")
    async def video(source: UploadFile = File(...), target: UploadFile = File(...),
                    which: str = Form("largest"), authorization: str | None = Header(None)):
        check(authorization)
        job_id = uuid.uuid4().hex
        status[f"st:{job_id}"] = {"status": "running", "progress": 0.0}
        fc = await Swapper().swap_video.spawn.aio(job_id, await source.read(), await target.read(),
                                                  "all" if which == "all" else "largest", 60.0)
        status[f"fc:{job_id}"] = fc.object_id
        return {"id": job_id}

    @api.get("/jobs/{job_id}")
    def job_status(job_id: str, authorization: str | None = Header(None)):
        check(authorization)
        try:
            st = status[f"st:{job_id}"]
        except KeyError:
            return JSONResponse({"status": "lost", "error": "That job was lost"}, status_code=404)
        return {"status": st["status"], "progress": st.get("progress", 0), "error": st.get("error")}

    @api.get("/jobs/{job_id}/result")
    def job_result(job_id: str, authorization: str | None = Header(None)):
        check(authorization)
        try:
            fc = modal.FunctionCall.from_id(status[f"fc:{job_id}"])
            data = fc.get(timeout=0)
        except Exception:
            raise HTTPException(status_code=404, detail="Not ready")
        return Response(content=data, media_type="video/mp4")

    return api
