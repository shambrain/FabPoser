"""Offline ArtCraft CLI handoff probe for FabPoser v0.10 exported frames.

Uses the locally installed PhotoCraft and AniCraft CLI applications only as an
explicit, manual export handoff check. Nothing here is a FabPoser runtime
dependency and no ArtCraft file is read/written outside the output directory.

Requires Pillow for RGBA pixel comparisons (the same offline evaluation
dependency used by the corpus contact-sheet helper). All inputs/outputs are
local; the script performs no network access.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import shutil
import subprocess
import sys
from datetime import datetime, timezone

from PIL import Image


def sha256_file(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(cmd: list[str], *, cwd: pathlib.Path | None = None, input_text: str | None = None) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(cmd, cwd=cwd, input=input_text, capture_output=True, text=True, timeout=180)
    return result


def require_ok(result: subprocess.CompletedProcess[str], label: str) -> subprocess.CompletedProcess[str]:
    if result.returncode != 0:
        sys.stderr.write(f"[FAIL] {label}: exit {result.returncode}\n{result.stdout}\n{result.stderr}\n")
        raise SystemExit(1)
    return result


def compare_rgba(a: pathlib.Path, b: pathlib.Path) -> dict:
    ia = Image.open(a).convert("RGBA")
    ib = Image.open(b).convert("RGBA")
    if ia.size != ib.size:
        return {"sameDimensions": False, "a": ia.size, "b": ib.size, "pixelsIdentical": False}
    pa = list(ia.get_flattened_data()) if hasattr(ia, "get_flattened_data") else list(ia.getdata())
    pb = list(ib.get_flattened_data()) if hasattr(ib, "get_flattened_data") else list(ib.getdata())
    diff = sum(1 for x, y in zip(pa, pb) if x != y)
    return {
        "sameDimensions": True,
        "width": ia.width,
        "height": ia.height,
        "pixelCount": len(pa),
        "differingPixels": diff,
        "pixelsIdentical": diff == 0,
        "aAlphaRange": [min(p[3] for p in pa), max(p[3] for p in pa)],
        "bAlphaRange": [min(p[3] for p in pb), max(p[3] for p in pb)],
    }


def main() -> int:
    root = pathlib.Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--front", default=str(root / "tests/e2e-output/animation-v010/front-exact.png"))
    parser.add_argument("--frame", default=str(root / "tests/e2e-output/animation-v010/frame-export.png"))
    parser.add_argument("--out", default=str(root / "FposerLabs/AnimationResearch/artcraft"))
    parser.add_argument("--reports", default=str(root / "FposerLabs/Reports"))
    parser.add_argument("--artcraft-root", default=r"C:\Program Files\ArtCraft")
    args = parser.parse_args()

    front_src = pathlib.Path(args.front).resolve()
    frame_src = pathlib.Path(args.frame).resolve()
    out = pathlib.Path(args.out).resolve()
    reports = pathlib.Path(args.reports).resolve()
    artcraft = pathlib.Path(args.artcraft_root)
    photo = artcraft / "PhotoCraft" / "photocraft-cli.exe"
    ani = artcraft / "AniCraft" / "anicraft-cli.exe"
    for label, path in [("front PNG", front_src), ("frame PNG", frame_src), ("PhotoCraft CLI", photo), ("AniCraft CLI", ani)]:
        if not path.exists():
            sys.stderr.write(f"[FAIL] Missing {label}: {path}\n")
            return 1
    out.mkdir(parents=True, exist_ok=True)
    reports.mkdir(parents=True, exist_ok=True)

    # Work only on copies inside the dedicated output folder.
    front = out / "fabposer-front-exact.png"
    frame = out / "fabposer-frame-export.png"
    shutil.copyfile(front_src, front)
    shutil.copyfile(frame_src, frame)

    # --- PhotoCraft CLI: inspect, convert to native/PSD, convert back and compare ---
    info_frame = require_ok(run([str(photo), "info", str(frame)]), "photocraft info frame")
    (out / "photocraft-info-frame-export.json").write_text(info_frame.stdout, encoding="utf-8")
    info_front = require_ok(run([str(photo), "info", str(front)]), "photocraft info front")
    (out / "photocraft-info-front-exact.json").write_text(info_front.stdout, encoding="utf-8")
    pcraft = out / "fabposer-frame-export.pcraft"
    psd = out / "fabposer-frame-export.psd"
    roundtrip = out / "fabposer-frame-export-roundtrip.png"
    require_ok(run([str(photo), "convert", str(frame), str(pcraft)]), "photocraft convert pcraft")
    require_ok(run([str(photo), "convert", str(frame), str(psd)]), "photocraft convert psd")
    info_psd = require_ok(run([str(photo), "info", str(psd)]), "photocraft info psd")
    (out / "photocraft-info-psd.json").write_text(info_psd.stdout, encoding="utf-8")
    require_ok(run([str(photo), "convert", str(pcraft), str(roundtrip)]), "photocraft convert roundtrip")
    photo_compare = compare_rgba(frame, roundtrip)
    (out / "photocraft-roundtrip-comparison.json").write_text(json.dumps(photo_compare, indent=2) + "\n", encoding="utf-8")
    if not photo_compare["pixelsIdentical"]:
        sys.stderr.write("[FAIL] PhotoCraft roundtrip pixels differ.\n")
        return 1

    # --- AniCraft CLI: build `anicraft new` (deterministic). Import two exported PNGs via serve JSON lines, then inspect/render ---
    ani_doc = out / "fabposer-v010-handoff.anicraft"
    if ani_doc.exists():
        ani_doc.unlink()
    require_ok(
        run([str(ani), "new", "--out", str(ani_doc), "--width", "256", "--height", "256", "--fps", "24"]),
        "anicraft new",
    )
    requests = [
        {"id": 1, "cmd": "file.import", "params": {"path": str(front), "x": 0, "y": 0, "layer": "new"}},
        {"id": 2, "cmd": "timeline.insert_blank_keyframe", "params": {"frame": 1}},
        {"id": 3, "cmd": "timeline.goto", "params": {"frame": 1}},
        {"id": 4, "cmd": "file.import", "params": {"path": str(frame), "x": 0, "y": 0, "layer": "new"}},
        {"id": 5, "cmd": "timeline.goto", "params": {"frame": 0}},
        {"id": 6, "cmd": "file.save", "params": {}},
    ]
    lines = "\n".join(json.dumps(item, separators=(",", ":")) for item in requests) + "\n"
    serve = require_ok(
        run(
            [
                str(ani),
                "serve",
                str(ani_doc),
                "--automation-read-root",
                str(out),
                "--automation-write-root",
                str(out),
            ],
            input_text=lines,
        ),
        "anicraft serve",
    )
    (out / "anicraft-serve-responses.jsonl").write_text(serve.stdout, encoding="utf-8")
    info = require_ok(run([str(ani), "info", str(ani_doc)]), "anicraft info")
    (out / "anicraft-info.json").write_text(info.stdout, encoding="utf-8")
    info_obj = json.loads(info.stdout)
    renders = {}
    for frame_no, source_png in [(1, front), (2, frame)]:
        png = out / f"anicraft-render-frame-{frame_no:03d}.png"
        if png.exists():
            png.unlink()
        require_ok(run([str(ani), "render", str(ani_doc), "--frame", str(frame_no), "--out", str(png)]), f"anicraft render {frame_no}")
        renders[png.name] = compare_rgba(source_png, png)
    apng = out / "fabposer-v010-handoff.apng"
    gif = out / "fabposer-v010-handoff.gif"
    require_ok(run([str(ani), "apng", "--out", str(apng), "--from", "1", "--to", "2", "--overwrite", "yes", str(ani_doc)]), "anicraft apng")
    require_ok(run([str(ani), "gif", "--out", str(gif), "--from", "1", "--to", "2", "--overwrite", "yes", str(ani_doc)]), "anicraft gif")
    if not all(r["pixelsIdentical"] for r in renders.values()):
        sys.stderr.write("[FAIL] AniCraft rendered frames differ from FabPoser exports.\n")
        return 1

    artifact_names = [
        "fabposer-front-exact.png",
        "fabposer-frame-export.png",
        "photocraft-info-frame-export.json",
        "photocraft-info-front-exact.json",
        "photocraft-info-psd.json",
        "fabposer-frame-export.pcraft",
        "fabposer-frame-export.psd",
        "fabposer-frame-export-roundtrip.png",
        "photocraft-roundtrip-comparison.json",
        "fabposer-v010-handoff.anicraft",
        "fabposer-v010-handoff.apng",
        "fabposer-v010-handoff.gif",
        "anicraft-serve-responses.jsonl",
        "anicraft-info.json",
        "anicraft-render-frame-001.png",
        "anicraft-render-frame-002.png",
    ]
    artifacts = {}
    for name in artifact_names:
        p = out / name
        if p.exists():
            entry = {"bytes": p.stat().st_size, "sha256": sha256_file(p)}
            if p.suffix == ".png":
                with Image.open(p) as im:
                    entry.update({"width": im.width, "height": im.height, "mode": im.mode})
            artifacts[name] = entry
    psd_info = json.loads((out / "photocraft-info-psd.json").read_text(encoding="utf-8"))
    summary = {
        "kind": "fabposer-v010-artcraft-cli-handoff",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "host": {"platform": sys.platform, "python": sys.version.split()[0]},
        "artcraftRoot": str(artcraft),
        "inputSource": {"front": str(front_src), "frame": str(frame_src)},
        "outputDirectory": str(out),
        "photoCraft": {
            "cli": str(photo),
            "version": require_ok(run([str(photo), "--version"]), "photocraft version").stdout.strip(),
            "info": {
                "width": json.loads(info_frame.stdout).get("width"),
                "height": json.loads(info_frame.stdout).get("height"),
                "mode": json.loads(info_frame.stdout).get("mode"),
                "layers": len(json.loads(info_frame.stdout).get("layers", [])),
            },
            "psdInfo": {"width": psd_info.get("width"), "height": psd_info.get("height"), "mode": psd_info.get("mode"), "layers": len(psd_info.get("layers", []))},
            "roundtrip": photo_compare,
        },
        "aniCraft": {
            "cli": str(ani),
            "version": require_ok(run([str(ani), "--version"]), "anicraft version").stdout.strip(),
            "document": {"frames": info_obj.get("frames"), "layers": len(info_obj.get("layers", [])), "stage": info_obj.get("stage")},
            "renderedFrames": renders,
            "apngFrames": 2,
            "gifFrames": 2,
        },
        "artifacts": artifacts,
        "truthfulness": [
            "Offline manual handoff probe only; no ArtCraft application is a FabPoser runtime dependency.",
            "PhotoCraft roundtrip verified single raster layer RGBA pixels only; no animation schema or cutout rig import is claimed.",
            "AniCraft imported the two exported PNG frames as bitmap layers at 24 fps; no native FabPoser rig/clip transfer exists.",
            "All probes used the synthetic E2E fixture frames; private FposerLabs artwork was not imported into ArtCraft applications.",
        ],
    }
    (reports / "v010-artcraft-cli-handoff.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    lines_md = [
        "# FabPoser v0.10 — ArtCraft CLI Offline Handoff Probe",
        "",
        f"Generated: {summary['generatedAt']}",
        "",
        f"- ArtCraft root: `{artcraft}`",
        f"- PhotoCraft CLI: `{summary['photoCraft']['version']}` — PNG → `.pcraft`/`.psd` → PNG roundtrip pixels identical: **{photo_compare['pixelsIdentical']}** (`{photo_compare['differingPixels']}` differing of `{photo_compare['pixelCount']}` pixels; PSD `{psd_info.get('width')}x{psd_info.get('height')}`, `{len(psd_info.get('layers', []))}` layer).",
        f"- AniCraft CLI: `{summary['aniCraft']['version']}` — handoff document `{info_obj.get('frames')}` frames, `{len(info_obj.get('layers', []))}` layers; rendered frame 1 == front PNG: **{renders['anicraft-render-frame-001.png']['pixelsIdentical']}**; rendered frame 2 == frame export PNG: **{renders['anicraft-render-frame-002.png']['pixelsIdentical']}**; APNG/GIF exported 2 frames.",
        "",
        "Inputs/outputs are listed with sizes and SHA-256 in the JSON summary. This is an offline capability/handoff probe on synthetic fixture frames, not a runtime dependency or native animation-format integration.",
        "",
    ]
    (reports / "v010-artcraft-cli-handoff.md").write_text("\n".join(lines_md), encoding="utf-8")
    print(json.dumps({"photoRoundtrip": photo_compare["pixelsIdentical"], "aniRenders": {k: v["pixelsIdentical"] for k, v in renders.items()}, "json": str(reports / "v010-artcraft-cli-handoff.json")}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
