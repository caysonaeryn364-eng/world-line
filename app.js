const CARD_W = 152;
const CARD_GAP = 8;
const ROW_TOP = [4, 50, 96];
const CARD_H = 40;
const MAX_ROWS = 3;
const VIEW_BUFFER = 420;
const LANE_HEIGHT = 178;
const LANE_HEADER_OFFSET = 32; // lane-label + margin

// 分段比例尺（基准像素/年，scale = 1.0 时）
// 古代（前3200–1年）：较疏，避免大片空白
// 中古（1–1500年）：中等密度
// 近现代（1500–2030年）：高密度，避免拥挤
const SEGMENTS = [
  { start: -3200, end: 1, density: 0.95, className: "ancient" },
  { start: 1, end: 1500, density: 2.8, className: "medieval" },
  { start: 1500, end: 2030, density: 16.0, className: "modern" }
];

const ERA_ORDER = ["古代", "中古", "近代", "现代"];
const ERA_COLORS = {
  "古代": "#9c8a6c",
  "中古": "#5f7a8a",
  "近代": "#b87a4b",
  "现代": "#2c4c63"
};

const REGION_COLOR_MAP = {
  "中国": "var(--cn)",
  "日本": "var(--jp)",
  "欧洲": "var(--eu)",
  "美洲": "var(--am)",
  "澳洲": "var(--au)",
  "非洲": "var(--af)"
};

const state = {
  scale: 1.0, // 分段密度倍率
  era: "全部",
  query: "",
  visibleRegions: new Set(REGIONS),
  selectedId: null,
  showLinks: true
};

// 索引与布局缓存
const EVENT_BY_ID = new Map(HISTORY_EVENTS.map((ev) => [ev.id, ev]));
const INCOMING_LINKS = new Map();
const REGION_SORTED_EVENTS = new Map();

for (const r of REGIONS) REGION_SORTED_EVENTS.set(r, []);
for (const ev of HISTORY_EVENTS) {
  REGION_SORTED_EVENTS.get(ev.region).push(ev);
  if (Array.isArray(ev.linksTo)) {
    for (const targetId of ev.linksTo) {
      if (!INCOMING_LINKS.has(targetId)) INCOMING_LINKS.set(targetId, []);
      INCOMING_LINKS.get(targetId).push(ev.id);
    }
  }
}
for (const r of REGIONS) {
  REGION_SORTED_EVENTS.get(r).sort((a, b) => a.startYear - b.startYear || a.id.localeCompare(b.id));
}

const layoutCache = {
  totalWidth: 1200,
  totalHeight: LANE_HEIGHT * REGIONS.length,
  filtered: [],
  lanes: new Map(), // region -> { list, hidden, top, height }
  byId: new Map(),  // id -> { ev, left, row, top, centerY }
  mountedIds: new Map() // region -> Set<id>
};

const $ = (id) => document.getElementById(id);

const fmtYear = (y) => (y < 0 ? `前${Math.abs(y)}年` : `${y}年`);
const centuryOf = (y) => (y < 0 ? -Math.ceil(Math.abs(y) / 100) : Math.ceil(y / 100));
const centuryLabel = (c) => (c < 0 ? `公元前 ${Math.abs(c)} 世纪` : `公元 ${c} 世纪`);

function yearToX(year) {
  const y = Math.max(MIN_YEAR, Math.min(MAX_YEAR, year));
  let x = 0;
  for (const seg of SEGMENTS) {
    if (y <= seg.end) {
      x += Math.max(0, y - seg.start) * seg.density * state.scale;
      return x;
    }
    x += (seg.end - seg.start) * seg.density * state.scale;
  }
  return x;
}

function getTotalTimelineWidth() {
  return Math.max(960, Math.ceil(yearToX(MAX_YEAR) + CARD_W + 60));
}

