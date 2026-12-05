import asyncio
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
    """Fallback for local testing when no pool is used."""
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
            
            # FORCE check: If we want Pro, but the button doesn't say Pro, we click it.
            if "pro" in want_model.lower():
                if "pro" not in current.lower():
                    print(f"[stealth] Forcing Nano Banana Pro. Current is '{current}'")
                    await models[0][1].click(force=True, timeout=3000)
                    await page.wait_for_timeout(1000)
                    # Click the Pro option specifically
                    ok_model = await click_top(re.compile(r".*Pro.*", re.I))
                else:
                    ok_model = True
            else:
                # Standard logic for other models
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
    """Flow shows a sequence of dialogs on first visit to a new account: 'Experience...', 'Terms...', etc."""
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
    """Aggressively finds and closes any popups, changelogs, or modals."""
    print("[stealth] Hunting for popups and modals...")
    
    await page.wait_for_timeout(2000)

    for _ in range(6): # Increased attempts
        closed_something = False
        
        # 1. The most common popup buttons in Flow
        close_texts = ["Get started", "No thanks", "Maybe later", "Next", "Accept", "Agree", "Continue", "OK", "Got it", "Done", "Close"]
        
        for text in close_texts:
            try:
                # Look for buttons with these exact texts
                btn = page.get_by_role("button", name=re.compile(f"^{text}$", re.I)).first
                
                # If the button exists but is disabled (like the "Get started" countdown), wait for it
                if await btn.count() > 0:
                    if not await btn.is_enabled():
                        print(f"  -> Found popup button '{text}' but it is disabled. Waiting for it to unlock...")
                        await page.wait_for_timeout(2000) # Wait 2s for the countdown to finish
                    
                    if await btn.is_visible():
                        print(f"  -> Clicking popup button: '{text}'...")
                        await btn.click(force=True)
                        await page.wait_for_timeout(1500)
                        closed_something = True
                        break # Break inner loop to re-scan
            except Exception:
                pass

        # 2. Look for the generic "X" close button on modals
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

        # 3. Press Escape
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

        # Use the account the pool handed us — do NOT pick our own.
        if storage_state_path and os.path.exists(storage_state_path):
            profile_path = storage_state_path
            account_id = os.path.basename(profile_path).replace("_profile", "")
            if account_id.endswith(".json"):
                account_id = account_id[:-5]
        else:
            # Fallback for local testing with no pool: pick random *_profile.
            account_id, profile_path, _ = pick_random_account()

        # Load proxy for THIS account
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
                "no_viewport": True,
                "args": [
                    "--start-maximized",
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

                # NEW: Dismiss onboarding dialogs before doing anything else
                await _dismiss_onboarding_dialogs(page)

                await page.keyboard.press("Control+-")
                await page.keyboard.press("Control+-")
                await page.wait_for_timeout(1000)

                # Call our new popup hunter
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

                # --- SAFETY NET ---
                # Clear any popups that might have appeared while setting up
                await _kill_all_popups(page)
                
                # Wait for page to settle after closing popups
                await page.wait_for_timeout(2000)

                files = [f for f in (job.reference_files or []) if f and os.path.exists(f)]
                if files:
                    print(f"[stealth] Adding {len(files)} image(s) to the prompt...")
                    
                    # Wait a tiny bit longer for the upload button to render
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

                                        # --- NEW: Handle the "Rights to use this image" dialog ---
                    print("[stealth] Checking for image rights agreement dialog...")
                    await page.wait_for_timeout(3000) # Wait for the dialog to animate in
                    
                    try:
                        # Look for the exact "I agree" button
                        agree_btn = page.get_by_role("button", name=re.compile(r"^I agree$", re.I)).first
                        if await agree_btn.is_visible(timeout=5000):
                            print("[stealth] Found 'Rights to use this image' dialog. Clicking 'I agree'...")
                            await agree_btn.click(force=True)
                            await page.wait_for_timeout(3000) # Wait for it to close
                        else:
                            print("[stealth] No rights agreement dialog found (or already agreed).")
                    except Exception as e:
                        print(f"[stealth] Warning: Could not click 'I agree': {e}")
                    # -------------------------------------------------------

                # --- FIX 1: re-focus the editor immediately before typing ---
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

                # --- FIX 2: verify the text actually landed ---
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

                # --- FIX 3: submit loop requires positive evidence ---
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

                # --- FIX 4: robust wait — % gone AND a real finished <img> present ---
                print("[stealth] Waiting for generation to finish (%% + image signals)...")
                image_ready = False
                deadline_s = max(30, GENERATION_TIMEOUT_MS // 1000)
                elapsed = 0
                while elapsed < deadline_s:
                    await page.wait_for_timeout(2000)
                    elapsed += 2
                    state = await page.evaluate('''() => {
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
                        let doneImg = false;
                        for (const img of document.querySelectorAll('img')) {
                            const src = img.getAttribute('src') || '';
                            if (src.startsWith('http') && img.naturalWidth > 0) { doneImg = true; break; }
                        }
                        return { pct, doneImg };
                    }''')
                    if elapsed % 10 == 0 or state['pct'] is None:
                        print(f"[stealth]   +{elapsed}s: pct={state['pct']!r} doneImg={state['doneImg']}", flush=True)
                    if state['pct'] is None and state['doneImg']:
                        image_ready = True
                        break
                if not image_ready:
                    await keep_debug(page)
                    await page.screenshot(path="debug_generation_timeout.png")
                    raise Retryable(
                        f"Generation did not finish within {deadline_s}s "
                        f"(last state: pct={state['pct']!r} doneImg={state['doneImg']}). "
                        f"See debug_generation_timeout.png")
                print("[stealth] Generation finished. Opening overlay...")

                print("[stealth] Starting robust 3-dots menu download sequence...")
                try:
               
                                     # --- STEP 1: Find and click the 3-dots menu on the generated image ---
                    print("[stealth] Step 1: Looking for the 3-dots menu on the generated image...")
                    
                    try:
                        # Find ALL 3-dots buttons
                        dots_buttons = page.locator("button[aria-label='More options']")
                        count = await dots_buttons.count()
                        print(f"[stealth] Found {count} 3-dots buttons on the page.")
                        
                        # The generated image is the LAST image in the grid (the newest one).
                        # We use `.last` to grab the bottom-right generated image.
                        # We ignore the reference image which is `.first` or `.nth(1)`.
                        target_btn = dots_buttons.last
                        
                        # Hover over the parent card to make the button visible
                        parent_card = target_btn.locator("xpath=../..")
                        await parent_card.hover(force=True)
                        await page.wait_for_timeout(1000)
                        
                        # TAKE A SCREENSHOT RIGHT HERE SO WE CAN SEE WHAT IS HOVERED
                        await snap(page, "debug_hovered_card")
                        
                        # Click the button
                        await target_btn.click(force=True, timeout=5000)
                        print("[stealth] Clicked 3-dots menu on the generated image.")
                        
                    except Exception as e:
                        await page.screenshot(path="debug_step1_dots_failed.png")
                        raise Exception(f"Failed to click 3-dots menu: {e}")
                        
                    await page.wait_for_timeout(2000) # Wait for menu to animate open
                    
                    # --- STEP 2: Find and click "Download" ---
                    print("[stealth] Step 2: Looking for the 'Download' menu item...")
                    download_option = page.locator("text='Download'").first
                    
                    try:
                        await download_option.wait_for(state="visible", timeout=10000)
                        await download_option.click(force=True)
                    except Exception as e:
                        await snap(page, "debug_step2_download_failed")
                        await page.screenshot(path="debug_step2_download_failed.png")
                        raise Exception(f"Could not find or click 'Download' in the menu: {e}")
                        
                    await page.wait_for_timeout(2000) # Let submenu animate in
                    
                    # --- STEP 3: Find the resolution option (1K or 2K) ---
                    print("[stealth] Step 3: Looking for resolution options (1K or 2K)...")
                    
                    target_option = None
                    
                    try:
                        if await page.locator("text='2K'").first.is_visible(timeout=3000):
                            print("  -> Found '2K' option.")
                            target_option = page.locator("text='2K'").first
                        elif await page.locator("text='1K'").first.is_visible(timeout=3000):
                            print("  -> Found '1K' option.")
                            target_option = page.locator("text='1K'").first
                        elif await page.locator("text='Original'").first.is_visible(timeout=3000):
                            print("  -> Found 'Original' option.")
                            target_option = page.locator("text='Original'").first
                        else:
                            print("  -> ❌ Could not find 1K, 2K, or Original. Taking screenshot...")
                            await snap(page, "debug_menu_options_failed")
                            await page.screenshot(path="debug_menu_options_failed.png")
                            raise Exception("Could not find resolution option. See debug_menu_options_failed.png")
                            
                    except Exception as e:
                        await snap(page, "debug_menu_failed")
                        raise Exception(f"Failed to find download option: {e}")

                    # --- STEP 4: Catch the download ---
                    print(f"[stealth] Step 4: Clicking download option and waiting for file...")
                    async with page.expect_download(timeout=30000) as download_info:
                        await target_option.click(force=True)

                    download = await download_info.value
                    print(f"✅ Download caught by Playwright: {download.suggested_filename}")
                    
                    # --- STEP 5: done ---

                    path = await download.path()
                    print(f"[stealth] File saved by Playwright at: {path}")

                    try:
                        print("📦 Attempting to open as ZIP archive...")
                        with zipfile.ZipFile(path, 'r') as z:
                            names = [f for f in z.namelist() if not f.endswith('/')]
                            print(f"  -> ZIP contains: {names}")

                            def _is_image(data: bytes) -> bool:
                                return (data[:8] == b"\x89PNG\r\n\x1a\n" or data[:3] == b"\xff\xd8\xff"
                                        or (data[:4] == b"RIFF" and data[8:12] == b"WEBP") or data[:6] in (b"GIF87a", b"GIF89a"))

                            ordered = sorted(names, key=lambda f: 0 if f.lower().endswith(('.png', '.jpg', '.jpeg', '.webp')) else 1)
                            for name in ordered:
                                data = z.read(name)
                                if _is_image(data):
                                    print(f"  -> Extracting {name} from zip...")
                                    return data
                            raise Retryable(f"ZIP had no image files (contents: {names[:8]}). If these are .mp4 files Flow is in Video mode.")

                    except zipfile.BadZipFile:
                        print("🖼️ File is not a ZIP. Reading directly...")
                        with open(path, "rb") as f:
                            return f.read()

                except Exception as e:
                    print(f"❌ Failed to click and download image: {e}")
                    
                    # Take a screenshot of the exact failure state
                    await snap(page, "debug_download_failed_general")
                    await page.screenshot(path="debug_download_failed_general.png")
                    
                    # CRITICAL FIX: Raise a standard Exception, NOT Retryable.
                    # This stops the pool from marking the account as "failed" and moving to the next one.
                    # It fails the job once with a clear reason.
                    raise Exception(f"Download menu error (Do not retry account): {e}")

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