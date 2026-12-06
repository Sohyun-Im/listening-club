import { makeListeningScene, stops, THREE } from "./room-scene.js?v=cocktail-wall";
import { recordFor, sleeveColor } from "./sleeve-catalog.js?v=stage-names";

const eyeHeight = 1.67;
const sittingHeight = 1.17;
const walkingSpeed = 2.46;
const strideLength = .57;
const counts = new Intl.NumberFormat("en");
const walkKeys = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
const clamp = THREE.MathUtils.clamp;
const near = (position, target) => Math.hypot(position.x - target.x, position.z - target.z) < .85;

function getLookAngles(x, y, z, [targetX, targetY, targetZ]) {
  return [
    Math.atan2(x - targetX, z - targetZ),
    Math.atan2(targetY - y, Math.hypot(targetX - x, targetZ - z)),
  ];
}

function chairBlocks(x, z) {
  return Math.abs(x - stops.chair.x) < .72 && z > 1.87 && z < 2.98;
}

function walkingRoute(from, destination) {
  for (let sample = 1; sample < 12; sample++) {
    const t = sample / 12;
    const x = THREE.MathUtils.lerp(from.x, destination.x, t);
    const z = THREE.MathUtils.lerp(from.z, destination.z, t);
    if (chairBlocks(x, z)) {
      const side = stops.chair.x + (from.x < stops.chair.x ? -.91 : .91);
      return [{ x: side, z: from.z }, { x: side, z: destination.z }, destination];
    }
  }
  return [destination];
}

