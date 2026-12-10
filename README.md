# MoneyDeck

**Local-first Windows Command Deck, Windows System Suite, Live Telemetry HUD, and Autonomous AI Workbench.**

> Released as **Shareware** by **MoneyMitchStudios**

MoneyDeck is a secured, browser-based workstation command deck engineered to bind strictly to loopback (`127.0.0.1:3000`) or behind a local-only Microsoft IIS HTTPS reverse proxy (`https://moneydeck.local`). Across **17 dedicated modules (`[0]`–`[16]`) in 6 sidebar categories**, it unifies PowerShell 7/WSL2 execution, multi-workspace code editing, live OS hardware telemetry, local Ollama/LM Studio/HuggingFace GGUF orchestration, autonomous PowerShell agent workflows, a dedicated **Windows System Suite** (drivers & software updates, Win10/11 tweaker, `.reg` backup vault, gaming FPS vs. visuals optimizer), Wi-Fi/LAN discovery, Android ADB tooling, and Zero-Trust PC hardening & RDP management.

![MoneyDeck — Money 3D Command Deck](./docs/media/02-money-3d-command-deck.png)

---

## Live Demo Video & Screenshots

### Interactive Tour Video

- **Demo Walkthrough Recording (`.webm`)**: [`docs/media/moneydeck-demo.webm`](./docs/media/moneydeck-demo.webm)

<video src="./docs/media/moneydeck-demo.webm" controls width="100%"></video>

### Screenshot Gallery

#### Encrypted Local Vault Gate (`scrypt`)
![MoneyDeck Local Vault Gate](./docs/media/01-vault-gate.png)

#### `[0]` Money 3D Command Deck — Live Singularity Mesh & Core Matrix
![Money 3D Command Deck](./docs/media/02-money-3d-command-deck.png)

#### `[1]` Terminal & Copilot — PowerShell 7, WSL2 & Multi-AI Copilot
![Terminal & Copilot](./docs/media/03-workbench.png)

#### `[4]` AI Model Studio — Ollama, LM Studio, HuggingFace GGUF Hub & Arena
![AI Model Studio](./docs/media/04-ai-studio.png)

#### `[5]` Autonomous Agent Hub — Tool-Use Loop, Crews, Cited RAG Vault & MCP
![Autonomous Agent Hub](./docs/media/05-agent-hub.png)

#### `[6]` Hardware Telemetry — Real-Time CPU, GPU, RAM, Disk & Net
![Hardware Telemetry](./docs/media/06-resources.png)

#### `[9]` Drivers & Updates — WinGet, `winget.run` v2, WUA COM & Transfer Progress Dock
![Drivers & Updates](./docs/media/07-win-updates.png)

#### `[10]` Windows 10/11 Tweaker — Curated Reversible Tweaks & Auto `.reg` Backups
![Windows 10/11 Tweaker](./docs/media/08-win-tweaker.png)

#### `[11]` Registry & Backups — `.reg` Snapshot Vault, Restore Points & Safe Hygiene
![Registry & Backups](./docs/media/09-win-registry.png)

#### `[12]` Gaming Optimizer — Competitive FPS vs. Visuals, NVIDIA `.nip` & AMD ULPS
![Gaming Optimizer](./docs/media/10-win-gaming.png)

#### `[13]` Wi-Fi & LAN Radar — Live Spectrum Sweep, LAN ARP & TCP Sockets
![Wi-Fi & LAN Radar](./docs/media/11-wifi-radar.png)

#### `[15]` Zero-Trust & Policies — PC Hardening, RDP Manager, Defender ASR & Audit Ledger
![PC Hardening & Zero-Trust](./docs/media/12-pc-hardening.png)

#### `[16]` Host Settings & IIS — AI Failover, Backups & Clean IIS Install ZIP
![Host Settings & IIS](./docs/media/13-settings-iis.png)

---

## Highlights

