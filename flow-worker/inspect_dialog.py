import asyncio
import os
from playwright.async_api import async_playwright

PROFILE = os.path.abspath("accounts/carol_profile")

async def main():
    async with async_playwright() as pw:
        ctx = await pw.chromium.launch_persistent_context(
            PROFILE,
            headless=False,
            channel="chrome",
            no_viewport=True,
            args=["--start-maximized", "--disable-blink-features=AutomationControlled"],
            ignore_default_args=["--enable-automation"],
        )
        page = ctx.pages[0] if ctx.pages else await ctx.new_page()
        await page.goto("https://labs.google/fx/tools/flow", wait_until="domcontentloaded")
        await page.wait_for_timeout(6000)
        txt = await page.evaluate("""() => {
            const dlg = document.querySelector('.cdk-overlay-container mat-dialog-container, .cdk-overlay-container .mat-mdc-dialog-container');
            if (!dlg) return '(no dialog)';
            return dlg.innerText;
        }""")
        print("=== DIALOG TEXT ===")
        print(txt)
        btns = await page.evaluate("""() => {
            const dlg = document.querySelector('.cdk-overlay-container mat-dialog-container, .cdk-overlay-container .mat-mdc-dialog-container');
            if (!dlg) return [];
            return Array.from(dlg.querySelectorAll('button')).map(b => (b.innerText || b.getAttribute('aria-label') || '').trim()).filter(Boolean);
        }""")
        print("=== BUTTONS IN DIALOG ===")
        print(btns)
        await page.screenshot(path="dialog_screenshot.png", full_page=True)
        print("Screenshot: dialog_screenshot.png")
        await ctx.close()

asyncio.run(main())