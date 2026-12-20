# DataPilot AI

**Conversational Business Intelligence Workspace for CSV and Excel Analytics**

Stack: React 19 | TypeScript | Vite 8 | Tailwind CSS 4 | Python 3.11 | FastAPI | Pandas | PostgreSQL | Firebase Auth | Gemini & OpenAI APIs

Author: Muzammil Hussain (`itzmuzammil.ai.dev`)

---

## Table of Contents

- [Executive Overview](#executive-overview)
- [Engineering Highlights](#engineering-highlights)
- [Application Modules](#application-modules)
- [AI Analysis Pipeline](#ai-analysis-pipeline)
- [Architecture and Tech Stack](#architecture-and-tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Database and Authentication](#database-and-authentication)
- [API Reference](#api-reference)
- [Testing and Evaluation Benchmark](#testing-and-evaluation-benchmark)
- [Security Controls](#security-controls)
- [Deployment](#deployment)
- [Known Scope and Roadmap](#known-scope-and-roadmap)
- [License and Contact](#license-and-contact)

---

## Executive Overview

Business teams routinely store operational and financial data in CSV and Excel spreadsheets, yet extracting multi-dimensional insights requires SQL or Python expertise. Relying directly on a Large Language Model (LLM) to read raw rows and estimate totals introduces arithmetic hallucinations and breaks executive trust.

**DataPilot AI** solves this by separating **natural-language reasoning** from **deterministic computation**. Users upload `.csv`, `.tsv`, `.xlsx`, or `.xls` datasets, inspect automated data-quality profiles, ask questions in plain English, explore interactive charts, and export vector PDF executive reports. Every metric, ranking, and trend is computed deterministically in **Python 3.11** against validated columns, verified for row and total reconciliation, and only then summarized by Gemini or OpenAI models.

---

## Engineering Highlights

- **Hallucination-Resistant Agentic Pipeline**: LLMs never invent numbers or run arbitrary generated code. The Planner LLM maps user intent to one of 10 allow-listed analytical operations (`group_sum`, `group_avg`, `group_count`, `top_n`, `bottom_n`, `time_trend`, `margin_by_group`, `summary_totals`, `histogram`, `scatter`), deterministic Python executes the calculation, and a Verifier stage checks column validity and total reconciliation before narration.
- **Full Python Backend & Wire-Level PostgreSQL Driver**: `backend/server.py` runs the entire API, authentication layer, rate limiter, SMTP mailer, and Vite/SPA host on Python 3.11. `backend/pg_driver.py` implements the PostgreSQL v3 Extended Query Protocol (`$1, $2` parameterized queries with `SCRAM-SHA-256` authentication over Unix domain sockets or TCP) in pure Python while seamlessly supporting `psycopg` when installed.
- **Standalone FastAPI + Pandas Microservice**: `backend/main.py` and `backend/Dockerfile` provide an independent ASGI service powered by FastAPI, Pandas, NumPy, Pydantic, and `google-genai` for external or containerized deployments.
- **Production Auth & 2-Minute OTP Recovery**: Supports Guest exploration (`localStorage`), Firebase Google Sign-In verified server-side via Google x509 `RS256` certificates, and local username/email accounts secured with `hashlib.scrypt` salted hashes, in-memory HS256 Bearer tokens, and 6-digit SMTP password reset codes with a 2-minute expiration and 5-attempt lockout.
- **Vector PDF Reporting**: Client-side `jsPDF` generation renders multi-page vector executive reports containing KPI cards, vector bar/trend charts, verified AI Analyst insights, and schema tables alongside Markdown (`.md`) and JSON exports.
- **Verified Evaluation Suite**: Backed by automated Vitest frontend tests and Python `unittest` suites, including an 18-question analytical benchmark across three multi-domain datasets.

---

## Application Modules

### Core Workspace Views

1. **Overview (`#/overview`)**
   - Displays the active dataset indicator (uploaded vs. built-in sample), four live KPI cards (Dataset Rows, Schema Columns, Analyses Run, Charts Generated), primary metric time-series trend with period-over-period delta, top-category currency bar chart, Dataset Overview quality card (`Healthy` vs. `Review`), and Recent Analysis Activity log.
2. **Data Workspace (`#/data-workspace`)**
   - Drag-and-drop upload for `.csv`, `.tsv`, `.xlsx`, and `.xls` files (up to 50 MB) with null-byte binary rejection, UTF-8 validation, BOM stripping, and duplicate/blank header normalization.
   - Automatic schema profiling (`NUM`, `CAT`, `DATE`, `TEXT`), missing-value rates, duplicate row counts, and numeric statistics (`min`, `max`, `mean`, `median`), plus searchable, sortable, paginated row inspection.
   - Includes built-in sample datasets (`al-noor-mart-sales.csv` and `q4-electronics.xlsx`).
3. **AI Analyst (`#/ai-analyst`)**
   - Conversational query workspace bound to the active dataset schema (up to 2,000 indexed rows per dataset).
   - Runtime model selector supporting Gemini (`gemini-helium`, `gemini-3.5-flash-lite`, `gemini-4-hydrogen`) and OpenAI (`gpt-4.1-mini`, `gpt-4.1`, `gpt-4o-mini`).
   - Returns structured findings, KPI callouts, ranked tables, primary/secondary Recharts visualizations with chart-selection rationale, and an expandable **Agent Pipeline & Tool Trace** inspecting latency and output at every stage.
   - Issues explicit `Unsupported Request` refusals when asked about missing columns or external facts.
4. **Visualizations (`#/visualizations`)**
   - Interactive gallery filtering across `bar`, `line`, `donut`, `scatter`, and `histogram` charts with configurable metric, date-range, and axis selectors, fullscreen inspection modal, and **PNG**, **SVG**, and **CSV** exports.
5. **Reports (`#/reports`)**
   - Generates structured executive reports (`POST /api/reports/generate`) with automatic deterministic fallback (`buildComputedSnapshotReport`) if an AI provider is unavailable.
   - Includes search, dataset/status filtering, full in-app preview, and export to **Vector PDF** (`.pdf`), **Markdown** (`.md`), and **JSON** (`.json`).
6. **Analysis History (`#/analysis-history`)**
   - Persistent chronological log of past queries searchable by keyword, date window (`today`, `7d`, `30d`), status (`Completed`, `Cached`), and dataset, with one-click reload back into AI Analyst and JSON export.
7. **Settings (`#/settings`)**
   - Live server health diagnostics, AI provider key status (`GEMINI_API_KEY` / `OPENAI_API_KEY`), live model ping verification (`POST /api/ai/verify`), Dark/Light theme switcher, completion alerts toggle, and account sync management.

### Authentication Pages

- **Sign Up (`#/signup`)**: Account creation requiring username, email, phone number, password, and password confirmation.
- **Sign In (`#/signin`)**: Supports sign-in with registered username or email + password as well as Firebase Google Sign-In.
- **Forgot Password (`#/forgot-password`)**: Three-step recovery flow sending a 6-digit reset code to the user's email with a live 2-minute countdown timer and new-password confirmation screen.

---

## AI Analysis Pipeline

DataPilot AI enforces a strict six-stage pipeline inside `backend/server.py`, `backend/analysis_engine.py`, and `backend/ai_client.py`:

```mermaid
flowchart TD
    Q[User Question + Schema + Up to 2,000 Rows] --> P[1. Data Profiler: Validate Schema & Row Types]
    P --> PL[2. Planner LLM: Select Allow-Listed Operation & Columns]
    PL -->|supported = false| U[Safe Refusal: Unsupported Request]
    PL -->|supported = true| EX[3. Python Executor: Run Deterministic Calculation]
    EX --> CH[4. Chart Tool: Generate Chart Spec & Rationale]
    CH --> VR[5. Verifier: Reconcile Columns, Row Counts & Totals]
    VR --> NR[6. Narrator LLM: Summarize Verified Output JSON]
    NR --> OUT[Structured Insights + Interactive Charts + Execution Trace]
```

### Stage Breakdown

1. **Data Profiler**: Sanitizes column metadata (up to 60 schema columns) and validates row records.
2. **Planner (`backend/ai_client.py`)**: Prompts the selected Gemini or OpenAI model in strict JSON mode to choose one approved operation and exact schema column names (`metricColumn`, `groupByColumn`, `dateColumn`, `secondaryMetricColumn`, `sortDirection`, `limit`), or return `supported: false`.
3. **Deterministic Executor (`backend/analysis_engine.py`)**: Runs pure Python aggregations (`group_sum`, `group_avg`, `group_count`, `top_n`, `bottom_n`, `time_trend`, `margin_by_group`, `summary_totals`, `histogram`, `scatter`). Rejects arithmetic sums on identifier-like columns (`id`, `*_id`, `sku`, `code`, `zip`, `phone`, etc.).
4. **Chart Builder**: Selects the matching visualization format (`line` for time trends, `bar` / `horizontal-bar` for rankings, `scatter` for numeric correlations, `histogram` for distributions) and generates a human-readable explanation of why that chart fits the data.
5. **Verifier**: Confirms every referenced column exists in the dataset schema, reconciles row counts, and classifies verification status (`Verified`, `Partial`, or `Unsupported`).
6. **Narrator**: Converts the verified Python output JSON into an executive summary and bullet insights without modifying any numerical values. If narration fails or times out, the deterministic summary is returned intact.

---

## Architecture and Tech Stack

| Layer | Technology | Role in System |
| :--- | :--- | :--- |
| Frontend SPA | React 19, TypeScript, Tailwind CSS 4 | Modular workspace views, light/dark design tokens, and type-safe state |
| Build & Bundling | Vite 8, `@vitejs/plugin-react` | SPA compilation (`dist/`) and local HMR-managed dev serving |
| Charts & Export | Recharts 3, jsPDF 4, PapaParse, SheetJS (`xlsx`) | Interactive charts, client-side CSV/TSV/XLSX parsing, and vector PDF reports |
| Primary Backend | Python 3.11 (`backend/server.py`) | HTTP API server, auth middleware, rate limiting, Vite dev proxy, and SPA host |
| Analytics Engine | Python 3.11 (`backend/analysis_engine.py`) | Deterministic profiler, allow-listed calculation engine, and verifier |
| Standalone ASGI | FastAPI, Uvicorn, Pandas, NumPy, Pydantic (`backend/main.py`) | Optional standalone Python/Pandas microservice and Docker image |
| AI Providers | Gemini Interactions API, OpenAI Chat Completions API (`backend/ai_client.py`) | Structured planning, model verification, and narrative generation |
| Database | PostgreSQL (`backend/pg_driver.py`, `backend/repository.py`) | Parameterized v3 wire-protocol driver (`SCRAM-SHA-256` / `psycopg`) |
| Auth & Email | Firebase Auth, `backend/firebase_admin.py`, `backend/auth_crypto.py`, `backend/email_service.py` | Google Sign-In RS256 verification, `scrypt` passwords, HS256 tokens, SMTP OTPs |
| Testing | Vitest 5, Python `unittest` | Frontend logic/PDF tests and backend analytical/auth/benchmark suites |

---

## Project Structure

```text
.
├── .env.example                    # Environment variable template (never commit .env)
├── .gitignore                      # Ignores node_modules, dist, __pycache__, .env*, keys, and DBs
├── backend/                        # Python 3.11 backend application
│   ├── Dockerfile                  # Container specification for standalone FastAPI service
│   ├── ai_client.py                # Gemini Interactions & OpenAI REST client with bounded retries
│   ├── analysis_engine.py          # Deterministic profiler, 10-op executor, and verifier
│   ├── auth_crypto.py              # hashlib.scrypt hashing, HS256 session tokens, 6-digit OTPs
│   ├── auth_middleware.py          # Bearer authentication (custom HS256 + Firebase ID tokens)
│   ├── db_schema.py                # PostgreSQL schema bootstrap and table verification
│   ├── email_service.py            # Python smtplib STARTTLS/SSL mailer with dev preview fallback
│   ├── firebase_admin.py           # Google x509 + OpenSSL RS256 Firebase ID token verification
│   ├── main.py                     # Standalone FastAPI + Pandas + Pydantic API server (port 8010)
│   ├── pg_driver.py                # Pure-Python PostgreSQL v3 parameterized driver + psycopg support
│   ├── repository.py               # Parameterized SQL queries for users, datasets, history, reports
│   ├── requirements.txt            # Dependencies for standalone FastAPI/Pandas/Docker deployment
│   ├── server.py                   # Integrated Python 3.11 server (API + Vite proxy / dist SPA)
│   └── tests/
│       ├── test_analysis_engine.py       # Unit tests for deterministic Python analytics
│       ├── test_auth_crypto.py           # Unit tests for scrypt, HS256 tokens, and OTP HMACs
│       ├── test_evaluation_benchmark.py  # 3-dataset, 18-question accuracy evaluation suite
│       └── test_server_helpers.py        # Health payload, sanitizer, auth, and email preview tests
├── firebase-applet-config.json     # Public Firebase Web configuration
├── index.html                      # SPA HTML entry point
├── metadata.json                   # Application manifest and server-side Gemini declaration
├── package.json                    # NPM scripts (dev, start, build, lint, test) and frontend deps
├── tsconfig.json                   # TypeScript configuration
├── vite.config.ts                  # Vite bundler configuration
└── src/
    ├── App.tsx                     # Hash-router switching workspace and auth views
    ├── index.css                   # Tailwind CSS v4 imports and Light/Dark theme variables
    ├── main.tsx                    # React DOM entry point
    ├── types.ts                    # Shared TypeScript interfaces
    ├── components/
    │   ├── AppShell.tsx            # Sidebar navigation, search header, notifications, user menu
    │   ├── AuthLayout.tsx          # Layout wrapper for Sign In, Sign Up, and Forgot Password
    │   ├── DynamicChart.tsx        # Responsive Recharts visualization component
    │   └── ui.tsx                  # Reusable UI primitives
    ├── context/
    │   └── WorkspaceContext.tsx    # Workspace state, API synchronization, and guest fallback
    ├── data/
    │   └── seedData.ts             # Built-in sample datasets, history, and initial reports
    ├── lib/
    │   ├── __tests__/              # Vitest suites for frontend engine, PDF export, and uploads
    │   ├── apiClient.ts            # Fetch wrapper attaching Bearer tokens
    │   ├── dataEngine.ts           # CSV/TSV/XLSX parser, profiler, chart export, Markdown builder
    │   ├── firebase.ts             # Client-side Firebase Auth and Google Sign-In helper
    │   ├── geminiModels.ts         # Supported Gemini & OpenAI model definitions
    │   └── pdfReportGenerator.ts   # Vector PDF executive report generator (jsPDF)
    └── pages/                      # Page modules for all 7 workspace views and 3 auth views
```

---

## Getting Started

### Prerequisites

- **Python 3.11+**: `backend/server.py` runs directly using the Python 3.11 standard library (`pip` is only required for the optional standalone FastAPI service in `backend/main.py`).
- **Node.js 22.x and npm**: Required to install frontend packages, type-check, and bundle the React SPA with Vite.
- **Gemini API Key**: Required for Gemini models (`GEMINI_API_KEY`). Optionally provide `OPENAI_API_KEY` for OpenAI models.
- **PostgreSQL Database**: Required for local user accounts, password resets, and cross-device workspace persistence. (Guest mode works without PostgreSQL using `localStorage`.)
- **Firebase Project**: Public client settings in `firebase-applet-config.json` enable Google Sign-In.

### Local Setup

1. **Clone the repository**

   ```bash
   git clone <repository-url>
   cd <repository-directory>
   ```

2. **Install frontend dependencies**

   ```bash
   npm install
   ```

3. **Create your local environment file**

   ```bash
   cp .env.example .env
   ```

   Populate `.env` with your API keys, database connection parameters, and optional SMTP credentials.

4. **Initialize the PostgreSQL schema** (also auto-checked on DB startup when admin credentials are provided)

   ```bash
   python3 -c "import sys; sys.path.insert(0, 'backend'); from db_schema import ensure_schema_initialized; ensure_schema_initialized()"
   ```

5. **Run the integrated development environment**

   Starts `backend/server.py` on port `3000`, mounts Vite dev middleware via an internal localhost proxy, and serves `/api/*` from Python:

   ```bash
   npm run dev
   ```

   Access the application at `http://localhost:3000`.

---

## Environment Variables

Do not commit `.env` files or secrets. Never prefix private API keys or database secrets with `VITE_`, as `VITE_` variables are embedded in client bundles.

| Variable | Required | Description | Example |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes (Gemini) | Server-side Google Gemini API key | `AIza...` |
| `OPENAI_API_KEY` | Optional | Server-side OpenAI API key for GPT-4.1 / GPT-4o Mini | `sk-...` |
| `GEMINI_MODEL` | Optional | Default fallback model ID (`gemini-helium` if unset) | `gemini-helium` |
| `PORT` | Optional | Port for `backend/server.py` (defaults to `3000`) | `3000` |
| `APP_URL` | Optional | Deployed app origin added to the CORS allowlist | `https://your-app.run.app` |
| `VITE_API_BASE_URL` | Optional | External backend URL for separate FastAPI hosting (empty uses `/api`) | `http://127.0.0.1:8010` |
| `ALLOWED_ORIGINS` | Optional | Comma-separated allowed CORS origins | `https://app.example.com` |
| `SQL_HOST` | Yes (DB) | PostgreSQL host or Cloud SQL Unix socket directory | `127.0.0.1` |
| `SQL_USER` | Yes (DB) | PostgreSQL application role username | `datapilot_app` |
| `SQL_PASSWORD` | Yes (DB) | PostgreSQL application role password | `your-db-password` |
| `SQL_DB_NAME` | Yes (DB) | Target PostgreSQL database name | `datapilot` |
| `SQL_ADMIN_USER` | Optional | Admin role used by `db_schema.py` if tables do not exist yet | `postgres` |
| `SQL_ADMIN_PASSWORD` | Optional | Admin password used by `db_schema.py` if tables do not exist yet | `your-admin-password` |
| `SESSION_SECRET` | Recommended | Secret key for signing custom HS256 Bearer tokens and reset HMACs | `32-byte-random-hex` |
| `SMTP_HOST` | Production Reset | SMTP hostname for password reset email delivery | `smtp.example.com` |
| `SMTP_PORT` | Optional | SMTP port (`465` for implicit TLS, `587` for STARTTLS) | `587` |
| `SMTP_USER` | Production Reset | SMTP authentication username | `mailer@example.com` |
| `SMTP_PASS` | Production Reset | SMTP authentication password | `your-smtp-password` |
| `SMTP_FROM` | Production Reset | Sender address shown on password reset emails | `no-reply@example.com` |
| `NODE_ENV` | Deployment | Set to `production` to serve `dist/` and enforce strict SMTP delivery | `production` |
| `DISABLE_HMR` | Optional | Set to `true` to disable Vite HMR in `vite.config.ts` | `true` |

---

## Database and Authentication

### PostgreSQL Schema (`backend/db_schema.py`)

| Table | Responsibility |
| :--- | :--- |
| `users` | Stores `id`, `firebase_uid`, `username`, `email`, `phone`, `password_hash`, `display_name`, and timestamps |
| `password_reset_codes` | Stores hashed 6-digit OTPs, failed `attempts`, 2-minute `expires_at`, and single-use `reset_token` |
| `datasets` | Persists dataset metadata, inferred `columns_json`, row payloads (`rows_json`, up to 2,000 rows), and quality metrics |
| `analysis_history` | Stores prompt questions, summaries, serialized thread history (`messages_json`), and verification status |
| `reports` | Stores executive summaries, highlights, findings, recommendations, and methodology notes |
| `workspace_preferences` | Stores per-user UI theme (`dark` / `light`) and `completion_alerts` preferences |

### Access and Auth Modes

1. **Guest Mode**: Immediate workspace access with built-in sample datasets and local browser `localStorage` persistence (up to 5 local datasets, 2,000 rows each).
2. **Firebase Google Sign-In**: Browser OAuth via Firebase Web SDK; `backend/firebase_admin.py` downloads Google's public x509 certificates and verifies token `RS256` signatures, issuer, audience, and expiration via OpenSSL.
3. **Local Account & 2-Minute Password Reset**: Passwords are hashed with `hashlib.scrypt` using per-user 16-byte random salts. Login accepts either `username` or `email` and returns an in-memory HS256 Bearer token (never persisted to `localStorage`). Password recovery enforces a 2-minute OTP window and locks verification after 5 invalid attempts; non-production environments return a `previewCode` when SMTP is unconfigured.

---

## API Reference

All primary routes are hosted by `backend/server.py`. Protected routes validate `Authorization: Bearer <token>` and enforce row ownership in PostgreSQL.

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Server status, AI provider flags, Python runtime version, and supported models |
| `POST` | `/api/ai/verify` | Rate-limited | Verifies connectivity for the selected Gemini or OpenAI model |
| `POST` | `/api/gemini/verify` | Rate-limited | Compatibility alias for `/api/ai/verify` |
| `POST` | `/api/auth/signup` | Rate-limited | Registers a local user (`username`, `email`, `phone`, `password`, `confirmPassword`) |
| `POST` | `/api/auth/login` | Rate-limited | Authenticates via `username` or `email` and issues an HS256 Bearer token |
| `POST` | `/api/auth/forgot-password` | Rate-limited | Issues a 6-digit password reset code with a 2-minute TTL via SMTP |
| `POST` | `/api/auth/verify-reset-code` | Rate-limited | Validates the 6-digit code and returns a one-time `resetToken` |
| `POST` | `/api/auth/reset-password` | Rate-limited | Consumes `resetToken` and updates the user's `scrypt` password hash |
| `GET` | `/api/me` | Bearer Token | Returns authenticated user profile and `workspace_preferences` |
| `PUT` | `/api/preferences` | Bearer Token | Persists `theme` and `completionAlerts` |
| `GET` | `/api/datasets` | Bearer Token | Lists datasets owned by the authenticated user |
| `POST` | `/api/datasets` | Bearer Token | Saves an uploaded dataset (capped at 2,000 rows and 80 columns) |
| `DELETE` | `/api/datasets/:id` | Bearer Token | Deletes a user-owned dataset |
| `GET` | `/api/history` | Bearer Token | Lists saved analysis history records |
| `POST` | `/api/history` | Bearer Token | Persists an analysis history record |
| `DELETE` | `/api/history/:id` | Bearer Token | Deletes a single history record |
| `DELETE` | `/api/history` | Bearer Token | Clears all history records for the authenticated user |
| `GET` | `/api/reports` | Bearer Token | Lists saved executive reports |
| `POST` | `/api/reports` | Bearer Token | Persists a generated report |
| `DELETE` | `/api/reports/:id` | Bearer Token | Deletes a user-owned report |
| `POST` | `/api/analyze` | Rate-limited | Executes the 6-stage AI planning, Python calculation, and verification pipeline |
| `POST` | `/api/reports/generate` | Rate-limited | Generates a structured executive report from schema stats and recent analyses |

The standalone FastAPI service (`backend/main.py`) exposes `GET /api/health`, `POST /api/ai/verify`, `POST /api/gemini/verify`, `POST /api/upload` (Pandas CSV/TSV/Excel profiling), `POST /api/analyze`, and `POST /api/reports/generate`.

---

## Testing and Evaluation Benchmark

Run the full verification pipeline using the scripts defined in `package.json`:

```bash
# TypeScript static type check
npm run lint

# Run both Vitest frontend tests and Python unittest backend suites
npm test

# Run Python backend tests only
python3 -m unittest discover -s backend/tests -v

# Build production SPA bundle
npm run build
```

### Test Coverage Summary

- **Frontend (`src/lib/__tests__/`)**:
  - `analytics.test.ts`: Validates filename sanitization, schema profiling, scatter/histogram series generation, Markdown export, currency/ID column heuristics, dataset-aware prompt generation, and client-side vector `jsPDF` generation.
  - `evaluation.test.ts`: Validates BOM removal, blank header recovery, and duplicate column deduplication on spreadsheet uploads.
- **Python Backend (`backend/tests/`)**:
  - `test_analysis_engine.py`: Verifies Python schema profiling, deterministic aggregations, chart rationale generation, ID-column sum blocking, and unsupported request refusals.
  - `test_evaluation_benchmark.py`: Executes an **18-question accuracy benchmark across 3 multi-domain datasets** (Retail Sales, Pakistan Stock Exchange market data, and IPL Cricket Match statistics), checking exact numeric reconciliation and refusal accuracy.
  - `test_auth_crypto.py`: Verifies `scrypt` password hashing, Node-compatible hash verification, HS256 token signing/expiry, 6-digit OTP generation, and constant-time HMAC checks.
  - `test_server_helpers.py`: Tests health payloads, input sanitizers, Bearer token middleware, and non-production email preview mode.

---

## Security Controls

- **Zero Client-Exposed Secrets**: `GEMINI_API_KEY`, `OPENAI_API_KEY`, database credentials, `SESSION_SECRET`, and SMTP credentials remain strictly inside server-side Python modules. `.gitignore` excludes `.env*`, private keys, certificates, and credential files.
- **No Dynamic Code Evaluation**: The LLM never generates executable Python or SQL; `backend/analysis_engine.py` dispatches only against 10 explicit, allow-listed Python functions.
- **Upload & Payload Bounds**: Uploads are capped at 50 MB on the client with binary/UTF-8 checks; `backend/server.py` enforces a 6 MB JSON body limit and 2,000-row / 80-column bounds per payload.
- **Parameterized Queries**: Every database read and write binds parameters via Extended Query Protocol `$1, $2` placeholders in `backend/pg_driver.py` and `backend/repository.py`.
- **Origin-Checked CORS & Rate Limiting**: CORS headers allow only same-origin requests or explicitly configured `APP_URL` / `ALLOWED_ORIGINS` origins; AI and authentication endpoints enforce a 25 requests/minute per-IP sliding window.

---

## Deployment

### Single-Service Production (Python Server + Built SPA)

```bash
npm run build
NODE_ENV=production npm start
```

When `NODE_ENV=production`, `backend/server.py` serves all `/api/*` endpoints and static SPA assets from `dist/` on `PORT` (default `3000`).

### Standalone FastAPI + Docker Deployment

```bash
# Local FastAPI + Pandas (port 8010)
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn main:app --app-dir backend --host 0.0.0.0 --port 8010

# Or build and run with Docker
docker build -t datapilot-python-backend ./backend
docker run -p 8010:8010 --env-file .env datapilot-python-backend
```

To bind a separate frontend build to the standalone FastAPI service, set `VITE_API_BASE_URL` at build time and configure `ALLOWED_ORIGINS` on the backend:

```bash
VITE_API_BASE_URL=http://127.0.0.1:8010 npm run build
```

---

## Known Scope and Roadmap

- **Large Dataset Object Storage**: `datasets.storage_path` is provisioned in PostgreSQL, while active browser/API rows are currently capped at 2,000 rows per dataset.
- **Multi-Sheet Excel Selection**: `.xlsx`/`.xls` parsing currently reads the primary worksheet (`SheetNames[0]`).
- **Unified Auth & Persistence in Standalone FastAPI**: Account, auth, and PostgreSQL persistence routes currently live in `backend/server.py`, while `backend/main.py` focuses on Pandas upload profiling, AI analysis, and report synthesis.
- **Streaming Traces**: `/api/analyze` currently returns complete structured JSON upon pipeline completion rather than streaming step events via SSE.

---

## License and Contact

- **Repository Visibility**: Marked `"private": true` in `package.json`; all rights reserved by the author unless an explicit open-source license is added.
- **Author**: Muzammil Hussain (`itzmuzammil.ai.dev`)
- **Email**: [engmuzammil.ai.dev@gmail.com](mailto:engmuzammil.ai.dev@gmail.com)
