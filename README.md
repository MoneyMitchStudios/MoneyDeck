# MoneyDeck

**Local-first Windows Command Deck, Live Telemetry HUD, and Multi-Provider AI Workbench.**

> Released by **MoneyMitchStudios**

MoneyDeck is a secured, browser-based local workstation deck designed to run strictly on loopback (`127.0.0.1:3000`) or behind a local-only Microsoft IIS HTTPS reverse proxy (`https://moneydeck.local`). It unifies PowerShell/WSL2 execution, multi-workspace code editing, hardware telemetry, Wi-Fi/LAN discovery, Android ADB tooling, virtualization management, Zero-Trust security controls, and local/cloud AI orchestration in one zero-native-dependency Node.js + React application.

![MoneyDeck Feldman 3D HUD](./docs/media/02-feldman-3d-hud.png)

---

## Live Demo Video & Screenshots

### Interactive Tour Video

- **Demo Walkthrough Recording (`.webm`)**: [`docs/media/moneydeck-demo.webm`](./docs/media/moneydeck-demo.webm)

<video src="./docs/media/moneydeck-demo.webm" controls width="100%"></video>

### Screenshot Gallery

#### Encrypted Local Vault Gate
![MoneyDeck Local Vault Gate](./docs/media/01-vault-gate.png)

#### `[0]` Feldman 3D HUD — Live Singularity Mesh & Core Matrix
![Feldman 3D HUD](./docs/media/02-feldman-3d-hud.png)

#### `[1]` PowerShell & WSL2 Workbench + AI Copilot
![Workbench & AI Copilot](./docs/media/03-workbench.png)

#### `[4]` AI Studio & Local Ollama / LM Studio VRAM Manager
![AI Studio & Models](./docs/media/07-ai-studio.png)

#### `[5]` Agent Hub — Multi-Agent Crews, Workspace RAG & MCP Tools
![Agent Hub](./docs/media/08-agent-hub.png)

#### `[6]` Live System Resources & Hardware Headroom
![System Resources](./docs/media/09-resources.png)

#### `[10]` Wi-Fi Spectrum Radar, LAN Discovery & Socket Attribution
![Wi-Fi & LAN Radar](./docs/media/04-wifi-radar.png)

#### `[11]` Zero-Trust Fortress, AI DLP Redactor & JIT Elevation
![Zero-Trust & DLP](./docs/media/05-zero-trust.png)

#### `[12]` App Access Matrix, Dry-Run Policy Simulator & SHA-256 Audit Ledger
![Policies & Audit](./docs/media/10-policies-audit.png)

#### `[13]` Multi-Provider API Routing, Local Stack Readiness & Clean IIS ZIP
![Settings & IIS](./docs/media/06-settings-iis.png)

---

## Highlights

- **Local-First & Loopback-Locked**: Runs locally on `127.0.0.1` with explicit workspace path boundaries (`WORKSPACE_ROOT`) and zero cloud telemetry.
- **Zero Native C++ Dependencies**: Pure TypeScript/Node.js backend and React 19 frontend—no `node-pty`, `better-sqlite3`, or native build toolchains required.
- **Dual Visual Themes & Private Mode**: Switch between the **Feldman Dark Amber** tactical deck and **Paper White Light** mode, plus one-click **Private Mode** to mask IPs, SSIDs, MACs, device serials, endpoints, and host paths on screen.
- **Real Host Telemetry Only**: Reads live Windows/host metrics, Wi-Fi/LAN scans, Docker/Git state, WSL2/Hyper-V status, and ADB devices directly from your machine—no mocked system data.

---

## Command Deck Modules (`[0]`–`[13]`)

| # | Module | Capabilities |
|---|---|---|
| **0** | **Feldman 3D HUD** | Interactive 3D wireframe telemetry mesh, compact HUD toggle, live system sparklines, and quick launch into any module. |
| **1** | **Workbench** | Multi-tab PowerShell / WSL2 terminal with ANSI SGR color rendering, persistent command history, output search/filter, stdout-only copy, auto-scroll lock, and inline AI Copilot. |
| **2** | **Files & Editor** | Multi-workspace explorer, directory bookmarks, content search, inline code editor, side-by-side line diff preview, and file attachment to AI sessions. |
| **3** | **Macros & Watchdogs** | Parameterized reusable PowerShell macros and scheduled background watchdog jobs with execution history. |
| **4** | **AI Studio & Models** | Multi-provider chat & Arena comparison across Gemini, local Ollama (with VRAM & Modelfile controls), OpenAI, Anthropic, OpenRouter, Groq, or custom OpenAI-compatible endpoints. |
| **5** | **Agent Hub** | Configurable AI agents, multi-stage crews with live streaming progress, local RAG context, MCP tool discovery, and trace inspection. |
| **6** | **Resources** | Live CPU, GPU, RAM, Disk, and Network telemetry with configurable alert thresholds. |
| **7** | **Services & Docker** | Windows Services inspection, listening port inventory, Git repository status, and Docker container stats/controls. |
| **8** | **VMs, WSL2 & Sandbox** | WSL2 distro lifecycle & `.wslconfig` inspection, Hyper-V / VirtualBox management, and Windows Sandbox controls. |
| **9** | **Android ADB & AI** | USB/Wi-Fi ADB device control, shell access, file browsing, APK utilities, and AI-assisted Logcat analysis. |
| **10** | **Wi-Fi & LAN Radar** | Live Wi-Fi spectrum/signal radar, local network host discovery, and active TCP/UDP socket table. |
| **11** | **Zero-Trust & DLP** | TOTP 2FA, AI Data Loss Prevention (DLP) redaction, scheduled File Integrity Monitoring (FIM), JIT elevation, host posture checks, and opt-in refresh session cookie toggle. |
| **12** | **Policies & Audit** | Granular per-app access matrix, custom command allow/denylists, Dry-Run policy & exfiltration simulator, and the authoritative SHA-256 hash-chained Audit Ledger with monthly `.jsonl` archives. |
| **13** | **Settings & IIS** | API connection routing & failover, backup/restore with inline diff preview, Local Stack Readiness checklist, redacted logs bundle export, and Clean IIS Install ZIP export. |

