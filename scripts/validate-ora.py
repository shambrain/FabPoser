#!/usr/bin/env python3
"""Independent OpenRaster (.ora) 0.0.6 baseline validator.

Uses only Python's stdlib zipfile/XML plus Pillow (no FabPoser code). Validates
the archive layout, stack.xml baseline attributes, PNG structure, and rebuilds
the layer stack (visibility, opacity, x/y offsets, nested isolated groups) to
compare against mergedimage.png.
"""
from __future__ import annotations

import io
import json
import re
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from PIL import Image, ImageChops


SEMVER_RE = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$")
STACK_ATTRS = {"name", "opacity", "visibility", "composite-op", "isolation"}
LAYER_ATTRS = {"name", "src", "x", "y", "opacity", "visibility", "composite-op", "edit-locked", "selected"}
ALLOWED_COMPOSITE = {
    "svg:src-over",
    "svg:multiply",
    "svg:screen",
    "svg:overlay",
    "svg:darken",
    "svg:lighten",
    "svg:color-dodge",
    "svg:color-burn",
    "svg:hard-light",
    "svg:soft-light",
    "svg:difference",
    "svg:color",
    "svg:luminosity",
    "svg:hue",
    "svg:saturation",
    "svg:plus",
    "svg:dst-in",
    "svg:dst-out",
    "svg:src-atop",
    "svg:dst-atop",
}


class Failures:
    def __init__(self) -> None:
        self.errors: list[str] = []
        self.warnings: list[str] = []

    def err(self, msg: str) -> None:
        self.errors.append(msg)

    def warn(self, msg: str) -> None:
        self.warnings.append(msg)


def png_header(data: bytes) -> dict | None:
    if len(data) < 33 or data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    if data[12:16] != b"IHDR":
        return None
    return {
        "w": int.from_bytes(data[16:20], "big"),
        "h": int.from_bytes(data[20:24], "big"),
        "bit": data[24],
        "color_type": data[25],
        "interlace": data[28],
    }


def parse_float_attr(value: str, name: str, f: Failures) -> float:
    try:
        v = float(value)
    except ValueError:
        f.err(f"{name} is not a float: {value!r}")
        return 1.0
    if not (v >= 0.0 and v <= 1.0):
        f.err(f"{name} outside 0..1: {value!r}")
    return max(0.0, min(1.0, v))


def parse_int_attr(value: str, name: str, f: Failures) -> int:
    try:
        return int(value)
    except ValueError:
        f.err(f"{name} is not an integer: {value!r}")
        return 0


def validate_zip(path: Path, f: Failures) -> zipfile.ZipFile:
    try:
        z = zipfile.ZipFile(path, "r")
    except Exception as e:  # noqa: BLE001
        f.err(f"not a readable ZIP archive: {e}")
        raise
    infos = z.infolist()
    names = [i.filename for i in infos]
    if not infos:
        f.err("archive is empty")
        return z
    first = infos[0]
    if first.filename != "mimetype":
        f.err(f"first archive entry must be 'mimetype', got {first.filename!r}")
    if first.compress_type != zipfile.ZIP_STORED:
        f.err("mimetype must be STORED without compression")
    try:
        mime = z.read("mimetype")
        if mime != b"image/openraster":
            f.err(f"mimetype content must be exact 'image/openraster', got {mime!r}")
    except KeyError:
        f.err("missing mimetype entry")
    if len(names) != len(set(names)):
        f.err("duplicate archive entry names present")
    for info in infos:
        name = info.filename
        if name.startswith("/") or "\\" in name or ".." in name.split("/"):
            f.err(f"unsafe archive path: {name!r}")
        if info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            f.err(f"unsupported compression method {info.compress_type} on {name}")
    return z


