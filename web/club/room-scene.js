import * as THREE from "./vendor/three/three.module.js";
import { recordFor, sleeveColor } from "./sleeve-catalog.js?v=stage-names";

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

function pleatedCurtain(material, width, length) {
  const geometry = new THREE.PlaneGeometry(width, length, 26, 8);
  const vertices = geometry.attributes.position;
  for (let index = 0; index < vertices.count; index++) {
    const y = vertices.getY(index);
    const u = vertices.getX(index) / width + .5;
    const fullness = .83 + .17 * (1 - (y / length + .5));
    vertices.setX(index, vertices.getX(index) * fullness);
    vertices.setZ(index, Math.sin(u * Math.PI * 7) * .053 + Math.sin(y * 2.4 + u * 3) * .016);
  }
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material);
}

function softLightTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createRadialGradient(64, 64, 3, 64, 64, 64);
  gradient.addColorStop(0, "rgba(255,255,255,.88)");
  gradient.addColorStop(.33, "rgba(255,255,255,.38)");
  gradient.addColorStop(.65, "rgba(255,255,255,.11)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function addPlant(parent, materials, x, z) {
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(.205, .147, .32, 22), materials.pot);
  pot.position.set(x, .16, z);
  parent.add(pot);
  disk(parent, materials.soil, [x, .317, z], .178, .015);
  disk(parent, materials.stem, [x, .58, z], .013, .55);

  const outline = new THREE.Shape();
  outline.moveTo(0, 0);
  outline.quadraticCurveTo(.162, .13, .025, .34);
  outline.quadraticCurveTo(-.103, .207, 0, 0);
  const geometry = new THREE.ShapeGeometry(outline);
  for (const [height, fan, turn] of [
    [.45, 1.25, -.05], [.49, -1.25, -.22], [.59, .88, .41], [.63, -.96, .12],
    [.73, .62, -.32], [.77, -.63, .39], [.83, .32, .19],
  ]) {
    const leaf = new THREE.Mesh(geometry, fan < 0 ? materials.leaf : materials.litLeaf);
    leaf.position.set(x, height, z);
    leaf.rotation.set(-.19, turn, fan);
    parent.add(leaf);
  }
}

