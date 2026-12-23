const ROUNDS = 5;
const MAX_PTS = 5000;
const YEAR_MIN = 1400;
const YEAR_MAX = 2000;
const BEST_KEY = "artguessr-best";

const $ = (id) => document.getElementById(id);

const state = {
  queue: [],      // artworks chosen for this game
  round: 0,
  results: [],
  guess: null,    // L.LatLng
  imageCache: new Map(),
};

// ---------- Scoring ----------

function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Full marks within 25 km, then exponential falloff (~1,400 pts at 1,000 km).
function locationScore(km) {
  if (km <= 25) return MAX_PTS;
  return Math.round(MAX_PTS * Math.exp(-(km - 25) / 800));
}

// Full marks for the exact year, ~2,800 at 20 years off, ~280 at 100 years off.
function yearScore(diff) {
  return Math.round(MAX_PTS * Math.exp(-diff / 35));
}

// ---------- Images (fetched from Wikipedia) ----------

async function fetchImageUrl(art) {
  if (state.imageCache.has(art.wiki)) return state.imageCache.get(art.wiki);
  const url = "https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*" +
    "&redirects=1&prop=pageimages&piprop=thumbnail&pithumbsize=1600&titles=" +
    encodeURIComponent(art.wiki);
  const promise = fetch(url)
    .then((r) => r.json())
    .then((data) => {
      const page = Object.values(data.query.pages)[0];
      if (!page.thumbnail) throw new Error("No image for " + art.wiki);
      return page.thumbnail.source;
    });
  state.imageCache.set(art.wiki, promise);
  promise.catch(() => state.imageCache.delete(art.wiki));
  return promise;
}

function preload(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(src);
    img.onerror = reject;
    img.src = src;
  });
}

// ---------- Maps ----------

const TILE_URL = "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png";
const TILE_OPTS = {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a>',
  subdomains: "abcd",
  maxZoom: 18,
};

