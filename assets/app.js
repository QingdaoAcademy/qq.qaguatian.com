"use strict";

const PAGE_SIZE = 24;
const INDEX_URL = "./data/moments-index.json?v=10";
const SEARCH_URL = "./data/search-index.json?v=10";

const state = {
  moments: [],
  byId: new Map(),
  monthCounts: new Map(),
  order: "desc",
  month: "all",
  query: "",
  terms: [],
  visibleCount: PAGE_SIZE,
  results: null, // cached list for the current filters
  searchIndex: null, // Map id -> [ocr text per image]
  searchLoading: null,
  lightbox: { moment: null, index: 0, textOpen: false, opener: null },
};

const $ = (selector) => document.querySelector(selector);
const el = {
  archive: $("#archive"),
  archiveSummary: $("#archive-summary"),
  filters: $("#filters"),
  searchInput: $("#search-input"),
  headerSearch: $("#header-search"),
  filterToggle: $("#filter-toggle"),
  filterPanel: $("#filter-panel"),
  filterDot: $("#filter-dot"),
  monthSelect: $("#month-select"),
  dateInput: $("#date-input"),
  jumpDate: $("#jump-date"),
  sortButtons: document.querySelectorAll(".segment"),
  status: $("#status"),
  timeline: $("#timeline"),
  sentinel: $("#sentinel"),
  lightbox: $("#lightbox"),
  lightboxStage: $("#lightbox-stage"),
  lightboxImage: $("#lightbox-image"),
  lightboxCaption: $("#lightbox-caption"),
  lightboxClose: $("#lightbox-close"),
  lightboxPrev: $("#lightbox-prev"),
  lightboxNext: $("#lightbox-next"),
  lightboxText: $("#lightbox-text"),
  lightboxTextBody: $("#lightbox-text-body"),
};

/* ---------- data helpers ---------- */

function hydrate(raw) {
  // compact index: { id, t: "YYYY-MM-DD HH:MM:SS", d: text, i: [image stems] }
  return raw.map((item) => ({
    id: item.id,
    createdAt: item.t,
    dateKey: item.t.slice(0, 10),
    monthKey: item.t.slice(0, 7),
    text: item.d || "",
    images: item.i.map((stem) => ({
      full: `data/${item.id}/${stem}.jpg`,
      thumb: `data/thumbnails/${item.id}/${stem}.webp`,
    })),
  }));
}

const dotDate = (value) => value.replaceAll("-", ".");

/* ---------- search ---------- */

// Normalise for matching: NFKC (full-width → half-width), lower case, no whitespace.
// Returns the normalised string plus a map from each of its code units to the source index.
function normalizeWithMap(source) {
  let norm = "";
  const map = [];
  let index = 0;
  for (const ch of source) {
    const folded = ch.normalize("NFKC").toLowerCase();
    for (let k = 0; k < folded.length; k += 1) {
      const unit = folded[k];
      if (!/\s/.test(unit)) {
        norm += unit;
        map.push(index);
      }
    }
    index += ch.length;
  }
  return { norm, map };
}

const normalize = (source) => normalizeWithMap(source).norm;

function parseTerms(query) {
  return [...new Set(
    query
      .split(/[\s　]+/)
      .map((term) => normalize(term))
      .filter(Boolean),
  )];
}

// Each moment gets lazily-computed normalised fields: [text, img0, img1, ...]
const fieldCache = new Map();
function fieldsFor(moment) {
  let fields = fieldCache.get(moment.id);
  if (fields && (fields.ocrReady || !state.searchIndex)) {
    return fields;
  }
  const ocr = state.searchIndex?.get(moment.id) || [];
  fields = [{ kind: "text", source: moment.text, norm: normalize(moment.text) }];
  moment.images.forEach((_, index) => {
    const source = ocr[index] || "";
    fields.push({ kind: "image", index, source, norm: normalize(source) });
  });
  fields.ocrReady = Boolean(state.searchIndex);
  fieldCache.set(moment.id, fields);
  return fields;
}

function matchMoment(moment, terms) {
  const fields = fieldsFor(moment);
  for (const term of terms) {
    if (!fields.some((field) => field.norm.includes(term))) {
      return null;
    }
  }
  return fields.filter((field) => terms.some((term) => field.norm.includes(term)));
}

