# v0.9.0 Remote Worker Deployment and Second-Machine Validation Status

**Status:** **second-machine validation pending.** No second authorized PC or Linux/NVIDIA worker host was available. Loopback integration (v0.8.1 live workflow) and controlled-certificate rotation (v0.9 rotation suite) are not labeled multi-PC validation.

## Portable worker deployment package

Already in repository (code/pins only; no weights, certs, keys, tokens):

- `worker/seethrough/` Python worker (`worker.py`, `server.py`, normalizers, pinned model manifest/installer, deploy templates).
- `worker/seethrough/deploy/Dockerfile` + `docker-compose.yml` for Linux/NVIDIA CUDA 12.8; `install-worker.sh`; pinned requirements.
- `worker/seethrough/deploy/requirements-rocm102-win.txt` for the capability-validated Windows ROCm 10.2 route.
- Installer copies worker source/deploy templates to `{app}\worker\seethrough` for offline transfer; it does not install Python/torch or download weights automatically.
- `v090-cuda-linux-status.md` documents exact Linux/NVIDIA prerequisites.

## Second-machine checklist (to execute when authorized hardware exists)

1. On the worker PC/Linux host, install Python 3.12 + pinned runtime and pinned upstream checkout `fc4440db7c076518e313f378e28b1504e9886a95`; explicitly accept model licenses and install pinned weights with `install_models.py`; run `worker.py preflight` until real probes pass.
2. Generate a unique worker certificate/key with DNS/IP SAN for the address clients will reach; keep private key mode 0600 outside Git. Put `endpointId`, `workerName`, and a fresh >=24-char random pairing token in `pairing.json` mode 0600.
3. Start `server.py serve` bound to the intended private interface (`--host` non-loopback requires explicit `--allow-non-loopback`), with `--cert`, `--key`, `--pairing-file`, `--models-dir`, `--upstream-dir`, `--jobs-dir`, `--mode real`, and firewall rules restricted to the trusted client/host only. Never expose publicly without a reviewed TLS/reverse-proxy and firewall policy.
4. On the FabPoser desktop PC, compute/verify the leaf certificate DER SHA-256 pin out-of-band, pair explicitly with token+pin, verify preflight, consent per source hash, upload, start, monitor progress, cancel one test job, complete a different real inference job, verify manifest/assets hashes, import, save/reopen/export, purge via delete, revoke pairing, and verify server job dirs/temp cleanup.
5. Test rotation: start worker with `--next-cert <replacement.pem>` advertising the next pin over the authenticated pinned session; client clicks **Fetch next certificate pin**, confirms pending pin, clicks **Adopt next pin for reconnect** only when planned; operator switches `--cert/--key` to replacement and restarts; re-pair with prepared pin; old pin must fail `pin-mismatch`; revoked/expired sessions must fail 401. Test interrupted rotation (never adopt) leaves old trust unchanged.
6. Record OS/driver/runtime/model revisions, timing, GPU/RAM use, all server-side cleanup, pin hashes, Windows Firewall rule, and network topology. Do not disable chain/hostname validation or pin verification.
7. Run cancellation during upload, inference and download on the real network; verify no orphan worker process/job directory remains.

## Controlled-host rotation evidence already observed

`v090-native-tls-rotation.json` — 15/15 checks using built desktop native TLS bridge and actual `server.py` mock protocol mode/controlled test CA: valid initial cert, unauthenticated/replayed rotation rejection, authenticated next pin, changed pin/hostname/expired/untrusted rejection, interrupted rotation, replacement cert accepted only with its pin, old pin rejected, revoked/expired sessions rejected. These are controlled single-host checks, not production remote-host validation.
