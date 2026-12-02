import argparse
import json
import os
import subprocess

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("account_id")
    ap.add_argument("--dir", default=os.getenv("ACCOUNTS_DIR", "../accounts"))
    a = ap.parse_args()

    base_dir = os.path.dirname(os.path.abspath(__file__))
    profile_dir = os.path.abspath(os.path.join(base_dir, a.dir, f"{a.account_id}_profile"))

    proxy_file = os.path.join(base_dir, "proxies.json")
    proxy_url = None
    if os.path.exists(proxy_file):
        with open(proxy_file) as f:
            proxy_map = json.load(f)
        proxy_url = proxy_map.get(a.account_id)

    chrome_path = r"C:\Program Files\Google\Chrome\Application\chrome.exe"

    cmd = [
        chrome_path,
        "--remote-debugging-port=9222",
        f"--user-data-dir={profile_dir}",
        "--no-first-run",
        "--start-maximized",
        "https://labs.google/fx/tools/flow",
    ]

    if proxy_url:
        cmd.append(f"--proxy-server={proxy_url}")

    print(f"🚀 Launching Chrome for {a.account_id}")
    print(f"📁 Profile: {profile_dir}")
    print(f"🌐 Proxy: {proxy_url or 'NONE'}")

    subprocess.Popen(cmd, creationflags=subprocess.CREATE_NEW_CONSOLE)

if __name__ == "__main__":
    main()