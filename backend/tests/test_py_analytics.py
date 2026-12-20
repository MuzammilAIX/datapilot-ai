import unittest
from pathlib import Path
import sys

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from py_analytics import execute_analysis_plan, profile_dataset_rows


SAMPLE_ROWS = [
    {"Month": "Jan", "Category": "Software", "Product": "CRM Pro", "Revenue": 12000, "Profit": 4800, "Units": 40},
    {"Month": "Feb", "Category": "Hardware", "Product": "Server X", "Revenue": 18000, "Profit": 3600, "Units": 12},
    {"Month": "Mar", "Category": "Software", "Product": "BI Suite", "Revenue": 15000, "Profit": 6750, "Units": 50},
    {"Month": "Apr", "Category": "Services", "Product": "Onboarding", "Revenue": 9000, "Profit": 4500, "Units": 18},
    {"Month": "May", "Category": "Hardware", "Product": "Edge Box", "Revenue": 6000, "Profit": 1200, "Units": 10},
    {"Month": "Jun", "Category": "Software", "Product": "CRM Pro", "Revenue": 20000, "Profit": 9000, "Units": 62},
]


class TestPyAnalytics(unittest.TestCase):
    def setUp(self) -> None:
        self.profile = profile_dataset_rows(SAMPLE_ROWS)
        self.columns = self.profile["columns"]

    def test_profile_dataset_rows(self) -> None:
        self.assertEqual(self.profile["missingCells"], 0)
        self.assertEqual(self.profile["duplicateRows"], 0)
        rev_col = next(c for c in self.columns if c["name"] == "Revenue")
        self.assertEqual(rev_col["kind"], "NUM")
        self.assertEqual(rev_col["min"], 6000)
        self.assertEqual(rev_col["max"], 20000)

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
            },
        )
        self.assertEqual(out["verification"]["status"], "Verified")
        self.assertTrue(out["verification"]["reconciled"])
        chart = {d["name"]: d["value"] for d in out["result"]["primaryChart"]["data"]}
        self.assertEqual(chart["Software"], 47000)
        self.assertEqual(chart["Hardware"], 24000)
        self.assertEqual(chart["Services"], 9000)

    def test_margin_by_group(self) -> None:
        out = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "margin_by_group",
                "title": "Margin by Category",
                "groupByColumn": "Category",
                "metricColumn": "Revenue",
                "secondaryMetricColumn": "Profit",
            },
        )
        self.assertEqual(out["verification"]["status"], "Verified")
        chart = {d["name"]: d["value"] for d in out["result"]["primaryChart"]["data"]}
        self.assertAlmostEqual(chart["Services"], 50.0, places=1)

    def test_scatter_and_histogram(self) -> None:
        scatter_out = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "scatter",
                "title": "Revenue vs Profit",
                "metricColumn": "Revenue",
                "secondaryMetricColumn": "Profit",
            },
        )
        self.assertEqual(scatter_out["result"]["primaryChart"]["type"], "scatter")
        self.assertEqual(len(scatter_out["result"]["primaryChart"]["data"]), 6)

        hist_out = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "histogram",
                "title": "Revenue Distribution",
                "metricColumn": "Revenue",
            },
        )
        self.assertEqual(hist_out["result"]["primaryChart"]["type"], "histogram")
        total_rows = sum(d["value"] for d in hist_out["result"]["primaryChart"]["data"])
        self.assertEqual(total_rows, 6)

    def test_rejects_missing_columns(self) -> None:
        out = execute_analysis_plan(
            SAMPLE_ROWS,
            self.columns,
            {
                "supported": True,
                "operation": "top_n",
                "title": "Missing Column Check",
                "groupByColumn": "NonExistent",
                "metricColumn": "Revenue",
            },
        )
        self.assertEqual(out["verification"]["status"], "Unsupported")
        self.assertFalse(out["verification"]["reconciled"])


if __name__ == "__main__":
    unittest.main()