function initRegionChips() {
  const bar = $("regionBar");
  bar.innerHTML = REGIONS.map(
    (r) => `<button class="chip active" data-region="${r}" type="button">${r}</button>`
  ).join("");
  bar.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-region]");
    if (!btn) return;
    const r = btn.dataset.region;
    if (state.visibleRegions.has(r)) {
      if (state.visibleRegions.size === 1) return; // 至少保留一个泳道
      state.visibleRegions.delete(r);
      btn.classList.remove("active");
    } else {
      state.visibleRegions.add(r);
      btn.classList.add("active");
    }
    rebuildAndRender(true);
  });
}

function matchesFilter(ev) {
  if (state.era !== "全部" && ev.era !== state.era) return false;
  if (!state.query) return true;
  const q = state.query.toLowerCase();
  return (
    ev.title.toLowerCase().includes(q) ||
    ev.summary.toLowerCase().includes(q) ||
    ev.region.toLowerCase().includes(q) ||
    ev.era.toLowerCase().includes(q) ||
    ev.tags.some((t) => t.toLowerCase().includes(q))
  );
}

function renderRuler() {
  const totalWidth = layoutCache.totalWidth;
  $("stage").style.width = `${totalWidth}px`;

  const bandHtml = SEGMENTS.map((seg) => {
    const x1 = yearToX(seg.start);
    const x2 = yearToX(seg.end);
    return `<div class="ruler-band ${seg.className}" style="left:${x1}px;width:${Math.max(0, x2 - x1)}px"></div>`;
  }).join("");

  const tickSet = new Set();
  const addTicks = (start, end, step) => {
    for (let y = Math.ceil(start / step) * step; y <= end; y += step) {
      if (y === 0) continue;
      tickSet.add(y);
    }
  };

  const s = state.scale;
  addTicks(-3200, -1, s >= 1.4 ? 200 : 500);
  addTicks(1, 1500, s >= 1.4 ? 100 : s >= 0.9 ? 200 : 250);
  addTicks(1500, 2030, s >= 1.4 ? 25 : s >= 0.9 ? 50 : 100);
  tickSet.add(1);
  tickSet.add(1500);
  tickSet.add(2000);

  const ticksHtml = [...tickSet]
    .sort((a, b) => a - b)
    .map((y) => {
      const major = y === -3000 || y === -2000 || y === -1000 || y === 1 || y === 500 || y === 1000 || y === 1500 || y === 1800 || y === 1900 || y === 2000;
      return `<div class="tick ${major ? "major" : ""}" style="left:${yearToX(y)}px">${fmtYear(y)}</div>`;
    })
    .join("");

  $("ruler").innerHTML = bandHtml + ticksHtml;
}

function renderStats(filtered) {
  const track = $("statsTrack");
  const legend = $("statsLegend");
  if (!track || !legend) return;

  const total = filtered.length || 1;
  const counts = {};
  for (const era of ERA_ORDER) counts[era] = 0;
  for (const ev of filtered) counts[ev.era] = (counts[ev.era] || 0) + 1;

  track.innerHTML = ERA_ORDER.map((era) => {
    const pct = (counts[era] / total) * 100;
    return `<div class="stats-seg" style="width:${pct.toFixed(2)}%;background:${ERA_COLORS[era]}" title="${era}: ${counts[era]} 条"></div>`;
  }).join("");

  const regionSummary = REGIONS.filter((r) => state.visibleRegions.has(r))
    .map((r) => {
      const c = layoutCache.lanes.get(r)?.list.length || 0;
      return `<span class="legend-item"><span class="legend-dot" style="background:${REGION_COLOR_MAP[r]}"></span>${r} ${c}</span>`;
    })
    .join("");

  const eraSummary = ERA_ORDER.map(
    (era) => `<span class="legend-item"><span class="legend-dot" style="background:${ERA_COLORS[era]}"></span>${era} ${counts[era]}</span>`
  ).join("");

  legend.innerHTML = eraSummary + regionSummary;
}

