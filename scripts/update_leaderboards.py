#!/usr/bin/env python3
"""Produce a static, versioned snapshot. No API keys or browser requests."""
from __future__ import annotations

import json
import re
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from io import BytesIO
from math import isfinite
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

import pyarrow.parquet as parquet

VERSION = "1.1.0"
HF = "https://huggingface.co"
DATASET = "lmarena-ai/leaderboard-dataset"
PRICES = "https://openrouter.ai/api/v1/models"
PREFIX = "window.MODEL_RANKINGS = "
GROUPS = ["对话与写作", "推理与研究", "编程与智能体", "视觉与文档", "图像与视频", "价格与许可"]
# Stable link id, group, label, subset, category, scope.
BOARDS = [
    ("daily", 0, "综合对话", "text_style_control", "overall", "文字对话中的人类偏好。控制表达风格后，比较模型回答。"),
    ("chinese", 0, "中文对话", "text_style_control", "chinese", "中文提示下的回答偏好。需要正式中文能力评测时，可交叉查看 SuperCLUE。"),
    ("writing", 0, "创意写作", "text_style_control", "creative_writing", "比较故事、文案等创意表达任务中的用户偏好。"),
    ("follow", 0, "指令遵循", "text_style_control", "instruction_following", "关注带有明确格式和约束的请求，分数反映回答偏好。"),
    ("multi", 0, "多轮对话", "text_style_control", "multi_turn", "比较连续交流时的回答偏好。"),
    ("business", 0, "商业与管理", "text_style_control", "industry_business_and_management_and_financial_operations", "商业、管理和财务运营类问题的回答偏好。"),
    ("raw", 0, "原始对话偏好", "text", "overall", "未控制风格的文字总榜，可与综合对话对照查看名次变化。"),
    ("reasoning", 1, "专家问答", "text_style_control", "expert", "Expert 分类的对话偏好，不能直接解读为解题准确率。"),
    ("hard", 1, "高难问题", "text_style_control", "hard_prompts", "在困难提示样本中比较回答，与专家分类分开统计。"),
    ("math", 1, "数学问题", "text_style_control", "math", "数学类对话中的偏好，解题正确性仍需验证。"),
    ("facts", 1, "事实性偏好", "text_factuality", "overall", "Arena 事实性维度的相对评分。分数不能换算成事实正确率。"),
    ("research", 1, "联网搜索", "search", "overall", "比较支持搜索的系统组合，可能同时受到检索工具和模型的影响。"),
    ("codeqa", 2, "代码问答", "text_style_control", "coding", "文字对话中的编程解答偏好。需要实际修改项目时请另看编程代理。"),
    ("coding", 2, "编程代理", "agent_capability", "code", "代码任务中的代理能力指数。工具、运行环境和模型配置都会影响成绩。"),
    ("webdev", 2, "网页开发", "webdev", "overall", "通过网页成品对比评估前端开发表现。"),
    ("ui", 2, "看图建站", "webdev", "image_to_webdev", "以图片为输入，比较生成的网页成品。"),
    ("agents", 2, "代理综合", "agent_capability", "overall", "多类代理任务的能力指数。查看详情可核对同名配置的单任务成本。"),
    ("work", 2, "办公代理", "agent_capability", "work", "侧重办公和知识工作任务。"),
    ("outcome", 2, "任务结果", "agent_task_outcome", "overall", "代理任务结果维度的指数。分数不等于任务成功百分比。"),
    ("tools", 2, "工具效率", "agent_tool_efficiency", "overall", "代理工具使用效率指数。实际花费请查看单任务成本。"),
    ("vision", 3, "视觉问答", "vision_style_control", "overall", "基于图片、截图等视觉输入的回答偏好。"),
    ("ocr", 3, "图中文字识别", "vision_style_control", "ocr", "OCR 类问题中的人类偏好，不能换算为字符识别准确率。"),
    ("chart", 3, "图表理解", "vision_style_control", "diagram", "图表与示意图相关的视觉问答偏好。"),
    ("documents", 3, "文档分析", "document", "overall", "比较文档问答与信息提取。可处理的文档长度取决于具体产品。"),
    ("imagegen", 4, "文生图", "text_to_image", "overall", "文本生成图片的成品偏好。"),
    ("design", 4, "商业设计", "text_to_image", "commercial_design", "海报、营销创意等商业设计场景的成品偏好。"),
    ("typography", 4, "图片文字渲染", "text_to_image", "text_rendering", "比较生成图片中的文字呈现效果。"),
    ("imageedit", 4, "图片编辑", "image_edit", "overall", "根据编辑指令修改图片的成品偏好。"),
    ("video", 4, "文生视频", "text_to_video", "overall", "根据文字提示生成视频的成片偏好。"),
    ("i2v", 4, "图生视频", "image_to_video", "overall", "以图片为起点生成视频的成片偏好。"),
    ("videoedit", 4, "视频编辑", "video_edit", "overall", "对已有视频执行编辑指令的成品偏好。"),
    ("cost", 5, "单任务成本", "agent", "overall", "代理任务成本中位数，单位为美元。按正值从低到高重排，任务难度与结果质量可能不同。"),
    ("open", 5, "宽松许可筛选", "text_style_control", "overall", "仅列综合对话榜标注 MIT 或 Apache 2.0 的条目，保留总榜名次。使用前请核对原许可证和权重可用性。"),
]