def read_png(z: zipfile.ZipFile, name: str, f: Failures) -> tuple[Image.Image | None, dict | None]:
    try:
        data = z.read(name)
    except KeyError:
        f.err(f"missing referenced image: {name}")
        return None, None
    hdr = png_header(data)
    if hdr is None:
        f.err(f"{name} is not a PNG with a valid IHDR")
        return None, None
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
        if img.mode != "RGBA":
            img = img.convert("RGBA")
        if img.size != (hdr["w"], hdr["h"]):
            f.err(f"{name} Pillow size {img.size} != IHDR {(hdr['w'], hdr['h'])}")
        return img, hdr
    except Exception as e:  # noqa: BLE001
        f.err(f"{name} failed PNG decode: {e}")
        return None, hdr


class StackValidator:
    def __init__(self, z: zipfile.ZipFile, f: Failures, w: int, h: int):
        self.z = z
        self.f = f
        self.w = w
        self.h = h
        self.referenced_data: set[str] = set()
        self.layer_count = 0
        self.group_count = 0
        self.max_depth = 0
        self.group_paths: list[str] = []
        self.layers: list[dict] = []

    def validate_children(self, elem: ET.Element, depth: int, root: bool, path: str) -> None:
        tag = elem.tag
        attrs = dict(elem.attrib)
        if tag == "stack":
            allowed = set() if root else STACK_ATTRS
            unknown = set(attrs) - allowed
            if unknown:
                self.f.err(f"{path}: disallowed root/stack attributes: {sorted(unknown)}")
            if not root:
                self.group_count += 1
                self.max_depth = max(self.max_depth, depth)
                self.group_paths.append(f"{path}/stack[{attrs.get('name', '?')}]")
                if "opacity" in attrs:
                    parse_float_attr(attrs["opacity"], f"{path}/stack opacity", self.f)
                if "visibility" in attrs and attrs["visibility"] not in ("visible", "hidden"):
                    self.f.err(f"{path}/stack visibility invalid: {attrs['visibility']!r}")
                if "isolation" in attrs and attrs["isolation"] not in ("isolate", "auto"):
                    self.f.err(f"{path}/stack isolation invalid: {attrs['isolation']!r}")
                if "composite-op" in attrs and attrs["composite-op"] not in ALLOWED_COMPOSITE:
                    self.f.err(f"{path}/stack composite-op unknown: {attrs['composite-op']!r}")
                if "x" in attrs or "y" in attrs:
                    self.f.err(f"{path}/stack must not carry x/y offsets (0.0.6 baseline)")
            children = list(elem)
            if not children:
                self.f.err(f"{path}/stack has no children (baseline stack must be non-empty)")
            for i, child in enumerate(children):
                self.validate_children(child, depth + 1, False, f"{path}/stack{i}")
            return
        if tag == "layer":
            self.layer_count += 1
            unknown = set(attrs) - LAYER_ATTRS
            if unknown:
                self.f.err(f"{path}: disallowed layer attributes: {sorted(unknown)}")
            src = attrs.get("src")
            if not src:
                self.f.err(f"{path}/layer missing required src")
            else:
                self.referenced_data.add(src)
                if not src.startswith("data/"):
                    self.f.warn(f"{path}/layer src outside data/: {src}")
                if src not in self.z.namelist():
                    self.f.err(f"{path}/layer src does not exist in archive: {src}")
            if "opacity" in attrs:
                parse_float_attr(attrs["opacity"], f"{path}/layer opacity", self.f)
            if "visibility" in attrs and attrs["visibility"] not in ("visible", "hidden"):
                self.f.err(f"{path}/layer visibility invalid: {attrs['visibility']!r}")
            if "composite-op" in attrs and attrs["composite-op"] not in ALLOWED_COMPOSITE:
                self.f.err(f"{path}/layer composite-op unknown: {attrs['composite-op']!r}")
            if src:
                self.layers.append(
                    {
                        "name": attrs.get("name", ""),
                        "src": src,
                        "x": int(attrs.get("x", "0")) if re.fullmatch(r"-?\d+", attrs.get("x", "0")) else 0,
                        "y": int(attrs.get("y", "0")) if re.fullmatch(r"-?\d+", attrs.get("y", "0")) else 0,
                        "opacity": float(attrs.get("opacity", "1.0")),
                        "visibility": attrs.get("visibility", "visible"),
                        "locked": attrs.get("edit-locked", "false") == "true",
                    }
                )
            return
        if tag == "text":
            self.f.warn(f"{path}: text element is allowed by spec but not used by FabPoser")
            return
        self.f.err(f"{path}: unexpected element <{tag}> in stack")


