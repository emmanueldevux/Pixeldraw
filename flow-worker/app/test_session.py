import asyncio
from playwright.async_api import async_playwright

async def main():
    profile_dir = "../accounts/alice_profile"
    
    async with async_playwright() as pw:
        ctx = await pw.chromium.launch_persistent_context(
            profile_dir, 
            headless=False, 
            channel="chrome",
            viewport={"width": 1440, "height": 900}
        )
        page = ctx.pages[0] if ctx.pages else await ctx.new_page()
        
        print("Navigating to Flow app...")
        await page.goto("https://flow.google.com/", wait_until="domcontentloaded")
        await page.wait_for_timeout(5000)
        
        # Check for the app shell, not just the URL
        is_signed_in = await page.evaluate("""
            () => {
                const hasLanding = document.querySelector('flow-landing-page') !== null;
                const hasAppShell = document.querySelector('aisandbox-root') !== null || 
                                     document.querySelector('router-outlet') !== null;
                return hasAppShell || !hasLanding;
            }
        """)
        
        if not is_signed_in:
            print("❌ FAILED: Session is dead. You are on the landing page.")
        else:
            print("✅ SUCCESS: You are inside the signed-in Flow app.")
            print(f"Current URL: {page.url}")
            
        await ctx.close()

if __name__ == "__main__":
    asyncio.run(main())