# Polling App

Real-time polling app. The host creates a poll — single-choice (radio) or
multiple-choice (checkbox) — and shares a room code; participants join from
any device and vote live.

## Run it

```bash
npm install
npm start
```

Then open:
- `http://localhost:3000/host.html` — host dashboard, generates a room code and builds polls
- `http://localhost:3000/` — participants enter the room code and their name here to vote

For votes from other devices on the same network, share `http://<your-computer-ip>:3000/`
with participants instead of localhost.

## How it works

- **Host gate**: before creating a room, the host must type a company name and
  it's checked against an allowlist (currently only `Five9`, case-insensitive) —
  both in the browser and again on the server (`ALLOWED_COMPANIES` in
  `server.js`), so it can't be bypassed by editing the page's JavaScript. This is
  a placeholder authentication layer, not real auth — see the notes below.
- **Rooms**: opening the host dashboard creates a fresh room with a random
  6-digit code (host can click *New Code* to reroll it at any time; already-joined
  participants aren't affected by a reroll). Participants enter that code plus their
  name to join.
- **One live poll per room**: a room holds a single "current" poll at a time.
  Launching a new poll automatically closes and archives whatever was current
  into the Past Polls history below it — no need to manually close before
  starting the next question.
- **Answer type**: each poll is either *single choice* (radio buttons — exactly
  one pick) or *multiple choice* (checkboxes — one or more picks), chosen by the
  host when creating the poll. For multiple choice, the host can optionally cap
  how many options each participant may pick (e.g. "select up to 2") — leave it
  blank for no limit. Participants see that cap as a note and the extra
  checkboxes grey out once they hit it.
- **Live vs. reveal-after-close results**: the host toggles, per poll, whether
  participants see vote counts update live while voting is open, or only see
  "vote submitted" until the host closes the poll — at which point results reveal
  for everyone at once. The host dashboard always shows live counts regardless of
  this setting.
- **Changing a vote**: participants can change their pick as many times as they
  want while the poll is open; only their latest submission counts. Once the host
  closes the poll, voting locks and results are shown to everyone.
- **Host controls**: *Close Poll* locks voting and reveals results to all
  participants; *Reopen Poll* re-allows voting on the same poll; *Reset Votes*
  clears all votes for the current poll without closing it.
- **If the host disconnects** (closes the tab, refreshes, loses connection), the
  room closes immediately and every participant gets an alert, then is sent back
  to the join screen. Refreshing the host dashboard starts a brand-new room/code.
- **Abandoned rooms** (no activity for 3 hours) are cleaned up automatically by a
  background sweep.
- **Transport**: uses Socket.IO (WebSockets) so votes and results push instantly.

## Deploying (GitHub + Render + a custom domain)

### 1. Push this folder to GitHub

This folder is already a git repo with an initial commit. Create an empty repo
on GitHub (via github.com/new — do not initialize it with a README, so there's
nothing to conflict with), then push:

```bash
git remote add origin https://github.com/<your-username>/<repo-name>.git
git branch -M main
git push -u origin main
```

### 2. Deploy on Render

1. In the Render dashboard, click **New +** → **Web Service** and connect the
   GitHub repo you just pushed.
2. Render should auto-detect the included `render.yaml` (a Blueprint) and fill
   in the build/start commands. If it doesn't, set them manually:
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
3. Leave the `PORT` environment variable unset — Render injects it
   automatically, and `server.js` already reads `process.env.PORT`.
4. Deploy. Render gives you a URL like `https://polling-app-xxxx.onrender.com` —
   confirm `/host.html` and `/` both load there before moving to DNS.

### 3. Point worldoftechdev.com at it

In the Render service's **Settings → Custom Domains**, add your domain and
Render will show you the exact DNS record to create:

- **Subdomain** (e.g. `polls.worldoftechdev.com`, recommended if the root
  domain already hosts something else): add the **CNAME** record Render gives
  you at your DNS provider, pointing to your `*.onrender.com` address.
- **Root/apex domain** (`worldoftechdev.com` itself): add the **ALIAS/ANAME**
  (or `A` record, if that's all your DNS provider supports) that Render shows
  for apex domains.

DNS changes can take anywhere from a few minutes to a few hours to propagate.
Render auto-provisions a free TLS certificate once the DNS record is verified.

### Things to know before going live

- **Free-tier sleep**: Render's free plan spins the service down after ~15
  minutes of no traffic, and cold-starts (10-30s) on the next request — anyone
  hitting the site while it's asleep will see a delay, and any in-memory rooms
  from before the sleep are gone. Fine for casual/internal use; upgrade to a
  paid instance type if you need it always warm.
- **Single instance only**: all room/poll state lives in server memory
  (see below), so don't scale this service to more than one instance — a
  second instance wouldn't share rooms with the first, and Socket.IO would
  break without a shared adapter (e.g. Redis) plus sticky sessions.
- **Restarts wipe state**: any deploy, restart, or free-tier sleep clears every
  room, poll, and vote, same as restarting `node server.js` locally.

## Notes / things to adjust if you extend this

- The company-name gate is a simple allowlist check, not real authentication —
  anyone who knows the accepted name (`Five9`) can host. To add more companies,
  add entries to `ALLOWED_COMPANIES` in `server.js`. For real security, replace
  it with a proper login/passphrase and a per-host secret.
- All state is in-memory; restarting the server clears rooms, polls, and votes.
- Option and question length limits (`MAX_OPTION_LEN`, `MAX_QUESTION_LEN`,
  `MAX_OPTIONS`) are set in `server.js`.