- **Local-First & Loopback-Locked**: Runs locally on `127.0.0.1` with explicit workspace path boundaries (`WORKSPACE_ROOT`) and zero cloud telemetry.
- **Zero Native C++ Dependencies**: Pure TypeScript/Node.js backend and React 19 frontend—no `node-pty`, `better-sqlite3`, or native build toolchains required.
- **Global Transfer Dock & Inline Progress Bars**: Real-time speed, byte count, ETA, and stage tracking across HuggingFace GGUF model downloads, Ollama pulls, WinGet/driver scans, and registry audits.
- **Dual Visual Themes & Private Mode**: Switch between the **Money Amber Dark HUD** and **Paper White Light** mode, plus one-click **Private Mode** to mask IPs, SSIDs, MACs, device serials, endpoints, and host paths across every screen.
- **Reversible Host Mutations**: Windows 10/11 tweaks, gaming presets, RDP/firewall changes, and registry cleanups automatically export timestamped `.reg` rollback snapshots (`logs/registry-backups/`) with optional System Restore Points (`Checkpoint-Computer`) and 1-click undo.
- **Real Host Telemetry Only**: Reads live Windows/host metrics, WinGet/WUA COM updates, Wi-Fi/LAN scans, Docker/Git state, WSL2/Hyper-V status, and ADB devices directly from your machine—no mocked system data.

---

## Command Deck Modules (`[0]`–`[16]`)

### 1. Command & Workspace
| # | Module | Capabilities |
|---|---|---|
| **0** | **Money 3D Command Deck** | Interactive 3D wireframe singularity mesh, compact HUD toggle, live process & core matrix, aviation radar, and quick launch into any module. |
| **1** | **Terminal & Copilot** | Multi-tab PowerShell 7 / WSL2 terminal with ANSI SGR color rendering, persistent command history, stdout-only copy, auto-scroll lock, and inline multi-AI Copilot. |
| **2** | **Workspace & Editor** | Multi-workspace file explorer, directory bookmarks, content search, inline code editor, side-by-side line diff preview, and file attachment to AI sessions. |
| **3** | **Macros & Automation** | Parameterized reusable PowerShell macros and scheduled background watchdog jobs with execution history. |

### 2. AI & Autonomous Agents
| # | Module | Capabilities |
|---|---|---|
| **4** | **AI Model Studio** | Local Ollama & LM Studio VRAM management, direct **HuggingFace GGUF Hub** search & download with live progress bars, multi-provider chat/Arena (Gemini, OpenAI, Anthropic, OpenRouter, Groq), and Modelfile builder. |
| **5** | **Autonomous Agent Hub** | Multi-step **Autonomous Agent Workflows** with live PowerShell tool-use loop & policy gate, **Deep RAG Knowledge Vault** with PDF/code chunking and source citations, multi-agent crews, and MCP tool probing. |

### 3. Hardware & Infra
| # | Module | Capabilities |
|---|---|---|
| **6** | **Hardware Telemetry** | Live CPU per-core load, GPU/VRAM, RAM, Disk, and Network telemetry with configurable alert thresholds. |
| **7** | **Services, Git & Docker** | Windows Services inspection, listening port inventory, Git repository status, and Docker container stats/Compose controls. |
| **8** | **VMs, WSL2 & Sandbox** | WSL2 distro lifecycle & `.wslconfig` tuner, Hyper-V / VirtualBox management, and Windows Sandbox controls. |

### 4. Windows System Suite
| # | Module | Capabilities |
|---|---|---|
| **9** | **Drivers & Updates** | Scans installed software & updates via `WinGet`, queries live `winget.run` REST API v2 manifests, probes `Microsoft.Update.Session` COM + `Win32_PnPSignedDriver`, and tracks jobs in the Global Transfer Dock. |
| **10** | **Windows 10/11 Tweaker** | Categorized, reversible tweaks curated from `winutil`, `Win11Debloat`, `optimizer`, and `Bloatynosy` (Privacy, Debloat/AI, UI/Explorer, Network, Power) with PowerShell previews, auto `.reg` backups, and 1-click undo. |
| **11** | **Registry & Backups** | Manual & automatic `.reg` snapshot vault, optional System Restore Points (`Checkpoint-Computer`), 1-click `.reg` rollback, and conservative orphan/cache hygiene protecting active COM/CLSID/Fonts trees. |
| **12** | **Gaming Optimizer** | One-click **Competitive Max FPS**, **Enhanced Visuals**, or **Restore OS Defaults** presets tuning HAGS, MPO, MMCSS, Power Plans, GameDVR, NVIDIA (`nvidia-smi`, telemetry strip, `.nip` DRS XML export), and AMD (`EnableUlps`). |

### 5. Network & Mobile
| # | Module | Capabilities |
|---|---|---|
| **13** | **Wi-Fi & LAN Radar** | Live sweeping Wi-Fi spectrum radar, LAN ARP host discovery, Wake-on-LAN, MAC nicknames, and active TCP/UDP socket attribution. |
| **14** | **Android ADB Bridge** | USB/Wi-Fi ADB device control, interactive shell, file browser, APK utilities, and AI-assisted Logcat analysis. |

