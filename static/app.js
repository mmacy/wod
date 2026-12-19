// WOD Viewer client.
// - Reads the baked snapshot (data/wod.json), or /api/week when there is none.
// - Small screens show one day, picked from the day strip. Wide screens show
//   the whole week. CSS does the switching; both use the same markup.
// - Track choices persist in localStorage (HYROX is off by default).
// - Keyboard: left and right arrows change weeks, t returns to today.

const weekEl = document.getElementById("week");
const daysEl = document.getElementById("days");
const tracksEl = document.getElementById("tracks");
const weekRangeEl = document.getElementById("weekRange");
const updatedEl = document.getElementById("updated");
const statusEl = document.getElementById("status");
const prevBtn = document.getElementById("prev");
const nextBtn = document.getElementById("next");
const todayBtn = document.getElementById("today");
const copyWeekBtn = document.getElementById("copyWeek");

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

// Known tracks in display order. Others are appended alphabetically.
const TRACK_NAMES = new Map([
  ["fitness", "Fitness"],
  ["performance", "Performance"],
  ["hyrox", "HYROX"],
]);
// Tracks that are off the first time we see them.
const DEFAULT_OFF_TRACKS = new Set(["hyrox"]);

// Gym-side typos that would otherwise show up as separate tracks.
const TRACK_ALIASES = new Map([
  ["perforamance", "performance"],
  ["perfomance",   "performance"],
  ["preformance",  "performance"],
  ["fitnes",       "fitness"],
]);

const ENABLED_KEY = "wod.enabledTracks.v1";
const KNOWN_KEY = "wod.knownTracks.v1";

const SNAPSHOT_URL = "data/wod.json";
const LIVE_API = "api/week";

const loadedOn = isoDate(new Date());
let currentStart = mondayOf(new Date());
let selectedDay = weekdayIndex(new Date()); // 0 = Monday
let payload = null;
let snapshotPromise = null;
const trackLabels = new Map(TRACK_NAMES);
const knownTracks = loadSet(KNOWN_KEY);
const enabledTracks = loadSet(ENABLED_KEY);

// ---------- dates ----------

function weekdayIndex(d) {
  return (d.getDay() + 6) % 7;
}

function addDays(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

function mondayOf(d) {
  return addDays(d, -weekdayIndex(d));
}

function isoDate(d) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function formatRange(start) {
  const end = addDays(start, 6);
  const endMonth =
    start.getMonth() === end.getMonth() ? "" : `${MONTHS[end.getMonth()]} `;
  return `${MONTHS[start.getMonth()]} ${start.getDate()} to ${endMonth}${end.getDate()}`;
}

function formatStamp(iso) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

// ---------- tracks ----------

function loadSet(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key)) || []);
  } catch { return new Set(); }
}

function saveSet(key, set) {
  try { localStorage.setItem(key, JSON.stringify([...set])); } catch {}
}

// "Fitness + Performance" -> [{ key: "fitness", ... }, { key: "performance", ... }]
function tracksIn(title) {
  return String(title || "")
    .split(/\s*[+&/,]\s*|\s+and\s+/i)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((label) => {
      const raw = label.toLowerCase();
      return { key: TRACK_ALIASES.get(raw) || raw, label };
    });
}

function trackClass(key) {
  return TRACK_NAMES.has(key) ? `t-${key}` : "t-other";
}

function rememberTracks() {
  for (const day of payload.days) {
    for (const w of day.workouts) {
      for (const { key, label } of tracksIn(w.title)) {
        if (!trackLabels.has(key)) trackLabels.set(key, label);
        if (knownTracks.has(key)) continue;
        knownTracks.add(key);
        if (!DEFAULT_OFF_TRACKS.has(key)) enabledTracks.add(key);
      }
    }
  }
  saveSet(KNOWN_KEY, knownTracks);
  saveSet(ENABLED_KEY, enabledTracks);
}

function isVisible(workout) {
  const tracks = tracksIn(workout.title);
  return tracks.length === 0 || tracks.some((t) => enabledTracks.has(t.key));
}

// ---------- workout text ----------

// Corrects known track typos; any other title is shown as the gym wrote it.
function workoutTitle(workout) {
  const tracks = tracksIn(workout.title);
  return tracks.length && tracks.every((t) => TRACK_NAMES.has(t.key))
    ? tracks.map((t) => TRACK_NAMES.get(t.key)).join(" + ")
    : workout.title || "Workout";
}