// Ranges [start, end) in the source string for every term occurrence.
function findRanges(source, terms) {
  const { norm, map } = normalizeWithMap(source);
  const ranges = [];
  for (const term of terms) {
    let from = 0;
    while (from <= norm.length - term.length) {
      const at = norm.indexOf(term, from);
      if (at === -1) break;
      const last = map[at + term.length - 1];
      const lastLen = source.codePointAt(last) > 0xffff ? 2 : 1;
      ranges.push([map[at], last + lastLen]);
      from = at + term.length;
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const range of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && range[0] <= prev[1]) prev[1] = Math.max(prev[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

// Append `source[start:end]` to `parent`, wrapping matched ranges in <mark>.
function appendHighlighted(parent, source, ranges, start = 0, end = source.length) {
  let cursor = start;
  for (const [a, b] of ranges) {
    if (b <= start || a >= end) continue;
    const s = Math.max(a, start);
    const e = Math.min(b, end);
    if (s > cursor) parent.append(source.slice(cursor, s));
    const mark = document.createElement("mark");
    mark.textContent = source.slice(s, e);
    parent.append(mark);
    cursor = e;
  }
  if (cursor < end) parent.append(source.slice(cursor, end));
}

function snippet(source, terms, radius = 28) {
  const ranges = findRanges(source, terms);
  const span = document.createElement("span");
  span.className = "snippet-text";
  if (!ranges.length) {
    span.textContent = source.slice(0, radius * 2);
    return span;
  }
  const first = ranges[0];
  let start = Math.max(0, first[0] - radius);
  let end = Math.min(source.length, first[1] + radius * 2);
  // prefer to start at a line break if one is close
  const nl = source.lastIndexOf("\n", first[0]);
  if (nl >= start && first[0] - nl < radius) start = nl + 1;
  if (start > 0) span.append("…");
  appendHighlighted(span, source.replace(/\n/g, " "), ranges, start, end);
  if (end < source.length) span.append("…");
  return span;
}

function loadSearchIndex() {
  if (state.searchIndex) return Promise.resolve(state.searchIndex);
  if (!state.searchLoading) {
    state.searchLoading = fetch(SEARCH_URL)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((data) => {
        state.searchIndex = new Map(Object.entries(data));
        state.results = null;
        return state.searchIndex;
      })
      .catch((error) => {
        console.error(error);
        state.searchLoading = null;
        throw error;
      });
  }
  return state.searchLoading;
}

/* ---------- filtering ---------- */

function getResults() {
  if (state.results) return state.results;
  let list = state.month === "all"
    ? state.moments
    : state.moments.filter((moment) => moment.monthKey === state.month);
  if (state.order === "desc") list = [...list].reverse();

  if (state.terms.length) {
    const matched = [];
    for (const moment of list) {
      const hits = matchMoment(moment, state.terms);
      if (hits) matched.push({ moment, hits });
    }
    state.results = matched;
  } else {
    state.results = list.map((moment) => ({ moment, hits: null }));
  }
  return state.results;
}

function invalidate({ keepCount = false } = {}) {
  state.results = null;
  if (!keepCount) state.visibleCount = PAGE_SIZE;
}

/* ---------- rendering ---------- */

function setStatus(content) {
  el.status.replaceChildren(...(Array.isArray(content) ? content : [content || ""]));
}

function renderStats() {
  const total = state.moments.length;
  const images = state.moments.reduce((sum, moment) => sum + moment.images.length, 0);
  const first = state.moments[0];
  const last = state.moments[total - 1];
  el.archiveSummary.textContent = first
    ? `${dotDate(first.dateKey)} 至 ${dotDate(last.dateKey)}，共 ${total} 条动态、${images} 张图片。`
    : "暂无数据。";
}

function renderMonthOptions() {
  const fragment = document.createDocumentFragment();
  let year = "";
  let group = null;
  for (const [month, count] of state.monthCounts) {
    if (month.slice(0, 4) !== year) {
      year = month.slice(0, 4);
      group = document.createElement("optgroup");
      group.label = `${year} 年`;
      fragment.append(group);
    }
    const option = document.createElement("option");
    option.value = month;
    option.textContent = `${Number(month.slice(5))} 月 (${count})`;
    group.append(option);
  }
  el.monthSelect.append(fragment);
}

function renderTimeline() {
  const results = getResults();
  const visible = results.slice(0, state.visibleCount);
  const fragment = document.createDocumentFragment();
  for (const { moment, hits } of visible) {
    fragment.append(createPost(moment, hits));
  }
  el.timeline.replaceChildren(fragment);

  if (!results.length) {
    el.timeline.append(createEmptyState());
  }
  renderStatus(results.length);
  el.filterDot.hidden = state.month === "all";
}

function renderStatus(total) {
  // only searches get a status line; plain browsing shows none
  if (!state.terms.length) {
    setStatus("");
    return;
  }
  const scope = state.month === "all" ? "" : `${state.month.replace("-", " 年 ")} 月 · `;
  const parts = [];
  const strong = document.createElement("strong");
  strong.textContent = `找到 ${total} 条`;
  parts.push(scope, strong, ` 包含“${state.query.trim()}”的动态`);
  if (!state.searchIndex) {
    const pending = document.createElement("span");
    pending.className = "status-pending";
    pending.textContent = " · 正在加载图片文字索引…";
    parts.push(pending);
  }
  setStatus(parts);
}

function createEmptyState() {
  const box = document.createElement("div");
  box.className = "empty-state";
  const title = document.createElement("p");
  title.className = "empty-title";
  const hint = document.createElement("p");
  if (state.terms.length) {
    title.textContent = "没有找到匹配的动态";
    hint.textContent = state.month === "all"
      ? "试试更短的关键词，或换一种说法（图片文字由 OCR 识别，可能有错字）。"
      : "当前只在所选月份中搜索，可以把月份改回“全部月份”。";
  } else {
    title.textContent = "这个月份没有动态";
    hint.textContent = "换一个月份看看。";
  }
  box.append(title, hint);
  return box;
}

function createPost(moment, hits) {
  const article = document.createElement("article");
  article.className = "post";
  article.id = `moment-${moment.id}`;

  const dateAside = document.createElement("aside");
  dateAside.className = "post-date";
  const day = document.createElement("span");
  day.className = "post-day";
  day.textContent = moment.dateKey.slice(8, 10);
  const month = document.createElement("span");
  month.textContent = dotDate(moment.monthKey);
  dateAside.append(day, month);

  const main = document.createElement("div");
  main.className = "post-main";

  const meta = document.createElement("div");
  meta.className = "post-meta";
  const time = document.createElement("a");
  time.className = "post-time";
  time.href = `#moment-${moment.id}`;
  time.title = "这条动态的链接";
  const timeTag = document.createElement("time");
  timeTag.dateTime = `${moment.createdAt.replace(" ", "T")}+08:00`;
  timeTag.textContent = moment.createdAt.slice(11, 16); // the date is already in the left column
  time.append(timeTag);
  meta.append(time);
  main.append(meta);

  const textHit = hits?.find((field) => field.kind === "text");
  if (moment.text.trim()) {
    const text = document.createElement("p");
    text.className = "post-text";
    if (textHit) appendHighlighted(text, moment.text, findRanges(moment.text, state.terms));
    else text.textContent = moment.text;
    main.append(text);
  }

  const imageHits = hits ? hits.filter((field) => field.kind === "image") : [];
  if (moment.images.length) {
    main.append(createImageGrid(moment, new Set(imageHits.map((field) => field.index))));
  } else if (!moment.text.trim()) {
    const empty = document.createElement("p");
    empty.className = "empty-copy";
    empty.textContent = "这条动态没有正文或图片。";
    main.append(empty);
  }

  if (imageHits.length) {
    main.append(createImageHitList(moment, imageHits));
  }

  article.append(dateAside, main);
  return article;
}

function createImageGrid(moment, hitSet) {
  const grid = document.createElement("div");
  grid.className = `image-grid count-${Math.min(moment.images.length, 3)}`;
  if (moment.images.length === 4) grid.classList.add("four");

  moment.images.forEach((image, index) => {
    const button = document.createElement("button");
    button.className = "image-button";
    button.type = "button";
    button.dataset.moment = moment.id;
    button.dataset.index = String(index);
    button.setAttribute("aria-label", `查看第 ${index + 1} 张图片${hitSet.has(index) ? "（包含搜索词）" : ""}`);
    if (hitSet.has(index)) button.classList.add("hit");

    const img = document.createElement("img");
    img.src = image.thumb;
    img.loading = "lazy";
    img.decoding = "async";
    img.width = 320;
    img.height = 320;
    img.alt = "";
    button.append(img);
    grid.append(button);
  });
  return grid;
}

function createImageHitList(moment, imageHits) {
  const list = document.createElement("ul");
  list.className = "hit-list";
  list.setAttribute("aria-label", "图片文字中的匹配");
  for (const field of imageHits.slice(0, 4)) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hit-snippet";
    button.dataset.moment = moment.id;
    button.dataset.index = String(field.index);
    button.dataset.text = "1";
    const badge = document.createElement("span");
    badge.className = "hit-badge";
    badge.textContent = `图 ${field.index + 1}`;
    button.append(badge, snippet(field.source, state.terms));
    item.append(button);
    list.append(item);
  }
  if (imageHits.length > 4) {
    const more = document.createElement("li");
    more.className = "hit-more";
    more.textContent = `另有 ${imageHits.length - 4} 张图片也包含搜索词`;
    list.append(more);
  }
  return list;
}

/* ---------- actions ---------- */

let searchTimer = 0;
function setQuery(value, { immediate = false } = {}) {
  window.clearTimeout(searchTimer);
  const run = () => {
    state.query = value;
    state.terms = parseTerms(value);
    invalidate();
    renderTimeline();
    syncUrl();
    if (state.terms.length && !state.searchIndex) {
      loadSearchIndex()
        .then(() => {
          invalidate({ keepCount: true });
          renderTimeline();
        })
        .catch(() => setStatus("图片文字索引加载失败，目前只搜索了正文。"));
    }
  };
  if (immediate) run();
  else searchTimer = window.setTimeout(run, 160);
}

function syncUrl() {
  const url = new URL(window.location.href);
  if (state.query.trim()) url.searchParams.set("q", state.query.trim());
  else url.searchParams.delete("q");
  if (state.month !== "all") url.searchParams.set("month", state.month);
  else url.searchParams.delete("month");
  history.replaceState(null, "", url);
}

function applySort(order) {
  state.order = order;
  for (const button of el.sortButtons) {
    const active = button.dataset.order === order;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  invalidate();
  renderTimeline();
}

function applyMonth(month) {
  state.month = month;
  el.monthSelect.value = month;
  invalidate();
  renderTimeline();
  syncUrl();
}

function scrollToMoment(id, behavior = "smooth") {
  requestAnimationFrame(() => {
    const node = document.getElementById(`moment-${id}`);
    if (!node) return;
    node.scrollIntoView({ behavior, block: "start" });
    node.classList.remove("flash");
    void node.offsetWidth;
    node.classList.add("flash");
  });
}

function revealMoment(id, behavior) {
  const index = getResults().findIndex((result) => result.moment.id === id);
  if (index === -1) return false;
  if (index >= state.visibleCount) {
    state.visibleCount = index + 8;
    renderTimeline();
  }
  scrollToMoment(id, behavior);
  return true;
}

function jumpToDate() {
  const value = el.dateInput.value;
  if (!value) {
    setStatus("请先选择一个日期。");
    el.dateInput.focus();
    return;
  }
  // jumping by date only makes sense in the unfiltered chronological list
  if (state.query) {
    el.searchInput.value = "";
    state.query = "";
    state.terms = [];
  }
  state.month = "all";
  el.monthSelect.value = "all";
  invalidate();
  syncUrl();

  const target = state.moments.reduce((best, moment) => {
    const distance = Math.abs(Date.parse(moment.dateKey) - Date.parse(value));
    return !best || distance < best.distance ? { moment, distance } : best;
  }, null)?.moment;
  if (!target) return;

  revealMoment(target.id);
  const note = target.dateKey === value ? "" : `（当天没有动态，已跳到最近的 ${dotDate(target.dateKey)}）`;
  setStatus(`已定位到 ${dotDate(value)}${note}`);
}

/* ---------- lightbox ---------- */

function openLightbox(moment, index, { showText = false } = {}) {
  state.lightbox.moment = moment;
  state.lightbox.index = index;
  state.lightbox.opener = document.activeElement;
  state.lightbox.textOpen = showText;
  el.lightbox.classList.add("open");
  el.lightbox.setAttribute("aria-hidden", "false");
  document.documentElement.classList.add("no-scroll");
  renderLightbox();
  el.lightboxClose.focus({ preventScroll: true });
}

function renderLightbox() {
  const { moment, index, textOpen } = state.lightbox;
  if (!moment) return;
  const image = moment.images[index];
  const total = moment.images.length;

  // show the cached thumbnail immediately, then swap to the full image
  el.lightbox.classList.add("loading");
  el.lightboxImage.src = image.thumb;
  const full = new Image();
  full.decoding = "async";
  full.onload = () => {
    if (state.lightbox.moment === moment && state.lightbox.index === index) {
      el.lightboxImage.src = image.full;
      el.lightbox.classList.remove("loading");
    }
  };
  full.src = image.full;
  for (const neighbour of [moment.images[index + 1], moment.images[index - 1]]) {
    if (neighbour) new Image().src = neighbour.full;
  }

  el.lightboxImage.alt = `墙墙 ${dotDate(moment.dateKey)} 第 ${index + 1} 张图片`;
  el.lightboxCaption.textContent = `${dotDate(moment.dateKey)} · ${index + 1} / ${total}`;
  el.lightboxPrev.disabled = index === 0;
  el.lightboxNext.disabled = index === total - 1;
  el.lightboxPrev.hidden = total < 2;
  el.lightboxNext.hidden = total < 2;

  el.lightboxText.hidden = !textOpen;
  el.lightbox.classList.toggle("with-text", textOpen);
  if (textOpen) renderLightboxText();
}

function renderLightboxText() {
  const { moment, index } = state.lightbox;
  const body = el.lightboxTextBody;
  if (!state.searchIndex) {
    body.textContent = "正在加载图片文字…";
    loadSearchIndex()
      .then(() => state.lightbox.textOpen && renderLightboxText())
      .catch(() => { body.textContent = "图片文字加载失败。"; });
    return;
  }
  const source = state.searchIndex.get(moment.id)?.[index] || "";
  body.replaceChildren();
  if (!source.trim()) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "这张图片里没有识别到文字。";
    body.append(empty);
    return;
  }
  const ranges = state.terms.length ? findRanges(source, state.terms) : [];
  let offset = 0;
  for (const line of source.split("\n")) {
    const p = document.createElement("p");
    const shifted = ranges.map(([a, b]) => [a - offset, b - offset]);
    appendHighlighted(p, line, shifted);
    body.append(p);
    offset += line.length + 1;
  }
  const mark = body.querySelector("mark");
  body.scrollTop = mark ? Math.max(0, mark.offsetTop - body.clientHeight / 3) : 0;
}

function closeLightbox() {
  if (!el.lightbox.classList.contains("open")) return;
  el.lightbox.classList.remove("open", "loading");
  el.lightbox.setAttribute("aria-hidden", "true");
  el.lightboxImage.removeAttribute("src");
  document.documentElement.classList.remove("no-scroll");
  state.lightbox.opener?.focus?.({ preventScroll: true });
  state.lightbox.moment = null;
}

function moveLightbox(delta) {
  const { moment, index } = state.lightbox;
  const next = index + delta;
  if (!moment || next < 0 || next >= moment.images.length) return;
  state.lightbox.index = next;
  renderLightbox();
}

function toggleLightboxText() {
  state.lightbox.textOpen = !state.lightbox.textOpen;
  renderLightbox();
}

/* ---------- events ---------- */

function bindEvents() {
  el.searchInput.addEventListener("input", (event) => setQuery(event.target.value));
  el.searchInput.addEventListener("focus", () => loadSearchIndex().catch(() => {}), { once: true });
  el.filters.addEventListener("submit", (event) => {
    event.preventDefault();
    setQuery(el.searchInput.value, { immediate: true });
    el.searchInput.blur();
  });
  el.headerSearch.addEventListener("click", (event) => {
    event.preventDefault();
    el.archive.scrollIntoView({ behavior: "smooth", block: "start" });
    el.searchInput.focus({ preventScroll: true });
  });

  el.filterToggle.addEventListener("click", () => {
    const open = el.filters.classList.toggle("filters-open");
    el.filterToggle.setAttribute("aria-expanded", String(open));
  });
  el.monthSelect.addEventListener("change", (event) => applyMonth(event.target.value));
  el.jumpDate.addEventListener("click", jumpToDate);
  el.dateInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      jumpToDate();
    }
  });
  for (const button of el.sortButtons) {
    button.addEventListener("click", () => applySort(button.dataset.order));
  }

  // one delegated handler for every thumbnail / snippet
  el.timeline.addEventListener("click", (event) => {
    const target = event.target.closest("[data-moment]");
    if (!target) return;
    const moment = state.byId.get(target.dataset.moment);
    if (moment) openLightbox(moment, Number(target.dataset.index), { showText: target.dataset.text === "1" });
  });

  el.lightboxClose.addEventListener("click", closeLightbox);
  el.lightboxPrev.addEventListener("click", () => moveLightbox(-1));
  el.lightboxNext.addEventListener("click", () => moveLightbox(1));
  el.lightboxStage.addEventListener("click", (event) => {
    if (event.target === el.lightboxStage || event.target.classList.contains("lightbox-figure")) closeLightbox();
  });

  let touch = null;
  el.lightboxStage.addEventListener("touchstart", (event) => {
    if (event.touches.length === 1) touch = { x: event.touches[0].clientX, y: event.touches[0].clientY };
  }, { passive: true });
  el.lightboxStage.addEventListener("touchend", (event) => {
    if (!touch) return;
    const dx = event.changedTouches[0].clientX - touch.x;
    const dy = event.changedTouches[0].clientY - touch.y;
    touch = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) moveLightbox(dx < 0 ? 1 : -1);
    else if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.5) closeLightbox();
  }, { passive: true });

  document.addEventListener("keydown", (event) => {
    if (el.lightbox.classList.contains("open")) {
      if (event.key === "Escape") closeLightbox();
      else if (event.key === "ArrowLeft") moveLightbox(-1);
      else if (event.key === "ArrowRight") moveLightbox(1);
      else if (event.key.toLowerCase() === "t" && !event.metaKey && !event.ctrlKey) toggleLightboxText();
      else if (event.key === "Tab") trapFocus(event);
      return;
    }
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName);
    if (event.key === "/" && !typing) {
      event.preventDefault();
      el.archive.scrollIntoView({ behavior: "smooth", block: "start" });
      el.searchInput.focus({ preventScroll: true });
      el.searchInput.select();
    } else if (event.key === "Escape" && document.activeElement === el.searchInput && el.searchInput.value) {
      el.searchInput.value = "";
      setQuery("", { immediate: true });
    }
  });

  window.addEventListener("hashchange", () => {
    const match = window.location.hash.match(/^#moment-(\d+)$/);
    if (match) revealMoment(match[1]);
  });
}

