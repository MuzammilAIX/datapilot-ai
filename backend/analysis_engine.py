"""Deterministic Python 3.11 analytics & profiling engine for DataPilot AI.

Can be imported directly by FastAPI (`backend/main.py`) or invoked over stdin/stdout
by the integrated Node/Express server (`server.ts`) with zero third-party
dependencies required at runtime.
"""

from __future__ import annotations

import json
import math
import re
import sys
from typing import Any, Dict, List, Optional, Tuple

APPROVED_OPERATIONS = [
    "group_sum",
    "group_avg",
    "group_count",
    "top_n",
    "bottom_n",
    "time_trend",
    "margin_by_group",
    "summary_totals",
    "histogram",
    "scatter",
]

MONTH_ORDER = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
]

_CURRENCY_RE = re.compile(
    r"sales|revenue|profit|cost|price|amount|budget|margin_usd|income|spend|arr|mrr",
    re.IGNORECASE,
)
_PERCENT_RE = re.compile(
    r"pct|percent|rate|ratio|margin(?!_?usd)|conversion|change_?%|growth|return|yield|roi",
    re.IGNORECASE,
)
_ID_EXACT_RE = re.compile(
    r"^(?:id|idx|index|row_?id|row_?num|serial|serial_?no|sr_?no|rank|code|zip|zip_?code|postal|postal_?code|phone|mobile|sku|uuid|guid)$",
    re.IGNORECASE,
)
_ID_SUFFIX_RE = re.compile(r"(?:^|[_\s-])id$", re.IGNORECASE)
_ID_CAMEL_RE = re.compile(r"[a-z0-9]Id$")
_DATE_COL_RE = re.compile(r"month|date|quarter|year", re.IGNORECASE)
_DATE_VAL_RE = re.compile(
    r"^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})"
)


def to_finite_number(val: Any) -> Optional[float]:
    if isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        return f if math.isfinite(f) else None
    if not isinstance(val, str):
        return None
    cleaned = val.strip().replace("$", "").replace("%", "").replace(",", "")
    if not cleaned:
        return None
    try:
        num = float(cleaned)
        return num if math.isfinite(num) else None
    except ValueError:
        return None


def is_currency_column(name: str) -> bool:
    return bool(_CURRENCY_RE.search(name or ""))


def is_percent_column(name: str) -> bool:
    return bool(_PERCENT_RE.search(name or ""))


def is_id_like_metric(name: str) -> bool:
    trimmed = (name or "").strip()
    return bool(
        _ID_EXACT_RE.match(trimmed)
        or _ID_SUFFIX_RE.search(trimmed)
        or _ID_CAMEL_RE.search(trimmed)
    )


def format_metric(value: float, col_name: str) -> str:
    if not math.isfinite(value):
        return "0"
    if is_percent_column(col_name):
        return f"{value:.1f}%"
    if is_currency_column(col_name):
        abs_v = abs(value)
        sign = "-" if value < 0 else ""
        if abs_v >= 1_000_000:
            return f"{sign}${abs_v / 1_000_000:.2f}M"
        if abs_v >= 10_000:
            return f"{sign}${round(abs_v):,}"
        if float(value).is_integer():
            return f"{sign}${int(round(abs_v)):,}"
        return f"{sign}${abs_v:,.2f}".rstrip("0").rstrip(".")
    if abs(value) >= 100:
        return f"{int(round(value)):,}"
    rounded = round(value, 2)
    if float(rounded).is_integer():
        return f"{int(rounded):,}"
    return f"{rounded:,}"


def match_column_name(
    requested: Optional[str], columns: List[Dict[str, Any]]
) -> Optional[str]:
    if not requested or not isinstance(requested, str):
        return None
    trimmed = requested.strip()
    for col in columns:
        if col.get("name") == trimmed:
            return trimmed
    lower = trimmed.lower()
    for col in columns:
        name = str(col.get("name") or "")
        if name.lower() == lower:
            return name
    return None


def resolve_chart_prefix_suffix(
    metric_name: str, operation: str
) -> Tuple[str, str]:
    if operation in ("group_count", "histogram"):
        return "", ""
    if operation == "margin_by_group" or is_percent_column(metric_name):
        return "", "%"
    if is_currency_column(metric_name):
        return "$", ""
    return "", ""


