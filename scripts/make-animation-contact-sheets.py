"""Compose public v0.11 before/after/animated contact sheets from E2E exports.

Reads docs/evidence/v011-animation-e2e.json contactFrames and the exported PNGs
under tests/e2e-output/animation-v011, writing docs/evidence/v011-contact-*.png.
Run after `node scripts/animation-v011-e2e.mjs` (requires Pillow, pinned in
scripts/requirements-test.txt). Public synthetic fixtures only.
"""
from __future__ import annotations

import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
EVIDENCE = ROOT / "docs" / "evidence"
OUT_DIR = ROOT / "tests" / "e2e-output" / "animation-v011"
PANEL = 320
GAP = 12
HEADER = 52
LABEL_H = 24


def font(size: int = 13) -> ImageFont.ImageFont:
    try:
        return ImageFont.truetype("arial.ttf", size)
    except OSError:
        return ImageFont.load_default()


def checker(size: int, tile: int = 16) -> Image.Image:
    img = Image.new("RGBA", (size, size), (32, 38, 47, 255))
    draw = ImageDraw.Draw(img)
    for y in range(0, size, tile):
        for x in range(0, size, tile):
            if ((x // tile) ^ (y // tile)) & 1:
                draw.rectangle([x, y, x + tile - 1, y + tile - 1], fill=(46, 54, 66, 255))
    return img


def panel_for(path: Path, size: int = PANEL) -> Image.Image:
    panel = checker(size)
    if not path.exists():
        ImageDraw.Draw(panel).text((12, size // 2), "missing frame", fill=(230, 120, 120, 255), font=font(14))
        return panel
    img = Image.open(path).convert("RGBA")
    scale = min(size / img.width, size / img.height)
    nw, nh = max(1, round(img.width * scale)), max(1, round(img.height * scale))
    resized = img.resize((nw, nh), Image.Resampling.LANCZOS)
    panel.alpha_composite(resized, ((size - nw) // 2, (size - nh) // 2))
    return panel


def labeled(panel: Image.Image, label: str) -> Image.Image:
    out = Image.new("RGBA", (PANEL, PANEL + LABEL_H), (18, 22, 29, 255))
    out.alpha_composite(panel, (0, LABEL_H))
    ImageDraw.Draw(out).text((8, 5), label, fill=(235, 240, 247, 255), font=font(12))
    return out


def main() -> None:
    data = json.loads((EVIDENCE / "v011-animation-e2e.json").read_text(encoding="utf-8"))
    frames = data.get("contactFrames") or {}
    for name, entry in frames.items():
        before = panel_for(Path(entry["before"]))
        after = panel_for(Path(entry["after"]))
        anim_paths = [Path(p) for p in entry.get("anim", [])]
        panels = [
            labeled(before, "1 · Bind pose (exported clean)"),
            labeled(after, "2 · Bone-rotated pose (exported clean)"),
        ]
        fractions = [0.0, 0.33, 0.66, 1.0]
        for index, path in enumerate(anim_paths[:4]):
            panels.append(
                labeled(panel_for(path), f"{index + 3} · Recorded playback frame @ {int(fractions[index] * 100)}%")
            )
        cols = 3
        rows = (len(panels) + cols - 1) // cols
        cell_w = PANEL
        cell_h = PANEL + LABEL_H
        sheet_w = cols * cell_w + (cols + 1) * GAP
        sheet_h = HEADER + rows * cell_h + (rows + 1) * GAP
        sheet = Image.new("RGBA", (sheet_w, sheet_h), (13, 16, 22, 255))
        draw = ImageDraw.Draw(sheet)
        draw.text((GAP, 8), f"FabPoser v0.11 · public synthetic fixture: {name}", fill=(245, 248, 252, 255), font=font(17))
        draw.text(
            (GAP, 31),
            "Rendered from evaluated rig + LBS mesh + Canvas2D triangle mapping; exported PNGs contain no editor overlays. Source artwork unchanged.",
            fill=(150, 162, 180, 255),
            font=font(11),
        )
        for index, panel in enumerate(panels):
            col, row = index % cols, index // cols
            x = GAP + col * (cell_w + GAP)
            y = HEADER + GAP + row * (cell_h + GAP)
            sheet.alpha_composite(panel, (x, y))
        out_path = EVIDENCE / f"v011-contact-{name}.png"
        sheet.convert("RGB").save(out_path, optimize=True)
        print(f"contact sheet {out_path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