---

## Security Architecture

- **Vault Gate**: Protected by a locally configured passphrase (`scrypt`). Sessions default to **RAM-only** in the browser; an optional `HttpOnly` refresh cookie can be enabled in `[11] Zero-Trust & DLP` with strict `Origin`/`Host` and `X-Requested-With` CSRF validation.
- **Command Policy Engine**: Enforces workspace confinement, safe read-only defaults when `ALLOW_LOCAL_POWERSHELL=false`, customizable allow/denylists, and dry-run policy simulation.
- **Tamper-Evident Audit Ledger**: Every privileged action is hash-chained (SHA-256) and rotated into monthly `logs/audit-YYYY-MM.jsonl` archives for verification and export.
- **Server-Side Secrets Only**: API keys live solely in your local `.env` file and are never exposed to the browser bundle.

---

## Quick Start

### Prerequisites

- **Node.js 22 LTS** (or newer)
- **Windows 10/11** with **PowerShell 7 (`pwsh`)** recommended for full host, IIS, Hyper-V/WSL2, and Wi-Fi radar integrations (basic workspace & AI features also run on Linux/macOS)
- Optional local integrations: **Ollama**, **Docker Desktop**, **Android Platform Tools (`adb`)**, **Git**

### Install & Run Locally

```bash
# 1. Clone the repository
git clone https://github.com/MoneyMitchStudios/MoneyDeck.git
cd MoneyDeck

# 2. Install dependencies
npm install

# 3. Create your local environment file
cp .env.example .env
# Edit .env with your GEMINI_API_KEY, WORKSPACE_ROOT, and optional provider keys

# 4. Start the development server (http://127.0.0.1:3000)
npm run dev
```

### Production Build & Verification

```bash
# Type-check
npm run lint

# Build frontend assets
npm run build

# Run server (serves built dist/ + API on HOST:PORT)
npm start

# Run automated unit tests
npx tsx --test src/server/*.test.ts src/lib/*.test.ts
```

---

## Environment Variables

Copy `.env.example` to `.env` and configure as needed (never commit `.env`):

| Variable | Default | Description |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address (keep on loopback for local-only security). |
| `PORT` | `3000` | HTTP server port. |
| `WORKSPACE_ROOT` | `X:\MD-Workspace` | Root directory boundary for workspace file & command operations. |
| `ALLOW_LOCAL_POWERSHELL` | `false` | Set to `true` **only** on your private local PC to enable full PowerShell execution beyond the read-only allowlist. |
| `LOCAL_ACCESS_PASSCODE` | *(empty)* | Optional fixed vault passphrase. Leave empty to set one interactively on first launch. |
| `GEMINI_API_KEY` | — | Server-side API key for Gemini models. |
| `GEMINI_MODEL` | *(default)* | Optional Gemini model override. |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `OPENROUTER_API_KEY` / `GROQ_API_KEY` / `CUSTOM_LLM_API_KEY` | — | Optional server-side keys referenced by environment variable name in **Settings > API Connections**. |

---

## Local Windows PC + Microsoft IIS Deployment

MoneyDeck includes a full local Windows + Microsoft IIS (URL Rewrite 2.1 + ARR 3.0 + NSSM Windows Service + trusted loopback HTTPS) deployment guide and automated PowerShell scripts:

- See [`MONEYDECK-IIS-LOCAL-SETUP.md`](./MONEYDECK-IIS-LOCAL-SETUP.md) for the step-by-step installation and upgrade manual.
- Or export a clean, secret-free installation package directly from **`[13] Settings & IIS` → `IIS Setup, Readiness & Clean ZIP`**.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons, Motion
- **Backend**: Node.js, Express, Server-Sent Events (SSE), `@google/genai`
- **Testing**: Node built-in test runner (`node:test`) with `tsx`

---

## License

This project is licensed under the **MIT License** — see the [`LICENSE`](./LICENSE) file for details.

**Released by MoneyMitchStudios.**
