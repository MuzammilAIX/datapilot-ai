# DataPilot AI

Conversational Business Intelligence Workspace for CSV and Excel data upload, profiling, natural-language AI analysis, interactive charts, and executive report exports.

![React](https://img.shields.io/badge/React-19-149ECA?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-Vite-3178C6?style=flat-square)
![Python](https://img.shields.io/badge/Python-3.11-3776AB?style=flat-square)
![FastAPI](https://img.shields.io/badge/FastAPI-Pandas-009688?style=flat-square)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Database-4169E1?style=flat-square)

GitHub: [https://github.com/MuzammilAIX](https://github.com/MuzammilAIX)

## Overview

DataPilot AI is a full-stack conversational BI platform that enables business users to upload CSV, TSV, and Excel datasets, inspect automated data quality profiles, ask analytical questions in plain English, explore interactive charts, and export business reports. Instead of writing SQL or Python scripts—or trusting an LLM to guess numbers from raw spreadsheet rows—users interact with an agentic workflow where Gemini or OpenAI plans the query and explains results while deterministic Python computes every metric against validated columns.

## Key Features

- **CSV and Excel Dataset Uploads:** Upload `.csv`, `.tsv`, `.xlsx`, and `.xls` files (up to 50 MB) with encoding and header validation.
- **Automated Data Profiling and Quality Checks:** Infers column types (`NUM`, `CAT`, `DATE`, `TEXT`), missing values, duplicates, and numeric stats.
- **Natural-Language AI Data Analysis:** Ask business questions in plain English scoped to the active dataset schema and rows.
- **Deterministic Python Calculations:** Runs reproducible aggregations in Python (`backend/analysis_engine.py`) with Pandas/NumPy upload processing in `backend/main.py`.
- **AI Planning and Result Verification:** Maps questions to 10 allow-listed operations and reconciles columns, row counts, and totals before output.
- **Interactive Data Visualizations:** Explore Recharts bar, line, donut, scatter, and histogram charts with PNG, SVG, and CSV export.
- **Business Report Generation and Exports:** Create AI-synthesized or deterministic fallback reports exportable as vector PDF, Markdown, and JSON.
- **Analysis History and User Authentication:** Save sessions across Guest (`localStorage`), Firebase Google Sign-In, and PostgreSQL accounts with 2-minute OTP recovery.

## AI Analysis Workflow

```mermaid
flowchart LR
    A[User Question] --> B[Data Profiling]
    B --> C[AI Planning]
    C --> D[Python Execution]
    D --> E[Result Verification]
    E --> F[AI Explanation]
    F --> G[Insights and Charts]
```

Every numerical value is computed deterministically in Python against validated dataset columns rather than invented by the language model. The LLM selects an allow-listed operation (`group_sum`, `group_avg`, `group_count`, `top_n`, `bottom_n`, `time_trend`, `margin_by_group`, `summary_totals`, `histogram`, `scatter`) and narrates only verified calculation results.

## Technology Stack

| Layer | Technologies |
| :--- | :--- |
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS 4 |
| Backend | Python 3.11 (`backend/server.py`), FastAPI (`backend/main.py`) |
| AI | Gemini API, OpenAI API |
| Data Processing | Python deterministic engine, Pandas, NumPy, PapaParse, SheetJS (`xlsx`) |
| Orchestration / Analysis | Allow-listed 10-operation planner, executor, and reconciliation verifier |
| Database | PostgreSQL (`backend/pg_driver.py` / `psycopg`) |
| Authentication | Firebase Authentication (RS256) and custom `scrypt` + HS256 auth |
| Visualization | Recharts 3 (with jsPDF 4 for vector PDF export) |
| Testing | Vitest 5 and Python `unittest` |

## Application Preview

Screenshot placeholders (add rendered PNG captures under `docs/screenshots/` to display live previews):

| View | Planned Path | Status |
| :--- | :--- | :--- |
| Overview Dashboard | `docs/screenshots/overview.png` | Placeholder (screenshot not yet added) |
| Data Workspace | `docs/screenshots/data-workspace.png` | Placeholder (screenshot not yet added) |
| AI Analyst | `docs/screenshots/ai-analyst.png` | Placeholder (screenshot not yet added) |
| Visualizations | `docs/screenshots/visualizations.png` | Placeholder (screenshot not yet added) |

## Getting Started

### Prerequisites

- Node.js 22.x and npm
- Python 3.11+ (`pip` required only if running the standalone FastAPI service)
- PostgreSQL database (optional; Guest mode works with `localStorage`)
- Gemini API key (`GEMINI_API_KEY`) and/or OpenAI API key (`OPENAI_API_KEY`)

### Setup and Run

1. **Clone the repository**

   ```bash
   git clone <repository-url>
   cd <repository-folder>
   ```

2. **Install frontend dependencies**

   ```bash
   npm install
   ```

3. **Configure environment variables**

   ```bash
   cp .env.example .env
   ```

   Set `GEMINI_API_KEY` (and optional `OPENAI_API_KEY`, `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, and `SMTP_*` values) in `.env`.

4. **Run the application**

   ```bash
   npm run dev
   ```

   Open `http://localhost:3000`. Optional verification and standalone FastAPI (`port 8010`) commands:

   ```bash
   npm test
   pip install -r backend/requirements.txt && uvicorn main:app --app-dir backend --port 8010
   ```

## Security and Reliability

- **Server-Side API Key Handling:** `GEMINI_API_KEY`, `OPENAI_API_KEY`, database credentials, and `SESSION_SECRET` are read exclusively in Python and never exposed to client bundles.
- **Allow-Listed Analytical Operations:** The LLM never outputs executable Python or SQL; `backend/analysis_engine.py` dispatches only 10 approved operations and blocks arithmetic sums on ID-like columns.
- **Parameterized Database Queries:** PostgreSQL reads and writes bind parameters via Extended Query Protocol (`$1, $2`) in `backend/pg_driver.py` and `backend/repository.py`.
- **Input Validation and Request Limits:** Client uploads enforce a 50 MB size cap with binary/UTF-8 checks, while `backend/server.py` enforces a 6 MB payload limit, 2,000-row bounds, origin-checked CORS, and a 25 req/min per-IP rate limiter.

## Future Improvements

- **Object Storage for Larger Datasets:** `datasets.storage_path` is defined in the PostgreSQL schema, while active datasets are currently capped at 2,000 rows in `rows_json` / `localStorage`.
- **Multi-Sheet Excel Selection:** Workbook uploads currently parse only the first sheet (`SheetNames[0]`).
- **Unified Auth in Standalone FastAPI:** Account management and PostgreSQL persistence currently reside in `backend/server.py`, whereas `backend/main.py` focuses on Pandas upload profiling, analysis, and reporting.
- **Streaming Pipeline Traces:** `/api/analyze` currently returns JSON after all pipeline stages finish rather than streaming step progress.

## Author

**Muzammil Hussain**  
AI Engineer | Python | Generative AI | AI Agents

GitHub: [https://github.com/MuzammilAIX](https://github.com/MuzammilAIX)
