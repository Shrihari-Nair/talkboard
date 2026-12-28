"""Sets text without a browser, from the letter widths in catalog/fonts.json."""

from ..catalog import FONTS

UNKNOWN = 0.62  # width of a letter the font does not have, in ems


def face(font: str, bold=True) -> dict:
    return FONTS[font]["bold" if bold else "regular"]


def width(text: str, face: dict) -> float:
    widths = face["widths"]
    return sum(widths.get(c, 1.0 if ord(c) > 0x2E80 else UNKNOWN) for c in text)


def wrap(text: str, face: dict, limit: float) -> list[str] | None:
    """Lines at most `limit` ems wide, or None when one word is wider than that."""
    lines = []
    for part in text.split("\n"):
        line = ""
        for word in part.split():
            longer = f"{line} {word}" if line else word
            if width(longer, face) <= limit:
                line = longer
                continue
            if width(word, face) > limit:
                return None
            lines.append(line)
            line = word
        lines.append(line)
    return lines


def height(lines: list[str], face: dict, leading: float) -> float:
    """From the top of the capitals to the lowest letter, in ems."""
    tail = 0.24 if any(c in "gjpqyQ,;()" for c in lines[-1]) else 0.02
    return face["cap"] + (len(lines) - 1) * leading + tail


def tight(face: dict) -> float:
    return face["cap"] + 0.3


def fit(text: str, face: dict, w: float, h: float) -> tuple[float, list[str]]:
    """The largest size at which the text fits in the box, and its lines."""
    low, high, best = 1.0, max(h / face["cap"], 1.0), (1.0, text.split("\n"))
    for _ in range(22):
        size = (low + high) / 2
        lines = wrap(text, face, w / size)
        if lines and height(lines, face, tight(face)) * size <= h:
            low, best = size, (size, lines)
        else:
            high = size
    return best
