"""Standalone Python FastAPI backend for DataPilot AI.

Provides an independent Python/Pandas/Pydantic API server compatible with
DataPilot AI's React frontend via `VITE_API_BASE_URL` and `ALLOWED_ORIGINS`.
"""

from __future__ import annotations

import io
import json
import os
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import httpx
import pandas as pd
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from google import genai
from google.genai import types as genai_types
from pydantic import BaseModel, Field

from analysis_engine import (
    APPROVED_OPERATIONS,
    build_unsupported_result,
    execute_analysis_plan,
    profile_dataset_rows,
)

load_dotenv()

DEFAULT_MODEL = "gemini-helium"
SUPPORTED_MODELS = [
    {
        "id": "gemini-helium",
        "provider": "gemini",
        "label": "Gemini Helium",
        "shortLabel": "Helium",
        "description": "Fast, balanced default for conversational BI analysis and report writing.",
        "tier": "standard",
    },
    {
        "id": "gemini-3.5-flash-lite",
        "provider": "gemini",
        "label": "Gemini 3.5 Flash Lite",
        "shortLabel": "Flash Lite",
        "description": "Lowest-latency model for quick schema queries and rapid exploration.",
        "tier": "standard",
    },
    {
        "id": "gemini-4-hydrogen",
        "provider": "gemini",
        "label": "Gemini 4 Hydrogen",
        "shortLabel": "Hydrogen",
        "description": "Enhanced multi-step reasoning for complex aggregations and trend narratives.",
        "tier": "standard",
    },
    {
        "id": "gpt-4.1-mini",
        "provider": "openai",
        "label": "OpenAI GPT-4.1 Mini",
        "shortLabel": "GPT-4.1 Mini",
        "description": "Fast, cost-effective OpenAI model for structured BI planning and reporting.",
        "tier": "paid",
    },
    {
        "id": "gpt-4.1",
        "provider": "openai",
        "label": "OpenAI GPT-4.1",
        "shortLabel": "GPT-4.1",
        "description": "Strong reasoning for complex business metrics and executive synthesis.",
        "tier": "paid",
    },
    {
        "id": "gpt-4o-mini",
        "provider": "openai",
        "label": "OpenAI GPT-4o Mini",
        "shortLabel": "GPT-4o Mini",
        "description": "Lightweight OpenAI model for quick data questions and summaries.",
        "tier": "paid",
    },
]
MODEL_MAP = {m["id"]: m for m in SUPPORTED_MODELS}

MAX_UPLOAD_BYTES = 50 * 1024 * 1024
RATE_WINDOW_SEC = 60.0
RATE_MAX_REQUESTS = 25
_rate_buckets: Dict[str, List[float]] = {}

allowed_origins = [
    o.strip().rstrip("/")
    for o in os.getenv("ALLOWED_ORIGINS", "").split(",")
    if o.strip()
]
app_url = os.getenv("APP_URL", "").strip().rstrip("/")
if app_url and app_url not in allowed_origins:
    allowed_origins.append(app_url)

app = FastAPI(title="DataPilot AI Python Backend", version="2.0.0")

if allowed_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization"],
    )


def _check_rate_limit(request: Request) -> None:
    forwarded = request.headers.get("x-forwarded-for", "")
    ip = forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "unknown")
    now = time.time()
    recent = [ts for ts in _rate_buckets.get(ip, []) if now - ts < RATE_WINDOW_SEC]
    if len(recent) >= RATE_MAX_REQUESTS:
        raise HTTPException(
            status_code=429,
            detail="Rate limit exceeded. Please wait a minute before running more AI requests.",
        )
    recent.append(now)
    _rate_buckets[ip] = recent


def _resolve_model(requested: Optional[str]) -> Dict[str, Any]:
    if requested and requested.strip() in MODEL_MAP:
        return MODEL_MAP[requested.strip()]
    env_default = os.getenv("GEMINI_MODEL", DEFAULT_MODEL).strip()
    return MODEL_MAP.get(env_default, MODEL_MAP[DEFAULT_MODEL])