def apply_alpha_opacity(img: Image.Image, opacity: float) -> Image.Image:
    if opacity >= 0.9999:
        return img
    r, g, b, a = img.split()
    a = a.point(lambda p: int(round(p * opacity)))
    return Image.merge("RGBA", (r, g, b, a))


def composite_stack(z: zipfile.ZipFile, elem: ET.Element, w: int, h: int, f: Failures, cache: dict[str, Image.Image]) -> Image.Image:
    """Rebuild an isolated stack (bottom-to-top) using Pillow alpha_composite."""
    dest = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for child in reversed(list(elem)):
        if child.tag == "layer":
            if child.attrib.get("visibility", "visible") == "hidden":
                continue
            src = child.attrib.get("src", "")
            if src not in cache:
                img, _ = read_png(z, src, f)
                if img is None:
                    continue
                cache[src] = img
            layer = cache[src].copy()
            x = int(child.attrib.get("x", "0")) if re.fullmatch(r"-?\d+", child.attrib.get("x", "0")) else 0
            y = int(child.attrib.get("y", "0")) if re.fullmatch(r"-?\d+", child.attrib.get("y", "0")) else 0
            placed = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            placed.alpha_composite(layer, (x, y)) if (0 <= x < w and 0 <= y < h) else placed.paste(layer, (x, y), layer)
            placed = apply_alpha_opacity(placed, float(child.attrib.get("opacity", "1.0")))
            dest = Image.alpha_composite(dest, placed)
        elif child.tag == "stack":
            if child.attrib.get("visibility", "visible") == "hidden":
                continue
            sub = composite_stack(z, child, w, h, f, cache)
            sub = apply_alpha_opacity(sub, float(child.attrib.get("opacity", "1.0")))
            dest = Image.alpha_composite(dest, sub)
    return dest