function trapFocus(event) {
  const focusable = [...el.lightbox.querySelectorAll("button:not([disabled]):not([hidden]), a[href]")]
    .filter((node) => node.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function setupInfiniteScroll() {
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    if (state.visibleCount < getResults().length) {
      state.visibleCount += PAGE_SIZE;
      renderTimeline();
    }
  }, { rootMargin: "900px 0px" });
  observer.observe(el.sentinel);
}

/* ---------- boot ---------- */

async function init() {
  bindEvents();
  try {
    const response = await fetch(INDEX_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.moments = hydrate(await response.json());
    for (const moment of state.moments) {
      state.byId.set(moment.id, moment);
      state.monthCounts.set(moment.monthKey, (state.monthCounts.get(moment.monthKey) || 0) + 1);
    }
    if (state.moments.length) {
      el.dateInput.min = state.moments[0].dateKey;
      el.dateInput.max = state.moments[state.moments.length - 1].dateKey;
    }

    renderStats();
    renderMonthOptions();

    const params = new URLSearchParams(window.location.search);
    const month = params.get("month");
    if (month && state.monthCounts.has(month)) {
      state.month = month;
      el.monthSelect.value = month;
    }
    const query = params.get("q") || "";
    if (query) {
      el.searchInput.value = query;
      setQuery(query, { immediate: true });
    } else {
      renderTimeline();
    }
    setupInfiniteScroll();

    const hash = window.location.hash;
    if (hash || query) history.scrollRestoration = "manual";
    const momentMatch = hash.match(/^#moment-(\d+)$/);
    if (momentMatch) revealMoment(momentMatch[1], "instant");
    else if (hash === "#archive" || query) {
      requestAnimationFrame(() => el.archive.scrollIntoView({ block: "start", behavior: "instant" }));
    }
  } catch (error) {
    console.error(error);
    el.archiveSummary.textContent = "索引读取失败。";
    setStatus("请先运行 node scripts/build-index.mjs 生成 data/moments-index.json。");
  }
}

init();