def _sanitize_filename(raw_name: str) -> str:
    base = os.path.basename(raw_name or "dataset.csv")
    cleaned = re.sub(r'[\x00-\x1f\x7f<>:"/\\|?*]+', "_", base)
    cleaned = re.sub(r"\.{2,}", ".", cleaned).strip()
    return (cleaned or "dataset.csv")[:120]


async def _call_structured_ai(
    model_meta: Dict[str, Any],
    system_instruction: str,
    prompt_input: str,
    schema_hint: str,
) -> Dict[str, Any]:
    if model_meta["provider"] == "openai":
        api_key = os.getenv("OPENAI_API_KEY", "").strip()
        if not api_key:
            raise HTTPException(
                status_code=503,
                detail="OPENAI_API_KEY is not configured on the server.",
            )
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {api_key}",
                },
                json={
                    "model": model_meta["id"],
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {
                            "role": "system",
                            "content": f"{system_instruction} Respond strictly with valid JSON matching: {schema_hint}",
                        },
                        {"role": "user", "content": prompt_input},
                    ],
                },
            )
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail="OpenAI API request failed.")
        content = resp.json()["choices"][0]["message"]["content"]
        return json.loads(content)

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY is not configured on the server.",
        )
    client = genai.Client(api_key=api_key)
    response = client.models.generate_content(
        model=model_meta["id"],
        contents=prompt_input,
        config=genai_types.GenerateContentConfig(
            system_instruction=system_instruction,
            response_mime_type="application/json",
        ),
    )
    return json.loads(response.text or "{}")


class VerifyModelRequest(BaseModel):
    model: Optional[str] = None


class ColumnPayload(BaseModel):
    name: str
    type: Optional[str] = "string"
    kind: Optional[str] = "TEXT"
    missing: Optional[int] = 0
    uniqueCount: Optional[int] = 0


class AnalyzeRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    model: Optional[str] = None
    datasetName: Optional[str] = "active-dataset.csv"
    rowCount: Optional[int] = 0
    columns: List[ColumnPayload] = Field(default_factory=list)
    rows: List[Dict[str, Any]] = Field(default_factory=list)
    history: List[Dict[str, Any]] = Field(default_factory=list)


class GenerateReportRequest(BaseModel):
    title: Optional[str] = "Executive Performance Report"
    focus: Optional[str] = "Revenue growth, top categories, profitability, and operational recommendations."
    model: Optional[str] = None
    datasetName: Optional[str] = "active-dataset.csv"
    rowCount: Optional[int] = 0
    columns: List[Dict[str, Any]] = Field(default_factory=list)
    summaryStats: Dict[str, Any] = Field(default_factory=dict)
    recentAnalyses: List[Dict[str, Any]] = Field(default_factory=list)


@app.get("/api/health")
def health_check() -> Dict[str, Any]:
    return {
        "status": "operational",
        "httpStatus": 200,
        "geminiConfigured": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "openaiConfigured": bool(os.getenv("OPENAI_API_KEY", "").strip()),
        "pythonBackend": True,
        "model": _resolve_model(None)["id"],
        "models": SUPPORTED_MODELS,
        "runtime": "Python FastAPI + Pandas + Gemini & OpenAI API",
        "version": "2.0.0",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/api/ai/verify")
@app.post("/api/gemini/verify")
async def verify_model(body: VerifyModelRequest, request: Request) -> Dict[str, Any]:
    _check_rate_limit(request)
    model_meta = _resolve_model(body.model)
    started = time.time()
    data = await _call_structured_ai(
        model_meta=model_meta,
        system_instruction="Respond only with valid JSON containing status='ok'.",
        prompt_input="Connectivity check.",
        schema_hint='{ "status": "ok" }',
    )
    return {
        "ok": True,
        "provider": model_meta["provider"],
        "model": model_meta["id"],
        "latencyMs": int((time.time() - started) * 1000),
        "reply": data.get("status", "ok"),
    }


@app.post("/api/upload")
async def upload_dataset(file: UploadFile = File(...)) -> Dict[str, Any]:
    raw_bytes = await file.read()
    if len(raw_bytes) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty (0 bytes).")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File exceeds 50 MB upload limit.")

    safe_name = _sanitize_filename(file.filename or "dataset.csv")
    lower = safe_name.lower()

    if lower.endswith((".csv", ".tsv")):
        if b"\x00" in raw_bytes:
            raise HTTPException(status_code=400, detail="Binary null bytes detected; file must be UTF-8 CSV/TSV.")
        sep = "\t" if lower.endswith(".tsv") else ","
        df = pd.read_csv(io.BytesIO(raw_bytes), sep=sep)
        fmt = "TSV (UTF-8)" if lower.endswith(".tsv") else "CSV (UTF-8)"
    elif lower.endswith((".xlsx", ".xls")):
        df = pd.read_excel(io.BytesIO(raw_bytes))
        fmt = "Excel (.xlsx)" if lower.endswith(".xlsx") else "Excel (.xls)"
    else:
        raise HTTPException(status_code=400, detail="Unsupported file format. Upload CSV, TSV, XLSX, or XLS.")

    df = df.where(pd.notnull(df), None)
    rows = df.to_dict(orient="records")
    if not rows:
        raise HTTPException(status_code=400, detail="Uploaded file contains no data rows.")

    profiled = profile_dataset_rows(rows)
    return {
        "name": safe_name,
        "format": fmt,
        "fileSizeBytes": len(raw_bytes),
        "displayRowCount": len(rows),
        "rows": rows[:2000],
        **profiled,
    }


