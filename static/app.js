// WOD Viewer client.
// - Reads the baked snapshot (data/wod.json), or /api/week when there is none.
// - Small screens show one day, picked from the day strip. Wide screens show
//   the whole week. CSS does the switching; both use the same markup.
// - Fitness and Performance are the only tracks. HYROX is left out. Anything else
//   the gym posts (holiday hours, closures, one-off events) shows as a note.
// - Track choices persist in localStorage.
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

const TRACK_NAMES = new Map([
  ["fitness", "Fitness"],
  ["performance", "Performance"],
]);
// Titles are typed by hand ("Firness", "Perrformance"), so a word counts as a
// track name when it is within this many single-letter edits of it.
const MAX_TYPO_EDITS = 2;

const ENABLED_KEY = "wod.enabledTracks.v1";

const SNAPSHOT_URL = "data/wod.json";
const LIVE_API = "api/week";

const loadedOn = isoDate(new Date());
let currentStart = mondayOf(new Date());
let selectedDay = weekdayIndex(new Date()); // 0 = Monday
let payload = null;
let snapshotPromise = null;
const enabledTracks = loadEnabledTracks();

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

function loadEnabledTracks() {
  const all = [...TRACK_NAMES.keys()];
  try {
    const saved = JSON.parse(localStorage.getItem(ENABLED_KEY));
    return new Set(saved ? all.filter((key) => saved.includes(key)) : all);
  } catch { return new Set(all); }
}

function saveEnabledTracks() {
  try {
    localStorage.setItem(ENABLED_KEY, JSON.stringify([...enabledTracks]));
  } catch {}
}

// Levenshtein distance between two words.
function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return row[b.length];
}

// "Fitness + Perforamance" -> ["fitness", "performance"]; "HYROX" -> []
function tracksIn(title) {
  const words = String(title || "").toLowerCase().match(/[a-z]+/g) || [];
  return [...TRACK_NAMES.keys()].filter((key) =>
    words.some((word) => editDistance(word, key) <= MAX_TYPO_EDITS));
}

// HYROX posts stay hidden unless they change the class schedule.
function isNote(workout) {
  if (tracksIn(workout.title).length) return false;
  const words = String(workout.title || "").toLowerCase().match(/[a-z]+/g) || [];
  return !words.some((word) => editDistance(word, "hyrox") <= 1) ||
    /\b(class(es)?|closed|cancel)/i.test(`${workout.title} ${workout.description}`);
}

function isVisible(workout) {
  return tracksIn(workout.title).some((key) => enabledTracks.has(key));
}

// ---------- workout text ----------

function workoutTitle(workout) {
  return tracksIn(workout.title).map((key) => TRACK_NAMES.get(key)).join(" + ") ||
    (workout.title || "").trim() || "Note";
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
    const workouts = [
      ...day.workouts.filter(isNote),
      ...day.workouts.filter(isVisible),
    ];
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

function wireTracks() {
  for (const input of tracksEl.querySelectorAll("input")) {
    input.checked = enabledTracks.has(input.value);
    input.addEventListener("change", () => {
      if (input.checked) enabledTracks.add(input.value);
      else enabledTracks.delete(input.value);
      saveEnabledTracks();
      if (payload) renderWeek();
    });
  }
}

function renderWorkout(workout, day) {
  const item = el("section", "workout");

  const head = el("div", "workout-head");
  const title = el("h3");
  // Each track name gets its own marker color.
  tracksIn(workout.title).forEach((key, i) => {
    if (i) title.append(" + ");
    title.append(el("span", `t-${key}`, TRACK_NAMES.get(key)));
  });
  const copyBtn = el("button", "text-btn", "Copy");
  copyBtn.type = "button";
  copyBtn.setAttribute("aria-label", `Copy ${workoutTitle(workout)}, ${day.weekdayFull}`);
  wireCopy(copyBtn, () => workoutForCopy(workout, day));
  head.append(title, copyBtn);
  item.append(head, ...renderText(workout));
  return item;
}

function renderNote(note) {
  const item = el("section", "note");
  item.append(el("h3", "", workoutTitle(note)), ...renderText(note));
  return item;
}

function renderText(workout) {
  return workoutText(workout).split("\n\n").map((block) => {
    const part = el("div", "part");
    for (const line of block.split("\n")) {
      part.append(el("div", PART_HEADING.test(line) ? "line lead" : "line", line));
    }
    return part;
  });
}

function dayFailed(day) {
  return (payload.errors || []).some((e) => e.startsWith(`${day.dateInt}:`));
}

function emptyDayText(day) {
  if (dayFailed(day)) return "Didn\u2019t load. Try again later.";
  if (!day.workouts.length) return "No workout posted.";
  const hidden = day.workouts
    .filter((w) => tracksIn(w.title).length)
    .map(workoutTitle);
  if (!hidden.length) return "No Fitness or Performance posted.";
  return `Only ${hidden.join(" and ")} posted.`;
}

function renderDay(day, index) {
  const isToday = day.date === loadedOn;
  const dayNumber = String(Number(day.date.slice(8)));
  const label = isToday ? "Today" : day.weekday;
  const workouts = day.workouts.filter(isVisible);
  const notes = day.workouts.filter(isNote);
  // A day with only a note needs no "nothing posted" line.
  const noteOnly = notes.length > 0 && day.workouts.every((w) => !tracksIn(w.title).length);

  const card = el("article", "day");
  card.classList.toggle("today", isToday);
  card.append(el("h2", "", `${label} ${dayNumber}`));
  card.append(...notes.map(renderNote));
  if (workouts.length) card.append(...workouts.map((w) => renderWorkout(w, day)));
  else if (!noteOnly) card.append(el("p", "empty", emptyDayText(day)));

  const btn = el("button", "day-btn");
  btn.type = "button";
  btn.classList.toggle("none", workouts.length + notes.length === 0);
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
  copyWeekBtn.hidden = !all.some((w) => isVisible(w) || isNote(w));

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
wireTracks();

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