def validate(path_str: str, tolerance: int = 2, skip_composite: bool = False) -> dict:
    path = Path(path_str)
    f = Failures()
    result: dict = {"file": str(path), "ok": False, "errors": f.errors, "warnings": f.warnings}
    if not path.is_file():
        f.err("file does not exist")
        return result
    z = validate_zip(path, f)
    names = z.namelist()
    result["entryCount"] = len(names)
    result["compression"] = sorted({("stored" if z.getinfo(n).compress_type == zipfile.ZIP_STORED else "deflated") for n in names})
    result["firstEntry"] = names[0] if names else None
    if "mimetype" in names and not names[0] == "mimetype":
        pass  # already reported
    for required in ("stack.xml", "mergedimage.png", "Thumbnails/thumbnail.png"):
        if required not in names:
            f.err(f"missing required entry: {required}")
    if "stack.xml" not in names:
        return result
    try:
        root = ET.fromstring(z.read("stack.xml"))
    except Exception as e:  # noqa: BLE001
        f.err(f"stack.xml is not valid XML: {e}")
        return result
    if root.tag != "image":
        f.err(f"stack.xml root element must be <image>, got <{root.tag}>")
        return result
    img_attrs = dict(root.attrib)
    allowed_img = {"version", "w", "h", "xres", "yres", "name"}
    unknown = set(img_attrs) - allowed_img
    if unknown:
        f.err(f"image element disallowed attributes: {sorted(unknown)}")
    for req in ("version", "w", "h"):
        if req not in img_attrs:
            f.err(f"image missing required attribute {req}")
    version = img_attrs.get("version", "")
    if not SEMVER_RE.match(version):
        f.err(f"image version is not SemVer 2.0: {version!r}")
    try:
        w = int(img_attrs.get("w", "0"))
        h = int(img_attrs.get("h", "0"))
    except ValueError:
        f.err("image w/h must be integers")
        w = h = 0
    if w <= 0 or h <= 0:
        f.err(f"image w/h must be positive, got {w}x{h}")
    if ("xres" in img_attrs) != ("yres" in img_attrs):
        f.err("xres and yres must both be present or both omitted")
    for k in ("xres", "yres"):
        if k in img_attrs:
            try:
                if int(img_attrs[k]) < 1:
                    f.err(f"{k} must be >= 1")
            except ValueError:
                f.err(f"{k} must be an integer")
    result.update({"version": version, "width": w, "height": h, "imageName": img_attrs.get("name", "")})

    roots = list(root)
    if len(roots) != 1 or roots[0].tag != "stack":
        f.err("<image> must contain exactly one root <stack>")
        return result
    sv = StackValidator(z, f, w, h)
    sv.validate_children(roots[0], 0, True, "root")
    root_stack = roots[0]

    data_files = {n for n in names if n.startswith("data/") and not n.endswith("/")}
    unreferenced = sorted(data_files - sv.referenced_data)
    if unreferenced:
        f.err(f"data/ entries not referenced by stack.xml: {unreferenced}")
    result["layerCount"] = sv.layer_count
    result["groupCount"] = sv.group_count
    result["maxGroupDepth"] = sv.max_depth
    result["groups"] = sv.group_paths
    result["layers"] = sv.layers
    result["referencedData"] = sorted(sv.referenced_data)

    # PNG structural validation for layer images.
    layer_headers = {}
    for src in sorted(sv.referenced_data):
        if src not in names:
            continue
        data = z.read(src)
        hdr = png_header(data)
        if hdr is None:
            f.err(f"layer file {src} is not a PNG")
        else:
            if hdr["interlace"] != 0:
                f.warn(f"layer {src} is interlaced")
            layer_headers[src] = hdr
    result["layerHeaders"] = layer_headers

    if "mergedimage.png" in names:
        mdata = z.read("mergedimage.png")
        mhdr = png_header(mdata)
        if mhdr is None:
            f.err("mergedimage.png is not a PNG")
        else:
            if (mhdr["w"], mhdr["h"]) != (w, h):
                f.err(f"mergedimage.png dimensions {mhdr['w']}x{mhdr['h']} != image {w}x{h}")
            if mhdr["bit"] not in (8, 16):
                f.err(f"mergedimage.png bit depth {mhdr['bit']} must be 8 or 16")
            result["merged"] = mhdr
    if "Thumbnails/thumbnail.png" in names:
        tdata = z.read("Thumbnails/thumbnail.png")
        thdr = png_header(tdata)
        if thdr is None:
            f.err("Thumbnails/thumbnail.png is not a PNG")
        else:
            if thdr["bit"] != 8:
                f.err(f"thumbnail bit depth {thdr['bit']} must be 8 bits per channel")
            if thdr["color_type"] not in (2, 6):
                f.warn(f"thumbnail color type {thdr['color_type']} is not RGB/RGBA")
            if thdr["interlace"] != 0:
                f.err("thumbnail must be non-interlaced")
            if thdr["w"] > 256 or thdr["h"] > 256:
                f.err(f"thumbnail dimensions {thdr['w']}x{thdr['h']} exceed 256x256")
            if w > 0 and h > 0:
                scale = min(256.0 / w, 256.0 / h, 1.0)
                ew = max(1, round(w * scale))
                eh = max(1, round(h * scale))
                if thdr["w"] > w or thdr["h"] > h:
                    f.err("thumbnail must not upscale the image")
                if abs(thdr["w"] - ew) > 1 or abs(thdr["h"] - eh) > 1:
                    f.err(f"thumbnail {thdr['w']}x{thdr['h']} should preserve aspect ratio near {ew}x{eh}")
            result["thumbnail"] = thdr

    # Independent reconstruction of composite from layer stack.
    if not skip_composite and w > 0 and h > 0 and "mergedimage.png" in names:
        cache: dict[str, Image.Image] = {}
        try:
            rebuilt = composite_stack(z, root_stack, w, h, f, cache)
            merged_img, mhdr = read_png(z, "mergedimage.png", f)
            if merged_img is not None:
                if merged_img.size != (w, h):
                    f.err("mergedimage forced RGBA size mismatch")
                else:
                    # RGB values hidden under alpha=0 are not visible and spec
                    # compositors may zero them; ignore them when comparing.
                    black = Image.new("RGBA", (w, h), (0, 0, 0, 0))
                    m_clear = merged_img.getchannel("A").point(lambda p: 255 if p == 0 else 0)
                    r_clear = rebuilt.getchannel("A").point(lambda p: 255 if p == 0 else 0)
                    merged_cmp = Image.composite(black, merged_img, m_clear)
                    rebuilt_cmp = Image.composite(black, rebuilt, r_clear)
                    diff = ImageChops.difference(merged_cmp, rebuilt_cmp)
                    r, g, b, a = diff.split()
                    maxdiff = ImageChops.lighter(ImageChops.lighter(r, g), ImageChops.lighter(b, a))
                    hist = maxdiff.histogram()
                    total = sum(hist)
                    max_val = max((i for i, c in enumerate(hist) if c), default=0)
                    mean = sum(i * c for i, c in enumerate(hist)) / total if total else 0.0
                    over = sum(hist[tolerance + 1 :])
                    result["composite"] = {
                        "maxChannelDiff": max_val,
                        "meanMaxChannelDiff": round(mean, 4),
                        "pixelsOverTolerance": over,
                        "tolerance": tolerance,
                        "comparedPixels": total,
                        "rebuiltLayerImages": len(cache),
                    }
                    if max_val > tolerance:
                        f.err(
                            f"reconstructed composite differs from mergedimage.png: "
                            f"max channel diff {max_val} > tolerance {tolerance} ({over} pixels over)"
                        )
        except Exception as e:  # noqa: BLE001
            f.err(f"composite reconstruction failed: {e}")

    result["ok"] = len(f.errors) == 0
    return result


