# DataPilot AI

**Conversational BI Workspace for uploading CSV and Excel datasets, running calculation-verified AI analysis, exploring interactive charts, and exporting executive reports.**

![React](https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.11_%2B_FastAPI-3776AB?style=flat-square&logo=python&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-SCRAM--SHA--256_%2F_psycopg-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Gemini](https://img.shields.io/badge/AI-Gemini_%26_OpenAI-4F46E5?style=flat-square&logo=googlegemini&logoColor=white)
![License](https://img.shields.io/badge/License-Private-64748B?style=flat-square)

---

## Table of Contents

- [Overview](#overview)
- [Screenshots](#screenshots)
- [Features](#features)
- [How the AI Analysis Works](#how-the-ai-analysis-works)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Installation and Setup](#installation-and-setup)
- [Environment Variables](#environment-variables)
- [Database](#database)
- [Authentication](#authentication)
- [API Reference](#api-reference)
- [Testing](#testing)
- [Deployment](#deployment)
- [Security](#security)
- [Troubleshooting](#troubleshooting)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)
- [Author and Contact](#author-and-contact)

---

## Overview

DataPilot AI is a full-stack business intelligence workspace built for analysts, operators, and business teams who work with spreadsheets but do not want to write SQL or Python scripts for every ad-hoc question. Users upload CSV, TSV, or Excel workbooks, inspect schema quality and distributions, and ask questions in plain English to receive structured answers paired with interactive charts.

Instead of letting a language model guess numbers, DataPilot AI uses Gemini (or optional OpenAI models) to map each question to an allow-listed analytical plan and generate narrative commentary while deterministic **Python 3.11** code (`backend/analysis_engine.py`) executes every aggregation and reconciles totals against real dataset columns. All server APIs, authentication, PostgreSQL persistence, email verification, and AI orchestration run on Python (`backend/server.py`, plus a standalone **FastAPI + Pandas** entrypoint in `backend/main.py`). Teams can explore results visually, revisit past sessions in Analysis History, and export executive reports as vector PDF, Markdown, or JSON files.

---

## Screenshots

Placeholder screenshot targets for the seven workspace views (add the PNG files under `docs/screenshots/` to populate the gallery):

| Page | Route Hash | Screenshot Path | Status |
| :--- | :--- | :--- | :--- |
| Overview | `#/overview` | `docs/screenshots/overview.png` | Placeholder |
| Data Workspace | `#/data-workspace` | `docs/screenshots/data-workspace.png` | Placeholder |
| AI Analyst | `#/ai-analyst` | `docs/screenshots/ai-analyst.png` | Placeholder |
| Visualizations | `#/visualizations` | `docs/screenshots/visualizations.png` | Placeholder |
| Reports | `#/reports` | `docs/screenshots/reports.png` | Placeholder |
| Analysis History | `#/analysis-history` | `docs/screenshots/analysis-history.png` | Placeholder |
| Settings | `#/settings` | `docs/screenshots/settings.png` | Placeholder |

---

## Features

### Overview

- Active dataset summary banner showing dataset filename and sample vs. uploaded badge.
- Four live workspace KPI cards (**Dataset Rows**, **Schema Columns**, **Analyses Run**, **Charts Generated**) computed from the active dataset and session history.
- Primary metric trend chart (with period-over-period delta when time periods are available) and top-category bar chart with currency formatting.
- **Dataset Overview** card displaying file metadata, dimensions, null/duplicate quality checks (`Healthy` or `Review`), and dynamic AI engine connection status.
- **Recent Analysis Activity** feed with `Verified`, `Failed`, `Pending`, or `Sample` badges and historical dataset context.
- **Quick Actions** shortcuts to upload datasets, open AI Analyst, or view reports.

### Data Workspace

- Drag-and-drop and file-picker uploads for `.csv`, `.tsv`, `.xlsx`, and `.xls` files (up to 50 MB).
- Client-side file validation: binary null-byte detection, UTF-8 encoding checks, BOM removal, blank/duplicate header normalization, and filename sanitization.
- Automatic schema profiling (`NUM`, `CAT`, `DATE`, `TEXT`), missing-cell percentages, duplicate row detection, and numeric min/max/mean/median statistics.
- Built-in sample datasets (`al-noor-mart-sales.csv` and `q4-electronics.xlsx`) alongside user-uploaded datasets.
- Searchable, column-sortable, paginated data preview table with column expansion toggle.

### AI Analyst

- Natural-language conversational interface bound to the active dataset schema and up to 2,000 indexed rows.
- Model switcher supporting Gemini (`gemini-helium`, `gemini-3.5-flash-lite`, `gemini-4-hydrogen`) and optional OpenAI (`gpt-4.1-mini`, `gpt-4.1`, `gpt-4o-mini`) models.
- Clickable schema column chips and dynamically generated dataset-aware prompt suggestions.
- Structured analyst response cards with KPI callouts, ranked items, verified takeaways, primary and secondary Recharts visualizations, and chart selection rationale (`Why this chart`).
- Expandable **Agent Pipeline & Tool Trace** panel showing timing and output for each execution stage.
- Safe refusal (`Unsupported Request`) when a prompt asks for external facts, missing columns, or multi-part unsupported queries.

### Visualizations

- Interactive multi-chart gallery built dynamically from the active dataset.
- Filter controls by chart type (`all`, `bar`, `line`, `donut`, `scatter`, `histogram`), date range (`Last 12 Months`, `Q4 2026`, `Q3 2026`), and primary numeric metric.
- Configurable X/Y axis columns for scatter plots and target column selector for histograms.
- Fullscreen chart inspection modal and chart exports in **PNG**, **SVG**, and **CSV** formats.

### Reports

- Report catalog with keyword search, dataset filter, status filter, and an empty-state preview toggle.
- AI-powered report builder (`POST /api/reports/generate`) with automatic deterministic fallback (`buildComputedSnapshotReport`) when an AI provider key is unavailable.
- In-app report preview modal including executive summary, highlights, findings, recommendations, embedded charts, and verified AI Analyst sessions.
- One-click export to vector **PDF** (generated client-side via `jsPDF` with vector bar/trend charts, KPI summary, and schema table), **Markdown** (`.md`), and **JSON** (`.json`).

### Analysis History

- Chronological history of AI Analyst conversations with search across questions, datasets, and summaries.
- Filter controls by date window (`all`, `today`, `7d`, `30d`), status (`Completed`, `Cached`), and dataset name.
- Verification status badges (`Sample`, `Verified`, `Partial`, `Completed`, `Cached`), detail preview modal, one-click reload into AI Analyst, individual deletion, bulk clear, and JSON export.

### Settings

- Server-managed AI provider status indicators (`GEMINI_API_KEY` and `OPENAI_API_KEY`), active model selector, health recheck button, and live model ping verification (`POST /api/ai/verify`).
- Workspace theme switcher (**Dark** / **Light**) and analysis completion notification toggle.
- Account sync card supporting Firebase Google Sign-In as well as username/email + password sign-in and registration.
- Application metadata panel showing the active `VITE_API_BASE_URL`, active model ID, runtime version, and health latency.

---

## How the AI Analysis Works

DataPilot AI separates **planning and explanation** from **numerical execution**:

1. **Question and Dataset Context**: The browser sends the user's question, active dataset name, inferred column schema, and up to 2,000 dataset rows to `POST /api/analyze`.
2. **Data Profiler**: The server validates the incoming rows and schema columns (up to 60 columns) and records a `Data Profiler` trace entry.
3. **Planner**: The selected AI model (Gemini via `backend/ai_client.py` or OpenAI via the Chat Completions JSON API) maps the question to **one** allow-listed operation (`group_sum`, `group_avg`, `group_count`, `top_n`, `bottom_n`, `time_trend`, `margin_by_group`, `summary_totals`, `histogram`, or `scatter`) using exact column names—or returns `supported: false` if the question cannot be answered from the schema.
4. **Deterministic Python Calculation**: `backend/server.py` executes `execute_analysis_plan` in `backend/analysis_engine.py` (Python 3.11) over the validated dataset rows. No LLM-generated code is ever evaluated, and summing ID-like columns (`id`, `*_id`, `code`, `zip`, etc.) is rejected.
5. **Chart Tool & Verifier**: The Python engine selects an appropriate chart type with a written rationale and runs `verify_analysis_result` to confirm every column exists, row counts reconcile, and totals match (`Verified`, `Partial`, or `Unsupported`).
6. **Grounded Explanation**: A second AI call (`Narrator`) writes a concise summary and bullet insights strictly from the verified calculation JSON without altering any numeric values. If narration times out or fails, the deterministic summary remains intact.

```mermaid
flowchart TD
    Q[User Question + Dataset Schema & Rows] --> P[Data Profiler: Validate Columns & Rows]
    P --> PL[Planner LLM: Select Allow-Listed Operation]
    PL -->|supported = false| U[Safe Refusal: Unsupported Request]
    PL -->|supported = true| EX[Analysis Tool: Deterministic Python 3.11 Execution]
    EX --> CH[Chart Tool: Build Chart Spec & Rationale]
    CH --> VR[Verifier: Check Columns, Rows & Totals]
    VR --> NR[Narrator LLM: Summarize Verified JSON Only]
    NR --> OUT[Verified Answer, Trace & Interactive Charts]
```

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| Frontend UI | React 19, TypeScript, Tailwind CSS 4 | Component architecture, type safety, and enterprise light/dark styling |
| Build Tooling | Vite 8, `@vitejs/plugin-react` | Fast SPA bundling and frontend dev server (proxied in dev by `backend/server.py`) |
| Charts & Icons | Recharts 3, Lucide React | Interactive bar, line, donut, scatter, and histogram visualizations |
| File & Export | PapaParse, SheetJS (`xlsx`), jsPDF | Client-side CSV/TSV/Excel parsing and vector PDF report generation |
| Python Backend | Python 3.11, `ThreadingHTTPServer`, FastAPI, Pandas, Pydantic | Integrated Python HTTP server (`backend/server.py`), deterministic analytics (`backend/analysis_engine.py`), and standalone FastAPI ASGI app (`backend/main.py`) |
| AI Integration | `backend/ai_client.py`, `google-genai`, Gemini Interactions REST API, OpenAI REST API | Structured query planning, model verification, and narrative generation |
| Database | PostgreSQL (`backend/pg_driver.py`, `psycopg`) | Pure-Python SCRAM-SHA-256 Extended Query Protocol driver (with optional `psycopg`) and parameterized queries in `backend/repository.py` |
| Auth & Email | Firebase Web SDK, `backend/firebase_admin.py`, `backend/auth_crypto.py`, `backend/email_service.py` | Google Sign-In RS256 ID token verification, `hashlib.scrypt` passwords, HS256 sessions, and Python `smtplib` reset emails |
| Testing | Python `unittest`, Vitest 5 | Backend Python analytical/auth/server suites (`backend/tests/`) and frontend unit tests |

---

## Project Structure

```text
.
├── .env.example                 # Template for required and optional environment variables
├── .gitignore                   # Excludes node_modules, dist, .env files, keys, and local DBs
├── backend/                     # Python 3.11 backend server, auth, DB driver, and analytics engine
│   ├── Dockerfile               # Python 3.11-slim container image for standalone FastAPI service
│   ├── ai_client.py             # Gemini Interactions API & OpenAI REST client with bounded retries
│   ├── analysis_engine.py       # Deterministic Python 3.11 profiler, executor, and verifier
│   ├── auth_crypto.py           # hashlib.scrypt password hashing, HMAC reset tokens, and HS256 sessions
│   ├── auth_middleware.py       # Bearer token verification (custom HS256 sessions + Firebase ID tokens)
│   ├── db_schema.py             # PostgreSQL DDL definitions and schema bootstrap verification
│   ├── email_service.py         # Python smtplib STARTTLS/TLS reset email delivery + dev preview fallback
│   ├── firebase_admin.py        # Google x509 + OpenSSL RS256 Firebase ID token verification
│   ├── main.py                  # Standalone FastAPI + Pandas + Gemini/OpenAI ASGI server (port 8010)
│   ├── pg_driver.py             # Parameterized PostgreSQL v3 wire driver (Unix socket/TCP, SCRAM-SHA-256) & psycopg support
│   ├── repository.py            # Parameterized SQL repository for users, resets, datasets, history, and reports
│   ├── requirements.txt         # Python dependencies for standalone FastAPI/psycopg deployment
│   ├── server.py                # Main Python 3.11 HTTP server (API routes + Vite dev proxy / dist static SPA)
│   └── tests/
│       ├── test_analysis_engine.py      # Unit tests for deterministic Python analytics and profiling
│       ├── test_auth_crypto.py          # Unit tests for scrypt hashing, HS256 tokens, and HMAC checks
│       ├── test_evaluation_benchmark.py # 3-dataset, 18-question analytical benchmark suite
│       └── test_server_helpers.py       # Unit tests for health payload, sanitizers, auth middleware, and email preview
├── bun.lock                     # Locked frontend dependency graph
├── design/                      # Static HTML design reference mockups and prompt notes
├── firebase-applet-config.json  # Public Firebase Web client configuration (no private keys)
├── index.html                   # SPA HTML shell and metadata
├── metadata.json                # Application manifest and declared server-side Gemini capability
├── package.json                 # Frontend dependencies and dev/start/build/test scripts
├── tsconfig.json                # TypeScript compiler configuration for the React SPA
├── vite.config.ts               # Vite React/Tailwind build configuration
└── src/
    ├── App.tsx                  # Hash-route switcher and WorkspaceProvider wrapper
    ├── index.css                # Tailwind v4 theme variables and light/dark tokens
    ├── main.tsx                 # React DOM entry point
    ├── types.ts                 # Shared TypeScript interfaces for datasets, charts, reports, and traces
    ├── components/
    │   ├── AppShell.tsx         # Persistent sidebar navigation, header search, notifications, and profile menu
    │   ├── AuthLayout.tsx       # Shared layout wrapper for sign-in, sign-up, and password reset pages
    │   ├── DynamicChart.tsx     # Responsive Recharts renderer (bar, horizontal-bar, line, donut, scatter, histogram)
    │   └── ui.tsx               # Reusable UI primitives (Button, Card, Badge, Modal, Input, Select, EmptyState)
    ├── context/
    │   └── WorkspaceContext.tsx # Global workspace state, localStorage fallback, auth state, and API sync
    ├── data/
    │   └── seedData.ts          # Built-in sample datasets, initial history, and sample report records
    ├── lib/
    │   ├── __tests__/           # Frontend Vitest suites (dataEngine, PDF generation, upload normalization)
    │   ├── apiClient.ts         # Fetch helper attaching Firebase or in-memory Bearer session tokens
    │   ├── dataEngine.ts        # CSV/TSV/XLSX parser, schema profiler, chart exports, and Markdown generator
    │   ├── firebase.ts          # Client-side Firebase Auth initialization and Google Sign-In helper
    │   ├── geminiModels.ts      # Supported Gemini and OpenAI model catalog and resolver helpers
    │   └── pdfReportGenerator.ts# Vector PDF report builder using jsPDF
    └── pages/
        ├── AIAnalystPage.tsx    # Conversational analyst workspace and agent execution trace UI
        ├── AnalysisHistoryPage.tsx # Searchable, filterable past analysis log
        ├── DataWorkspacePage.tsx# Dataset upload, schema inspector, and sortable data preview
        ├── ForgotPasswordPage.tsx # 3-step email reset flow with 2-minute code countdown
        ├── OverviewPage.tsx     # Executive KPI summary, trends, dataset health, and recent activity
        ├── ReportsPage.tsx      # AI/computed report generator and PDF/Markdown/JSON exporter
        ├── SettingsPage.tsx     # Provider health checks, model selector, theme, and account management
        ├── SignInPage.tsx       # Username/email + password and Google Sign-In page
        ├── SignUpPage.tsx       # Account registration page (username, email, phone, password)
        └── VisualizationsPage.tsx # Multi-chart explorer with filters and PNG/SVG/CSV exports
```

---

## Prerequisites

- **Python**: Version `3.11+` (`backend/server.py` runs directly on the Python 3.11 standard library; `pip` is only needed when running the optional FastAPI/Pandas entrypoint `backend/main.py`).
- **Node.js & npm**: Node `22.x` recommended (`npm` `10.x`) for Vite frontend bundling and TypeScript checks.
- **Gemini API key**: `GEMINI_API_KEY` from Google AI Studio (and/or an `OPENAI_API_KEY` if using OpenAI models).
- **PostgreSQL database**: Required for account authentication and cross-device persistence (optional if running purely in guest/local mode).
- **Firebase project**: Configured in `firebase-applet-config.json` for Google Sign-In and RS256 ID token verification.

---

## Installation and Setup

1. **Clone the repository**

   ```bash
   git clone <your-repository-url>
   cd <repository-folder>
   ```

2. **Install frontend build dependencies**

   ```bash
   npm install
   ```

3. **Create a local `.env` file from the template**

   ```bash
   cp .env.example .env
   ```

   Edit `.env` to add your API keys and database credentials.

4. **Initialize the PostgreSQL schema** (auto-bootstrapped on first DB call when `SQL_ADMIN_USER`/`SQL_ADMIN_PASSWORD` are set, or run manually):

   ```bash
   python3 -c "import sys; sys.path.insert(0, 'backend'); from db_schema import ensure_schema_initialized; ensure_schema_initialized()"
   ```

5. **Start the development server** (Python backend on port 3000 + Vite frontend dev proxy)

   ```bash
   npm run dev
   ```

   Open `http://localhost:3000` in your browser.

---

## Environment Variables

> **Security Notice:** Never commit real secrets. Variables starting with `VITE_` are exposed to the browser, so never put keys there.

| Variable | Required | Description | Example |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes (for Gemini) | Server-side Google Gemini API key | `your-gemini-api-key` |
| `OPENAI_API_KEY` | Optional | Server-side OpenAI key for GPT-4.1 / GPT-4o Mini models | `your-openai-api-key` |
| `GEMINI_MODEL` | Optional | Default model ID fallback (defaults to `gemini-helium`) | `gemini-helium` |
| `PORT` | Optional | HTTP port for the Python server (defaults to `3000`) | `3000` |
| `APP_URL` | Optional | Hosted application URL added to the CORS allowlist | `https://your-app.run.app` |
| `VITE_API_BASE_URL` | Optional | External backend base URL exposed to the browser (empty uses `/api`) | `http://127.0.0.1:8010` |
| `ALLOWED_ORIGINS` | Optional | Comma-separated CORS allowlist for separate frontend origins | `https://app.example.com` |
| `SQL_HOST` | Yes (for DB) | PostgreSQL host address or Unix domain socket directory | `127.0.0.1` |
| `SQL_USER` | Yes (for DB) | PostgreSQL runtime application username | `datapilot_app` |
| `SQL_PASSWORD` | Yes (for DB) | PostgreSQL runtime application password | `your-db-password` |
| `SQL_DB_NAME` | Yes (for DB) | PostgreSQL database name | `datapilot` |
| `SQL_ADMIN_USER` | Optional | PostgreSQL admin username used by `backend/db_schema.py` if tables do not yet exist | `postgres` |
| `SQL_ADMIN_PASSWORD` | Optional | PostgreSQL admin password used by `backend/db_schema.py` if tables do not yet exist | `your-admin-password` |
| `SESSION_SECRET` | Recommended | Secret used to sign custom session tokens and reset HMACs (falls back to an in-memory random key if unset) | `replace-with-random-32-byte-hex` |
| `SMTP_HOST` | Optional | SMTP server hostname for password reset emails (required in production for email resets) | `smtp.example.com` |
| `SMTP_PORT` | Optional | SMTP port (`465` uses TLS; defaults to `587`) | `587` |
| `SMTP_USER` | Optional | SMTP authentication username | `mailer@example.com` |
| `SMTP_PASS` | Optional | SMTP authentication password | `your-smtp-password` |
| `SMTP_FROM` | Optional | Sender email address for password reset messages | `no-reply@example.com` |
| `NODE_ENV` | Deployment | Set to `production` to serve built assets from `dist/` and enforce SMTP config | `production` |
| `DISABLE_HMR` | Optional | Set to `true` in `vite.config.ts` to disable Vite HMR and file watching | `true` |

---

## Database

DataPilot AI uses PostgreSQL via `backend/pg_driver.py` (supporting `psycopg` when installed or pure-Python `SCRAM-SHA-256` Extended Query Protocol) and `backend/db_schema.py`.

### Schema Tables

| Table | Purpose |
| :--- | :--- |
| `users` | Stores Firebase UIDs, local `username`, `email`, `phone`, `password_hash`, `display_name`, and timestamps |
| `password_reset_codes` | Stores hashed 6-digit reset codes, attempt counters, 2-minute `expires_at` timestamps, and reset tokens |
| `datasets` | Persists uploaded dataset metadata, inferred schema (`columns_json`), up to 2,000 rows (`rows_json`), and quality counts |
| `analysis_history` | Stores user questions, dataset references, summaries, serialized message threads (`messages_json`), and verification metadata |
| `reports` | Stores executive summaries, highlights, findings, recommendations, and report methodology |
| `workspace_preferences` | Stores per-user UI preferences (`theme` and `completion_alerts`) |

### Applying Schema Changes

Ensure `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, and `SQL_PASSWORD` (plus `SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD` if tables need to be created) are set in `.env`, then run:

```bash
python3 -c "import sys; sys.path.insert(0, 'backend'); from db_schema import ensure_schema_initialized; ensure_schema_initialized()"
```

`backend/db_schema.py` checks `information_schema.tables` first and runs `CREATE TABLE IF NOT EXISTS` statements automatically if any required table is missing.

---

## Authentication

DataPilot AI supports three access modes implemented across `WorkspaceContext.tsx`, `src/lib/firebase.ts`, `backend/auth_middleware.py`, `backend/auth_crypto.py`, and `backend/firebase_admin.py`:

1. **Guest Mode**: No account required. Users can explore the built-in sample datasets, upload local CSV/Excel files (up to 2,000 rows / 5 datasets stored in `localStorage`), run AI analyses, and export PDF/Markdown/JSON reports. History, reports, and theme preferences stay in browser `localStorage`.
2. **Firebase Google Sign-In**: Users authenticate in the browser via `signInWithPopup` (`GoogleAuthProvider`). The client attaches the Firebase ID token as `Authorization: Bearer <token>`, which `backend/firebase_admin.py` verifies on the Python server against Google's public x509 signing certificates (`RS256`). Signing in syncs datasets, history, reports, and preferences to PostgreSQL.
3. **Username / Email + Password & 2-Minute Password Reset**: Users can register (`#/signup`) with username, email, phone, and password (`hashlib.scrypt` salted hash stored in PostgreSQL) and sign in (`#/signin`) using either username or email. The Python server issues an HMAC-signed Bearer token kept strictly in React/JS memory (never written to `localStorage` or `sessionStorage`). Forgot-password (`#/forgot-password`) issues a 6-digit verification code valid for 2 minutes via Python `smtplib` (or returns a `previewCode` in non-production environments when SMTP is unconfigured).

---

## API Reference

All endpoints are defined in `backend/server.py`. Endpoints marked **Bearer Token** require `Authorization: Bearer <token>` (either a Firebase ID token or a signed DataPilot session token) and enforce per-user ownership in PostgreSQL.

| Method | Path | Auth Required | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | No | Returns server status, AI provider flags (`geminiConfigured`, `openaiConfigured`), Python runtime status (`pythonConfigured`, `pythonVersion`), and model list |
| `POST` | `/api/ai/verify` | No (Rate limited) | Sends a lightweight prompt to verify connectivity for the selected Gemini or OpenAI model |
| `POST` | `/api/gemini/verify` | No (Rate limited) | Alias for `/api/ai/verify` |
| `POST` | `/api/auth/signup` | No (Rate limited) | Registers a new local user (`username`, `email`, `phone`, `password`, `confirmPassword`) in PostgreSQL |
| `POST` | `/api/auth/login` | No (Rate limited) | Authenticates by `username` or `email` + `password` and returns an HMAC-signed Bearer token |
| `POST` | `/api/auth/forgot-password` | No (Rate limited) | Generates a 6-digit reset code with a 2-minute TTL and sends it via SMTP (or dev preview) |
| `POST` | `/api/auth/verify-reset-code` | No (Rate limited) | Verifies the 6-digit code (max 5 attempts within 2 minutes) and returns a one-time `resetToken` |
| `POST` | `/api/auth/reset-password` | No (Rate limited) | Consumes the `resetToken` and updates the user's `scrypt` password hash |
| `GET` | `/api/me` | Bearer Token | Fetches or creates the authenticated user profile and returns saved `workspace_preferences` |
| `PUT` | `/api/preferences` | Bearer Token | Updates the authenticated user's `theme` (`dark`/`light`) and `completionAlerts` setting |
| `GET` | `/api/datasets` | Bearer Token | Lists all datasets saved by the authenticated user |
| `POST` | `/api/datasets` | Bearer Token | Saves an uploaded dataset (up to 2,000 rows and 80 columns) for the authenticated user |
| `DELETE` | `/api/datasets/:id` | Bearer Token | Deletes a saved dataset owned by the authenticated user |
| `GET` | `/api/history` | Bearer Token | Lists analysis history entries saved by the authenticated user |
| `POST` | `/api/history` | Bearer Token | Saves an analysis history entry for the authenticated user |
| `DELETE` | `/api/history/:id` | Bearer Token | Deletes a single history item owned by the authenticated user |
| `DELETE` | `/api/history` | Bearer Token | Clears all saved analysis history for the authenticated user |
| `GET` | `/api/reports` | Bearer Token | Lists executive reports saved by the authenticated user |
| `POST` | `/api/reports` | Bearer Token | Saves a generated report for the authenticated user |
| `DELETE` | `/api/reports/:id` | Bearer Token | Deletes a saved report owned by the authenticated user |
| `POST` | `/api/analyze` | No (Rate limited) | Runs the Planner → Deterministic Executor → Chart Tool → Verifier → Narrator AI pipeline |
| `POST` | `/api/reports/generate` | No (Rate limited) | Generates a structured executive report JSON from dataset schema, stats, and recent analyses |

---

## Testing

All verification commands are defined in `package.json`:

- **TypeScript check** (checks the React frontend and Vitest suites):

  ```bash
  npm run lint
  ```

- **Automated test suite** (runs both Vitest frontend tests and Python `unittest` backend suites):

  ```bash
  npm test
  ```

  - `src/lib/__tests__/analytics.test.ts`: Tests filename sanitization, schema profiling, scatter/histogram builders, Markdown export, currency/ID detection, suggested prompts, and `jsPDF` report generation.
  - `src/lib/__tests__/evaluation.test.ts`: Tests BOM, blank, and duplicate upload header normalization.
  - `backend/tests/test_analysis_engine.py`: Tests Python profiling, deterministic operations, chart rationale, and safe refusals.
  - `backend/tests/test_evaluation_benchmark.py`: Runs the 3-dataset, 18-question analytical benchmark (Retail Sales, Pakistan Stock Market, IPL Cricket Matches).
  - `backend/tests/test_auth_crypto.py`: Tests `scrypt` password hashing/verification, HS256 session tokens, 6-digit OTP generation, and timing-safe HMAC checks.
  - `backend/tests/test_server_helpers.py`: Tests health payload, sanitizers, Bearer auth middleware, and email preview mode.

- **Python backend tests only**:

  ```bash
  python3 -m unittest discover -s backend/tests -v
  ```

- **Production build** (bundles the Vite SPA into `dist/`):

  ```bash
  npm run build
  ```

---

## Deployment

### Deploying on AI Studio / Cloud Run (Single Service)

The Python server (`backend/server.py`) serves both `/api/*` endpoints and the built static SPA in `dist/` when `NODE_ENV=production`:

1. **Build the frontend bundle**:

   ```bash
   npm run build
   ```

2. **Start the production server**:

   ```bash
   NODE_ENV=production npm start
   ```

3. **Set environment variables** in your Cloud Run / AI Studio Secrets configuration:
   - Required for AI: `GEMINI_API_KEY` (and/or `OPENAI_API_KEY`)
   - Required for Database & Auth: `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SESSION_SECRET`
   - Required for Production Password Reset Emails: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
   - Runtime settings: `NODE_ENV=production`, `APP_URL=https://<your-deployed-service-url>`, `PORT=3000`

### Connecting an External Backend or Running Standalone FastAPI

- To run the standalone **Python FastAPI + Pandas** backend (`backend/main.py`) locally on port `8010`:

  ```bash
  python3 -m venv .venv
  source .venv/bin/activate
  pip install -r backend/requirements.txt
  uvicorn main:app --app-dir backend --host 0.0.0.0 --port 8010
  ```

  Or build and run it with Docker using `backend/Dockerfile`:

  ```bash
  docker build -t datapilot-python-backend ./backend
  docker run -p 8010:8010 --env-file .env datapilot-python-backend
  ```

  The standalone FastAPI service exposes `GET /api/health`, `POST /api/ai/verify`, `POST /api/gemini/verify`, `POST /api/upload` (Pandas CSV/TSV/Excel profiling), `POST /api/analyze`, and `POST /api/reports/generate`.

- To point the React SPA at that external API server, set `VITE_API_BASE_URL` at **build time** before running `npm run build`:

  ```bash
  VITE_API_BASE_URL=http://127.0.0.1:8010 npm run build
  ```

- On the Python server (`backend/server.py` or `backend/main.py`), set `ALLOWED_ORIGINS` (comma-separated) and `APP_URL` so browser requests pass the origin-checked CORS allowlist:

  ```env
  APP_URL="https://app.example.com"
  ALLOWED_ORIGINS="https://app.example.com,https://staging.example.com"
  ```

---

## Security

The codebase implements the following application-level safeguards:

- **Server-side AI keys**: `GEMINI_API_KEY` and `OPENAI_API_KEY` are read exclusively inside Python (`backend/ai_client.py`) via `os.getenv`; no API keys are exposed to browser code or stored in `localStorage`.
- **Upload validation and size limits**: Client-side parsing enforces a 50 MB upload cap, allowed file extensions (`.csv`, `.tsv`, `.xlsx`, `.xls`), binary null-byte and UTF-8 replacement-character checks, header sanitization, and filename sanitization (`sanitizeFilename`). `backend/server.py` enforces a 6 MB JSON payload limit and caps persisted/analyzed rows at 2,000 rows per request.
- **Deterministic execution**: The LLM only selects an allow-listed operation name and column names; calculations run via pure Python (`backend/analysis_engine.py`) without dynamic `eval`/`exec` execution.
- **Parameterized database access**: All PostgreSQL queries use Extended Query Protocol `$1, $2` parameter binding in `backend/pg_driver.py` and `backend/repository.py`.
- **Origin-checked CORS**: CORS headers are emitted only for same-origin requests or origins listed in `APP_URL` / `ALLOWED_ORIGINS` (never wildcard `*`).
- **Authentication and password security**: Protected routes enforce `authenticate_bearer_header` (Google x509 `RS256` Firebase ID token verification or HMAC-SHA256 signed session tokens held in memory). Passwords use per-user 16-byte random salts with `hashlib.scrypt` and `hmac.compare_digest`. Password reset codes expire in 2 minutes and lock after 5 failed attempts.
- **Rate limiting**: AI and authentication endpoints use a sliding-window per-IP rate limiter (`25` requests per `60` seconds).

---

## Troubleshooting

1. **CORS errors when calling `/api/*` from another domain**
   - Verify `ALLOWED_ORIGINS` and `APP_URL` on the server include the exact frontend origin (scheme + domain + port, with no trailing slash).
   - Confirm `VITE_API_BASE_URL` matches the backend origin without a trailing `/`.

2. **`GEMINI_API_KEY` or `OPENAI_API_KEY` missing (`503` from `/api/analyze` or `/api/reports/generate`)**
   - Add `GEMINI_API_KEY` (or `OPENAI_API_KEY` when using GPT models) to `.env` or AI Studio **Settings > Secrets**, restart the server, and click **Recheck Connection** in the app's **Settings** page.

3. **Database connection failure (`503` on auth or workspace sync routes)**
   - Ensure `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, and `SQL_DB_NAME` are all set and PostgreSQL is reachable from the server.
   - If tables do not exist yet, set `SQL_ADMIN_USER` and `SQL_ADMIN_PASSWORD` so `backend/db_schema.py` can initialize them.

4. **File upload rejected in Data Workspace**
   - Confirm the file is `.csv`, `.tsv`, `.xlsx`, or `.xls`, non-empty, and under 50 MB.
   - If a CSV/TSV triggers an encoding error, re-save the spreadsheet as **CSV UTF-8** and re-upload.

5. **SMTP login or password reset email failure**
   - Verify `SMTP_HOST`, `SMTP_PORT` (`587` for STARTTLS, `465` for TLS), `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`. Note that in `NODE_ENV=production`, password reset requests require valid SMTP settings; in development (`NODE_ENV !== 'production'`), the UI falls back to displaying a preview code.

6. **`401 Unauthorized` after server restart with custom username/email sign-in**
   - If `SESSION_SECRET` is not set in `.env`, the server generates an ephemeral random key on boot, which invalidates custom session tokens across restarts. Set a stable `SESSION_SECRET` in `.env` or production secrets.

---

## Roadmap

Items referenced in the codebase or schema that are not yet implemented:

- **Object storage for large datasets**: `datasets.storage_path` exists in `backend/db_schema.py`, but uploads are currently capped at 2,000 rows stored in `rows_json` / `localStorage`.
- **Multi-sheet Excel selection**: `parseUploadedFile` currently reads only the first sheet (`workbook.SheetNames[0]`) of `.xlsx`/`.xls` workbooks.
- **Auth & PostgreSQL persistence inside standalone FastAPI**: `backend/server.py` implements all auth (`/api/auth/*`) and PostgreSQL persistence (`/api/datasets`, `/api/history`, `/api/reports`, `/api/preferences`) routes; `backend/main.py` focuses on upload profiling, AI analysis, and report generation.
- **Streaming AI responses**: `/api/analyze` currently returns a single JSON response after all pipeline steps complete rather than streaming tokens/traces.
- **Automated end-to-end browser tests**: Current test suites cover Python `unittest` backend/benchmark suites and Vitest frontend tests; browser E2E tests (e.g., Playwright) are not yet configured.

---

## Contributing

1. Fork or branch from the main repository.
2. Install dependencies (`npm install`) and create a local `.env` from `.env.example` without committing secrets.
3. Make focused changes and verify everything passes:

   ```bash
   npm run lint
   npm test
   npm run build
   ```

4. Open a pull request describing the change and test coverage.

---

## License

This repository is marked `"private": true` in `package.json` and does not currently include an open-source `LICENSE` file. All rights reserved by the author unless a license is explicitly added.

---

## Author and Contact

- **Author**: Muzammil Hussain (`itzmuzammil.ai.dev`)
- **Email**: [engmuzammil.ai.dev@gmail.com](mailto:engmuzammil.ai.dev@gmail.com)
