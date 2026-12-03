"""Generate the PWA raster icons from the same geometry as public/favicon.svg.

Run with the bundled Python: `python scripts/generate-icons.py`.
Pillow is required (available in the workspace runtime).
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

PUBLIC = Path(__file__).resolve().parent.parent / "public"

BG = (11, 12, 14, 255)  # obsidian canvas
EMERALD = (16, 185, 129, 255)
EMERALD_SOFT = (16, 185, 129, 150)
AMBER = (245, 158, 11, 255)

SS = 4  # supersampling factor for crisp edges


def _draw_bed(size: int, inset_ratio: float, radius_ratio: float) -> Image.Image:
    canvas = size * SS
    image = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    radius = int(canvas * radius_ratio)
    draw.rounded_rectangle((0, 0, canvas - 1, canvas - 1), radius=radius, fill=BG)

    inset = int(canvas * inset_ratio)
    inner = canvas - inset * 2

    # Mattress
    mattress_top = inset + int(inner * 0.54)
    mattress_h = int(inner * 0.20)
    draw.rounded_rectangle(
        (inset, mattress_top, inset + inner, mattress_top + mattress_h),
        radius=int(inner * 0.075),
        fill=EMERALD,
    )

    # Two pillows sitting on the mattress
    pillow_y = inset + int(inner * 0.24)
    pillow_h = int(inner * 0.17)
    pillow_w = int(inner * 0.43)
    gap = inner - pillow_w * 2

    draw.rounded_rectangle(
        (inset, pillow_y, inset + pillow_w, pillow_y + pillow_h),
        radius=int(inner * 0.07),
        fill=AMBER,
    )
    draw.rounded_rectangle(
        (inset + pillow_w + gap, pillow_y, inset + inner, pillow_y + pillow_h),
        radius=int(inner * 0.07),
        fill=EMERALD_SOFT,
    )

    return image.resize((size, size), Image.LANCZOS)


def main() -> None:
    PUBLIC.mkdir(parents=True, exist_ok=True)

    targets = [
        ("pwa-192x192.png", 192, 0.18, 0.22),
        ("pwa-512x512.png", 512, 0.18, 0.22),
        ("pwa-maskable-512x512.png", 512, 0.28, 0.0),
        ("apple-touch-icon.png", 180, 0.16, 0.0),
    ]

    for name, size, inset, radius in targets:
        icon = _draw_bed(size, inset, radius)
        if name == "apple-touch-icon.png":
            # iOS masks the corners itself; keep the canvas opaque.
            flat = Image.new("RGB", icon.size, BG[:3])
            flat.paste(icon, mask=icon)
            flat.save(PUBLIC / name, format="PNG")
        else:
            icon.save(PUBLIC / name, format="PNG")
        print(f"wrote {name} ({size}×{size})")


if __name__ == "__main__":
    main()
