"""Draws the trackside ad boards (@builtbydimi self-promo) into public/dressing/ads.webp (2048x2048, 2 cols x 8 rows of 1024x256).
Slot order must match AD_SLOTS in apps/web/src/track/dressing/layout.ts. Uses macOS system fonts. Usage: python3 scripts/dressing/pack-atlas.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageEnhance, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'public' / 'dressing' / 'ads.webp'
TW, TH, PAD = 1024, 256, 4  # tile size and edge padding (repeated pixels) against mip bleed
SS = 2  # supersampling for clean edges
W, H = TW * SS, TH * SS
HANDLE = '@builtbydimi'

# Game palette (apps/web/src/game/style.css) plus the classic trackside red and yellow.
INK = '#05070a'
CARBON = '#11161c'
DEEP = '#04201e'
TEAL = '#00c2b8'
WHITE = '#eef2f5'
RED = '#e1251b'
YELLOW = '#ffd23f'

AVENIR = '/System/Library/Fonts/Avenir Next Condensed.ttc'
FACES = {'heavy': 8, 'heavy-italic': 9, 'bold': 0, 'demi': 2}


SUP = '/System/Library/Fonts/Supplemental/'
FILES = {'black': SUP + 'Arial Black.ttf', 'serif': SUP + 'Georgia Bold Italic.ttf', 'arial': SUP + 'Arial Bold.ttf'}


def font(face, size):
    size = max(8, int(size))
    try:
        if face in FILES:
            return ImageFont.truetype(FILES[face], size)
        return ImageFont.truetype(AVENIR, size, index=FACES[face])
    except OSError:  # not on macOS: Pillow's bundled font keeps the script running
        return ImageFont.load_default(size)


def fit(d, text, face, box_w, box_h):
    """Largest font whose cap-height box fits box_w x box_h."""
    size = box_h * 1.6
    while size > 8:
        f = font(face, size)
        l, t, r, b = d.textbbox((0, 0), text, font=f, anchor='ls')
        if r - l <= box_w and -t <= box_h:
            return f
        size *= 0.97
    return font(face, 8)


def x_mark(d, x, y, s, fg, bg):
    """X logo in an s x s box at (x, y): thin '/' stroke behind an outlined '\\' parallelogram."""
    p = lambda u, v: (x + u * s, y + v * s)
    t = 0.085
    d.polygon([p(0.80, 0), p(0.80 + t * 1.25, 0), p(0.12 + t * 1.25, 1), p(0.12, 1)], fill=fg)
    d.polygon([p(0, 0), p(0.31, 0), p(1, 1), p(0.69, 1)], fill=fg)
    e = 0.065
    d.polygon([p(e * 1.6, e), p(0.31 - e * 0.4, e), p(1 - e * 1.6, 1 - e), p(0.69 + e * 0.4, 1 - e)], fill=bg)


def handle(d, cx, cy, box_w, box_h, fg, mark, bg):
    """X mark right before @builtbydimi, the pair centred on (cx, cy)."""
    s = box_h * 0.84
    gap = s * 0.3
    f = fit(d, HANDLE, 'heavy-italic', box_w - s - gap, box_h)
    l, t, r, b = d.textbbox((0, 0), HANDLE, font=f, anchor='ls')
    cap = -t * 0.78  # x-height-ish centre for the mark, between ascenders and baseline
    w = s + gap + (r - l)
    x0 = cx - w / 2
    base = cy + cap / 2 + box_h * 0.06
    x_mark(d, x0, base - cap / 2 - s / 2 - box_h * 0.04, s, mark, bg)
    d.text((x0 + s + gap - l, base), HANDLE, font=f, fill=fg, anchor='ls')


def plain(bg, fg, mark, line):
    """Centred X mark and handle with a thin accent bar at each end."""
    def draw():
        im = Image.new('RGB', (W, H), bg)
        d = ImageDraw.Draw(im)
        for x0 in (0, W * 0.975):
            d.rectangle([x0, 0, x0 + W * 0.025, H], fill=line)
        handle(d, W * 0.5, H * 0.5, W * 0.78, H * 0.46, fg, mark, bg)
        return im
    return draw


# Parody boards: invented names and jokes only, in our own type and palette (no real logos or trade dress).
def parody(bg, name, face, fg, tag, tag_fg):
    """Name across the left of the board, tagline on the right after a thin rule, like the @builtbydimi boards."""
    def draw():
        im = Image.new('RGB', (W, H), bg)
        d = ImageDraw.Draw(im)
        f = fit(d, name, face, W * 0.52, H * 0.46)
        l, t, r, b = d.textbbox((0, 0), name, font=f, anchor='ls')
        d.text((W * 0.31 - (l + r) / 2, H * 0.5 - t / 2), name, font=f, fill=fg, anchor='ls')
        d.rectangle([W * 0.6, H * 0.24, W * 0.6 + H * 0.02, H * 0.76], fill=tag_fg)
        lines = tag.split('  ·  ') if '  ·  ' in tag else [tag]
        if len(lines) == 1 and len(tag) > 16:
            words = tag.split(' ')
            cut = min(range(1, len(words)), key=lambda k: abs(len(' '.join(words[:k])) - len(tag) / 2))
            lines = [' '.join(words[:cut]), ' '.join(words[cut:])]
        lh = H * 0.36 / len(lines) if len(lines) > 1 else H * 0.2
        tf = min((fit(d, ln, 'demi', W * 0.32, lh * 0.82) for ln in lines), key=lambda f: f.size)
        y0 = H * 0.5 - lh * (len(lines) - 1) / 2
        for k, ln in enumerate(lines):
            d.text((W * 0.64, y0 + k * lh), ln, font=tf, fill=tag_fg, anchor='lm')
        return im
    return draw


def gaggle():
    im = Image.new('RGB', (W, H), WHITE)
    d = ImageDraw.Draw(im)
    f = fit(d, 'Gaggle', 'heavy', W * 0.3, H * 0.38)
    d.text((W * 0.2, H * 0.62), 'Gaggle', font=f, fill=INK, anchor='ms')
    box = [W * 0.39, H * 0.3, W * 0.95, H * 0.7]
    d.rounded_rectangle(box, H * 0.2, fill='#ffffff', outline='#b9c0c8', width=int(H * 0.02))
    d.ellipse([W * 0.415, H * 0.41, W * 0.415 + H * 0.15, H * 0.56], outline='#6b7480', width=int(H * 0.025))
    d.line([(W * 0.415 + H * 0.13, H * 0.54), (W * 0.415 + H * 0.2, H * 0.61)], fill='#6b7480', width=int(H * 0.03))
    tf = fit(d, 'did you mean: brake later?', 'demi', W * 0.42, H * 0.17)
    d.text((W * 0.475, H * 0.5), 'did you mean: brake later?', font=tf, fill='#3c4249', anchor='lm')
    return im


def printed(img):
    """Printed-vinyl inks: a little less saturated, no pure black or white (grain and grime are in the shader)."""
    img = ImageEnhance.Color(img).enhance(0.82)
    return img.point(lambda v: int(20 + v * (222 - 20) / 255))


def padded(img):
    """Shrink to the inner tile and repeat its border pixels into the padding."""
    inner = img.resize((TW - 2 * PAD, TH - 2 * PAD), Image.LANCZOS)
    tile = inner.resize((TW, TH))
    tile.paste(inner, (PAD, PAD))
    return tile


def distance_boards():
    """150 / 100 / 50 m boards and a blank white board, 256x256 each."""
    tile = Image.new('RGB', (TW, TH), 'white')
    d = ImageDraw.Draw(tile)
    f3, f2 = font('arial', 120), font('arial', 150)
    for k, label in enumerate(['150', '100', '50']):
        x0 = k * 256
        d.rectangle([x0 + 10, 10, x0 + 245, 245], outline='black', width=10)
        f = f3 if len(label) == 3 else f2
        w = d.textlength(label, font=f)
        d.text((x0 + 128 - w / 2, 128), label, fill='black', font=f, anchor='lm')
    return tile


def chevrons():
    tile = Image.new('RGB', (TW, TH), 'white')
    d = ImageDraw.Draw(tile)
    for x in range(-256, TW + 256, 128):
        d.polygon([(x, 0), (x + 64, 0), (x + 128, TH / 2), (x + 64, TH), (x, TH), (x + 64, TH / 2)], fill=(200, 30, 30))
    return tile


# Slots 0-11 and 14-15 (12 and 13 are the distance boards and chevrons); AD_SLOTS in layout.ts picks the mix,
# one @builtbydimi board in three.
BOARDS = [
    plain(YELLOW, INK, INK, RED),  # 0 mine, yellow walls
    lambda: Image.new('RGB', (W, H), WHITE),  # 1 spare
    plain(INK, WHITE, TEAL, TEAL),  # 2 mine
    parody(YELLOW, 'IKEYA', 'black', INK, 'FLAT-PACK FRONT WINGS  ·  SOME ASSEMBLY REQUIRED', INK),  # 3 yellow walls + banners
    plain(RED, WHITE, WHITE, YELLOW),  # 4 mine
    parody(YELLOW, 'lift & coast', 'heavy', INK, 'YOUR RIDE SAVES FUEL', RED),  # 5 yellow walls + banners
    plain(DEEP, WHITE, TEAL, TEAL),  # 6 mine
    parody(INK, 'NYKE', 'heavy-italic', WHITE, 'JUST BRAKE IT.', TEAL),  # 7
    parody(INK, 'NETFLUX', 'heavy', RED, 'ARE YOU STILL RACING?', WHITE),  # 8
    parody(WHITE, 'T E S L E R', 'demi', INK, 'AUTOPILOT SOLD SEPARATELY', RED),  # 9
    parody('#4f9a1c', 'duolapgo', 'heavy', WHITE, 'YOUR LAP STREAK IS IN DANGER', '#f3f7ee'),  # 10
    gaggle,  # 11
]
EXTRA = [
    parody(RED, 'Torque-a-Cola', 'serif', WHITE, 'OPEN HAPPINESS  ·  CLOSE THE GAP', WHITE),  # 14
    plain(CARBON, WHITE, RED, RED),  # 15 mine
]

atlas = Image.new('RGB', (2 * TW, 8 * TH), 'white')
tiles = [padded(printed(b().resize((TW, TH), Image.LANCZOS))) for b in BOARDS]
tiles += [distance_boards(), chevrons()]
tiles += [padded(printed(b().resize((TW, TH), Image.LANCZOS))) for b in EXTRA]
for i, t in enumerate(tiles):
    atlas.paste(t, ((i % 2) * TW, (i // 2) * TH))
OUT.parent.mkdir(parents=True, exist_ok=True)
atlas.save(OUT, 'WEBP', quality=86, method=6)
print(OUT, OUT.stat().st_size // 1024, 'KB')