const pinIcon = (kind) => L.divIcon({ className: "", html: `<div class="pin ${kind}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });

let guessMap, guessMarker, resultMap, resultLayer;

function initMaps() {
  guessMap = L.map("map", { worldCopyJump: true, minZoom: 1 }).setView([30, 10], 2);
  L.tileLayer(TILE_URL, TILE_OPTS).addTo(guessMap);
  guessMap.on("click", (e) => {
    state.guess = e.latlng.wrap();
    if (guessMarker) guessMarker.setLatLng(e.latlng);
    else guessMarker = L.marker(e.latlng, { icon: pinIcon("guess") }).addTo(guessMap);
    updateGuessButton();
  });

  resultMap = L.map("result-map", { worldCopyJump: true, minZoom: 1 }).setView([30, 10], 2);
  L.tileLayer(TILE_URL, TILE_OPTS).addTo(resultMap);
  resultLayer = L.layerGroup().addTo(resultMap);
}

// ---------- Screens ----------

// Guessing needs both a pin on the map and a loaded artwork.
function artReady() {
  return $("art-img").classList.contains("ready");
}

function updateGuessButton() {
  const btn = $("btn-guess");
  btn.disabled = !(state.guess && artReady());
  btn.textContent = !artReady() ? "Loading artwork…" : state.guess ? "Guess" : "Place a pin on the map";
}

function show(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("active", s.id === id));
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function startGame() {
  // Keep the whole shuffled deck so a failed image can be swapped for a spare.
  state.queue = shuffle(ARTWORKS);
  state.round = 0;
  state.results = [];
  $("total-score").textContent = "0";
  show("screen-game");
  guessMap.invalidateSize();
  loadRound();
}

async function loadRound() {
  state.guess = null;
  if (guessMarker) { guessMarker.remove(); guessMarker = null; }
  guessMap.setView([30, 10], 2);
  setYear(1700);

  $("round-num").textContent = `${state.round + 1}/${ROUNDS}`;

  const img = $("art-img");
  img.classList.remove("ready");
  updateGuessButton();
  $("art-loading").hidden = false;
  $("art-loading").textContent = "Fetching artwork…";

  // Try the current artwork; on failure, drop it and pull a spare from the deck.
  while (state.queue.length > state.round) {
    const art = state.queue[state.round];
    try {
      const src = await preload(await fetchImageUrl(art));
      img.src = src;
      img.classList.add("ready");
      $("art-loading").hidden = true;
      updateGuessButton();
      prefetchNext();
      return;
    } catch (err) {
      console.warn(err);
      state.queue.splice(state.round, 1);
      await new Promise((r) => setTimeout(r, 600)); // don't hammer the API on failure
    }
  }
  $("art-loading").textContent = "Couldn't load artwork images. Check your internet connection.";
}

function prefetchNext() {
  const next = state.queue[state.round + 1];
  if (next && state.round + 1 < ROUNDS) fetchImageUrl(next).then(preload).catch(() => {});
}

function setYear(y) {
  y = Math.max(YEAR_MIN, Math.min(YEAR_MAX, Math.round(y)));
  $("year-slider").value = y;
  $("year-input").value = y;
  return y;
}

function submitGuess() {
  if (!state.guess || !artReady()) return;
  const art = state.queue[state.round];
  const guessYear = setYear(Number($("year-input").value) || 1700);
  const km = haversineKm(state.guess, art);
  const yDiff = Math.abs(guessYear - art.year);
  const loc = locationScore(km);
  const yr = yearScore(yDiff);
  state.results.push({ art, km, yDiff, guessYear, loc, yr });

  const total = state.results.reduce((s, r) => s + r.loc + r.yr, 0);
  $("total-score").textContent = total.toLocaleString();

  renderResult(state.results[state.results.length - 1], state.guess);
}

function renderResult(r, guess) {
  const { art } = r;
  show("screen-result");

  $("result-img").src = $("art-img").src;
  $("res-title").textContent = art.title;
  $("res-artist").textContent = art.artist;
  $("res-meta").textContent = `${art.yearLabel || art.year} · ${art.place}`;

  $("res-dist").textContent = r.km < 1 ? "Spot on!" : `${Math.round(r.km).toLocaleString()} km away`;
  $("res-year").textContent = r.yDiff === 0
    ? `${r.guessYear} — exact!`
    : `${r.guessYear} (${r.yDiff} year${r.yDiff === 1 ? "" : "s"} ${r.guessYear < art.year ? "early" : "late"})`;
  $("res-loc-score").textContent = `${r.loc.toLocaleString()} pts`;
  $("res-year-score").textContent = `${r.yr.toLocaleString()} pts`;
  $("res-round").textContent = (r.loc + r.yr).toLocaleString();

  const bars = [["bar-loc", r.loc], ["bar-year", r.yr]];
  bars.forEach(([id]) => ($(id).style.width = "0"));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    bars.forEach(([id, pts]) => ($(id).style.width = `${(pts / MAX_PTS) * 100}%`));
  }));

  $("btn-next").textContent = state.round + 1 >= ROUNDS ? "See final score" : "Next round";

  // Draw guess, answer and the line between them.
  resultMap.invalidateSize();
  resultLayer.clearLayers();
  const answer = L.latLng(art.lat, art.lng);
  // Shift the guess by ±360° if that makes the line shorter (crossing the antimeridian).
  let g = L.latLng(guess.lat, guess.lng);
  if (g.lng - answer.lng > 180) g = L.latLng(g.lat, g.lng - 360);
  else if (answer.lng - g.lng > 180) g = L.latLng(g.lat, g.lng + 360);

  L.polyline([g, answer], { color: "#1a1408", weight: 2, dashArray: "6 6" }).addTo(resultLayer);
  L.marker(g, { icon: pinIcon("guess") }).bindTooltip("Your guess").addTo(resultLayer);
  L.marker(answer, { icon: pinIcon("answer") }).bindTooltip(art.place, { permanent: true, direction: "top", offset: [0, -10] }).addTo(resultLayer);
  resultMap.fitBounds(L.latLngBounds([g, answer]), { padding: [60, 60], maxZoom: 8 });
}

function nextRound() {
  state.round++;
  if (state.round >= ROUNDS) return showFinal();
  show("screen-game");
  guessMap.invalidateSize();
  loadRound();
}

function showFinal() {
  const total = state.results.reduce((s, r) => s + r.loc + r.yr, 0);
  show("screen-final");
  $("final-score").textContent = `${total.toLocaleString()}`;

  const pct = total / (ROUNDS * MAX_PTS * 2);
  const rank =
    pct >= 0.9 ? "Curator-level genius 🖼️" :
    pct >= 0.75 ? "Art historian" :
    pct >= 0.55 ? "Seasoned gallery-goer" :
    pct >= 0.35 ? "Weekend museum visitor" :
    "Gift-shop browser — try again!";

  let best = 0;
  try { best = Number(localStorage.getItem(BEST_KEY)) || 0; } catch {}
  const isBest = total > best;
  if (isBest) { try { localStorage.setItem(BEST_KEY, String(total)); } catch {} }
  $("final-rank").textContent = `${rank} · out of ${(ROUNDS * MAX_PTS * 2).toLocaleString()}` + (isBest ? " · New personal best!" : "");

  $("breakdown-body").innerHTML = "";
  for (const r of state.results) {
    const tr = document.createElement("tr");
    const cells = [
      [r.art.title, `${r.art.artist}, ${r.art.yearLabel || r.art.year}`],
      [r.loc.toLocaleString(), `${Math.round(r.km).toLocaleString()} km`],
      [r.yr.toLocaleString(), `${r.yDiff} yr${r.yDiff === 1 ? "" : "s"} off`],
      [(r.loc + r.yr).toLocaleString(), ""],
    ];
    for (const [main, sub] of cells) {
      const td = document.createElement("td");
      td.textContent = main;
      if (sub) { const s = document.createElement("small"); s.textContent = sub; td.appendChild(s); }
      tr.appendChild(td);
    }
    $("breakdown-body").appendChild(tr);
  }
}

function showBest() {
  let best = 0;
  try { best = Number(localStorage.getItem(BEST_KEY)) || 0; } catch {}
  $("best-score").textContent = best ? `Personal best: ${best.toLocaleString()}` : "";
}

// ---------- Wiring ----------

function openLightbox() {
  if (!$("art-img").classList.contains("ready")) return;
  $("lightbox-img").src = $("art-img").src;
  $("lightbox").hidden = false;
}

document.addEventListener("DOMContentLoaded", () => {
  initMaps();
  showBest();

  $("btn-start").addEventListener("click", startGame);
  $("btn-guess").addEventListener("click", submitGuess);
  $("btn-next").addEventListener("click", nextRound);
  $("btn-again").addEventListener("click", () => { showBest(); startGame(); });

  $("year-slider").addEventListener("input", (e) => ($("year-input").value = e.target.value));
  $("year-input").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    if (v >= YEAR_MIN && v <= YEAR_MAX) $("year-slider").value = v;
  });
  $("year-input").addEventListener("change", (e) => setYear(Number(e.target.value) || 1700));

  $("art-img").addEventListener("click", openLightbox);
  $("btn-zoom").addEventListener("click", openLightbox);
  $("lightbox").addEventListener("click", () => ($("lightbox").hidden = true));

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") $("lightbox").hidden = true;
    if (e.key === "Enter" && e.target.tagName !== "BUTTON") {
      if ($("screen-game").classList.contains("active")) submitGuess();
      else if ($("screen-result").classList.contains("active")) nextRound();
    }
  });
});
