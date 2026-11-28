import asyncio
import json
import os
import shutil
import uuid
from fastapi import FastAPI, UploadFile, File, Form, Response
from fastapi.middleware.cors import CORSMiddleware
from typing import List
from driver import PlaywrightFlowDriver, Job

app = FastAPI()

# Allow your frontend (Claude) to talk to this server
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], 
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Load selectors once at startup
with open("flow_selectors.json", "r") as f:
    selectors = json.load(f)

driver = PlaywrightFlowDriver(selectors=selectors)

# Prevent the bot from opening two Chrome windows at the exact same time
account_lock = asyncio.Lock()

@app.post("/generate")
async def generate_image(
    prompt: str = Form(...),
    aspect: str = Form("16:9"),
    references: List[UploadFile] = File(default=[])
):
    print(f"\n🚀 Received API Request: '{prompt}' ({aspect})")
    
    # 1. Save uploaded reference images to a temp folder
    temp_files = []
    if references:
        os.makedirs("temp_uploads", exist_ok=True)
        for ref in references:
            temp_path = os.path.join("temp_uploads", f"{uuid.uuid4()}_{ref.filename}")
            with open(temp_path, "wb") as buffer:
                shutil.copyfileobj(ref.file, buffer)
            temp_files.append(temp_path)
        print(f"📎 Saved {len(temp_files)} reference files.")

    # 2. Run the Flow Driver safely
    async with account_lock:
        try:
            job = Job(
                id=f"api_{uuid.uuid4().hex[:8]}",
                prompt=prompt,
                aspect=aspect,
                reference_files=temp_files
            )
            
            # Use the alice.json login we saved earlier
            image_bytes = await driver.generate(job, "../accounts/alice.json")
            
            # Clean up temp files
            for tf in temp_files:
                os.remove(tf)
                
            print("✅ Generation successful. Returning image.")
            return Response(content=image_bytes, media_type="image/png")
            
        except Exception as e:
            print(f"❌ Generation failed: {e}")
            return Response(content=str(e), status_code=500, media_type="text/plain")

if __name__ == "__main__":
    import uvicorn
    # Start the server on port 8000
    uvicorn.run(app, host="0.0.0.0", port=8000)