export function makeListeningScene(viewport, catalogue) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.36;
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute("aria-label", "First-person listening room");
  viewport.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#211c36");
  scene.fog = new THREE.FogExp2("#2a2441", 0.033);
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

  const walnut = standard("#714659");
  const walnutTrim = standard("#a56c78");
  const shadowWood = standard("#372945");
  const brass = standard("#bb9274", { roughness: .47, metalness: .46 });
  const black = standard("#231c38");
  const vinyl = standard("#352743", { roughness: .36, metalness: .16 });
  const redVelvet = standard("#87485d");
  const pinkVelvet = standard("#aa5e73");
  const targets = [];
  const hitMaterial = new THREE.MeshBasicMaterial({ visible: false });

  function interact(object, action) {
    object.userData.action = action;
    targets.push(object);
    return object;
  }

  const wallMap = texture("assets/anime-wall.webp");
  wallMap.repeat.set(.62, .86);
  wallMap.offset.set(.19, .08);
  const wallMaterial = standard("#ddd3e9", { map: wallMap, roughness: .9 });
  const cabinetWood = standard("#e4bdad", { map: wallMap, roughness: .8 });
  const floorMap = floorGrain();
  floorMap.repeat.set(2.4, 2);
  const floor = standard("#bd99aa", { map: floorMap });
  box(scene, floor, [0, -.06, .15], [13.2, .12, 10.7]);
  box(scene, wallMaterial, [0, 1.85, -5.02], [13.2, 3.7, .12]);
  box(scene, shadowWood, [-6.62, 1.85, .15], [.14, 3.7, 10.7]);
  box(scene, shadowWood, [6.62, 1.85, .15], [.14, 3.7, 10.7]);
  box(scene, shadowWood, [0, 1.85, 5.53], [13.2, 3.7, .14]);
  const ceilingMap = texture("assets/anime-ceiling.webp");
  const ceilingMaterial = standard("#b6a4c2", {
    map: ceilingMap,
    emissive: "#6b526b",
    emissiveMap: ceilingMap,
    emissiveIntensity: .52,
  });
  box(scene, ceilingMaterial, [0, 3.75, .15], [13.25, .1, 10.7]);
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
  const rackTitle = new THREE.Mesh(new THREE.PlaneGeometry(1.33, .218), panelTitle("Record Wall"));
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
    for (const display of racks.values()) {
      const { bin, layers } = display;
      const position = catalogue.positions.get(bin.id) ?? bin.front;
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
        const map = printedSleeve(layer, record.artist);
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
  const windowX = 3.43;
  const windowY = 2.61;
  const windowWidth = 3.32;
  const windowHeight = 1.66;
  box(scene, shadowWood, [windowX, windowY, -4.865], [windowWidth + .14, windowHeight + .13, .13]);
  const cityWindow = new THREE.Mesh(new THREE.PlaneGeometry(windowWidth, windowHeight),
    new THREE.MeshBasicMaterial({ map: texture("assets/anime-skyline.webp"), toneMapped: false }));
  cityWindow.position.set(windowX, windowY, -4.79);
  scene.add(cityWindow);
  for (const x of [windowX - windowWidth / 2, windowX, windowX + windowWidth / 2]) {
    box(scene, shadowWood, [x, windowY, -4.74], [.067, windowHeight + .04, .11]);
  }
  for (const y of [windowY - windowHeight / 2, windowY + windowHeight / 2]) {
    box(scene, walnutTrim, [windowX, y, -4.74], [windowWidth + .12, .071, .14]);
  }

  const curtainMaterial = standard("#ead5e8", {
    map: texture("assets/anime-curtain.webp"),
    roughness: 1,
    side: THREE.DoubleSide,
  });
  const curtainRod = disk(scene, brass, [windowX, 3.49, -4.68], .021, windowWidth + .92);
  curtainRod.rotation.z = Math.PI / 2;
  for (const [x, width] of [[1.66, .55], [5.20, .62]]) {
    const curtain = pleatedCurtain(curtainMaterial, width, 2.79);
    curtain.position.set(x, 2.07, -4.61);
    scene.add(curtain);
  }

  const boothTitle = new THREE.Mesh(new THREE.PlaneGeometry(1.19, .194), panelTitle("Turntables"));
  boothTitle.position.set(3.47, 1.53, -4.8);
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

  const meterGlass = standard("#fcb773", { emissive: "#ff8e3e", emissiveIntensity: .48 });
  box(scene, black, [3.47, .958, -3.492], [1.16, .149, .12]);
  for (const x of [3.25, 3.69]) {
    box(scene, meterGlass, [x, .973, -3.425], [.292, .064, .015]);
    box(scene, walnut, [x - .034, .969, -3.414], [.132, .007, .006]).rotation.z = .13;
  }
  const receiverKnob = disk(scene, brass, [3.47, .951, -3.416], .036, .024);
  receiverKnob.rotation.x = Math.PI / 2;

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
  const rugMaterial = standard("#edcedb", {
    map: texture("assets/anime-rug.webp"),
    roughness: 1,
  });
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(3.30, 2.475), rugMaterial);
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(stops.chair.x + .34, .016, 1.83);
  scene.add(rug);
  for (const x of [-.53, .53]) {
    for (const z of [-.44, .44]) box(chair, walnut, [x, .13, z], [.095, .25, .095]);
    interact(cushion(chair, redVelvet, [x, .58, 0], [.195, .35, 1.03]), { type: "chair" });
  }
  cushion(chair, redVelvet, [0, .36, .04], [1.23, .29, 1.11]);
  interact(cushion(chair, pinkVelvet, [0, .525, -.07], [.89, .15, .83]), { type: "chair" });
  const back = cushion(chair, redVelvet, [0, .83, .44], [1.14, .66, .26]);
  back.rotation.x = -.14;
  interact(back, { type: "chair" });

  const tableX = 3.87;
  const tableZ = .42;
  disk(scene, black, [tableX, .029, tableZ], .225, .048);
  disk(scene, walnut, [tableX, .27, tableZ], .056, .48);
  disk(scene, cabinetWood, [tableX, .53, tableZ], .34, .054);
  const ceramic = standard("#ebccb7", { roughness: .55 });
  disk(scene, ceramic, [tableX -.055, .573, tableZ + .056], .094, .018);
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(.064, .047, .105, 28), ceramic);
  cup.position.set(tableX -.055, .629, tableZ + .056);
  scene.add(cup);
  disk(scene, standard("#824e4b"), [tableX -.055, .683, tableZ + .056], .048, .006);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(.030, .008, 8, 24), ceramic);
  handle.position.set(tableX + .011, .632, tableZ + .056);
  scene.add(handle);

  addPlant(scene, {
    pot: standard("#915c66"),
    soil: shadowWood,
    stem: standard("#667960"),
    leaf: standard("#527d78", { side: THREE.DoubleSide }),
    litLeaf: standard("#82a381", { side: THREE.DoubleSide }),
  }, 5.82, -2.15);

  const stand = [4.04, 2.34];
  disk(scene, brass, [stand[0], .04, stand[1]], .21, .06);
  disk(scene, brass, [stand[0], .89, stand[1]], .025, 1.69);
  const shade = new THREE.Mesh(
    new THREE.CylinderGeometry(.144, .29, .28, 48, 1, true),
    standard("#bc8059", { side: THREE.DoubleSide, emissive: "#9d4b2b", emissiveIntensity: .62 }),
  );
  shade.position.set(stand[0], 1.75, stand[1]);
  scene.add(shade);
  const lamp = new THREE.PointLight("#ffb77b", 11, 5.7, 2);
  lamp.position.set(stand[0], 1.57, stand[1]);
  scene.add(lamp);

  const ambient = new THREE.HemisphereLight("#bbc9fb", "#57405f", 1.32);
  scene.add(ambient);
  const fill = new THREE.DirectionalLight("#b0b1f1", .62);
  fill.position.set(-1.65, -.8, 5.2);
  scene.add(fill);
  const ceilingStrip = standard("#5d405a", { roughness: .67 });
  for (const x of [-4.1, 0, 4.1]) {
    box(scene, ceilingStrip, [x, 3.63, .2], [.14, .10, 9.4]);
  }
  const glowTexture = softLightTexture();
  const shadeMaterial = standard("#e6a16b", {
    side: THREE.DoubleSide,
    emissive: "#ff9a4f",
    emissiveIntensity: .39,
  });
  const bulbMaterial = new THREE.MeshBasicMaterial({ color: "#fff1be", toneMapped: false });
  for (const [x, color, intensity, aim] of [
    [-4.2, "#ffba85", 31, -3.2], [-.5, "#ffd1ae", 26, -.55], [3.55, "#fbb092", 24, 3.47],
  ]) {
    const fixture = new THREE.SpotLight(color, intensity, 9, .63, .79, 2);
    fixture.position.set(x, 3.27, -2.40);
    fixture.target.position.set(aim, 1.57, -4.65);
    scene.add(fixture, fixture.target);

    disk(scene, brass, [x, 3.51, -2.40], .014, .36);
    const lampShade = new THREE.Mesh(new THREE.CylinderGeometry(.087, .245, .175, 28, 1, true), shadeMaterial);
    lampShade.position.set(x, 3.25, -2.4);
    scene.add(lampShade);
    disk(scene, bulbMaterial, [x, 3.166, -2.4], .153, .018);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture, color, opacity: .38, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    halo.position.set(x, 3.16, -2.37);
    halo.scale.set(.84, .78, 1);
    scene.add(halo);
  }

  const readingLight = new THREE.Mesh(new THREE.PlaneGeometry(3.12, 2.62), new THREE.MeshBasicMaterial({
    map: glowTexture, color: "#ffc084", transparent: true, opacity: .27,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  readingLight.rotation.x = -Math.PI / 2;
  readingLight.position.set(3.47, .021, 1.91);
  scene.add(readingLight);
  const windowLight = new THREE.PointLight("#95bbff", 12, 6.2, 2);
  windowLight.position.set(3.87, 2.55, -3.96);
  const roseLight = new THREE.PointLight("#d580bf", 7, 5.3, 2);
  roseLight.position.set(5.18, 1.96, -4.48);
  scene.add(windowLight, roseLight);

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
      const name = record?.artist ?? null;
      if (deck.labelName === name) return;
      deck.labelName = name;
      deck.label.material.map = name ? printedSleeve(deck, name) : null;
      deck.label.material.color.set(name ? "#ffffff" : index ? "#bb819f" : "#bc8358");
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
