import argparse
import os
import re
from playwright.sync_api import sync_playwright

def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("account_id")
    ap.add_argument("--url", default="https://labs.google/fx/tools/flow")
    ap.add_argument("--dir", default=os.getenv("ACCOUNTS_DIR", "./accounts"))
    a = ap.parse_args()

    if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", a.account_id):
        raise SystemExit("account id: letters, digits, - and _ only")

    os.makedirs(a.dir, exist_ok=True)
    profile_dir = os.path.join(a.dir, f"{a.account_id}_profile")

    proxy_server = "http://45.58.228.230:5902"
    proxy_user = "oevhgjkl"
    proxy_pass = "1p8uhgi6aev1"

    launch_kwargs = {
        "headless": False,
        "channel": "chrome",
        "args": ["--start-maximized"],
        "no_viewport": True,
        "ignore_default_args": ["--enable-automation", "--no-sandbox"],
        # Correct approach: proxy is configured entirely here, no authenticate method needed
        "proxy": {
            "server": proxy_server,
            "username": proxy_user,
            "password": proxy_pass,
        }
    }

    with sync_playwright() as pw:
        print("🚀 Launching browser with Residential Proxy...")
        browser = pw.chromium.launch_persistent_context(profile_dir, **launch_kwargs)
        browser.set_default_timeout(60000)

        page = browser.pages[0] if browser.pages else browser.new_page()

        print("🔍 Checking IP address before login...")
        page.goto("https://ipinfo.io/json", timeout=60000)

        try:
            ip_info = page.locator("pre").inner_text()
            print(f"\n--- BROWSER IP ---\n{ip_info}\n------------------\n")
            if "45.58.228.230" not in ip_info:
                print("⚠️ WARNING: Proxy may not be active. Chrome might be using local IP.")
            else:
                print("✅ SUCCESS: Browser is using the Residential US IP!")
        except Exception as e:
            print(f"Could not verify IP: {e}")

        print(f"\n🌐 Navigating to Flow...")
        page.goto(a.url, wait_until="domcontentloaded", timeout=60000)

        input("\n1. Log into Google in the browser.\n2. Wait until you see the Flow Dashboard.\n3. Press Enter here to save... ")

        browser.close()

    print(f"✅ Persistent Profile saved to {profile_dir}")

if __name__ == "__main__":
    main()