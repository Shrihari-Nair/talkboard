"""System instruction and tool schema for the Gemini Live session."""

import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).parent
LIVE_TOOLS = json.loads((ROOT / "live_tools.json").read_text("utf-8"))
SYSTEM_PROMPT = (ROOT / "system_prompt.txt").read_text("utf-8").strip()


# Board content comes from the browser, so every value is treated as untrusted.
def _clean(raw, max_len=64) -> str:
    text = "" if raw is None else str(raw)
    return re.sub(r"[\s\x00-\x1f\x7f]+", " ", text).strip()[:max_len]


def _items(summary, key, limit) -> list[dict]:
    items = summary.get(key) if isinstance(summary, dict) else None
    if not isinstance(items, list):
        return []
    return [i if isinstance(i, dict) else {} for i in items[:limit]]


def _number(raw, default, low, high) -> str:
    try:
        value = float(raw)
    except (TypeError, ValueError, OverflowError):
        value = math.nan
    if not math.isfinite(value):
        value = default
    return f"{round(max(low, min(high, value)), 2):g}"


def _choice(raw, allowed) -> str:
    value = str(raw or "").strip().lower()
    return value if value in allowed else allowed[0]


def _board_context(summary) -> str:
    nodes = _items(summary, "nodes", 40)
    if not nodes:
        return "The whiteboard is currently blank."
    lines = [
        "Board boxes: "
        + ", ".join(_clean(n.get("text")) or f"(unlabeled [{_clean(n.get('id'), 32)}])" for n in nodes)
    ]
    if edges := _items(summary, "edges", 60):
        lines.append(
            "Board arrows: "
            + ", ".join(
                f"{_clean(e.get('fromLabel') or e.get('from'), 40)}->{_clean(e.get('toLabel') or e.get('to'), 40)}"
                for e in edges
            )
        )
    if zones := _items(summary, "zones", 15):
        lines.append("Board zones: " + ", ".join(filter(None, (_clean(z.get("text"), 48) for z in zones))))
    return "\n".join(lines)


def _studio_line(studio) -> str:
    if not isinstance(studio, dict):
        return ""
    return (
        f"Studio state: flow={'off' if studio.get('flow_enabled') is False else 'on'}, "
        f"mode={_choice(studio.get('flow_mode'), ('comets', 'pulses', 'neon', 'dashed'))}, "
        f"speed={_number(studio.get('flow_speed'), 1, 0.2, 5)}x, "
        f"theme={'dark' if studio.get('theme') == 'dark' else 'light'}, "
        f"grid={'off' if studio.get('show_grid') is False else 'on'}, "
        f"roughness={_number(studio.get('roughness'), 0.85, 0, 3)}, "
        f"arrow_curve={_choice(studio.get('arrow_curve'), ('curved', 'elbow', 'straight'))}."
    )


def build_system_instruction(diagram_summary=None, studio_state=None) -> str:
    return "\n".join(filter(None, [SYSTEM_PROMPT, _board_context(diagram_summary), _studio_line(studio_state)]))
