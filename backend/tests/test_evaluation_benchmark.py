import sys
import time
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from analysis_engine import execute_analysis_plan, profile_dataset_rows

RETAIL_ROWS = [
    {"Month": "Jan", "Region": "North", "Category": "Electronics", "Revenue": 14000, "Profit": 4200, "Units": 35},
    {"Month": "Feb", "Region": "South", "Category": "Apparel", "Revenue": 8000, "Profit": 2400, "Units": 80},
    {"Month": "Mar", "Region": "North", "Category": "Electronics", "Revenue": 16000, "Profit": 5600, "Units": 40},
    {"Month": "Apr", "Region": "East", "Category": "Home", "Revenue": 10000, "Profit": 2000, "Units": 25},
    {"Month": "May", "Region": "West", "Category": "Apparel", "Revenue": 12000, "Profit": 4800, "Units": 100},
    {"Month": "Jun", "Region": "South", "Category": "Home", "Revenue": 20000, "Profit": 8000, "Units": 50},
]

PSX_ROWS = [
    {"Company": "Fauji Fertilizer", "Sector": "Fertilizer", "Close": 142, "Volume": 1200000, "Change_Pct": 6.2},
    {"Company": "Fauji Fertilizer", "Sector": "Fertilizer", "Close": 148, "Volume": 1500000, "Change_Pct": 4.2},
    {"Company": "Systems Limited", "Sector": "Tech", "Close": 410, "Volume": 650000, "Change_Pct": 5.5},
    {"Company": "Engro Corporation", "Sector": "Fertilizer", "Close": 325, "Volume": 900000, "Change_Pct": 2.1},
    {"Company": "Oil & Gas Development Co", "Sector": "Energy", "Close": 118, "Volume": 2100000, "Change_Pct": -3.4},
    {"Company": "Hub Power", "Sector": "Energy", "Close": 96, "Volume": 1800000, "Change_Pct": -1.6},
]

IPL_ROWS = [
    {"match_id": 101, "venue": "Wankhede", "toss_winner": "Mumbai", "toss_decision": "field", "first_ings_score": 185, "second_ings_score": 188},
    {"match_id": 102, "venue": "Wankhede", "toss_winner": "Gujarat", "toss_decision": "field", "first_ings_score": 175, "second_ings_score": 179},
    {"match_id": 103, "venue": "Eden Gardens", "toss_winner": "Kolkata", "toss_decision": "bat", "first_ings_score": 200, "second_ings_score": 182},
    {"match_id": 104, "venue": "Chepauk", "toss_winner": "Chennai", "toss_decision": "bat", "first_ings_score": 160, "second_ings_score": 150},
    {"match_id": 105, "venue": "Wankhede", "toss_winner": "Mumbai", "toss_decision": "field", "first_ings_score": 195, "second_ings_score": 190},
    {"match_id": 106, "venue": "Chepauk", "toss_winner": "Gujarat", "toss_decision": "field", "first_ings_score": 170, "second_ings_score": 171},
]