// Tidies stray spaces, tabs, and repeated blank lines. Words are untouched.
function workoutText(workout) {
  return (workout.description || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Matches part headings as the gym types them: "A. ", "A.Every", "B, 10", "B 18".
const PART_HEADING = /^[A-H](?:[.,]\s*\S|\s\d)/;

// ---------- copy ----------

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Non-secure contexts (such as the dev server over a LAN) lack the API.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.readOnly = true;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    ta.remove();
    return ok;
  }
}

function wireCopy(btn, getText) {
  const label = btn.textContent;
  let timer = null;
  btn.addEventListener("click", async () => {
    const result = (await copyText(getText())) ? "Copied" : "Couldn\u2019t copy";
    btn.textContent = result;
    statusEl.textContent = result;
    clearTimeout(timer);
    timer = setTimeout(() => {
      btn.textContent = label;
      statusEl.textContent = "";
    }, 1500);
  });
}

function workoutForCopy(workout, day) {
  return `${workoutTitle(workout)}, ${day.weekdayFull}, ${day.monthDay}\n\n${workoutText(workout)}\n`;
}

function weekForCopy() {
  const year = addDays(currentStart, 6).getFullYear();
  const lines = [
    `# Emerald City Athletics, Ballinger Village: ${formatRange(currentStart)}, ${year}`,
  ];
  for (const day of payload.days) {
    const workouts = day.workouts.filter(isVisible);
    if (!workouts.length) continue;
    lines.push("", `## ${day.weekdayFull}, ${day.monthDay}`);
    for (const w of workouts) {
      lines.push("", `### ${workoutTitle(w)}`, "", workoutText(w));
    }
  }
  return lines.join("\n") + "\n";
}

// ---------- rendering ----------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderTracks() {
  const order = [...TRACK_NAMES.keys()];
  const rank = (key) => (order.includes(key) ? order.indexOf(key) : order.length);
  const keys = [...knownTracks].sort(
    (a, b) => rank(a) - rank(b) || a.localeCompare(b),
  );
  tracksEl.replaceChildren(...keys.map((key) => {
    const label = el("label", `track ${trackClass(key)}`);
    const input = el("input");
    input.type = "checkbox";
    input.checked = enabledTracks.has(key);
    input.addEventListener("change", () => {
      if (input.checked) enabledTracks.add(key);
      else enabledTracks.delete(key);
      saveSet(ENABLED_KEY, enabledTracks);
      if (payload) renderWeek();
    });
    label.append(input, trackLabels.get(key) || key);
    return label;
  }));
}

function renderWorkout(workout, day) {
  const item = el("section", "workout");

  const head = el("div", "workout-head");
  const title = el("h3");
  const name = workoutTitle(workout);
  // Each track name gets its own marker color.
  for (const part of name.split(/( \+ )/)) {
    if (part === " + ") title.append(part);
    else title.append(el("span", trackClass(part.toLowerCase()), part));
  }
  const copyBtn = el("button", "text-btn", "Copy");
  copyBtn.type = "button";
  copyBtn.setAttribute("aria-label", `Copy ${name}, ${day.weekdayFull}`);
  wireCopy(copyBtn, () => workoutForCopy(workout, day));
  head.append(title, copyBtn);
  item.append(head);

  for (const block of workoutText(workout).split("\n\n")) {
    const part = el("div", "part");
    for (const line of block.split("\n")) {
      part.append(el("div", PART_HEADING.test(line) ? "line lead" : "line", line));
    }
    item.append(part);
  }
  return item;
}

function dayFailed(day) {
  return (payload.errors || []).some((e) => e.startsWith(`${day.dateInt}:`));
}

function emptyDayText(day) {
  if (dayFailed(day)) return "Didn\u2019t load. Try again later.";
  if (!day.workouts.length) return "No workout posted.";
  return `Only ${day.workouts.map(workoutTitle).join(" and ")} posted.`;
}

function renderDay(day, index) {
  const isToday = day.date === loadedOn;
  const dayNumber = String(Number(day.date.slice(8)));
  const label = isToday ? "Today" : day.weekday;
  const workouts = day.workouts.filter(isVisible);

  const card = el("article", "day");
  card.classList.toggle("today", isToday);
  card.append(el("h2", "", `${label} ${dayNumber}`));
  if (workouts.length) card.append(...workouts.map((w) => renderWorkout(w, day)));
  else card.append(el("p", "empty", emptyDayText(day)));

  const btn = el("button", "day-btn");
  btn.type = "button";
  btn.classList.toggle("none", workouts.length === 0);
  btn.setAttribute("aria-label", `${day.weekdayFull}, ${day.monthDay}`);
  if (isToday) btn.setAttribute("aria-current", "date");
  btn.append(el("span", "", label), el("b", "", dayNumber));
  btn.addEventListener("click", () => {
    selectedDay = index;
    showSelectedDay();
    // The strip is sticky, so return to the top of the newly shown day.
    window.scrollTo(0, Math.min(window.scrollY, weekEl.offsetTop - daysEl.offsetHeight));
  });
  return { card, btn };
}

