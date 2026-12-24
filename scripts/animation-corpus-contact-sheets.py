"""Compose human-reviewable per-asset contact sheets from FposerLabs experiment previews.

Reads metadata and already-saved preview PNGs under FposerLabs only; writes
contact sheets under FposerLabs/Reports/contact-sheets. Never modifies sources.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
LABS = ROOT / "FposerLabs"
REPORTS = LABS / "Reports"
OUT = REPORTS / "contact-sheets"
PANEL = 384
GAP = 12
HEADER = 54
FOOTER = 132


def font(size: int = 13) -> ImageFont.ImageFont:
    try:
        return ImageFont.truetype("arial.ttf", size)
    except OSError:
        return ImageFont.load_default()


def checker(size: int, tile: int = 16) -> Image.Image:
    img = Image.new("RGBA", (size, size), (34, 39, 48, 255))
    draw = ImageDraw.Draw(img)
    for y in range(0, size, tile):
        for x in range(0, size, tile):
            if ((x // tile) ^ (y // tile)) & 1:
                draw.rectangle([x, y, x + tile - 1, y + tile - 1], fill=(50, 57, 68, 255))
    return img


def fit_image(path: Path, size: int = PANEL) -> tuple[Image.Image, float, int, int]:
    panel = checker(size)
    if not path.exists():
        draw = ImageDraw.Draw(panel)
        draw.text((12, size // 2 - 8), "preview missing", fill=(180, 188, 200, 255), font=font(14))
        return panel, 1.0, 0, 0
    img = Image.open(path).convert("RGBA")
    scale = min(size / img.width, size / img.height, 1.0) if img.width <= size and img.height <= size else min(size / img.width, size / img.height)
    if scale > 1:
        scale = 1.0
    nw, nh = max(1, int(round(img.width * scale))), max(1, int(round(img.height * scale)))
    resized = img.resize((nw, nh), Image.Resampling.LANCZOS)
    ox, oy = (size - nw) // 2, (size - nh) // 2
    panel.alpha_composite(resized, (ox, oy))
    return panel, scale, ox, oy


def labeled(panel: Image.Image, title: str) -> Image.Image:
    out = Image.new("RGBA", (PANEL, PANEL + 24), (22, 26, 34, 255))
    out.alpha_composite(panel, (0, 24))
    ImageDraw.Draw(out).text((8, 5), title, fill=(235, 240, 247, 255), font=font(13))
    return out


def rig_overlay(asset_path: Path, rig_paths: list[Path]) -> Image.Image:
    panel, scale, ox, oy = fit_image(asset_path)
    draw = ImageDraw.Draw(panel)
    colors = [(142, 202, 230, 255), (255, 209, 102, 255), (187, 128, 245, 255), (78, 190, 108, 255)]
    for index, rig_path in enumerate(rig_paths):
        try:
            data = json.loads(rig_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        color = colors[index % len(colors)]
        rig = data.get("rig") or {}
        for bone in rig.get("bones") or []:
            rad = math.radians(float(bone.get("rotationDeg", 0)))
            x0 = ox + float(bone.get("x", 0)) * scale
            y0 = oy + float(bone.get("y", 0)) * scale
            x1 = ox + (float(bone.get("x", 0)) + math.cos(rad) * float(bone.get("length", 0))) * scale
            y1 = oy + (float(bone.get("y", 0)) + math.sin(rad) * float(bone.get("length", 0))) * scale
            draw.line([x0, y0, x1, y1], fill=color, width=3)
            draw.ellipse([x0 - 4, y0 - 4, x0 + 4, y0 + 4], fill=color)
        draw.text((8, 8), f"{data.get('templateId')} · {data.get('mode')}", fill=color, font=font(11))
    return panel


def wrap(text: str, width: int = 66) -> list[str]:
    lines: list[str] = []
    for paragraph in text.split("\n"):
        words = paragraph.split()
        line = ""
        for word in words:
            candidate = (line + " " + word).strip()
            if len(candidate) > width and line:
                lines.append(line)
                line = word
            else:
                line = candidate
        lines.append(line)
    return lines


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((REPORTS / "corpus-manifest.json").read_text(encoding="utf-8"))
    benchmark = json.loads((REPORTS / "benchmark.json").read_text(encoding="utf-8"))
    bench_by_path = {a["relativePath"]: a for a in benchmark.get("assets", [])}

    for asset in manifest["assets"]:
        rel = asset["relativePath"]
        slug = asset["slug"]
        entry = bench_by_path.get(rel, {})
        asset_path = LABS / rel
        seg_dir = LABS / "Segmentation" / slug
        layer_dir = LABS / "LayerReconstruction" / slug
        rig_dir = LABS / "Rigging" / slug
        rig_paths = sorted(rig_dir.glob("rig-*.json")) if rig_dir.exists() else []

        panels = [
            labeled(fit_image(asset_path)[0], f"1 · Original source ({asset['width']}×{asset['height']}, {asset['colorMode']})"),
            labeled(fit_image(seg_dir / "overlay.png")[0], f"2 · Proposals: {entry.get('metrics', {}).get('proposals', 0)} (deterministic heuristic)"),
            labeled(fit_image(seg_dir / "keyed-preview.png")[0], "3 · Alpha / explicit key preview (source untouched)"),
            labeled(fit_image(layer_dir / "holes-overlay.png")[0], "4 · Exposed holes: amber=filled, red=unresolved"),
            labeled(rig_overlay(asset_path, rig_paths), f"5 · Object-specific rigs: {len(rig_paths)} (structural + playback checked)"),
        ]
        # Panel 6: readable metrics/truth summary.
        summary_panel = Image.new("RGBA", (PANEL, PANEL), (24, 29, 37, 255))
        draw = ImageDraw.Draw(summary_panel)
        metrics = entry.get("metrics", {})
        lines = [
            f"status: {entry.get('status', 'unknown')}",
            f"source sha256: {asset['sha256'][:24]}…",
            f"alpha: {'yes' if asset['hasAlpha'] else 'no'} · partial px: {asset.get('alpha', {}).get('partialAlphaPixels', 0)}",
            f"config prompt: {asset.get('experimentConfig', {}).get('prompt') or '(none)'}",
            f"key mode: {asset.get('experimentConfig', {}).get('keyMode')}",
            f"proposals: {metrics.get('proposals', 0)} · objects: {metrics.get('objects', 0)}",
            f"holes: {metrics.get('holesPixels', 0)} · filled: {metrics.get('filledPixels', 0)}",
            f"unresolved: {metrics.get('unresolvedPixels', 0)}",
            f"rigs: {metrics.get('rigs', 0)} · structural ok: {metrics.get('rigsStructuralValid', 0)}",
            f"playback ok: {metrics.get('rigsMotionValid', 0)} · deterministic: {metrics.get('deterministicClips', 0)}",
            f"extraction: {entry.get('timingMs', {}).get('extraction', '?')} ms",
            "IoU: null (no ground truth)",
        ]
        for record in entry.get("rigRecords", []):
            lines.append(f"• {record.get('category')} → {record.get('templateId') or 'skip'} [{record.get('status')}]")
        y = 12
        for line in lines:
            for wrapped in wrap(line, 52):
                draw.text((10, y), wrapped, fill=(225, 232, 242, 255), font=font(12))
                y += 18
                if y > PANEL - 18:
                    break
            if y > PANEL - 18:
                break
        panels.append(labeled(summary_panel, "6 · Experiments, metrics & truth"))

        cols = 3
        rows = 2
        footer_lines = wrap(
            "Candidate: "
            + asset["candidateTestCategory"]
            + " | Suitability: "
            + ", ".join(f"{k}={v}" for k, v in asset.get("suitability", {}).items())
            + " | Note: "
            + str(asset.get("note") or entry.get("note") or ""),
            width=136,
        )[:4]
        footer_h = 22 + len(footer_lines) * 17
        sheet = Image.new("RGBA", (cols * PANEL + (cols + 1) * GAP, HEADER + rows * (PANEL + 24) + (rows + 1) * GAP + footer_h), (15, 18, 24, 255))
        draw = ImageDraw.Draw(sheet)
        draw.text((GAP, 10), f"FabPoser v0.10 corpus review · {rel}", fill=(245, 248, 252, 255), font=font(17))
        draw.text((GAP, 33), "Deterministic classical prototype (no AI model executed) · bounded 2.5D only · source immutable", fill=(150, 162, 180, 255), font=font(11))
        for index, panel in enumerate(panels[:6]):
            col = index % cols
            row = index // cols
            x = GAP + col * (PANEL + GAP)
            y = HEADER + GAP + row * (PANEL + 24 + GAP)
            sheet.alpha_composite(panel, (x, y))
        y = HEADER + GAP + rows * (PANEL + 24 + GAP)
        for line in footer_lines:
            draw.text((GAP, y), line, fill=(180, 191, 207, 255), font=font(12))
            y += 17
        out_path = OUT / f"{slug}.png"
        sheet.convert("RGB").save(out_path, optimize=True)
        print(f"contact sheet {out_path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
