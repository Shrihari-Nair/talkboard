"""Designs to start from. Each is a list of ordinary operations, applied like any other edit."""

from .engine.model import Node
from .engine.ops import AddNode, SetProp, SetTheme


def _tree(items, parent="root"):
    """items: (id, component, props) or (id, component, props, children)."""
    for id, component, props, *children in items:
        yield AddNode(node=Node(id=id, component=component, props=props), parent_id=parent)
        if children:
            yield from _tree(children[0], id)


def _design(theme, root, items):
    return [SetTheme(theme=theme), *(SetProp(node_id="root", key=k, value=v) for k, v in root.items()), *_tree(items)]


def _at(x, y, w, h, **props):
    return {"x": x, "y": y, "w": w, "h": h, **props}


LOGIN = _design("light", {"justify": "center", "gap": "lg"}, [
    ("brand", "Column", {"gap": "sm", "align": "center"}, [
        ("mark", "Icon", {"name": "leaf", "size": "xl", "color": "primary"}),
        ("welcome", "Text", {"text": "Welcome back", "variant": "title", "align": "center"}),
        ("intro", "Text", {"text": "Sign in to see how your garden is doing.", "color": "muted", "align": "center"}),
    ]),
    ("form", "Column", {"gap": "sm"}, [
        ("email", "TextField", {"label": "Email", "placeholder": "you@example.com", "kind": "email"}),
        ("password", "TextField", {"label": "Password", "kind": "password"}),
        ("remember", "Checkbox", {"label": "Keep me signed in", "checked": True}),
        ("sign_in", "Button", {"label": "Sign in", "fullWidth": True, "size": "lg"}),
        ("google", "Button", {"label": "Continue with Google", "icon": "google", "variant": "outline", "fullWidth": True}),
        ("forgot", "Button", {"label": "Forgot your password?", "variant": "ghost", "fullWidth": True}),
    ]),
])  # fmt: skip

_place = lambda id, title, note, icon: (id, "ListItem", {"title": title, "subtitle": note, "icon": icon})
TRIP = _design("dark", {"padding": "none", "gap": "none"}, [
    ("bar", "AppBar", {"title": "Lisbon, 3 days", "leading": "arrow-left", "trailing": "share-2"}),
    ("body", "Column", {"padding": "md", "gap": "lg"}, [
        ("cover", "Image", {"alt": "The harbour of Lisbon at sunset", "height": "md", "radius": "lg"}),
        ("facts", "Row", {"gap": "sm"}, [
            ("days", "Card", {"gap": "xs"}, [("days_n", "Text", {"text": "3", "variant": "title"}), ("days_l", "Text", {"text": "days", "variant": "caption", "color": "muted"})]),
            ("stops", "Card", {"gap": "xs"}, [("stops_n", "Text", {"text": "12", "variant": "title"}), ("stops_l", "Text", {"text": "stops", "variant": "caption", "color": "muted"})]),
            ("walk", "Card", {"gap": "xs"}, [("walk_n", "Text", {"text": "18 km", "variant": "title"}), ("walk_l", "Text", {"text": "on foot", "variant": "caption", "color": "muted"})]),
        ]),
        ("today", "Column", {"gap": "none"}, [
            ("today_h", "Text", {"text": "Today", "variant": "heading"}),
            _place("tram", "Tram 28 to Graça", "9:30, starts at Martim Moniz", "train-front"),
            _place("lunch", "Lunch at the market", "12:30, table for two", "pizza"),
            _place("view", "Miradouro da Senhora do Monte", "18:45, for the sunset", "camera"),
        ]),
        ("add", "Button", {"label": "Add a stop", "icon": "plus", "fullWidth": True}),
    ]),
])  # fmt: skip

SHOP = _design("light", {"padding": "none", "gap": "none"}, [
    ("bar", "AppBar", {"title": "Checkout", "leading": "x"}),
    ("body", "Column", {"padding": "md", "gap": "md"}, [
        ("items", "Card", {"gap": "sm"}, [
            ("mug", "ListItem", {"title": "Speckled mug", "subtitle": "1 × €18", "icon": "coffee", "trailing": "none"}),
            ("line", "Divider", {}),
            ("beans", "ListItem", {"title": "House beans, 500 g", "subtitle": "2 × €14", "icon": "leaf", "trailing": "none"}),
        ]),
        ("send", "Card", {"gap": "sm"}, [
            ("send_h", "Text", {"text": "Deliver to", "variant": "heading"}),
            ("street", "TextField", {"label": "Street and number"}),
            ("city", "TextField", {"label": "City"}),
            ("gift", "Checkbox", {"label": "Wrap it as a gift"}),
        ]),
        ("sum", "Row", {"justify": "between"}, [("sum_l", "Text", {"text": "Total", "variant": "heading"}), ("sum_n", "Text", {"text": "€46.00", "variant": "heading"})]),
        ("pay", "Button", {"label": "Pay €46.00", "icon": "lock", "fullWidth": True, "size": "lg"}),
    ]),
])  # fmt: skip

