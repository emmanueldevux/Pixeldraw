# ---- Face swap core (HyperSwap 256 + insightface buffalo_l). Personal / research use only. ----
import os, shutil, subprocess, tempfile, time, urllib.request
import cv2
import numpy as np
import onnxruntime as ort
from insightface.app import FaceAnalysis

WORK = os.environ.get("FS_WORK") or ("/kaggle/working" if os.path.isdir("/kaggle/working") else "/content" if os.path.isdir("/content") else ".")
MODELS = os.path.join(WORK, "models")
HYPER_PATH = os.path.join(MODELS, "hyperswap_1b_256.onnx")
HYPER_URL = "https://github.com/facefusion/facefusion-assets/releases/download/models-3.3.0/hyperswap_1b_256.onnx"
TEMPLATE = np.array([[0.36167656, 0.40387734], [0.63696719, 0.40235469], [0.50019687, 0.56044219],
                     [0.38710391, 0.72160547], [0.61507734, 0.72034453]], np.float32)
IMG_EXT = (".jpg", ".jpeg", ".png", ".webp", ".bmp")
VID_EXT = (".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v")


def load_models():
    os.makedirs(MODELS, exist_ok=True)
    if not os.path.exists(HYPER_PATH) or os.path.getsize(HYPER_PATH) < 100_000_000:
        print("Downloading HyperSwap (about 400 MB)...")
        urllib.request.urlretrieve(HYPER_URL, HYPER_PATH + ".part")
        os.replace(HYPER_PATH + ".part", HYPER_PATH)
    avail = ort.get_available_providers()
    providers = [p for p in ("CUDAExecutionProvider", "CPUExecutionProvider") if p in avail]
    if hasattr(ort, "preload_dlls"):
        try: ort.preload_dlls()
        except Exception: pass
    analyser = FaceAnalysis(name="buffalo_l", root=os.path.join(MODELS, "insightface"), providers=providers)
    analyser.prepare(ctx_id=0 if "CUDAExecutionProvider" in providers else -1, det_size=(640, 640))
    sess = ort.InferenceSession(HYPER_PATH, providers=providers)
    print("Running on:", sess.get_providers()[0])
    return analyser, sess


class Swapper:
    def __init__(self, analyser, sess):
        self.a, self.s = analyser, sess
        n = 256
        edge = np.ones((n, n), np.float32)
        m = int(n * 0.08)
        edge[:m], edge[-m:], edge[:, :m], edge[:, -m:] = 0, 0, 0, 0
        self.box = cv2.GaussianBlur(edge, (0, 0), n * 0.03)

    @staticmethod
    def area(f):
        x1, y1, x2, y2 = f.bbox
        return float((x2 - x1) * (y2 - y1))

    def swap_one(self, img, tf, sf):
        n = 256
        M, _ = cv2.estimateAffinePartial2D(tf.kps.astype(np.float32), TEMPLATE * n, method=cv2.RANSAC, ransacReprojThreshold=100)
        if M is None:
            return img
        crop = cv2.warpAffine(img, M, (n, n), borderMode=cv2.BORDER_REPLICATE, flags=cv2.INTER_AREA)
        x = ((crop[:, :, ::-1].astype(np.float32) / 255.0 - 0.5) / 0.5).transpose(2, 0, 1)[None]
        emb = np.asarray(sf.embedding, np.float32).reshape(1, -1)
        emb /= np.linalg.norm(emb)
        out, mask = self.s.run(None, {"source": emb, "target": x})
        face = (np.clip(out[0].transpose(1, 2, 0) * 0.5 + 0.5, 0, 1)[:, :, ::-1] * 255).astype(np.uint8)
        mask = np.clip(mask[0, 0], 0, 1) * self.box
        inv = cv2.invertAffineTransform(M)
        h, w = img.shape[:2]
        ff = cv2.warpAffine(face, inv, (w, h), flags=cv2.INTER_LINEAR, borderValue=0)
        mf = cv2.warpAffine(mask, inv, (w, h), flags=cv2.INTER_LINEAR, borderValue=0)[:, :, None]
        return np.clip(img.astype(np.float32) * (1 - mf) + ff.astype(np.float32) * mf, 0, 255).astype(np.uint8)

    def apply(self, img, sf, which="largest"):
        faces = self.a.get(img)
        if not faces:
            return img
        faces = sorted(faces, key=self.area, reverse=True)
        out = img.copy()
        for f in (faces if which == "all" else faces[:1]):
            out = self.swap_one(out, f, sf)
        return out

    def source_face(self, path):
        img = cv2.imread(path)
        if img is None:
            raise ValueError("Could not read the face photo")
        h, w = img.shape[:2]
        s = 1536 / max(h, w)
        if s < 1:
            img = cv2.resize(img, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA)
        faces = self.a.get(img)
        if not faces:
            raise ValueError("No face found in the face photo")
        return max(faces, key=self.area)


