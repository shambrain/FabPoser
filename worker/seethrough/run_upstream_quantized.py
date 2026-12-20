#!/usr/bin/env python3
"""Launch the pinned See-through quantized inference script with ROCm safety shims.

The upstream checkout remains unmodified and clean (verified by worker preflight).
On AMD ROCm, two diffusers 0.37/bitsandbytes interactions observed on Windows
ROCm 10.2 (RX 6700 XT, gfx1031) corrupt model execution:

1. `enable_group_offload()` also hooks quantized bitsandbytes Linear4bit layers
   and yields NaN UNet outputs (observed in group_embeds/time_embedding).
2. `enable_model_cpu_offload()` leaves cached-tag CLIP token inputs on CPU while
   the hook moves quantized text-encoder weights to GPU, raising a device error.

For ROCm only, this launcher replaces both offload entry points with a resident
GPU path plus a chunked scaled-dot-product-attention processor, which bounds
spatial attention memory while keeping temporal/small attention unsliced (the
stock "max" slicing loops per batch-head and exhausts rocBLAS workspace during
long diffusion runs). The upstream script and its outputs remain the real pinned
upstream pipeline. CUDA hosts are not shimmed for offload.

A second upstream bounds bug is fixed in-memory without editing the checkout:
`_crop_head()` slices the source with unclamped x1/y1/x2/y2, which can produce an
empty crop when the generated head mask touches the padded canvas edge (observed
on tall/wide artworks). Coordinates are clamped to image bounds before cropping.

Usage (worker passes the same upstream arguments after --upstream-dir):
  python run_upstream_quantized.py --upstream-dir <clean-pinned-dir> \
      --srcp ... --save_dir ... [upstream args unchanged]
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

# Reduce ROCm allocator fragmentation across long multi-step diffusion loops
# (observed as intermittent rocBLAS workspace allocation failures on gfx1031).
os.environ.setdefault("PYTORCH_HIP_ALLOC_CONF", "expandable_segments:True")

# Maximum attention-score elements per SDPA call (B * heads * Q_chunk * K).
# ~160M elements is ~640 MB in fp32 scores, comfortably inside 8+ GB free VRAM
# while avoiding the pathological per-head loops of SlicedAttnProcessor.
_MAX_ATTENTION_ELEMENTS = 160_000_000

_CROP_OLD = """        x1 = x
        y1 = y
        x2 = x + w
        y2 = y + h
"""
_CROP_NEW = """        x1 = max(0, x)
        y1 = max(0, y)
        x2 = min(iw, x + w)
        y2 = min(ih, y + h)
