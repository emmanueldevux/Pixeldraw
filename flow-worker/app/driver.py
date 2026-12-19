import asyncio
import base64
import io
import json
import math
import os
import random
import re
import zipfile
import glob
import json as _json
from dataclasses import dataclass, field
from typing import Optional

# NEW GOOGLE GENAI SDK
from google import genai
from google.genai import types

try:
    from .stealth_behavior import (
        pick_archetype, weibull_sample, gev_scatter, fitts_time,
        bezier_path_with_scatter, drift_path, wheel_scroll_sequence,
        trackpad_scroll_sequence, keyboard_scroll_sequence,
    )
    from .stealth_profile import (
        load_or_create_profile, build_stealth_script, apply_profile_to_context_kwargs,
    )
    _STEALTH_AVAILABLE = True
except ImportError:
    try:
        from stealth_behavior import (
            pick_archetype, weibull_sample, gev_scatter, fitts_time,
            bezier_path_with_scatter, drift_path, wheel_scroll_sequence,
            trackpad_scroll_sequence, keyboard_scroll_sequence,
        )
        from stealth_profile import (
            load_or_create_profile, build_stealth_script, apply_profile_to_context_kwargs,
        )
        _STEALTH_AVAILABLE = True
    except ImportError:
        _STEALTH_AVAILABLE = False

SELECTORS_PATH = os.getenv("FLOW_SELECTORS", os.path.join(os.path.dirname(__file__), "flow_selectors.json"))
GENERATION_TIMEOUT_MS = int(os.getenv("FLOW_GENERATION_TIMEOUT_MS", "300000"))
HEADLESS = os.getenv("FLOW_HEADLESS", "1") != "0"
TYPE_DELAY_MS = int(os.getenv("FLOW_TYPE_DELAY_MS", "3"))

STEALTH_ENABLED = os.getenv("FLOW_STEALTH", "1") != "0" and _STEALTH_AVAILABLE
STEALTH_DEBUG   = os.getenv("FLOW_STEALTH_DEBUG", "0") == "1"
PROFILE_DIR     = os.getenv("FLOW_PROFILE_DIR", os.path.join("data", "profiles"))

async def ask_ai_for_coordinates(screenshot_bytes: bytes, prompt_instruction: str, viewport_w: int = 0, viewport_h: int = 0) -> tuple[int, int]:
    """Uses Gemini Flash to find UI element coordinates.

    Gemini vision returns coordinates in a 0-1000 normalized grid.
    We scale them to actual viewport pixels before returning.
    """
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise Exception("GEMINI_API_KEY env var is not set")
    client = genai.Client(api_key=api_key)

    prompt = (
        f"{prompt_instruction}\n"
        "Return the X and Y coordinates of the element center.\n"
        "Format EXACTLY like this: {\"x\": 100, \"y\": 200}\n"
        "Do not write any other text."
    )

    try:
        response = client.models.generate_content(
            model='gemini-3.5-flash-lite',
            contents=[
                types.Part.from_bytes(data=screenshot_bytes, mime_type='image/jpeg'),
                prompt
            ]
        )

        text = response.text.strip().strip('`').strip()
        if text.startswith("json"):
            text = text[4:].strip()

        data = json.loads(text)
        raw_x, raw_y = int(data["x"]), int(data["y"])

        # Scale from Gemini's 0-1000 normalized grid to actual viewport pixels
        if viewport_w > 0 and viewport_h > 0:
            scaled_x = int(raw_x * viewport_w / 1000)
            scaled_y = int(raw_y * viewport_h / 1000)
            print(f"  -> Raw AI coords: ({raw_x}, {raw_y}) → Scaled to viewport ({viewport_w}x{viewport_h}): ({scaled_x}, {scaled_y})")
            return scaled_x, scaled_y

        return raw_x, raw_y
    except Exception as e:
        raise Exception(f"AI failed to parse coordinates: {e}")

class NeedsHuman(Exception): pass
class Retryable(Exception): pass
class NeedsCalibration(NeedsHuman): pass

@dataclass
class Job:
    id: str
    prompt: str
    aspect: str = "1:1"
    reference_files: list[str] = field(default_factory=list)
    attachment_files: list[str] = field(default_factory=list)
    reference_file: Optional[str] = None

class Driver:
    async def generate(self, job: Job, storage_state_path: str) -> bytes: raise NotImplementedError

class MockDriver(Driver):
    async def generate(self, job: Job, storage_state_path: str) -> bytes:
        from PIL import Image, ImageDraw
        w, h = {"1:1": (512, 512), "16:9": (640, 360), "9:16": (360, 640), "4:5": (512, 640)}.get(job.aspect, (512, 512))
        im = Image.new("RGB", (w, h), (30, 30, 40))
        d = ImageDraw.Draw(im)
        d.text((16, 16), f"MOCK {job.aspect}\n{job.prompt[:80]}", fill=(240, 240, 240))
        buf = io.BytesIO()
        im.save(buf, "PNG")
        return buf.getvalue()

def load_selectors(path: str = SELECTORS_PATH) -> dict:
    try:
        with open(path) as f: return json.load(f)
    except (OSError, ValueError) as e: raise NeedsCalibration(f"selector file not readable: {e}")

def _sel(cfg: dict, key: str) -> str:
    v = cfg.get(key)
    if not v or str(v).startswith("TODO"): raise NeedsCalibration(f"flow_selectors.json: '{key}' is not set yet")
    return v

_PROFILE_CACHE: dict[str, object] = {}

def pick_random_account():
    base_dir = "/data/accounts" if os.path.exists("/data/accounts") else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "accounts")
    profiles = glob.glob(os.path.join(base_dir, "*_profile"))
    if not profiles:
        raise RuntimeError(f"No logged-in accounts found in {base_dir}. Log in via VNC first.")
    chosen = random.choice(profiles)
    account_id = os.path.basename(chosen).replace("_profile", "")
    
    proxy_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "proxies.json")
    proxy_map = {}
    if os.path.exists(proxy_file):
        with open(proxy_file) as f:
            proxy_map = _json.load(f)
    proxy_url = proxy_map.get(account_id)
    print(f"[rotation] Selected account: {account_id} | Proxy: {proxy_url or 'NONE'}")
    return account_id, chosen, proxy_url

def _account_key(storage_state_path: str) -> str:
    base = os.path.splitext(os.path.basename(storage_state_path))[0]
    return re.sub(r"[^A-Za-z0-9_.-]", "_", base) or "default"

def _get_or_create_profile(storage_state_path: str):
    if not STEALTH_ENABLED: return None
    key = _account_key(storage_state_path)
    cached = _PROFILE_CACHE.get(key)
    if cached is not None: return cached
    profile_path = os.path.join(PROFILE_DIR, f"{key}.json")
    profile = load_or_create_profile(profile_path=profile_path, seed=key)
    _PROFILE_CACHE[key] = profile
    if STEALTH_DEBUG: print(f"[stealth] profile for '{key}': {profile.archetype_id}")
    return profile