def request_bytes(url):
    req = Request(url, headers={"User-Agent": f"model-field-guide/{VERSION} (public rankings)"})
    for attempt in range(3):
        try:
            with urlopen(req, timeout=30) as response:
                return response.read()
        except (HTTPError, URLError, TimeoutError) as error:
            if attempt == 2 or (isinstance(error, HTTPError) and error.code < 500 and error.code != 429):
                raise
            time.sleep(2 ** attempt)


def fetch_subset(subset, metadata):
    files = sorted(s["rfilename"] for s in metadata["siblings"]
                   if re.fullmatch(rf"{subset}/latest-\d+-of-\d+\.parquet", s["rfilename"]))
    parts = [tuple(map(int, re.search(r"latest-(\d+)-of-(\d+)", file).groups())) for file in files]
    if not files or sorted(parts) != [(i, len(files)) for i in range(len(files))]:
        raise ValueError(f"Incomplete latest split: {subset}")
    rows = []
    for file in files:
        url = f"{HF}/datasets/{DATASET}/resolve/{metadata['sha']}/{quote(file)}"
        rows.extend(parquet.read_table(BytesIO(request_bytes(url))).to_pylist())
    return rows


def numeric(value):
    return type(value) in (float, int) and isfinite(value)


def make_board(definition, rows):
    key, group, title, subset, category, note = definition
    selected = [r for r in rows if r.get("category") == category]
    latest = max((r.get("leaderboard_publish_date") or "" for r in selected), default="")
    date.fromisoformat(latest)
    if key == "cost":
        metric, label, bounds = "cost_per_task_p50", "美元 / 任务", (None, None)
    elif subset.startswith("agent_"):
        metric, label, bounds = "index_score", "代理指数", ("index_score_ci_lower", "index_score_ci_upper")
    else:
        metric, label, bounds = "rating", "Arena 分", ("rating_lower", "rating_upper")
    results = []
    for source in selected:
        if source.get("leaderboard_publish_date") != latest:
            continue
        license_name = (source.get("license") or "").strip()
        if key == "open" and license_name.lower() not in {"mit", "apache-2.0", "apache 2.0"}:
            continue
        name = (source.get("model_name") or "").strip()
        score, rank = source.get(metric), source.get("rank")
        if not name or not source.get("organization"):
            raise ValueError(f"Missing model identity in {key}")
        if not numeric(score):
            if key == "cost":
                continue
            raise ValueError(f"Missing score in {key}")
        if key == "cost":
            if score <= 0:
                continue
        elif not numeric(rank) or rank < 1 or rank != int(rank):
            raise ValueError(f"Invalid rank in {key}")
        count = source.get("session_count" if subset.startswith("agent") else "vote_count")
        row = dict(name=name, org=source.get("organization") or "", license=license_name,
                   score=round(score, 8), rank=0 if key == "cost" else int(rank),
                   n=int(count) if numeric(count) and count >= 0 and count == int(count) else None)
        lo, hi = (source.get(col) for col in bounds)
        if numeric(lo) and numeric(hi) and lo <= score <= hi:
            row.update(lo=round(lo, 8), hi=round(hi, 8))
        results.append(row)
    if not results:
        raise ValueError(f"No eligible dated entries for {key}")
    if key == "cost":
        results.sort(key=lambda r: (r["score"], r["name"]))
        assign_ranks(results)
    else:
        results.sort(key=lambda r: (r["rank"], -r["score"], r["name"]))
    repeated = Counter((r["org"], r["name"]) for r in results)
    for row in results:
        if repeated[row["org"], row["name"]] > 1:
            row["ambiguous"] = True
    return dict(id=key, group=group, title=title, note=note, sourceDate=latest, subset=subset,
                category=category, metric=label, sample="会话" if subset.startswith("agent") else "对战",
                rows=results)


