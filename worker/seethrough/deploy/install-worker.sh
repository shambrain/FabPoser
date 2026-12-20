#!/usr/bin/env bash
# Reproducible isolated Linux/CUDA worker installation route without Docker.
# Does NOT install CUDA drivers or model weights; supply an NVIDIA GPU/driver and
# install weights explicitly with install_models.py after LICENSE/NOTICE review.
set -euo pipefail

UPSTREAM_REVISION="fc4440db7c076518e313f378e28b1504e9886a95"
PREFIX="${FABPOSER_WORKER_PREFIX:-$HOME/fabposer-seethrough}"
PYTHON_BIN="${PYTHON_BIN:-python3.12}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKER_SRC="$(cd "$SCRIPT_DIR/.." && pwd)"
UPSTREAM_DIR="$PREFIX/see-through"
VENV_DIR="$PREFIX/venv"

if [[ "$(uname -s)" != "Linux" ]]; then
  echo "This installer targets Linux (NVIDIA CUDA 12.8). On Windows use the client or the separately documented capability-probed AMD ROCm 10.2 worker route (deploy/requirements-rocm102-win.txt)." >&2
  exit 2
fi

if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "Python 3.12 is required ($PYTHON_BIN not found)." >&2
  exit 3
fi
if ! "$PYTHON_BIN" -c 'import sys; assert sys.version_info[:2] == (3, 12)' 2>/dev/null; then
  echo "Python 3.12 is required; found $("$PYTHON_BIN" --version 2>&1)." >&2
  exit 3
fi

echo "[1/6] Creating isolated venv at $VENV_DIR"
"$PYTHON_BIN" -m venv "$VENV_DIR"
"$VENV_DIR/bin/python" -m pip install --upgrade pip setuptools wheel

if [[ ! -d "$UPSTREAM_DIR/.git" ]]; then
  echo "[2/6] Fetching pinned upstream $UPSTREAM_REVISION"
  mkdir -p "$UPSTREAM_DIR"
  git init "$UPSTREAM_DIR"
  git -C "$UPSTREAM_DIR" remote add origin https://github.com/shitagaki-lab/see-through.git
else
  echo "[2/6] Verifying existing upstream checkout"
fi
git -C "$UPSTREAM_DIR" fetch --depth 1 origin "$UPSTREAM_REVISION"
git -C "$UPSTREAM_DIR" checkout --detach FETCH_HEAD
test "$(git -C "$UPSTREAM_DIR" rev-parse HEAD)" = "$UPSTREAM_REVISION"
if [[ -n "$(git -C "$UPSTREAM_DIR" status --porcelain --untracked-files=all)" ]]; then
  echo "Upstream checkout has local modifications; refusing to continue." >&2
  exit 4
fi

echo "[3/6] Installing exact PyTorch 2.8.0 CUDA 12.8 wheels"
"$VENV_DIR/bin/pip" install --no-cache-dir -r "$SCRIPT_DIR/requirements-torch-cu128.txt"

echo "[4/6] Installing exact pinned upstream See-through requirements + bitsandbytes 0.49.2"
(cd "$UPSTREAM_DIR" && "$VENV_DIR/bin/pip" install --no-cache-dir -r "$SCRIPT_DIR/upstream-requirements.txt" -r "$SCRIPT_DIR/upstream-requirements-inference-bnb.txt")

echo "[5/6] Verifying pinned imports"
"$VENV_DIR/bin/python" - <<'PY'
import torch, diffusers, transformers, bitsandbytes, psd_tools, PIL, numpy, cv2
assert torch.__version__.startswith("2.8.0"), torch.__version__
assert torch.version.cuda and torch.version.cuda.startswith("12.8"), torch.version.cuda
assert diffusers.__version__ == "0.37.0"
assert transformers.__version__ == "5.0.0"
assert bitsandbytes.__version__ == "0.49.2"
assert psd_tools.__version__ == "1.14.2"
assert PIL.__version__ == "12.1.1"
assert numpy.__version__ == "2.2.6"
print("pinned worker runtime imports OK")
PY

echo "[6/6] Worker runtime installed (no model weights downloaded)."
echo "Copy worker/server files: $WORKER_SRC -> $PREFIX/worker (or run them in place)."
echo "Next: review docs/third-party/see-through licenses, then:"
echo "  $VENV_DIR/bin/python $WORKER_SRC/install_models.py --models-dir $PREFIX/models --profile low"
echo "  $VENV_DIR/bin/python $WORKER_SRC/worker.py preflight --upstream-dir $UPSTREAM_DIR --models-dir $PREFIX/models"
echo "  $VENV_DIR/bin/python $WORKER_SRC/worker.py run --help"
