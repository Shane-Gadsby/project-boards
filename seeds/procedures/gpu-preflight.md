---
id: gpu-preflight
title: Before using the GPU: is the card free, and is it the real one
tags: gpu, contention, vulkan
triggers: gpu, vram, out of device memory, vulkan, webgpu, lm studio, nvidia-smi, scons, many tests failed, regression on gpu
source: godotwebgpu memory project-gpu-vram-contention (2026-10-14); task 61 log (apps-24, godotwebgpu-03)
files: check-gpu.sh
verified: 2026-12-08 t61-procs ok
---
## Use when

Before any run that needs the real card (GPU tests, WebGPU, benchmarks), and before blaming a change for mass GPU failures.

## Don't use when

Runs that need no GPU, or that use the software adapter on purpose (ci-software-gpu).

## Steps

1. `nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv` to see who holds the card.
2. LM Studio, when it has a model loaded, can hold about 13 of the 16 GB. Never kill it: it is the user's own process. Wait, ask, or fall back to the software adapter for load paths only.
3. A scons build running (`pgrep -ax scons`) makes timings noisy: wait for it.
4. While you use the card, show it: `pb busy gpu "what you are running"` (and `--clear` after).

## Checks

### the Vulkan adapter is the real card

```sh
bash "$PB_PROC_FILES/check-gpu.sh" adapter
```
Fix: check the NVIDIA driver (nvidia-smi).

### no heavy process on the card

```sh
bash "$PB_PROC_FILES/check-gpu.sh" busy
```
Fix: wait or ask the user; never kill their process.

### enough free VRAM

```sh
bash "$PB_PROC_FILES/check-gpu.sh" vram
```
Fix: another program holds the card: nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv

## Traps

- A full card looks exactly like a driver regression: hundreds of validation errors cascade from one failed texture (`VK_ERROR_OUT_OF_DEVICE_MEMORY`, seen 2026-10-14 with a 768x768x64 texture). It cost one false "regression" scare.
- The SDFGI and VoxelGI tiers need a few GB of VRAM.

## Cleanup

`pb busy gpu --clear`.

## Brief

Before GPU work run `pb proc check gpu-preflight`. If the card is busy (LM Studio can hold ~13 of 16 GB), wait or ask the user; never kill it. One GPU test at a time.
