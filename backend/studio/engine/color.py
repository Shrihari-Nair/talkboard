"""How well two colors can be told apart, and colors that can be read."""

import colorsys


def rgb(hex: str) -> tuple:
    return tuple(int(hex[i : i + 2], 16) for i in (1, 3, 5))


def _light(color: str) -> float:
    parts = [c / 255 / 12.92 if c / 255 <= 0.04045 else ((c / 255 + 0.055) / 1.055) ** 2.4 for c in rgb(color)]
    return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]


def contrast(a: str, b: str) -> float:
    """WCAG contrast ratio."""
    high, low = sorted((_light(a), _light(b)), reverse=True)
    return (high + 0.05) / (low + 0.05)


def readable(color: str, behind: list[str], need=4.5) -> str:
    """The same hue, made darker or lighter until it can be read on everything behind it."""
    hue, light, full = colorsys.rgb_to_hls(*(c / 255 for c in rgb(color)))
    step = -0.01 if _light(behind[0]) > 0.18 else 0.01
    for _ in range(100):
        if min(contrast(color, b) for b in behind) >= need:
            break
        light = min(1.0, max(0.0, light + step))
        color = "#" + "".join(f"{round(c * 255):02x}" for c in colorsys.hls_to_rgb(hue, light, full))
    return color