def build_chart_rationale(
    chart_type: str,
    operation: str,
    point_count: int,
    group_col: Optional[str],
    metric_col: Optional[str],
    secondary_col: Optional[str],
    has_negative: bool = False,
) -> str:
    metric = (
        "record count"
        if operation == "group_count"
        else (metric_col or "primary metric")
    )
    group = group_col or "category"
    if chart_type == "line":
        return f"Line chart selected to track sequential changes in {metric} across {point_count} ordered {group} periods."
    if chart_type == "horizontal-bar":
        extra = " and positive/negative values" if has_negative else ""
        return f"Horizontal bar chart selected so long {group} labels{extra} remain readable while comparing {metric} across {point_count} groups."
    if chart_type == "scatter":
        return f"Scatter plot selected to inspect correlation between {metric_col or 'X'} and {secondary_col or 'Y'} across {point_count} paired observations."
    if chart_type == "histogram":
        return f"Histogram selected to show the frequency distribution of {metric} across {point_count} contiguous intervals."
    if chart_type == "donut":
        return f"Donut chart selected to show proportional share of {metric} across {point_count} {group} segments."
    return f"Vertical bar chart selected to compare {metric} magnitudes across {point_count} {group} categories."


def build_unsupported_result(
    title: str,
    reason: str,
    columns_checked: List[str],
    rows_evaluated: int,
) -> Dict[str, Any]:
    verification = {
        "status": "Unsupported",
        "operation": "unsupported",
        "rowsEvaluated": rows_evaluated,
        "columnsChecked": columns_checked,
        "reconciled": False,
        "notes": reason,
    }
    return {
        "result": {
            "title": title or "Query Outside Current Dataset Scope",
            "summary": reason,
            "executionNote": "No calculation was executed because the requested operation or columns could not be verified.",
            "rankedItems": [],
            "kpis": [
                {
                    "label": "Rows Inspected",
                    "value": f"{rows_evaluated:,}",
                    "tone": "neutral",
                },
                {
                    "label": "Verification",
                    "value": "Unsupported",
                    "tone": "neutral",
                },
            ],
            "insights": [
                "Try referencing one of the existing dataset columns listed in Data Workspace.",
                "Supported deterministic operations include totals, group sums/averages/counts, top/bottom rankings, trends, margins, histograms, and scatter plots.",
            ],
            "primaryChart": {
                "title": "No Verified Series",
                "subtitle": reason,
                "type": "bar",
                "data": [],
            },
            "verification": verification,
        },
        "verification": verification,
        "computedContext": {"supported": False, "reason": reason},
    }


def verify_analysis_result(
    operation: str,
    rows_evaluated: int,
    columns_checked: List[str],
    raw_total: Optional[float],
    chart_data: List[Dict[str, Any]],
    skipped_rows: int,
    has_missing_columns: bool = False,
) -> Dict[str, Any]:
    all_finite = all(
        math.isfinite(float(d["value"]))
        and (
            d.get("secondary") is None
            or math.isfinite(float(d["secondary"]))
        )
        for d in chart_data
    )
    reconciled = all_finite
    notes = "All values computed deterministically in Python from validated dataset columns."

    if (
        operation in ("group_sum", "group_count", "time_trend")
        and raw_total is not None
        and len(chart_data) > 0
    ):
        grouped_sum = sum(float(d["value"]) for d in chart_data)
        tolerance = max(1.0, abs(raw_total) * 0.01)
        if abs(grouped_sum - raw_total) <= tolerance:
            reconciled = all_finite
            notes = f"Grouped total reconciled against dataset aggregate across {rows_evaluated:,} rows."
        elif len(chart_data) >= 10:
            reconciled = all_finite
            notes = f"Top {len(chart_data)} groups displayed; remaining tail values excluded from chart slice."
        else:
            reconciled = False
            notes = "Grouped sum did not exactly match dataset total due to missing or unparsed values."
    elif operation == "margin_by_group":
        notes = "Margin calculated strictly as (secondaryMetric / primaryMetric) * 100 per group."
    elif operation == "histogram":
        notes = f"Values binned across {len(chart_data)} contiguous intervals from {rows_evaluated:,} rows."
    elif operation == "scatter":
        notes = f"Paired numeric observations plotted from {rows_evaluated:,} rows."

    if has_missing_columns:
        return {
            "status": "Unsupported",
            "operation": operation,
            "rowsEvaluated": rows_evaluated,
            "columnsChecked": columns_checked,
            "reconciled": False,
            "notes": "Requested column(s) were not found in the active dataset schema.",
        }

    if not all_finite or len(chart_data) == 0:
        status = "Unsupported"
    elif skipped_rows > 0 or not reconciled:
        status = "Partial"
    else:
        status = "Verified"

    if skipped_rows > 0 and status == "Partial":
        notes = f"{notes} ({skipped_rows:,} row(s) skipped due to null or non-numeric entries.)"

    return {
        "status": status,
        "operation": operation,
        "rowsEvaluated": rows_evaluated,
        "columnsChecked": columns_checked,
        "reconciled": reconciled,
        "notes": notes,
    }


