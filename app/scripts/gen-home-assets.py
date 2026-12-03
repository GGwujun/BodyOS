"""
首页 C/A 主题用的小图 —— 一次生成,随代码走。

为什么是位图而不是 SVG:
微信小程序里 `<image>` 对 SVG 的支持并不稳,而波浪和图标要么带半透明层次、
要么要从图标库重新上色,用 CSS 拼会变形。统一在 4x 画布上画好再缩回来。
五段完成环不在这里了:86px 位图在 2x/3x 屏上会糊,改由 components/Ring5 用
Canvas 按 dpr 画,几何和设计稿的 SVG 一致。

生成物都进 `src/assets/home/`:
  wave-day/night.png          深绿头图底部的两层波浪
  icon-*-day/night.png        按 C/A 两套色板重上色的 72px 图标
  moon-day/night.png          休息日的月牙（原图标库没有）
  steps-day/night.png         步数脚印（原图标库没有）
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "src" / "assets"
OUT = ASSETS / "home"
OUT.mkdir(parents=True, exist_ok=True)

SS = 4  # 超采样倍数:86 -> 344,缩回 86 后弧线没有锯齿

DAY = {
    "green": (14, 107, 82),
    "track": (228, 235, 230),
    "sky": (79, 138, 156),
    "on_green": (247, 251, 246),
}
NIGHT = {
    "green": (53, 224, 161),
    "track": (35, 46, 39),
    "sky": (127, 176, 194),
    "on_green": (53, 224, 161),
}


def save(im: Image.Image, name: str, size: int | tuple[int, int] | None = None) -> None:
    if size is not None:
        if isinstance(size, int):
            size = (size, size)
        im = im.resize(size, Image.LANCZOS)
    im.save(OUT / name, optimize=True)
    print("wrote", OUT / name, im.size)


def bez(p0, p1, p2, p3, t):
    mt = 1 - t
    return (
        mt ** 3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t ** 3 * p3[0],
        mt ** 3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t ** 3 * p3[1],
    )


def cubic_polyline(segments, steps=30):
    pts = []
    for seg in segments:
        p0, p1, p2, p3 = seg
        for k in range(1, steps + 1):
            pts.append(bez(p0, p1, p2, p3, k / steps))
    return pts


def draw_wave(paths, color, scale=3) -> Image.Image:
    """按设计稿那两条贝塞尔路径画波浪;paths 是 [(控制点, 透明度), ...]。"""
    w, h = 390 * scale, 58 * scale
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for path, alpha in paths:
        pts = cubic_polyline(path)
        pts += [(390, 58), (0, 58)]
        scaled = [(x * scale, y * scale) for x, y in pts]
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        ImageDraw.Draw(layer).polygon(scaled, fill=(*color, round(alpha * 255)))
        im = Image.alpha_composite(im, layer)
    return im


def recolor(src: Path, color: tuple, dst: Path) -> None:
    """把单色图标整块换成目标色,保留 alpha —— 边缘的半透明就是抗锯齿。"""
    im = Image.open(src).convert("RGBA")
    px = im.load()
    w, h = im.size
    for y in range(h):
        for x in range(w):
            _, _, _, a = px[x, y]
            if a:
                px[x, y] = (*color, a)
    im.save(dst, optimize=True)
    print("wrote", dst, im.size)


def make_moon(color: tuple) -> Image.Image:
    """月牙:一个圆减去偏右上的另一个圆。"""
    size = 72 * SS
    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    md.ellipse((14 * SS, 14 * SS, 58 * SS, 58 * SS), fill=255)
    md.ellipse((28 * SS, 6 * SS, 72 * SS, 50 * SS), fill=0)
    im = Image.new("RGBA", (size, size), (*color, 0))
    im.putalpha(mask)
    return im


def make_footprint(color: tuple) -> Image.Image:
    """步数脚印:脚掌 + 四颗脚趾,斜着站。小尺寸下读成一个脚印就够了。"""
    size = 72 * SS
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    # 脚掌
    d.rounded_rectangle((25 * SS, 28 * SS, 45 * SS, 60 * SS), radius=10 * SS, fill=color)
    d.rounded_rectangle((27 * SS, 20 * SS, 43 * SS, 36 * SS), radius=8 * SS, fill=color)
    # 脚趾:由外侧到内侧逐渐变小
    toes = [(22, 20, 4.6), (29, 15, 4.9), (37, 14, 4.7), (44, 16, 4.2), (50, 20, 3.6)]
    for cx, cy, rr in toes:
        d.ellipse(((cx - rr) * SS, (cy - rr) * SS, (cx + rr) * SS, (cy + rr) * SS), fill=color)
    return layer.rotate(-12, resample=Image.BICUBIC, center=(36 * SS, 40 * SS))


def main() -> None:
    # 设计稿两条波浪:第一条从 (0,34) 起,第二条从 (0,48) 起
    wave1 = [
        ((0, 34), (58, 4), (108, 26), (160, 14)),
        ((160, 14), (214, 2), (268, 40), (314, 24)),
        ((314, 24), (346, 13), (370, 16), (390, 22)),
    ]
    wave2 = [
        ((0, 48), (66, 28), (124, 50), (186, 38)),
        ((186, 38), (244, 27), (288, 56), (328, 48)),
        ((328, 48), (352, 43), (374, 44), (390, 48)),
    ]
    save(draw_wave([(wave1, .13), (wave2, .19)], (247, 251, 246)), "wave-day.png", (390, 58))
    # 夜间:绿色波浪整体再压 0.5 透明度（设计稿 `.screen.night .hero-wave { opacity:.5 }`）
    save(draw_wave([(wave1, .065), (wave2, .095)], (53, 224, 161)), "wave-night.png", (390, 58))

    icons = ASSETS / "icons"
    for label, colors in (("day", DAY), ("night", NIGHT)):
        recolor(icons / "food.png", colors["green"], OUT / f"icon-food-{label}.png")
        recolor(icons / "scale.png", colors["green"], OUT / f"icon-scale-{label}.png")
        recolor(icons / "drop.png", colors["sky"], OUT / f"icon-drop-{label}.png")
        recolor(icons / "run.png", colors["sky"], OUT / f"icon-cardio-{label}.png")
        recolor(icons / "dumbbell.png", colors["on_green"], OUT / f"icon-train-{label}.png")
        save(make_moon(colors["green"]), f"moon-{label}.png", 72)
        save(make_footprint(colors["sky"]), f"steps-{label}.png", 72)


if __name__ == "__main__":
    main()
