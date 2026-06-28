const state = {
  moments: [],
  months: [],
  order: "desc",
  month: "all",
  visibleCount: 24,
  lightboxImages: [],
  lightboxIndex: 0,
};

const elements = {
  statPosts: document.querySelector("#stat-posts"),
  statImages: document.querySelector("#stat-images"),
  statRange: document.querySelector("#stat-range"),
  archiveSummary: document.querySelector("#archive-summary"),
  monthSelect: document.querySelector("#month-select"),
  dateInput: document.querySelector("#date-input"),
  jumpDate: document.querySelector("#jump-date"),
  sortButtons: document.querySelectorAll(".segment"),
  status: document.querySelector("#status"),
  timeline: document.querySelector("#timeline"),
  sentinel: document.querySelector("#sentinel"),
  lightbox: document.querySelector("#lightbox"),
  lightboxImage: document.querySelector("#lightbox-image"),
  lightboxCaption: document.querySelector("#lightbox-caption"),
  lightboxClose: document.querySelector("#lightbox-close"),
  lightboxPrev: document.querySelector("#lightbox-prev"),
  lightboxNext: document.querySelector("#lightbox-next"),
};

const formatter = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatDisplayDate(value) {
  return value.replaceAll("-", ".");
}

function formatPostTime(createdAt) {
  const normalized = createdAt.replace(" ", "T");
  const date = new Date(`${normalized}+08:00`);
  if (Number.isNaN(date.getTime())) {
    return createdAt;
  }
  return formatter.format(date);
}

function countImages(moments) {
  return moments.reduce((sum, item) => sum + item.images.length, 0);
}

function getSortedMoments() {
  const filtered = state.month === "all"
    ? state.moments
    : state.moments.filter((moment) => moment.monthKey === state.month);

  return [...filtered].sort((a, b) => {
    const result = a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
    return state.order === "asc" ? result : -result;
  });
}

function setStatus(message) {
  elements.status.textContent = message || "";
}

function renderStats() {
  const totalPosts = state.moments.length;
  const totalImages = countImages(state.moments);
  const first = state.moments[0];
  const last = state.moments[state.moments.length - 1];
  const range = first && last
    ? `${first.dateKey.slice(0, 4)} - ${last.dateKey.slice(0, 4)}`
    : "--";

  elements.statPosts.textContent = totalPosts.toLocaleString("zh-CN");
  elements.statImages.textContent = totalImages.toLocaleString("zh-CN");
  elements.statRange.textContent = range;
  elements.archiveSummary.textContent = first && last
    ? `${formatDisplayDate(first.dateKey)} 至 ${formatDisplayDate(last.dateKey)}，共 ${totalPosts} 条动态。`
    : "暂无数据。";
}

function renderMonthOptions() {
  const fragment = document.createDocumentFragment();
  for (const month of state.months) {
    const option = document.createElement("option");
    const count = state.moments.filter((moment) => moment.monthKey === month).length;
    option.value = month;
    option.textContent = `${month} (${count})`;
    fragment.append(option);
  }
  elements.monthSelect.append(fragment);
}

function renderTimeline() {
  const moments = getSortedMoments();
  const visible = moments.slice(0, state.visibleCount);
  const fragment = document.createDocumentFragment();

  for (const moment of visible) {
    fragment.append(createPost(moment));
  }

  elements.timeline.replaceChildren(fragment);

  const shown = Math.min(state.visibleCount, moments.length);
  const monthText = state.month === "all" ? "全部月份" : state.month;
  setStatus(`正在显示 ${monthText} 的 ${shown} / ${moments.length} 条动态`);
}

function createPost(moment) {
  const article = document.createElement("article");
  article.className = "post";
  article.id = `moment-${moment.id}`;
  article.dataset.date = moment.dateKey;

  const dateAside = document.createElement("aside");
  dateAside.className = "post-date";
  const day = document.createElement("span");
  day.className = "post-day";
  day.textContent = moment.dateKey.slice(8, 10);
  const month = document.createElement("span");
  month.textContent = moment.dateKey.slice(0, 7);
  dateAside.append(day, month);

  const main = document.createElement("div");
  main.className = "post-main";

  const meta = document.createElement("div");
  meta.className = "post-meta";
  const name = document.createElement("span");
  name.className = "post-name";
  name.textContent = moment.displayName || "墙墙";
  const time = document.createElement("time");
  time.dateTime = moment.createdAt;
  time.textContent = formatPostTime(moment.createdAt);
  meta.append(name, document.createTextNode("·"), time);

  main.append(meta);

  if (moment.contentDesc.trim()) {
    const text = document.createElement("p");
    text.className = "post-text";
    text.textContent = moment.contentDesc;
    main.append(text);
  }

  if (moment.images.length) {
    main.append(createImageGrid(moment));
  } else if (!moment.contentDesc.trim()) {
    const empty = document.createElement("p");
    empty.className = "empty-copy";
    empty.textContent = "这条动态没有正文或图片。";
    main.append(empty);
  }

  article.append(dateAside, main);
  return article;
}

function createImageGrid(moment) {
  const grid = document.createElement("div");
  grid.className = "image-grid";
  if (moment.images.length === 1) {
    grid.classList.add("single");
  } else if (moment.images.length === 2) {
    grid.classList.add("double");
  }

  moment.images.forEach((image, index) => {
    const thumb = typeof image === "string" ? image : image.thumb;
    const full = typeof image === "string" ? image : image.full;
    const button = document.createElement("button");
    button.className = "image-button";
    button.type = "button";
    button.setAttribute("aria-label", `查看第 ${index + 1} 张图片`);
    button.addEventListener("click", () => openLightbox(moment.images, index, moment));

    const img = document.createElement("img");
    img.src = thumb || full;
    img.loading = "lazy";
    img.decoding = "async";
    img.alt = `${moment.displayName || "墙墙"} ${formatDisplayDate(moment.dateKey)} 第 ${index + 1} 张图片`;
    button.append(img);
    grid.append(button);
  });

  return grid;
}

