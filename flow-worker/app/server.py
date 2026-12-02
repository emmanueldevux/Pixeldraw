import asyncio
import json
import os
import shutil
import uuid
import zipfile
from fastapi import FastAPI, UploadFile, File, Form, Response, HTTPException, Header
from fastapi.middleware.cors import CORSMiddleware
from typing import List, Optional
from driver import PlaywrightFlowDriver, Job

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], allow_credentials=True,
    allow_methods=["*"], allow_headers=["*"],
)

with open("flow_selectors.json", "r") as f:
    selectors = json.load(f)

driver = PlaywrightFlowDriver(selectors=selectors)

# Per-account lock — prevents two jobs from using the same Chrome profile at once.
_account_locks: dict[str, asyncio.Lock] = {}

def _lock_for(account: str) -> asyncio.Lock:
    if account not in _account_locks:
        _account_locks[account] = asyncio.Lock()
    return _account_locks[account]


def _require_token(token: Optional[str]):
    want = os.getenv("WORKER_TOKEN") or os.getenv("UPLOAD_TOKEN")
    if not want:
        return  # no token configured = open (dev mode); log a warning
    if token != want:
        raise HTTPException(403, "forbidden")


@app.post("/generate")
async def generate_image(
    prompt: str = Form(...),
    aspect: str = Form("16:9"),
    account: Optional[str] = Form(None),   # NEW: force a specific account, or let rotation pick
    references: List[UploadFile] = File(default=[]),
):
    print(f"\n🚀 /generate: '{prompt[:60]}...' ({aspect}) account={account or 'auto'}")

    temp_files: list[str] = []
    if references:
        os.makedirs("temp_uploads", exist_ok=True)
        for ref in references:
            temp_path = os.path.join("temp_uploads", f"{uuid.uuid4()}_{ref.filename}")
            with open(temp_path, "wb") as buf:
                shutil.copyfileobj(ref.file, buf)
            temp_files.append(temp_path)

    # If the caller forced an account, override rotation.
    if account:
        os.environ["FLOW_ACCOUNT"] = account
    else:
        os.environ.pop("FLOW_ACCOUNT", None)

    # Determine which profile directory the driver will use, so we can lock correctly.
    forced = os.getenv("FLOW_ACCOUNT")
    if forced:
        acct_name = forced
    else:
        # Peek without consuming rotation; driver will pick again. Locking on "auto"
        # effectively serialises everything, which is fine for a single-Chrome container.
        acct_name = "auto"

    async with _lock_for(acct_name):
        try:
            job = Job(
                id=f"api_{uuid.uuid4().hex[:8]}",
                prompt=prompt,
                aspect=aspect,
                reference_files=temp_files,
            )
            image_bytes = await driver.generate(job, "")
            for tf in temp_files:
                try: os.remove(tf)
                except OSError: pass
            print("✅ Generation successful.")
            return Response(content=image_bytes, media_type="image/png")
        except Exception as e:
            print(f"❌ Generation failed: {e}")
            return Response(content=str(e), status_code=500, media_type="text/plain")


# --- profile management (protected by WORKER_TOKEN / UPLOAD_TOKEN) ---

ACCOUNTS_DIR = os.getenv("ACCOUNTS_DIR", "/data/accounts")

@app.post("/upload-profiles")
async def upload_profiles(
    file: UploadFile = File(...),
    x_worker_token: Optional[str] = Header(None),
):
    _require_token(x_worker_token)
    if not file.filename or not file.filename.endswith(".zip"):
        raise HTTPException(400, "expected .zip")

    os.makedirs(ACCOUNTS_DIR, exist_ok=True)
    tmp = "/tmp/upload.zip"
    with open(tmp, "wb") as out:
        while chunk := await file.read(1 << 20):
            out.write(chunk)

    with zipfile.ZipFile(tmp) as z:
        for name in z.namelist():
            if name.startswith("/") or ".." in name.split("/"):
                raise HTTPException(400, f"bad path in zip: {name}")
        z.extractall(ACCOUNTS_DIR)
    os.remove(tmp)

    found = sorted(d for d in os.listdir(ACCOUNTS_DIR) if d.endswith("_profile"))
    print(f"📦 /upload-profiles: extracted, profiles now: {found}")
    return {"profiles": found}


@app.get("/accounts")
async def list_accounts(x_worker_token: Optional[str] = Header(None)):
    _require_token(x_worker_token)
    os.makedirs(ACCOUNTS_DIR, exist_ok=True)
    items = []
    for name in sorted(os.listdir(ACCOUNTS_DIR)):
        full = os.path.join(ACCOUNTS_DIR, name)
        if not os.path.isdir(full):
            continue
        size_mb = round(sum(
            os.path.getsize(os.path.join(dp, f))
            for dp, _, fs in os.walk(full) for f in fs
        ) / (1024 * 1024), 1)
        items.append({"name": name, "size_mb": size_mb})
    return {"accounts_dir": ACCOUNTS_DIR, "items": items}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("WORKER_PORT", "8000")))