# Meeting Bot

Automated bot that joins Google Meet (and optionally Microsoft Teams / Zoom), records the session, and saves the output locally or to cloud storage.

Fork of [screenappai/meeting-bot](https://github.com/screenappai/meeting-bot), configured for **local development** with on-disk recordings. See [Credits](#credits).

## Prerequisites

- **Node.js** 20 or newer
- **npm** 9+
- **Google Chrome** (recommended on Windows for the simple bot)
- **Docker & Docker Compose** (optional, for containerized runs)
- **ffmpeg** (used by some recording paths; Docker images include it)

## Quick start (local)

### 1. Install dependencies

```bash
npm install
```

Install Playwright browsers (only needed if you disable the simple bot and use the Playwright path):

```bash
npx playwright install --with-deps
```

### 2. Configure environment

```bash
cp .env.example .env
```

Edit `.env` (see `.env.example` for every option). Recommended local setup:

```env
SIMPLE_BOT=true
HEADLESS=false
GOOGLE_GUEST_MODE=true
UPLOADER_TYPE=local
LOCAL_RECORDINGS_DIR=./recordings
RECORDING_MODE=both
AUDIO_FORMAT=wav
USE_REAL_MICROPHONE=false
DISABLE_CAMERA=true
SKIP_BACKEND_STATUS=true
GOOGLE_PROFILE_DIR=./.puppeteer-profile
REDIS_CONSUMER_ENABLED=false
PORT=3000
SHUTDOWN_JOB_WAIT_MS=10000
```

One-time setup for a disabled camera feed in Meet:

```bash
npm run setup:assets
```

| Variable | Purpose |
|----------|---------|
| `SIMPLE_BOT` | Use the lightweight Puppeteer bot for Google Meet (`true` recommended locally) |
| `HEADLESS` | Run Chrome without a visible window (`false` to watch the bot) |
| `GOOGLE_GUEST_MODE` | Join as guest with a display name (`true`) or use a saved Google login (`false`) |
| `UPLOADER_TYPE=local` | Save recordings under `LOCAL_RECORDINGS_DIR` |
| `SKIP_BACKEND_STATUS` | Do not call external ScreenApp APIs |
| `RECORDING_MODE` | `both` (default) — save `.mp4` + `.wav`/`.mp3`; or `audio` / `video` only |
| `AUDIO_FORMAT` | `wav` or `mp3` for the audio file |
| `USE_REAL_MICROPHONE` | `false` (default) — bot stays **muted** in Meet; only records other speakers |
| `DISABLE_CAMERA` | `true` — camera off; uses `assets/fake-camera.y4m` if present (`npm run setup:assets`) |

**Recording:** screen **video** + **participant audio** (remote speech from the Meet tab). The bot does not send mic audio to the meeting and Chrome fake-device beeps are never used. Requires [ffmpeg](https://ffmpeg.org/download.html). For audio capture, `HEADLESS=false` works best — when Chrome asks to share, pick **this tab** and enable **tab audio**.

### 3. Google sign-in (optional)

Skip this if `GOOGLE_GUEST_MODE=true`.

```bash
npm run google:login
```

Sign in in the browser window, then press Enter in the terminal. The session is stored in `GOOGLE_PROFILE_DIR`.

### 4. Start the server

```bash
npm start
```

Server: **http://localhost:3000**

Restart the server after changing `.env`.

### 5. Join a meeting

**PowerShell:**

```powershell
$body = @{
  url    = "https://meet.google.com/your-meeting-code"
  name   = "Allure AI"
  teamId = "team1"
  userId = "user1"
  botId  = "bot1"
} | ConvertTo-Json

Invoke-RestMethod -Method POST -Uri "http://localhost:3000/google/join" `
  -ContentType "application/json" -Body $body
```

**curl (Git Bash / WSL / macOS / Linux):**

```bash
curl -X POST http://localhost:3000/google/join \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://meet.google.com/your-meeting-code",
    "name": "Allure AI",
    "teamId": "team1",
    "userId": "user1",
    "botId": "bot1"
  }'
```

Recordings are saved to:

```text
# both mode (default) — three files per meeting
recordings/<userId>/Google Meet - <name> - <timestamp>.mp4          # video only
recordings/<userId>/Google Meet - <name> - <timestamp>.wav          # meeting audio
recordings/<userId>/Google Meet - <name> - <timestamp>-with-audio.mp4 # video + audio

# Use the -with-audio.mp4 file to watch with sound. Keep HEADLESS=false.
```

Install ffmpeg on Windows (example with winget):

```bash
winget install Gyan.FFmpeg
```

Then restart your terminal so `ffmpeg` is on PATH.

---

## Commands reference

### Application

| Command | Description |
|---------|-------------|
| `npm start` | Start the API server with hot reload (nodemon) |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm run lint` | Run ESLint with auto-fix |
| `npm run google:login` | One-time Google sign-in for saved profile |
| `npm run setup:assets` | Create `assets/fake-camera.y4m` for disabled camera in Meet |
| `npm run extract:temp` | Convert leftover `*.tmp.webm` / `*.tmp.mp4` files to wav/mp3 |
| `npm run update:check` | List outdated packages (`npm outdated`) |
| `npm run update` | Update packages within ranges in `package.json` |
| `npm run update:install` | Reinstall from lockfile after editing `package.json` |

### Docker

| Command | Description |
|---------|-------------|
| `npm run dev` | Build and start via Docker Compose (`docker compose up --build`) |
| `npm run stop` | Stop Docker Compose services (`docker compose down`) |

### Health and status

| Request | Description |
|---------|-------------|
| `GET http://localhost:3000/health` | Health check |
| `GET http://localhost:3000/isbusy` | `1` if a meeting job is running, else `0` |
| `GET http://localhost:3000/metrics` | Prometheus metrics |

### API — join meetings

| Endpoint | Platform |
|----------|----------|
| `POST /google/join` | Google Meet |
| `POST /microsoft/join` | Microsoft Teams |
| `POST /zoom/join` | Zoom |

**Local simple bot** (`SIMPLE_BOT=true`, `UPLOADER_TYPE=local`) — required JSON fields:

- `url`, `name`, `teamId`, `userId`, and either `botId` or `eventId`

**Full / cloud mode** — also requires `bearerToken` and `timezone`.

Successful join returns **202 Accepted**; the bot runs in the background until the meeting ends (or max duration).

---

## How recording works (simple bot)

| Output | Source |
|--------|--------|
| `.mp4` | Screen capture of the Meet tab (video only, no sound in this file) |
| `.wav` / `.mp3` | **Other participants’ speech** from Meet playback (not the bot’s microphone) |
| `-with-audio.mp4` | ffmpeg mux of video + participant audio |

- The bot joins **muted** by default (`USE_REAL_MICROPHONE=false`) — it does not speak or inject fake beep audio.
- Chrome never uses `--use-fake-device-for-media-stream`.
- Recording stops when the meeting ends (Leave button gone / left Meet), not only after the 3-hour cap.
- Guest name is typed slowly (~3s) so the full name appears in Meet.

### Headless mode

| `HEADLESS` | Video | Participant audio |
|------------|-------|-------------------|
| `false` | Yes | Yes (allow **tab audio** when Chrome asks) |
| `true` | Often yes | Often fails — use `HEADLESS=false` for reliable audio |

---

## Port handling

On **`npm start`**, any stale process on `PORT` (default 3000) is stopped automatically.

On **Ctrl+C**, the server shuts down within `SHUTDOWN_JOB_WAIT_MS` (default 10 seconds) and frees the port — even if a meeting job is still running in the browser.

---

## Updating packages

### Check for outdated dependencies

```bash
npm outdated
```

### Update within semver ranges (package.json `^` / `~`)

```bash
npm update
```

### Update a single package to latest

```bash
npm install <package-name>@latest
```

Examples:

```bash
npm install puppeteer@latest
npm install express@latest
npm install typescript@latest --save-dev
```

### Update all dependencies to latest (major bumps possible)

Using [npm-check-updates](https://www.npmjs.com/package/npm-check-updates):

```bash
npx npm-check-updates
npx npm-check-updates -u
npm install
```

### Security audit

```bash
npm audit
npm audit fix
```

For breaking security fixes that require major upgrades:

```bash
npm audit fix --force
```

Review changes and re-test after any bulk update:

```bash
npm run build
npm start
```

### Reinstall from scratch

```bash
rm -rf node_modules package-lock.json
npm install
```

On Windows PowerShell:

```powershell
Remove-Item -Recurse -Force node_modules, package-lock.json
npm install
```

---

## Configuration

Copy `.env.example` for all options.

### Local simple bot

| Variable | Default | Description |
|----------|---------|-------------|
| `SIMPLE_BOT` | `true` | Use Puppeteer simple bot for Google Meet |
| `HEADLESS` | `true` | `false` recommended for participant audio capture |
| `GOOGLE_GUEST_MODE` | `false` | `true` = guest name field; `false` = saved Google profile |
| `GOOGLE_PROFILE_DIR` | `./.puppeteer-profile` | Chrome profile for signed-in mode |
| `UPLOADER_TYPE` | `local` | Save files under `LOCAL_RECORDINGS_DIR` |
| `LOCAL_RECORDINGS_DIR` | `./recordings` | Recording output folder |
| `SKIP_BACKEND_STATUS` | (auto when local) | Skip ScreenApp backend API calls |
| `RECORDING_MODE` | `both` | `both`, `audio`, or `video` |
| `AUDIO_FORMAT` | `wav` | `wav` or `mp3` |
| `USE_REAL_MICROPHONE` | `false` | `false` = listen-only bot; `true` = bot speaks in Meet |
| `DISABLE_CAMERA` | `true` | Camera off in Meet; needs `npm run setup:assets` |
| `PORT` | `3000` | HTTP port (auto-freed on restart / Ctrl+C) |
| `SHUTDOWN_JOB_WAIT_MS` | `10000` | Max wait on Ctrl+C before forcing port release |
| `JOIN_WAIT_TIME_MINUTES` | `10` | Lobby / admit timeout |
| `MAX_RECORDING_DURATION_MINUTES` | `180` | Safety cap on recording length |
| `CHROME_PATH` | (auto) | Custom Chrome path (optional) |
| `REDIS_CONSUMER_ENABLED` | `false` | Redis queue consumer |

---

## Troubleshooting

| Issue | What to try |
|-------|-------------|
| Port 3000 in use | Stopped automatically on startup; on Ctrl+C port frees within `SHUTDOWN_JOB_WAIT_MS` (default 10s) |
| Guest name field missing | Set `GOOGLE_GUEST_MODE=true`, or use `npm run google:login` with `GOOGLE_GUEST_MODE=false` |
| Config changes ignored | Restart `npm start` after editing `.env` |
| Empty recording file | Ensure filenames are sanitized (Windows `:` in timestamps); use latest code |
| Bot stuck at lobby | Increase `JOIN_WAIT_TIME_MINUTES`; admit the bot in Meet |
| `HEADLESS` has no effect | Restart server; set `HEADLESS=false` to debug visually |
| Audio export fails | Install ffmpeg and ensure `ffmpeg -version` works in a new terminal |
| Want video instead | Set `RECORDING_MODE=video` in `.env` and restart |
| Stuck `.tmp.webm` / `.tmp.mp4` after crash | Run `npm run extract:temp` |
| Beeping in audio file | Set `USE_REAL_MICROPHONE=false`; never use fake device flags |
| No participant audio | `HEADLESS=false`, share tab + enable tab audio in Chrome |
| Bot speaks in meeting | Keep `USE_REAL_MICROPHONE=false` (default) |

---

## Credits

This project is a fork and local-dev extension of **[screenappai/meeting-bot](https://github.com/screenappai/meeting-bot)**.

- **Original authors:** [ScreenApp](https://screenapp.io) / [screenappai](https://github.com/screenappai)
- **Upstream repository:** https://github.com/screenappai/meeting-bot
- **License:** MIT (see [LICENSE](LICENSE) — Copyright (c) 2025 ScreenApp.io)

Local changes in this fork (simple Puppeteer bot, local disk recordings, guest mode, and related configuration) are maintained in [moawizbinyamin/meeting-bot](https://github.com/moawizbinyamin/meeting-bot).

---

## License

MIT — see [LICENSE](LICENSE). Copyright (c) 2025 ScreenApp.io. See [Credits](#credits) for upstream attribution.