function loadMore() {
  const total = getSortedMoments().length;
  if (state.visibleCount < total) {
    state.visibleCount += 24;
    renderTimeline();
  }
}

function applySort(order) {
  state.order = order;
  state.visibleCount = 24;
  for (const button of elements.sortButtons) {
    button.classList.toggle("active", button.dataset.order === order);
  }
  renderTimeline();
}

function applyMonth(month) {
  state.month = month;
  state.visibleCount = 24;
  renderTimeline();
}

function jumpToDate() {
  const value = elements.dateInput.value;
  if (!value) {
    setStatus("请选择一个日期。");
    return;
  }

  state.month = value.slice(0, 7);
  elements.monthSelect.value = state.month;

  const monthMoments = getSortedMoments();
  const exactIndex = monthMoments.findIndex((moment) => moment.dateKey === value);
  let target = monthMoments[exactIndex];

  if (!target) {
    target = monthMoments
      .map((moment) => ({
        moment,
        distance: Math.abs(new Date(`${moment.dateKey}T00:00:00+08:00`) - new Date(`${value}T00:00:00+08:00`)),
      }))
      .sort((a, b) => a.distance - b.distance)[0]?.moment;
  }

  if (!target) {
    setStatus(`${value} 附近没有动态。`);
    renderTimeline();
    return;
  }

  const targetIndex = monthMoments.findIndex((moment) => moment.id === target.id);
  state.visibleCount = Math.max(24, targetIndex + 8);
  renderTimeline();

  window.requestAnimationFrame(() => {
    const node = document.getElementById(`moment-${target.id}`);
    node?.scrollIntoView({ behavior: "smooth", block: "start" });
    const suffix = target.dateKey === value ? "" : `，已跳到最近的 ${target.dateKey}`;
    setStatus(`已定位到 ${value}${suffix}。`);
  });
}

function openLightbox(images, index, moment) {
  state.lightboxImages = images.map((image, imageIndex) => ({
    src: typeof image === "string" ? image : image.full,
    caption: `${moment.displayName || "墙墙"} · ${formatDisplayDate(moment.dateKey)} · ${imageIndex + 1} / ${images.length}`,
  }));
  state.lightboxIndex = index;
  renderLightbox();
  elements.lightbox.classList.add("open");
  elements.lightbox.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  elements.lightboxClose.focus();
}

function renderLightbox() {
  const item = state.lightboxImages[state.lightboxIndex];
  if (!item) {
    return;
  }
  elements.lightboxImage.src = item.src;
  elements.lightboxImage.alt = item.caption;
  elements.lightboxCaption.textContent = item.caption;
  elements.lightboxPrev.disabled = state.lightboxIndex === 0;
  elements.lightboxNext.disabled = state.lightboxIndex === state.lightboxImages.length - 1;
}

function closeLightbox() {
  elements.lightbox.classList.remove("open");
  elements.lightbox.setAttribute("aria-hidden", "true");
  elements.lightboxImage.removeAttribute("src");
  document.body.style.overflow = "";
}

function moveLightbox(delta) {
  const next = state.lightboxIndex + delta;
  if (next < 0 || next >= state.lightboxImages.length) {
    return;
  }
  state.lightboxIndex = next;
  renderLightbox();
}

function bindEvents() {
  elements.monthSelect.addEventListener("change", (event) => applyMonth(event.target.value));
  elements.jumpDate.addEventListener("click", jumpToDate);

  for (const button of elements.sortButtons) {
    button.addEventListener("click", () => applySort(button.dataset.order));
  }

  elements.lightboxClose.addEventListener("click", closeLightbox);
  elements.lightboxImage.addEventListener("click", closeLightbox);
  elements.lightboxPrev.addEventListener("click", () => moveLightbox(-1));
  elements.lightboxNext.addEventListener("click", () => moveLightbox(1));
  elements.lightbox.addEventListener("click", (event) => {
    if (event.target === elements.lightbox) {
      closeLightbox();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (!elements.lightbox.classList.contains("open")) {
      return;
    }
    if (event.key === "Escape") {
      closeLightbox();
    } else if (event.key === "ArrowLeft") {
      moveLightbox(-1);
    } else if (event.key === "ArrowRight") {
      moveLightbox(1);
    }
  });
}

function setupInfiniteScroll() {
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      loadMore();
    }
  }, { rootMargin: "600px 0px" });

  observer.observe(elements.sentinel);
}

async function init() {
  bindEvents();
  try {
    const response = await fetch("./data/moments-index.json");
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    state.moments = await response.json();
    state.months = [...new Set(state.moments.map((moment) => moment.monthKey))].sort();

    if (state.moments.length) {
      elements.dateInput.min = state.moments[0].dateKey;
      elements.dateInput.max = state.moments[state.moments.length - 1].dateKey;
    }

    renderStats();
    renderMonthOptions();
    renderTimeline();
    setupInfiniteScroll();
    if (window.location.hash === "#archive") {
      window.requestAnimationFrame(() => {
        document.querySelector("#archive")?.scrollIntoView({ block: "start" });
      });
    }
  } catch (error) {
    console.error(error);
    elements.archiveSummary.textContent = "索引读取失败。";
    setStatus("请先运行 node scripts/build-index.mjs 生成 data/moments-index.json。");
  }
}

init();
