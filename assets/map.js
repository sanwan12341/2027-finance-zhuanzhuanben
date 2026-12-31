/* ================= 江苏升学认知地图 =================
   独立块：只读 #map-data，不触碰原有筛选与详情浮层；
   院校卡片里的「查看院校详情」仍由原有 [data-school] 委托处理。 */
(function initJiangsuMap(){
  'use strict';
  const raw = document.getElementById('map-data');
  const root = document.getElementById('mapPanel');
  if (!raw || !root) return;
  let booted = false, pending = null;
  async function ensureJiangsuMap() {
    if (booted) return;
    if (pending) return pending;
    pending = (async () => {
      let text = raw.textContent;
      if (!text || !text.trim()) {
        // 启动器已并行发起数据下载时直接复用同一个 Promise，不再串行等脚本执行后才开始请求
        if (window.__mapDataPromise) {
          try { const pre = await window.__mapDataPromise; if (pre && pre.trim()) text = pre; } catch (err) {}
        }
      }
      if (!text || !text.trim()) {
        // 地图数据不入首屏 HTML：第一次进入地图时才按需下载（GitHub Pages 会 gzip）
        const res = await fetch('assets/map-data.json', {cache: 'force-cache'});
        if (!res.ok) throw new Error('map-data HTTP ' + res.status);
        text = await res.text();
      }
      if (text) raw.textContent = text; // 留一份 DOM 文本供调试与自动化测试读取
      let data;
      try { data = JSON.parse(text); } catch (err) { throw new Error('map-data JSON 解析失败'); }
      bootMap(data);
      booted = true;
    })();
    try { await pending; } catch (err) { pending = null; if (window.console) console.error('[认知地图] 加载失败', err); }
  }
  window.__ensureJiangsuMap = ensureJiangsuMap;
  ensureJiangsuMap();

  function bootMap(MD) {
  const svg = document.getElementById('mapSvg');
  const stage = document.getElementById('mapStage');
  if (!svg || !stage || !MD.schools) return;
  const geo = document.getElementById('mapViewport');
  const layerAreas = document.getElementById('layerAreas');
  const layerMetro = document.getElementById('layerMetro');
  const layerHsr = document.getElementById('layerHsr');
  const layerDynamic = document.getElementById('layerDynamic');
  const layerLabels = document.getElementById('layerLabels');
  // 动态层拆成持久子层：站点节点复用，不再每帧对上百个节点做 innerHTML 解析
  layerDynamic.innerHTML = '<g id="dynCity"></g><g id="dynStationRail" class="map-lod map-lod--station"></g><g id="dynStationMetro" class="map-lod map-lod--metroStation"></g><g id="dynPrimary"></g><g id="dynTop"></g>';
  const dynCity = document.getElementById('dynCity');
  const dynStationRail = document.getElementById('dynStationRail');
  const dynStationMetro = document.getElementById('dynStationMetro');
  const dynPrimary = document.getElementById('dynPrimary');
  const dynTop = document.getElementById('dynTop');
  const stationPool = new Map();
  const clipPathPath = document.getElementById('mapCityClipPath');
  const card = document.getElementById('mapCard');
  const hintEl = document.getElementById('mapHint');
  const citySelect = document.getElementById('mapCitySelect');
  const cityFilter = document.getElementById('mapCityFilter');
  const schoolsList = document.getElementById('mapSchoolsList');
  const schoolsToggle = document.getElementById('mapSchoolsToggle');
  const searchWrap = document.getElementById('mapSearch');
  const input = document.getElementById('mapSearchInput');
  const clearBtn = document.getElementById('mapSearchClear');
  const suggest = document.getElementById('mapSuggest');
  const chips = Array.from(root.querySelectorAll('.map-chip'));

  const MAX_Z = 8, MIN_Z = 0, PAD = 26;
  const D2R = Math.PI / 180, K0 = 1000;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const fmt = (n, d) => Number(n).toFixed(d);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  /* ---------- 经纬度 → 平面世界坐标（Web 墨卡托，单位任意，仅用于绘制） ---------- */
  function project(lon, lat) {
    return [lon * D2R * K0, -Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2)) * K0];
  }

  /* ---------- 图层元信息 ---------- */
  const TRAIN = '<path d="M8 3h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zM5 10h14M9 14h.01M15 14h.01M8 20l2-3M16 20l-2-3M7 20h10"/>';
  const GLYPH = {
    school: '<path d="M12 3 2 8l10 5 10-5-10-5zM6 10.5V16c0 1.6 2.7 3 6 3s6-1.4 6-3v-5.5"/>',
    airport: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
    attraction: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10zM2 21c0-3 1.5-7 6-9"/>',
    business: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4H6zM3 6h18M16 10a4 4 0 0 1-8 0"/>',
    mall: '<path d="M3 9l1.5-5h15L21 9M4 9v11h16V9M9 20v-6h6v6"/>',
    city: '<path d="M3 21h18M5 21V7l7-4 7 4v14M9 10h.01M12 10h.01M15 10h.01M9 14h.01M12 14h.01M15 14h.01M10 21v-3h4v3"/>',
    hsr: TRAIN, metro: TRAIN, station: TRAIN, metroStation: TRAIN
  };
  const META = {
    school: {label: '院校', color: 'var(--map-school)'},
    hsr: {label: '高铁', color: 'var(--map-hsr)'},
    metro: {label: '地铁', color: 'var(--map-metro)'},
    airport: {label: '机场', color: 'var(--map-airport)'},
    station: {label: '铁路站', color: 'var(--map-hsr)'},
    metroStation: {label: '地铁站', color: 'var(--map-metro)'},
    attraction: {label: '景点', color: 'var(--map-attraction)'},
    business: {label: '商圈', color: 'var(--map-business)'},
    mall: {label: '商场', color: 'var(--map-mall)'},
    city: {label: '城市', color: 'var(--map-city-dot)'}
  };
  const glyphSvg = type => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPH[type] || ''}</svg>`;

  /* 各城地铁配色：取近似真实线色，同时在浅色陆地与深色夜间底图上保持可读 */
  const METRO_COLORS = {
    '南京': {'1': '#2f7cf6', '2': '#ef4444', '3': '#10b981', '4': '#8b5cf6', '5': '#f59e0b', '6': '#06b6d4', '7': '#ec4899', '10': '#14b8a6', 'S1': '#84cc16', 'S2': '#f43f5e', 'S3': '#d97706', 'S6': '#a855f7', 'S7': '#fb7185', 'S8': '#d946ef', 'S9': '#0891b2'},
    '苏州': {'1': '#16a34a', '2': '#ef4444', '3': '#f97316', '4': '#2563eb', '5': '#14b8a6', '6': '#a855f7', '7': '#f472b6', '8': '#ca8a04', '11': '#0ea5e9'},
    '无锡': {'1': '#ef4444', '2': '#2563eb', '3': '#f59e0b', '4': '#10b981', 'S1': '#8b5cf6'},
    '常州': {'1': '#ef4444', '2': '#2563eb'},
    '徐州': {'1': '#ef4444', '2': '#2563eb', '3': '#10b981', '6': '#f59e0b'},
    '南通': {'1': '#ef4444', '2': '#2563eb'}
  };
  const FALLBACK_COLORS = ['#2f7cf6', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#14b8a6', '#ec4899', '#0ea5e9'];
  const metroColor = (m, idx) => (METRO_COLORS[m.city] && METRO_COLORS[m.city][m.code]) || FALLBACK_COLORS[idx % FALLBACK_COLORS.length];

  /* 默认图层：院校 / 铁路 / 地铁 / 机场 / 城市常开；景点、商圈按需打开。
     hsr 代表整组「铁路线 + 铁路车站」，metro 代表整组「地铁线 + 地铁站」；车站随缩放平滑显隐。 */
  const layers = {school: true, hsr: true, metro: true, airport: true, attraction: false, business: false, mall: false, city: true};
  let activeCity = '';             // '' = 全省；否则为设区市简称（如「南京」），只显示该市范围内的地点
  // 定位用的目标比例尺（像素 / 世界坐标单位），与视口尺寸无关：地图页在桌面是大画布，在手机是小画布。
  const FOCUS_SCALE = {school: 111, station: 84, metroStation: 146, airport: 42, attraction: 97, business: 97, mall: 100};
  const zForScale = (scale, fit) => Math.min(MAX_Z, Math.max(MIN_Z, Math.log2(scale / fit)));
  // 站点类型 → 所属筛选组（铁路组同时管高铁线、火车站；地铁组同时管地铁线、地铁站）
  const layerOf = type => type === 'station' ? 'hsr' : type === 'metroStation' ? 'metro' : type;
  const isRailOnly = () => layers.hsr && ['school', 'metro', 'airport', 'attraction', 'business', 'mall', 'city'].every(k => !layers[k]);

  /* ---------- 地图页左栏：31 所院校名录 ---------- */
  function renderSchoolList() {
    if (!schoolsList) return;
    const cityIndex = {};
    (MD.cities || []).forEach((c, i) => { cityIndex[c.short] = i; });
    const rows = MD.schools.map((s, i) => ({s, i})).sort((a, b) => (cityIndex[a.s.city] ?? 99) - (cityIndex[b.s.city] ?? 99) || a.s.name.localeCompare(b.s.name, 'zh-CN'));
    schoolsList.innerHTML = rows.map(({s, i}) => `<button class="map-school-item" type="button" data-map-school="${i}" aria-pressed="false" aria-label="${esc(s.name)}，${esc(s.cityLabel || s.city)}，点击在地图上定位"><span class="map-school-item__pin">${glyphSvg('school')}</span><span class="map-school-item__txt"><span class="map-school-item__name">${esc(s.name)}</span><span class="map-school-item__meta">${esc(s.cityLabel || s.city)} · ${esc(s.nature || '院校')}</span></span><span class="map-school-item__score" title="预测分区间">${esc(s.predRange || '')}</span></button>`).join('');
  }
  function syncSchoolList() {
    if (!schoolsList) return;
    schoolsList.querySelectorAll('.map-school-item').forEach(b => {
      const on = !!(selected && selected.type === 'school' && selected.idx === Number(b.dataset.mapSchool));
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
      if (on) b.scrollIntoView({block: 'nearest'});
    });
  }
  function setSchoolsOpen(open) {
    root.classList.toggle('is-schools-open', !!open);
    if (schoolsToggle) schoolsToggle.setAttribute('aria-expanded', String(!!open));
  }
  function selectSchool(idx) {
    const s = MD.schools[idx]; if (!s) return;
    layers.school = true;
    updateLayerVisibility();
    setSchoolsOpen(false);
    openItem('school', idx, {zoom: true});
  }

  /* ---------- 预处理：投影、路径、总边界、各市边界 ---------- */
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  function track(x, y) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  function pathD(paths) {
    return paths.map(ring => ring.map((p, i) => {
      const w = project(p[0], p[1]);
      return (i ? 'L' : 'M') + fmt(w[0], 4) + ' ' + fmt(w[1], 4);
    }).join('')).join('');
  }
  const cityBounds = {};
  const cityTitles = {};
  (MD.boundary || []).forEach(b => {
    b._d = '';
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    // 数据形如 polys[多边形][环][点]；每个多边形可有多个环（含内环），逐环闭合成子路径。
    (b.polys || []).forEach(rings => {
      (rings || []).forEach(ring => {
        ring.forEach((p, i) => {
          const w = project(p[0], p[1]); track(w[0], w[1]);
          if (w[0] < x0) x0 = w[0]; if (w[0] > x1) x1 = w[0]; if (w[1] < y0) y0 = w[1]; if (w[1] > y1) y1 = w[1];
          b._d += (i ? 'L' : 'M') + fmt(w[0], 4) + ' ' + fmt(w[1], 4);
        });
        b._d += 'Z';
      });
    });
    cityBounds[b.short] = [x0, y0, x1, y1];
  });
  if (!isFinite(minX)) { minX = 2000; maxX = 2100; minY = -600; maxY = -500; }
  const provW = Math.max(maxX - minX, 1e-6), provH = Math.max(maxY - minY, 1e-6);
  const provCX = (minX + maxX) / 2, provCY = (minY + maxY) / 2;

  const POINT_KEYS = ['schools', 'stations', 'metroStations', 'airports', 'attractions', 'business', 'malls'];
  POINT_KEYS.forEach(key => (MD[key] || []).forEach(it => {
    const w = project(it.lon, it.lat); it.wx = w[0]; it.wy = w[1];
  }));
  (MD.cities || []).forEach(c => {
    const w = project(c.center[0], c.center[1]); c._wx = w[0]; c._wy = w[1];
    cityTitles[c.short] = c.name;
  });
  const TYPE_KEY = {school: 'schools', station: 'stations', metroStation: 'metroStations', airport: 'airports', attraction: 'attractions', business: 'business', mall: 'malls'};
  const itemOf = (type, idx) => ({school: MD.schools, station: MD.stations || [], metroStation: MD.metroStations || [], airport: MD.airports || [], attraction: MD.attractions || [], business: MD.business || [], mall: MD.malls || []}[type] || [])[idx];

  /* ---------- 静态几何：行政区域、地铁、高铁 ---------- */
  layerAreas.innerHTML = (MD.boundary || []).map(b => `<path class="map-area" data-map-area="${b.short}" d="${b._d}"><title>${esc(cityTitles[b.short] || b.short)}</title></path>`).join('');
  // 先投影出线路路径，再写入 DOM——顺序颠倒会让高铁线拿到 undefined。
  (MD.hsr || []).forEach(h => { h._d = pathD(h.paths || []); });
  layerHsr.innerHTML = (MD.hsr || []).map(h => `<g class="map-rail map-rail--hsr" data-map-hsr="${h.id}"><path class="map-line map-line--casing" d="${h._d}"/><path class="map-line map-line--hsr" d="${h._d}"/><path class="map-line-hit" d="${h._d}"/></g>`).join('');
  layerMetro.innerHTML = (MD.metro || []).map((m, idx) => {
    m._d = pathD(m.paths || []); m._color = metroColor(m, idx);
    return `<g class="map-rail map-rail--metro" data-map-metro="${idx}"><path class="map-line map-line--casing" d="${m._d}"/><path class="map-line map-line--metro" style="stroke:${m._color}" d="${m._d}"/><path class="map-line-hit" d="${m._d}"/></g>`;
  }).join('');

  /* ---------- 视图状态 ---------- */
  let W = 0, H = 0, sFit = 1, hasSized = false;
  const view = {z: 0, cx: provCX, cy: provCY};
  const getS = () => sFit * Math.pow(2, view.z);
  let selected = null;            // {type, idx} | {type:'hsr', key} | {type:'metro', idx} | {type:'city', key}
  let animId = 0, dynRaf = 0;

  function clampView() {
    if (!hasSized) return;
    const s = getS();
    // 单市隔离时以该市行政边界为平移约束，才能把整座城市放到详情卡上方的可用区域；
    // 省域视图仍以江苏全省边界约束。
    const cb = activeCity && cityBounds[activeCity] ? cityBounds[activeCity] : null;
    const m = cb ? 0 : 24;
    const bx0 = (cb ? cb[0] : minX) * s, bx1 = (cb ? cb[2] : maxX) * s;
    let tx = W / 2 - view.cx * s;
    if (cb && bx1 - bx0 <= W - 2 * m) tx = Math.min(W - m - bx1, Math.max(m - bx0, tx));
    else if (bx1 - bx0 <= W - 2 * m) tx = (W - (bx0 + bx1)) / 2;
    else tx = Math.min(m - bx0, Math.max(W - m - bx1, tx));
    view.cx = (W / 2 - tx) / s;
    const by0 = (cb ? cb[1] : minY) * s, by1 = (cb ? cb[3] : maxY) * s;
    let ty = H / 2 - view.cy * s;
    if (cb && by1 - by0 <= H - 2 * m) ty = Math.min(H - m - by1, Math.max(m - by0, ty));
    else if (by1 - by0 <= H - 2 * m) ty = (H - (by0 + by1)) / 2;
    else ty = Math.min(m - by0, Math.max(H - m - by1, ty));
    view.cy = (H / 2 - ty) / s;
  }
  function applyGeometry() {
    if (!hasSized) return;
    const s = getS(), tx = W / 2 - view.cx * s, ty = H / 2 - view.cy * s;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    geo.setAttribute('transform', `matrix(${fmt(s, 6)} 0 0 ${fmt(s, 6)} ${fmt(tx, 2)} ${fmt(ty, 2)})`);
  }
  function screenToWorld(px, py) {
    const s = getS();
    return {x: view.cx + (px - W / 2) / s, y: view.cy + (py - H / 2) / s};
  }
  function stopAnimation() { if (animId) { cancelAnimationFrame(animId); animId = 0; } }
  function animateTo(target, duration = 380) {
    if (!hasSized) return;
    stopAnimation();
    target.z = Math.min(MAX_Z, Math.max(MIN_Z, target.z));
    const from = {z: view.z, cx: view.cx, cy: view.cy};
    if (reduce.matches || duration <= 0) {
      view.z = target.z; view.cx = target.cx; view.cy = target.cy; clampView(); applyGeometry(); renderDynamic(); return;
    }
    const t0 = performance.now();
    function step(now) {
      const t = Math.min(1, (now - t0) / duration);
      const e = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      view.z = from.z + (target.z - from.z) * e;
      view.cx = from.cx + (target.cx - from.cx) * e;
      view.cy = from.cy + (target.cy - from.cy) * e;
      clampView(); applyGeometry();
      if (t < 1) { animId = requestAnimationFrame(step); renderDynamic(); }
      else { animId = 0; renderDynamic(); }
    }
    animId = requestAnimationFrame(step);
  }
  function onResize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (w < 40 || h < 40) return;
    const wasSized = hasSized, oldFit = sFit, oldZ = view.z;
    W = w; H = h;
    sFit = Math.min((W - 2 * PAD) / provW, (H - 2 * PAD) / provH);
    if (!wasSized) { hasSized = true; view.z = 0; view.cx = provCX; view.cy = provCY; }
    else if (isFinite(oldFit) && oldFit > 0) {
      // 窗口/屏幕尺寸变化时保持同一绝对比例尺，而不是让 z 相对新的 fit 突然放大或缩小。
      view.z = Math.min(MAX_Z, Math.max(MIN_Z, oldZ + Math.log2(oldFit / sFit)));
    }
    clampView(); applyGeometry(); renderDynamic();
  }
  function zoomAroundPoint(px, py, factor) {
    if (!hasSized) return;
    stopAnimation();
    const s = getS(), w = screenToWorld(px, py);
    const nz = Math.min(MAX_Z, Math.max(MIN_Z, view.z + Math.log2(factor)));
    const ns = sFit * Math.pow(2, nz);
    view.z = nz; view.cx = w.x - (px - W / 2) / ns; view.cy = w.y - (py - H / 2) / ns;
    clampView(); applyGeometry(); scheduleRender();
  }
  function zoomButton(factor) {
    if (!hasSized) return;
    const nz = Math.min(MAX_Z, Math.max(MIN_Z, view.z + Math.log2(factor)));
    // 以当前地图视口中心为不动点：屏幕中心对应的世界坐标恒为 (view.cx, view.cy)。
    // 不再使用偏上的锚点，也不切换焦点，因此 + / − 只会平滑地围绕当前中心收放。
    animateTo({z: nz, cx: view.cx, cy: view.cy}, 300);
  }
  function resetView() {
    if (activeCity) setCityFilter('', {focus: false});
    animateTo({z: 0, cx: provCX, cy: provCY}, 420);
  }
  function zoomToBounds(b, padding = 54, maxZoom = 7, duration = 420) {
    if (!hasSized || !b) return;
    const pad = padding, bw = Math.max(b[2] - b[0], 1e-9), bh = Math.max(b[3] - b[1], 1e-9);
    const sTarget = Math.min((W - 2 * pad) / bw, (H - 2 * pad) / bh);
    let z = Math.log2(sTarget / sFit);
    if (!isFinite(z)) z = maxZoom;
    z = Math.min(maxZoom, Math.max(MIN_Z, z));
    animateTo({z, cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2}, duration);
  }
  function zoomToCity(short, duration = 560) {
    const b = cityBounds[short];
    if (!b || !hasSized) return;
    const pad = 68, bw = Math.max(b[2] - b[0], 1e-9), bh = Math.max(b[3] - b[1], 1e-9);
    let z = Math.log2(Math.min((W - 2 * pad) / bw, (H - 2 * pad) / bh) / sFit);
    if (!isFinite(z)) z = zForScale(105, sFit);
    // 大城市（南京、苏州等）的行政边界很大：至少落到城市核心尺度，才能看到地铁站与街区；
    // 小城市则按边界自适应，最深不超过 155 px/世界单位。
    z = Math.max(z, zForScale(105, sFit));
    z = Math.min(z, zForScale(155, sFit));
    animateTo({z: Math.max(MIN_Z, z), cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2}, duration);
  }
  // 选中院校时的城市全貌取景：完整容纳整座设区市的行政边界（留出呼吸边距），不放大到校区街道尺度
  function zoomToCityFull(short, duration = 520) {
    const b = cityBounds[short];
    if (!b || !hasSized) return;
    const bw = Math.max(b[2] - b[0], 1e-9), bh = Math.max(b[3] - b[1], 1e-9);
    // 详情卡出现时，把整座城市放进卡片上方仍完全可见的区域，避免城市南部被卡片遮住
    let availH = H;
    if (!card.hidden) {
      const sr = svg.getBoundingClientRect(), cr = card.getBoundingClientRect();
      if (cr.width > 0 && cr.height > 0) {
        const cardTop = cr.top - sr.top;
        if (cardTop > 120) availH = Math.min(availH, cardTop - 8);
      }
    }
    const pad = W < 520 ? 24 : 36;
    let z = Math.log2(Math.min((W - 2 * pad) / bw, (availH - 2 * pad) / bh) / sFit);
    if (!isFinite(z)) z = MIN_Z;
    z = Math.min(zForScale(80, sFit), Math.max(MIN_Z, z));
    const s = sFit * Math.pow(2, z);
    const cx = (b[0] + b[2]) / 2;
    // 目标比例尺下整个市域已远大于视口，安全地让市域中心落在「卡片上方可用区域」的垂直中心
    const cy = (b[1] + b[3]) / 2 + (H / 2 - availH / 2) / s;
    animateTo({z, cx, cy}, duration);
  }
  function panBy(dx, dy) {
    if (!hasSized) return;
    const s = getS();
    view.cx -= dx / s; view.cy -= dy / s;
    clampView(); applyGeometry(); scheduleRender();
  }
  let dynRafPending = 0;
  function scheduleRender() {
    if (dynRafPending) return;
    dynRafPending = requestAnimationFrame(() => { dynRafPending = 0; renderDynamic(); });
  }

  /* ---------- 动态层：城市标签、点位、聚合 ---------- */
  const registry = [];
  function markerHTML(type, idx, it, x, y, isSel) {
    const meta = META[type], name = esc(it.name);
    const cls = 'map-marker' + (type === 'school' ? ' map-marker--pin' : ' map-marker--dot') + (isSel ? ' is-selected' : '');
    const aria = esc(`${meta.label}：${it.name}`);
    const pos = `transform="translate(${fmt(x, 1)} ${fmt(y, 1)})"`;
    if (type === 'school') {
      const halo = isSel ? `<circle class="map-halo" cx="${fmt(x, 1)}" cy="${fmt(y - 15, 1)}" r="16"/>` : '';
      return `${halo}<g class="${cls}" data-map-open="school:${idx}" tabindex="0" role="button" aria-label="${aria}" ${pos} style="--c:${meta.color}"><g class="map-marker__inner"><g class="map-marker__shape"><path d="M0 0C-2.2 -3.2 -9 -10.2 -9 -17A9 9 0 1 1 9 -17C9 -10.2 2.2 -3.2 0 0Z"/><g class="map-marker__ic" transform="translate(-6 -23) scale(.5)" style="stroke-width:2.6">${GLYPH.school}</g></g></g></g>`;
    }
    const R = type === 'airport' ? 10 : type === 'attraction' ? 5.2 : (type === 'business' || type === 'mall') ? 4.6 : type === 'station' ? 4.4 : type === 'metroStation' ? 3.2 : 3.6;
    const halo = isSel ? `<circle class="map-halo" cx="${fmt(x, 1)}" cy="${fmt(y, 1)}" r="${fmt(R + 6, 1)}"/>` : '';
    if (type === 'airport') {
      return `${halo}<g class="${cls}" data-map-open="${type}:${idx}" tabindex="0" role="button" aria-label="${aria}" ${pos} style="--c:${meta.color}"><g class="map-marker__inner"><g class="map-marker__shape"><circle r="${R}"/><g class="map-marker__ic" transform="translate(-6 -6) scale(.5)" style="stroke-width:2.6">${GLYPH.airport}</g></g></g></g>`;
    }
    // 轻量点位（地铁站 / 铁路站 / 商圈 / 商场 / 景点）：每帧重建时只保留两层最简结构，移动端显著减负
    return `${halo}<g class="${cls}" data-map-open="${type}:${idx}" tabindex="0" role="button" aria-label="${aria}" ${pos} style="--c:${meta.color}"><circle class="map-marker__dot" r="${R}"/></g>`;
  }
  /* ---------- 地名自动浮现：持久化 SVG 文字节点 + 缩放阈值 + 避让排布 ---------- */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const labelPool = new Map();
  const LABEL_SIZE = {school: 11.5, station: 10, airport: 11, mall: 11, attraction: 11, business: 10.5, metroStation: 10};
  const LABEL_GAP = {school: 32, station: 12, airport: 19, mall: 12, attraction: 12, business: 12, metroStation: 10};
  // 详细地点在放大到有空间时浮现：比例尺为「像素 / 世界坐标单位」
  const OPTIONAL_LABEL_SCALE = {airport: 30, mall: 38, business: 34, attraction: 44, metroStation: 84};
  function labelNode(type, idx, name) {
    const key = type + ':' + idx;
    let o = labelPool.get(key);
    if (o) return o;
    const wrap = document.createElementNS(SVG_NS, 'g');
    wrap.setAttribute('class', 'map-label-wrap map-label-wrap--' + type);
    wrap.setAttribute('data-map-label', key);
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('class', 'map-label map-label--' + type);
    text.textContent = name;
    wrap.appendChild(text);
    layerLabels.appendChild(wrap);
    o = {wrap, text, shown: false, desired: false, isNew: true};
    labelPool.set(key, o);
    return o;
  }
  function labelWidth(name, size) {
    let w = 0;
    for (const ch of String(name)) w += ch.charCodeAt(0) > 255 ? size : size * 0.58;
    return w;
  }
  function boxesHit(a, b) { return !(a.x1 < b.x0 || a.x0 > b.x1 || a.y1 < b.y0 || a.y0 > b.y1); }
  function renderLabels(cands, cityBoxes) {
    if (!layerLabels) return;
    const occupied = cityBoxes.slice();
    // 右上角缩放控件区域留空
    occupied.push({x0: W - 68, x1: W, y0: 0, y1: 178});
    const desired = new Set();
    const s = getS();
    const optionalCap = W < 520 ? 18 : 48;
    let optionalShown = 0;
    // 动画 / 手势进行中只更新必显文字与已经浮现的文字；详细地点的新标签等画面稳定后再做碰撞布局并淡入，
    // 避免在最吃紧的缩放帧里批量创建几十个文字节点造成掉帧。
    const transient = !!animId || (typeof pointers !== 'undefined' && pointers.size > 0) || stage.classList.contains('is-dragging');
    const prio = c => c.selected ? 0 : c.type === 'school' ? 1 : c.type === 'station' ? 2 : c.type === 'airport' ? 3 : c.type === 'mall' ? 4 : c.type === 'attraction' ? 5 : c.type === 'business' ? 6 : 7;
    const sorted = cands.slice().sort((a, b) => prio(a) - prio(b));
    for (const c of sorted) {
      const type = c.type, size = LABEL_SIZE[type] || 11;
      let forced = !!c.selected;
      if (type === 'school') forced = true;                       // 学校：只要有独立定位针，文字一定显示
      else if (type === 'station') forced = c.selected || c.opacity >= 0.35; // 高铁站 / 火车站：随站点可见即完整标注
      else if (c.selected) forced = true;
      else if (!(s >= (OPTIONAL_LABEL_SCALE[type] || 1e9))) continue; // 机场/商场/景点/商圈/地铁站等详细地点：到比例尺阈值才浮现，缩小时淡出
      if (!forced && transient) {
        const prev = labelPool.get(type + ':' + c.idx);
        if (prev && prev.desired) forced = true; else continue;
      }
      const isOptional = !(type === 'school' || type === 'station' || c.selected);
      if (isOptional && optionalShown >= optionalCap) continue;
      const it = itemOf(type, c.idx); if (!it && !c.name) continue;
      const name = c.name || (it && it.name) || '';
      if (!name) continue;
      const w = labelWidth(name, size), h = size;
      // 靠边的文字做小幅水平收拢，保证仍在该地点正上方附近且完整可读
      const lx = Math.min(W - w / 2 - 4, Math.max(w / 2 + 4, c.x));
      const baseLy = Math.max(h + 4, c.y - (LABEL_GAP[type] || 12));
      const boxAt = ly => ({x0: lx - w / 2 - 3, x1: lx + w / 2 + 3, y0: ly - h - 2, y1: ly + 3});
      let chosen = null, firstBox = null;
      // 必显文字若与上方文字相撞，优先向上错层仍保持「在点位上方」；实在无空位也回落原位，保证绝不丢失
      const levels = forced ? (c.selected ? [0, h + 4, 2 * (h + 4)] : [0, h + 5, 2 * (h + 5), 3 * (h + 5), 4 * (h + 5)]) : [0];
      for (const up of levels) {
        const ly = baseLy - up, box = boxAt(ly);
        if (!firstBox) firstBox = {lx, ly, box};
        if (forced && box.y0 < 2) continue;
        let hit = false;
        for (const b of occupied) if (boxesHit(b, box)) { hit = true; break; }
        if (!hit) { chosen = {lx, ly, box}; break; }
        if (!forced) break;
      }
      if (!chosen) {
        if (!forced || !firstBox) continue;
        chosen = firstBox;
      }
      occupied.push(chosen.box);
      if (isOptional) optionalShown++;
      const key = type + ':' + c.idx;
      const o = labelNode(type, c.idx, name);
      desired.add(key);
      o.wrap.setAttribute('transform', `translate(${fmt(chosen.lx, 1)} ${fmt(chosen.ly, 1)})`);
      o.wrap.classList.toggle('is-selected', !!c.selected);
      o.desired = true;
      if (!o.shown) {
        o.shown = true;
        if (o.isNew) {
          o.isNew = false;
          // 新节点先以隐藏态挂入 DOM，下一帧加可见类，触发真正的淡入上浮
          requestAnimationFrame(() => { if (o.desired) o.wrap.classList.add('is-visible'); });
        } else o.wrap.classList.add('is-visible');
      }
    }
    for (const [key, o] of labelPool) {
      if (desired.has(key)) continue;
      o.desired = false;
      if (o.shown) { o.shown = false; o.wrap.classList.remove('is-visible'); }
    }
  }

  function renderDynamic() {
    if (!hasSized) return;
    const s = getS(), tx = W / 2 - view.cx * s, ty = H / 2 - view.cy * s;
    const out = [];
    const labelCands = [], cityBoxes = [];
    // ① 城市名：始终绘制在点位之下
    if (layers.city) {
      (MD.cities || []).forEach(c => {
        if (activeCity && c.short !== activeCity) return;
        const x = c._wx * s + tx, y = c._wy * s + ty;
        if (x < -40 || x > W + 40 || y < -40 || y > H + 40) return;
        const sel = selected && selected.type === 'city' && selected.key === c.short;
        // 标签抬高到聚合圆上方，避免省会与院校密集城市的名字被数字气泡盖住。
        out.push(`<g class="map-city-label${sel ? ' is-selected' : ''}" data-map-city="${c.short}" tabindex="0" role="button" aria-label="城市：${esc(c.name)}" transform="translate(${fmt(x, 1)} ${fmt(y, 1)})"><circle r="2.6"/><text x="0" y="-24" text-anchor="middle">${esc(c.short)}</text></g>`);
        const cw = labelWidth(c.short, 12) + 6;
        cityBoxes.push({x0: x - cw / 2 - 2, x1: x + cw / 2 + 2, y0: y - 24 - 13, y1: y - 21});
      });
    }
    const labelsHtml = out.join('');
    out.length = 0;

    // ② 车站随缩放平滑显隐：省份全貌只保留线网，放大到城市尺度后铁路站先淡入，
    //    继续放大到街区尺度地铁站再淡入。透明度随绝对比例尺 s 连续变化，动画过程中不会突然出现/消失。
    const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    let selLodHtml = '', selLodOpacity = 0;
    const stationLayer = (type, opacity) => {
      const g = type === 'station' ? dynStationRail : dynStationMetro;
      g.style.opacity = fmt(opacity, 3);
      g.style.pointerEvents = opacity > 0.05 ? 'auto' : 'none';
      const arr = MD[TYPE_KEY[type]] || [];
      const desired = new Set();
      if (opacity > 0.002) {
        for (let i = 0; i < arr.length; i++) {
          const it = arr[i], x = it.wx * s + tx, y = it.wy * s + ty;
          if (activeCity && (it.city || '') !== activeCity) continue;
          if (x < -24 || x > W + 24 || y < -24 || y > H + 24) continue;
          const isSel = !!(selected && selected.type === type && selected.idx === i);
          labelCands.push({type, idx: i, x, y, opacity, selected: isSel});
          const key = type + ':' + i;
          if (isSel) {
            const old = stationPool.get(key);
            if (old && old.parentNode === g) g.removeChild(old);
            selLodHtml += markerHTML(type, i, it, x, y, true);
            selLodOpacity = Math.max(selLodOpacity, opacity);
            continue;
          }
          let el = stationPool.get(key);
          if (!el) {
            const holder = document.createElementNS(SVG_NS, 'g');
            holder.innerHTML = markerHTML(type, i, it, 0, 0, false);
            el = holder.firstElementChild;
            stationPool.set(key, el);
          }
          if (el.parentNode !== g) g.appendChild(el);
          el.setAttribute('transform', `translate(${fmt(x, 1)} ${fmt(y, 1)})`);
          desired.add(key);
        }
      }
      // 只保留当前帧真正可见的站点节点；离开视野的从 DOM 摘除但留在对象池里复用
      for (const [key, el] of stationPool) if (key.startsWith(type + ':') && !desired.has(key) && el.parentNode === g) g.removeChild(el);
    };
    // 阈值用绝对比例尺 s（像素/世界单位）：桌面全幅与手机小屏在同一比例尺下显示同样细致的层级。
    const railOnly = isRailOnly();
    // 仅选「铁路」时是全省铁路专题：线路与 79 座铁路站在省域尺度全部直接可读，无需再放大。
    dynStationRail.style.display = layers.hsr ? '' : 'none';
    dynStationMetro.style.display = layers.metro ? '' : 'none';
    stationLayer('station', layers.hsr ? (railOnly ? 1 : smooth(19, 32, s)) : 0);
    stationLayer('metroStation', layers.metro ? smooth(68, 111, s) : 0);
    // 站点按缩放分级显隐；用一句轻提示告诉用户放大后还能看到什么（有详情卡时自动让位）。
    if (hintEl) {
      // 到「肉眼已经清晰可见」的比例尺就收起提示，而不是等透明度到 100% 才收起。
      const railPending = layers.hsr && !railOnly && s < 28, metroPending = layers.metro && s < 100;
      const msg = railPending && metroPending ? '放大可查看铁路站与地铁站' : railPending ? '放大可查看铁路站' : metroPending ? '放大可查看地铁站' : '';
      if (hintEl.textContent !== msg) hintEl.textContent = msg;
      hintEl.classList.toggle('is-visible', !!msg);
    }

    // ③ 其余点图层按屏幕距离统一聚合：不同图层共用一个簇，避免多色圆点相互遮挡。
    //    单一类型的簇沿用该类型颜色；混合簇用中性色，并在 title 里给出构成。
    registry.length = 0;
    const ORDER = ['airport', 'mall', 'attraction', 'business', 'school'];
    const R = 20;
    const points = [];
    ORDER.forEach(type => {
      if (!layers[type]) return;
      (MD[TYPE_KEY[type]] || []).forEach((it, idx) => {
        if (activeCity && (it.city || '') !== activeCity) return;
        points.push({type, idx, wx: it.wx, wy: it.wy});
      });
    });
    const groups = [];
    points.forEach(pt => {
      const x = pt.wx * s + tx, y = pt.wy * s + ty;
      const isSel = !!(selected && selected.type === pt.type && selected.idx === pt.idx);
      if (isSel) { groups.push({members: [pt], ax: x, ay: y, forced: true}); return; }
      let best = -1, bd = R;
      for (let j = 0; j < groups.length; j++) {
        const g = groups[j];
        if (g.forced) continue;
        const d = Math.hypot(x - g.ax, y - g.ay);
        if (d < bd) { bd = d; best = j; }
      }
      if (best >= 0) groups[best].members.push(pt);
      else groups.push({members: [pt], ax: x, ay: y, forced: false});
    });
    // 选中的点位最后绘制，保证它浮在相邻簇之上。
    groups.sort((a, b) => Number(a.forced) - Number(b.forced));
    groups.forEach(g => {
      const n = g.members.length;
      if (n > 1) {
        let sx = 0, sy = 0;
        const counts = new Map();
        g.members.forEach(m => {
          sx += m.wx * s + tx; sy += m.wy * s + ty;
          counts.set(m.type, (counts.get(m.type) || 0) + 1);
        });
        sx /= n; sy /= n;
        if (sx < -40 || sx > W + 40 || sy < -40 || sy > H + 40) return;
        const r = n < 10 ? 14 : n < 30 ? 16 : n < 100 ? 18 : 20;
        const mixed = counts.size > 1;
        const parts = ORDER.filter(t => counts.has(t)).map(t => `${META[t].label} ${counts.get(t)}`);
        const color = mixed ? 'var(--map-cluster-mixed)' : META[g.members[0].type].color;
        const id = 'k' + (registry.push({members: g.members.slice()}) - 1);
        const label = mixed ? `${n} 个地点：${parts.join('、')}，点击放大查看` : `${n} 个${META[g.members[0].type].label}，点击放大查看`;
        out.push(`<g class="map-cluster${mixed ? ' map-cluster--mixed' : ''}" data-map-cluster="${id}" tabindex="0" role="button" aria-label="${esc(label)}" transform="translate(${fmt(sx, 1)} ${fmt(sy, 1)})" style="--c:${color}"><title>${esc(label)}</title><g class="map-cluster__inner"><circle class="map-cluster__halo" r="${r + 5}"/><circle class="map-cluster__body" r="${r}"/><text class="map-cluster__n" y="4.2">${n}</text></g></g>`);
      } else {
        const m = g.members[0], x = m.wx * s + tx, y = m.wy * s + ty;
        if (x < -40 || x > W + 40 || y < -40 || y > H + 40) return;
        out.push(markerHTML(m.type, m.idx, MD[TYPE_KEY[m.type]][m.idx], x, y, !!g.forced));
        labelCands.push({type: m.type, idx: m.idx, x, y, opacity: 1, selected: !!g.forced});
      }
    });
    // ④ 选中的车站绘在最上层，保证详情卡对应的点不会被其他标记压住。
    dynCity.innerHTML = labelsHtml;
    dynPrimary.innerHTML = out.join('');
    dynTop.innerHTML = selLodHtml ? `<g class="map-lod map-lod--selected" style="opacity:${fmt(selLodOpacity, 3)};pointer-events:${selLodOpacity > 0.05 ? 'auto' : 'none'}">${selLodHtml}</g>` : '';
    renderLabels(labelCands, cityBoxes);
  }
  function syncChips() {
    chips.forEach(b => b.setAttribute('aria-pressed', String(!!layers[b.dataset.layer])));
  }
  function updateLayerVisibility() {
    layerHsr.style.display = layers.hsr ? '' : 'none';
    layerMetro.style.display = layers.metro ? '' : 'none';
    syncChips();
    scheduleRender();
  }
  chips.forEach(b => b.addEventListener('click', () => {
    const name = b.dataset.layer;
    layers[name] = !layers[name];
    if (!layers[name] && selected && layerOf(selected.type) === name) {
      closeSelection(false);
    }
    updateLayerVisibility();
    // 只保留「铁路」这一组（线路 + 火车站/高铁站）时，切回全省视野展示江苏省铁路网。
    if (isRailOnly() && activeCity) setCityFilter('', {focus: true});
  }));

  /* ---------- 选中态与详情卡 ---------- */
  function syncSelectionVisuals() {
    layerAreas.querySelectorAll('.map-area.is-selected').forEach(el => el.classList.remove('is-selected'));
    layerHsr.querySelectorAll('.map-rail.is-active').forEach(el => el.classList.remove('is-active'));
    layerMetro.querySelectorAll('.map-rail.is-active').forEach(el => el.classList.remove('is-active'));
    let lineFocus = false;
    if (selected && selected.type === 'city') {
      const a = layerAreas.querySelector(`[data-map-area="${selected.key}"]`);
      if (a) a.classList.add('is-selected');
    } else if (selected && selected.type === 'hsr') {
      const el = layerHsr.querySelector(`[data-map-hsr="${selected.key}"]`);
      if (el) { el.classList.add('is-active'); lineFocus = true; }
    } else if (selected && selected.type === 'metro') {
      const el = layerMetro.querySelector(`[data-map-metro="${selected.idx}"]`);
      if (el) { el.classList.add('is-active'); lineFocus = true; }
    }
    svg.classList.toggle('has-line-focus', lineFocus);
  }
  function cardHead(type, label, color) {
    return `<div class="map-card__head"><span class="map-card__badge" style="--c:${color || META[type].color}">${glyphSvg(type)}${esc(label || META[type].label)}</span><button class="map-card__close" type="button" data-map-action="close" aria-label="关闭详情"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`;
  }
  const miniList = (ids, prefix) => `<div class="map-minis">${ids.map(({i, name}) => `<button class="map-mini" type="button" data-map-open="${prefix}:${i}">${esc(name)}</button>`).join('')}</div>`;
  function buildCard(sel) {
    if (!sel) return '';
    const type = sel.type;
    if (type === 'school') {
      const s = MD.schools[sel.idx]; if (!s) return '';
      const majors = (s.nMajors == null) ? '' : `<span class="map-fact">招生专业 <b>${esc(s.nMajors)}</b> 个</span>`;
      return cardHead(type) + `<div class="map-card__body"><h3 class="map-card__title" id="mapCardTitle">${esc(s.name)}</h3><p class="map-card__sub">${esc(s.cityLabel || s.city)} · ${esc(s.nature)}</p><div class="map-card__facts"><span class="map-fact map-fact--accent">预测分 <b>${esc(s.predRange || '—')}</b></span>${majors}</div><div class="map-card__actions"><button class="map-btn map-btn--primary" type="button" data-school="${esc(s.name)}">查看院校详情<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></div></div>`;
    }
    if (type === 'city') {
      const c = (MD.cities || []).find(x => x.short === sel.key); if (!c) return '';
      const list = MD.schools.map((s, i) => ({s, i})).filter(x => x.s.city === c.short);
      const body = `<div class="map-card__body"><h3 class="map-card__title" id="mapCardTitle">${esc(c.name)}</h3><p class="map-card__sub">江苏 · 设区市</p><div class="map-card__facts"><span class="map-fact">收录院校 <b>${list.length}</b> 所</span></div>${list.length ? `<p class="map-card__label">市内院校 · 点击定位</p>${miniList(list.map(x => ({i: x.i, name: x.s.name})), 'school')}` : ''}</div>`;
      return cardHead(type) + body;
    }
    if (type === 'hsr') {
      const h = (MD.hsr || []).find(x => x.id === sel.key); if (!h) return '';
      const list = (MD.stations || []).map((s, i) => ({s, i})).filter(x => (x.s.lines || []).includes(h.label));
      const kindLabel = h.kind === 'd' ? '动车线路' : '高速铁路';
      const body = `<div class="map-card__body"><h3 class="map-card__title" id="mapCardTitle">${esc(h.label)}</h3><p class="map-card__sub">${kindLabel} · 地图示意</p>${list.length ? `<div class="map-card__facts"><span class="map-fact">沿线站点 <b>${list.length}</b> 个</span></div><p class="map-card__label">沿线铁路站 · 点击定位</p>${miniList(list.map(x => ({i: x.i, name: x.s.name})), 'station')}` : ''}</div>`;
      return cardHead(type, h.kind === 'd' ? '动车' : '高铁') + body;
    }
    if (type === 'metro') {
      const m = MD.metro[sel.idx]; if (!m) return '';
      const list = (MD.metroStations || []).map((s, i) => ({s, i})).filter(x => (x.s.lines || []).includes(m.name));
      const body = `<div class="map-card__body"><h3 class="map-card__title" id="mapCardTitle">${esc(m.name)}</h3><p class="map-card__sub">${esc(m.city)} · 城市轨道交通示意线路</p>${list.length ? `<div class="map-card__facts"><span class="map-fact">邻近站点 <b>${list.length}</b> 个</span></div><p class="map-card__label">沿线地铁站 · 点击定位</p>${miniList(list.map(x => ({i: x.i, name: x.s.name})), 'metroStation')}` : ''}</div>`;
      return cardHead(type) + body;
    }
    if (type === 'airport') {
      const a = MD.airports[sel.idx]; if (!a) return '';
      return cardHead(type) + `<div class="map-card__body"><h3 class="map-card__title" id="mapCardTitle">${esc(a.name)}</h3><p class="map-card__sub">${esc(a.city)} · 民用运输机场</p><div class="map-card__facts"><span class="map-fact">IATA 代码 <b>${esc(a.code)}</b></span></div></div>`;
    }
    if (type === 'station') {
      const st = MD.stations[sel.idx]; if (!st) return '';
      const lines = st.lines || [];
      return cardHead(type, '铁路站') + `<div class="map-card__body"><h3 class="map-card__title" id="mapCardTitle">${esc(st.name)}</h3><p class="map-card__sub">铁路客运站（火车站 / 高铁站）· 地图示意</p>${lines.length ? `<p class="map-card__label">标注线路</p><div class="map-card__facts">${lines.map(l => `<span class="map-fact">${esc(l)}</span>`).join('')}</div>` : ''}</div>`;
    }
    if (type === 'metroStation') {
      const ms = (MD.metroStations || [])[sel.idx]; if (!ms) return '';
      const lines = ms.lines || [];
      return cardHead(type, '地铁站') + `<div class="map-card__body"><h3 class="map-card__title" id="mapCardTitle">${esc(ms.name)}</h3><p class="map-card__sub">${esc(ms.city)} · 地铁站</p>${lines.length ? `<p class="map-card__label">邻近线路 · 按地理位置匹配，仅供参考</p><div class="map-card__facts">${lines.map(l => `<span class="map-fact">${esc(l)}</span>`).join('')}</div>` : ''}</div>`;
    }
    if (type === 'attraction') {
      const a = MD.attractions[sel.idx]; if (!a) return '';
      const loc = [a.city, a.district].filter(Boolean).join(' · ');
      const extra = a.street ? `<p class="map-card__label">位置</p><div class="map-card__facts"><span class="map-fact">${esc(a.street)}</span></div>` : '';
      return cardHead(type) + `<div class="map-card__body"><h3 class="map-card__title" id="mapCardTitle">${esc(a.name)}</h3><p class="map-card__sub">${esc(loc)} · 景点</p>${extra}</div>`;
    }
    if (type === 'business') {
      const b = MD.business[sel.idx]; if (!b) return '';
      return cardHead(type) + `<div class="map-card__body"><h3 class="map-card__title" id="mapCardTitle">${esc(b.name)}</h3><p class="map-card__sub">${esc(b.city)} · 商圈</p><p class="map-card__label">片区示意 · 点位为商圈核心锚点，非行政边界</p></div>`;
    }
    if (type === 'mall') {
      const m = (MD.malls || [])[sel.idx]; if (!m) return '';
      const extra = m.addr ? `<p class="map-card__label">地址</p><div class="map-card__facts"><span class="map-fact">${esc(m.addr)}</span></div>` : '';
      return cardHead(type, '商场') + `<div class="map-card__body"><h3 class="map-card__title" id="mapCardTitle">${esc(m.name)}</h3><p class="map-card__sub">${esc(m.city)} · 购物中心 / 商业综合体</p>${extra}</div>`;
    }
    return '';
  }
  function updateCard() {
    syncSchoolList();
    const html = selected ? buildCard(selected) : '';
    if (!html) { card.hidden = true; card.innerHTML = ''; stage.classList.remove('has-card'); return; }
    card.innerHTML = html;
    card.hidden = false;
    stage.classList.add('has-card');
  }
  function closeSelection() {
    if (!selected) { card.hidden = true; stage.classList.remove('has-card'); return; }
    selected = null;
    updateCard(); syncSelectionVisuals(); renderDynamic();
  }
  function ensurePointVisible(it) {
    if (!hasSized) return;
    const s = getS();
    const x = W / 2 + (it.wx - view.cx) * s, y = H / 2 + (it.wy - view.cy) * s;
    const ty = H * 0.36;
    if (y > H * 0.55 || y < H * 0.12 || x < W * 0.1 || x > W * 0.9) {
      animateTo({z: view.z, cx: it.wx, cy: it.wy - (ty - H / 2) / s}, 340);
    }
  }
  function openItem(type, idx, opts) {
    const it = itemOf(type, idx); if (!it) return;
    opts = opts || {};
    // 从院校名录 / 搜索结果选中学校：切到该市隔离视图，并取景到整座城市全貌
    if (type === 'school' && opts.zoom && it.city && (MD.cities || []).some(c => c.short === it.city)) {
      if (activeCity !== it.city) setCityFilter(it.city, {focus: false});
      selected = {type, idx};
      updateCard(); syncSelectionVisuals(); renderDynamic();
      zoomToCityFull(it.city, 520);
      return;
    }
    // 从线路卡片的站点胶囊或搜索结果跳到一个不在当前筛选范围内的地点时，自动放开城市范围，
    // 否则会出现「打开了卡片却看不到点」的断链。
    if (activeCity && (it.city || '') !== activeCity) setCityFilter('', {focus: false});
    selected = {type, idx};
    updateCard(); syncSelectionVisuals(); renderDynamic();
    const curS = getS();
    const belowLod = (type === 'station' && curS < 21) || (type === 'metroStation' && curS < 112);
    if (opts.zoom || belowLod) {
      const minZ = zForScale(FOCUS_SCALE[type] || 97, sFit);
      animateTo({z: Math.max(view.z, minZ), cx: it.wx, cy: it.wy}, 380);
    } else if (opts.reveal !== false) {
      ensurePointVisible(it);
    }
  }
  function openLine(type, key) {
    if (type === 'hsr') {
      if (!(MD.hsr || []).some(h => h.id === key)) return;
      selected = {type: 'hsr', key};
    } else {
      selected = {type: 'metro', idx: Number(key)};
      if (!MD.metro[selected.idx]) return;
    }
    updateCard(); syncSelectionVisuals(); renderDynamic();
  }
  /* ---------- 城市筛选：只显示所选设区市的地点，并平滑飞到该市范围 ---------- */
  function setCityFilter(short, opts) {
    opts = opts || {};
    if (short && !(MD.cities || []).some(c => c.short === short)) short = '';
    activeCity = short;
    if (citySelect && citySelect.value !== short) citySelect.value = short;
    if (cityFilter) {
      cityFilter.classList.toggle('is-active', !!short);
      cityFilter.dataset.city = short;
    }
    layerAreas.classList.toggle('has-city-filter', !!short);
    layerAreas.querySelectorAll('.map-area').forEach(el => el.classList.toggle('is-city-picked', el.dataset.mapArea === short));
    // 单市模式：用该市行政边界做 SVG 裁剪，只保留市域内的行政区与穿行业务线路，不显示省域其他部分。
    const pickedBoundary = short ? (MD.boundary || []).find(b => b.short === short) : null;
    if (clipPathPath) clipPathPath.setAttribute('d', pickedBoundary ? pickedBoundary._d : '');
    // clipPath 定义在根 SVG 的屏幕坐标系；挂到 #mapViewport 的直接子层上，才会按世界坐标裁剪。
    [layerHsr, layerMetro, layerAreas].forEach(el => {
      if (short && pickedBoundary) el.setAttribute('clip-path', 'url(#mapCityClip)'); else el.removeAttribute('clip-path');
    });
    if (layerMetro) {
      // 地铁线按所选城市保留：镇江没有自己的地铁线，但南京 S6 号线延伸到了句容，
      // 因此以「该市地铁站所属的线路名」为准，而不是只看线路的 city 字段。
      const allowed = new Set();
      if (short) (MD.metroStations || []).forEach(st => { if (st.city === short) (st.lines || []).forEach(name => allowed.add(name)); });
      (MD.metro || []).forEach((m, idx) => {
        const g = layerMetro.querySelector(`[data-map-metro="${idx}"]`);
        if (g) g.classList.toggle('is-out-city', !!short && !allowed.has(m.name));
      });
    }
    svg.classList.toggle('has-city-filter', !!short);
    if (selected) closeSelection();
    renderDynamic();
    if (!suggest.hidden && input.value.trim()) renderSuggest();
    if (opts.focus) {
      if (short) zoomToCity(short);
      else resetView();
    }
  }
  function buildCityOptions() {
    if (!citySelect) return;
    (MD.cities || []).forEach(c => {
      const o = document.createElement('option');
      o.value = c.short; o.textContent = c.name;
      citySelect.appendChild(o);
    });
    citySelect.addEventListener('change', () => setCityFilter(citySelect.value, {focus: true}));
  }
  function openCity(short, zoom) {
    const c = (MD.cities || []).find(x => x.short === short); if (!c) return;
    if (zoom && activeCity !== short) setCityFilter(short, {focus: false});
    selected = {type: 'city', key: short};
    updateCard(); syncSelectionVisuals(); renderDynamic();
    if (zoom) {
      zoomToCity(short, 520);
    }
  }

  /* ---------- 搜索 ---------- */
  let searchIndex = [], currentResults = [], activeIdx = -1, currentTotal = 0;
  const SEARCH_LIMIT = 12;
  function buildSearchIndex() {
    const idx = [];
    MD.schools.forEach((s, i) => idx.push({type: 'school', idx: i, city: s.city || '', name: s.name, meta: `院校 · ${s.cityLabel || s.city} · ${s.nature || ''}`, kw: `${s.name} ${s.city || ''} ${s.cityLabel || ''} ${s.nature || ''} 院校 高校 学校 大学 学院 本科 专科`.toLowerCase(), order: i, boost: 2}));
    (MD.cities || []).forEach((c, i) => idx.push({type: 'city', key: c.short, city: c.short, name: c.name, meta: '城市 · 江苏设区市', kw: `${c.name} ${c.short} 城市 设区市`.toLowerCase(), order: 1000 + i, boost: 4}));
    // 铁路线：按站点标注反推途经城市，城市筛选时仍能看到经过本市的高铁/城际线。
    (MD.hsr || []).forEach((h, i) => {
      const served = Array.from(new Set((MD.stations || []).filter(s => (s.lines || []).includes(h.label)).map(s => s.city).filter(Boolean)));
      idx.push({type: 'hsr', key: h.id, cities: served, name: h.label, meta: `铁路线 · ${h.kind === 'd' ? '动车/城际' : '高铁'} · 途经 ${served.length} 市`, kw: `${h.label} 铁路线 线路 高铁 动车 城际 火车 ${served.join(' ')}`.toLowerCase(), order: 1400 + i, boost: 1});
    });
    // 地铁线：带城市与站点数量，沿线站名也可被搜到。
    (MD.metro || []).forEach((m, i) => {
      const stations = (MD.metroStations || []).filter(s => (s.lines || []).includes(m.name));
      idx.push({type: 'metro', idx: i, city: m.city, name: m.name, meta: `地铁线 · ${m.city} · ${stations.length} 站`, kw: `${m.name} ${m.city} 地铁线 线路 轨道交通 地铁 ${stations.map(s => s.name).join(' ')}`.toLowerCase(), order: 1600 + i, boost: 1});
    });
    (MD.stations || []).forEach((s, i) => idx.push({type: 'station', idx: i, city: s.city || '', name: s.name, meta: `铁路站 · ${s.city || ''}${(s.lines || []).length ? ' · ' + (s.lines || []).join(' / ') : ''}`, kw: `${s.name} ${s.city || ''} 高铁站 火车站 铁路站 铁路车站 铁路 高铁 动车 火车 ${(s.lines || []).join(' ')}`.toLowerCase(), order: 2000 + i, boost: 0}));
    (MD.metroStations || []).forEach((s, i) => idx.push({type: 'metroStation', idx: i, city: s.city, name: s.name, meta: `地铁站 · ${s.city}${(s.lines || []).length ? ' · ' + (s.lines || []).join(' / ') : ''}`, kw: `${s.name} ${s.city || ''} 地铁站 地铁 轨道交通 站点 ${(s.lines || []).join(' ')}`.toLowerCase(), order: 2600 + i, boost: 0}));
    (MD.airports || []).forEach((a, i) => idx.push({type: 'airport', idx: i, city: a.city || '', name: a.name, meta: `机场 · ${a.code} · ${a.city}`, kw: `${a.name} ${a.code || ''} ${a.city || ''} 机场 民航 航班 航站楼`.toLowerCase(), order: 2400 + i, boost: 4}));
    (MD.attractions || []).forEach((a, i) => idx.push({type: 'attraction', idx: i, city: a.city || '', name: a.name, meta: `景点 · ${a.city}`, kw: `${a.name} ${a.city || ''} 景点 景区 旅游 名胜 公园 古镇 博物馆`.toLowerCase(), order: 4000 + i, boost: 1}));
    (MD.business || []).forEach((b, i) => idx.push({type: 'business', idx: i, city: b.city || '', name: b.name, meta: `商圈 · ${b.city}`, kw: `${b.name} ${b.city || ''} 商圈 商场 商城 购物 购物中心 商业`.toLowerCase(), order: 5000 + i, boost: 1}));
    (MD.malls || []).forEach((m, i) => idx.push({type: 'mall', idx: i, city: m.city || '', name: m.name, meta: `商场 · ${m.city}${m.addr ? ' · ' + m.addr : ''}`, kw: `${m.name} ${m.city || ''} ${m.addr || ''} 商场 商城 购物中心 百货 商业体 购物`.toLowerCase(), order: 4500 + i, boost: 1}));
    searchIndex = idx;
  }
  function itemInCity(it) {
    if (!activeCity) return true;
    if (it.cities) return it.cities.includes(activeCity);
    return it.city === activeCity;
  }
  function doSearch(q) {
    q = q.trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    const res = [];
    searchIndex.forEach(it => {
      if (!itemInCity(it)) return;
      const n = it.name.toLowerCase();
      const hay = n + ' ' + it.kw;
      // 多关键词（空格分隔）按 AND 匹配，每个词都必须出现在名称或关键词里
      for (let k = 0; k < tokens.length; k++) if (!hay.includes(tokens[k])) return;
      let score = 36;
      if (n === q) score = 100;
      else if (n.startsWith(q)) score = 84;
      else if (n.includes(q)) score = 68;
      else if (tokens.some(t => n.includes(t))) score = 52;
      if (tokens.length > 1 && tokens.every(t => n.includes(t))) score += 16;
      res.push({item: it, score: score + (it.boost || 0)});
    });
    res.sort((a, b) => b.score - a.score || a.item.order - b.item.order);
    return res;
  }
  function markMatch(text, rawQ) {
    const tokens = rawQ.toLowerCase().split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length);
    if (!tokens.length) return esc(text);
    const lower = text.toLowerCase();
    let out = '', i = 0;
    while (i < text.length) {
      let hit = null;
      for (const t of tokens) {
        const p = lower.indexOf(t, i);
        if (p >= 0 && (!hit || p < hit.p)) hit = {p, t};
      }
      if (!hit) { out += esc(text.slice(i)); break; }
      out += esc(text.slice(i, hit.p)) + '<mark>' + esc(text.slice(hit.p, hit.p + hit.t.length)) + '</mark>';
      i = hit.p + hit.t.length;
    }
    return out;
  }
  function hideSuggest() { suggest.hidden = true; input.setAttribute('aria-expanded', 'false'); activeIdx = -1; }
  function renderSuggest() {
    const rawQ = input.value.trim();
    clearBtn.hidden = !rawQ;
    activeIdx = -1;
    if (!rawQ) { hideSuggest(); return; }
    const all = doSearch(rawQ);
    currentTotal = all.length;
    currentResults = all.slice(0, SEARCH_LIMIT);
    const scope = activeCity ? ` · 仅看${esc(activeCity)}` : '';
    if (!currentResults.length) {
      suggest.innerHTML = `<div class="map-suggest__empty"><strong>没有找到「${esc(rawQ)}」${scope}</strong><span>${activeCity ? '该城市内没有匹配项，可以换个关键词或放开城市范围。' : '试试院校名、城市、线路名，或「地铁站」「商圈」「机场」等类型词。'}</span>${activeCity ? '<button class="map-suggest__scope" type="button" data-map-action="search-global">在江苏全省搜索</button>' : ''}</div>`;
    } else {
      const head = `<div class="map-suggest__head"><span>找到 <b>${currentTotal}</b> 个结果${scope}</span><span class="map-suggest__keys">↑↓ 选择 · ↵ 定位</span></div>`;
      const items = currentResults.map((r, i) => {
        const it = r.item, meta = META[it.type];
        return `<button class="map-suggest__item" type="button" role="option" id="mapSug${i}" aria-selected="false" data-map-suggest="${i}"><span class="map-suggest__ic" style="--c:${meta.color}">${glyphSvg(it.type)}</span><span class="map-suggest__txt"><span class="map-suggest__name">${markMatch(it.name, rawQ)}</span><span class="map-suggest__meta">${esc(it.meta)}</span></span></button>`;
      }).join('');
      const foot = currentTotal > currentResults.length ? `<div class="map-suggest__foot">已显示前 ${currentResults.length} 条 · 再加一个关键词可缩小范围</div>` : '';
      suggest.innerHTML = head + items + foot;
    }
    suggest.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }
  function highlightSuggest() {
    const btns = Array.from(suggest.querySelectorAll('.map-suggest__item'));
    btns.forEach((b, i) => {
      const on = i === activeIdx;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
      if (on) b.scrollIntoView({block: 'nearest'});
    });
    if (activeIdx >= 0 && btns[activeIdx]) input.setAttribute('aria-activedescendant', btns[activeIdx].id);
    else input.removeAttribute('aria-activedescendant');
  }
  function chooseSuggest(i) {
    const r = currentResults[i]; if (!r) return;
    hideSuggest(); input.value = ''; clearBtn.hidden = true; input.blur();
    activateSearch(r.item);
  }
  function lineBounds(it) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (wx, wy) => { if (wx < x0) x0 = wx; if (wx > x1) x1 = wx; if (wy < y0) y0 = wy; if (wy > y1) y1 = wy; };
    if (it.type === 'hsr') {
      const h = (MD.hsr || []).find(x => x.id === it.key); if (!h) return null;
      (MD.stations || []).forEach(s => { if ((s.lines || []).includes(h.label)) add(s.wx, s.wy); });
      if (!isFinite(x0)) (h.paths || []).forEach(path => path.forEach(p => { const w = project(p[0], p[1]); add(w[0], w[1]); }));
    } else if (it.type === 'metro') {
      const m = MD.metro[it.idx]; if (!m) return null;
      (m.paths || []).forEach(path => path.forEach(p => { const w = project(p[0], p[1]); add(w[0], w[1]); }));
    }
    return isFinite(x0) ? [x0, y0, x1, y1] : null;
  }
  function focusLine(it) {
    const b = lineBounds(it); if (!b) return;
    const bw = Math.max(b[2] - b[0], 0.2), bh = Math.max(b[3] - b[1], 0.2);
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    zoomToBounds([cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2], 88, zForScale(128, sFit), 560);
  }
  function activateSearch(it) {
    if (it.type === 'city') { layers.city = true; syncChips(); openCity(it.key, true); return; }
    // 线路是跨区域要素：从搜索进入一条线路时放开单市范围，回到江苏省域取景。
    if ((it.type === 'hsr' || it.type === 'metro') && activeCity) setCityFilter('', {focus: false});
    layers[layerOf(it.type)] = true; updateLayerVisibility();
    if (it.type === 'hsr') { openLine('hsr', it.key); focusLine(it); return; }
    if (it.type === 'metro') { openLine('metro', it.idx); focusLine(it); return; }
    openItem(it.type, it.idx, {zoom: true});
  }
  input.addEventListener('input', renderSuggest);
  input.addEventListener('focus', () => { if (input.value.trim()) renderSuggest(); });
  clearBtn.addEventListener('click', () => { input.value = ''; clearBtn.hidden = true; renderSuggest(); input.focus(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (suggest.hidden) renderSuggest(); if (currentResults.length) { activeIdx = (activeIdx + 1) % currentResults.length; highlightSuggest(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (currentResults.length && !suggest.hidden) { activeIdx = (activeIdx - 1 + currentResults.length) % currentResults.length; highlightSuggest(); } }
    else if (e.key === 'Enter') { if (!suggest.hidden && currentResults.length) { e.preventDefault(); chooseSuggest(activeIdx >= 0 ? activeIdx : 0); } }
    else if (e.key === 'Escape') { if (!suggest.hidden) { e.preventDefault(); hideSuggest(); input.blur(); } }
  });
  document.addEventListener('pointerdown', e => { if (!searchWrap.contains(e.target)) { if (!suggest.hidden) hideSuggest(); } }, true);

  /* ---------- 点击委托 ---------- */
  let suppressClick = false, suppressTimer = 0;
  function suppressNextClick() {
    suppressClick = true; clearTimeout(suppressTimer);
    suppressTimer = setTimeout(() => { suppressClick = false; }, 160);
  }
  root.addEventListener('click', e => {
    const inSearch = e.target.closest('#mapSearch');
    if (inSearch) {
      if (e.target.closest('[data-map-action="search-global"]')) {
        setCityFilter('', {focus: false});
        input.focus();
        return;
      }
      const sug = e.target.closest('[data-map-suggest]');
      if (sug) { chooseSuggest(Number(sug.dataset.mapSuggest)); }
      return;
    }
    if (suppressClick) { suppressClick = false; clearTimeout(suppressTimer); return; }
    const act = e.target.closest('[data-map-action]');
    if (act) {
      const a = act.dataset.mapAction;
      if (a === 'toggle-schools') { setSchoolsOpen(!root.classList.contains('is-schools-open')); }
      else if (a === 'close-schools') { setSchoolsOpen(false); if (schoolsToggle) schoolsToggle.focus({preventScroll: true}); }
      else if (a === 'close') { closeSelection(); svg.focus({preventScroll: true}); }
      else if (a === 'zoom-in') zoomButton(1.65);
      else if (a === 'zoom-out') zoomButton(1 / 1.65);
      else if (a === 'reset') resetView();
      return;
    }
    const schoolBtn = e.target.closest('[data-map-school]');
    if (schoolBtn) { selectSchool(Number(schoolBtn.dataset.mapSchool)); return; }
    const open = e.target.closest('[data-map-open]');
    if (open) {
      const parts = open.dataset.mapOpen.split(':');
      const type = parts[0], i = Number(parts[1]);
      if (layers[layerOf(type)] === false) { layers[layerOf(type)] = true; updateLayerVisibility(); }
      openItem(type, i, {});
      return;
    }
    const cl = e.target.closest('[data-map-cluster]');
    if (cl) { zoomCluster(cl.dataset.mapCluster); return; }
    const hsr = e.target.closest('[data-map-hsr]');
    if (hsr) { openLine('hsr', hsr.dataset.mapHsr); return; }
    const metro = e.target.closest('[data-map-metro]');
    if (metro) { openLine('metro', metro.dataset.mapMetro); return; }
    const city = e.target.closest('[data-map-city]');
    if (city) { openCity(city.dataset.mapCity, true); return; }
    const area = e.target.closest('[data-map-area]');
    if (area) { openCity(area.dataset.mapArea, true); return; }
  });
  function zoomCluster(key) {
    const g = registry[Number(String(key).replace(/^k/, ''))];
    if (!g) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    g.members.forEach(m => {
      if (m.wx < x0) x0 = m.wx; if (m.wx > x1) x1 = m.wx; if (m.wy < y0) y0 = m.wy; if (m.wy > y1) y1 = m.wy;
    });
    if (!isFinite(x0)) return;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    // 以当前视野为锚逐级放大：恰好框住点集，但单次最多拉开 2.6 档（约 6 倍）。
    // 极近的点集不会一口气冲到街道级，周围的地铁、行政区和路网仍留在画面里。
    const pad = 72, bw = Math.max(x1 - x0, 1e-9), bh = Math.max(y1 - y0, 1e-9);
    let zFit = Math.log2(Math.min((W - 2 * pad) / bw, (H - 2 * pad) / bh) / sFit);
    if (!isFinite(zFit)) zFit = MAX_Z;
    const z = Math.max(MIN_Z, Math.min(MAX_Z, zFit, view.z + 2.6));
    animateTo({z, cx, cy}, 460);
  }
  root.addEventListener('keydown', e => {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') {
      if (root.classList.contains('is-schools-open')) { e.preventDefault(); setSchoolsOpen(false); if (schoolsToggle) schoolsToggle.focus({preventScroll: true}); return; }
      if (!card.hidden) { e.preventDefault(); closeSelection(); svg.focus({preventScroll: true}); } return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      const t = e.target.closest && e.target.closest('[data-map-open],[data-map-cluster],[data-map-hsr],[data-map-metro],[data-map-city]');
      if (t && t.ownerSVGElement) { e.preventDefault(); t.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, view: window})); }
    }
  });

  /* ---------- 控件：缩放 / 全图 ---------- */
  const controls = root.querySelector('.map-controls');
  if (controls) controls.addEventListener('click', e => { const b = e.target.closest('[data-map-action]'); if (b) { const a = b.dataset.mapAction; if (a === 'zoom-in') zoomButton(1.65); else if (a === 'zoom-out') zoomButton(1 / 1.65); else if (a === 'reset') resetView(); } });

  /* ---------- 鼠标 / 触控：拖拽、双指缩放、滚轮 ---------- */
  const pointers = new Map();
  let drag = null, pinch = null;
  function twoPointers() { return Array.from(pointers.values()); }
  function startPinch() {
    const pts = twoPointers(); if (pts.length < 2) return;
    const a = pts[0], b = pts[1], rect = svg.getBoundingClientRect();
    const mx = (a.x + b.x) / 2 - rect.left, my = (a.y + b.y) / 2 - rect.top;
    pinch = {dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, world: screenToWorld(mx, my), rect, z: view.z};
    drag = null;
  }
  svg.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest && e.target.closest('[data-map-open],[data-map-cluster],[data-map-city],[data-map-hsr],[data-map-metro]')) {
      // 点位与线路本身不启动拖拽；空白处、行政区域、城市点才能拖动
      if (e.pointerType !== 'mouse') { /* 触屏命中点位时让 click 正常触发 */ }
      return;
    }
    stopAnimation(); suppressClick = false; clearTimeout(suppressTimer);
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    try { svg.setPointerCapture(e.pointerId); } catch (err) {}
    if (pointers.size === 1) {
      drag = {id: e.pointerId, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false};
      pinch = null;
    } else if (pointers.size === 2) { startPinch(); suppressNextClick(); }
  });
  svg.addEventListener('pointermove', e => {
    const p = pointers.get(e.pointerId); if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size >= 2 && pinch) {
      e.preventDefault();
      const pts = twoPointers(), a = pts[0], b = pts[1];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mx = (a.x + b.x) / 2 - pinch.rect.left, my = (a.y + b.y) / 2 - pinch.rect.top;
      const z = Math.min(MAX_Z, Math.max(MIN_Z, pinch.z + Math.log2(dist / pinch.dist)));
      const ns = sFit * Math.pow(2, z);
      view.z = z; view.cx = pinch.world.x - (mx - W / 2) / ns; view.cy = pinch.world.y - (my - H / 2) / ns;
      clampView(); applyGeometry(); scheduleRender();
      return;
    }
    if (drag && drag.id === e.pointerId) {
      const dx = e.clientX - drag.lastX, dy = e.clientY - drag.lastY;
      if (!drag.moved) {
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4) { drag.moved = true; stage.classList.add('is-dragging'); }
      }
      if (drag.moved) { panBy(dx, dy); }
      drag.lastX = e.clientX; drag.lastY = e.clientY;
    }
  }, {passive: false});
  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    const wasMulti = pointers.size > 1;
    pointers.delete(e.pointerId);
    try { if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId); } catch (err) {}
    if (wasMulti || (drag && drag.moved)) suppressNextClick();
    if (pointers.size === 1) {
      const entry = twoPointers(), p = entry[0];
      // 仅剩一个指针：沿用它的位置继续拖拽，避免双指结束后跳变
      const id = Array.from(pointers.keys())[0];
      drag = {id, startX: p.x, startY: p.y, lastX: p.x, lastY: p.y, moved: wasMulti};
      pinch = null; stage.classList.toggle('is-dragging', wasMulti);
    } else if (pointers.size === 0) {
      drag = null; pinch = null; stage.classList.remove('is-dragging');
      scheduleRender();
    }
  }
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);
  svg.addEventListener('lostpointercapture', e => { if (pointers.has(e.pointerId)) endPointer(e); });
  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const rect = svg.getBoundingClientRect();
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    const factor = Math.min(2.2, Math.max(0.45, Math.exp(-delta * 0.0016)));
    zoomAroundPoint(e.clientX - rect.left, e.clientY - rect.top, factor);
  }, {passive: false});
  svg.addEventListener('dblclick', e => {
    if (e.target.closest && e.target.closest('[data-map-open],[data-map-cluster],[data-map-city],[data-map-hsr],[data-map-metro]')) return;
    const rect = svg.getBoundingClientRect();
    animateTo((() => {
      const px = e.clientX - rect.left, py = e.clientY - rect.top, w = screenToWorld(px, py);
      const nz = Math.min(MAX_Z, view.z + 1), ns = sFit * Math.pow(2, nz);
      return {z: nz, cx: w.x - (px - W / 2) / ns, cy: w.y - (py - H / 2) / ns};
    })(), 280);
  });
  svg.addEventListener('keydown', e => {
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomButton(1.5); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomButton(1 / 1.5); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); panBy(46, 0); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); panBy(-46, 0); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); panBy(0, 46); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); panBy(0, -46); }
    else if (e.key === '0' || e.key === 'Home') { e.preventDefault(); resetView(); }
  });

  /* ---------- 启动 ---------- */
  renderSchoolList();
  buildCityOptions();
  buildSearchIndex();
  syncChips();
  updateLayerVisibility();
  onResize();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(onResize).observe(stage);
  window.addEventListener('resize', onResize);
  document.addEventListener('click', e => {
    const tab = e.target.closest && e.target.closest('[data-tab]');
    if (!tab) return;
    if (tab.dataset.tab === 'map') setTimeout(onResize, 80);
    else if (root.classList.contains('is-schools-open')) setSchoolsOpen(false);
  });
  document.addEventListener('keydown', e => {
    if (!document.body.classList.contains('map-tab-active')) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.focus(); input.select(); }
    else if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') { e.preventDefault(); input.focus(); }
  });
  } // end bootMap
})();