### 6. Security & Deployment
| # | Module | Capabilities |
|---|---|---|
| **15** | **Zero-Trust & Policies** | **PC Hardening & RDP Manager** (RDP toggle, NLA enforcement, custom TCP port + firewall sync, `qwinsta` session logoff, SMBv1/LLMNR disable, Defender CloudBlock & ASR rules), TOTP 2FA, AI DLP redactor, App Access Matrix, Dry-Run simulator, and SHA-256 Audit Ledger. |
| **16** | **Host Settings & IIS** | API connection routing & failover, backup/restore with inline diff preview, Local Stack Readiness checklist, redacted logs bundle export, and Clean IIS Install ZIP export. |

---

## Security Architecture

- **Vault Gate**: Protected by a locally configured passphrase (`scrypt`). Sessions default to **RAM-only** in the browser; an optional `HttpOnly` refresh cookie can be enabled in **`[15] Zero-Trust & Policies`** with strict `Origin`/`Host` and `X-Requested-With` CSRF validation.
- **Command Policy Engine**: Enforces workspace confinement, safe read-only defaults when `ALLOW_LOCAL_POWERSHELL=false`, customizable allow/denylists, and dry-run policy simulation.
- **Automatic Registry Guardrails**: Every tweak, gaming preset, or PC hardening action creates a pre-change `.reg` backup before mutating the host and exposes the exact PowerShell script prior to or after execution.
- **Tamper-Evident Audit Ledger**: Every privileged action is hash-chained (SHA-256) and rotated into monthly `logs/audit-YYYY-MM.jsonl` archives for verification and export.
- **Server-Side Secrets Only**: API keys live solely in your local `.env` file and are never exposed to the browser bundle.

---

## Quick Start

### Prerequisites

- **Node.js 22 LTS** (or newer)
- **Windows 10/11** with **PowerShell 7 (`pwsh`)** recommended for full Windows System Suite, IIS, Hyper-V/WSL2, RDP hardening, and Wi-Fi radar integrations (workspace, AI studio, and preview probes also run on Linux/macOS)
- Optional local integrations: **Ollama** / **LM Studio**, **WinGet**, **Docker Desktop**, **Android Platform Tools (`adb`)**, **Git**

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
| `ALLOW_LOCAL_POWERSHELL` | `false` | Set to `true` **only** on your private local PC to enable full PowerShell execution and live Windows System Suite / PC Hardening mutations beyond safe read-only checks. |
| `LOCAL_ACCESS_PASSCODE` | *(empty)* | Optional fixed vault passphrase. Leave empty to set one interactively on first launch. |
| `GEMINI_API_KEY` | — | Server-side API key for Gemini models. |
| `GEMINI_MODEL` | *(default)* | Optional Gemini model override. |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `OPENROUTER_API_KEY` / `GROQ_API_KEY` / `CUSTOM_LLM_API_KEY` | — | Optional server-side keys referenced by environment variable name in **Host Settings & IIS** / **AI Model Studio**. |

---

## Local Windows PC + Microsoft IIS Deployment

MoneyDeck includes a full local Windows + Microsoft IIS (URL Rewrite 2.1 + ARR 3.0 + NSSM Windows Service + trusted loopback HTTPS) deployment guide and automated PowerShell scripts:

- See [`MONEYDECK-IIS-LOCAL-SETUP.md`](./MONEYDECK-IIS-LOCAL-SETUP.md) for the step-by-step installation and upgrade manual.
- Or export a clean, secret-free installation package directly from **`[16] Host Settings & IIS` → `IIS Setup, Readiness & Clean ZIP`**.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons, Motion
- **Backend**: Node.js, Express, Server-Sent Events (SSE), `@google/genai`
- **Testing**: Node built-in test runner (`node:test`) with `tsx`

---

## License (Shareware)

This project is distributed under the **MoneyDeck Shareware License** — see [`LICENSE`](./LICENSE) for full terms:

- **Personal & Evaluation Use**: Free for personal, non-commercial use on a single local workstation, or for up to **30 days of evaluation** in a business or multi-workstation environment.
- **Commercial / Multi-Seat Use**: Requires a registered commercial license from **MoneyMitchStudios**.
- **Redistribution**: Unmodified non-commercial sharing is permitted only with all copyright notices and `LICENSE` kept intact; bundling, rebranding, or commercial resale without written consent is prohibited.

**Released by MoneyMitchStudios.**
