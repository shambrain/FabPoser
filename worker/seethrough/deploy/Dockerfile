# syntax=docker/dockerfile:1.7
# FabPoser isolated See-through compute worker — Linux CUDA 12.8 (Python 3.12).
# This image is separate from the Windows FabPoser client. It never downloads
# model weights at build time; weights are installed explicitly after license
# review with install_models.py and mounted read-only at /models.

FROM nvidia/cuda:12.8.1-runtime-ubuntu24.04

ARG UPSTREAM_REVISION=fc4440db7c076518e313f378e28b1504e9886a95
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    UPSTREAM_REVISION=${UPSTREAM_REVISION} \
    HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    DIFFUSERS_OFFLINE=1 \
    HF_HUB_DISABLE_TELEMETRY=1 \
    DO_NOT_TRACK=1 \
    PATH=/opt/venv/bin:$PATH

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3.12 python3.12-venv python3-pip \
      ca-certificates git curl \
      libgl1 libglib2.0-0 libegl1 libxkbcommon0 libdbus-1-3 libfontconfig1 libxcb-cursor0 \
 && rm -rf /var/lib/apt/lists/* \
 && python3.12 -m venv /opt/venv \
 && /opt/venv/bin/python -m pip install --upgrade pip setuptools wheel

# 1. Exact upstream PyTorch 2.8.0 CUDA 12.8 wheels.
COPY deploy/requirements-torch-cu128.txt /opt/fabposer/requirements-torch-cu128.txt
RUN /opt/venv/bin/pip install --no-cache-dir -r /opt/fabposer/requirements-torch-cu128.txt

# 2. Clean pinned upstream checkout (verified commit + clean worktree).
RUN git init /opt/see-through \
 && git -C /opt/see-through remote add origin https://github.com/shitagaki-lab/see-through.git \
 && git -C /opt/see-through fetch --depth 1 origin "${UPSTREAM_REVISION}" \
 && git -C /opt/see-through checkout --detach FETCH_HEAD \
 && test "$(git -C /opt/see-through rev-parse HEAD)" = "${UPSTREAM_REVISION}" \
 && test -z "$(git -C /opt/see-through status --porcelain --untracked-files=all)" \
 && git config --system --add safe.directory /opt/see-through

# 3. Exact upstream requirements + NF4 bitsandbytes from requirements-inference-bnb.txt.
COPY deploy/upstream-requirements.txt /opt/fabposer/upstream-requirements.txt
COPY deploy/upstream-requirements-inference-bnb.txt /opt/fabposer/upstream-requirements-inference-bnb.txt
RUN cd /opt/see-through \
 && /opt/venv/bin/pip install --no-cache-dir \
      -r /opt/fabposer/upstream-requirements.txt \
      -r /opt/fabposer/upstream-requirements-inference-bnb.txt \
 && /opt/venv/bin/python - <<'PY'
import torch, torchvision, torchaudio, diffusers, transformers, bitsandbytes, psd_tools, PIL, numpy, cv2
assert torch.__version__.startswith("2.8.0"), torch.__version__
assert torch.version.cuda and torch.version.cuda.startswith("12.8"), torch.version.cuda
assert diffusers.__version__ == "0.37.0", diffusers.__version__
assert transformers.__version__ == "5.0.0", transformers.__version__
assert bitsandbytes.__version__ == "0.49.2", bitsandbytes.__version__
assert psd_tools.__version__ == "1.14.2", psd_tools.__version__
assert PIL.__version__ == "12.1.1", PIL.__version__
assert numpy.__version__ == "2.2.6", numpy.__version__
print("pinned worker runtime imports OK")
PY

# 4. FabPoser isolated worker + private HTTPS service (code only, no weights).
RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin fabposer \
 && mkdir -p /opt/fabposer/worker /models /jobs /cache \
 && chown -R fabposer:fabposer /opt/fabposer /models /jobs /cache
COPY --chown=fabposer:fabposer worker.py run_upstream_quantized.py package_normalizer.py psd_normalizer.py model_pins.json install_models.py server.py /opt/fabposer/worker/

USER fabposer
WORKDIR /opt/fabposer/worker
EXPOSE 8443

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import ssl, urllib.request; urllib.request.urlopen('https://127.0.0.1:8443/v1/health', context=ssl._create_unverified_context(), timeout=3)"]

# Container default listens inside the container only; docker-compose publishes
# 127.0.0.1:8443 on the host (never a public interface by default).
ENTRYPOINT ["python", "/opt/fabposer/worker/server.py"]
CMD ["serve", "--host", "0.0.0.0", "--allow-non-loopback", "--port", "8443", \
     "--cert", "/run/secrets/tls_cert.pem", "--key", "/run/secrets/tls_key.pem", \
     "--pairing-file", "/run/secrets/pairing.json", \
     "--upstream-dir", "/opt/see-through", "--models-dir", "/models", "--jobs-dir", "/jobs", \
     "--profile", "balanced"]