JAZZ = _design("nightshift", {"texture": "grain", "textureColor": "ink"}, [
    ("sun", "Shape", _at(5, 7, 20, 14, kind="circle", fill="accent")),
    ("ring", "Shape", _at(-6, 12, 13, 9, kind="ring", fill="second")),
    ("horn", "Drawing", _at(5, 7, 15, 12, fill="paper", stroke="none", path="M4 46 L10 40 L58 40 C70 40 80 30 97 14 C100 30 100 62 97 78 C80 62 70 54 58 54 L46 54 L46 66 C46 78 24 78 24 66 L24 54 L10 54 Z M30 54 L30 65 C30 70 40 70 40 65 L40 54 Z")),
    ("keys", "Drawing", _at(5, 7, 15, 12, fill="none", stroke="third", strokeWidth=4, path="M28 38 V28 M37 38 V24 M46 38 V28")),
    ("title", "Headline", _at(2, 1, 20, 7, text="Late\nhorns", font="Unbounded", color="ink")),
    ("when", "Badge", _at(17, 15, 6, 5, text="Fri\n21:00", shape="circle", fill="third", color="paper")),
    ("line", "Paragraph", _at(2, 20, 12, 3, text="Five trumpets, one small room.\nThe Cellar, Mill Street 9.", size="lg", bold=True, valign="end")),
    ("fee", "Paragraph", _at(15, 20, 7, 3, text="Entry 12, students 8", size="md", align="end", valign="end")),
])  # fmt: skip

MARKET = _design("orchard", {"texture": "none"}, [
    ("hill", "Shape", _at(-1, 14, 26, 9, kind="wave", fill="second")),
    ("field", "Shape", _at(-1, 19, 26, 6, kind="rectangle", fill="second")),
    ("pear", "Drawing", _at(3, 7, 9, 10, fill="third", stroke="ink", strokeWidth=2, path="M50 14 C62 14 64 28 66 38 C70 52 86 58 86 76 C86 92 70 98 50 98 C30 98 14 92 14 76 C14 58 30 52 34 38 C36 28 38 14 50 14 Z")),
    ("stem", "Drawing", _at(3, 5, 9, 6, fill="none", stroke="ink", strokeWidth=5, path="M50 60 C50 40 54 26 64 14")),
    ("leaf", "Drawing", _at(6, 5, 6, 4, fill="second", stroke="ink", strokeWidth=3, path="M10 80 C20 30 60 10 94 14 C90 56 56 86 10 80 Z")),
    ("tomato", "Drawing", _at(11, 9, 10, 9, fill="accent", stroke="ink", strokeWidth=2, path="M50 22 C74 8 98 26 96 56 C94 82 74 96 50 96 C26 96 6 82 4 56 C2 26 26 8 50 22 Z")),
    ("crown", "Drawing", _at(13, 8, 6, 5, fill="second", stroke="ink", strokeWidth=4, path="M50 60 L22 74 L34 48 L8 34 L38 34 L50 6 L62 34 L92 34 L66 48 L78 74 Z")),
    ("title", "Headline", _at(2, 1, 20, 4, text="Saturday market", font="DM Serif Display", color="ink")),
    ("what", "Paragraph", _at(2, 20, 12, 3, text="Fruit, bread and flowers from eleven farms, all within 30 km.", size="lg", color="paper", bold=True)),
    ("when", "Badge", _at(15, 18, 7, 5, text="8 to 13\nChurch Square", shape="ticket", fill="paper", color="ink", font="DM Serif Display")),
])  # fmt: skip

SHOW = _design("ultra", {"texture": "none"}, [
    ("checks", "Shape", _at(12, 0, 12, 9, kind="checks", fill="soft")),
    ("arch", "Shape", _at(3, 6, 11, 13, kind="arch", fill="second")),
    ("ball", "Shape", _at(11, 9, 12, 10, kind="circle", fill="accent")),
    ("zig", "Shape", _at(1, 16, 14, 2, kind="zigzag", fill="third")),
    ("title", "Headline", _at(1, 1, 22, 6, text="Soft\nmachines", font="Archivo Black", color="ink")),
    ("what", "Paragraph", _at(1, 20, 13, 3, text="Sculpture that breathes, folds and hums. Hall 2, until 14 March.", size="lg", bold=True, valign="end")),
    ("cta", "Badge", _at(16, 20, 7, 3, text="Free on Sundays", shape="pill", fill="accent", color="paper")),
])  # fmt: skip

SALE = _design("kiln", {"format": "post", "texture": "rays", "textureColor": "second"}, [
    ("burst", "Shape", _at(1, 5, 22, 16, kind="sunburst", fill="second")),
    ("off", "Headline", _at(4, 8, 16, 9, text="−40%", font="Anton", color="accent", align="center", valign="center", rotate=-6)),
    ("title", "Headline", _at(2, 1, 20, 4, text="Kiln clearance", font="Playfair Display", color="ink", align="center")),
    ("what", "Paragraph", _at(4, 20, 16, 3, text="Every seconds shelf bowl and plate, this weekend only.", size="lg", bold=True, align="center", valign="end")),
])  # fmt: skip

TEMPLATES = {
    "ui": {"login": ("Sign in", LOGIN), "trip": ("Trip plan", TRIP), "shop": ("Checkout", SHOP)},
    "poster": {"jazz": ("Late horns", JAZZ), "market": ("Saturday market", MARKET), "show": ("Soft machines", SHOW), "sale": ("Kiln clearance", SALE)},
}
