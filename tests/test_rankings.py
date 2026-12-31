"""Offline checks for the generator, public payload and Pages file list."""
import json
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import update_leaderboards as rankings

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "assets/rankings"
DEFS = {b[0]: b for b in rankings.BOARDS}


def record(**fields):
    return dict(dict(model_name="Example", organization="lab", license="MIT",
                     category="overall", leaderboard_publish_date="2026-01-01",
                     rating=1200, rank=11, vote_count=1500,
                     rating_lower=1190, rating_upper=1210), **fields)


def model(name, prompt="0.000001", **fees):
    return dict(id="lab/" + name, architecture=dict(input_modalities=["text"],
                output_modalities=["text"]), pricing=dict(prompt=prompt, completion="0.000002", **fees))


class Pipeline(unittest.TestCase):
    def test_keep_all_and_mark_repeats(self):
        source = [record(rank=n) for n in range(25, 0, -1)]
        source.extend([record(category="another"), record(leaderboard_publish_date="2025-12-31")])
        rows = rankings.make_board(DEFS["daily"], source)["rows"]
        self.assertEqual([r["rank"] for r in rows], list(range(1, 26)))
        self.assertTrue(all(r["ambiguous"] and r["lo"] == 1190 and r["n"] == 1500 for r in rows))

    def test_missing_or_bad_core_data(self):
        for source in [[], [record(rating=float("nan"))], [record(rank=1.5)],
                       [record(model_name="")], [record(leaderboard_publish_date="invalid")]]:
            with self.assertRaises(ValueError):
                rankings.make_board(DEFS["daily"], source)
        item = rankings.make_board(DEFS["daily"], [record(rating_lower=1211, vote_count=None)])["rows"][0]
        self.assertNotIn("lo", item)
        self.assertIsNone(item["n"])

    def test_agent_fields(self):
        board = rankings.make_board(DEFS["coding"], [record(category="code", index_score=900,
                                    index_score_ci_lower=895, index_score_ci_upper=906, session_count=12)])
        row = board["rows"][0]
        self.assertEqual((row["score"], row["lo"], row["hi"], row["n"]), (900, 895, 906, 12))

    def test_cost_and_ties(self):
        rows = [record(cost_per_task_p50=v) for v in [5, 0, None, 2, 2, -1]]
        actual = rankings.make_board(DEFS["cost"], rows)["rows"]
        self.assertEqual([(r["score"], r["rank"]) for r in actual], [(2, 1), (2, 1), (5, 3)])

    def test_licenses_preserve_rank(self):
        rows = [record(rank=i, license=lic) for i, lic in enumerate(
            ["Other", "MIT", "Modified MIT", "Apache-2.0", "Apache 2.0"], 1)]
        result = rankings.make_board(DEFS["open"], rows)["rows"]
        self.assertEqual([r["rank"] for r in result], [2, 4, 5])

    def test_standard_prices_only(self):
        models = [model("alpha"), model("beta", overrides=[{}]), model("gamma", "0.000003"),
                  model("free", "0"), model("addon", request="1"), model("test:batch"), model("bad", "nan")]
        rows = rankings.price_board(models, "2026-01-01")["rows"]
        self.assertEqual([(r["rank"], r["score"], r["output"]) for r in rows], [(1, 1, 2), (1, 1, 2), (3, 3, 2)])
        self.assertTrue(rows[1]["tiered"])
        with self.assertRaises(ValueError):
            rankings.price_board([], "2026-01-01")

    def test_missing_split_rejected_before_download(self):
        with self.assertRaises(ValueError):
            rankings.fetch_subset("text", dict(siblings=[dict(rfilename="text/latest-00001-of-00001.parquet")]))

    def test_safe_output_and_atomic_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "example.js"
            rankings.write_snapshot({"name": "</script>"}, path)
            before = path.read_bytes()
            self.assertNotIn(b"<", before)
            self.assertNotIn(b"\r", before)
            with self.assertRaises(ValueError):
                rankings.write_snapshot({"score": float("inf")}, path)
            self.assertEqual(before, path.read_bytes())

    def test_same_content_preserves_timestamp(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "snapshot.js"
            data = dict(generatedAt="2026-01-01T01:00:00Z", sourceRevision="a" * 40, cards=[])
            self.assertTrue(rankings.write_snapshot(data, path))
            before = path.read_bytes()
            data["generatedAt"] = "2026-01-01T02:00:00Z"
            self.assertFalse(rankings.write_snapshot(data, path))
            self.assertEqual(before, path.read_bytes())
            data["sourceRevision"] = "b" * 40
            self.assertTrue(rankings.write_snapshot(data, path))

    def test_price_outage_and_core_failure(self):
        def response(url):
            if url == rankings.PRICES:
                raise TimeoutError()
            return json.dumps({"sha": "a" * 40}).encode()
        with patch.object(rankings, "request_bytes", response), \
             patch.object(rankings, "BOARDS", [DEFS["daily"]]), \
             patch.object(rankings, "fetch_subset", return_value=[record()]) as fetch:
            with patch("builtins.print") as warning:
                snapshot = rankings.build()
                self.assertIn("OpenRouter prices unavailable", warning.call_args.args[0])
            self.assertEqual([board["id"] for board in snapshot["cards"]], ["daily"])
            fetch.side_effect = OSError()
            with tempfile.TemporaryDirectory() as tmp:
                dest = Path(tmp) / "snapshot.js"
                rankings.write_snapshot(snapshot, dest)
                before = dest.read_bytes()
                with self.assertRaises(OSError):
                    rankings.write_snapshot(rankings.build(), dest)
                self.assertEqual(dest.read_bytes(), before)


class Publication(unittest.TestCase):
    def test_site_manifest(self):
        expected = {"app.js", "style.css", "mark.svg", "data/leaderboards.js"}
        self.assertEqual({p.relative_to(SITE).as_posix() for p in SITE.rglob("*") if p.is_file()}, expected)
        for filename in expected:
            file = SITE / filename
            self.assertFalse(file.is_symlink())
            content = file.read_text(encoding="utf8")
            # Report only the filename. Never echo possible private values into CI logs.
            self.assertFalse(re.search(r"(?i)[a-z]:[\\/](?:users|documents)[\\/]|/(?:home|users)/|"
                                       r"[\w.+-]+@[\w.-]+\.\w{2,}|-----BEGIN [A-Z ]*PRIVATE KEY|"
                                       r"github_pat_|gh[pousr]_[a-zA-Z0-9]{30,}", content), filename)

    def test_portal_contract(self):
        for name in ["index", "minimal", "projects", "rankings"]:
            page = (ROOT / (name + ".html")).read_text(encoding="utf8")
            self.assertIn('property="og:site_name" content="欧阳的小站"', page)
            self.assertIn('href="assets/orbit.svg"', page)
            self.assertNotIn("<iframe", page)
            self.assertNotIn("欧阳的收藏夹", page)
            for path in re.findall(r'(?:src|href)="([a-zA-Z0-9./_-]+)(?:[?#][^"]*)?"', page):
                self.assertTrue((ROOT / path).is_file(), path)
        for name in ["app", "minimal"]:
            script = (ROOT / "js" / (name + ".js")).read_text(encoding="utf8")
            self.assertIn("const VERSION = '4.0.0'", script)
            self.assertNotIn("欧阳的收藏夹", script)
        self.assertNotIn("model-rankings-pages", (SITE / "app.js").read_text(encoding="utf8"))

    def test_snapshot_contract(self):
        text = (SITE / "data/leaderboards.js").read_text(encoding="utf8")
        self.assertTrue(text.startswith(rankings.PREFIX) and text.endswith(";\n"))
        payload = json.loads(text[len(rankings.PREFIX):-2])
        self.assertEqual(payload["version"], rankings.VERSION)
        self.assertEqual(payload["schemaVersion"], 2)
        self.assertRegex(payload["sourceRevision"], r"^[0-9a-f]{40}$")
        html = (ROOT / "rankings.html").read_text(encoding="utf8")
        self.assertEqual(html.count("?v=" + rankings.VERSION + '"'), 3)
        ids = [b["id"] for b in payload["cards"]]
        self.assertEqual(len(set(ids)), len(ids))
        self.assertEqual(set(ids) - {"prices"}, set(DEFS))
        for card in payload["cards"]:
            rows = card["rows"]
            self.assertTrue(rows and card["group"] in range(len(payload["groups"])))
            self.assertEqual([r["rank"] for r in rows], sorted(r["rank"] for r in rows))
            for row in rows:
                self.assertTrue(row["rank"] > 0 and rankings.numeric(row["score"]))
                if "lo" in row:
                    self.assertTrue(row["lo"] <= row["score"] <= row["hi"])
                if card["id"] == "prices":
                    self.assertTrue(row["output"] > 0 and row["score"] > 0)
                else:
                    self.assertTrue(row["n"] is None or row["n"] >= 0)
