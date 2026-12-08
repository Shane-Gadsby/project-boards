#!/bin/bash
# Checks for the "gpu-preflight" and "gpu-under-xvfb" procedures. One check per call:
#   check-gpu.sh adapter | busy | vram
# Limits: GPU_BUSY_MIB (a process holding more than this counts as heavy, default 2048),
#         GPU_MIN_FREE_MIB (default 4096). Exit 0 or 1, and one line saying why.
case "${1:-}" in
adapter)
	command -v vulkaninfo >/dev/null 2>&1 || { echo "vulkaninfo is not installed (sudo apt install vulkan-tools)"; exit 1; }
	names=$(vulkaninfo --summary 2>/dev/null | sed -n 's/^[[:space:]]*deviceName[[:space:]]*=[[:space:]]*//p')
	real=$(printf '%s\n' "$names" | grep -iv -e llvmpipe -e swiftshader -e lavapipe | grep -v '^$' | head -1)
	if [ -z "$names" ]; then
		echo "vulkaninfo lists no Vulkan device; is the NVIDIA driver loaded (nvidia-smi)?"
		exit 1
	fi
	if [ -z "$real" ]; then
		echo "the only Vulkan adapters are software ones ($(printf '%s' "$names" | tr '\n' ',')): the results would not be the card's. Fix the driver; do not test renderer-dependent things on llvmpipe"
		exit 1
	fi
	echo "$real"
	;;
busy)
	command -v nvidia-smi >/dev/null 2>&1 || { echo "nvidia-smi is not installed, so GPU contention cannot be checked"; exit 1; }
	limit=${GPU_BUSY_MIB:-2048}
	heavy=$(nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv,noheader,nounits 2>/dev/null |
		awk -F', *' -v lim="$limit" '$3 + 0 > lim { n = $2; sub(/.*\//, "", n); sub(/ .*/, "", n); printf "%s%s (pid %s, %s MiB)", sep, n, $1, $3; sep = "; " }')
	if [ -n "$heavy" ]; then
		echo "the card is busy: $heavy. Never kill it (LM Studio can hold about 13 of 16 GB): wait, or ask the user, and run GPU tests one at a time (--test-threads=1)"
		exit 1
	fi
	if pgrep -x scons >/dev/null 2>&1; then
		echo "a scons build is running (pgrep -ax scons); GPU timings taken now would be noisy: wait for it"
		exit 1
	fi
	echo "no process holds more than $limit MiB of the card, and no scons build is running"
	;;
vram)
	command -v nvidia-smi >/dev/null 2>&1 || { echo "nvidia-smi is not installed"; exit 1; }
	free=$(nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits 2>/dev/null | head -1 | tr -d ' ')
	need=${GPU_MIN_FREE_MIB:-4096}
	if [ -z "$free" ] || [ "$free" -lt "$need" ]; then
		echo "${free:-?} MiB of VRAM free, under $need: another program holds the card (nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv); wait or ask"
		exit 1
	fi
	echo "$free MiB of VRAM free (need $need)"
	;;
*)
	echo "usage: check-gpu.sh adapter|busy|vram" >&2
	exit 2
	;;
esac
