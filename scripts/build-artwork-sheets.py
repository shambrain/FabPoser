#!/usr/bin/env python3
"""Post-process local artwork evaluation exports into review sheets + metrics.

Reads tests/e2e-output/artwork-eval/results.json written by
scripts/evaluate-artwork.mjs, compares Exact Front exports against the source
originals, builds local visual review sheets (ignored by Git), and writes the
metrics JSON under docs/evidence/ (no private image data is committed).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageStat

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "tests" / "e2e-output" / "artwork-eval"
SHEETS = OUT / "sheets"
SHEETS.mkdir(parents=True, exist_ok=True)


def load_font(size: int, bold: bool = False) -> ImageFont.ImageFont:
    candidates = [
        "C:/Windows/Fonts/segoeuib.ttf" if bold else "C:/Windows/Fonts/segoeui.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for c in candidates:
        try:
            return ImageFont.truetype(c, size)
        except Exception:
            continue
    return ImageFont.load_default()


def alpha_stats(img: Image.Image) -> dict:
    a = img.convert("RGBA").getchannel("A")
    hist = a.histogram()
    total = sum(hist)
    return {
        "transparent": hist[0],
        "opaque": hist[255],
        "partial": sum(hist[1:255]),
        "total": total,
        "transparentFraction": round(hist[0] / total, 4) if total else 0.0,
    }


def draw_checker(draw: ImageDraw.ImageDraw, x0: int, y0: int, w: int, h: int, cs: int = 14) -> None:
    for y in range(y0, y0 + h, cs):
        for x in range(x0, x0 + w, cs):
            on = (((x - x0) // cs) + ((y - y0) // cs)) % 2 == 0
            color = (12, 15, 21) if on else (20, 25, 32)
            draw.rectangle([x, y, min(x + cs - 1, x0 + w - 1), min(y + cs - 1, y0 + h - 1)], fill=color)


def paste_fit(sheet: Image.Image, img: Image.Image, x0: int, y0: int, cw: int, ch: int, pad: int = 12) -> None:
    img = img.convert("RGBA")
    scale = min((cw - pad * 2) / img.width, (ch - pad * 2) / img.height, 1.0)
    # Upscale small 4x-style synthetic exports only if needed to review details; cap at 2x.
    if scale < 1.0:
        nw, nh = max(1, round(img.width * scale)), max(1, round(img.height * scale))
        img = img.resize((nw, nh), Image.Resampling.LANCZOS)
    else:
        nw, nh = img.width, img.height
    px = x0 + (cw - nw) // 2
    py = y0 + (ch - nh) // 2
    sheet.paste(img, (px, py), img)


def build_item_sheet(item: dict, src_img: Image.Image, panels: list[tuple[str, Path, str]]) -> Path:
    cols, rows = 2, 3
    cell_w, cell_h, header, pad = 720, 430, 34, 14
    sheet = Image.new("RGBA", (pad + cols * (cell_w + pad), pad + rows * (header + cell_h + pad)), (14, 17, 22, 255))
    draw = ImageDraw.Draw(sheet)
    font = load_font(17, bold=True)
    font_small = load_font(13)
    for idx, (label, path, sub) in enumerate(panels):
        col, row = idx % cols, idx // cols
        x0 = pad + col * (cell_w + pad)
        y0 = pad + row * (header + cell_h + pad)
        draw.rectangle([x0, y0, x0 + cell_w, y0 + header + cell_h], fill=(23, 29, 38, 255), outline=(43, 53, 66, 255))
        draw.text((x0 + 12, y0 + 7), label, fill=(242, 245, 249, 255), font=font)
        draw.text((x0 + cell_w - 12, y0 + 11), sub, fill=(160, 172, 188, 255), font=font_small, anchor="ra")
        draw_checker(draw, x0 + 1, y0 + header, cell_w - 2, cell_h - 1)
        if path.is_file():
            img = Image.open(path)
            paste_fit(sheet, img, x0 + 1, y0 + header, cell_w - 2, cell_h - 1)
        else:
            draw.text((x0 + 20, y0 + header + 20), f"missing: {path}", fill=(240, 82, 82, 255), font=font_small)
    out = SHEETS / f"{item['id']}-review-sheet.png"
    sheet.convert("RGB").save(out)
    return out


def build_contact_sheet(items: list[dict]) -> Path:
    cols = 4
    rows = (len(items) + cols - 1) // cols
    cell_w, cell_h, header, pad = 360, 320, 30, 14
    sheet = Image.new("RGBA", (pad + cols * (cell_w + pad), pad + rows * (header + cell_h + pad)), (14, 17, 22, 255))
    draw = ImageDraw.Draw(sheet)
    font = load_font(15, bold=True)
    for idx, item in enumerate(items):
        col, row = idx % cols, idx // cols
        x0 = pad + col * (cell_w + pad)
        y0 = pad + row * (header + cell_h + pad)
        draw.rectangle([x0, y0, x0 + cell_w, y0 + header + cell_h], fill=(23, 29, 38, 255), outline=(43, 53, 66, 255))
        p = item["exports"]["parallax"]
        draw.text((x0 + 10, y0 + 6), f"{item['id']} · {p['width']}x{p['height']}", fill=(242, 245, 249, 255), font=font)
        draw_checker(draw, x0 + 1, y0 + header, cell_w - 2, cell_h - 1)
        fp = ROOT / p["path"]
        if fp.is_file():
            paste_fit(sheet, Image.open(fp), x0 + 1, y0 + header, cell_w - 2, cell_h - 1)
    out = SHEETS / "corpus-contact-sheet.png"
    sheet.convert("RGB").save(out)
    return out


def main() -> int:
    res_path = Path(sys.argv[1]) if len(sys.argv) > 1 else OUT / "results.json"
    results = json.loads(res_path.read_text(encoding="utf-8"))
    items = results["items"]
    for item in items:
        src_rel = item["source"]["relPath"]
        src_img = Image.open(ROOT / src_rel).convert("RGBA")
        front_img = Image.open(ROOT / item["exports"]["front"]["path"]).convert("RGBA")
        same_dims = src_img.size == front_img.size
        src_b = src_img.tobytes()
        front_b = front_img.tobytes()
        if same_dims and src_b == front_b:
            mismatch = 0
        elif same_dims:
            mismatch = sum(1 for a, b in zip(src_b, front_b) if a != b)
        else:
            mismatch = -1
        item["source"].update(
            {
                "width": src_img.width,
                "height": src_img.height,
                "mode": "RGBA",
                "alpha": alpha_stats(src_img),
            }
        )
        item["metrics"] = {
            "exactFront": {
                "pixelIdentical": mismatch == 0,
                "mismatchedRgbaBytes": mismatch,
                "dimensionsMatch": same_dims,
            },
            "exports": {
                "front": {"alpha": alpha_stats(front_img)},
                "parallax": {"alpha": alpha_stats(Image.open(ROOT / item["exports"]["parallax"]["path"]).convert("RGBA"))},
                "hsbs": {"alpha": alpha_stats(Image.open(ROOT / item["exports"]["hsbs"]["path"]).convert("RGBA"))},
                "anaglyph": {"alpha": alpha_stats(Image.open(ROOT / item["exports"]["anaglyph"]["path"]).convert("RGBA"))},
                "orbit": {"alpha": alpha_stats(Image.open(ROOT / item["exports"]["orbit"]["path"]).convert("RGBA"))},
            },
        }
        # HSBS opposing-eye evidence (mean absolute channel difference between halves).
        hsbs = Image.open(ROOT / item["exports"]["hsbs"]["path"]).convert("RGBA")
        half_w = hsbs.width // 2
        if half_w > 0:
            left = hsbs.crop((0, 0, half_w, hsbs.height))
            right = hsbs.crop((half_w, 0, half_w * 2, hsbs.height))
            diff = ImageChops.difference(left, right)
            stat = ImageStat.Stat(diff)
            item["metrics"]["hsbsEyeMeanAbsDiff"] = round(sum(stat.mean) / len(stat.mean), 3)
        # Diagnostic amber overlay must never be in exported orbit output.
        orbit = Image.open(ROOT / item["exports"]["orbit"]["path"]).convert("RGBA")
        rb = orbit.tobytes()
        amber = sum(
            1
            for i in range(0, len(rb), 4)
            if rb[i] == 245 and rb[i + 1] == 165 and rb[i + 2] == 36 and rb[i + 3] == 255
        )
        item["metrics"]["orbitAmberOverlayPixels"] = amber

        p = item["exports"]
        panels = [
            ("Original (local source)", ROOT / src_rel, f"{src_img.width}×{src_img.height}"),
            ("Exact front export", ROOT / p["front"]["path"], f"mismatch {mismatch} bytes"),
            ("Tiefling Parallax · Full", ROOT / p["parallax"]["path"], f"{p['parallax']['width']}×{p['parallax']['height']} · 50% export"),
            ("Tiefling Stereo · HSBS", ROOT / p["hsbs"]["path"], f"{p['hsbs']['width']}×{p['hsbs']['height']} combined · per eye {p['hsbs']['width']//2}×{p['hsbs']['height']}"),
            ("Tiefling Stereo · Anaglyph", ROOT / p["anaglyph"]["path"], f"{p['anaglyph']['width']}×{p['anaglyph']['height']} · red=left / cyan=right"),
            (
                "Orbitable 2.5D · 3/4 preset",
                ROOT / p["orbit"]["path"],
                f"yaw {item['app']['orbitYaw']:.0f}° pitch {item['app']['orbitPitch']:.0f}° · warning {item['app']['orbitWarning']}",
            ),
        ]
        sheet = build_item_sheet(item, src_img, panels)
        item["reviewSheet"] = sheet.relative_to(ROOT).as_posix()
        print(
            f"[{item['id']}] exact front mismatch={mismatch} bytes; "
            f"source alpha transparent={item['source']['alpha']['transparentFraction']}; "
            f"HSBS mean diff={item['metrics'].get('hsbsEyeMeanAbsDiff')}; sheet={item['reviewSheet']}"
        )
    contact = build_contact_sheet(items)
    results["corpusContactSheet"] = contact.relative_to(ROOT).as_posix()
    results["summary"].update(
        {
            "exactFrontPixelIdenticalCount": sum(1 for i in items if i["metrics"]["exactFront"]["pixelIdentical"]),
            "reviewSheets": len(items) + 1,
            "privacy": "Review sheets and exports are local-only under ignored tests/e2e-output/artwork-eval/; only metrics/hashes are written to docs/evidence.",
        }
    )
    res_path.write_text(json.dumps(results, indent=2), encoding="utf-8")
    (ROOT / "docs" / "evidence" / "v05-artwork-eval-results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"Wrote {len(items)} review sheets + contact sheet: {contact.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