@app.post("/api/analyze")
async def analyze_dataset(body: AnalyzeRequest, request: Request) -> Dict[str, Any]:
    _check_rate_limit(request)
    model_meta = _resolve_model(body.model)
    started = time.time()
    trace: List[Dict[str, Any]] = []

    rows = body.rows[:2000]
    columns = [
        {
            "name": c.name.strip(),
            "dtype": c.type or "string",
            "kind": (c.kind or "TEXT").upper(),
            "missing": c.missing or 0,
            "uniqueCount": c.uniqueCount or 0,
        }
        for c in body.columns[:60]
        if c.name and c.name.strip()
    ]
    dataset_name = _sanitize_filename(body.datasetName or "active-dataset.csv")

    trace.append(
        {
            "step": "Data Profiler",
            "status": "completed" if rows and columns else "warning",
            "durationMs": 1,
            "summary": f"Validated {len(rows):,} rows across {len(columns)} schema columns for {dataset_name}.",
        }
    )

    plan_start = time.time()
    plan = await _call_structured_ai(
        model_meta=model_meta,
        system_instruction=(
            "You are the query planner for DataPilot AI, a deterministic business intelligence engine. "
            f"Map the question to ONE approved operation ({', '.join(APPROVED_OPERATIONS)}) using ONLY exact column names. "
            "Set supported=false if required columns or external facts are missing. Never sum ID-like numeric columns."
        ),
        prompt_input=(
            f"Dataset: {dataset_name} ({len(rows)} rows)\n"
            f"Schema: {json.dumps([{'name': c['name'], 'kind': c['kind']} for c in columns])}\n"
            f"Question: {body.question.strip()}"
        ),
        schema_hint="{ supported: boolean, operation: string, title: string, groupByColumn?: string|null, metricColumn?: string|null, secondaryMetricColumn?: string|null, limit?: number|null, chartType?: string|null, explanationFocus?: string|null, unsupportedReason?: string|null }",
    )
    trace.append(
        {
            "step": "Planner",
            "status": "completed" if plan.get("supported") else "blocked",
            "durationMs": max(1, int((time.time() - plan_start) * 1000)),
            "summary": f"Planned operation \"{plan.get('operation')}\"."
            if plan.get("supported")
            else str(plan.get("unsupportedReason") or "Unsupported question."),
        }
    )

    if not rows or not columns:
        unsupported = build_unsupported_result(
            str(plan.get("title") or "Dataset Rows Required"),
            "Dataset rows were not supplied to the Python backend.",
            [c["name"] for c in columns],
            body.rowCount or 0,
        )
        unsupported["result"]["verification"]["executionTrace"] = trace
        return {
            "result": unsupported["result"],
            "model": model_meta["id"],
            "generatedAt": datetime.now(timezone.utc).isoformat(),
        }

    exec_start = time.time()
    execution = execute_analysis_plan(rows, columns, plan)
    exec_ms = max(1, int((time.time() - exec_start) * 1000))
    verification = execution["verification"]

    if verification["status"] == "Unsupported":
        trace.append(
            {
                "step": "Analysis Tool",
                "status": "blocked",
                "durationMs": exec_ms,
                "summary": verification.get("notes", "Blocked unsupported calculation."),
            }
        )
        execution["result"]["verification"]["executionTrace"] = trace
        execution["result"]["verification"]["responseTimeMs"] = int((time.time() - started) * 1000)
        return {
            "result": execution["result"],
            "model": model_meta["id"],
            "generatedAt": datetime.now(timezone.utc).isoformat(),
        }

    trace.append(
        {
            "step": "Analysis Tool",
            "status": "completed",
            "durationMs": exec_ms,
            "summary": f"Executed {verification['operation']} in Python across {verification['rowsEvaluated']:,} rows.",
        }
    )
    trace.append(
        {
            "step": "Chart Tool",
            "status": "completed",
            "durationMs": 1,
            "summary": execution["result"].get("chartRationale", "Built primary chart."),
        }
    )
    trace.append(
        {
            "step": "Verifier",
            "status": "completed" if verification["status"] == "Verified" else "warning",
            "durationMs": 1,
            "summary": verification.get("notes", "Verified."),
        }
    )

    narr_start = time.time()
    try:
        narrative = await _call_structured_ai(
            model_meta=model_meta,
            system_instruction=(
                "Write a concise executive summary and 2-4 crisp insights grounded strictly in the provided verified calculation JSON. "
                "Do not alter or invent any numeric values."
            ),
            prompt_input=(
                f"Question: {body.question}\n"
                f"Dataset: {dataset_name}\n"
                f"Verified Results: {json.dumps(execution['computedContext'])}"
            ),
            schema_hint="{ summary: string, insights: string[] }",
        )
        if isinstance(narrative.get("summary"), str) and narrative["summary"].strip():
            execution["result"]["summary"] = narrative["summary"][:1000]
        if isinstance(narrative.get("insights"), list) and narrative["insights"]:
            execution["result"]["insights"] = [
                str(i) for i in narrative["insights"] if str(i).strip()
            ][:5]
        trace.append(
            {
                "step": "Narrator",
                "status": "completed",
                "durationMs": max(1, int((time.time() - narr_start) * 1000)),
                "summary": "Generated grounded executive narrative from verified Python output.",
            }
        )
    except Exception:
        trace.append(
            {
                "step": "Narrator",
                "status": "warning",
                "durationMs": max(1, int((time.time() - narr_start) * 1000)),
                "summary": "Used deterministic Python summary fallback.",
            }
        )

    execution["result"]["verification"]["executionTrace"] = trace
    execution["result"]["verification"]["responseTimeMs"] = int((time.time() - started) * 1000)

    return {
        "result": execution["result"],
        "model": model_meta["id"],
        "generatedAt": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/api/reports/generate")
async def generate_report(body: GenerateReportRequest, request: Request) -> Dict[str, Any]:
    _check_rate_limit(request)
    model_meta = _resolve_model(body.model)
    report = await _call_structured_ai(
        model_meta=model_meta,
        system_instruction="You are an executive business intelligence writer producing concise analytical reports grounded strictly in the provided metrics.",
        prompt_input=(
            f"Report Title: {body.title}\n"
            f"Focus: {body.focus}\n"
            f"Dataset: {_sanitize_filename(body.datasetName or 'active-dataset.csv')} ({body.rowCount} rows)\n"
            f"Columns: {json.dumps(body.columns[:30])}\n"
            f"Summary Stats: {json.dumps(body.summaryStats)}\n"
            f"Recent Analyses: {json.dumps(body.recentAnalyses[:6])}"
        ),
        schema_hint="{ title: string, description: string, executiveSummary: string, highlights: Array<{label: string, value: string, context?: string}>, keyFindings: string[], recommendations: string[], methodology: string }",
    )
    return {
        "report": report,
        "model": model_meta["id"],
        "generatedAt": datetime.now(timezone.utc).isoformat(),
    }


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8010"))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=False)