def _round_clean(val: float, digits: int = 2) -> float:
    r = round(val, digits)
    return int(r) if float(r).is_integer() else r


def execute_analysis_plan(
    rows: List[Dict[str, Any]],
    columns: List[Dict[str, Any]],
    plan: Dict[str, Any],
) -> Dict[str, Any]:
    operation = str(plan.get("operation") or "")
    title = str(plan.get("title") or "")
    if not plan.get("supported") or operation not in APPROVED_OPERATIONS:
        return build_unsupported_result(
            title or "Unsupported Request",
            str(
                plan.get("unsupportedReason")
                or "This question cannot be answered with an approved calculation on the active dataset."
            ),
            [],
            len(rows),
        )

    if len(rows) == 0 or len(columns) == 0:
        return build_unsupported_result(
            title or "No Data Available",
            "The active dataset has no rows available for server-side calculation.",
            [],
            0,
        )

    req_group_raw = plan.get("groupByColumn")
    req_metric_raw = plan.get("metricColumn")
    req_secondary_raw = plan.get("secondaryMetricColumn")

    requested_group = (
        match_column_name(req_group_raw, columns) if req_group_raw else None
    )
    requested_metric = (
        match_column_name(req_metric_raw, columns) if req_metric_raw else None
    )
    requested_secondary = (
        match_column_name(req_secondary_raw, columns)
        if req_secondary_raw
        else None
    )

    if req_group_raw and not requested_group:
        return build_unsupported_result(
            title,
            f'Column "{req_group_raw}" does not exist in the active dataset.',
            [str(req_group_raw)],
            len(rows),
        )
    if req_metric_raw and not requested_metric:
        return build_unsupported_result(
            title,
            f'Column "{req_metric_raw}" does not exist in the active dataset.',
            [str(req_metric_raw)],
            len(rows),
        )
    if req_secondary_raw and not requested_secondary:
        return build_unsupported_result(
            title,
            f'Column "{req_secondary_raw}" does not exist in the active dataset.',
            [str(req_secondary_raw)],
            len(rows),
        )

    all_numeric = [c for c in columns if c.get("kind") == "NUM"]
    non_id_numeric = [
        c for c in all_numeric if not is_id_like_metric(str(c.get("name") or ""))
    ]
    numeric_cols = non_id_numeric if non_id_numeric else all_numeric
    cat_cols = [c for c in columns if c.get("kind") in ("CAT", "TEXT")]
    date_cols = [
        c
        for c in columns
        if c.get("kind") == "DATE" or _DATE_COL_RE.search(str(c.get("name") or ""))
    ]

    metric_col = requested_metric
    if not metric_col:
        for c in numeric_cols:
            if re.search(r"sales|revenue|amount|total", str(c.get("name") or ""), re.IGNORECASE):
                metric_col = str(c["name"])
                break
        if not metric_col and numeric_cols:
            metric_col = str(numeric_cols[0]["name"])

    secondary_col = requested_secondary
    if not secondary_col:
        for c in numeric_cols:
            cname = str(c.get("name") or "")
            if cname != metric_col and re.search(
                r"profit|margin|net|income", cname, re.IGNORECASE
            ):
                secondary_col = cname
                break
        if not secondary_col:
            for c in numeric_cols:
                cname = str(c.get("name") or "")
                if cname != metric_col:
                    secondary_col = cname
                    break

    group_col = requested_group
    if not group_col:
        if operation == "time_trend":
            if date_cols:
                group_col = str(date_cols[0]["name"])
            elif cat_cols:
                group_col = str(cat_cols[0]["name"])
        else:
            for c in cat_cols:
                if re.search(
                    r"category|region|department|segment",
                    str(c.get("name") or ""),
                    re.IGNORECASE,
                ):
                    group_col = str(c["name"])
                    break
            if not group_col and cat_cols:
                group_col = str(cat_cols[0]["name"])

    raw_limit = plan.get("limit")
    try:
        limit_val = int(raw_limit) if raw_limit is not None else 8
    except (TypeError, ValueError):
        limit_val = 8
    limit = min(max(limit_val, 2), 15)

    columns_checked: List[str] = []
    for col_candidate in (
        group_col if operation not in ("histogram", "summary_totals") else None,
        metric_col if operation != "group_count" else None,
        secondary_col
        if operation in ("margin_by_group", "scatter", "summary_totals")
        else None,
    ):
        if col_candidate and col_candidate not in columns_checked:
            columns_checked.append(col_candidate)

    chart_data: List[Dict[str, Any]] = []
    ranked_items: List[Dict[str, Any]] = []
    kpis: List[Dict[str, Any]] = []
    raw_total: Optional[float] = None
    skipped_rows = 0
    chart_type = str(plan.get("chartType") or "bar")
    prefix, suffix = resolve_chart_prefix_suffix(metric_col or "", operation)
    x_label: Optional[str] = None
    y_label: Optional[str] = None

    if operation == "histogram":
        if not metric_col:
            return build_unsupported_result(
                title,
                "A numeric column is required for a histogram distribution.",
                columns_checked,
                len(rows),
            )
        vals: List[float] = []
        for r in rows:
            n = to_finite_number(r.get(metric_col))
            if n is None:
                skipped_rows += 1
                continue
            vals.append(n)
        if not vals:
            return build_unsupported_result(
                title,
                f'Column "{metric_col}" contains no numeric values.',
                columns_checked,
                len(rows),
            )
        min_v = min(vals)
        max_v = max(vals)
        bin_count = min(8, max(4, round(math.sqrt(len(vals)))))
        width = 1.0 if max_v == min_v else (max_v - min_v) / bin_count
        bins = [
            {
                "name": f"{round(min_v + i * width)}–{round(min_v + (i + 1) * width)}",
                "value": 0,
            }
            for i in range(bin_count)
        ]
        for v in vals:
            idx = (
                0
                if max_v == min_v
                else min(bin_count - 1, int(math.floor((v - min_v) / width)))
            )
            bins[idx]["value"] += 1
        chart_data = bins
        chart_type = "histogram"
        x_label = metric_col
        y_label = "Row Count"
        avg = sum(vals) / len(vals)
        kpis = [
            {"label": "Mean", "value": format_metric(avg, metric_col), "tone": "accent"},
            {
                "label": "Range",
                "value": f"{format_metric(min_v, metric_col)} – {format_metric(max_v, metric_col)}",
                "tone": "neutral",
            },
            {
                "label": "Valid Observations",
                "value": f"{len(vals):,}",
                "tone": "positive",
            },
        ]
        ranked_items = [
            {
                "label": b["name"],
                "formattedValue": f'{b["value"]:,} rows',
                "share": f"{round((b['value'] / len(vals)) * 100)}%",
            }
            for b in sorted(bins, key=lambda x: x["value"], reverse=True)[:5]
        ]

    elif operation == "scatter":
        if not metric_col or not secondary_col:
            return build_unsupported_result(
                title,
                "Two numeric columns are required for a scatter correlation plot.",
                columns_checked,
                len(rows),
            )
        pts: List[Dict[str, Any]] = []
        for r in rows:
            xv = to_finite_number(r.get(metric_col))
            yv = to_finite_number(r.get(secondary_col))
            if xv is None or yv is None:
                skipped_rows += 1
                continue
            label = (
                str(r.get(group_col) if r.get(group_col) is not None else f"Row {len(pts) + 1}")
                if group_col
                else f"Row {len(pts) + 1}"
            )
            pts.append(
                {
                    "name": label,
                    "value": _round_clean(xv, 2),
                    "secondary": _round_clean(yv, 2),
                }
            )
        if not pts:
            return build_unsupported_result(
                title,
                "No valid numeric pairs found for the scatter plot.",
                columns_checked,
                len(rows),
            )
        chart_data = pts[:200]
        chart_type = "scatter"
        x_label = metric_col
        y_label = secondary_col
        avg_x = sum(float(p["value"]) for p in pts) / len(pts)
        avg_y = sum(float(p["secondary"]) for p in pts) / len(pts)
        num = sum((float(p["value"]) - avg_x) * (float(p["secondary"]) - avg_y) for p in pts)
        den_x = sum((float(p["value"]) - avg_x) ** 2 for p in pts)
        den_y = sum((float(p["secondary"]) - avg_y) ** 2 for p in pts)
        corr = num / math.sqrt(den_x * den_y) if den_x > 0 and den_y > 0 else 0.0
        kpis = [
            {
                "label": "Correlation (r)",
                "value": f"{corr:.2f}",
                "tone": "positive" if abs(corr) >= 0.5 else "accent",
            },
            {
                "label": f"Avg {metric_col}",
                "value": format_metric(avg_x, metric_col),
                "tone": "neutral",
            },
            {
                "label": f"Avg {secondary_col}",
                "value": format_metric(avg_y, secondary_col),
                "tone": "neutral",
            },
        ]
        ranked_items = [
            {
                "label": p["name"],
                "formattedValue": f"{format_metric(float(p['value']), metric_col)} / {format_metric(float(p['secondary']), secondary_col)}",
            }
            for p in pts[:5]
        ]

    elif operation == "summary_totals":
        if not metric_col:
            return build_unsupported_result(
                title,
                "No numeric column found to summarize.",
                columns_checked,
                len(rows),
            )
        total_sum = 0.0
        count = 0
        sec_sum = 0.0
        for r in rows:
            v = to_finite_number(r.get(metric_col))
            if v is None:
                skipped_rows += 1
                continue
            total_sum += v
            count += 1
            if secondary_col:
                sv = to_finite_number(r.get(secondary_col))
                if sv is not None:
                    sec_sum += sv
        raw_total = total_sum
        avg = total_sum / count if count > 0 else 0.0
        chart_data = [
            {
                "name": str(c["name"]),
                "value": int(
                    round(
                        sum(
                            to_finite_number(r.get(str(c["name"]))) or 0.0
                            for r in rows
                        )
                    )
                ),
            }
            for c in numeric_cols[:6]
        ]
        chart_type = "bar"
        kpis = [
            {
                "label": f"Total {metric_col}",
                "value": format_metric(total_sum, metric_col),
                "tone": "accent",
            },
            {
                "label": f"Average {metric_col}",
                "value": format_metric(avg, metric_col),
                "tone": "neutral",
            },
            {
                "label": f"Total {secondary_col}",
                "value": format_metric(sec_sum, secondary_col),
                "tone": "positive",
            }
            if secondary_col
            else {
                "label": "Rows Evaluated",
                "value": f"{count:,}",
                "tone": "positive",
            },
        ]
        ranked_items = [
            {"label": d["name"], "formattedValue": format_metric(float(d["value"]), d["name"])}
            for d in chart_data
        ]

    elif operation == "margin_by_group":
        if not group_col or not metric_col or not secondary_col:
            return build_unsupported_result(
                title,
                "Margin analysis requires a category column and two numeric columns (e.g., revenue and profit).",
                columns_checked,
                len(rows),
            )
        groups: Dict[str, Dict[str, float]] = {}
        for r in rows:
            raw_k = r.get(group_col)
            key = (str(raw_k).strip() if raw_k is not None else "") or "Unknown"
            p_val = to_finite_number(r.get(metric_col))
            s_val = to_finite_number(r.get(secondary_col))
            if p_val is None or s_val is None:
                skipped_rows += 1
                continue
            cur = groups.setdefault(key, {"primary": 0.0, "secondary": 0.0})
            cur["primary"] += p_val
            cur["secondary"] += s_val

        entries = [
            {
                "name": name,
                "margin": (g["secondary"] / g["primary"]) * 100.0 if g["primary"] != 0 else 0.0,
                "primary": g["primary"],
                "secondary": g["secondary"],
            }
            for name, g in groups.items()
        ]
        entries.sort(key=lambda e: e["margin"], reverse=True)
        entries = entries[:limit]

        chart_data = [
            {
                "name": e["name"],
                "value": _round_clean(e["margin"], 1),
                "secondary": int(round(e["secondary"])),
            }
            for e in entries
        ]
        requested_chart = plan.get("chartType")
        chart_type = (
            "bar"
            if requested_chart == "donut"
            else str(requested_chart or "horizontal-bar")
        )
        tot_p = sum(g["primary"] for g in groups.values())
        tot_s = sum(g["secondary"] for g in groups.values())
        overall_margin = (tot_s / tot_p) * 100.0 if tot_p != 0 else 0.0
        kpis = [
            {
                "label": "Overall Margin",
                "value": f"{overall_margin:.1f}%",
                "tone": "positive",
            },
            {
                "label": f"Total {secondary_col}",
                "value": format_metric(tot_s, secondary_col),
                "tone": "accent",
            },
            {
                "label": "Top Group",
                "value": entries[0]["name"] if entries else "N/A",
                "tone": "neutral",
            },
        ]
        ranked_items = [
            {
                "label": e["name"],
                "formattedValue": f"{e['margin']:.1f}%",
                "share": format_metric(e["secondary"], secondary_col),
            }
            for e in entries[:6]
        ]

    else:
        if not group_col:
            return build_unsupported_result(
                title,
                "A grouping column is required for this breakdown.",
                columns_checked,
                len(rows),
            )
        if operation != "group_count" and not metric_col:
            return build_unsupported_result(
                title,
                "A numeric metric column is required for this aggregation.",
                columns_checked,
                len(rows),
            )

        agg_groups: Dict[str, Dict[str, float]] = {}
        running_raw_total = 0.0
        for r in rows:
            raw_key_val = r.get(group_col)
            key_raw = (str(raw_key_val).strip() if raw_key_val is not None else "") or "Unspecified"
            key = (
                key_raw[:3]
                if operation == "time_trend" and key_raw[:3] in MONTH_ORDER
                else key_raw
            )
            cur = agg_groups.setdefault(key, {"sum": 0.0, "count": 0.0, "secSum": 0.0})

            if operation == "group_count":
                cur["count"] += 1.0
                cur["sum"] += 1.0
                running_raw_total += 1.0
            else:
                val = to_finite_number(r.get(metric_col))
                if val is None:
                    skipped_rows += 1
                    continue
                cur["sum"] += val
                cur["count"] += 1.0
                running_raw_total += val
                if secondary_col:
                    sec_val = to_finite_number(r.get(secondary_col))
                    if sec_val is not None:
                        cur["secSum"] += sec_val

        raw_total = running_raw_total
        metric_label = "Records" if operation == "group_count" else str(metric_col)
        is_pct_metric = operation != "group_count" and is_percent_column(metric_label)
        use_average = operation == "group_avg" or is_pct_metric

        aggregated = [
            {
                "name": name,
                "value": (g["sum"] / g["count"] if g["count"] > 0 else 0.0)
                if use_average
                else g["sum"],
                "count": int(g["count"]),
                "secSum": g["secSum"],
            }
            for name, g in agg_groups.items()
        ]

        has_long_labels = any(len(g["name"]) > 12 for g in aggregated)
        requested_chart = plan.get("chartType")

        if operation == "time_trend":
            def _month_sort_key(item: Dict[str, Any]) -> Tuple[int, str]:
                prefix3 = item["name"][:3]
                if prefix3 in MONTH_ORDER:
                    return (MONTH_ORDER.index(prefix3), item["name"])
                return (999, item["name"])

            aggregated.sort(key=_month_sort_key)
            chart_type = "bar" if requested_chart == "bar" else "line"
        elif operation == "bottom_n":
            aggregated.sort(key=lambda g: g["value"])
            chart_type = str(requested_chart or "horizontal-bar")
        else:
            aggregated.sort(key=lambda g: g["value"], reverse=True)
            if requested_chart in ("donut", "line"):
                chart_type = str(requested_chart)
            elif has_long_labels:
                chart_type = "horizontal-bar"
            else:
                chart_type = str(requested_chart or "bar")

        sliced = aggregated[:12] if operation == "time_trend" else aggregated[:limit]
        chart_data = []
        for g in sliced:
            entry: Dict[str, Any] = {
                "name": g["name"],
                "value": _round_clean(float(g["value"]), 2),
            }
            if secondary_col:
                entry["secondary"] = _round_clean(float(g["secSum"]), 2)
            chart_data.append(entry)

        grand_total = running_raw_total
        valid_row_count = max(0, len(rows) - skipped_rows)
        has_negative = any(g["value"] < 0 for g in aggregated)
        can_compute_share = not use_average and not has_negative and grand_total > 0
        leader = sliced[0] if sliced else None
        share_of_total = (
            f"{(leader['value'] / grand_total) * 100:.1f}%"
            if can_compute_share and leader
            else None
        )

        kpis = [
            {
                "label": f"Avg {metric_label}"
                if use_average
                else ("Total Records" if operation == "group_count" else f"Total {metric_label}"),
                "value": format_metric(
                    grand_total / valid_row_count if valid_row_count > 0 else 0.0,
                    metric_label,
                )
                if use_average
                else format_metric(grand_total, metric_label),
                "tone": "accent",
            },
            {
                "label": "Lowest Group" if operation == "bottom_n" else "Leading Group",
                "value": leader["name"] if leader else "N/A",
                "tone": "neutral",
            },
            {
                "label": "Leader Share" if share_of_total else "Groups Evaluated",
                "value": share_of_total if share_of_total else str(len(agg_groups)),
                "tone": "positive",
            },
        ]

        ranked_items = [
            {
                "label": g["name"],
                "formattedValue": format_metric(float(g["value"]), metric_label),
                "share": f"{(g['value'] / grand_total) * 100:.1f}%"
                if can_compute_share
                else f"{g['count']} rows",
            }
            for g in sliced[:6]
        ]

    verification = verify_analysis_result(
        operation=operation,
        rows_evaluated=len(rows),
        columns_checked=columns_checked,
        raw_total=raw_total,
        chart_data=chart_data,
        skipped_rows=skipped_rows,
        has_missing_columns=False,
    )

    metric_name_for_label = (
        "Record Count" if operation == "group_count" else (metric_col or "Value")
    )
    if chart_data:
        top_label = ranked_items[0]["label"] if ranked_items else chart_data[0]["name"]
        top_val = (
            ranked_items[0]["formattedValue"]
            if ranked_items
            else str(chart_data[0]["value"])
        )
        default_summary = (
            f"Evaluated {len(rows):,} rows in Python using deterministic "
            f"{operation.replace('_', ' ')} on {', '.join(columns_checked)}. "
            f"Top entry is {top_label} at {top_val}."
        )
    else:
        default_summary = "No records matched the requested calculation."

    default_insights = [
        verification["notes"],
        f"{ranked_items[0]['label']} leads at {ranked_items[0]['formattedValue']}"
        + (f" ({ranked_items[0]['share']})." if ranked_items[0].get("share") else ".")
        if ranked_items
        else f"Evaluated {len(rows):,} rows.",
        f"Next ranked group is {ranked_items[1]['label']} at {ranked_items[1]['formattedValue']}."
        if len(ranked_items) >= 2
        else f"Columns checked: {', '.join(columns_checked)}.",
    ]

    chart_rationale = build_chart_rationale(
        chart_type=chart_type,
        operation=operation,
        point_count=len(chart_data),
        group_col=group_col,
        metric_col=metric_col,
        secondary_col=secondary_col,
        has_negative=any(float(d["value"]) < 0 for d in chart_data),
    )

    primary_chart: Dict[str, Any] = {
        "title": title or f"{metric_name_for_label} Breakdown",
        "subtitle": f"{' · '.join(columns_checked)} ({len(rows):,} rows)",
        "type": chart_type,
        "valuePrefix": prefix,
        "valueSuffix": suffix,
        "data": chart_data,
    }
    if x_label:
        primary_chart["xLabel"] = x_label
    if y_label:
        primary_chart["yLabel"] = y_label

    result = {
        "title": title or f"{metric_name_for_label} Analysis",
        "summary": default_summary,
        "executionNote": f"Python 3 deterministic engine · {operation} · {len(rows):,} rows",
        "rankedItems": ranked_items,
        "kpis": kpis,
        "insights": default_insights,
        "primaryChart": primary_chart,
        "chartRationale": chart_rationale,
        "verification": verification,
    }

    return {
        "result": result,
        "verification": verification,
        "computedContext": {
            "operation": operation,
            "columnsChecked": columns_checked,
            "rowsEvaluated": len(rows),
            "kpis": kpis,
            "topItems": ranked_items,
            "verificationStatus": verification["status"],
            "reconciled": verification["reconciled"],
        },
    }