async def _execute_archetype_async(page, archetype, *, viewport_w: int, viewport_h: int, rng: random.Random, debug: bool = False) -> dict:
    log: dict = {"archetype": archetype.name, "steps": []}
    try:
        doc_height = int(await page.evaluate("Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)"))
    except Exception: doc_height = viewport_h * 3
    doc_height = max(doc_height, viewport_h * 2)

    lo, hi = archetype.initial_pause_range
    pause = max(lo, min(hi, weibull_sample(k=0.75, lam=(lo + hi) / 2, rng=rng)))
    if debug: print(f"[stealth]   archetype '{archetype.name}': initial pause {pause:.1f}s")
    await asyncio.sleep(pause)

    edge = rng.choice(["top", "left", "right"])
    if edge == "top": start = (rng.randint(100, viewport_w - 100), 0)
    elif edge == "left": start = (0, rng.randint(50, viewport_h - 50))
    else: start = (viewport_w, rng.randint(50, viewport_h - 50))

    target = (rng.randint(int(viewport_w * 0.2), int(viewport_w * 0.7)), rng.randint(int(viewport_h * 0.15), int(viewport_h * 0.45)))
    dist = math.sqrt((target[0] - start[0]) ** 2 + (target[1] - start[1]) ** 2)
    mt_ms = gev_scatter(fitts_time(dist), rng)
    speed_mult = {"fast": 0.6, "medium": 1.0, "slow": 1.5, "minimal": 2.0}
    mt_ms *= speed_mult.get(archetype.mouse_speed, 1.0)
    steps = max(8, int(mt_ms / 15))
    path = bezier_path_with_scatter(start, target, rng, steps=steps)

    try:
        per_step_s = (mt_ms / 1000.0) / len(path)
        for px, py in path:
            await page.mouse.move(max(0, min(px, viewport_w)), max(0, min(py, viewport_h)))
            await asyncio.sleep(max(0.003, per_step_s + rng.gauss(0, per_step_s * 0.2)))
    except Exception: pass

    try:
        await page.evaluate("window.scrollTo(0, 0)")
        await page.wait_for_timeout(200)
    except Exception: pass
    return log

LAST_DEBUG: dict = {"png": None, "shots": []}

async def keep_debug(page) -> None:
    try:
        LAST_DEBUG["png"] = await page.screenshot()
    except Exception:
        pass

async def snap(page, label: str) -> None:
    try:
        LAST_DEBUG["shots"].append((label, await page.screenshot()))
        del LAST_DEBUG["shots"][:-12]
    except Exception:
        pass

_ERR_RX = r"unusual activity|something went wrong|try again|failed|error|limit|quota|not available|couldn.t|can.t|policy|blocked|violat"
_REFUSE_RX = re.compile(r"unusual activity|something went wrong|couldn.t generate|unable to generate|try again later", re.I)

async def flow_page_state(page) -> dict:
    try:
        return await page.evaluate("""(rx) => {
            const re = new RegExp(rx, 'i');
            const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
                return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
            const box = document.querySelector("div[contenteditable='true']");
            const buttons = Array.from(document.querySelectorAll('button')).filter(vis).slice(-8).map(b => ({
                t: (b.innerText || b.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 30),
                disabled: !!(b.disabled || b.getAttribute('aria-disabled') === 'true')
            }));
            const errs = [];
            for (const el of document.querySelectorAll('*')) {
                if (el.children.length > 3 || el.closest("[contenteditable='true']")) continue;
                const t = (el.innerText || '').trim().replace(/\\s+/g, ' ');
                if (t.length > 3 && t.length < 400 && re.test(t) && vis(el)) {
                    if (!errs.some(e => e.includes(t) || t.includes(e))) errs.push(t);
                    if (errs.length >= 4) break;
                }
            }
            return {url: location.href.slice(0, 110), boxLen: box ? (box.innerText || '').trim().length : -1,
                    emptyProject: /Start creating or drop media/i.test(document.body.innerText || ''), buttons, errs};
        }""", _ERR_RX)
    except Exception as e:
        return {"state_error": str(e)[:100]}

async def diag(page, label: str, shot: bool = True) -> dict:
    st = await flow_page_state(page)
    print(f"[diag] {label}: {st}", flush=True)
    if shot:
        await snap(page, label)
    return st

FLOW_ASPECTS = {"16:9": 16 / 9, "4:3": 4 / 3, "1:1": 1.0, "3:4": 3 / 4, "9:16": 9 / 16}

def flow_aspect(aspect: str) -> str:
    m = re.match(r"^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$", aspect or "")
    if not m:
        return "1:1"
    r = float(m.group(1)) / float(m.group(2))
    return min(FLOW_ASPECTS, key=lambda k: abs(FLOW_ASPECTS[k] - r))

async def apply_flow_settings(page, aspect: str) -> str:
    want = flow_aspect(aspect)
    want_model = os.getenv("FLOW_MODEL", "Nano Banana Pro").strip()

    async def visible_matches(rx):
        loc = page.get_by_text(rx)
        out = []
        for i in range(min(await loc.count(), 12)):
            el = loc.nth(i)
            try:
                if await el.is_visible():
                    box = await el.bounding_box()
                    if box:
                        out.append((box["y"], el))
            except Exception:
                continue
        return sorted(out, key=lambda t: t[0])

    async def chip_text() -> str:
        try:
            chip = page.get_by_role("button").filter(has_text=re.compile(r"x[1-4]\s*$")).last
            return " ".join((await chip.inner_text(timeout=2000)).split())
        except Exception:
            return ""

    async def panel_open() -> bool:
        return bool(await visible_matches(re.compile(r"Generating will use", re.I)))

    async def click_top(rx) -> bool:
        try:
            found = await visible_matches(rx)
            if not found:
                return False
            await found[0][1].click(force=True, timeout=3000)
            await page.wait_for_timeout(500)
            return True
        except Exception:
            return False

    try:
        if not await panel_open():
            try:
                chip = page.get_by_role("button").filter(has_text=re.compile(r"x[1-4]\s*$")).last
                await chip.click(force=True, timeout=4000)
                await page.wait_for_timeout(900)
            except Exception:
                pass
        if not await panel_open():
            chips = await visible_matches(re.compile(r"^\s*x[1-4]\s*$"))
            if chips:
                await chips[-1][1].click(force=True, timeout=3000)
                await page.wait_for_timeout(900)
        if not await panel_open():
            print("[stealth] Flow settings: the panel did not open; leaving Flow's settings as they are.")
            return await chip_text()

        ok_mode = await click_top(re.compile(r"^\s*Image\s*$"))
        ok_aspect = await click_top(re.compile(rf"^\s*{re.escape(want)}\s*$"))

        ok_model = False
        models = await visible_matches(re.compile(r"Nano Banana|Imagen", re.I))
        if models:
            current = " ".join((await models[0][1].inner_text()).split())
            
            if "pro" in want_model.lower():
                if "pro" not in current.lower():
                    print(f"[stealth] Forcing Nano Banana Pro. Current is '{current}'")
                    await models[0][1].click(force=True, timeout=3000)
                    await page.wait_for_timeout(1000)
                    ok_model = await click_top(re.compile(r".*Pro.*", re.I))
                else:
                    ok_model = True
            else:
                if current.lower().endswith(want_model.lower()):
                    ok_model = True
                else:
                    await models[0][1].click(force=True, timeout=3000)
                    await page.wait_for_timeout(600)
                    ok_model = await click_top(re.compile(rf"^\W*{re.escape(want_model)}\s*$", re.I))

        ok_count = await click_top(re.compile(r"^\s*x1\s*$"))
        print(f"[stealth] Flow settings: image={ok_mode} model={want_model}:{ok_model} aspect={want}:{ok_aspect} count=x1:{ok_count}")

        for _ in range(3):
            await page.keyboard.press("Escape")
            await page.wait_for_timeout(500)
            if not await panel_open():
                break
        if await panel_open():
            await page.mouse.click(40, 40)
            await page.wait_for_timeout(500)
        print(f"[stealth] Settings panel closed: {not await panel_open()}")
        await page.screenshot(path="debug_settings.png")
    except Exception as e:
        print(f"[stealth] Flow settings step skipped: {type(e).__name__}: {e}")
        try:
            await page.keyboard.press("Escape")
        except Exception:
            pass
    text = await chip_text()
    print(f"[stealth] Prompt-bar settings now read: '{text}'")
    return text