function computeLayout() {
  const filtered = HISTORY_EVENTS.filter(matchesFilter);
  layoutCache.filtered = filtered;
  layoutCache.totalWidth = getTotalTimelineWidth();
  layoutCache.lanes.clear();
  layoutCache.byId.clear();

  let currentTop = 0;
  for (const region of REGIONS) {
    const hidden = !state.visibleRegions.has(region);
    const list = filtered
      .filter((e) => e.region === region)
      .sort((a, b) => a.startYear - b.startYear || a.id.localeCompare(b.id));

    const rowEnds = Array(MAX_ROWS).fill(-Infinity);
    const placed = list.map((ev) => {
      const left = yearToX(ev.startYear);
      let row = -1;
      for (let r = 0; r < MAX_ROWS; r++) {
        if (left >= rowEnds[r] + CARD_GAP) {
          row = r;
          break;
        }
      }
      if (row === -1) {
        // 超过 3 行时选取最先腾出空位的行
        let minEnd = Infinity;
        row = 0;
        for (let r = 0; r < MAX_ROWS; r++) {
          if (rowEnds[r] < minEnd) {
            minEnd = rowEnds[r];
            row = r;
          }
        }
      }
      rowEnds[row] = Math.max(rowEnds[row], left + CARD_W);
      const centerY = currentTop + LANE_HEADER_OFFSET + ROW_TOP[row] + CARD_H / 2;
      const item = { ev, left, row, top: currentTop, centerY };
      layoutCache.byId.set(ev.id, item);
      return item;
    });

    layoutCache.lanes.set(region, {
      list: placed,
      hidden,
      top: currentTop,
      height: LANE_HEIGHT
    });

    if (!hidden) currentTop += LANE_HEIGHT;
  }

  layoutCache.totalHeight = Math.max(LANE_HEIGHT, currentTop);
}

function buildLaneShells() {
  const lanesEl = $("lanes");
  lanesEl.innerHTML = REGIONS.map((region) => {
    const lane = layoutCache.lanes.get(region);
    const count = lane ? lane.list.length : 0;
    const hidden = lane ? lane.hidden : true;
    return `
      <section class="lane ${hidden ? "hidden" : ""}" data-region="${region}">
        <div class="lane-label">${region}<span class="lane-label-count">${count}</span></div>
        <div class="events-layer" data-layer="${region}"></div>
      </section>
    `;
  }).join("");

  layoutCache.mountedIds.clear();
  for (const r of REGIONS) layoutCache.mountedIds.set(r, new Set());
}

function getLinkedIdSet(selectedId) {
  const set = new Set();
  if (!selectedId) return set;
  const ev = EVENT_BY_ID.get(selectedId);
  if (ev && Array.isArray(ev.linksTo)) {
    for (const t of ev.linksTo) set.add(t);
  }
  const inc = INCOMING_LINKS.get(selectedId);
  if (inc) {
    for (const s of inc) set.add(s);
  }
  return set;
}

function renderCardMarkup(item, selectedEv, selectedCentury, linkedIds, animate, staggerIndex) {
  const { ev, left, row } = item;
  const sameC = selectedEv && ev.id !== selectedEv.id && centuryOf(ev.startYear) === selectedCentury;
  const active = ev.id === state.selectedId;
  const linked = linkedIds.has(ev.id);
  const hasLinks = (ev.linksTo && ev.linksTo.length > 0) || INCOMING_LINKS.has(ev.id);
  const yearText = ev.endYear !== ev.startYear
    ? `${fmtYear(ev.startYear)}–${fmtYear(ev.endYear)}`
    : fmtYear(ev.startYear);

  const classes = [
    "event-card",
    `row-${row}`,
    sameC ? "same-century" : "",
    linked ? "linked" : "",
    active ? "active" : "",
    animate ? "enter" : ""
  ].filter(Boolean).join(" ");

  const delayMs = animate ? Math.min(staggerIndex * 16, 220) : 0;
  return `
    <button class="${classes}" data-id="${ev.id}" style="left:${left}px;--stagger:${delayMs}ms" type="button" title="${ev.title}">
      <div class="ev-meta-line">
        <span class="ev-year">${yearText}</span>
        ${hasLinks ? '<span class="ev-link-dot" title="含跨区因果关联"></span>' : ""}
      </div>
      <div class="ev-title">${ev.title}</div>
    </button>
  `;
}

