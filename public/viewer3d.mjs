// The 3D view of a model on the Resources tab. A module of its own, loaded when "View in 3D" is pressed: three.js is most of
// a megabyte. Everything is read from the resource's own files; nothing comes from elsewhere.
import * as T from './vendor/three/three.js';

const COLOUR = /base_?colou?r|albedo|dif+use|(^|[_-])(col|d|bc)\.|colou?r/i;

const base = (p) => decodeURIComponent(p.split(/[?#]/)[0]).replace(/\\/g, '/').split('/').pop().toLowerCase();
const same = (a, b) => a.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && b.toLowerCase().split(/[^a-z0-9]+/).includes(w)).length;

// Loads one model. files: every path in the resource; url(path) is where a file is. Gives {object, clips, unit}: unit is what
// one of the file's units is in metres, or 0 when the format does not say.
async function load(path, files, url, onProgress) {
	const manager = new T.LoadingManager();
	const lost = new Set();
	const byName = new Map(files.map((f) => [base(f), f]));
	// Models name their pictures by paths from the maker's own disk. The file of that name in the pack is the one meant.
	manager.setURLModifier((u) => {
		if (/^(data|blob):/.test(u) || u.includes('/vendor/')) {
			return u;
		}
		const rel = files.find((f) => url(f) === u);
		const found = rel || byName.get(base(u)) || byName.get(base(u).replace(/\.\w+$/, '.png')) || byName.get(base(u).replace(/\.\w+$/, '.jpg'));
		if (!found) {
			lost.add(base(u));
		}
		return found ? url(found) : u;
	});
	manager.addHandler(/\.tga(\?|$)/i, new T.TGALoader(manager));
	const settled = new Promise((resolve) => {
		manager.onLoad = resolve;
	});
	const res = await fetch(url(path));
	if (!res.ok) {
		throw new Error(`the server answered ${res.status}`);
	}
	const size = Number(res.headers.get('content-length')) || 0;
	const parts = [];
	let got = 0;
	for (const reader = res.body.getReader(); ;) {
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		parts.push(value);
		got += value.length;
		onProgress(size ? got / size : 0);
	}
	const data = await new Blob(parts).arrayBuffer();
	const folder = url(path).slice(0, url(path).lastIndexOf('/') + 1);
	const ext = path.split('.').pop().toLowerCase();
	let out;
	if (ext === 'glb' || ext === 'gltf') {
		const loader = new T.GLTFLoader(manager);
		const draco = new T.DRACOLoader(manager).setDecoderPath(new URL('./vendor/three/draco/', import.meta.url).href);
		loader.setDRACOLoader(draco).setMeshoptDecoder(T.MeshoptDecoder);
		const g = await loader.parseAsync(data, folder).finally(() => draco.dispose());
		out = { object: g.scene, clips: g.animations, unit: 1 };
	} else if (ext === 'fbx') {
		const object = new T.FBXLoader(manager).parse(data, folder);
		out = { object, clips: object.animations || [], unit: (object.userData.unitScaleFactor || 1) / 100 };
	} else {
		const text = new TextDecoder().decode(data);
		const loader = new T.OBJLoader(manager);
		const lib = (/^mtllib\s+(.+?)\s*$/m.exec(text) || [])[1];
		const mtl = (lib && byName.get(base(lib))) || byName.get(base(path).replace(/obj$/, 'mtl'));
		if (mtl) {
			const m = new T.MTLLoader(manager).parse(await (await fetch(url(mtl))).text(), folder);
			m.preload();
			loader.setMaterials(m);
		}
		out = { object: loader.parse(text), clips: [], unit: 0 };
	}
	// FBX and OBJ pictures go on arriving after the shapes are there. Slow ones are not waited for: they show when they come.
	manager.itemStart('all');
	manager.itemEnd('all');
	await Promise.race([settled, new Promise((r) => {
		setTimeout(r, 15000);
	})]);
	if (ext !== 'glb' && ext !== 'gltf') {
		relight(out.object);
	}
	return { ...out, lost, manager };
}

// FBX and OBJ come with an older kind of material that ignores the light of the room. And a picture that was not found would
// be drawn black: it is taken off.
function relight(object) {
	const done = new Map();
	const seen = (t) => (t && t.image && t.image.width !== 0 ? t : null);
	const modern = (m) => {
		if (!done.has(m)) {
			done.set(m, new T.MeshStandardMaterial({ name: m.name, color: m.color, map: seen(m.map), normalMap: seen(m.normalMap), alphaMap: seen(m.alphaMap), emissive: m.emissive, emissiveMap: seen(m.emissiveMap),
				transparent: m.transparent, opacity: m.opacity || 1, side: m.side, vertexColors: m.vertexColors, alphaTest: m.alphaTest, roughness: 0.7, metalness: 0 }));
		}
		return done.get(m);
	};
	object.traverse((o) => {
		if (o.isMesh) {
			if (!o.geometry.attributes.normal) {
				o.geometry.computeVertexNormals();
			}
			o.material = Array.isArray(o.material) ? o.material.map(modern) : modern(o.material);
		}
	});
}

// A model whose file names no pictures at all (a common FBX export) gets the pack's colour picture most like its material's
// name, or the only one there is.
function dress(object, path, files, url, manager) {
	const mats = new Set();
	object.traverse((o) => o.isMesh && [].concat(o.material).forEach((m) => m && mats.add(m)));
	const pics = files.filter((f) => /\.(png|jpe?g|webp|tga)$/i.test(f) && COLOUR.test(f.split('/').pop()));
	if (!pics.length || [...mats].some((m) => m.map)) {
		return 0;
	}
	let n = 0;
	for (const m of mats) {
		const best = pics.map((p) => [same(m.name || '', p), p]).sort((a, b) => b[0] - a[0])[0];
		if (best[0] || pics.length === 1) {
			const loader = /\.tga$/i.test(best[1]) ? new T.TGALoader(manager) : new T.TextureLoader(manager);
			m.map = loader.load(url(best[1]));
			m.map.colorSpace = T.SRGBColorSpace;
			if (m.color) {
				m.color.set(0xffffff);
			}
			m.needsUpdate = true;
			n++;
		}
	}
	return n;
}

function measure(object, clips, unit) {
	const bones = new Set();
	const mats = new Set();
	let triangles = 0;
	let points = 0;
	let meshes = 0;
	object.updateMatrixWorld(true);
	object.traverse((o) => {
		if (o.isBone) {
			bones.add(o);
		}
		if (o.isMesh) {
			const g = o.geometry;
			const each = o.isInstancedMesh ? o.count : 1;
			meshes += each;
			triangles += (each * (g.index ? g.index.count : g.attributes.position.count)) / 3;
			points += each * g.attributes.position.count;
			[].concat(o.material).forEach((m) => mats.add(m));
		}
	});
	const size = new T.Box3().setFromObject(object, true).getSize(new T.Vector3());
	return { triangles: Math.round(triangles), points, meshes, materials: mats.size, bones: bones.size, clips: clips.length, size: size.toArray(), unit };
}

// Puts the view in host and returns {facts, clips, play(i), pause(on), wire(on), bones(on), reset(), dispose()}.
export async function view(host, { path, files, url, onProgress = () => {} }) {
	const made = await load(path, files, url, onProgress);
	const { object, clips } = made;
	const guessed = dress(object, path, files, url, made.manager);
	const facts = { ...measure(object, clips, made.unit), lost: [...made.lost], guessed };
	if (!facts.meshes && !facts.bones) {
		throw new Error('there is nothing to see in that file');
	}
	const renderer = new T.WebGLRenderer({ antialias: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
	renderer.toneMapping = T.NeutralToneMapping; // white models keep their shape instead of burning out
	renderer.toneMappingExposure = 1.05;
	const scene = new T.Scene();
	scene.background = new T.Color(0xd5d9e0);
	const room = new T.PMREMGenerator(renderer);
	const light = room.fromScene(new T.RoomEnvironment(), 0.04);
	scene.environment = light.texture;
	scene.environmentIntensity = 1;
	const sun = new T.DirectionalLight(0xffffff, 1.6);
	sun.position.set(-2, 4, 3);
	scene.add(sun, object);

	const box = new T.Box3().setFromObject(object, true);
	if (box.isEmpty()) {
		box.setFromPoints([new T.Vector3(-1, -1, -1), new T.Vector3(1, 1, 1)]);
	}
	const mid = box.getCenter(new T.Vector3());
	const reach = Math.max(box.getSize(new T.Vector3()).length() / 2, 1e-6);
	// One square is a round number of the file's units, whatever its size.
	const step = 10 ** Math.floor(Math.log10(reach));
	const squares = Math.ceil((reach * 1.6) / step) * 2;
	const grid = new T.GridHelper(squares * step, squares, 0x8c95a3, 0xb4bac5);
	grid.position.set(mid.x, box.min.y, mid.z);
	const camera = new T.PerspectiveCamera(35, 1, reach / 100, reach * 40);
	const controls = new T.OrbitControls(camera, renderer.domElement);
	const bones = new T.SkeletonHelper(object);
	bones.visible = false;
	scene.add(grid, bones);
	host.replaceChildren(renderer.domElement);
	renderer.domElement.setAttribute('aria-label', 'The model. Drag to turn it, scroll to zoom, drag with the right button to move it.');

	const mixer = new T.AnimationMixer(object);
	let last = performance.now();
	let action = null;
	let paused = false;
	let frame = 0;
	// Drawn when something changed, not all the time: an open page must not keep the graphics card busy.
	const draw = () => {
		frame = 0;
		const now = performance.now();
		if (action && !paused) {
			mixer.update(Math.min((now - last) / 1000, 0.1));
			ask();
		}
		last = now;
		renderer.render(scene, camera);
	};
	const ask = () => {
		frame = frame || requestAnimationFrame(draw);
	};
	const reset = () => {
		const far = reach / Math.sin((Math.min(camera.fov, 2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) * (180 / Math.PI)) * Math.PI) / 360);
		camera.position.copy(mid).add(new T.Vector3(0.55, 0.35, 0.8).normalize().multiplyScalar(far * 1.02));
		controls.target.copy(mid);
		controls.update();
		ask();
	};
	const fit = () => {
		const { clientWidth: w, clientHeight: h } = host;
		if (w && h) {
			renderer.setSize(w, h);
			camera.aspect = w / h;
			camera.updateProjectionMatrix();
			ask();
		}
	};
	const watch = new ResizeObserver(fit);
	watch.observe(host);
	controls.addEventListener('change', ask);
	made.manager.onLoad = ask;
	fit();
	reset();

	const each = (fn) => object.traverse((o) => o.isMesh && [].concat(o.material).forEach(fn));
	return {
		facts,
		clips: clips.map((c, i) => ({ name: c.name || `Animation ${i + 1}`, seconds: c.duration })),
		play(i) {
			mixer.stopAllAction();
			action = clips[i] ? mixer.clipAction(clips[i]).reset().play() : null;
			paused = false;
			last = performance.now();
			ask();
		},
		pause(on) {
			paused = on;
			last = performance.now();
			ask();
		},
		wire(on) {
			each((m) => {
				m.wireframe = on;
			});
			ask();
		},
		bones(on) {
			bones.visible = on;
			ask();
		},
		reset,
		dispose() {
			cancelAnimationFrame(frame);
			frame = -1; // nothing asks for another
			watch.disconnect();
			controls.dispose();
			object.traverse((o) => {
				if (o.geometry) {
					o.geometry.dispose();
				}
				[].concat(o.material || []).forEach((m) => {
					Object.values(m).forEach((t) => t && t.isTexture && t.dispose());
					m.dispose();
				});
			});
			light.dispose();
			room.dispose();
			renderer.dispose();
			renderer.forceContextLoss();
			host.replaceChildren();
		},
	};
}
