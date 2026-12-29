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

_dish = lambda id, name, note, price, stars: (id, "Card", {"padding": "sm", "gap": "xs"}, [
    (f"{id}_pic", "Image", {"alt": name, "height": "xs", "radius": "sm"}),
    (f"{id}_name", "Text", {"text": name, "variant": "heading"}),
    (f"{id}_note", "Text", {"text": note, "variant": "caption", "color": "muted"}),
    (f"{id}_stars", "Rating", {"value": stars, "note": price}),
])  # fmt: skip
FOOD = _design("citrus", {"padding": "none", "gap": "none"}, [
    ("body", "Column", {"padding": "md", "gap": "md"}, [
        ("top", "Row", {"justify": "between"}, [
            ("hello", "Column", {"gap": "none"}, [("hello_n", "Text", {"text": "Deliver to Elm Street 4", "variant": "caption", "color": "muted"}), ("hello_t", "Text", {"text": "Hungry, Mina?", "variant": "title"})]),
            ("me", "Avatar", {"name": "Mina Okafor"}),
        ]),
        ("find", "TextField", {"label": "Search", "placeholder": "Dishes or kitchens", "kind": "search"}),
        ("kinds", "Row", {"wrap": True}, [
            ("all", "Chip", {"label": "All", "selected": True}),
            ("bowls", "Chip", {"label": "Bowls", "icon": "soup"}),
            ("pizza", "Chip", {"label": "Pizza", "icon": "pizza"}),
        ]),
        ("deal", "Banner", {"title": "Free delivery until 14:00", "text": "On every order over €15.", "tone": "primary", "icon": "bike"}),
        ("near", "Text", {"text": "Close to you", "variant": "heading"}),
        ("dishes", "Grid", {}, [
            _dish("ramen", "Miso ramen", "Noriko, 20 min", "€11", 5),
            _dish("curry", "Green curry", "Baan Thai, 25 min", "€12", 4),
        ]),
    ]),
    ("tabs", "TabBar", {"labels": "Home, Search, Orders, Profile", "icon1": "house", "icon2": "search", "icon3": "shopping-bag", "icon4": "user"}),
])  # fmt: skip

DASHBOARD = _design("ocean", {"padding": "none", "gap": "none"}, [
    ("bar", "AppBar", {"title": "Studio sales", "leading": "menu", "trailing": "bell"}),
    ("body", "Column", {"padding": "md", "gap": "md"}, [
        ("range", "Tabs", {"labels": "Day, Week, Month", "active": 2}),
        ("numbers", "Grid", {}, [
            ("income", "Card", {}, [("income_s", "Stat", {"label": "Income", "value": "€12,480", "change": "8% more"})]),
            ("orders", "Card", {}, [("orders_s", "Stat", {"label": "Orders", "value": "318", "change": "3% fewer", "trend": "down"})]),
        ]),
        ("week", "Card", {}, [("week_c", "Chart", {"title": "Income by day", "values": "14, 18, 12, 21, 26, 34, 29", "labels": "Mo, Tu, We, Th, Fr, Sa, Su"})]),
        ("goal", "Card", {}, [("goal_p", "Progress", {"label": "Goal for March", "value": 72})]),
        ("last", "Card", {"gap": "none"}, [
            ("last_h", "Text", {"text": "Latest orders", "variant": "heading"}),
            ("o1", "ListItem", {"title": "Ines Prado", "subtitle": "Two linen lamps, €164", "icon": "package"}),
            ("o2", "ListItem", {"title": "Tom Barre", "subtitle": "Oak stool, €89", "icon": "package"}),
        ]),
    ]),
    ("tabs", "TabBar", {"labels": "Sales, Orders, Items, Team", "icon1": "trending-up", "icon2": "package", "icon3": "tag", "icon4": "users"}),
])  # fmt: skip

