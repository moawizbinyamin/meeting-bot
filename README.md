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

Edit `.env`. Minimal local setup:

```env
SIMPLE_BOT=true
HEADLESS=true
GOOGLE_GUEST_MODE=true
UPLOADER_TYPE=local
LOCAL_RECORDINGS_DIR=./recordings
SKIP_BACKEND_STATUS=true
GOOGLE_PROFILE_DIR=./.puppeteer-profile
REDIS_CONSUMER_ENABLED=false
PORT=3000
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
| `USE_REAL_MICROPHONE` | `true` — your PC mic in Meet (not Chrome's fake beep) |
| `DISABLE_CAMERA` | `true` — camera off; uses `assets/fake-camera.y4m` if present (`npm run setup:assets`) |

**Recording:** screen video + **tab meeting audio** (what you hear). Your real mic is for speaking in Meet only. Requires [ffmpeg](https://ffmpeg.org/download.html) and `HEADLESS=false`. When Chrome asks to share, pick **this tab** and enable **tab audio**.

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

Successful join returns **202 Accepted**; the bot runs in the background until the recording ends or times out.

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

Copy `.env.example` for all options. Common settings:

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | HTTP port |
| `MAX_RECORDING_DURATION_MINUTES` | `180` | Max recording length |
| `JOIN_WAIT_TIME_MINUTES` | `10` | Lobby / admit wait timeout |
| `CHROME_PATH` | (auto) | Path to Chrome executable if not on PATH |
| `LOCAL_RECORDINGS_DIR` | `./recordings` | Output folder for local uploads |
| `RECORDING_MODE` | `both` | `both`, `audio`, or `video` |
| `AUDIO_FORMAT` | `wav` | `wav` or `mp3` for the audio file |

---

## Troubleshooting

| Issue | What to try |
|-------|-------------|
| Port 3000 in use | Stop the other process or set `PORT=3001` in `.env` |
| Guest name field missing | Set `GOOGLE_GUEST_MODE=true`, or use `npm run google:login` with `GOOGLE_GUEST_MODE=false` |
| Config changes ignored | Restart `npm start` after editing `.env` |
| Empty recording file | Ensure filenames are sanitized (Windows `:` in timestamps); use latest code |
| Bot stuck at lobby | Increase `JOIN_WAIT_TIME_MINUTES`; admit the bot in Meet |
| `HEADLESS` has no effect | Restart server; set `HEADLESS=false` to debug visually |
| Audio export fails | Install ffmpeg and ensure `ffmpeg -version` works in a new terminal |
| Want video instead | Set `RECORDING_MODE=video` in `.env` and restart |
| Stuck `.tmp.mp4` after meeting ended | Run `npm run extract:temp` — bot now stops when the meeting ends |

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
