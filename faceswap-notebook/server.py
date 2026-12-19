# ---- API server + public tunnel (same endpoints as the Railway/Modal face swap service) ----
import os, re, secrets, subprocess, threading, time, uuid, urllib.request
import cv2, numpy as np

API_KEY = os.environ.get("FACESWAP_API_KEY") or secrets.token_urlsafe(24)
MODELS_LOADED = load_models()
GPU_LOCK = threading.Lock()
JOBS = {}


def _run_video(job_id, face_p, tgt_p, which):
    try:
        with GPU_LOCK:
            out = swap(face_p, tgt_p, out_dir=WORK, which=which, max_seconds=60, models=MODELS_LOADED,
                       name="job-" + job_id, progress=lambda p: JOBS[job_id].update(progress=p))
        JOBS[job_id].update(status="done", progress=1.0, path=out)
    except Exception as e:
        JOBS[job_id].update(status="error", error=str(e)[:160])


def make_app():
    from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
    from fastapi.responses import JSONResponse, Response, FileResponse
    api = FastAPI()

    def check(a):
        if a != f"Bearer {API_KEY}":
            raise HTTPException(status_code=401, detail="Unauthorized")

    def save(up, data, tag):
        ext = os.path.splitext(up.filename or "")[1] or ".bin"
        p = os.path.join(WORK, f"{tag}-{uuid.uuid4().hex}{ext}")
        open(p, "wb").write(data)
        return p

    @api.get("/health")
    def health():
        return {"ok": True}

    @api.post("/swap")
    async def swap_ep(source: UploadFile = File(...), target: UploadFile = File(...),
                      which: str = Form("largest"), authorization: str | None = Header(None)):
        check(authorization)
        fp = save(source, await source.read(), "f"); tp = save(target, await target.read(), "t")
        if not tp.lower().endswith(IMG_EXT):
            tp2 = tp + ".jpg"; os.replace(tp, tp2); tp = tp2
        try:
            with GPU_LOCK:
                out = swap(fp, tp, out_dir=WORK, which="all" if which == "all" else "largest",
                           models=MODELS_LOADED, name="p-" + uuid.uuid4().hex)
            return Response(content=open(out, "rb").read(), media_type="image/jpeg")
        except ValueError as e:
            return JSONResponse({"error": str(e)[:160]}, status_code=422)
        except Exception:
            return JSONResponse({"error": "Face swap failed"}, status_code=500)

    @api.post("/video")
    async def video_ep(source: UploadFile = File(...), target: UploadFile = File(...),
                       which: str = Form("largest"), authorization: str | None = Header(None)):
        check(authorization)
        fp = save(source, await source.read(), "f"); tp = save(target, await target.read(), "t")
        if not tp.lower().endswith(VID_EXT):
            tp2 = tp + ".mp4"; os.replace(tp, tp2); tp = tp2
        jid = uuid.uuid4().hex
        JOBS[jid] = {"status": "running", "progress": 0.0}
        threading.Thread(target=_run_video, args=(jid, fp, tp, "all" if which == "all" else "largest"), daemon=True).start()
        return {"id": jid}

    @api.get("/jobs/{jid}")
    def job(jid: str, authorization: str | None = Header(None)):
        check(authorization)
        j = JOBS.get(jid)
        if not j:
            return JSONResponse({"status": "lost", "error": "That job was lost"}, status_code=404)
        return {"status": j["status"], "progress": j.get("progress", 0), "error": j.get("error")}

    @api.get("/jobs/{jid}/result")
    def result(jid: str, authorization: str | None = Header(None)):
        check(authorization)
        j = JOBS.get(jid)
        if not j or j["status"] != "done":
            raise HTTPException(status_code=404, detail="Not ready")
        return FileResponse(j["path"], media_type="video/mp4")
    return api


def start(port=8080):
    import uvicorn
    cfg = uvicorn.Config(make_app(), host="127.0.0.1", port=port, log_level="warning")
    threading.Thread(target=uvicorn.Server(cfg).run, daemon=True).start()
    exe = os.path.join(WORK, "cloudflared")
    if not os.path.exists(exe):
        urllib.request.urlretrieve("https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64", exe)
        os.chmod(exe, 0o755)
    p = subprocess.Popen([exe, "tunnel", "--url", f"http://127.0.0.1:{port}", "--no-autoupdate"],
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    url = None
    for line in p.stdout:
        m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
        if m:
            url = m.group(0); break
    threading.Thread(target=lambda: [None for _ in p.stdout], daemon=True).start()
    print("\n" + "=" * 60)
    print("FACESWAP_URL     =", url)
    print("FACESWAP_API_KEY =", API_KEY)
    print("=" * 60)
    print("Copy these two lines and paste them to Claude. Keep this tab open.")
    return url
