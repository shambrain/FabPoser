"""Real PSD fixture validation for psd_normalizer.

Requires a compatible psd-tools environment. On the blocked FabPoser host the
upstream-pinned psd-tools==1.14.2 is not installable from PyPI; these tests were
run with psd-tools 1.28.0 in an isolated temporary target and this version
difference is recorded as an unverified deployment prerequisite.
"""
from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

HAS_PSD_TOOLS = importlib.util.find_spec("psd_tools") is not None
if HAS_PSD_TOOLS:
    import psd_tools  # noqa: F401
    from PIL import Image
    from psd_tools import PSDImage
    from psd_tools.api.layers import Group, PixelLayer

    import package_normalizer
    import psd_normalizer
    from package_normalizer import NormalizerError, validate_normalized_package
else:  # pragma: no cover
    Image = None  # type: ignore[assignment]
    PSDImage = None  # type: ignore[assignment]
    Group = None  # type: ignore[assignment]
    PixelLayer = None  # type: ignore[assignment]
    NormalizerError = Exception  # type: ignore[assignment,misc]
    package_normalizer = None  # type: ignore[assignment]
    psd_normalizer = None  # type: ignore[assignment]
    validate_normalized_package = None  # type: ignore[assignment]


@unittest.skipUnless(HAS_PSD_TOOLS, "psd-tools is not available in this Python environment")
class PsdNormalizerRealFixtureTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.source = self.root / "character.png"
        Image.new("RGBA", (8, 8), (30, 40, 50, 255)).save(self.source)
        self.request = {
            "options": {
                "backend": "local",
                "quantization": "nf4",
                "resolution": 64,
                "depthResolution": 64,
                "steps": 30,
                "seed": 42,
                "maxLayers": 23,
            }
        }

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def make_depth_psd(self, names, size=64, values=None) -> Path:
        path = self.root / "character_depth.psd"
        depth = PSDImage.new("L", (size, size), 0)
        for i, name in enumerate(names):
            val = (values or {}).get(name, 60 + i * 30)
            img = Image.new("L", (32, 32), val)
            PixelLayer.frompil(img, depth, name=name, top=16, left=16)
        depth.save(path)
        return path

    def make_main_psd(self, size=64) -> tuple[Path, Path]:
        psd_path = self.root / "character.psd"
        psd = PSDImage.new("RGBA", (size, size), (0, 0, 0, 0))
        body = Group.new(psd, name="Body Group")
        body.opacity = 255
        back = PixelLayer.frompil(Image.new("RGBA", (24, 24), (120, 20, 200, 255)), body, name="back hair", top=16, left=16)
        head = Group.new(body, name="Head Group")
        face = PixelLayer.frompil(Image.new("RGBA", (48, 48), (240, 200, 170, 128)), head, name="face", top=8, left=8)
        _ = back, face
        top = PixelLayer.frompil(Image.new("RGBA", (32, 24), (40, 70, 140, 200)), psd, name="topwear", top=32, left=16)
        top.opacity = 128
        hidden = PixelLayer.frompil(Image.new("RGBA", (8, 8), (10, 10, 10, 255)), psd, name="eyelash", top=0, left=0)
        hidden.visible = False
        psd.save(psd_path)
        depth_path = self.make_depth_psd(["back hair", "face", "topwear", "eyelash"], size=size)
        (self.root / "character.psd.json").write_text(
            json.dumps({"frame_size": [size, size], "parts": {"face": {"displayName": "Face (fixture)"}}}),
            encoding="utf-8",
        )
        return psd_path, depth_path

    def normalize(self, psd_path: Path, package_name="pkg") -> tuple[dict, Path]:
        package = self.root / package_name
        manifest = psd_normalizer.normalize_psd_output(
            psd_path=psd_path,
            psd_json_path=psd_path.with_suffix(".psd.json"),
            source_path=self.source,
            package_dir=package,
            job_id="job-psd-test",
            request=self.request,
        )
        return manifest, package

    def test_real_psd_with_nested_groups_offsets_alpha_visibility_opacity_and_composite(self):
        psd_path, _ = self.make_main_psd()
        manifest, package = self.normalize(psd_path)
        self.assertEqual(manifest["frame"], {"width": 8, "height": 8})
        self.assertEqual(manifest["source"]["width"], 8)
        self.assertEqual(manifest["source"]["sha256"], package_normalizer.sha256_file(self.source))
        self.assertEqual(manifest["alignment"]["inferenceCanvas"], 64)
        self.assertEqual(manifest["alignment"]["padX"], 0)
        self.assertEqual(manifest["alignment"]["padY"], 0)
        self.assertAlmostEqual(manifest["alignment"]["scale"], 8 / 64)
        tags = [layer["tag"] for layer in manifest["layers"]]
        self.assertEqual(set(tags), {"back hair", "face", "topwear", "eyelash"})
        self.assertEqual([layer["order"] for layer in manifest["layers"]], list(range(4)))
        self.assertEqual(len(manifest["layers"]), 4)
        # Group hierarchy preserved in manifest.
        groups = {g["name"]: g for g in manifest["groups"]}
        self.assertIn("Body Group", groups)
        self.assertIn("Head Group", groups)
        body_id = groups["Body Group"]["id"]
        head_id = groups["Head Group"]["id"]
        self.assertNotIn("parentId", groups["Body Group"])
        self.assertEqual(groups["Head Group"]["parentId"], body_id)
        layers = {layer["tag"]: layer for layer in manifest["layers"]}
        self.assertEqual(layers["back hair"]["groupId"], body_id)
        self.assertEqual(layers["face"]["groupId"], head_id)
        self.assertNotIn("groupId", layers["topwear"])
        # Visibility and opacity preserved.
        self.assertFalse(layers["eyelash"]["visible"])
        self.assertAlmostEqual(layers["topwear"]["opacity"], 128 / 255, places=3)
        # Alignment and offsets: layer 48x48 at (8,8) on 64 canvas -> 6x6 at (1,1) on 8 source.
        with Image.open(package / layers["face"]["rgba"]) as face:
            self.assertEqual(face.size, (8, 8))
            self.assertEqual(face.mode, "RGBA")
            # Bilinear resampling bleeds a few alpha units at the crop edge, but the interior is exact.
            self.assertLessEqual(face.getpixel((0, 0))[3], 8)
            for got, expected in zip(face.getpixel((3, 3)), (240, 200, 170, 128)):
                self.assertLessEqual(abs(got - expected), 2)
            for got, expected in zip(face.getpixel((5, 5)), (240, 200, 170, 128)):
                self.assertLessEqual(abs(got - expected), 2)
            self.assertLessEqual(face.getpixel((7, 7))[3], 8)
        with Image.open(package / layers["topwear"]["rgba"]) as top:
            # 32x24 at (16,32) on 64 canvas -> 4x3 at (2,4) on 8 source; interior pixel exact (rounding ±2).
            for got, expected in zip(top.getpixel((4, 5)), (40, 70, 140, 200)):
                self.assertLessEqual(abs(got - expected), 2)
            self.assertLessEqual(top.getpixel((0, 0))[3], 8)
            self.assertLessEqual(top.getpixel((7, 7))[3], 8)
        # Names, tags, depths and manifest asset hashes.
        self.assertEqual(layers["face"]["displayName"], "Face (fixture)")
        with Image.open(package / layers["face"]["depth"]) as depth:
            self.assertEqual(depth.size, (8, 8))
            self.assertEqual(depth.mode, "L")
            self.assertEqual(depth.getpixel((3, 3)), 90)
        for layer in manifest["layers"]:
            self.assertEqual(package_normalizer.sha256_file(package / layer["rgba"]), layer["rgbaSha256"])
            self.assertEqual(package_normalizer.sha256_file(package / layer["depth"]), layer["depthSha256"])
        # Composite image written, source-aligned and contains expected visible layer pixels.
        self.assertEqual(manifest["composite"], "composite.png")
        with Image.open(package / "composite.png") as comp:
            self.assertEqual(comp.size, (8, 8))
            self.assertEqual(comp.mode, "RGBA")
            # face alpha 128 over opaque back hair gives the blended face tone; face is above back hair.
            self.assertGreater(comp.getpixel((3, 3))[3], 128)
            self.assertLess(comp.getpixel((0, 0))[3], 255)
            self.assertNotEqual(comp.getpixel((4, 5))[3], 0)  # topwear visible above transparent background
        validate_normalized_package(package, expected_source_sha=manifest["source"]["sha256"], expected_dimensions=(8, 8))

    def test_rejects_invalid_dimensions_empty_layers_unsupported_kinds_offsets_and_missing_depth(self):
        # Invalid depth PSD dimensions.
        psd_path, depth_path = self.make_main_psd()
        bad_depth = PSDImage.new("L", (32, 32), 0)
        for name in ["back hair", "face", "topwear", "eyelash"]:
            PixelLayer.frompil(Image.new("L", (8, 8), 100), bad_depth, name=name)
        bad_depth.save(depth_path)
        with self.assertRaises(NormalizerError):
            self.normalize(psd_path, "bad-depth-dims")

        # Fully transparent/empty pixel layer is explicitly rejected, never dropped.
        psd_path, _ = self.make_main_psd()
        psd_empty = PSDImage.open(psd_path)
        psd_empty.append(PixelLayer.frompil(Image.new("RGBA", (8, 8), (0, 0, 0, 0)), psd_empty, name="empty part", top=0, left=0))
        psd_empty.save(psd_path)
        with self.assertRaisesRegex(NormalizerError, "fully transparent|empty"):
            self.normalize(psd_path, "bad-empty")

        # Out-of-canvas offsets rejected.
        psd_path, _ = self.make_main_psd()
        psd_oob = PSDImage.open(psd_path)
        psd_oob.append(PixelLayer.frompil(Image.new("RGBA", (10, 10), (1, 2, 3, 255)), psd_oob, name="oob", top=60, left=60))
        psd_oob.save(psd_path)
        with self.assertRaisesRegex(NormalizerError, "fall outside"):
            self.normalize(psd_path, "bad-oob")

        # Missing depth layer rejected.
        psd_path, _ = self.make_main_psd()
        depth = PSDImage.new("L", (64, 64), 0)
        for name in ["back hair", "face", "topwear"]:
            PixelLayer.frompil(Image.new("L", (8, 8), 100), depth, name=name)
        depth.save(self.root / "character_depth.psd")
        with self.assertRaisesRegex(NormalizerError, "no matching layer"):
            self.normalize(psd_path, "bad-missing-depth")

        # Extra unmatched depth layer rejected (no silent drop).
        psd_path, _ = self.make_main_psd()
        depth = PSDImage.new("L", (64, 64), 0)
        for name in ["back hair", "face", "topwear", "eyelash"]:
            PixelLayer.frompil(Image.new("L", (8, 8), 100), depth, name=name)
        PixelLayer.frompil(Image.new("L", (8, 8), 10), depth, name="extra depth")
        depth.save(self.root / "character_depth.psd")
        with self.assertRaisesRegex(NormalizerError, "unmatched"):
            self.normalize(psd_path, "bad-extra-depth")

        # Invalid semantic tag and duplicate tags rejected.
        psd_bad = PSDImage.new("RGBA", (64, 64), (0, 0, 0, 0))
        PixelLayer.frompil(Image.new("RGBA", (8, 8), (9, 9, 9, 255)), psd_bad, name="bad/name", top=0, left=0)
        psd_bad.save(self.root / "character_bad.psd")
        (self.root / "character_bad.psd.json").write_text(json.dumps({"frame_size": [64, 64], "parts": {}}), encoding="utf-8")
        self.make_depth_psd(["bad/name"])
        (self.root / "character_depth.psd").rename(self.root / "character_bad_depth.psd")
        with self.assertRaisesRegex(NormalizerError, "invalid|tag"):
            self.normalize(self.root / "character_bad.psd", "bad-tag")

        # Unsupported non-pixel layer kind is rejected, not silently dropped.
        fake_layer = mock.Mock()
        fake_layer.kind = "type"
        fake_layer.name = "adjustment"
        with self.assertRaisesRegex(NormalizerError, "unsupported non-pixel|unsupported layer kind"):
            psd_normalizer._collect_pixel_layers([fake_layer], None, [], "fixture PSD")
        _ = psd_path

        # Empty group rejected explicitly.
        psd_path, _ = self.make_main_psd()
        psd_group = PSDImage.open(psd_path)
        Group.new(psd_group, name="Empty Group")
        psd_group.save(psd_path)
        with self.assertRaisesRegex(NormalizerError, "empty|Empty"):
            self.normalize(psd_path, "bad-empty-group")


if __name__ == "__main__":
    unittest.main()
