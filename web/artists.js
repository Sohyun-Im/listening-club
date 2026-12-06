const find = (id) => document.getElementById(id);
const search = find("search");
const index = find("index");
const list = find("artists");
const pageSize = 120;
let artists = [];
let matching = [];
let letter = "All";
let page = 0;

function normalize(text) {
  return text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "");
}
function draw() {
  const start = page * pageSize;
  const names = matching.slice(start, start + pageSize).map(({ name }) => {
    const item = document.createElement("li");
    item.textContent = name;
    return item;
  });
  list.replaceChildren(...names);
  const count = matching.length;
  find("count").textContent = count ? `${count.toLocaleString()} ${count === 1 ? "artist" : "artists"}` : "No matching artists";
  find("previous").disabled = !page;
  find("next").disabled = start + pageSize >= count;
  find("page").textContent = count > pageSize ? `${page + 1} of ${Math.ceil(count / pageSize)}` : "";
}
function filter() {
  const query = normalize(search.value.trim());
  matching = artists.filter((artist) => (letter === "All" || artist.letter === letter) && artist.key.includes(query));
  page = 0;
  draw();
}
function pickLetter(next) {
  letter = next;
  for (const item of index.children) item.setAttribute("aria-pressed", item.textContent === letter);
  filter();
}
for (const title of ["All", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", "#"]) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = title;
  if (title === "#") button.setAttribute("aria-label", "Numbers and other scripts");
  button.setAttribute("aria-pressed", title === letter);
  button.addEventListener("click", () => pickLetter(title));
  index.append(button);
}
search.addEventListener("input", () => pickLetter("All"));
find("previous").addEventListener("click", () => { page--; draw(); list.scrollIntoView(); });
find("next").addEventListener("click", () => { page++; draw(); list.scrollIntoView(); });

try {
  const response = await fetch("/artists.json");
  if (!response.ok) throw new Error("Catalog unavailable");
  artists = (await response.json()).map((name) => {
    const key = normalize(name);
    return { name, key, letter: /^[a-z]/.test(key) ? key[0].toUpperCase() : "#" };
  });
  filter();
} catch {
  find("count").textContent = "Couldn’t load the WASABI catalog.";
}