MUSIC = _design("neon", {"padding": "none", "gap": "none"}, [
    ("bar", "AppBar", {"title": "Now playing", "leading": "chevron-down", "trailing": "ellipsis"}),
    ("body", "Column", {"padding": "lg", "gap": "lg"}, [
        ("cover", "Image", {"alt": "Album cover of Night Swim", "height": "xl", "radius": "lg"}),
        ("song", "Row", {"justify": "between"}, [
            ("names", "Column", {"gap": "none"}, [("name", "Text", {"text": "Night swim", "variant": "title"}), ("band", "Text", {"text": "Paper Lanterns", "color": "muted"})]),
            ("like", "Button", {"icon": "heart", "variant": "ghost", "label": "", "accessibleLabel": "Like this song"}),
        ]),
        ("time", "Slider", {"label": "1:24", "value": 38, "note": "3:41"}),
        ("keys", "Row", {"justify": "center"}, [
            ("back", "Button", {"icon": "skip-back", "variant": "secondary", "label": "", "accessibleLabel": "Previous song"}),
            ("play", "Button", {"icon": "play", "label": "", "size": "lg", "accessibleLabel": "Play"}),
            ("next", "Button", {"icon": "skip-forward", "variant": "secondary", "label": "", "accessibleLabel": "Next song"}),
        ]),
    ]),
])  # fmt: skip

CHAT = _design("lavender", {"padding": "none", "gap": "none"}, [
    ("bar", "AppBar", {"title": "Climbing crew", "leading": "arrow-left", "trailing": "phone", "background": "surface"}),
    ("body", "Column", {"padding": "md", "gap": "sm"}, [
        ("day", "Text", {"text": "Today", "variant": "caption", "color": "muted", "align": "center"}),
        ("m1", "Message", {"text": "Wall or rocks this Saturday?", "time": "9:12"}),
        ("m2", "Message", {"text": "Rocks! The forecast is dry until six.", "side": "me", "time": "9:14"}),
        ("m3", "Message", {"text": "I can take three people in the car.", "time": "9:15"}),
        ("m4", "Message", {"text": "Perfect. I will bring the ropes and coffee.", "side": "me", "time": "9:17"}),
        ("note", "Banner", {"title": "Saturday, 8:00", "text": "Meet at the north car park. Four people are coming.", "tone": "neutral", "icon": "calendar"}),
        ("write", "TextField", {"label": "Your message", "placeholder": "Write something"}),
        ("send", "Button", {"label": "Send", "icon": "send", "fullWidth": True}),
    ]),
])  # fmt: skip

PROFILE = _design("editorial", {"padding": "none", "gap": "none"}, [
    ("bar", "AppBar", {"title": "Profile", "leading": "arrow-left", "trailing": "settings"}),
    ("body", "Column", {"padding": "lg", "gap": "lg"}, [
        ("who", "Column", {"gap": "sm", "align": "center"}, [
            ("face", "Avatar", {"name": "Noor Haddad", "size": "xl"}),
            ("name", "Text", {"text": "Noor Haddad", "variant": "title", "align": "center"}),
            ("about", "Text", {"text": "Photographs old theatres and the people who keep them open.", "color": "muted", "align": "center"}),
            ("pro", "Badge", {"text": "Member since 2019", "tone": "neutral", "icon": "star"}),
        ]),
        ("facts", "Grid", {"columns": 3}, [
            ("f1", "Stat", {"label": "Photos", "value": "284"}),
            ("f2", "Stat", {"label": "Followers", "value": "12k"}),
            ("f3", "Stat", {"label": "Prints", "value": "57"}),
        ]),
        ("acts", "Row", {}, [("follow", "Button", {"label": "Follow", "fullWidth": True}), ("write", "Button", {"label": "Message", "variant": "outline", "fullWidth": True})]),
        ("work", "Tabs", {"labels": "Work, Prints, About", "variant": "underline"}),
        ("shots", "Grid", {}, [
            ("s1", "Image", {"alt": "Red velvet seats", "height": "sm"}),
            ("s2", "Image", {"alt": "A stage door at night", "height": "sm"}),
        ]),
    ]),
])  # fmt: skip