def main(argv: list[str]) -> int:
    # Windows consoles/CI often default to cp1252; never crash while printing reports.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except Exception:  # noqa: BLE001
            pass
    if len(argv) < 2:
        print("usage: validate-ora.py <file.ora> [more.ora ...] [--tolerance N] [--skip-composite] [--json-out FILE]", file=sys.stderr)
        return 2
    tolerance = 2
    skip_composite = False
    json_out = None
    files: list[str] = []
    i = 1
    while i < len(argv):
        a = argv[i]
        if a == "--tolerance":
            tolerance = int(argv[i + 1])
            i += 2
        elif a == "--skip-composite":
            skip_composite = True
            i += 1
        elif a == "--json-out":
            json_out = argv[i + 1]
            i += 2
        else:
            files.append(a)
            i += 1
    results = [validate(p, tolerance=tolerance, skip_composite=skip_composite) for p in files]
    if json_out:
        Path(json_out).write_text(json.dumps({"validator": "validate-ora.py (stdlib+Pillow independent)", "results": results}, indent=2), encoding="utf-8")
    ok = True
    for r in results:
        status = "PASS" if r["ok"] else "FAIL"
        composite = r.get("composite")
        comp_txt = (
            f", composite maxDelta={composite['maxChannelDiff']}, meanDelta={composite['meanMaxChannelDiff']}, overTol={composite['pixelsOverTolerance']}"
            if composite
            else ""
        )
        print(
            f"[{status}] {r['file']}: version={r.get('version')} {r.get('width')}x{r.get('height')} "
            f"layers={r.get('layerCount')} groups={r.get('groupCount')} depth={r.get('maxGroupDepth')}{comp_txt}"
        )
        for e in r.get("errors", []):
            print(f"  ERROR: {e}")
        for w in r.get("warnings", []):
            print(f"  WARN: {w}")
        ok = ok and r["ok"]
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