export function mountRoom({ viewport, catalogue, onBrowse, onBooth, onPlace, onSeat, onStand, onGesture, sound, availableDeck }) {
  const get = (id) => document.getElementById(id);
  const { camera, renderer, targets, racks, resize, render, updateDecks, updateRack } = makeListeningScene(viewport, catalogue);
  const canvas = renderer.domElement;
  const raycaster = new THREE.Raycaster();
  const keys = new Set();
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const controls = {
    rack: get("room-rack"),
    booth: get("room-booth"),
    chair: get("room-chair"),
    a: get("room-drop-a"),
    b: get("room-drop-b"),
    held: get("room-held"),
    status: get("room-status"),
    bins: get("room-bins"),
    binSelect: get("room-bin-select"),
    flip: get("room-bin-flip"),
    binName: get("room-bin-name"),
    binPosition: get("room-bin-position"),
    previous: get("room-bin-previous"),
    next: get("room-bin-next"),
    pick: get("room-bin-pick"),
  };
  controls.binSelect.replaceChildren(new Option("Choose a bin", ""),
    ...[...racks.values()].map(({ bin }) => new Option(bin.title, bin.id)));
  const position = new THREE.Vector3(.56, eyeHeight, 4.70);
  let [yaw, pitch] = getLookAngles(position.x, position.y, position.z, [-.09, 1.58, -4.43]);
  const held = [];
  const queued = [null, null];
  let seated = false;
  let hasSat = false;
  let seatMove;
  let walking;
  let activeRack;
  let glance;
  let active = false;
  let previousTime;
  let phase = 0;
  let bob = 0;
  let pointer;
  let lastControls = "";

  function inform(message) {
    controls.status.textContent = message;
  }

  function byRack() {
    return position.z < .15 && Math.abs(position.x - stops.rack.x) < 3.55;
  }

  function binPosition() {
    if (!activeRack) return 0;
    return catalogue.positions.get(activeRack.bin.id) ?? activeRack.bin.front;
  }

  function readyToFlip() {
    return !seated && !walking && activeRack && near(position, activeRack.destination);
  }

  function refreshControls() {
    const rackNear = byRack();
    const boothNear = near(position, stops.booth);
    const binReady = Boolean(readyToFlip());
    const at = binPosition();
    const carrying = held.length > 0;
    const readyToPlay = carrying || queued.some(Boolean);
    const pose = [rackNear, boothNear, Boolean(walking), held.length, readyToPlay, seated,
      Boolean(seatMove), activeRack?.bin.id, binReady, at].join();
    if (pose === lastControls) return;
    lastControls = pose;
    controls.rack.textContent = rackNear ? "Browse inspirations" : "Walk to the wall";
    controls.booth.textContent = boothNear ? "Open booth" : "Walk to turntables";
    controls.chair.textContent = seated ? "Stand up" : readyToPlay ? "Sit & listen" : "Sit in the chair";
    controls.rack.hidden = seated;
    controls.booth.hidden = seated || (carrying && boothNear);
    controls.chair.hidden = !(readyToPlay || seated || hasSat);
    controls.chair.disabled = Boolean(seatMove);
    controls.a.hidden = !(carrying && boothNear && !seated);
    controls.b.hidden = controls.a.hidden;
    controls.held.hidden = !carrying;
    for (const [index, sleeve] of [...controls.held.children].entries()) {
      const record = held[index];
      sleeve.hidden = !record;
      if (record) {
        sleeve.firstElementChild.textContent = record.title;
        sleeve.style.setProperty("--sleeve-color", sleeveColor(record.artist));
      }
    }
    controls.bins.hidden = !rackNear || seated || Boolean(walking);
    controls.binSelect.value = activeRack?.bin.id ?? "";
    controls.flip.hidden = !binReady;
    if (binReady) {
      const record = recordFor(activeRack.bin.artists[at]);
      controls.binName.textContent = record.artist;
      controls.binPosition.textContent = `${counts.format(at + 1)} / ${counts.format(activeRack.bin.artists.length)}`;
      controls.previous.disabled = at === 0;
      controls.next.disabled = at === activeRack.bin.artists.length - 1;
    }
  }

  function setBinPosition(index, audible = false) {
    if (!activeRack) return;
    const next = clamp(index, 0, activeRack.bin.artists.length - 1);
    if (next === binPosition()) return;
    catalogue.positions.set(activeRack.bin.id, next);
    updateRack();
    if (audible) sound("sleeve");
    refreshControls();
  }

  function visitBin(id, index) {
    const rack = racks.get(id);
    if (!rack || seated || seatMove) return;
    activeRack = rack;
    if (index !== undefined) setBinPosition(index);
    const look = () => { glance = { point: rack.destination.look, remaining: .72 }; };
    if (near(position, rack.destination) && !walking) {
      look();
      refreshControls();
    } else travel(rack.destination, look);
  }

  function pickFront() {
    if (readyToFlip()) pick(recordFor(activeRack.bin.artists[binPosition()]));
  }

  function pick(record) {
    if (held.length === 2) {
      inform("Put a sleeve down first");
      return;
    }
    if (held.some((sleeve) => sleeve.id === record.id)) {
      inform(`${record.title} is already in hand`);
      return;
    }
    held.push(record);
    inform(`${record.title} in hand`);
    refreshControls();
  }

  function settleRecord(index) {
    const record = held.shift();
    if (!record) return;
    onPlace(index, record);
    queued[index] = record;
    inform(`${record.title} on Deck ${index ? "B" : "A"}`);
    sound("sleeve");
    refreshControls();
  }

  function stand() {
    seated = false;
    onStand();
    seatMove = { seated: false, elapsed: 0, firstY: position.y, firstZ: position.z };
    inform("");
    refreshControls();
  }

  function sit() {
    if (seated || seatMove) return;
    if (held.length) {
      const first = availableDeck(held.length === 1 ? queued : undefined);
      settleRecord(first);
      if (held.length) settleRecord(1 - first);
    }
    seated = true;
    hasSat = true;
    seatMove = { seated: true, elapsed: 0, firstY: position.y, firstZ: position.z };
    refreshControls();
  }

  function travel(stop, arrived) {
    if (seatMove || seated) return;
    const destination = typeof stop === "string" ? stops[stop] : stop;
    glance = null;
    walking = { destination, reached: arrived, waypoints: walkingRoute(position, destination) };
    inform("");
    refreshControls();
  }

  function choose(action) {
    if (seated) return;
    if (action.type === "bin") {
      visitBin(action.id);
    } else if (action.type === "sleeve") {
      if (activeRack?.bin.id !== action.id || !readyToFlip()) visitBin(action.id, action.index);
      else if (action.index === binPosition()) pickFront();
      else setBinPosition(action.index, true);
    } else if (action.type === "deck") {
      const whenThere = held.length ? () => settleRecord(action.index) : onBooth;
      if (near(position, stops.booth)) whenThere();
      else travel("booth", whenThere);
    } else if (action.type === "chair") {
      if (near(position, stops.chair)) sit();
      else travel("chair", sit);
    } else if (byRack()) onBrowse(activeRack?.bin.id);
    else travel("rack", () => onBrowse(activeRack?.bin.id));
  }

  controls.rack.addEventListener("click", () => {
    onGesture();
    if (byRack()) onBrowse(activeRack?.bin.id);
    else {
      activeRack = null;
      travel("rack");
    }
  });
  controls.booth.addEventListener("click", () => {
    onGesture();
    if (near(position, stops.booth)) onBooth();
    else travel("booth");
  });
  controls.chair.addEventListener("click", () => {
    onGesture();
    if (seated) stand();
    else choose({ type: "chair" });
  });
  controls.a.addEventListener("click", () => { onGesture(); settleRecord(0); });
  controls.b.addEventListener("click", () => { onGesture(); settleRecord(1); });

  controls.binSelect.addEventListener("change", () => {
    onGesture();
    const id = controls.binSelect.value;
    if (id) visitBin(id);
    else {
      activeRack = null;
      travel("rack");
    }
  });
  controls.previous.addEventListener("click", () => { if (readyToFlip()) setBinPosition(binPosition() - 1, true); });
  controls.next.addEventListener("click", () => { if (readyToFlip()) setBinPosition(binPosition() + 1, true); });
  controls.pick.addEventListener("click", pickFront);

  function aim(look, delta) {
    const [targetYaw, targetPitch] = getLookAngles(position.x, position.y, position.z, look);
    const difference = Math.atan2(Math.sin(targetYaw - yaw), Math.cos(targetYaw - yaw));
    yaw += difference * Math.min(1, delta * 5.3);
    pitch = THREE.MathUtils.damp(pitch, targetPitch, 5, delta);
  }

  function moveToStop(delta) {
    const point = walking.waypoints[0];
    const dx = point.x - position.x;
    const dz = point.z - position.z;
    const distance = Math.hypot(dx, dz);
    if (distance > .035) {
      const meters = Math.min(walkingSpeed * delta, distance);
      position.x += dx * meters / distance;
      position.z += dz * meters / distance;
      if (walking.destination === stops.chair) aim(stops.chair.look, delta);
      else aim(walking.destination.look, delta);
      return meters;
    }
    walking.waypoints.shift();
    if (!walking.waypoints.length) {
      position.x = walking.destination.x;
      position.z = walking.destination.z;
      const finish = walking.reached;
      walking = null;
      finish?.();
    }
    return 0;
  }

  function moveFromKeys(delta) {
    const forward = Number(keys.has("KeyW") || keys.has("ArrowUp")) - Number(keys.has("KeyS") || keys.has("ArrowDown"));
    const side = Number(keys.has("KeyD")) - Number(keys.has("KeyA"));
    yaw += (Number(keys.has("ArrowLeft")) - Number(keys.has("ArrowRight"))) * delta * 1.52;
    if (!forward && !side) return 0;
    const scale = delta * walkingSpeed / Math.hypot(forward, side);
    const x = clamp(position.x + (Math.cos(yaw) * side - Math.sin(yaw) * forward) * scale, -5.93, 5.93);
    const z = clamp(position.z - (Math.sin(yaw) * side + Math.cos(yaw) * forward) * scale, -3.55, 4.99);
    const previousX = position.x;
    const previousZ = position.z;
    if (!chairBlocks(x, position.z)) position.x = x;
    if (!chairBlocks(position.x, z)) position.z = z;
    return Math.hypot(position.x - previousX, position.z - previousZ);
  }

  function moveChair(delta) {
    seatMove.elapsed += delta;
    const progress = Math.min(1, seatMove.elapsed / (reduceMotion ? .34 : .64));
    const ease = progress ** 2 * (3 - 2 * progress);
    position.y = THREE.MathUtils.lerp(seatMove.firstY, seated ? sittingHeight : eyeHeight, ease);
    position.z = THREE.MathUtils.lerp(seatMove.firstZ, seated ? 2.15 : stops.chair.z, ease);
    aim(stops.booth.look, delta);
    if (progress === 1) {
      const nowSeated = seatMove.seated;
      seatMove = null;
      if (nowSeated) {
        inform("");
        onSeat(queued[0]);
        queued.fill(null);
      }
    }
  }

  function frame(time) {
    const delta = previousTime === undefined ? 0 : Math.min((time - previousTime) / 1000, .05);
    previousTime = time;
    let traveled = 0;
    if (seatMove) moveChair(delta);
    else if (!seated) traveled = walking ? moveToStop(delta) : moveFromKeys(delta);
    if (glance && !walking && !seated) {
      aim(glance.point, delta);
      glance.remaining -= delta;
      if (glance.remaining <= 0) glance = null;
    }
    phase += traveled;
    bob = THREE.MathUtils.damp(bob, traveled && !reduceMotion ? Math.sin(phase * Math.PI / strideLength) * .033 : 0, 14, delta);
    camera.position.set(position.x, position.y + bob, position.z);
    camera.rotation.set(pitch, yaw, bob * .12, "YXZ");
    refreshControls();
    render(delta);
  }

  function hitAt(x, y) {
    camera.updateMatrixWorld();
    raycaster.setFromCamera(new THREE.Vector2(x, y), camera);
    return raycaster.intersectObjects(targets, false)[0]?.object.userData.action;
  }

  function actionAtPointer(event) {
    const bounds = canvas.getBoundingClientRect();
    return hitAt(((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      1 - ((event.clientY - bounds.top) / bounds.height) * 2);
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    onGesture();
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: 0 };
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = "grabbing";
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!pointer && event.pointerType === "mouse") {
      canvas.style.cursor = !seated && actionAtPointer(event) ? "pointer" : "grab";
      return;
    }
    if (event.pointerId !== pointer?.id || seatMove) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.moved += Math.hypot(dx, dy);
    if (pointer.moved < 5) return;
    walking = null;
    glance = null;
    yaw -= dx * .0043;
    pitch = clamp(pitch - dy * .0038, -.87, .77);
  });
  canvas.addEventListener("pointerup", (event) => {
    if (event.pointerId !== pointer?.id) return;
    const tap = pointer.moved < 7;
    pointer = null;
    const action = actionAtPointer(event);
    canvas.style.cursor = action && !seated ? "pointer" : "grab";
    if (tap && action) choose(action);
  });
  canvas.addEventListener("pointercancel", () => {
    pointer = null;
    canvas.style.cursor = "grab";
  });

  window.addEventListener("keydown", (event) => {
    if (!active || event.metaKey || event.ctrlKey || event.altKey || document.querySelector("dialog[open]")) return;
    if (event.target instanceof Element && event.target.closest("select, input, textarea")) return;
    if (controls.flip.contains(event.target) && readyToFlip() && ["ArrowLeft", "ArrowRight"].includes(event.code)) {
      event.preventDefault();
      setBinPosition(binPosition() + (event.code === "ArrowLeft" ? -1 : 1), true);
      return;
    }
    if (["Space", "Enter"].includes(event.code) && event.target !== canvas) return;
    if (!walkKeys.has(event.code) && !["KeyE", "Space", "Enter"].includes(event.code)) return;
    event.preventDefault();
    if (!event.repeat) onGesture();
    if (event.code === "KeyE" || event.code === "Space" || event.code === "Enter") {
      if (event.repeat || seatMove) return;
      if (seated) stand();
      else {
        const action = hitAt(0, 0);
        if (action) choose(action);
      }
    } else if (!seated && !seatMove) {
      walking = null;
      glance = null;
      keys.add(event.code);
    }
  });
  window.addEventListener("keyup", (event) => keys.delete(event.code));
  window.addEventListener("blur", () => keys.clear());
  window.addEventListener("resize", resize);

  function setActive(enabled) {
    if (active === enabled) return;
    active = enabled;
    previousTime = undefined;
    if (enabled) {
      updateRack();
      resize();
      renderer.setAnimationLoop(frame);
    } else {
      keys.clear();
      pointer = null;
      walking = null;
      glance = null;
      renderer.setAnimationLoop(null);
    }
    refreshControls();
  }

  return { setActive, pick, updateDecks };
}