async def _dismiss_onboarding_dialogs(page) -> None:
    MAX_ROUNDS = 6
    for _ in range(MAX_ROUNDS):
        try:
            has_dialog = await page.evaluate(
                """() => {
                    const dlg = document.querySelector('.cdk-overlay-container mat-dialog-container, .cdk-overlay-container .mat-mdc-dialog-container');
                    if (!dlg) return false;
                    const r = dlg.getBoundingClientRect();
                    return r.width > 0 && r.height > 0;
                }"""
            )
        except Exception:
            return
        if not has_dialog:
            return

        clicked = False
        for label in ("Next", "Accept", "Agree", "Continue", "OK", "Got it", "Start", "Done", "No thanks", "Maybe later"):
            try:
                btn = page.locator(f".cdk-overlay-container mat-dialog-container button:has-text('{label}')").last
                if await btn.is_visible(timeout=500):
                    await btn.click(force=True, timeout=2000)
                    await page.wait_for_timeout(900)
                    clicked = True
                    break
            except Exception:
                continue
        
        if not clicked:
            try:
                await page.keyboard.press("Escape")
                await page.wait_for_timeout(700)
                clicked = True
            except Exception:
                pass
        if not clicked:
            return
    print("[stealth] Warning: dialog loop did not settle after 6 rounds", flush=True)

async def _kill_all_popups(page) -> None:
    print("[stealth] Hunting for popups and modals...")
    
    await page.wait_for_timeout(2000)

    for _ in range(6):
        closed_something = False
        
        close_texts = ["No, thanks", "No thanks", "Get started", "Maybe later", "Next", "Accept", "Agree", "Continue", "OK", "Got it", "Done", "Close", "Dismiss"]
        
        for text in close_texts:
            try:
                btn = page.get_by_role("button", name=re.compile(f"^{text}$", re.I)).first
                
                if await btn.count() > 0:
                    if not await btn.is_enabled():
                        print(f"  -> Found popup button '{text}' but it is disabled. Waiting for it to unlock...")
                        await page.wait_for_timeout(2000)
                    
                    if await btn.is_visible():
                        print(f"  -> Clicking popup button: '{text}'...")
                        await btn.click(force=True)
                        await page.wait_for_timeout(1500)
                        closed_something = True
                        break
            except Exception:
                pass

        if not closed_something:
            try:
                x_btn = page.locator("button[aria-label*='Close' i], button[aria-label*='Dismiss' i]").first
                if await x_btn.is_visible():
                    print("  -> Found 'X' close button. Clicking...")
                    await x_btn.click(force=True)
                    await page.wait_for_timeout(1000)
                    closed_something = True
            except Exception:
                pass

        if not closed_something:
            try:
                await page.keyboard.press("Escape")
                await page.wait_for_timeout(500)
            except Exception:
                pass

        if not closed_something:
            break

    print("[stealth] Popup clearing finished.")

