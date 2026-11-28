import subprocess
import os

# Your proxy credentials
PROXY_SERVER = "http://45.58.228.230:5902"
PROXY_USER = "oevhgjkl"
PROXY_PASS = "1p8uhgi6aev1"

# Path to the Chrome profile we authenticated
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROFILE_DIR = os.path.join(BASE_DIR, "..", "accounts", "alice_profile")

# The Chrome executable path (update this if your Chrome is installed elsewhere)
CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"

# The command arguments
cmd = [
    CHROME_PATH,
    "--remote-debugging-port=9222",
    f"--user-data-dir={PROFILE_DIR}",
    f"--proxy-server={PROXY_SERVER}",
    "--no-first-run",
    "--start-maximized",
    "https://flow.google.com"
]

print("🚀 Launching Chrome with Proxy and Remote Debugging...")
print(f"📁 Profile: {PROFILE_DIR}")
print("⚠️  Remember: You may need to enter the proxy username/password in the popup.")

# Launch Chrome detached so the terminal doesn't get stuck
subprocess.Popen(cmd, creationflags=subprocess.CREATE_NEW_CONSOLE)

print("✅ Chrome launched! You can now start server.py and send your API requests.")