function renderLinksSvg() {
  const svg = $("linksLayer");
  if (!svg) return;

  svg.setAttribute("width", String(layoutCache.totalWidth));
  svg.setAttribute("height", String(layoutCache.totalHeight));
  svg.setAttribute("viewBox", `0 0 ${layoutCache.totalWidth} ${layoutCache.totalHeight}`);

  if (!state.showLinks || !state.selectedId) {
    svg.classList.add("hidden");
    svg.innerHTML = "";
    return;
  }

  const originItem = layoutCache.byId.get(state.selectedId);
  if (!originItem || !state.visibleRegions.has(originItem.ev.region)) {
    svg.classList.add("hidden");
    svg.innerHTML = "";
    return;
  }

  svg.classList.remove("hidden");
  const paths = [];
  const addCurve = (fromItem, toItem, isIncoming) => {
    if (!fromItem || !toItem) return;
    if (!state.visibleRegions.has(fromItem.ev.region) || !state.visibleRegions.has(toItem.ev.region)) return;

    const x1 = fromItem.left + CARD_W / 2;
    const y1 = fromItem.centerY;
    const x2 = toItem.left + CARD_W / 2;
    const y2 = toItem.centerY;
    const dx = Math.abs(x2 - x1);
    const ctrlOffset = Math.max(48, Math.min(180, dx * 0.35));
    const c1x = x1 + (x2 >= x1 ? ctrlOffset : -ctrlOffset);
    const c2x = x2 + (x2 >= x1 ? -ctrlOffset : ctrlOffset);
    const cls = isIncoming ? " incoming" : "";

    paths.push(
      `<path class="link-curve${cls}" d="M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${y1.toFixed(1)}, ${c2x.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}" />` +
      `<circle class="link-dot${cls}" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="4" />`
    );
  };

  // 输出关联：当前事件 -> 目标事件
  if (Array.isArray(originItem.ev.linksTo)) {
    for (const targetId of originItem.ev.linksTo) {
      addCurve(originItem, layoutCache.byId.get(targetId), false);
    }
  }

  // 输入关联：来源事件 -> 当前事件
  const inc = INCOMING_LINKS.get(state.selectedId) || [];
  for (const sourceId of inc) {
    addCurve(layoutCache.byId.get(sourceId), originItem, true);
  }

  svg.innerHTML = paths.join("");
}

function createCardElement(item, selectedEv, selectedCentury, linkedIds, animate, staggerIndex) {
  const { ev, left, row } = item;
  const sameC = selectedEv && ev.id !== selectedEv.id && centuryOf(ev.startYear) === selectedCentury;
  const active = ev.id === state.selectedId;
  const linked = linkedIds.has(ev.id);
  const hasLinks = (ev.linksTo && ev.linksTo.length > 0) || INCOMING_LINKS.has(ev.id);
  const yearText = ev.endYear !== ev.startYear
    ? `${fmtYear(ev.startYear)}–${fmtYear(ev.endYear)}`
    : fmtYear(ev.startYear);

  const btn = document.createElement("button");
  btn.className = [
    "event-card",
    `row-${row}`,
    sameC ? "same-century" : "",
    linked ? "linked" : "",
    active ? "active" : "",
    animate ? "enter" : ""
  ].filter(Boolean).join(" ");
  btn.dataset.id = ev.id;
  btn.type = "button";
  btn.title = ev.title;
  btn.style.left = `${left}px`;
  if (animate) {
    btn.style.setProperty("--stagger", `${Math.min(staggerIndex * 16, 220)}ms`);
  }
  btn.innerHTML =
    `<div class="ev-meta-line">` +
      `<span class="ev-year">${yearText}</span>` +
      (hasLinks ? '<span class="ev-link-dot" title="含跨区因果关联"></span>' : "") +
    `</div>` +
    `<div class="ev-title">${ev.title}</div>`;
  return btn;
}