WELCOME = _design("sunset", {"padding": "lg", "gap": "lg", "justify": "between"}, [
    ("art", "Image", {"alt": "A runner on a beach at sunrise", "height": "lg", "radius": "lg"}),
    ("words", "Column", {"gap": "sm"}, [
        ("tag", "Badge", {"text": "Ten minutes a day", "tone": "accent", "icon": "timer"}),
        ("title", "Text", {"text": "Move a little, every day", "variant": "display"}),
        ("text", "Text", {"text": "Short workouts that fit between two meetings. No equipment, no excuses.", "color": "muted"}),
    ]),
    ("acts", "Column", {"gap": "sm"}, [
        ("start", "Button", {"label": "Get started", "size": "lg", "fullWidth": True}),
        ("have", "Button", {"label": "I already have an account", "variant": "ghost", "fullWidth": True}),
    ]),
])  # fmt: skip

SETTINGS = _design("midnight", {"padding": "none", "gap": "none"}, [
    ("bar", "AppBar", {"title": "Settings", "leading": "arrow-left"}),
    ("body", "Column", {"padding": "md", "gap": "md"}, [
        ("me", "Card", {}, [("me_r", "Row", {}, [("face", "Avatar", {"name": "Sam Reyes"}), ("me_t", "Column", {"gap": "none"}, [("me_n", "Text", {"text": "Sam Reyes", "variant": "heading"}), ("me_m", "Text", {"text": "sam@example.com", "variant": "caption", "color": "muted"})])])]),
        ("alerts", "Card", {}, [
            ("alerts_h", "Text", {"text": "Alerts", "variant": "heading"}),
            ("push", "Switch", {"label": "Push messages", "note": "Only when something needs you"}),
            ("mail", "Switch", {"label": "Weekly summary", "on": False}),
        ]),
        ("sound", "Card", {}, [
            ("volume", "Slider", {"label": "Volume", "value": 60, "note": "60%"}),
            ("lang", "Select", {"label": "Language", "value": "English"}),
        ]),
        ("more", "Card", {}, [
            ("privacy", "ListItem", {"title": "Privacy", "icon": "shield"}),
            ("help", "ListItem", {"title": "Help", "icon": "info"}),
        ]),
        ("out", "Button", {"label": "Sign out", "variant": "outline", "icon": "log-out", "fullWidth": True}),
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

TECHNO = _design("noir", {"texture": "none"}, [
    ("rings", "Shape", _at(6, 5, 24, 17, kind="rings", fill="accent")),
    ("bolt", "Shape", _at(14, 9, 8, 9, kind="bolt", fill="ink")),
    ("title", "Headline", _at(2, 1, 20, 7, text="Night\nshift", font="Syne", color="ink", case="upper")),
    ("who", "Headline", _at(2, 12, 9, 5, text="Ada Volt\nK. Moreau\nTin Roof", font="Bebas Neue", color="ink", valign="end")),
    ("when", "Badge", _at(2, 18, 8, 2, text="Sat 21 March", shape="rectangle", fill="accent", color="paper")),
    ("where", "Paragraph", _at(2, 21, 14, 2, text="Doors 23:00. Hall 4, Dock Road.", size="lg", bold=True, valign="end")),
])  # fmt: skip

FILM = _design("desert", {"texture": "grain", "textureColor": "ink"}, [
    ("sun", "Shape", _at(7, 6, 10, 7, kind="circle", fill="accent")),
    ("far", "Shape", _at(-2, 9, 28, 10, kind="mountains", fill="second")),
    ("near", "Shape", _at(-1, 18, 26, 7, kind="rectangle", fill="ink")),
    ("title", "Headline", _at(2, 1, 20, 5, text="The long road south", font="Abril Fatface", color="ink", align="center")),
    ("what", "Paragraph", _at(3, 19, 18, 2, text="A film about two sisters and one old van.", size="lg", color="paper", bold=True, align="center")),
    ("when", "Paragraph", _at(3, 21, 18, 2, text="In cinemas 12 June", size="md", color="paper", align="center", valign="end")),
])  # fmt: skip

MEETUP = _design("cobalt", {"format": "square", "texture": "none"}, [
    ("dots", "Shape", _at(14, 12, 11, 13, kind="triangles", fill="second")),
    ("title", "Headline", _at(2, 2, 20, 9, text="Small tools,\nbig ideas", font="Space Grotesk", color="ink")),
    ("tag", "Badge", _at(2, 13, 9, 2, text="Free entry", shape="rounded", fill="accent", color="paper")),
    ("what", "Paragraph", _at(2, 17, 11, 5, text="Six short talks by people who build things.\n\nThu 9 April, 18:30\nThe Print Works", size="lg", bold=True, valign="end")),
])  # fmt: skip

BAKE = _design("sorbet", {"texture": "none"}, [
    ("cloud", "Shape", _at(1, 8, 22, 11, kind="cloud", fill="second")),
    ("cake", "Symbol", _at(7, 9, 10, 8, name="cake", color="ink")),
    ("title", "Headline", _at(2, 1, 20, 6, text="Bake sale", font="Shrikhand", color="ink", align="center")),
    ("price", "Badge", _at(16, 7, 6, 4, text="From 1.50", shape="seal", fill="accent", color="paper", rotate=10)),
    ("what", "Paragraph", _at(3, 19, 18, 4, text="Pies, buns and very tall cakes.\nFriday from 14:00, school yard.", size="lg", bold=True, align="center", valign="end")),
])  # fmt: skip

TRAVEL = _design("glacier", {"format": "post", "gradient": "soft"}, [
    ("frame", "Shape", _at(1, 1, 22, 22, kind="frame", fill="ink")),
    ("peaks", "Shape", _at(2, 11, 20, 8, kind="mountains", fill="second")),
    ("sun", "Shape", _at(14, 8, 5, 4, kind="circle", fill="accent")),
    ("title", "Headline", _at(3, 3, 18, 5, text="Go north", font="Alfa Slab One", color="ink", align="center")),
    ("what", "Paragraph", _at(4, 20, 16, 2, text="Night trains to the fjords, from 39", size="lg", bold=True, align="center")),
])  # fmt: skip

PARTY = _design("sunflower", {"texture": "confetti", "textureColor": "accent"}, [
    ("star", "Shape", _at(3, 7, 18, 12, kind="sunburst", fill="third")),
    ("age", "Headline", _at(7, 9, 10, 8, text="30", font="Bungee", color="accent", align="center", valign="center")),
    ("title", "Headline", _at(2, 1, 20, 5, text="Leo turns", font="Righteous", color="ink", align="center")),
    ("what", "Paragraph", _at(3, 20, 18, 3, text="Saturday, 19:00, at the boat house. Bring shoes you can dance in.", size="lg", bold=True, align="center", valign="end")),
])  # fmt: skip

HIRING = _design("bauhaus", {"format": "post", "texture": "none"}, [
    ("a", "Shape", _at(12, 11, 12, 9, kind="quarter", fill="accent")),
    ("b", "Shape", _at(0, 11, 12, 9, kind="half", fill="second")),
    ("c", "Shape", _at(9, 13, 6, 5, kind="circle", fill="third")),
    ("title", "Headline", _at(2, 1, 20, 9, text="We need\na baker", font="Big Shoulders Display", color="ink", case="upper")),
    ("what", "Paragraph", _at(2, 21, 20, 2, text="Four days a week, no nights. Ask at the counter.", size="lg", bold=True)),
])  # fmt: skip

TEMPLATES = {
    "ui": {
        "login": ("Sign in", LOGIN),
        "food": ("Food delivery", FOOD),
        "dashboard": ("Dashboard", DASHBOARD),
        "music": ("Music player", MUSIC),
        "chat": ("Chat", CHAT),
        "profile": ("Profile", PROFILE),
        "welcome": ("Welcome", WELCOME),
        "settings": ("Settings", SETTINGS),
        "trip": ("Trip plan", TRIP),
        "shop": ("Checkout", SHOP),
    },
    "poster": {
        "jazz": ("Late horns", JAZZ),
        "market": ("Saturday market", MARKET),
        "techno": ("Night shift", TECHNO),
        "film": ("The long road south", FILM),
        "bake": ("Bake sale", BAKE),
        "travel": ("Go north", TRAVEL),
        "party": ("Leo turns 30", PARTY),
        "meetup": ("Small tools", MEETUP),
        "hiring": ("We need a baker", HIRING),
        "show": ("Soft machines", SHOW),
        "sale": ("Kiln clearance", SALE),
    },
}
