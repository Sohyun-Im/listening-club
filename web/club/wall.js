import { recordFor } from "./sleeve-catalog.js?v=stage-names";

const counts = new Intl.NumberFormat("en");
const neighborCount = 3;

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function letterFor(key) {
  const initial = String.fromCodePoint(key.codePointAt(0) ?? 35);
  if (/^[a-z]$/.test(initial)) return initial.toUpperCase();
  return /^\p{Letter}$/u.test(initial) ? "Other scripts" : "#";
}

function firstIndexByLetter(artists) {
  const byLetter = new Map();
  artists.forEach(({ key }, index) => {
    const letter = letterFor(key);
    if (!byLetter.has(letter)) byLetter.set(letter, index);
  });
  return [...byLetter].sort(([left], [right]) => left.localeCompare(right));
}

export function mountWall({ catalogue, searchKey, paintSleeve, openSleeve, markCues }) {
  const byId = (id) => document.getElementById(id);
  const shelf = byId("record-shelf");
  const stack = byId("flip-stack");
  const browse = byId("browse-rack");
  const title = byId("wall-title");
  const back = byId("wall-back");
  const search = byId("record-search");
  const jump = byId("jump-letter");
  const jumpControl = byId("jump-control");
  const message = byId("wall-message");
  const previous = byId("previous-sleeve");
  const next = byId("next-sleeve");

  const { collections, searchable, total, positions } = catalogue;

  let openBin = null;
  let searching = false;
  let browsing = [];
  let position = 0;
  let shownSlots = 0;
  let searchTimer;
  let touchStart;
  let cancelTap = false;

  function binButton(bin) {
    const button = makeElement("button", "record-bin");
    button.type = "button";
    button.dataset.bin = bin.id;
    const deck = makeElement("span", "bin-stack");
    deck.setAttribute("aria-hidden", "true");
    const lead = positions.get(bin.id) ?? bin.front;
    for (const layer of [2, 1, 0]) {
      const art = makeElement("span", `art bin-layer layer-${layer}`);
      const offset = (lead + layer) % bin.artists.length;
      paintSleeve(art, recordFor(bin.artists[offset]));
      deck.append(art);
    }
    const info = makeElement("span", "bin-plaque");
    info.append(makeElement("span", "bin-title", bin.title), makeElement("span", "bin-count", counts.format(bin.artists.length)));
    button.append(deck, info);
    button.addEventListener("click", () => {
      openBin = bin;
      refresh();
      title.focus({ preventScroll: true });
    });
    return button;
  }

  function shelfSlots() {
    return Number(getComputedStyle(shelf).getPropertyValue("--slots").trim()) || 7;
  }

  function paintBins() {
    shownSlots = shelfSlots();
    const rows = [];
    for (let start = 0; start < collections.length; start += shownSlots) {
      const row = makeElement("div", "shelf-row");
      row.append(...collections.slice(start, start + shownSlots).filter((bin) => bin.artists.length).map(binButton));
      rows.push(row);
    }
    shelf.replaceChildren(...rows);
  }

  function flipCard(artist, offset, index) {
    const record = recordFor(artist);
    const depth = Math.abs(offset);
    const card = makeElement("button", "record-card flip-card");
    card.type = "button";
    card.dataset.record = record.id;
    card.dataset.front = String(offset === 0);
    card.setAttribute("aria-label", offset === 0 ? `Open sleeve for ${artist.name}` : `Flip to ${artist.name}`);
    card.style.setProperty("--offset", offset);
    card.style.setProperty("--depth", depth);
    card.style.zIndex = String(10 - depth);

    const art = makeElement("span", "art");
    art.setAttribute("aria-hidden", "true");
    paintSleeve(art, record);
    const cues = makeElement("span", "card-cues");
    cues.setAttribute("aria-hidden", "true");
    card.append(art, cues);
    card.addEventListener("click", (event) => {
      if (cancelTap) return;
      if (offset) setPosition(index, event.detail === 0);
      else openSleeve(record);
    });
    return card;
  }

  function paintStack() {
    const artist = browsing[position];
    const first = Math.max(0, position - neighborCount);
    const cards = browsing.slice(first, position + neighborCount + 1).map((entry, offset) =>
      flipCard(entry, first + offset - position, first + offset));
    stack.replaceChildren(...cards);
    byId("flip-name").textContent = artist?.name ?? "";
    byId("flip-count").textContent = artist ? `${counts.format(position + 1)} / ${counts.format(browsing.length)}` : "";
    previous.setAttribute("aria-disabled", String(position <= 0));
    next.setAttribute("aria-disabled", String(position + 1 >= browsing.length));
    if (!jumpControl.hidden && artist) jump.value = letterFor(artist.key);
    markCues();
  }

  function setPosition(index, focusSleeve = false) {
    const target = Math.min(Math.max(0, index), browsing.length - 1);
    if (target === position || target < 0) return;
    position = target;
    if (openBin && !searching) positions.set(openBin.id, position);
    paintStack();
    if (focusSleeve) stack.querySelector('[data-front="true"]')?.focus({ preventScroll: true });
  }

  function findMatches(query) {
    const exact = [];
    const starting = [];
    const containing = [];
    for (const artist of searchable) {
      if (artist.key === query || artist.sourceKey === query) exact.push(artist);
      else if (artist.key.startsWith(query) || artist.sourceKey.startsWith(query)) starting.push(artist);
      else if (artist.key.includes(query) || artist.sourceKey.includes(query)) containing.push(artist);
    }
    return exact.concat(starting, containing);
  }

  function refresh() {
    clearTimeout(searchTimer);
    const query = searchKey(search.value);
    searching = Boolean(query);
    const overview = !openBin && !searching;
    shelf.hidden = !overview;
    back.hidden = overview;
    jumpControl.hidden = searching || !openBin || openBin.id === "club-picks";
    title.textContent = overview ? "Record Wall" : searching ? "Search results" : openBin.title;
    byId("wall-count").textContent = overview && total !== undefined ? `${counts.format(total)} WASABI artists` : "";

    if (overview) {
      browse.hidden = true;
      message.textContent = total === undefined ? "The WASABI index could not load." : "";
      message.hidden = total !== undefined;
      paintBins();
      return;
    }

    browsing = searching ? findMatches(query) : openBin.artists;
    position = searching ? 0 : positions.get(openBin.id) ?? openBin.front;
    message.textContent = "No sleeves found.";
    message.hidden = Boolean(browsing.length);
    browse.hidden = !browsing.length;
    if (!jumpControl.hidden) {
      jump.replaceChildren(...firstIndexByLetter(browsing).map(([letter, index]) => {
        const option = new Option(letter, letter);
        option.dataset.index = index;
        return option;
      }));
    }
    paintStack();
  }

  back.addEventListener("click", () => {
    const returnBin = openBin?.id;
    openBin = null;
    search.value = "";
    refresh();
    if (returnBin) shelf.querySelector(`[data-bin="${returnBin}"]`)?.focus({ preventScroll: true });
    else title.focus({ preventScroll: true });
  });
  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(refresh, 95);
  });
  jump.addEventListener("change", () => setPosition(Number(jump.selectedOptions[0].dataset.index)));
  previous.addEventListener("click", () => setPosition(position - 1));
  next.addEventListener("click", () => setPosition(position + 1));
  browse.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    setPosition(position + (event.key === "ArrowRight" ? 1 : -1), stack.contains(event.target));
  });
  stack.addEventListener("touchstart", (event) => {
    cancelTap = false;
    touchStart = event.touches.length === 1 ? event.changedTouches[0] : undefined;
  }, { passive: true });
  stack.addEventListener("touchend", (event) => {
    if (!touchStart) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - touchStart.clientX;
    const dy = touch.clientY - touchStart.clientY;
    touchStart = undefined;
    if (Math.abs(dx) < 36 || Math.abs(dx) < Math.abs(dy)) return;
    event.preventDefault();
    cancelTap = true;
    setPosition(position + (dx < 0 ? 1 : -1));
  });
  stack.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") cancelTap = false;
  });
  window.addEventListener("resize", () => {
    if (!shelf.hidden && shelfSlots() !== shownSlots) paintBins();
  });

  function openCollection(id) {
    openBin = collections.find((bin) => bin.id === id) ?? null;
    search.value = "";
    refresh();
    title.focus({ preventScroll: true });
  }

  refresh();
  return { openCollection, refresh };
}