function updateCardElementState(btn, ev, selectedEv, selectedCentury, linkedIds) {
  const sameC = Boolean(selectedEv && ev.id !== selectedEv.id && centuryOf(ev.startYear) === selectedCentury);
  const active = ev.id === state.selectedId;
  const linked = linkedIds.has(ev.id);
  btn.classList.toggle("same-century", sameC);
  btn.classList.toggle("linked", linked);
  btn.classList.toggle("active", active);
}

function renderVisibleWindow(forceFull = false) {
  const wrap = $("stageWrap");
  const scrollLeft = wrap.scrollLeft || 0;
  const viewWidth = wrap.clientWidth || 1000;
  const minX = scrollLeft - VIEW_BUFFER;
  const maxX = scrollLeft + viewWidth + VIEW_BUFFER;

  const selectedEv = state.selectedId ? EVENT_BY_ID.get(state.selectedId) : null;
  const selectedCentury = selectedEv ? centuryOf(selectedEv.startYear) : null;
  const linkedIds = getLinkedIdSet(state.selectedId);

  for (const region of REGIONS) {
    const lane = layoutCache.lanes.get(region);
    if (!lane || lane.hidden) continue;

    const layer = document.querySelector(`[data-layer="${region}"]`);
    if (!layer) continue;

    const visibleItems = [];
    for (const item of lane.list) {
      if (item.left + CARD_W >= minX && item.left <= maxX) {
        visibleItems.push(item);
      }
    }

    const prevSet = layoutCache.mountedIds.get(region) || new Set();
    const nextSet = new Set(visibleItems.map((i) => i.ev.id));

    if (forceFull) {
      let stagger = 0;
      layer.innerHTML = visibleItems
        .map((item) => renderCardMarkup(item, selectedEv, selectedCentury, linkedIds, true, stagger++))
        .join("");
      layoutCache.mountedIds.set(region, nextSet);
      continue;
    }

    // 增量移除滑出视口缓冲区的节点，保留仍在视口内的节点（避免销毁正在点击的 DOM）
    if (typeof layer.querySelectorAll === "function" && typeof document.createElement === "function") {
      const existingBtns = layer.querySelectorAll(".event-card");
      const existingMap = new Map();
      for (const btn of existingBtns) {
        const id = btn.dataset.id;
        if (!nextSet.has(id)) {
          btn.remove();
        } else {
          existingMap.set(id, btn);
        }
      }

      let stagger = 0;
      let frag = null;
      for (const item of visibleItems) {
        const existing = existingMap.get(item.ev.id);
        if (existing) {
          updateCardElementState(existing, item.ev, selectedEv, selectedCentury, linkedIds);
        } else {
          if (!frag && typeof document.createDocumentFragment === "function") {
            frag = document.createDocumentFragment();
          }
          const el = createCardElement(item, selectedEv, selectedCentury, linkedIds, true, stagger++);
          if (frag) frag.appendChild(el);
          else layer.appendChild(el);
        }
      }
      if (frag) layer.appendChild(frag);
    } else {
      // 兼容简化 DOM 测试环境
      let stagger = 0;
      layer.innerHTML = visibleItems
        .map((item) => renderCardMarkup(item, selectedEv, selectedCentury, linkedIds, !prevSet.has(item.ev.id), stagger++))
        .join("");
    }

    layoutCache.mountedIds.set(region, nextSet);
  }

  renderLinksSvg();
}

function rebuildAndRender(animateAll = false) {
  computeLayout();
  $("countLabel").textContent = `${layoutCache.filtered.length} / ${HISTORY_EVENTS.length} 条事件`;
  renderRuler();
  renderStats(layoutCache.filtered);
  buildLaneShells();
  renderVisibleWindow(animateAll);
}

function refreshCardStatesOnly() {
  // 就地更新高亮/同世纪/关联类名，避免重新渲染销毁刚点击的按钮节点
  renderVisibleWindow(false);
}

