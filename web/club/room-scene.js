import * as THREE from "./vendor/three/three.module.js";
import { recordFor, sleeveColor } from "./sleeve-catalog.js";

export const stops = {
  rack: { x: -1.8, z: -.30, look: [-1.8, 1.76, -4.32] },
  booth: { x: 3.35, z: -2.50, look: [3.35, 1.20, -4.02] },
  chair: { x: 2.43, z: 1.42, look: [2.43, 1.02, 2.25] },
};

function standard(color, extras = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.82, ...extras });
}

function box(parent, material, [x, y, z], [width, height, depth]) {
  const object = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

function disk(parent, material, [x, y, z], radius, depth = 0.025) {
  const object = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, depth, 48), material);
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

function floorGrain() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 768;
  const ctx = canvas.getContext("2d");
  let state = 1081;
  const random = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
  for (let plank = 0; plank < 12; plank++) {
    const x = plank * 64;
    const grain = 36 + Math.floor(random() * 16);
    ctx.fillStyle = `rgb(${grain + 34} ${grain + 11} ${grain - 4})`;
    ctx.fillRect(x, 0, 64, 768);
    for (let strip = 0; strip < 36; strip++) {
      const u = x + random() * 64;
      ctx.strokeStyle = random() > .5 ? "rgba(245,164,100,.10)" : "rgba(21,9,7,.14)";
      ctx.beginPath();
      ctx.moveTo(u, -15);
      ctx.bezierCurveTo(u + random() * 6, 270, u - random() * 7, 495, u, 790);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(15,7,5,.46)";
    ctx.fillRect(x, 0, 1.15, 768);
    ctx.fillRect(x, (plank * 199) % 768, 64, 1.5);
    ctx.fillStyle = "rgba(242,181,122,.13)";
    ctx.fillRect(x + 1.2, 0, 1, 768);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

function panelTitle(text, size = 40) {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#2c1712";
  ctx.fillRect(0, 0, 768, 128);
  ctx.strokeStyle = "#97704d";
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 5, 760, 118);
  ctx.font = `${size}px Georgia`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f4d3a9";
  ctx.fillText(text, 384, 66, 710);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map });
}

