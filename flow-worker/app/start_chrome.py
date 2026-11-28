import subprocess
import os

# Proxy comes from the environment, never from this file (it is public on GitHub).
#   $env:FLOW_PROXY_SERVER = "http://host:port"   (leave unset to run without a proxy)
PROXY_SERVER = os.getenv("FLOW_PROXY_SERVER", "")

# Path to the Chrome profile we authenticated
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROFILE_DIR = os.path.join(BASE_DIR, "..", "accounts", "alice_profile")

# The Chrome executable path (update this if your Chrome is installed elsewhere)
CHROME_PATH = os.getenv("CHROME_PATH", r"C:\Program Files\Google\Chrome\Application\chrome.exe")

# The command arguments
cmd = [
    CHROME_PATH,
    "--remote-debugging-port=9222",
    f"--user-data-dir={PROFILE_DIR}",
    "--no-first-run",
    "--start-maximized",
    "https://flow.google.com"
]
if PROXY_SERVER:
    cmd.insert(3, f"--proxy-server={PROXY_SERVER}")

print("🚀 Launching Chrome with Proxy and Remote Debugging...")
print(f"📁 Profile: {PROFILE_DIR}")

# Launch Chrome detached so the terminal doesn't get stuck
subprocess.Popen(cmd, creationflags=subprocess.CREATE_NEW_CONSOLE)

print("✅ Chrome launched! You can now start server.py and send your API requests.")