function ensureRegionVisible(region) {
  if (!state.visibleRegions.has(region)) {
    state.visibleRegions.add(region);
    document.querySelectorAll("#regionBar .chip").forEach((el) =>
      el.classList.toggle("active", state.visibleRegions.has(el.dataset.region))
    );
    rebuildAndRender(false);
  }
}

function scrollToEvent(ev, behavior = "smooth") {
  const wrap = $("stageWrap");
  const viewWidth = wrap.clientWidth || 390;
  const targetX = Math.max(0, yearToX(ev.startYear) - Math.max(60, viewWidth / 2 - CARD_W / 2));
  if (typeof wrap.scrollTo === "function") {
    wrap.scrollTo({ left: targetX, behavior });
  } else {
    wrap.scrollLeft = targetX;
  }
  renderVisibleWindow(false);
}

function openDrawer(id) {
  const ev = EVENT_BY_ID.get(id);
  if (!ev) return;
  state.selectedId = id;
  ensureRegionVisible(ev.region);
  refreshCardStatesOnly();

  const c = centuryOf(ev.startYear);
  const cLabel = centuryLabel(c);
  $("drawerMeta").innerHTML = `
    <span class="badge">${ev.region}</span>
    <span class="badge">${ev.era}</span>
    <span>${fmtYear(ev.startYear)}${ev.endYear !== ev.startYear ? "–" + fmtYear(ev.endYear) : ""}</span>
    <span>· ${cLabel}</span>
  `;
  $("drawerTitle").textContent = ev.title;
  $("drawerSummary").textContent = ev.summary;
  $("drawerTags").innerHTML = (Array.isArray(ev.tags) ? ev.tags : []).map((t) => `<span class="tag-pill">#${t}</span>`).join("");
  $("drawerImpact").textContent = `历史影响：${ev.impact}`;

  // 上一条 / 下一条同地区事件
  const sameRegionList = REGION_SORTED_EVENTS.get(ev.region) || [];
  const idx = sameRegionList.findIndex((item) => item.id === ev.id);
  const prevBtn = $("prevEventBtn");
  const nextBtn = $("nextEventBtn");
  prevBtn.disabled = idx <= 0;
  nextBtn.disabled = idx < 0 || idx >= sameRegionList.length - 1;
  prevBtn.dataset.targetId = idx > 0 ? sameRegionList[idx - 1].id : "";
  nextBtn.dataset.targetId = idx >= 0 && idx < sameRegionList.length - 1 ? sameRegionList[idx + 1].id : "";

  // 因果关联（outgoing + incoming）
  const outList = (ev.linksTo || []).map((tid) => EVENT_BY_ID.get(tid)).filter(Boolean);
  const inList = (INCOMING_LINKS.get(ev.id) || []).map((sid) => EVENT_BY_ID.get(sid)).filter(Boolean);
  const causalSection = $("causalSection");
  const causalList = $("causalList");
  if (outList.length || inList.length) {
    causalSection.hidden = false;
    $("causalTitle").textContent = `跨区/因果关联（共 ${outList.length + inList.length} 条）`;
    const itemsHtml = [
      ...inList.map((p) => `
        <button class="peer-item causal-in" data-id="${p.id}" type="button">
          <span><span class="peer-dir">← 来源</span><strong>${p.region}</strong> · ${p.title}</span>
          <span style="color:var(--muted);font-size:12px;">${fmtYear(p.startYear)}</span>
        </button>
      `),
      ...outList.map((p) => `
        <button class="peer-item causal-item" data-id="${p.id}" type="button">
          <span><span class="peer-dir">→ 影响</span><strong>${p.region}</strong> · ${p.title}</span>
          <span style="color:var(--muted);font-size:12px;">${fmtYear(p.startYear)}</span>
        </button>
      `)
    ];
    causalList.innerHTML = itemsHtml.join("");
  } else {
    causalSection.hidden = true;
    causalList.innerHTML = "";
  }

  // 同世纪其他地区对照
  const peers = HISTORY_EVENTS.filter(
    (other) => other.id !== ev.id && other.region !== ev.region && centuryOf(other.startYear) === c
  ).sort((a, b) => a.startYear - b.startYear);

  $("peerTitle").textContent = `同世纪其他地区对照（${cLabel}，共 ${peers.length} 条）`;
  $("peerList").innerHTML = peers.length
    ? peers.map((p) => `
        <button class="peer-item" data-id="${p.id}" type="button">
          <span><strong>${p.region}</strong> · ${p.title}</span>
          <span style="color:var(--muted);font-size:12px;">${fmtYear(p.startYear)}</span>
        </button>
      `).join("")
    : `<div style="font-size:13px;color:var(--muted);">该世纪其余 5 个地区暂无收录节点。</div>`;

  const drawer = $("drawer");
  drawer.style.transform = "";
  drawer.scrollTop = 0;
  $("backdrop").classList.add("open");
  drawer.classList.add("open");
  console.debug("[world-line] openDrawer:", ev.id, ev.title, { open: drawer.classList.contains("open") });
}

