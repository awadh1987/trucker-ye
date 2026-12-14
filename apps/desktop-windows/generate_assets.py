"""Generate multi-resolution Windows .ico icons and NSIS MUI2 .bmp graphics for Trucker OS."""

from __future__ import annotations

import os
import shutil
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.abspath(__file__))
BRAND_SRC = "/srv/trucker-ye/app/apps/web-marketplace/public/images/brand"
ASSETS_DIR = os.path.join(ROOT, "assets")
APP_DIR = os.path.join(ROOT, "app")

NAVY = (15, 23, 42)      # #0F172A
AMBER = (245, 158, 11)   # #F59E0B
EMERALD = (16, 185, 129) # #10B981
SLATE_LINE = (30, 41, 59)

ICO_SIZES = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]


def make_ico(src_filename: str, dst_path: str) -> None:
    im = Image.open(os.path.join(BRAND_SRC, src_filename)).convert("RGBA")
    if im.size != (256, 256):
        im = im.resize((256, 256), Image.Resampling.LANCZOS)
    im.save(dst_path, format="ICO", sizes=ICO_SIZES)


def make_wizard_bmp(dst_path: str) -> None:
    """Create 164x314 24-bit RGB BMP for NSIS MUI2 welcome/finish sidebar."""
    w, h = 164, 314
    canvas = Image.new("RGB", (w, h), NAVY)
    draw = ImageDraw.Draw(canvas)

    # Top Amber Gold accent stripe
    draw.rectangle([0, 0, w - 1, 5], fill=AMBER)

    # Bottom cropped 16:9 dispatch banner (subtle atmospheric footer)
    banner = Image.open(os.path.join(BRAND_SRC, "splash-landscape-dispatch.jpg")).convert("RGB")
    bw, bh = banner.size
    crop_h = 136
    scale = max(w / bw, crop_h / bh)
    resized = banner.resize((int(bw * scale), int(bh * scale)), Image.Resampling.LANCZOS)
    cx = max(0, (resized.width - w) // 2)
    cropped = resized.crop((cx, 0, cx + w, crop_h))
    # Darken slightly for crisp foreground contrast
    overlay = Image.new("RGB", (w, crop_h), NAVY)
    blended = Image.blend(cropped, overlay, 0.35)
    canvas.paste(blended, (0, h - crop_h - 6))

    # Centered dark-navy Trucker OS square mark with subtle amber frame
    emblem = Image.open(os.path.join(BRAND_SRC, "icon-dark.png")).convert("RGBA")
    emblem_size = 112
    emblem = emblem.resize((emblem_size, emblem_size), Image.Resampling.LANCZOS)
    ex = (w - emblem_size) // 2
    ey = 30
    draw.rounded_rectangle(
        [ex - 3, ey - 3, ex + emblem_size + 2, ey + emblem_size + 2],
        radius=16,
        outline=AMBER,
        width=2,
    )
    canvas.paste(emblem.convert("RGB"), (ex, ey))

    # Divider bars
    draw.rectangle([20, 158, w - 21, 160], fill=SLATE_LINE)
    draw.rectangle([44, 158, w - 45, 160], fill=AMBER)

    # Bottom Emerald Route accent stripe
    draw.rectangle([0, h - 6, w - 1, h - 1], fill=EMERALD)
    canvas.save(dst_path, format="BMP")


def make_header_bmp(dst_path: str) -> None:
    """Create 150x57 24-bit RGB BMP for NSIS MUI2 page header."""
    w, h = 150, 57
    canvas = Image.new("RGB", (w, h), NAVY)
    draw = ImageDraw.Draw(canvas)

    # Top Amber Gold + bottom Emerald stripes
    draw.rectangle([0, 0, w - 1, 2], fill=AMBER)
    draw.rectangle([0, h - 3, w - 1, h - 1], fill=EMERALD)

    # Right-aligned square icon mark inside header
    emblem = Image.open(os.path.join(BRAND_SRC, "icon-dark.png")).convert("RGB")
    es = 43
    emblem = emblem.resize((es, es), Image.Resampling.LANCZOS)
    ex = w - es - 10
    ey = (h - es) // 2
    draw.rectangle([ex - 1, ey - 1, ex + es, ey + es], outline=AMBER, width=1)
    canvas.paste(emblem, (ex, ey))

    # Left decorative route bars
    draw.rectangle([12, 22, 68, 25], fill=AMBER)
    draw.rectangle([12, 31, 52, 34], fill=EMERALD)
    canvas.save(dst_path, format="BMP")


def main() -> None:
    os.makedirs(ASSETS_DIR, exist_ok=True)
    os.makedirs(APP_DIR, exist_ok=True)

    make_ico("icon-dark.png", os.path.join(ASSETS_DIR, "trucker-os.ico"))
    make_ico("icon-light.png", os.path.join(ASSETS_DIR, "trucker-os-light.ico"))
    make_ico("logo-lockup-light.png", os.path.join(ASSETS_DIR, "trucker-os-lockup.ico"))
    make_wizard_bmp(os.path.join(ASSETS_DIR, "installer-wizard.bmp"))
    make_header_bmp(os.path.join(ASSETS_DIR, "installer-header.bmp"))

    shutil.copy2(os.path.join(ASSETS_DIR, "trucker-os.ico"), os.path.join(APP_DIR, "trucker-os.ico"))
    shutil.copy2(os.path.join(ASSETS_DIR, "trucker-os-light.ico"), os.path.join(APP_DIR, "trucker-os-light.ico"))
    shutil.copy2(os.path.join(BRAND_SRC, "splash-landscape-dispatch.jpg"), os.path.join(APP_DIR, "splash-16x9.jpg"))

    for d in (ASSETS_DIR, APP_DIR):
        for fn in sorted(os.listdir(d)):
            p = os.path.join(d, fn)
            print(f"{p}: {os.path.getsize(p)} bytes")


if __name__ == "__main__":
    main()