function printedSleeve(layer, name) {
  if (!layer.paper) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 320;
    layer.paper = new THREE.CanvasTexture(canvas);
    layer.paper.colorSpace = THREE.SRGBColorSpace;
  }

  const ctx = layer.paper.image.getContext("2d");
  ctx.fillStyle = sleeveColor(name);
  ctx.fillRect(0, 0, 320, 320);
  ctx.strokeStyle = "#eed4ad60";
  ctx.strokeRect(9, 9, 302, 302);
  ctx.strokeStyle = "#f2cc963d";
  for (let radius = 46; radius < 232; radius += 24) {
    ctx.beginPath();
    ctx.arc(219, 92, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = "#f8e5c7";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "48px Georgia";
  const lines = [];
  for (const word of name.split(/\s+/)) {
    const prior = lines.at(-1);
    if (prior && (ctx.measureText(`${prior} ${word}`).width <= 274 || lines.length === 3)) {
      lines[lines.length - 1] = `${prior} ${word}`;
    } else lines.push(word);
  }
  lines.forEach((line, row) => ctx.fillText(line, 160, 159 + (row - (lines.length - 1) / 2) * 49, 274));
  layer.paper.needsUpdate = true;
  return layer.paper;
}

function cushion(parent, material, [x, y, z], [width, height, depth]) {
  const bevel = 0.066;
  const outline = new THREE.Shape();
  outline.moveTo(bevel, 0);
  outline.lineTo(width - bevel, 0);
  outline.quadraticCurveTo(width, 0, width, bevel);
  outline.lineTo(width, height - bevel);
  outline.quadraticCurveTo(width, height, width - bevel, height);
  outline.lineTo(bevel, height);
  outline.quadraticCurveTo(0, height, 0, height - bevel);
  outline.lineTo(0, bevel);
  outline.quadraticCurveTo(0, 0, bevel, 0);
  const geometry = new THREE.ExtrudeGeometry(outline, {
    depth: depth - 2 * bevel,
    bevelEnabled: true,
    bevelSize: bevel * .65,
    bevelThickness: bevel,
    bevelSegments: 3,
    curveSegments: 4,
    steps: 1,
  });
  geometry.translate(-width / 2, -height / 2, -depth / 2 + bevel);
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

export function makeListeningScene(viewport, catalogue) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.32;
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute("aria-label", "First-person listening room");
  viewport.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#211411");
  scene.fog = new THREE.FogExp2("#281815", 0.039);
  const textures = new Map();
  const loader = new THREE.TextureLoader();
  function texture(src) {
    if (!textures.has(src)) {
      const map = loader.load(src);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = Math.min(6, renderer.capabilities.getMaxAnisotropy());
      textures.set(src, map);
    }
    return textures.get(src);
  }

  const walnut = standard("#724331");
  const walnutTrim = standard("#a06a45");
  const shadowWood = standard("#392018");
  const brass = standard("#a77d50", { roughness: .46, metalness: .54 });
  const black = standard("#1b161a");
  const vinyl = standard("#2b2226", { roughness: .36, metalness: .16 });
  const redVelvet = standard("#743c42");
  const pinkVelvet = standard("#8a4954");
  const targets = [];
  const hitMaterial = new THREE.MeshBasicMaterial({ visible: false });

  function interact(object, action) {
    object.userData.action = action;
    targets.push(object);
    return object;
  }

  const wallMap = texture("assets/club-wall.webp");
  wallMap.repeat.set(.72, .86);
  wallMap.offset.set(.14, .08);
  const wallMaterial = standard("#a18a76", { map: wallMap, roughness: .89 });
  const cabinetWood = standard("#bd9c80", { map: wallMap, roughness: .8 });
  const floorMap = floorGrain();
  floorMap.repeat.set(2.4, 2);
  const floor = standard("#a79082", { map: floorMap });
  box(scene, floor, [0, -.06, .15], [13.2, .12, 10.7]);
  box(scene, wallMaterial, [0, 1.85, -5.02], [13.2, 3.7, .12]);
  box(scene, shadowWood, [-6.62, 1.85, .15], [.14, 3.7, 10.7]);
  box(scene, shadowWood, [6.62, 1.85, .15], [.14, 3.7, 10.7]);
  box(scene, shadowWood, [0, 1.85, 5.53], [13.2, 3.7, .14]);
  box(scene, standard("#483229"), [0, 3.75, .15], [13.25, .1, 10.7]);
  for (const side of [-1, 1]) {
    for (let strip = 0; strip < 19; strip++) {
      box(scene, strip % 2 ? cabinetWood : shadowWood, [side * 6.49, 1.85, -4.66 + strip * .53], [.19, 3.7, .46]);
    }
  }
  box(scene, walnutTrim, [0, .11, -4.89], [13.1, .22, .08]);
  box(scene, shadowWood, [0, 3.58, -4.86], [13.1, .12, .16]);

  const rack = new THREE.Group();
  rack.position.set(-1.84, 0, -4.55);
  scene.add(rack);
  const rackX = 6.22;
  box(rack, shadowWood, [0, 1.75, -.07], [rackX, 2.43, .18]);
  box(rack, cabinetWood, [0, 1.74, .026], [rackX - .19, 2.24, .07]);
  for (const x of [-rackX / 2, rackX / 2]) {
    box(rack, walnutTrim, [x, 1.75, .148], [.112, 2.43, .37]);
  }
  for (const y of [.66, 1.48, 2.30, 2.97]) {
    box(rack, walnutTrim, [0, y, .22], [rackX + .15, .072, .47]);
    box(rack, brass, [0, y + .033, .457], [rackX + .12, .014, .023]);
  }
  const rackTitle = new THREE.Mesh(new THREE.PlaneGeometry(1.33, .218), panelTitle("Record wall"));
  rackTitle.position.set(0, 3.20, .165);
  rack.add(rackTitle);
  const rackArea = box(rack, hitMaterial, [0, 1.78, .125], [rackX, 2.36, .04]);
  interact(rackArea, { type: "rack" });

  const racks = new Map();
  const sleeveGeometry = new THREE.BoxGeometry(.56, .56, .022);
  const offsets = [
    [0, 0, .46, -.025],
    [.142, .048, .344, .115],
    [-.139, .076, .245, -.124],
    [.245, .099, .166, .181],
  ];

  for (const [index, bin] of catalogue.collections.entries()) {
    if (!bin.artists.length) continue;
    const row = Math.floor(index / 5);
    const columns = Math.min(5, catalogue.collections.length - row * 5);
    const width = rackX / columns;
    const x = -rackX / 2 + (index % 5 + .5) * width;
    const shelf = 2.30 - row * .82;
    const center = x + rack.position.x;
    const destination = { x: center, z: -2.26, look: [center, shelf + .33, -4.12] };

    if (index % 5 > 0) {
      box(rack, walnutTrim, [x - width / 2, shelf + .402, .23], [.049, .75, .36]);
    }
    const area = box(rack, hitMaterial, [x, shelf + .40, .138], [width * .97, .73, .03]);
    interact(area, { type: "bin", id: bin.id });

    const plaque = new THREE.Mesh(new THREE.PlaneGeometry(width * .86, .139), panelTitle(bin.title, 66));
    plaque.position.set(x, shelf + .016, .50);
    rack.add(plaque);
    interact(plaque, { type: "bin", id: bin.id });

    const layers = offsets.slice(0, bin.artists.length).map(([side, lift, depth, angle], layer) => {
      const face = standard("#ffffff", { emissive: "#c4aa8e", emissiveIntensity: .22 });
      const mesh = new THREE.Mesh(sleeveGeometry, face);
      mesh.position.set(x + side, shelf + .327 + lift, depth);
      mesh.rotation.set(-.103, 0, angle);
      rack.add(mesh);
      interact(mesh, { type: "sleeve", id: bin.id, index: bin.front, layer });
      return { mesh, face };
    });

    racks.set(bin.id, { bin, destination, layers, position: -1 });
  }

  function updateRack() {
    for (const { bin, layers } of racks.values()) {
      const position = catalogue.positions.get(bin.id) ?? bin.front;
      const display = racks.get(bin.id);
      if (display.position === position) continue;
      display.position = position;
      const last = bin.artists.length - 1;
      const indices = [position];
      for (let candidate = position + 1; candidate <= last && indices.length < layers.length; candidate++) {
        indices.push(candidate);
      }
      for (let candidate = position - 1; candidate >= 0 && indices.length < layers.length; candidate--) {
        indices.push(candidate);
      }
      layers.forEach((layer, depth) => {
        const index = indices[depth];
        const record = recordFor(bin.artists[index]);
        const map = record.cover ? texture(record.cover) : printedSleeve(layer, record.artist);
        layer.face.map = map;
        layer.face.emissiveMap = map;
        layer.face.needsUpdate = true;
        layer.mesh.userData.action.index = index;
      });
    }
  }

  updateRack();

  box(scene, cabinetWood, [3.47, 1.04, -4.0], [3.70, .12, 1.13]);
  box(scene, cabinetWood, [3.47, .56, -4.09], [3.54, .85, .79]);
  box(scene, shadowWood, [3.47, .57, -3.67], [3.45, .67, .06]);
  for (const x of [2.55, 4.39]) {
    box(scene, cabinetWood, [x, .57, -3.625], [1.69, .64, .06]);
    box(scene, brass, [x, .80, -3.58], [.28, .02, .025]);
  }
  const boothTitle = new THREE.Mesh(new THREE.PlaneGeometry(1.36, .225), panelTitle("Turntables"));
  boothTitle.position.set(3.47, 2.20, -4.81);
  scene.add(boothTitle);

  const decks = [];
  for (const [index, x] of [2.55, 4.39].entries()) {
    const deckBase = box(scene, black, [x, 1.16, -4.02], [1.37, .13, .86]);
    interact(deckBase, { type: "deck", index });
    box(scene, brass, [x, 1.224, -4.02], [1.32, .024, .83]);
    const platter = new THREE.Group();
    platter.position.set(x - .12, 1.265, -4.035);
    scene.add(platter);
    const record = disk(platter, vinyl, [0, 0, 0], .36);
    interact(record, { type: "deck", index });
    for (const radius of [.18, .23, .28, .32, .349]) {
      const groove = new THREE.Mesh(new THREE.RingGeometry(radius, radius + .004, 52), brass);
      groove.rotation.x = -Math.PI / 2;
      groove.position.y = .0135;
      platter.add(groove);
    }
    const label = new THREE.Mesh(new THREE.CircleGeometry(.119, 40), new THREE.MeshBasicMaterial({ color: "#aa7454" }));
    label.position.y = .0145;
    label.rotation.x = -Math.PI / 2;
    platter.add(label);
    disk(platter, brass, [0, .022, 0], .016, .02);
    const arm = new THREE.Group();
    arm.rotation.order = "YXZ";
    arm.position.set(x + .47, 1.319, -4.28);
    scene.add(arm);
    disk(arm, black, [0, 0, 0], .068, .046);
    box(arm, brass, [0, .036, .21], [.021, .024, .43]);
    box(arm, black, [0, .025, .43], [.046, .041, .092]);
    box(scene, standard(index ? "#d499b2" : "#ffd39c", { emissive: index ? "#80436a" : "#aa471d", emissiveIntensity: 1.1 }),
        [x + .49, 1.251, -3.73], [.083, .009, .044]);
    decks.push({ platter, label, arm, playing: false, cover: null });
  }
  box(scene, black, [3.47, 1.174, -4.01], [.37, .115, .87]);
  for (const z of [-4.25, -4.08, -3.91]) disk(scene, brass, [3.47, 1.239, z], .042, .041);
  for (const x of [3.38, 3.56]) box(scene, brass, [x, 1.244, -3.76], [.04, .035, .106]);

  for (const x of [-5.55, 5.91]) {
    box(scene, cabinetWood, [x, .85, -4.52], [.66, 1.68, .62]);
    box(scene, black, [x, .88, -4.183], [.57, 1.53, .06]);
    for (const [y, radius] of [[1.35, .116], [.93, .202], [.44, .215]]) {
      const cone = disk(scene, vinyl, [x, y, -4.135], radius, .054);
      cone.rotation.x = Math.PI / 2;
      const cap = disk(scene, shadowWood, [x, y, -4.095], radius * .39, .041);
      cap.rotation.x = Math.PI / 2;
    }
  }

  const chair = new THREE.Group();
  chair.position.set(stops.chair.x, 0, 2.30);
  scene.add(chair);
  box(scene, standard("#532f3c"), [stops.chair.x, .013, 1.98], [2.80, .027, 2.53]);
  for (const x of [-.53, .53]) {
    for (const z of [-.44, .44]) box(chair, walnut, [x, .13, z], [.095, .25, .095]);
    interact(cushion(chair, redVelvet, [x, .58, 0], [.195, .35, 1.03]), { type: "chair" });
  }
  cushion(chair, redVelvet, [0, .36, .04], [1.23, .29, 1.11]);
  interact(cushion(chair, pinkVelvet, [0, .525, -.07], [.89, .15, .83]), { type: "chair" });
  const back = cushion(chair, redVelvet, [0, .83, .44], [1.14, .66, .26]);
  back.rotation.x = -.14;
  interact(back, { type: "chair" });

  const stand = [4.04, 2.34];
  disk(scene, brass, [stand[0], .04, stand[1]], .21, .06);
  disk(scene, brass, [stand[0], .89, stand[1]], .025, 1.69);
  const shade = new THREE.Mesh(
    new THREE.CylinderGeometry(.144, .29, .28, 48, 1, true),
    standard("#bc8059", { side: THREE.DoubleSide, emissive: "#9d4b2b", emissiveIntensity: .62 }),
  );
  shade.position.set(stand[0], 1.75, stand[1]);
  scene.add(shade);
  const lamp = new THREE.PointLight("#f3a66b", 9, 5.7, 2);
  lamp.position.set(stand[0], 1.57, stand[1]);
  scene.add(lamp);

  const ambient = new THREE.HemisphereLight("#ffe5c1", "#3c2232", .94);
  scene.add(ambient);
  const fill = new THREE.DirectionalLight("#dbc0b2", .47);
  fill.position.set(-1.65, -.8, 5.2);
  scene.add(fill);
  const ceilingStrip = standard("#5f3a2d", { roughness: .58 });
  for (const x of [-4.1, 0, 4.1]) {
    box(scene, ceilingStrip, [x, 3.63, .2], [.14, .10, 9.4]);
  }
  for (const [x, color, intensity, aim] of [
    [-4.2, "#ffbe7f", 32, -3.2], [-.5, "#ffd4a2", 28, -.55], [3.55, "#ffc096", 27, 3.47],
  ]) {
    const fixture = new THREE.SpotLight(color, intensity, 9, .63, .79, 2);
    fixture.position.set(x, 3.47, -2.40);
    fixture.target.position.set(aim, 1.57, -4.65);
    scene.add(fixture, fixture.target);
    box(scene, brass, [x, 3.63, -2.40], [.17, .16, .17]);
  }
  const accent = new THREE.PointLight("#d868b5", 10, 5.3, 2);
  accent.position.set(5.23, 1.95, -4.48);
  scene.add(accent);
  box(scene, new THREE.MeshBasicMaterial({ color: "#ed84cd" }), [5.28, 2.03, -4.75], [.022, .96, .028]);

  const camera = new THREE.PerspectiveCamera(53, 1, .045, 45);
  camera.rotation.order = "YXZ";

  function resize() {
    if (!(viewport.clientWidth && viewport.clientHeight)) return;
    camera.aspect = viewport.clientWidth / viewport.clientHeight;
    camera.fov = camera.aspect < .75 ? 60 : 53;
    camera.updateProjectionMatrix();
    renderer.setSize(viewport.clientWidth, viewport.clientHeight);
  }

  function updateDecks(states) {
    states.forEach(({ record, playing }, index) => {
      const deck = decks[index];
      deck.playing = playing;
      const cover = record?.cover ?? null;
      if (deck.cover === cover) return;
      deck.cover = cover;
      deck.label.material.map = cover ? texture(cover) : null;
      deck.label.material.color.set(cover ? "#ffffff" : index ? "#bb819f" : "#bc8358");
      deck.label.material.needsUpdate = true;
    });
  }

  function render(delta) {
    decks.forEach((deck) => {
      if (deck.playing) deck.platter.rotation.y += delta * 3.49;
      const target = deck.playing ? -.90 : .03;
      deck.arm.rotation.y = THREE.MathUtils.damp(deck.arm.rotation.y, target, 4.9, delta);
      deck.arm.rotation.x = THREE.MathUtils.damp(deck.arm.rotation.x, deck.playing ? .105 : 0, 5.2, delta);
    });
    renderer.render(scene, camera);
  }

  return { renderer, camera, targets, racks, resize, render, updateDecks, updateRack };
}

export { THREE };