function closeDrawer() {
  const drawer = $("drawer");
  drawer.classList.remove("dragging");
  drawer.style.transform = "";
  $("backdrop").classList.remove("open");
  drawer.classList.remove("open");
  console.debug("[world-line] closeDrawer:", { open: drawer.classList.contains("open") });
}

function jumpToEventById(id) {
  const target = EVENT_BY_ID.get(id);
  if (!target) return;
  // 若当前筛选过滤掉了目标事件，自动重置时期与关键词确保可定位
  if (!matchesFilter(target)) {
    state.era = "全部";
    state.query = "";
    $("searchInput").value = "";
    document.querySelectorAll("#eraBar .chip").forEach((el) =>
      el.classList.toggle("active", el.dataset.era === "全部")
    );
    ensureRegionVisible(target.region);
    rebuildAndRender(false);
  }
  openDrawer(target.id);
  scrollToEvent(target, "smooth");
}

function pickRandomEvent() {
  const pool = layoutCache.filtered.length ? layoutCache.filtered : HISTORY_EVENTS;
  // 优先抽选拥有同世纪其他地区对照的事件
  const richPool = pool.filter((ev) => {
    const c = centuryOf(ev.startYear);
    return ev.id !== state.selectedId && HISTORY_EVENTS.some(
      (other) => other.region !== ev.region && centuryOf(other.startYear) === c
    );
  });
  const candidates = richPool.length ? richPool : pool;
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  if (!chosen) return;
  jumpToEventById(chosen.id);
}

// 事件绑定
$("eraBar").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-era]");
  if (!btn) return;
  state.era = btn.dataset.era;
  document.querySelectorAll("#eraBar .chip").forEach((el) => el.classList.toggle("active", el === btn));
  rebuildAndRender(true);
});

document.querySelector(".zoom-group").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-scale]");
  if (!btn) return;
  const wrap = $("stageWrap");
  const prevScale = state.scale;
  const centerRatio = layoutCache.totalWidth > 0
    ? ((wrap.scrollLeft || 0) + (wrap.clientWidth || 0) / 2) / layoutCache.totalWidth
    : 0.5;

  state.scale = Number(btn.dataset.scale);
  if (state.scale === prevScale) return;

  document.querySelectorAll(".zoom-group button").forEach((el) => el.classList.toggle("active", el === btn));
  rebuildAndRender(true);

  const nextLeft = Math.max(0, centerRatio * layoutCache.totalWidth - (wrap.clientWidth || 0) / 2);
  wrap.scrollLeft = nextLeft;
  renderVisibleWindow(false);
});

$("searchInput").addEventListener("input", (e) => {
  state.query = e.target.value.trim();
  rebuildAndRender(true);
});

$("linksToggle").addEventListener("click", () => {
  state.showLinks = !state.showLinks;
  const btn = $("linksToggle");
  btn.classList.toggle("active", state.showLinks);
  btn.setAttribute("aria-pressed", String(state.showLinks));
  btn.textContent = state.showLinks ? "连线" : "连线关";
  renderLinksSvg();
});

