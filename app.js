const state = {
  scale: 2.2, // px / 年
  era: "全部",
  query: "",
  visibleRegions: new Set(REGIONS),
  selectedId: null
};

const $ = (id) => document.getElementById(id);

const fmtYear = (y) => (y < 0 ? `前${Math.abs(y)}年` : `${y}年`);
const centuryOf = (y) => (y < 0 ? -Math.ceil(Math.abs(y) / 100) : Math.ceil(y / 100));
const yearToX = (y) => (y - MIN_YEAR) * state.scale;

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
    render();
  });
}

function matchesFilter(ev) {
  if (state.era !== "全部" && ev.era !== state.era) return false;
  if (!state.query) return true;
  const q = state.query.toLowerCase();
  return (
    ev.title.toLowerCase().includes(q) ||
    ev.summary.toLowerCase().includes(q) ||
    ev.tags.some((t) => t.toLowerCase().includes(q))
  );
}

function render() {
  const totalWidth = Math.max(900, (MAX_YEAR - MIN_YEAR) * state.scale);
  $("stage").style.width = `${totalWidth}px`;

  // 刻度
  const step = state.scale >= 3.5 ? 200 : state.scale >= 1.8 ? 500 : 1000;
  const ticks = [];
  for (let y = Math.ceil(MIN_YEAR / step) * step; y <= MAX_YEAR; y += step) {
    ticks.push(`<div class="tick" style="left:${yearToX(y)}px">${fmtYear(y)}</div>`);
  }
  $("ruler").innerHTML = ticks.join("");

  const filtered = HISTORY_EVENTS.filter(matchesFilter);
  $("countLabel").textContent = `${filtered.length} / ${HISTORY_EVENTS.length} 条事件`;

  const selectedEv = HISTORY_EVENTS.find((e) => e.id === state.selectedId);
  const selectedCentury = selectedEv ? centuryOf(selectedEv.startYear) : null;

  // 泳道
  $("lanes").innerHTML = REGIONS.map((region) => {
    const hidden = !state.visibleRegions.has(region);
    const list = filtered
      .filter((e) => e.region === region)
      .sort((a, b) => a.startYear - b.startYear);

    let lastRight = -Infinity;
    const cards = list.map((ev) => {
      const left = yearToX(ev.startYear);
      const row = left < lastRight + 8 ? 1 : 0;
      lastRight = Math.max(lastRight, left + 148);
      const sameC = selectedEv && ev.id !== selectedEv.id && centuryOf(ev.startYear) === selectedCentury;
      const active = ev.id === state.selectedId;
      const yearText = ev.endYear !== ev.startYear
        ? `${fmtYear(ev.startYear)}–${fmtYear(ev.endYear)}`
        : fmtYear(ev.startYear);
      return `
        <button class="event-card row-${row} ${sameC ? "same-century" : ""} ${active ? "active" : ""}"
                data-id="${ev.id}" style="left:${left}px" type="button">
          <div class="ev-year">${yearText}</div>
          <div class="ev-title">${ev.title}</div>
        </button>
      `;
    }).join("");

    return `
      <section class="lane ${hidden ? "hidden" : ""}" data-region="${region}">
        <div class="lane-label">${region}</div>
        <div class="events-layer">${cards}</div>
      </section>
    `;
  }).join("");
}

function openDrawer(id) {
  const ev = HISTORY_EVENTS.find((e) => e.id === id);
  if (!ev) return;
  state.selectedId = id;
  render();

  const c = centuryOf(ev.startYear);
  const cLabel = c < 0 ? `公元前 ${Math.abs(c)} 世纪` : `公元 ${c} 世纪`;
  $("drawerMeta").innerHTML = `
    <span class="badge">${ev.region}</span>
    <span class="badge">${ev.era}</span>
    <span>${fmtYear(ev.startYear)}${ev.endYear !== ev.startYear ? "–" + fmtYear(ev.endYear) : ""}</span>
    <span>· ${cLabel}</span>
  `;
  $("drawerTitle").textContent = ev.title;
  $("drawerSummary").textContent = ev.summary;
  $("drawerImpact").textContent = `历史影响：${ev.impact}`;

  const peers = HISTORY_EVENTS.filter(
    (other) => other.id !== ev.id && other.region !== ev.region && centuryOf(other.startYear) === c
  );

  $("peerTitle").textContent = `同世纪其他地区对照（${cLabel}，共 ${peers.length} 条）`;
  $("peerList").innerHTML = peers.length
    ? peers.map((p) => `
        <button class="peer-item" data-id="${p.id}" type="button">
          <span><strong>${p.region}</strong> · ${p.title}</span>
          <span style="color:var(--muted);font-size:12px;">${fmtYear(p.startYear)}</span>
        </button>
      `).join("")
    : `<div style="font-size:13px;color:var(--muted);">该世纪其余 5 个地区暂无收录节点。</div>`;

  $("backdrop").classList.add("open");
  $("drawer").classList.add("open");
}

function closeDrawer() {
  $("backdrop").classList.remove("open");
  $("drawer").classList.remove("open");
}

// 事件绑定
$("eraBar").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-era]");
  if (!btn) return;
  state.era = btn.dataset.era;
  document.querySelectorAll("#eraBar .chip").forEach((el) => el.classList.toggle("active", el === btn));
  render();
});

document.querySelector(".zoom-group").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-scale]");
  if (!btn) return;
  state.scale = Number(btn.dataset.scale);
  document.querySelectorAll(".zoom-group button").forEach((el) => el.classList.toggle("active", el === btn));
  render();
});

$("searchInput").addEventListener("input", (e) => {
  state.query = e.target.value.trim();
  render();
});

$("lanes").addEventListener("click", (e) => {
  const card = e.target.closest(".event-card");
  if (!card) return;
  openDrawer(card.dataset.id);
});

$("peerList").addEventListener("click", (e) => {
  const item = e.target.closest(".peer-item");
  if (!item) return;
  const target = HISTORY_EVENTS.find((x) => x.id === item.dataset.id);
  if (target) {
    state.visibleRegions.add(target.region);
    document.querySelectorAll("#regionBar .chip").forEach((el) =>
      el.classList.toggle("active", state.visibleRegions.has(el.dataset.region))
    );
    openDrawer(target.id);
    const x = Math.max(0, yearToX(target.startYear) - 120);
    $("stageWrap").scrollTo({ left: x, behavior: "smooth" });
  }
});

$("backdrop").addEventListener("click", closeDrawer);

// 底部抽屉下滑关闭支持
let touchStartY = 0;
$("drawer").addEventListener("touchstart", (e) => {
  touchStartY = e.touches[0].clientY;
}, { passive: true });
$("drawer").addEventListener("touchend", (e) => {
  if (e.changedTouches[0].clientY - touchStartY > 75 && $("drawer").scrollTop <= 0) {
    closeDrawer();
  }
}, { passive: true });

initRegionChips();
render();
// 初始定位到公元前 500 年附近，方便先看到古代与近现代过渡
$("stageWrap").scrollLeft = Math.max(0, yearToX(-500) - 80);