def assign_ranks(rows):
    for i, row in enumerate(rows):
        row["rank"] = rows[i-1]["rank"] if i and row["score"] == rows[i-1]["score"] else i+1


def price_board(models, fetched_at):
    rows = []
    for model in models:
        model_id = model.get("id") or ""
        architecture = model.get("architecture") or {}
        if (not re.fullmatch(r"[\w.-]+/[\w.-]+", model_id)
                or model_id.startswith("openrouter/") or "text" not in architecture.get("input_modalities", [])
                or architecture.get("output_modalities") != ["text"]):
            continue
        rates = model.get("pricing") or {}
        try:
            incoming, outgoing = (float(rates[f]) * 1_000_000 for f in ("prompt", "completion"))
            if float(rates.get("request") or 0) != 0:
                continue
        except (KeyError, ValueError, TypeError):
            continue
        if not all(isfinite(v) and v > 0 for v in (incoming, outgoing)):
            continue
        rows.append(dict(name=model_id.split("/", 1)[1], org=model_id.split("/", 1)[0],
                         score=round(incoming, 8), output=round(outgoing, 8),
                         context=model.get("context_length") if numeric(model.get("context_length")) else None,
                         tiered=bool(rates.get("overrides"))))
    if not rows or len({(r["org"], r["name"]) for r in rows}) != len(rows):
        raise ValueError("Empty or ambiguous price catalog")
    rows.sort(key=lambda r: (r["score"], r["output"], r["org"], r["name"]))
    assign_ranks(rows)
    return dict(id="prices", group=5, title="API 价格", subset="openrouter", category="models",
                sourceDate=fetched_at[:10], metric="美元 / 百万 Token", sample="", rows=rows,
                note="按每百万文本 Token 的基础输入价升序，同价并列。仅列无变体后缀、无按次费、双向收费的文本输出模型。批处理、缓存、阶梯价与工具费另计。")


def build():
    metadata = json.loads(request_bytes(f"{HF}/api/datasets/{DATASET}"))
    revision = metadata["sha"]
    if not re.fullmatch("[a-f0-9]{40}", revision):
        raise ValueError("Unexpected dataset revision")
    subsets = sorted({board[3] for board in BOARDS})
    with ThreadPoolExecutor(max_workers=5) as pool:
        prices = pool.submit(request_bytes, PRICES)
        tables = dict(zip(subsets, pool.map(lambda name: fetch_subset(name, metadata), subsets)))
    cards = [make_board(board, tables[board[3]]) for board in BOARDS]
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    try:
        cards.append(price_board(json.loads(prices.result())["data"], stamp))
    except (ValueError, TypeError, KeyError, OSError, AttributeError) as error:
        # Keep the core snapshot coherent. Never mix in prices of an unknown date.
        print(f"::warning::OpenRouter prices unavailable ({type(error).__name__})")
    return dict(schemaVersion=2, version=VERSION, generatedAt=stamp, sourceRevision=revision,
                groups=GROUPS, cards=cards)


def write_snapshot(payload, output):
    # Keep the artifact timestamp when only the time of this check changed.
    # A new revision, source date or quote still triggers a publication.
    if output.is_file():
        previous = output.read_text(encoding="utf-8")
        if previous.startswith(PREFIX) and previous.endswith(";\n"):
            try:
                old = json.loads(previous[len(PREFIX):-2])
            except ValueError:
                old = None
            if isinstance(old, dict) and old.get("generatedAt") and old == {
                **payload, "generatedAt": old["generatedAt"]
            }:
                return False
    packed = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    output.parent.mkdir(parents=True, exist_ok=True)
    temp = output.with_suffix(".tmp")
    temp.write_text(PREFIX + packed.replace("<", r"\u003c") + ";\n", encoding="utf-8", newline="\n")
    temp.replace(output)
    return True


if __name__ == "__main__":
    destination = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("assets/rankings/data/leaderboards.js")
    snapshot = build()
    action = "Updated" if write_snapshot(snapshot, destination) else "Unchanged"
    print(f"{action} {len(snapshot['cards'])} boards from revision {snapshot['sourceRevision']}.")
