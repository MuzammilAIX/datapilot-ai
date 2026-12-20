import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from analysis_engine import (
    execute_analysis_plan,
    profile_dataset_rows,
    verify_analysis_result,
)

SAMPLE_ROWS = [
    {"Month": "Jan", "Category": "Software", "Product": "CRM Pro", "Revenue": 12000, "Profit": 4800, "Units": 40},
    {"Month": "Feb", "Category": "Hardware", "Product": "Server X", "Revenue": 18000, "Profit": 3600, "Units": 12},
    {"Month": "Mar", "Category": "Software", "Product": "BI Suite", "Revenue": 15000, "Profit": 6750, "Units": 50},
    {"Month": "Apr", "Category": "Services", "Product": "Onboarding", "Revenue": 9000, "Profit": 4500, "Units": 18},
    {"Month": "May", "Category": "Hardware", "Product": "Edge Box", "Revenue": 6000, "Profit": 1200, "Units": 10},
    {"Month": "Jun", "Category": "Software", "Product": "CRM Pro", "Revenue": 20000, "Profit": 9000, "Units": 62},
]


class TestAnalysisEngine(unittest.TestCase):
    def setUp(self) -> None:
        self.profile = profile_dataset_rows(SAMPLE_ROWS)
        self.columns = self.profile["columns"]

    def test_profile_dataset_rows(self) -> None:
        rows = [
            {"Category": "A", "Value": 10},
            {"Category": "A", "Value": 10},
            {"Category": "B", "Value": 30},
            {"Category": "C", "Value": None},
        ]
        prof = profile_dataset_rows(rows)
        self.assertEqual(prof["duplicateRows"], 1)
        self.assertEqual(prof["missingCells"], 1)
        val_col = next(c for c in prof["columns"] if c["name"] == "Value")
        self.assertEqual(val_col["kind"], "NUM")
        self.assertEqual(val_col["min"], 10)
        self.assertEqual(val_col["max"], 30)
        self.assertAlmostEqual(val_col["mean"], 16.67, places=1)
        self.assertEqual(val_col["median"], 10)
        self.assertEqual(val_col["nullPct"], 25.0)

    def test_group_sum_reconciles(self) -> None:
        out = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "group_sum",
                "title": "Revenue by Category",
                "groupByColumn": "Category",
                "metricColumn": "Revenue",
                "chartType": "bar",
            },
        )
        self.assertEqual(out["verification"]["status"], "Verified")
        self.assertTrue(out["verification"]["reconciled"])
        chart = {d["name"]: d["value"] for d in out["result"]["primaryChart"]["data"]}
        self.assertEqual(chart["Software"], 47000)
        self.assertEqual(sum(chart.values()), 80000)

    def test_group_avg_count_top_bottom(self) -> None:
        avg_out = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "group_avg",
                "title": "Average Revenue",
                "groupByColumn": "Category",
                "metricColumn": "Revenue",
            },
        )
        self.assertEqual(avg_out["result"]["primaryChart"]["data"][0]["name"], "Software")
        self.assertAlmostEqual(avg_out["result"]["primaryChart"]["data"][0]["value"], 15666.67, places=1)

        count_out = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "group_count",
                "title": "Records by Category",
                "groupByColumn": "Category",
            },
        )
        sw = next(d for d in count_out["result"]["primaryChart"]["data"] if d["name"] == "Software")
        self.assertEqual(sw["value"], 3)

        top_out = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "top_n",
                "title": "Top Products",
                "groupByColumn": "Product",
                "metricColumn": "Revenue",
                "limit": 2,
            },
        )
        self.assertEqual(len(top_out["result"]["primaryChart"]["data"]), 2)
        self.assertEqual(top_out["result"]["primaryChart"]["data"][0]["name"], "CRM Pro")

        bot_out = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "bottom_n",
                "title": "Lowest Products",
                "groupByColumn": "Product",
                "metricColumn": "Revenue",
                "limit": 2,
            },
        )
        self.assertEqual(bot_out["result"]["primaryChart"]["data"][0]["name"], "Edge Box")

    def test_time_trend_and_margin(self) -> None:
        trend = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "time_trend",
                "title": "Monthly Revenue Trend",
                "groupByColumn": "Month",
                "metricColumn": "Revenue",
            },
        )
        self.assertEqual(trend["verification"]["status"], "Verified")
        self.assertEqual(trend["result"]["primaryChart"]["type"], "line")
        self.assertEqual(
            [d["name"] for d in trend["result"]["primaryChart"]["data"]],
            ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
        )

        margin = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "margin_by_group",
                "title": "Profit Margin",
                "groupByColumn": "Category",
                "metricColumn": "Revenue",
                "secondaryMetricColumn": "Profit",
            },
        )
        self.assertEqual(margin["result"]["primaryChart"]["valueSuffix"], "%")
        self.assertEqual(margin["result"]["primaryChart"]["data"][0]["name"], "Services")
        self.assertAlmostEqual(margin["result"]["primaryChart"]["data"][0]["value"], 50.0, places=1)

    def test_totals_histogram_scatter(self) -> None:
        totals = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "summary_totals",
                "title": "Headline Totals",
                "metricColumn": "Revenue",
                "secondaryMetricColumn": "Profit",
            },
        )
        self.assertEqual(totals["result"]["kpis"][0]["value"], "$80,000")

        hist = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "histogram",
                "title": "Revenue Distribution",
                "metricColumn": "Revenue",
            },
        )
        self.assertEqual(hist["result"]["primaryChart"]["type"], "histogram")
        self.assertEqual(sum(d["value"] for d in hist["result"]["primaryChart"]["data"]), 6)

        scatter = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "scatter",
                "title": "Revenue vs Profit",
                "metricColumn": "Revenue",
                "secondaryMetricColumn": "Profit",
                "groupByColumn": "Product",
            },
        )
        self.assertEqual(scatter["result"]["primaryChart"]["type"], "scatter")
        self.assertEqual(len(scatter["result"]["primaryChart"]["data"]), 6)

    def test_safe_refusals_and_partial_verification(self) -> None:
        missing = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "group_sum",
                "title": "Invalid Query",
                "groupByColumn": "NonExistentRegion",
                "metricColumn": "Revenue",
            },
        )
        self.assertEqual(missing["verification"]["status"], "Unsupported")
        self.assertFalse(missing["verification"]["reconciled"])
        self.assertEqual(missing["result"]["primaryChart"]["data"], [])

        empty = execute_analysis_plan(
            [],
            self.columns,
            {
                "supported": True,
                "operation": "group_sum",
                "title": "Empty",
                "groupByColumn": "Category",
                "metricColumn": "Revenue",
            },
        )
        self.assertEqual(empty["verification"]["status"], "Unsupported")
        self.assertEqual(empty["verification"]["rowsEvaluated"], 0)

        v = verify_analysis_result(
            operation="group_sum",
            rows_evaluated=5,
            columns_checked=["Category", "Revenue"],
            raw_total=1000,
            chart_data=[{"name": "A", "value": 400}],
            skipped_rows=1,
            has_missing_columns=False,
        )
        self.assertEqual(v["status"], "Partial")
        self.assertFalse(v["reconciled"])

        stock_rows = [
            {"Company": "Fauji Fertilizer", "Change_Pct": 5.0},
            {"Company": "Fauji Fertilizer", "Change_Pct": 2.5},
            {"Company": "Engro Corporation", "Change_Pct": 3.0},
            {"Company": "Oil & Gas Development Co", "Change_Pct": -4.0},
        ]
        stock_cols = profile_dataset_rows(stock_rows)["columns"]
        out = execute_analysis_plan(
            stock_rows,
            stock_cols,
            {
                "supported": True,
                "operation": "top_n",
                "title": "Top Performing Companies",
                "groupByColumn": "Company",
                "metricColumn": "Change_Pct",
                "limit": 5,
            },
        )
        self.assertEqual(out["result"]["primaryChart"]["type"], "horizontal-bar")
        self.assertEqual(out["result"]["primaryChart"]["data"][0]["value"], 3.75)
        self.assertEqual(out["result"]["kpis"][0]["label"], "Avg Change_Pct")
        self.assertFalse(any(k["label"] == "Leader Share" for k in out["result"]["kpis"]))


if __name__ == "__main__":
    unittest.main()