class PlaywrightFlowDriver(Driver):
    def __init__(self, selectors: Optional[dict] = None):
        self.cfg = selectors

    async def generate(self, job: Job, storage_state_path: str) -> bytes:
        from playwright.async_api import TimeoutError as PWTimeout
        from playwright.async_api import async_playwright

        cfg = self.cfg or load_selectors()

        if storage_state_path and os.path.exists(storage_state_path):
            profile_path = storage_state_path
            account_id = os.path.basename(profile_path).replace("_profile", "")
            if account_id.endswith(".json"):
                account_id = account_id[:-5]
        else:
            account_id, profile_path, _ = pick_random_account()

        proxy_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "proxies.json")
        proxy_map = {}
        if os.path.exists(proxy_file):
            with open(proxy_file) as f:
                proxy_map = json.load(f)
        proxy_url = proxy_map.get(account_id)
        
        print(f"🚀 Launching Chrome for account: {account_id} | proxy: {'yes' if proxy_url else 'NONE'}")
        profile = _get_or_create_profile(profile_path)

        async with async_playwright() as pw:
            launch_kwargs = {
                "headless": True,
                "channel": "chrome",
                "viewport": {"width": 1920, "height": 1080},
                "args": [
                    "--disable-blink-features=AutomationControlled",
                    "--disable-dev-shm-usage",
                ],
                "ignore_default_args": ["--enable-automation"],
            }

            if proxy_url:
                parsed = re.match(r"http://([^:]+):([^@]+)@([^:]+):(\d+)", proxy_url)
                if parsed:
                    user, passwd, host, port = parsed.groups()
                    launch_kwargs["proxy"] = {
                        "server": f"http://{host}:{port}",
                        "username": user,
                        "password": passwd,
                    }

            try:
                ctx = await pw.chromium.launch_persistent_context(profile_path, **launch_kwargs)
                page = ctx.pages[0] if ctx.pages else await ctx.new_page()
            except Exception as e:
                raise Retryable(f"Could not launch Chrome with profile {account_id}: {e}")

            if profile is not None:
                try: await ctx.add_init_script(build_stealth_script(profile))
                except Exception: pass

            print("📄 Opening a clean tab to the Flow Dashboard...")
            LAST_DEBUG["shots"] = []

            try:
                await page.goto("https://labs.google/fx/tools/flow", wait_until="domcontentloaded", timeout=120000)
                await page.wait_for_timeout(6000)

                if "accounts.google.com" in page.url:
                    raise NeedsHuman("Google Session Expired. Please log in manually in the open Chrome window.")

                await _dismiss_onboarding_dialogs(page)

                await page.keyboard.press("Control+-")
                await page.keyboard.press("Control+-")
                await page.wait_for_timeout(1000)

                await _kill_all_popups(page)

                print("[stealth] Analyzing the current screen...")
                new_proj_btn = page.get_by_text("New project").first
                if await new_proj_btn.is_visible(timeout=3000):
                    print("[stealth] Detected Dashboard. Clicking 'New project'...")
                    await new_proj_btn.click()
                    await page.wait_for_timeout(5000)
                    print("[stealth] New project loaded.")
                    await diag(page, "new project loaded")

                print("[stealth] Finding prompt box...")
                found_box = False
                locators = [
                    page.locator("div[contenteditable='true']").first,
                    page.locator("textarea").first,
                    page.locator("[placeholder*='create']").first,
                    page.locator("[placeholder*='What do you']").first,
                    page.locator("input").first
                ]
                for i, locator in enumerate(locators):
                    try:
                        await locator.wait_for(state="visible", timeout=15000)
                        await locator.click(force=True)
                        found_box = True
                        print(f"[stealth] Prompt box found using locator index {i}!")
                        break
                    except Exception:
                        pass

                if not found_box:
                    await page.screenshot(path="debug_prompt_box_failed.png")
                    raise Retryable("Failed to find the prompt box. Check debug_prompt_box_failed.png")

                bar = await apply_flow_settings(page, job.aspect)
                await diag(page, "after settings")
                if re.search(r"\bvideo\b", bar or "", re.I):
                    await keep_debug(page)
                    raise Retryable(f"Flow is in Video mode ('{bar}') and the settings step could not switch it to Image.")

                await _kill_all_popups(page)
                await page.wait_for_timeout(2000)

                files = [f for f in (job.reference_files or []) if f and os.path.exists(f)]
                if files:
                    print(f"[stealth] Adding {len(files)} image(s) to the prompt...")
                    await page.wait_for_timeout(2000)
                    print(f"[stealth] Adding {len(files)} image(s) to the prompt...")
                    uploaded = False
                    try:
                        inp = page.locator("input[type='file']").first
                        if await inp.count() > 0:
                            await inp.set_input_files(files)
                            uploaded = True
                    except Exception:
                        uploaded = False
                    if not uploaded:
                        for sel in ("button[aria-label*='Add' i]", "button[aria-label*='Upload' i]",
                                    "button:has-text('add_2')", "button:has-text('Add')"):
                            try:
                                btn = page.locator(sel).first
                                if not await btn.is_visible(timeout=1500):
                                    continue
                                await btn.click(force=True)
                                await page.wait_for_timeout(1000)
                                up = page.get_by_text(re.compile(r"upload", re.I)).first
                                async with page.expect_file_chooser(timeout=8000) as fc:
                                    if await up.is_visible(timeout=1500):
                                        await up.click(force=True)
                                chooser = await fc.value
                                await chooser.set_files(files)
                                uploaded = True
                                break
                            except Exception:
                                await page.keyboard.press("Escape")
                    if not uploaded:
                        _st = await diag(page, "image upload failed", shot=False)
                        await keep_debug(page)
                        await page.screenshot(path="debug_upload_failed.png")
                        raise Retryable(
                            f"Could not add the images in Flow (file inputs on page: {await page.locator(chr(105)+'nput[type=file]').count()}, "
                            f"page text: {str(_st.get('errs'))[:200]}). The step screenshots are logged with the failure.")
                    await page.wait_for_timeout(8000)
                    await diag(page, "after image upload")

                    print("[stealth] Checking for image rights agreement dialog...")
                    await page.wait_for_timeout(3000)
                    
                    try:
                        agree_btn = page.get_by_role("button", name=re.compile(r"^I agree$", re.I)).first
                        if await agree_btn.is_visible(timeout=5000):
                            print("[stealth] Found 'Rights to use this image' dialog. Clicking 'I agree'...")
                            await agree_btn.click(force=True)
                            await page.wait_for_timeout(3000)
                        else:
                            print("[stealth] No rights agreement dialog found (or already agreed).")
                    except Exception as e:
                        print(f"[stealth] Warning: Could not click 'I agree': {e}")

                box = page.locator("div[contenteditable='true']").first
                print("[stealth] Re-focusing prompt box before typing...")
                try:
                    await box.wait_for(state="visible", timeout=10000)
                    await box.scroll_into_view_if_needed()
                    await box.click(force=True)
                    await page.wait_for_timeout(300)
                except Exception as e:
                    print(f"[stealth] Re-focus click failed: {type(e).__name__}: {e}")

                focused_ok = await page.evaluate("""() => {
                    const el = document.activeElement;
                    if (!el) return false;
                    if (el.isContentEditable) return true;
                    const tag = el.tagName;
                    return tag === 'TEXTAREA' || tag === 'INPUT';
                }""")
                if not focused_ok:
                    try:
                        await box.click()
                        await page.wait_for_timeout(300)
                        focused_ok = await page.evaluate("""() => {
                            const el = document.activeElement;
                            if (!el) return false;
                            if (el.isContentEditable) return true;
                            const tag = el.tagName;
                            return tag === 'TEXTAREA' || tag === 'INPUT';
                        }""")
                    except Exception:
                        pass
                if not focused_ok:
                    await keep_debug(page)
                    await page.screenshot(path="debug_focus_failed.png")
                    raise Retryable("Could not focus the prompt box before typing. See debug_focus_failed.png")
                print("[stealth] Prompt box focused. Typing prompt...")

                await page.wait_for_timeout(500)
                flat_prompt = " ".join(job.prompt.split())
                await page.keyboard.type(flat_prompt, delay=TYPE_DELAY_MS)
                await page.wait_for_timeout(1500)

                async def _box_len() -> int:
                    try:
                        return len((await box.inner_text()).strip())
                    except Exception:
                        return 0

                typed_len = await _box_len()
                expected_min = max(10, len(flat_prompt) // 2)
                if typed_len < expected_min:
                    await diag(page, "typing produced empty box", shot=True)
                    await keep_debug(page)
                    await page.screenshot(path="debug_typing_failed.png")
                    raise Retryable(
                        f"Typed {len(flat_prompt)} chars but prompt box reads {typed_len} "
                        f"(expected >= {expected_min}). Focus was lost after re-focus. "
                        f"See debug_typing_failed.png")

                await diag(page, "typed, before submit")
                print("[stealth] Clicking generate...")

                submitted = False
                for attempt in ("enter", "ctrl_enter", "button"):
                    try:
                        if attempt == "enter":
                            await box.click(force=True)
                            await page.keyboard.press("Enter")
                        elif attempt == "ctrl_enter":
                            await box.click(force=True)
                            await page.keyboard.press("Control+Enter")
                        else:
                            btn = page.get_by_role("button", name=re.compile(r"^\s*(create|generate|send|submit)\s*$", re.I)).last
                            if not await btn.is_visible(timeout=1000):
                                continue
                            await btn.click(force=True)
                    except Exception:
                        continue
                    await page.wait_for_timeout(4000)
                    _after = await _box_len()
                    print(f"[diag] after '{attempt}': box {typed_len} -> {_after} chars", flush=True)
                    if typed_len >= 10 and _after < max(10, typed_len // 2):
                        submitted = True
                        print(f"[stealth] Submitted using: {attempt}")
                        break
                if not submitted:
                    _final_len = await _box_len()
                    await diag(page, "submit failed", shot=False)
                    await keep_debug(page)
                    await page.screenshot(path="debug_submit_failed.png")
                    raise Retryable(
                        f"Submit did not clear the prompt box (still {_final_len} chars; "
                        f"was {typed_len} before submit). enter/ctrl+enter/button all failed. "
                        f"See debug_submit_failed.png")

                # Record http image srcs BEFORE generation, to avoid false positives from
                # reference images AND to identify the NEW image afterwards by diffing srcs.
                before_srcs = await page.evaluate('''() => {
                    const srcs = [];
                    for (const img of document.querySelectorAll('img')) {
                        const src = img.getAttribute('src') || '';
                        if (src.startsWith('http') && img.naturalWidth > 0) srcs.push(src);
                    }
                    return srcs;
                }''')
                img_count_before = len(before_srcs)
                print(f"[stealth] Waiting for generation to finish (images before: {img_count_before})...")
                image_ready = False
                saw_progress = False
                deadline_s = max(30, GENERATION_TIMEOUT_MS // 1000)
                elapsed = 0
                while elapsed < deadline_s:
                    await page.wait_for_timeout(2000)
                    elapsed += 2
                    state = await page.evaluate('''(before) => {
                        let pct = null;
                        for (const el of document.querySelectorAll('*')) {
                            const t = (el.textContent || '').trim();
                            if (/^\\d{1,3}\\s*%$/.test(t)) {
                                const st = window.getComputedStyle(el);
                                const r = el.getBoundingClientRect();
                                if (st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0) {
                                    pct = t; break;
                                }
                            }
                        }
                        let imgCount = 0;
                        for (const img of document.querySelectorAll('img')) {
                            const src = img.getAttribute('src') || '';
                            if (src.startsWith('http') && img.naturalWidth > 0) imgCount++;
                        }
                        return { pct, imgCount, newImg: imgCount > before };
                    }''', img_count_before)
                    if state['pct']:
                        saw_progress = True
                    # Flow shows its own refusal ("Something went wrong. Please try again.", "unusual activity", ...)
                    # right under the prompt box. Fail now with Flow's exact words instead of waiting out the deadline.
                    if not state['newImg'] and not state['pct']:
                        try:
                            body_text = await page.evaluate("() => document.body.innerText || ''")
                        except Exception:
                            body_text = ""
                        refusal = next((ln.strip() for ln in body_text.splitlines() if _REFUSE_RX.search(ln)), None)
                        if refusal:
                            await keep_debug(page)
                            await page.screenshot(path="debug_generation_timeout.png")
                            raise Retryable(
                                f"Flow refused the generation after {elapsed}s: '{refusal[:160]}'. "
                                f"This is Flow's own error for this account (quota, rate limit, or a flagged prompt).")
                    if elapsed % 10 == 0 or state['pct'] is None:
                        print(f"[stealth]   +{elapsed}s: pct={state['pct']!r} imgs={state['imgCount']} newImg={state['newImg']}", flush=True)
                    # Done = no progress bar visible AND a NEW image appeared (more than before)
                    if state['pct'] is None and state['newImg'] and (saw_progress or elapsed >= 6):
                        image_ready = True
                        break
                if not image_ready:
                    await keep_debug(page)
                    await page.screenshot(path="debug_generation_timeout.png")
                    raise Retryable(
                        f"Generation did not finish within {deadline_s}s "
                        f"(last state: pct={state['pct']!r} imgs={state['imgCount']} newImg={state['newImg']}). "
                        f"Flow never produced a new image — likely a Flow-side stall "
                        f"(account paused / rate-limited / content blocked). "
                        f"See debug_generation_timeout.png")
                print("[stealth] Generation finished. Opening overlay...")

                # Clear any popups that appeared during generation (e.g. "Claim Flow credits")
                await _kill_all_popups(page)

                # --- Helper: extract image bytes from a Playwright download ---
                async def _extract_download(download_obj):
                    """Read download, handle ZIP or raw image."""
                    path = await download_obj.path()
                    print(f"[stealth] File saved by Playwright at: {path}")
                    try:
                        print("📦 Attempting to open as ZIP archive...")
                        with zipfile.ZipFile(path, 'r') as z:
                            names = [f for f in z.namelist() if not f.endswith('/')]
                            print(f"  -> ZIP contains: {names}")

                            def _is_image(data: bytes) -> bool:
                                return (data[:8] == b"\x89PNG\r\n\x1a\n" or data[:3] == b"\xff\xd8\xff"
                                        or (data[:4] == b"RIFF" and data[8:12] == b"WEBP") or data[:6] in (b"GIF87a", b"GIF89a"))

                            # Flow's download can zip MORE than the generated image — it also
                            # includes the uploaded reference(s), named like "ref0.png_<hash>.jpg".
                            # Picking the first image grabbed the reference. So: keep only real
                            # images, drop reference files, and choose the LARGEST remaining (the
                            # generated 2K asset is the biggest). Fall back to the largest overall.
                            def _is_ref(name: str) -> bool:
                                # Reference uploads are named like "ref0.png_<hash>.jpg" / "ref.png".
                                base = name.rsplit("/", 1)[-1].lower()
                                return bool(re.match(r'ref\d*[._]', base) or base.startswith("reference"))
                            image_entries = []  # (name, data, size)
                            for name in names:
                                data = z.read(name)
                                if _is_image(data):
                                    image_entries.append((name, data, len(data)))
                            if not image_entries:
                                raise Retryable(f"ZIP had no image files (contents: {names[:8]}). If these are .mp4 files Flow is in Video mode.")
                            non_ref = [e for e in image_entries if not _is_ref(e[0])]
                            pool = non_ref or image_entries
                            name, data, size = max(pool, key=lambda e: e[2])
                            print(f"  -> ZIP images: {[(e[0], e[2]) for e in image_entries]}")
                            print(f"  -> Extracting generated image '{name}' ({size} bytes) from zip"
                                  f"{' (no non-reference image found, using largest)' if not non_ref else ''}...")
                            return data
                    except zipfile.BadZipFile:
                        print("🖼️ File is not a ZIP. Reading directly...")
                        with open(path, "rb") as f:
                            return f.read()

                # --- Helper: click element by selector or AI vision fallback ---
                async def _click_element(page, selectors: list[str], ai_prompt: str, label: str, vw: int, vh: int):
                    """Try Playwright selectors first, fall back to AI vision."""
                    for sel in selectors:
                        try:
                            el = page.locator(sel).first
                            if await el.count() > 0 and await el.is_visible(timeout=2000):
                                await el.click()
                                print(f"[stealth] ✅ {label}: clicked via selector '{sel}'")
                                return True
                        except Exception:
                            continue
                    # Fall back to AI vision
                    print(f"[stealth] Selectors missed for {label}, using AI vision...")
                    screenshot = await page.screenshot()
                    x, y = await ask_ai_for_coordinates(screenshot, ai_prompt, viewport_w=vw, viewport_h=vh)
                    print(f"  -> AI found {label} at: X={x}, Y={y}")
                    await page.mouse.click(x, y)
                    return True

                print("[stealth] Starting robust download sequence...")
                try:
                    # Get viewport size for coordinate scaling
                    vp = await page.evaluate("() => ({ w: window.innerWidth, h: window.innerHeight })")
                    vw, vh = vp["w"], vp["h"]
                    print(f"[stealth] Viewport size: {vw}x{vh}")

                    # ── STEP 0: Grab the generated image straight from its src (full-res) ──
                    # Preferred path: read the NEW image's URL off the page and fetch its bytes
                    # using the browser's own session. No menus, no Download button — which means
                    # it cannot wander into Flow's project-level menu (Rename / View trash /
                    # Delete) the way the click flow has. The grid thumbnail is low-res (~286px),
                    # so we open the overlay to force the FULL-res image to load and only accept a
                    # src whose natural width is large. Any failure falls through to the click flow
                    # below, so behaviour is never worse than before.
                    MIN_FULL_WIDTH = 768  # anything smaller is a thumbnail, not the real asset

                    async def _best_new_image():
                        # The NEW http image (not present before generation) with the largest
                        # natural width. Returns {"src", "w"} or None.
                        return await page.evaluate('''(beforeSrcs) => {
                            const before = new Set(beforeSrcs);
                            let bestSrc = null, bestW = 0;
                            for (const img of document.querySelectorAll('img')) {
                                const src = img.getAttribute('src') || '';
                                if (!src.startsWith('http') || before.has(src)) continue;
                                const w = img.naturalWidth || 0;
                                if (w > bestW) { bestW = w; bestSrc = src; }
                            }
                            return bestSrc ? { src: bestSrc, w: bestW } : null;
                        }''', before_srcs)

                    async def _fetch_bytes(url):
                        b64 = await page.evaluate('''async (u) => {
                            try {
                                const resp = await fetch(u, { credentials: 'include' });
                                if (!resp.ok) return null;
                                const bytes = new Uint8Array(await resp.arrayBuffer());
                                let binary = ''; const chunk = 0x8000;
                                for (let i = 0; i < bytes.length; i += chunk) {
                                    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
                                }
                                return btoa(binary);
                            } catch (e) { return null; }
                        }''', url)
                        if not b64:
                            return None
                        data = base64.b64decode(b64)
                        is_img = (data[:8] == b"\x89PNG\r\n\x1a\n" or data[:3] == b"\xff\xd8\xff"
                                  or (data[:4] == b"RIFF" and data[8:12] == b"WEBP")
                                  or data[:6] in (b"GIF87a", b"GIF89a"))
                        return data if (is_img and len(data) > 4096) else None

                    async def grab_direct():
                        """Return full-res image bytes read straight off the page, or None.
                        No menus — so it cannot hit Flow's Delete. Opens the overlay to force
                        the full-resolution image to load, accepts only a src wide enough to be
                        the real asset (not the ~286px grid thumbnail), then restores the grid.
                        This is the safety net behind the 2K download path and never fails a run."""
                        try:
                            cand = await _best_new_image()
                            opened_overlay = False
                            if not cand or cand["w"] < MIN_FULL_WIDTH:
                                try:
                                    clicked = await page.evaluate('''(beforeSrcs) => {
                                        const before = new Set(beforeSrcs);
                                        let best = null, bestA = 0;
                                        for (const img of document.querySelectorAll('img')) {
                                            const src = img.getAttribute('src') || '';
                                            if (!src.startsWith('http') || before.has(src)) continue;
                                            const r = img.getBoundingClientRect();
                                            const a = r.width * r.height;
                                            if (a > bestA && r.width > 80 && r.height > 80) { bestA = a; best = img; }
                                        }
                                        if (best) { best.click(); return true; }
                                        return false;
                                    }''', before_srcs)
                                    opened_overlay = bool(clicked)
                                    if clicked:
                                        for _ in range(12):  # wait up to ~7s for full-res to load
                                            await page.wait_for_timeout(600)
                                            cand = await _best_new_image()
                                            if cand and cand["w"] >= MIN_FULL_WIDTH:
                                                break
                                except Exception as _oe:
                                    print(f"[stealth] direct grab overlay open failed: {_oe}")
                            if opened_overlay:
                                try:
                                    await page.keyboard.press("Escape")  # restore the grid state
                                    await page.wait_for_timeout(300)
                                except Exception:
                                    pass
                            if cand and cand["w"] >= MIN_FULL_WIDTH:
                                src = cand["src"]
                                candidates = []
                                if "googleusercontent" in src or "ggpht" in src:
                                    candidates.append(re.sub(r'=[sw]\d+(-[a-z0-9]+)*$', '=s0', src))
                                candidates.append(src)
                                for c in candidates:
                                    try:
                                        data = await _fetch_bytes(c)
                                        if data:
                                            print(f"[stealth] ✅ direct grab: full-res image "
                                                  f"({cand['w']}px, {len(data)} bytes) {c[:90]}", flush=True)
                                            return data
                                    except Exception as _ce:
                                        print(f"[stealth] direct grab fetch failed: {_ce}")
                                        continue
                            print(f"[stealth] direct grab: no full-res src "
                                  f"(best width {cand['w'] if cand else 0}px)", flush=True)
                        except Exception as e0:
                            print(f"[stealth] direct grab failed ({e0})", flush=True)
                        return None

                    # 2K resolution only comes from Flow's Download menu. FLOW_PREFER_2K (default on)
                    # runs the download path first to get 2K; the direct grab (848px) backs it up so
                    # a run still delivers if the menu can't be driven. Set FLOW_PREFER_2K=0 to prefer
                    # the fast, reliable direct grab and skip the download UI entirely.
                    prefer_2k = os.getenv("FLOW_PREFER_2K", "1") == "1"
                    if not prefer_2k:
                        _direct = await grab_direct()
                        if _direct:
                            return _direct
                        print("[stealth] direct grab unavailable, trying the download UI...", flush=True)
                    else:
                        print("[stealth] FLOW_PREFER_2K=1 — trying the Download→2K menu first "
                              "(direct grab is the fallback)...", flush=True)

                    # Inspect whatever menu/dialog is currently open: is there a "Download"
                    # item, and is this the dangerous project menu / a "delete this project?" dialog?
                    async def _open_menu_state():
                        return await page.evaluate('''() => {
                            const vis = (el) => {
                                const r = el.getBoundingClientRect();
                                const st = window.getComputedStyle(el);
                                return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
                            };
                            let hasDownload = false, hasDelete = false, deleteDialog = false;
                            for (const el of document.querySelectorAll('[role="menuitem"], [role="menu"] *, li, button, span, div, a')) {
                                if (!vis(el)) continue;
                                const t = (el.textContent || '').trim().toLowerCase();
                                if (!t || t.length > 40) continue;
                                if (/^download( image| media)?$/.test(t)) hasDownload = true;
                                if (/^delete$/.test(t) || /^delete project$/.test(t)) hasDelete = true;
                            }
                            const body = (document.body.innerText || '').toLowerCase();
                            if (body.includes('delete this project') || body.includes('permanently deleted')) deleteDialog = true;
                            return { hasDownload, hasDelete, deleteDialog };
                        }''')

                    # Safety: if any "delete project" confirmation is ever on screen, back out of it.
                    async def _escape_danger():
                        st = await _open_menu_state()
                        if st["deleteDialog"]:
                            print("[stealth] ⚠️ A delete-project dialog is open — pressing Escape, NOT confirming.")
                            await page.keyboard.press("Escape")
                            await page.wait_for_timeout(400)

                    # ── PREFERRED: the GENERATED image's own ⋮ → Download → 2K ──
                    # The per-image card menu (Favorite / Reuse prompt / Animate / Download▸ / …)
                    # has a Download submenu with 1K / 2K / 4K. We anchor the ⋮ to the generated
                    # image's card specifically, so we never hit the project/multi "Download" that
                    # zips the reference in too. Then hover Download and click 2K (fallback 1K).
                    try:
                        rect = await page.evaluate('''(beforeSrcs) => {
                            const before = new Set(beforeSrcs);
                            // Flow puts the newest generation in the TOP-LEFT slot (nearest the
                            // sidebar). So pick the top-left-most content image; a "new" src (not
                            // present before generation) wins over any pre-existing one as a
                            // tiebreak, but position is the primary signal.
                            let img = null, best = Infinity;
                            for (const im of document.querySelectorAll('img')) {
                                const s = im.getAttribute('src') || '';
                                if (!s.startsWith('http')) continue;
                                const r = im.getBoundingClientRect();
                                if (r.width < 100 || r.height < 100) continue;
                                let score = r.top * 10000 + r.left;   // topmost, then leftmost
                                if (!before.has(s)) score -= 1e9;     // prefer a freshly-generated image
                                if (score < best) { best = score; img = im; }
                            }
                            if (!img) return null;
                            let el = img;  // reveal the card's hover toolbar
                            for (let i = 0; i < 5 && el; i++) {
                                el.dispatchEvent(new MouseEvent('mouseover', {bubbles: true}));
                                el.dispatchEvent(new MouseEvent('mouseenter', {bubbles: true}));
                                el = el.parentElement;
                            }
                            const r = img.getBoundingClientRect();
                            return { x: r.left, y: r.top, w: r.width, h: r.height };
                        }''', before_srcs)
                        if not rect:
                            raise Exception("generated image not found for anchored download")
                        # Keep the hover toolbar visible by moving the real cursor to the card's top-right.
                        await page.mouse.move(rect["x"] + rect["w"] - 24, rect["y"] + 24)
                        await page.wait_for_timeout(700)
                        await snap(page, "debug_anchor_hover")
                        # Click the ⋮ button that lives inside THIS image's card.
                        clicked = await page.evaluate('''(rect) => {
                            const within = (r) => r.left >= rect.x - 8 && r.right <= rect.x + rect.w + 8
                                                 && r.top >= rect.y - 8 && r.bottom <= rect.y + rect.h + 48;
                            const cands = [...document.querySelectorAll('button, [role="button"]')].filter((b) => {
                                const al = ((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')).toLowerCase();
                                const more = al.includes('more') || al.includes('option') || b.querySelector('[data-icon="more_vert"]');
                                if (!more) return false;
                                const r = b.getBoundingClientRect();
                                return r.width > 0 && r.height > 0 && within(r);
                            });
                            if (!cands.length) return false;
                            cands[0].click();
                            return true;
                        }''', rect)
                        if not clicked:
                            raise Exception("per-image ⋮ not found within the generated card")
                        await page.wait_for_timeout(900)
                        await snap(page, "debug_anchor_menu")
                        st = await _open_menu_state()
                        if st["deleteDialog"]:
                            await _escape_danger()
                            raise Exception("unexpected delete dialog")
                        if not st["hasDownload"]:
                            raise Exception("anchored menu has no Download item")
                        # Open the Download submenu (hover) then click 2K, else 1K.
                        # NOTE: don't mix a Playwright text= engine into a CSS selector group —
                        # Playwright rejects it. Use get_by_text / a standalone text= locator.
                        dl = page.get_by_text("Download", exact=True).first
                        try:
                            await dl.hover(timeout=3000)
                        except Exception:
                            await dl.click(timeout=3000)  # some builds expand the submenu on click
                        await page.wait_for_timeout(900)
                        await snap(page, "debug_anchor_resolution")
                        got = None
                        for res in ["2K", "1K"]:
                            try:
                                opt = page.get_by_text(res, exact=True).first
                                if await opt.count() > 0 and await opt.is_visible(timeout=1500):
                                    async with page.expect_download(timeout=30000) as di:
                                        await opt.click()
                                    got = await di.value
                                    print(f"[stealth] ✅ anchored Download→{res}: {got.suggested_filename}", flush=True)
                                    break
                            except Exception:
                                continue
                        if got is None:
                            raise Exception("2K/1K option not clickable in the submenu")
                        return await _extract_download(got)
                    except Exception as _ae:
                        print(f"[stealth] anchored per-image 2K failed ({_ae}); falling back to the menu scan...", flush=True)
                        try:
                            await page.keyboard.press("Escape")
                            await page.wait_for_timeout(300)
                        except Exception:
                            pass

                    # ── STEP 1: Click 3-dots menu on the image card ──
                    # DON'T click the image itself (that opens an overlay view).
                    # The 3-dots ⋮ is on the image card directly (top-right, next to ♡ and ↩).
                    print("[stealth] Step 1: Hovering image card to reveal 3-dots...")
                    # Hover over the generated image first to reveal the icon buttons
                    try:
                        await page.evaluate('''() => {
                            let best = null, bestArea = 0;
                            for (const img of document.querySelectorAll('img')) {
                                const src = img.getAttribute('src') || '';
                                if (!src.startsWith('http')) continue;
                                const r = img.getBoundingClientRect();
                                const area = r.width * r.height;
                                if (area > bestArea && r.width > 100 && r.height > 100) {
                                    best = img; bestArea = area;
                                }
                            }
                            if (best) {
                                best.dispatchEvent(new MouseEvent('mouseover', {bubbles: true}));
                                best.dispatchEvent(new MouseEvent('mouseenter', {bubbles: true}));
                            }
                        }''')
                        print("[stealth] Hovered over image card via JS")
                    except Exception:
                        pass
                    await page.wait_for_timeout(1000)
                    await snap(page, "debug_step_hover_image")

                    # ── STEP 1+2: Open the IMAGE's 3-dots menu, verified, then click Download ──
                    # Flow has several "More" buttons; the page-level one only offers Rename /
                    # View trash / Delete. Earlier runs clicked that by mistake and the vision
                    # fallback landed on Delete, opening "Delete this project?". So we try each
                    # 3-dots control and only proceed once we SEE a Download item in the menu.
                    print("[stealth] Step 1+2: Finding a 3-dots menu that actually has Download...")
                    dots = page.locator(
                        'button[aria-label*="ore"], button[aria-label*="ptions"], '
                        '[data-icon="more_vert"], button:has(> [data-icon="more_vert"])'
                    )
                    dot_count = await dots.count()
                    print(f"[stealth] Found {dot_count} candidate 3-dots control(s)")
                    menu_ready = False
                    for i in range(min(dot_count, 8)):
                        try:
                            await page.keyboard.press("Escape")  # close any menu from the previous try
                            await page.wait_for_timeout(250)
                            await dots.nth(i).click(timeout=2000)
                            await page.wait_for_timeout(700)
                            await snap(page, f"debug_dots_{i}_menu")  # capture each menu for diagnosis
                            st = await _open_menu_state()
                            if st["deleteDialog"]:
                                await _escape_danger()
                                continue
                            if st["hasDownload"]:
                                print(f"[stealth] ✅ 3-dots #{i}: menu has Download")
                                menu_ready = True
                                break
                            print(f"[stealth] 3-dots #{i}: wrong menu "
                                  f"(download={st['hasDownload']}, delete={st['hasDelete']}), trying next")
                            await page.keyboard.press("Escape")
                        except Exception as _de:
                            print(f"[stealth] 3-dots #{i} click failed: {_de}")
                            continue
                    await snap(page, "debug_step_3dots_clicked")
                    if not menu_ready:
                        raise Retryable("No 3-dots menu exposed a Download item (wrong menus only)")

                    # Download item is confirmed present — safe to click it.
                    print("[stealth] Step 2: Clicking Download menu item...")
                    download_selectors = [
                        'text="Download"',
                        '[role="menuitem"]:has-text("Download")',
                        'li:has-text("Download")',
                        'div[role="menu"] >> text=Download',
                    ]
                    await _click_element(page, download_selectors,
                        "Find the 'Download' text option in the open dropdown/context menu. NOT 'Download project' — just 'Download'. It should be in the menu that just appeared.",
                        "Download menu item", vw, vh)
                    await page.wait_for_timeout(1500)
                    await _escape_danger()
                    await snap(page, "debug_step_download_clicked")

                    # ── STEP 3: Click "1K" or "2K" resolution and catch download ──
                    print("[stealth] Step 3: Selecting resolution and downloading...")
                    resolution_selectors = [
                        'text="2K"',
                        'text="1K"',
                        ':text-matches("^[12]K$")',
                        'div:has-text("Original size")',
                    ]
                    # Try selectors with download catch
                    downloaded = False
                    for sel in resolution_selectors:
                        try:
                            el = page.locator(sel).first
                            if await el.count() > 0 and await el.is_visible(timeout=2000):
                                async with page.expect_download(timeout=30000) as download_info:
                                    await el.click()
                                download = await download_info.value
                                print(f"✅ Download caught via selector '{sel}': {download.suggested_filename}")
                                return await _extract_download(download)
                        except Exception:
                            continue

                    # AI vision fallback for resolution
                    print("[stealth] Selectors missed for resolution, using AI vision...")
                    screenshot = await page.screenshot()
                    x, y = await ask_ai_for_coordinates(screenshot,
                        "Find the '1K' or '2K' resolution download button in the submenu/popup that is showing. Click '1K' if '2K' is not available.",
                        viewport_w=vw, viewport_h=vh)
                    print(f"  -> AI found resolution at: X={x}, Y={y}")
                    async with page.expect_download(timeout=30000) as download_info:
                        await page.mouse.click(x, y)
                    download = await download_info.value
                    print(f"✅ Download caught via AI vision: {download.suggested_filename}")
                    return await _extract_download(download)

                except Exception as e:
                    print(f"⚠️ 3-dots flow failed: {e}")
                    await snap(page, "debug_3dots_failed")

                    # ── FALLBACK: Try toolbar "Download media" button ──
                    print("[stealth] Trying fallback: open overlay then use Download media button...")
                    try:
                        # Click the generated image to open the overlay view
                        await page.evaluate('''() => {
                            let best = null, bestArea = 0;
                            for (const img of document.querySelectorAll('img')) {
                                const src = img.getAttribute('src') || '';
                                if (!src.startsWith('http')) continue;
                                const r = img.getBoundingClientRect();
                                const area = r.width * r.height;
                                if (area > bestArea && r.width > 100 && r.height > 100) {
                                    best = img; bestArea = area;
                                }
                            }
                            if (best) best.click();
                        }''')
                        await page.wait_for_timeout(2500)
                        await snap(page, "debug_fallback_overlay")

                        # Try selectors for download button in overlay toolbar
                        fallback_selectors = [
                            'button[aria-label*="ownload"]',
                            'a[aria-label*="ownload"]',
                            '[data-icon="download"]',
                        ]
                        for sel in fallback_selectors:
                            try:
                                el = page.locator(sel).first
                                if await el.count() > 0 and await el.is_visible(timeout=2000):
                                    async with page.expect_download(timeout=30000) as download_info:
                                        await el.click()
                                    download = await download_info.value
                                    print(f"✅ Fallback download via overlay '{sel}': {download.suggested_filename}")
                                    return await _extract_download(download)
                            except Exception:
                                continue

                        # AI vision for overlay download button
                        vp2 = await page.evaluate("() => ({ w: window.innerWidth, h: window.innerHeight })")
                        vw2, vh2 = vp2["w"], vp2["h"]
                        screenshot = await page.screenshot()
                        x, y = await ask_ai_for_coordinates(screenshot,
                            "Find the download button (downward arrow icon) in the top-right toolbar of this image overlay. It is near share, delete, and crop icons. Do NOT click the image itself.",
                            viewport_w=vw2, viewport_h=vh2)
                        print(f"  -> AI found download button at: X={x}, Y={y}")
                        async with page.expect_download(timeout=30000) as download_info:
                            await page.mouse.click(x, y)
                        download = await download_info.value
                        print(f"✅ Fallback AI download caught: {download.suggested_filename}")
                        return await _extract_download(download)

                    except Exception as e2:
                        print(f"❌ All download methods failed: {e2}")
                        await snap(page, "debug_download_failed_all")
                        # Last resort: deliver the direct-grab image (848px) so the run still
                        # succeeds. Not 2K, but far better than failing with no image.
                        _direct = await grab_direct()
                        if _direct:
                            print("[stealth] Download UI failed; delivered via direct-grab fallback "
                                  "(full-res page image, not 2K).", flush=True)
                            return _direct
                        raise Retryable(f"Download failed - 3-dots: {e}, fallback: {e2}")

            except PWTimeout as e:
                raise Retryable(f"timed out: {str(e)[:120]}")

            finally:
                await ctx.close()

def aspect_for_size(size: str) -> str:
    m = re.match(r"^(\d+)x(\d+)$", size or "")
    if not m: return "1:1"
    w, h = int(m.group(1)), int(m.group(2))
    r = w / h
    options = {"1:1": 1.0, "4:5": 0.8, "9:16": 9 / 16, "16:9": 16 / 9, "4:3": 4 / 3, "3:4": 3 / 4}
    return min(options, key=lambda k: abs(options[k] - r))

def make_driver() -> Driver:
    kind = os.getenv("FLOW_DRIVER", "mock" if HEADLESS else "playwright")
    return MockDriver() if kind == "mock" else PlaywrightFlowDriver()