def swap(face_path, target_path, out_dir=None, which="largest", max_seconds=60, max_side=720, fps_cap=24, models=None, progress=None, name="face-swap"):
    """Swap the face in face_path onto target_path (a photo or a video). Returns the output file path."""
    out_dir = out_dir or WORK
    analyser, sess = models or load_models()
    sw = Swapper(analyser, sess)
    sf = sw.source_face(face_path)

    if target_path.lower().endswith(IMG_EXT):
        img = cv2.imread(target_path)
        out = sw.apply(img, sf, which)
        dst = os.path.join(out_dir, name + ".jpg")
        cv2.imwrite(dst, out, [cv2.IMWRITE_JPEG_QUALITY, 95])
        return dst

    cap = cv2.VideoCapture(target_path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
    if total / fps > max_seconds + 0.5:
        raise ValueError(f"Video is {total / fps:.0f}s, longer than max_seconds={max_seconds}")
    w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    sc = min(1.0, max_side / max(w, h))
    ow, oh = max(2, int(w * sc) // 2 * 2), max(2, int(h * sc) // 2 * 2)
    step = max(1, round(fps / fps_cap))
    expected = max(1, total // step)
    tmp = tempfile.mkdtemp()
    silent = os.path.join(tmp, "silent.mp4")
    wr = cv2.VideoWriter(silent, cv2.VideoWriter_fourcc(*"mp4v"), fps / step, (ow, oh))
    i = done = 0
    t0 = time.time()
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        if i % step == 0:
            if (ow, oh) != (w, h):
                fr = cv2.resize(fr, (ow, oh), interpolation=cv2.INTER_AREA)
            try:
                fr = sw.apply(fr, sf, which)
            except Exception:
                pass
            wr.write(fr)
            done += 1
            if progress: progress(min(0.98, done / expected))
            if done % 25 == 0 or done == expected:
                el = time.time() - t0
                print(f"\r{done}/{expected} frames  ({done / el:.1f} fps, ~{(expected - done) / max(done / el, 0.01) / 60:.1f} min left)   ", end="")
        i += 1
    wr.release(); cap.release()
    print()
    dst = os.path.join(out_dir, name + ".mp4")
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", silent, "-i", target_path, "-map", "0:v", "-map", "1:a?",
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac",
           "-shortest", "-movflags", "+faststart", dst]
    subprocess.run(cmd, check=True)
    shutil.rmtree(tmp, ignore_errors=True)
    return dst


def find_inputs():
    """Kaggle: first image + first video found under /kaggle/input. Returns (face, target) or (None, None)."""
    face = target = None
    base = "/kaggle/input"
    if os.path.isdir(base):
        for root, _, files in os.walk(base):
            for f in sorted(files):
                p = os.path.join(root, f)
                if f.lower().endswith(VID_EXT) and not target:
                    target = p
                elif f.lower().endswith(IMG_EXT) and not face:
                    face = p
    return face, target