$("randomBtn").addEventListener("click", pickRandomEvent);

$("lanes").addEventListener("click", (e) => {
  const target = e.target && typeof e.target.closest === "function" ? e.target : e.target?.parentElement;
  const card = target && typeof target.closest === "function" ? target.closest(".event-card") : null;
  if (!card || !card.dataset.id) return;
  console.debug("[world-line] card click:", card.dataset.id);
  openDrawer(card.dataset.id);
});

$("prevEventBtn").addEventListener("click", (e) => {
  const id = e.currentTarget.dataset.targetId;
  if (id) jumpToEventById(id);
});

$("nextEventBtn").addEventListener("click", (e) => {
  const id = e.currentTarget.dataset.targetId;
  if (id) jumpToEventById(id);
});

$("causalList").addEventListener("click", (e) => {
  const item = e.target.closest(".peer-item");
  if (!item) return;
  jumpToEventById(item.dataset.id);
});

$("peerList").addEventListener("click", (e) => {
  const item = e.target.closest(".peer-item");
  if (!item) return;
  jumpToEventById(item.dataset.id);
});

$("backdrop").addEventListener("click", closeDrawer);

// 滚动时顶部刻度尺平滑跟随阴影 + 横向视口懒渲染（rAF 节流）
let scrollRaf = 0;
$("stageWrap").addEventListener("scroll", () => {
  if (scrollRaf) return;
  const schedule = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
  scrollRaf = schedule(() => {
    scrollRaf = 0;
    const wrap = $("stageWrap");
    $("siteHeader").classList.toggle("scrolled", (wrap.scrollTop || 0) > 2);
    $("ruler").classList.toggle("scrolling", (wrap.scrollTop || 0) > 2 || (wrap.scrollLeft || 0) > 10);
    renderVisibleWindow(false);
  });
}, { passive: true });

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("resize", () => renderVisibleWindow(false), { passive: true });
}

// 底部抽屉拖拽跟手下滑关闭
let dragStartY = 0;
let dragStartTime = 0;
let isDraggingDrawer = false;
let currentDragY = 0;

$("drawer").addEventListener("touchstart", (e) => {
  if (!e.touches || !e.touches.length) return;
  if ($("drawer").scrollTop <= 0) {
    dragStartY = e.touches[0].clientY;
    dragStartTime = Date.now();
    currentDragY = 0;
    isDraggingDrawer = true;
  } else {
    isDraggingDrawer = false;
  }
}, { passive: true });

$("drawer").addEventListener("touchmove", (e) => {
  if (!isDraggingDrawer || !e.touches || !e.touches.length) return;
  const dy = e.touches[0].clientY - dragStartY;
  if (dy > 0 && $("drawer").scrollTop <= 0) {
    currentDragY = dy;
    $("drawer").classList.add("dragging");
    $("drawer").style.transform = `translateY(${dy}px)`;
  }
}, { passive: true });

$("drawer").addEventListener("touchend", (e) => {
  if (!isDraggingDrawer) return;
  isDraggingDrawer = false;
  const drawer = $("drawer");
  drawer.classList.remove("dragging");
  const endY = e.changedTouches && e.changedTouches.length ? e.changedTouches[0].clientY : dragStartY + currentDragY;
  const dy = Math.max(currentDragY, endY - dragStartY);
  const elapsed = Math.max(1, Date.now() - dragStartTime);
  const velocity = dy / elapsed;

  if ((dy > 90 || (velocity > 0.5 && dy > 45)) && drawer.scrollTop <= 0) {
    closeDrawer();
  } else {
    drawer.style.transform = "";
  }
  currentDragY = 0;
}, { passive: true });

// 初始化
initRegionChips();
rebuildAndRender(true);
// 初始定位到 1400 年附近，方便先看到中古向近现代过渡
$("stageWrap").scrollLeft = Math.max(0, yearToX(1400) - 120);
renderVisibleWindow(true);
