# Running the Flow worker online (Railway)

One container runs: Chrome (real Google Chrome) + the Flow worker API + a remote screen (noVNC) + an optional proxy relay.
You use the remote screen from your own browser to sign in to Google/Flow once. After that the worker drives that Chrome.

## Railway setup (service next to the Pixeldraw app, same project)
1. New service from the GitHub repo. Settings: **Root directory** `flow-worker`, variable `RAILWAY_DOCKERFILE_PATH=deploy/Dockerfile`.
2. Attach a **volume** mounted at `/data` (keeps the Google login and the account list across redeploys).
3. Variables on this service:
   - `VNC_PASSWORD` : password for the sign-in screen (it is on a public address)
   - `WORKER_TOKEN` : long random secret; Pixeldraw sends the same value as `FLOW_WORKER_TOKEN`
   - `PROXY_URL` : `http://user:pass@host:port` (your HTTP proxy; never put this in the repo)
   - optional: `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_PUBLIC_BASE_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` (store results in R2)
   - optional: `PUBLIC_BASE_URL` (only used when R2 is not set)
4. Generate a public domain for this service (it serves the sign-in screen on `$PORT`).

## Sign in (once, and again if Google logs the account out)
Open `https://<this-service-domain>/vnc.html`, click Connect, enter `VNC_PASSWORD`.
You see Chrome on Flow. Sign in to Google there, open Flow, and make sure the prompt box shows.
The proxy is already applied, so the login comes from the same address the worker will use.

## Connect Pixeldraw
On the Pixeldraw service set:
- `FLOW_WORKER_URL=http://<flow-service-name>.railway.internal:8787`  (private network; the worker API is not public)
- `FLOW_WORKER_TOKEN=<same as WORKER_TOKEN>`

## Check it
Service logs should show Xvfb, noVNC, Chrome and `Uvicorn running on http://[::]:8787`.
If the worker logs "Could not connect to Chrome", Chrome has not started yet or crashed; read the chrome lines in the logs.

## Notes
- Only one account/profile for now (`FLOW_ACCOUNT_ID`, default `alice`). More accounts need one Chrome profile + one proxy each.
- The Chrome debug port (9222) and the VNC port (5900) listen on localhost inside the container only.
- Untested build: this was written without being able to run Docker here. First deploy may need small fixes; send the logs.
