#!/bin/sh
# Rebuilds public/vendor/three: the parts of three.js the 3D view uses (public/viewer3d.mjs), as one small file, with the
# Draco decoder beside it. Only needed to move to another version: sh scripts/vendor-three.sh [version]
# Needs npm and the network; the server itself needs neither.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
VERSION=${1:-0.188.0}
OUT="$ROOT/public/vendor/three"
W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
npm install --silent --no-audit --no-fund --prefix "$W" "three@$VERSION" esbuild
cat >"$W/entry.js" <<'END'
export {
	AnimationMixer, Box3, Color, DirectionalLight, GridHelper, Group, LoadingManager, MeshStandardMaterial, NeutralToneMapping,
	PerspectiveCamera, PMREMGenerator, Scene, SkeletonHelper, SRGBColorSpace, TextureLoader, Vector3, WebGLRenderer,
} from 'three';
export { OrbitControls } from 'three/addons/controls/OrbitControls.js';
export { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
export { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
export { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
export { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
export { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
export { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
export { TGALoader } from 'three/addons/loaders/TGALoader.js';
export { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
END
mkdir -p "$OUT/draco"
"$W/node_modules/.bin/esbuild" "$W/entry.js" --bundle --minify --format=esm --target=es2022 --legal-comments=none \
	--banner:js="/* three.js $VERSION, MIT, https://threejs.org: see LICENSE. Built by scripts/vendor-three.sh */" --outfile="$OUT/three.js"
cp "$W/node_modules/three/LICENSE" "$OUT/LICENSE"
cp "$W"/node_modules/three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js "$W"/node_modules/three/examples/jsm/libs/draco/gltf/draco_decoder.wasm "$OUT/draco/"
echo "Draco decoder, (c) Google, Apache License 2.0: https://github.com/google/draco" >"$OUT/draco/README"
ls -l "$OUT" "$OUT/draco"
