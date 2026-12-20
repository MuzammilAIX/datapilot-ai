"""Gemini and OpenAI API client & model catalog for DataPilot AI Python backend."""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional

DEFAULT_GEMINI_MODEL = "gemini-helium"

SUPPORTED_MODELS: List[Dict[str, Any]] = [
    {
        "id": "gemini-helium",
        "provider": "gemini",
        "label": "Gemini Helium",
        "shortLabel": "Helium",
        "description": "Fast, balanced default for conversational BI analysis and report writing.",
        "tier": "standard",
        "pingThinkingLevel": "minimal",
    },
    {
        "id": "gemini-3.5-flash-lite",
        "provider": "gemini",
        "label": "Gemini 3.5 Flash Lite",
        "shortLabel": "Flash Lite",
        "description": "Lowest-latency model for quick schema queries and rapid exploration.",
        "tier": "standard",
        "pingThinkingLevel": "minimal",
    },
    {
        "id": "gemini-4-hydrogen",
        "provider": "gemini",
        "label": "Gemini 4 Hydrogen",
        "shortLabel": "Hydrogen",
        "description": "Enhanced multi-step reasoning for complex aggregations and trend narratives.",
        "tier": "standard",
        "pingThinkingLevel": "low",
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

_MODEL_MAP = {m["id"]: m for m in SUPPORTED_MODELS}


class AIProviderError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def resolve_model_id(requested: Optional[str], fallback: Optional[str] = None) -> str:
    candidate = (requested or "").strip()
    if candidate in _MODEL_MAP:
        return candidate
    env_fallback = (fallback or os.getenv("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL).strip()
    return env_fallback if env_fallback in _MODEL_MAP else DEFAULT_GEMINI_MODEL


def get_model_meta(model_id: str) -> Dict[str, Any]:
    return _MODEL_MAP.get(model_id, _MODEL_MAP[DEFAULT_GEMINI_MODEL])


def get_gemini_api_key() -> Optional[str]:
    key = (os.getenv("GEMINI_API_KEY") or "").strip()
    return key or None


def get_openai_api_key() -> Optional[str]:
    key = (os.getenv("OPENAI_API_KEY") or "").strip()
    return key or None


def safe_json_parse(raw: Optional[str]) -> Optional[Dict[str, Any]]:
    if not raw:
        return None
    trimmed = raw.strip()
    try:
        parsed = json.loads(trimmed)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        start = trimmed.find("{")
        end = trimmed.rfind("}")
        if start != -1 and end > start:
            try:
                parsed = json.loads(trimmed[start : end + 1])
                return parsed if isinstance(parsed, dict) else None
            except json.JSONDecodeError:
                return None
        return None


def _post_json(
    url: str,
    headers: Dict[str, str],
    payload: Dict[str, Any],
    timeout: float = 30.0,
) -> Dict[str, Any]:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _map_openai_http_error(status: int, model: str) -> AIProviderError:
    if status in (401, 403):
        return AIProviderError(
            status,
            "The OpenAI API key appears invalid or lacks permission. Please verify OPENAI_API_KEY in Settings > Secrets.",
        )
    if status == 404:
        return AIProviderError(
            status,
            f'OpenAI model "{model}" is unavailable for this API key. Try selecting GPT-4.1 Mini or GPT-4o Mini.',
        )
    if status == 429:
        return AIProviderError(
            status,
            "OpenAI rate limit or quota reached. Please check your OpenAI billing balance and try again.",
        )
    return AIProviderError(status if 400 <= status < 600 else 500, "OpenAI API request failed.")


def _map_gemini_http_error(status: int, raw_body: str) -> AIProviderError:
    if status == 403 or "PERMISSION_DENIED" in raw_body or "API_KEY_INVALID" in raw_body:
        return AIProviderError(
            403,
            "The Gemini API key appears invalid or lacks permission. Please verify GEMINI_API_KEY in Settings > Secrets.",
        )
    if status == 404 or "NOT_FOUND" in raw_body:
        return AIProviderError(
            404,
            "The selected Gemini model was not found or is unavailable for this API key. Try selecting Gemini Helium.",
        )
    if status == 429 or "RESOURCE_EXHAUSTED" in raw_body:
        return AIProviderError(
            429,
            "Gemini API rate limit reached. Please wait a moment and try again.",
        )
    return AIProviderError(
        status if 400 <= status < 600 else 500,
        "Unable to complete AI request right now. Please try again.",
    )


def _extract_gemini_text(data: Dict[str, Any]) -> str:
    if isinstance(data.get("output_text"), str):
        return data["output_text"]
    outputs = data.get("outputs")
    if isinstance(outputs, list):
        parts: List[str] = []
        for item in outputs:
            if isinstance(item, dict) and isinstance(item.get("text"), str):
                parts.append(item["text"])
        if parts:
            return "".join(parts)
    candidates = data.get("candidates")
    if isinstance(candidates, list) and candidates:
        content = candidates[0].get("content", {})
        parts = content.get("parts", [])
        if parts and isinstance(parts[0], dict) and isinstance(parts[0].get("text"), str):
            return parts[0]["text"]
    return ""


def call_gemini_interaction(
    api_key: str,
    payload: Dict[str, Any],
    max_retries: int = 2,
) -> Dict[str, Any]:
    url = "https://generativelanguage.googleapis.com/v1beta/interactions"
    headers = {
        "x-goog-api-key": api_key,
        "User-Agent": "aistudio-build",
    }
    attempt = 0
    while True:
        try:
            return _post_json(url, headers, payload, timeout=30.0)
        except urllib.error.HTTPError as err:
            raw_body = err.read().decode("utf-8", errors="replace") if err.fp else ""
            if attempt < max_retries and (
                err.code in (429, 502, 503, 504)
                or "UNAVAILABLE" in raw_body
                or "DEADLINE_EXCEEDED" in raw_body
            ):
                time.sleep(0.4 * (2**attempt))
                attempt += 1
                continue
            raise _map_gemini_http_error(err.code, raw_body) from err
        except Exception as exc:
            if attempt < max_retries:
                time.sleep(0.4 * (2**attempt))
                attempt += 1
                continue
            raise AIProviderError(502, "Unable to reach Gemini API right now. Please try again.") from exc


def call_openai_json(
    api_key: str,
    model: str,
    system_instruction: str,
    user_prompt: str,
    max_retries: int = 2,
) -> str:
    url = "https://api.openai.com/v1/chat/completions"
    headers = {"Authorization": f"Bearer {api_key}"}
    payload = {
        "model": model,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system_instruction},
            {"role": "user", "content": user_prompt},
        ],
    }
    attempt = 0
    while True:
        try:
            data = _post_json(url, headers, payload, timeout=30.0)
            choices = data.get("choices") or []
            if choices and isinstance(choices[0], dict):
                return str((choices[0].get("message") or {}).get("content") or "")
            return ""
        except urllib.error.HTTPError as err:
            if attempt < max_retries and err.code in (429, 502, 503, 504):
                time.sleep(0.4 * (2**attempt))
                attempt += 1
                continue
            raise _map_openai_http_error(err.code, model) from err
        except Exception as exc:
            if attempt < max_retries:
                time.sleep(0.4 * (2**attempt))
                attempt += 1
                continue
            raise AIProviderError(502, "Unable to reach OpenAI API right now. Please try again.") from exc


def call_structured_ai(
    model_id: str,
    system_instruction: str,
    prompt_input: str,
    schema: Dict[str, Any],
    schema_hint: str,
) -> str:
    meta = get_model_meta(model_id)
    if meta["provider"] == "openai":
        api_key = get_openai_api_key()
        if not api_key:
            raise AIProviderError(
                503,
                "OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to use OpenAI models.",
            )
        return call_openai_json(
            api_key=api_key,
            model=meta["id"],
            system_instruction=f"{system_instruction} Respond strictly with a valid JSON object matching this shape: {schema_hint}",
            user_prompt=prompt_input,
        )

    api_key = get_gemini_api_key()
    if not api_key:
        raise AIProviderError(
            503,
            "GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to use Gemini models.",
        )
    data = call_gemini_interaction(
        api_key=api_key,
        payload={
            "model": meta["id"],
            "system_instruction": system_instruction,
            "input": prompt_input,
            "store": False,
            "response_format": {
                "type": "text",
                "mime_type": "application/json",
                "schema": schema,
            },
        },
    )
    return _extract_gemini_text(data)


def ping_ai_model(model_id: str) -> Dict[str, Any]:
    meta = get_model_meta(model_id)
    started = time.time()
    if meta["provider"] == "openai":
        api_key = get_openai_api_key()
        if not api_key:
            raise AIProviderError(
                503,
                "OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to connect OpenAI models.",
            )
        reply = call_openai_json(
            api_key=api_key,
            model=meta["id"],
            system_instruction='Reply with a JSON object: {"status":"OK"}',
            user_prompt="Ping",
        )
        return {
            "ok": True,
            "provider": "openai",
            "model": meta["id"],
            "label": meta["label"],
            "tier": meta["tier"],
            "latencyMs": int((time.time() - started) * 1000),
            "reply": (reply or "OK").strip()[:60],
        }

    api_key = get_gemini_api_key()
    if not api_key:
        raise AIProviderError(
            503,
            "GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to connect Gemini models.",
        )
    data = call_gemini_interaction(
        api_key=api_key,
        payload={
            "model": meta["id"],
            "input": "Reply with exactly: OK",
            "generation_config": {
                "thinking_level": meta.get("pingThinkingLevel", "minimal"),
            },
            "store": False,
        },
    )
    reply = _extract_gemini_text(data).strip()[:60] or "OK"
    return {
        "ok": True,
        "provider": "gemini",
        "model": meta["id"],
        "label": meta["label"],
        "tier": meta["tier"],
        "latencyMs": int((time.time() - started) * 1000),
        "reply": reply,
    }