"""


def _patch_upstream_source(source: str) -> str:
    """Apply narrow, verified source fixes to the pinned upstream script text."""
    if _CROP_OLD not in source:
        raise RuntimeError("Pinned upstream head-crop code did not match expected pinned revision.")
    patched = source.replace(_CROP_OLD, _CROP_NEW, 1)
    print(
        "[fabposer-compat] clamped upstream head-crop bounds to source image bounds "
        "(prevents empty head-pass crops on non-square artworks).",
        file=sys.stderr,
        flush=True,
    )
    return patched


def _install_chunked_sdpa(pipe: object) -> bool:
    """Install the chunked SDPA processor on every attention-bearing component."""
    import torch
    from diffusers.models.attention_processor import AttnProcessor2_0

    class ChunkedSDPAProcessor:
        def __init__(self) -> None:
            self._fallback = AttnProcessor2_0()

        def __call__(
            self,
            attn,
            hidden_states,
            encoder_hidden_states=None,
            attention_mask=None,
            temb=None,
            *args,
            **kwargs,
        ):
            if attention_mask is not None or args or kwargs.get("scale", None) is not None:
                return self._fallback(
                    attn,
                    hidden_states,
                    encoder_hidden_states,
                    attention_mask,
                    temb,
                    *args,
                    **kwargs,
                )
            residual = hidden_states
            if getattr(attn, "spatial_norm", None) is not None:
                hidden_states = attn.spatial_norm(hidden_states, temb)
            input_ndim = hidden_states.ndim
            if input_ndim == 4:
                batch_size, channel, height, width = hidden_states.shape
                hidden_states = hidden_states.view(batch_size, channel, height * width).transpose(1, 2)
            batch_size = hidden_states.shape[0]
            if getattr(attn, "group_norm", None) is not None:
                hidden_states = attn.group_norm(hidden_states.transpose(1, 2)).transpose(1, 2)
            query = attn.to_q(hidden_states)
            if encoder_hidden_states is None:
                encoder_hidden_states = hidden_states
            elif getattr(attn, "norm_cross", False):
                encoder_hidden_states = attn.norm_encoder_hidden_states(encoder_hidden_states)
            key = attn.to_k(encoder_hidden_states)
            value = attn.to_v(encoder_hidden_states)
            inner_dim = key.shape[-1]
            head_dim = inner_dim // attn.heads
            query = query.view(batch_size, -1, attn.heads, head_dim).transpose(1, 2)
            key = key.view(batch_size, -1, attn.heads, head_dim).transpose(1, 2)
            value = value.view(batch_size, -1, attn.heads, head_dim).transpose(1, 2)
            if getattr(attn, "norm_q", None) is not None:
                query = attn.norm_q(query)
            if getattr(attn, "norm_k", None) is not None:
                key = attn.norm_k(key)
            b, heads, q_len, _ = query.shape
            k_len = key.shape[2]
            per_frame_query = max(1, heads * k_len)
            q_chunk = max(1, min(q_len, _MAX_ATTENTION_ELEMENTS // per_frame_query))
            per_batch_group = max(1, heads * q_chunk * k_len)
            b_chunk = max(1, min(b, _MAX_ATTENTION_ELEMENTS // per_batch_group))
            if b_chunk >= b and q_chunk >= q_len:
                out = torch.nn.functional.scaled_dot_product_attention(
                    query, key, value, attn_mask=None, dropout_p=0.0, is_causal=False
                )
            else:
                out = torch.empty((b, heads, q_len, head_dim), dtype=query.dtype, device=query.device)
                for b0 in range(0, b, b_chunk):
                    b1 = min(b, b0 + b_chunk)
                    for q0 in range(0, q_len, q_chunk):
                        q1 = min(q_len, q0 + q_chunk)
                        out[b0:b1, :, q0:q1, :] = torch.nn.functional.scaled_dot_product_attention(
                            query[b0:b1, :, q0:q1, :],
                            key[b0:b1],
                            value[b0:b1],
                            attn_mask=None,
                            dropout_p=0.0,
                            is_causal=False,
                        )
            hidden_states = out.transpose(1, 2).reshape(batch_size, -1, attn.heads * head_dim)
            hidden_states = hidden_states.to(query.dtype)
            hidden_states = attn.to_out[0](hidden_states)
            hidden_states = attn.to_out[1](hidden_states)
            if input_ndim == 4:
                hidden_states = hidden_states.transpose(-1, -2).reshape(batch_size, channel, height, width)
            if getattr(attn, "residual_connection", False):
                hidden_states = hidden_states + residual
            hidden_states = hidden_states / attn.rescale_output_factor
            return hidden_states

    processor = ChunkedSDPAProcessor()
    installed = False
    components = getattr(pipe, "components", None)
    if not isinstance(components, dict):
        components = {}
    for component in components.values():
        if not isinstance(component, torch.nn.Module):
            continue
        setter = getattr(component, "set_attn_processor", None)
        if not callable(setter):
            continue
        try:
            setter(processor)
            installed = True
        except Exception:  # noqa: BLE001 - components without attention processors
            continue
    return installed


def _install_rocm_shims(upstream_dir: Path) -> None:
    import torch  # type: ignore

    if getattr(torch.version, "hip", None) is None:
        return
    from diffusers import DiffusionPipeline  # type: ignore

    if getattr(DiffusionPipeline, "_fabposer_rocm_shims_installed", False):
        return

    original_cpu_offload = DiffusionPipeline.enable_model_cpu_offload
    original_group_offload = DiffusionPipeline.enable_group_offload
    logged: set[str] = set()

    def _log_once(kind: str) -> None:
        if kind in logged:
            return
        logged.add(kind)
        print(
            f"[fabposer-rocm-compat] {kind} replaced by resident-GPU + chunked SDPA "
            "attention for quantized ROCm execution (upstream script and weights unchanged).",
            file=sys.stderr,
            flush=True,
        )

    def _resident_with_slicing(pipe: object, kind: str) -> None:
        _log_once(kind)
        device = torch.device("cuda", torch.cuda.current_device())
        for name in ("vae", "trans_vae"):
            component = getattr(pipe, name, None)
            if isinstance(component, torch.nn.Module):
                component.to(device=device)
        # Quantized unet/text encoders are already placed on the accelerator by
        # their bitsandbytes loaders; never run group hooks over Params4bit.
        _install_chunked_sdpa(pipe)

    def _compat_cpu_offload(self, *args, **kwargs):  # noqa: ANN001, ANN002, ANN003
        _resident_with_slicing(self, "enable_model_cpu_offload")
        return None

    def _compat_group_offload(self, *args, **kwargs):  # noqa: ANN001, ANN002, ANN003
        _resident_with_slicing(self, "enable_group_offload")
        return None

    DiffusionPipeline.enable_model_cpu_offload = _compat_cpu_offload  # type: ignore[method-assign]
    DiffusionPipeline.enable_group_offload = _compat_group_offload  # type: ignore[method-assign]
    DiffusionPipeline._fabposer_rocm_shims_installed = True  # type: ignore[attr-defined]
    # Keep references so linters do not flag them and future debugging can inspect.
    DiffusionPipeline._fabposer_original_offloads = (  # type: ignore[attr-defined]
        original_cpu_offload,
        original_group_offload,
    )


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--upstream-dir", required=True)
    known, rest = parser.parse_known_args(argv)
    upstream_dir = Path(known.upstream_dir).resolve()
    script = upstream_dir / "inference" / "scripts" / "inference_psd_quantized.py"
    if not script.is_file():
        print(f"Pinned upstream script not found: {script}", file=sys.stderr)
        return 2
    if not (upstream_dir / "LICENSE").is_file():
        print(f"Pinned upstream LICENSE not found in: {upstream_dir}", file=sys.stderr)
        return 2
    _install_rocm_shims(upstream_dir)
    patched_source = _patch_upstream_source(script.read_text(encoding="utf-8"))
    sys.argv = [str(script), *rest]
    namespace = {"__name__": "__main__", "__file__": str(script), "__package__": None, "__spec__": None}
    exec(compile(patched_source, str(script), "exec"), namespace)  # noqa: S102 - pinned script with bounds fix
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
