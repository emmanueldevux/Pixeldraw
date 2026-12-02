import asyncio, os, sys
from playwright.async_api import async_playwright

PROFILE_DIR = os.path.abspath("accounts")

async def login(account: str):
    profile = os.path.join(PROFILE_DIR, f"{account}_profile")
    os.makedirs(profile, exist_ok=True)
    async with async_playwright() as pw:
        ctx = await pw.chromium.launch_persistent_context(
            profile,
            headless=False,
            channel="chrome",
            no_viewport=True,
            args=["--start-maximized", "--disable-blink-features=AutomationControlled"],
            ignore_default_args=["--enable-automation"],
        )
        page = ctx.pages[0] if ctx.pages else await ctx.new_page()
        await page.goto("https://accounts.google.com/", wait_until="domcontentloaded")
        print(f"\n>>> Log in as the account for '{account}' in the Chrome window.")
        print(">>> When you see the Flow dashboard at labs.google/fx/tools/flow, press ENTER here.\n")
        input()
        await ctx.close()
        print(f"✅ Profile saved: {profile}")

if __name__ == "__main__":
    acct = sys.argv[1] if len(sys.argv) > 1 else "alice"
    asyncio.run(login(acct))