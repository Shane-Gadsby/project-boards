---
id: ci-software-gpu
title: The software GPU (lavapipe or SwiftShader): load and boot paths only
tags: gpu, ci, vulkan, software
triggers: ci, lavapipe, swiftshader, software rendering, no gpu, llvmpipe, mesa-vulkan-drivers, container
source: barro docs/TESTING.md; godotwebgpu project-gpu-vram-contention
---
## Use when

CI with no card, container and load paths, or the card is busy and the test is only that something loads or boots.

## Don't use when

Anything renderer-dependent, any timing, any look the user will judge: software rendering gives wrong pictures and wrong speeds (godotwebgpu: SwiftShader forces Forward Mobile).

## Steps

1. Lavapipe: `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.json WGPU_BACKEND=vulkan <tests> -- --test-threads=1` (mesa-vulkan-drivers; the path varies by system).
2. Barro's example: `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.json WGPU_BACKEND=vulkan BARRO_GPU_TESTS=required cargo test --release gpu_ -- --test-threads=1`.
3. Godot web tests: `CI=1` forces SwiftShader.
4. Say in the result that it ran on the software adapter.

## Traps

- It is far too slow to drive an interactive app.
- A software adapter reporting as the card is a quiet wrong result: gpu-preflight's adapter check catches it.

## Brief

Software GPU (lavapipe, `VK_ICD_FILENAMES=.../lvp_icd.json`, or SwiftShader) is for load and boot paths only. Never for renderer-dependent checks, timing or looks. Say in the result that it ran on software.