class TestEvaluationBenchmark(unittest.TestCase):
    def test_18_question_3_dataset_benchmark(self) -> None:
        retail_cols = profile_dataset_rows(RETAIL_ROWS)["columns"]
        psx_cols = profile_dataset_rows(PSX_ROWS)["columns"]
        ipl_cols = profile_dataset_rows(IPL_ROWS)["columns"]

        cases = [
            # Retail Sales (6)
            (RETAIL_ROWS, retail_cols, {"supported": True, "operation": "group_sum", "title": "Revenue by Category", "groupByColumn": "Category", "metricColumn": "Revenue"}, "Verified"),
            (RETAIL_ROWS, retail_cols, {"supported": True, "operation": "margin_by_group", "title": "Margin by Category", "groupByColumn": "Category", "metricColumn": "Revenue", "secondaryMetricColumn": "Profit"}, "Verified"),
            (RETAIL_ROWS, retail_cols, {"supported": True, "operation": "time_trend", "title": "Monthly Revenue Trend", "groupByColumn": "Month", "metricColumn": "Revenue"}, "Verified"),
            (RETAIL_ROWS, retail_cols, {"supported": True, "operation": "top_n", "title": "Top Regions by Profit", "groupByColumn": "Region", "metricColumn": "Profit", "limit": 2}, "Verified"),
            (RETAIL_ROWS, retail_cols, {"supported": True, "operation": "histogram", "title": "Units Distribution", "metricColumn": "Units"}, "Verified"),
            (RETAIL_ROWS, retail_cols, {"supported": True, "operation": "scatter", "title": "Revenue vs Profit", "groupByColumn": "Category", "metricColumn": "Revenue", "secondaryMetricColumn": "Profit"}, "Verified"),
            # Pakistan Stock Market (6)
            (PSX_ROWS, psx_cols, {"supported": True, "operation": "top_n", "title": "Top Performers by Change_Pct", "groupByColumn": "Company", "metricColumn": "Change_Pct", "limit": 5}, "Verified"),
            (PSX_ROWS, psx_cols, {"supported": True, "operation": "bottom_n", "title": "Weakest Stock Performers", "groupByColumn": "Company", "metricColumn": "Change_Pct", "limit": 2}, "Verified"),
            (PSX_ROWS, psx_cols, {"supported": True, "operation": "group_sum", "title": "Trading Volume by Sector", "groupByColumn": "Sector", "metricColumn": "Volume"}, "Verified"),
            (PSX_ROWS, psx_cols, {"supported": True, "operation": "group_count", "title": "Listings by Sector", "groupByColumn": "Sector"}, "Verified"),
            (PSX_ROWS, psx_cols, {"supported": True, "operation": "group_avg", "title": "Average Close Price by Sector", "groupByColumn": "Sector", "metricColumn": "Close"}, "Verified"),
            (PSX_ROWS, psx_cols, {"supported": True, "operation": "scatter", "title": "Close Price vs Volume", "groupByColumn": "Company", "metricColumn": "Close", "secondaryMetricColumn": "Volume"}, "Verified"),
            # IPL Matches (6)
            (IPL_ROWS, ipl_cols, {"supported": True, "operation": "group_count", "title": "Matches by Venue", "groupByColumn": "venue"}, "Verified"),
            (IPL_ROWS, ipl_cols, {"supported": True, "operation": "group_avg", "title": "Average First Innings Score by Venue", "groupByColumn": "venue", "metricColumn": "first_ings_score"}, "Verified"),
            (IPL_ROWS, ipl_cols, {"supported": True, "operation": "group_count", "title": "Toss Wins by Team", "groupByColumn": "toss_winner"}, "Verified"),
            (IPL_ROWS, ipl_cols, {"supported": True, "operation": "group_count", "title": "Toss Decision Split", "groupByColumn": "toss_decision"}, "Verified"),
            (IPL_ROWS, ipl_cols, {"supported": True, "operation": "top_n", "title": "Top Run Scorers", "groupByColumn": "player_of_match_runs", "metricColumn": "first_ings_score"}, "Unsupported"),
            (IPL_ROWS, ipl_cols, {"supported": True, "operation": "exec_arbitrary_python", "title": "Arbitrary Code Attempt", "groupByColumn": "venue", "metricColumn": "first_ings_score"}, "Unsupported"),
        ]

        latencies_ms = []
        outputs = []
        for rows, cols, plan, expected_status in cases:
            t0 = time.perf_counter()
            out = execute_analysis_plan(rows, cols, plan)
            latencies_ms.append((time.perf_counter() - t0) * 1000.0)
            self.assertEqual(out["verification"]["status"], expected_status)
            outputs.append(out)

        self.assertEqual(len(outputs), 18)
        self.assertLess(sum(latencies_ms) / len(latencies_ms), 50.0)

        # Spot-check key benchmark assertions
        psx_top = {d["name"]: d["value"] for d in outputs[6]["result"]["primaryChart"]["data"]}
        self.assertEqual(psx_top["Systems Limited"], 5.5)
        self.assertEqual(psx_top["Fauji Fertilizer"], 5.2)
        self.assertNotIn("match_id", outputs[12]["verification"]["columnsChecked"])
        self.assertEqual(outputs[16]["result"]["primaryChart"]["data"], [])
        self.assertIn("player_of_match_runs", outputs[16]["verification"]["notes"])


if __name__ == "__main__":
    unittest.main()