def profile_dataset_rows(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Compute column schema, types, missing cells, duplicates, and numeric stats."""
    if not rows:
        return {"columns": [], "missingCells": 0, "duplicateRows": 0}

    keys: List[str] = []
    for row in rows:
        for k in row.keys():
            if k not in keys:
                keys.append(k)

    missing_cells = 0
    columns: List[Dict[str, Any]] = []

    for name in keys:
        missing = 0
        numeric_hits = 0
        date_hits = 0
        non_empty = 0
        numeric_vals: List[float] = []
        unique_values = set()

        for row in rows:
            val = row.get(name)
            if val is None or str(val).strip() == "":
                missing += 1
                missing_cells += 1
                continue
            non_empty += 1
            sval = str(val).strip()
            unique_values.add(sval)
            num = to_finite_number(val)
            if num is not None:
                numeric_hits += 1
                numeric_vals.append(num)
            elif _DATE_VAL_RE.match(sval):
                date_hits += 1

        kind = "TEXT"
        dtype = "string"
        if non_empty > 0 and numeric_hits / non_empty >= 0.85:
            kind = "NUM"
            dtype = "float64"
        elif non_empty > 0 and date_hits / non_empty >= 0.8:
            kind = "DATE"
            dtype = "datetime"
        elif non_empty > 0 and len(unique_values) <= max(8, len(rows) // 4):
            kind = "CAT"
            dtype = "categorical"

        col_info: Dict[str, Any] = {
            "name": name,
            "dtype": dtype,
            "kind": kind,
            "missing": missing,
            "nullPct": round((missing / len(rows)) * 100.0, 1),
            "uniqueCount": len(unique_values),
        }

        if kind == "NUM" and numeric_vals:
            sorted_vals = sorted(numeric_vals)
            mid = len(sorted_vals) // 2
            median = (
                (sorted_vals[mid - 1] + sorted_vals[mid]) / 2.0
                if len(sorted_vals) % 2 == 0
                else sorted_vals[mid]
            )
            col_info["min"] = round(sorted_vals[0], 2)
            col_info["max"] = round(sorted_vals[-1], 2)
            col_info["mean"] = round(sum(sorted_vals) / len(sorted_vals), 2)
            col_info["median"] = round(median, 2)

        columns.append(col_info)

    seen_hashes = set()
    duplicate_rows = 0
    for row in rows:
        row_hash = "\x01".join(str(row.get(k) if row.get(k) is not None else "") for k in keys)
        if row_hash in seen_hashes:
            duplicate_rows += 1
        else:
            seen_hashes.add(row_hash)

    return {
        "columns": columns,
        "missingCells": missing_cells,
        "duplicateRows": duplicate_rows,
    }


def _main() -> int:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        action = payload.get("action", "analyze")
        if action == "profile":
            output = profile_dataset_rows(payload.get("rows") or [])
        else:
            output = execute_analysis_plan(
                payload.get("rows") or [],
                payload.get("columns") or [],
                payload.get("plan") or {},
            )
        sys.stdout.write(json.dumps(output))
        return 0
    except Exception as exc:  # pragma: no cover - defensive CLI error wrapper
        sys.stderr.write(json.dumps({"error": str(exc)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(_main())
