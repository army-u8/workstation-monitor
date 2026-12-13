# workstation-monitor

[中文文档](./README.zh-CN.md) · macOS-only local workstation dashboard

> A self-hosted, single-binary dashboard for monitoring and operating your macOS workstation — real-time network, processes, disks, power, and a toolbox of one-click DevOps actions.

[![Rust](https://img.shields.io/badge/rust-2021-orange)](https://www.rust-lang.org/)
[![Axum](https://img.shields.io/badge/web-Axum%200.7-9cf)](https://github.com/tokio-rs/axum)
[![SolidJS](https://img.shields.io/badge/frontend-SolidJS%20%2B%20Tailwind-violet)](https://www.solidjs.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

---

## Features

- **Network Observatory** — per-interface throughput (en0/utun/lo0), listening ports & active connections, service latency matrix, and live packet sniffing (TCP/UDP/DNS/TLS/ICMP/ARP).
- **Process Cockpit** — top processes by CPU/memory, detailed metrics, and safe one-click kill with confirmation.
- **Disks & Power** — APFS volume usage and battery/power-state monitoring.
- **DevOps Toolkit** — runtime version probes (Node/Rust/Go/Python/Git/Docker/Homebrew), flush DNS cache, release a port, and ping diagnostics.
- **Extras** — Git project radar, hosts file manager, system cleaner, Obsidian vault browser, and speed test.
- **Activity & Audit** — a persistent, correlated timeline for service events, action requests, confirmations, and results.
- **Global Command Palette** — press `⌘K` anywhere to search typed workstation actions, with risk labels and one-time confirmation for guarded operations.
- **Single binary** — the SolidJS frontend is embedded into the Rust binary via `rust-embed`; no separate static server needed.

---

## Requirements

| Component | Version |
| --- | --- |
| macOS | 11+ (Apple Silicon or Intel) |
| Rust | 1.75+ (edition 2021) |
| Bun | 1.3+ (for frontend install/dev/build/test) |
| Xcode Command Line Tools | required (`pcap` build) |

> **Packet sniffing** uses native `libpcap` (`/dev/bpf`). A `sudo` launch opens the capture device and then immediately drops back to the invoking user before starting the HTTP server. Without `sudo`, the sniffer degrades gracefully.

---

## Quick Start (Instant Launch via NPX)

Run directly with zero install:

```bash
# Launch dashboard and auto-open browser at http://localhost:9527
npx vibedesk
```

Or install globally via npm or curl:

```bash
# Global install via npm
npm install -g vibedesk
vibedesk

# Or one-line curl install
curl -fsSL https://raw.githubusercontent.com/army-u8/workstation-monitor/main/scripts/install.sh | bash
```

### CLI Command Options

```bash
vibedesk                     # Start server on default port 9527
vibedesk -p 9999 --no-open   # Start on custom port without opening browser
vibedesk status              # Check if daemon is active, print PID and uptime
vibedesk stop                # Stop running VibeDesk server daemon
vibedesk open                # Open active dashboard in default web browser
vibedesk --help              # View full CLI help
```

---

## Desktop App Download (.app)

For users who prefer a double-clickable macOS desktop application:

1. Go to **[Releases](https://github.com/army-u8/workstation-monitor/releases)** and download `Workstation_Monitor_VERSION_aarch64.app.zip` (Apple Silicon) or `Workstation_Monitor_VERSION_x64.app.zip` (Intel).
2. Unzip and drag **Workstation Monitor** into your `Applications` folder.
3. Double-click it. Your browser opens automatically to **http://localhost:9527**.

> macOS may show *"Workstation Monitor cannot be opened because the developer cannot be verified."* This is normal for an unsigned app. See [Bypassing Gatekeeper](#bypassing-gatekeeper) below.

---

## Installation (build from source)

> The frontend is now built **automatically at compile time** by `build.rs`, using Bun to run Vite, so a single `cargo build` is enough — no separate frontend build step is required anymore.

```bash
git clone git@github.com:army-u8/workstation-monitor.git
cd workstation-monitor

# Builds the frontend (via build.rs) and embeds it into the binary
cargo build --release
```

To skip the automatic frontend build (e.g. you already ran it), set `SKIP_FRONTEND_BUILD=1`.

### Build troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `cargo: command not found` | rustup may have installed the toolchain outside `~/.cargo/bin`. Locate it with `rustup which cargo` and add it to PATH, e.g. `export PATH="$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/bin:$PATH"`. |
| `[7] Couldn't connect to server` / `failed to download config.json` | macOS curl automatically picks up the system HTTP proxy; if that proxy is down, cargo cannot reach the crates.io index. Bypass it with `export no_proxy='*' NO_PROXY='*'` (plus `unset http_proxy https_proxy all_proxy` if needed). |
| `frontend/node_modules` missing, `tsc` not found | Frontend dependencies must be installed once: `bun install --cwd frontend`. |

The full pre-commit verification (any failure blocks the commit):

```bash
bun --cwd frontend run lint     # ESLint + bilingual i18n sync and hardcoded-copy checks
bun --cwd frontend run test     # frontend regression tests
bun --cwd frontend run build    # tsc -b && vite build
cargo test --offline            # Rust unit tests
cargo build --release --offline # production build
```

---

## Usage

### Run the server (default port 9527)

```bash
cargo run --release
# or a custom port
cargo run --release -- 9999
# or via env
PORT=9000 cargo run --release
```

Open **http://localhost:9527**.

### Frontend dev mode (Vite, port 9529)

```bash
cd frontend
bun install --frozen-lockfile
bun run dev
```

Open **http://localhost:9529** — Vite proxies `/api` and `/ws` to the backend on `9527`.

Set `VITE_BACKEND_PORT` when the backend uses a custom port, for example
`VITE_BACKEND_PORT=9999 bun run dev`.

---

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `9527` | HTTP/WebSocket listen port. Also overridable by the first CLI arg (`cargo run -- 9999`). |
| `RUST_LOG` | `workstation_monitor=info,tower_http=warn` | Tracing filter (e.g. `RUST_LOG=debug`). |
| `WORKSTATION_DATA_DIR` | `~/Library/Application Support/VibeDesk` | Directory containing the persistent control database `vibedesk.db`. |
| `WORKSTATION_EVENT_RETENTION_DAYS` | `30` | Activity retention in days, clamped to `1..=365`; expired events are pruned at startup and every 24 hours. |

### Workstation control safety

The Activity page and `⌘K` palette share one local control plane. Safe actions execute immediately after typed parameter validation. Guarded actions return a short-lived, single-use confirmation challenge bound to the request, action, and parameters; administrator actions never escalate privileges automatically. Confirmation tokens and raw secrets are never rendered in Activity.

Events and action results are stored in `vibedesk.db`. If the configured database cannot be opened or written, monitoring continues with a bounded in-memory timeline and the Activity page displays a degraded-storage notice. Events retained only in memory do not survive a restart.

---

## API

All endpoints return JSON. A WebSocket feed is available at `/ws`.

### Query

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/api/status` | CPU, memory, uptime, sniffer state |
| GET | `/api/traffic` | Network interface traffic |
| GET | `/api/sockets` | Listening ports & active connections |
| GET | `/api/latency` | Service latency probes |
| GET | `/api/processes` | Process list |
| GET | `/api/disks` | Disk volumes |
| GET | `/api/battery` | Battery / power state |
| GET | `/api/dev-tools` | Detected runtimes |
| GET | `/api/system/machine-info` | Hardware & OS summary |
| GET | `/api/system/env-vars` | Environment variables, $PATH entries & masked API keys |
| GET | `/api/system/shell-inventory` | Shell audit: env vars, $PATH topology, command index & graded findings |
| GET | `/api/ai/agents` | Local AI coding agent probe |
| GET | `/api/ai/token-usage/summary` | Token usage & estimated cost per agent |
| GET | `/api/tools/ollama/status` | Loaded Ollama models & VRAM usage |
| GET | `/api/services/web-artifacts` | Detected local web services & build artifacts |
| GET | `/api/projects/snapshots` | Git snapshot list |
| GET | `/api/cleaner/scan` | Scannable cache items |
| GET | `/api/git/projects` | Local Git projects |
| GET | `/api/git/account` | Git/GitHub identity |
| GET | `/api/hosts/get` | Hosts file entries |
| GET | `/api/obsidian/vault` | Obsidian vault summary |
| GET | `/api/obsidian/note?path=` | Note content |
| GET | `/api/control/events` | Persistent Activity timeline with filters and cursor pagination |
| GET | `/api/control/actions` | Typed workstation action catalog |
| GET | `/api/control/actions/:request_id` | Result for an idempotent action request |

### Actions (POST)

| Endpoint | Body | Description |
| --- | --- | --- |
| `/api/cleaner/clean` | `{ "id": "..." }` | Clean a cache item |
| `/api/tools/speedtest` | — | Run speed test |
| `/api/tools/open-app` | `{ "path": "...", "app": "code" \| "cursor" \| "terminal" \| ... }` | Open a path in an app |
| `/api/obsidian/search` | `{ "query": "..." }` | Search vault |
| `/api/obsidian/quick-capture` | `{ "content": "..." }` | Append a quick note |
| `/api/obsidian/open` | `{ "file_path": "...", "target_app": "..." }` | Open a note |
| `/api/process/kill` | `{ "pid": 1234 }` | Kill a process |
| `/api/port/kill` | `{ "port": 3000 }` | Kill process on a port |
| `/api/tools/flush-dns` | — | Flush macOS DNS cache |
| `/api/tools/ping` | `{ "host": "...", "count": 4 }` | Ping / TCP RTT probe |
| `/api/control/actions/execute` | Typed `ActionRequest` | Execute or confirm an idempotent control action |
| `/api/system/shell-inventory/report` | — (`?locale=zh\|en`) | Render a searchable standalone HTML audit report into `~/Downloads` and return its path |

---

## Project Structure

```
workstation-monitor/
├── src/                  # Rust backend (Axum server + collectors)
│   ├── main.rs           # Entry point, background collectors, server bootstrap
│   ├── control/          # Events, SQLite audit repository, policy, and action registry
│   ├── server/           # Router, WebSocket, embedded frontend assets
│   ├── collectors/       # traffic, sockets, latency, processes, disks, battery, dev-tools, sniffer, git, hosts, obsidian, cleaner, shell audit, AI tokens
│   └── types.rs          # Shared data models
├── frontend/            # SolidJS + Tailwind v4 + Vite frontend
│   └── src/components/   # UI components & views (incl. ShellAuditView cockpit)
├── bin/                  # npx / CLI launcher
├── docs/                 # PRD and product roadmap
├── build.rs              # Builds and embeds the frontend at compile time
└── Cargo.toml
```

---

## Roadmap

- [ ] Linux/Windows support
- [ ] Config file (`config.toml`)
- [ ] Auth / token for remote access
- [ ] Historical metrics & charts export

---

## Packaging & Release

The app is distributed as a signed-less `.app` bundle built with [`cargo-bundle`](https://github.com/burtonqin/cargo-bundle):

```bash
# One-time install of the bundler
cargo install cargo-bundle

# Build release binary (frontend auto-built by build.rs) and package the .app
cargo bundle --release
```

The result lands at `target/release/bundle/osx/Workstation Monitor.app`. Zip it and upload to a GitHub Release so users can follow [Quick Start](#quick-start-no-build-needed).

The app icon (`assets/icon.icns`) is generated from `assets/AppIcon-1024.png` via `scripts/gen_icon.py` + `iconutil`.

---

## Bypassing Gatekeeper

The distributed `.app` is **not code-signed or notarized** (no Apple Developer certificate). On first launch macOS blocks it. To open it:

**Option A — right-click**
1. Right-click **Workstation Monitor** in Applications.
2. Choose **Open**.
3. Click **Open** again in the confirmation dialog. (Needed only once.)

**Option B — System Settings**
1. Try to open it; when blocked, go to **System Settings → Privacy & Security**.
2. Find the *"Workstation Monitor was blocked"* message and click **Open Anyway**.

**Option C — Terminal** (if you downloaded the zip directly)
```bash
xattr -cr /Applications/Workstation\ Monitor.app
```
Then double-click to open.

> A `sudo` launch enables the deep packet sniffer (`/dev/bpf`), then drops root privileges before exposing the dashboard. Direct root launches without a non-root `SUDO_UID`/`SUDO_GID` are refused. Without `sudo`, the app still works fully, just without raw packet capture.

---

## 🚀 Future Roadmap & Product Spec

For the transformation into a dedicated **Vibe Coding & AI Creator Workbench (VibeDesk)**, please check:
- 📖 **[VibeDesk PRD v1.0 (docs/VIBEDESK_PRD.md)](docs/VIBEDESK_PRD.md)**
- 🗺️ **[Vibe Studio Roadmap (docs/VIBE_STUDIO_ROADMAP.md)](docs/VIBE_STUDIO_ROADMAP.md)**

---

## License

Licensed under the [MIT License](LICENSE). Copyright (c) 2026 army-u8.