function showSelectedDay() {
  [...daysEl.children].forEach((btn, i) => {
    btn.setAttribute("aria-pressed", String(i === selectedDay));
  });
  weekEl.querySelectorAll(".day").forEach((card, i) => {
    card.classList.toggle("selected", i === selectedDay);
  });
  todayBtn.hidden = isoDate(addDays(currentStart, selectedDay)) === loadedOn;
}

function showMessage(text) {
  weekEl.replaceChildren(el("p", "message", text));
}

function renderWeek() {
  weekEl.setAttribute("aria-busy", "false");
  const rendered = payload.days.map(renderDay);
  daysEl.hidden = rendered.length === 0;
  daysEl.replaceChildren(...rendered.map((r) => r.btn));

  const all = payload.days.flatMap((d) => d.workouts);
  const failed = (payload.errors || []).length > 0;
  copyWeekBtn.hidden = !all.some(isVisible);

  if (payload.days.length === 0) showMessage("Workouts didn\u2019t load. Try again later.");
  else if (!all.length && !failed) showMessage("No workouts posted for this week.");
  else if (all.length && !enabledTracks.size) showMessage("Select a track to see workouts.");
  else weekEl.replaceChildren(...rendered.map((r) => r.card));
  showSelectedDay();
}

function showError(text) {
  payload = null;
  weekEl.setAttribute("aria-busy", "false");
  daysEl.hidden = true;
  copyWeekBtn.hidden = true;
  showMessage(text);
}

// ---------- data ----------

function getSnapshot() {
  snapshotPromise ||= (async () => {
    try {
      const res = await fetch(SNAPSHOT_URL, { cache: "no-cache" });
      const type = res.headers.get("content-type") || "";
      if (!res.ok || !type.toLowerCase().includes("application/json")) return null;
      return await res.json();
    } catch {
      return null;
    }
  })();
  return snapshotPromise;
}

async function fetchWeek(key) {
  const res = await fetch(`${LIVE_API}?start=${key.replaceAll("-", "")}`, {
    headers: { Accept: "application/json" },
  });
  const body = await res.json();
  if (!res.ok || body.error) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

async function loadWeek() {
  const start = currentStart;
  const key = isoDate(start);
  weekRangeEl.textContent = formatRange(start);
  todayBtn.hidden = isoDate(addDays(start, selectedDay)) === loadedOn;
  weekEl.setAttribute("aria-busy", "true");

  const snapshot = await getSnapshot();
  if (start !== currentStart) return; // the user has moved on
  let loaded;
  if (snapshot && snapshot.weeks) {
    const keys = Object.keys(snapshot.weeks);
    prevBtn.disabled = !keys.some((k) => k < key);
    nextBtn.disabled = !keys.some((k) => k > key);
    loaded = snapshot.weeks[key];
    updatedEl.textContent = `Updated ${formatStamp(snapshot.generatedAt)}`;
    if (!loaded) {
      showError("No workouts available for this week.");
      return;
    }
  } else {
    showError("Loading");
    weekEl.setAttribute("aria-busy", "true");
    try {
      loaded = await fetchWeek(key);
    } catch (err) {
      console.error(err);
      if (start === currentStart) showError("Workouts didn\u2019t load. Try again later.");
      return;
    }
    if (start !== currentStart) return;
    updatedEl.textContent = `Updated ${formatStamp(loaded.fetchedAt)}`;
  }

  payload = loaded;
  rememberTracks();
  renderTracks();
  renderWeek();
}

// ---------- navigation ----------

function changeWeek(weeks) {
  currentStart = addDays(currentStart, weeks * 7);
  loadWeek();
}

function goToday() {
  currentStart = mondayOf(new Date());
  selectedDay = weekdayIndex(new Date());
  loadWeek();
}

prevBtn.addEventListener("click", () => changeWeek(-1));
nextBtn.addEventListener("click", () => changeWeek(1));
todayBtn.addEventListener("click", goToday);
wireCopy(copyWeekBtn, weekForCopy);

document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "ArrowLeft" && !prevBtn.disabled) changeWeek(-1);
  if (e.key === "ArrowRight" && !nextBtn.disabled) changeWeek(1);
  if (e.key.toLowerCase() === "t") goToday();
});

// A tab left open overnight would otherwise keep showing yesterday.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && isoDate(new Date()) !== loadedOn) location.reload();
});

loadWeek();
