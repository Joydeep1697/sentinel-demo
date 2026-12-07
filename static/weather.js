/* Sentinel World watch / weather map: live satellite clouds, rain radar and forecast fields for the whole globe (all free). */
(async function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const api = async (p) => { const r = await fetch(p); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
  const status = (t) => { $("status").textContent = t || ""; $("status").hidden = !t; };

  // --- base map ------------------------------------------------------------------------------------
  const map = L.map("map", { worldCopyJump: true, minZoom: 2, maxZoom: 12, zoomSnap: 0.5, zoomControl: false }).setView([20, 30], 2.5);
  L.control.zoom({ position: "bottomright" }).addTo(map);
  const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
  const ATTR = "Esri, HERE, Garmin, &copy; OpenStreetMap contributors";
  const darkBase = L.tileLayer(`${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, { attribution: ATTR, maxZoom: 16 });
  const photoBase = L.tileLayer(`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, { attribution: "Imagery &copy; Esri", maxZoom: 18 });
  map.createPane("labels"); map.getPane("labels").style.zIndex = 450; map.getPane("labels").style.pointerEvents = "none";
  const labels = L.tileLayer(`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, { pane: "labels", maxZoom: 16 }).addTo(map);
  darkBase.addTo(map);
  window.sentinelMap = map;  // World watch (watch.js) draws its threats on this map
  window.dispatchEvent(new Event("sentinel-map"));

  const layers = await api("/api/wx/layers").catch(() => ({}));
  const sat = layers.satellite || {};
  const radar = layers.radar || {};

  // --- colour scales ---------------------------------------------------------------------------------
  const SCALES = {
    precipitation: { unit: "mm/h", stops: [[0, [0, 0, 0, 0]], [0.1, [120, 190, 255, 120]], [1, [40, 130, 255, 190]], [4, [30, 200, 80, 210]], [10, [250, 220, 0, 220]], [25, [250, 90, 0, 230]], [50, [200, 0, 170, 240]]], ticks: [0.1, 1, 4, 10, 25, 50] },
    wind: { unit: "km/h", stops: [[0, [40, 80, 200, 150]], [15, [40, 170, 210, 160]], [30, [60, 200, 90, 170]], [50, [240, 220, 30, 190]], [75, [250, 130, 0, 210]], [100, [230, 30, 30, 220]], [150, [200, 0, 200, 230]]], ticks: [0, 15, 30, 50, 75, 100, 150] },
    temperature_2m: { unit: "°C", stops: [[-40, [140, 60, 200, 190]], [-20, [60, 90, 230, 190]], [0, [120, 210, 240, 180]], [10, [90, 200, 120, 170]], [20, [230, 230, 80, 170]], [30, [250, 150, 40, 190]], [40, [230, 40, 40, 200]], [48, [140, 0, 60, 210]]], ticks: [-40, -20, 0, 10, 20, 30, 40] },
    relative_humidity_2m: { unit: "%", stops: [[0, [170, 110, 50, 170]], [30, [220, 200, 100, 150]], [60, [110, 200, 170, 150]], [85, [40, 140, 220, 170]], [100, [20, 70, 200, 190]]], ticks: [0, 30, 60, 85, 100] },
    pressure_msl: { unit: "hPa", stops: [[960, [140, 30, 180, 190]], [990, [60, 110, 230, 170]], [1005, [150, 210, 240, 140]], [1013, [235, 235, 235, 120]], [1022, [250, 200, 100, 150]], [1040, [230, 90, 30, 190]]], ticks: [960, 990, 1005, 1013, 1022, 1040] },
    cloud_cover: { unit: "%", stops: [[0, [255, 255, 255, 0]], [30, [255, 255, 255, 50]], [70, [255, 255, 255, 140]], [100, [255, 255, 255, 210]]], ticks: [0, 30, 70, 100] },
  };
  const NAMES = { precipitation: "Rain", wind: "Wind", temperature_2m: "Temperature", relative_humidity_2m: "Humidity", pressure_msl: "Pressure (sea level)", cloud_cover: "Cloud cover" };
  function colour(sc, v) {
    const s = sc.stops;
    if (v <= s[0][0]) return s[0][1];
    for (let i = 1; i < s.length; i++) {
      if (v <= s[i][0]) {
        const f = (v - s[i - 1][0]) / (s[i][0] - s[i - 1][0]);
        return s[i][1].map((c, k) => s[i - 1][1][k] + f * (c - s[i - 1][1][k]));
      }
    }
    return s[s.length - 1][1];
  }
  function legend(key) {
    const sc = SCALES[key];
    if (!sc) {
      const t = { clouds: "Clouds from weather satellites (infrared): brighter = higher, colder cloud tops, often storms.",
        truecolor: "A real photo of the Earth from the VIIRS satellite, stitched together over one day.",
        radar: "Rain seen by ground radars: blue light, yellow and red heavy. Only where radars exist." }[key];
      $("legend").innerHTML = `<b>${esc(key === "clouds" ? "Clouds now" : key === "truecolor" ? "Satellite photo" : "Rain radar")}</b><div class="ticks">${esc(t)}</div>`;
      return;
    }
    const lo = sc.stops[0][0], hi = sc.stops[sc.stops.length - 1][0];
    const grad = sc.stops.map(([v, c]) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0.35, c[3] / 255)}) ${((v - lo) / (hi - lo) * 100).toFixed(0)}%`).join(",");
    $("legend").innerHTML = `<b>${NAMES[key]}</b> <span class="ticks" style="display:inline">${sc.unit}</span>
      <div class="bar" style="background:linear-gradient(90deg,${grad})"></div><div class="ticks">${sc.ticks.map((t) => `<span>${t}</span>`).join("")}</div>`;
  }

  // --- time slider -------------------------------------------------------------------------------------
  let frames = [], playing = null, onFrame = () => {};
  const fmt = (d) => d.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  function setFrames(list, start, note, cb) {
    frames = list; onFrame = cb;
    $("t-slider").max = Math.max(0, list.length - 1);
    $("t-slider").value = start;
    $("t-note").textContent = note || "";
    $("timebar").hidden = list.length < 2;
    showFrame(start);
  }
  function showFrame(i) {
    if (!frames.length) return;
    i = Math.max(0, Math.min(frames.length - 1, i));
    $("t-slider").value = i;
    const f = frames[i];
    $("t-label").textContent = f.label || fmt(f.date);
    onFrame(f, i);
  }
  $("t-slider").oninput = () => showFrame(+$("t-slider").value);
  // play: move to the next picture only once it has loaded (a frame may say ready() === false while its tiles load)
  $("play").onclick = () => {
    if (playing) { clearTimeout(playing); playing = null; $("play").textContent = "▶"; return; }
    $("play").textContent = "❚❚";
    const gap = active === "radar" ? 1800 : 900;
    let waited = 0;
    const step = () => {
      const i = +$("t-slider").value, n = i >= frames.length - 1 ? 0 : i + 1, f = frames[n];
      if (f && f.ready && !f.ready() && waited < 8000) { waited += 250; playing = setTimeout(step, 250); return; }
      waited = 0;
      showFrame(n);
      playing = setTimeout(step, n === frames.length - 1 ? gap * 2 : gap);  // a short pause on "now"
    };
    playing = setTimeout(step, gap);
  };

  // --- the main layer ------------------------------------------------------------------------------------
  let active = null, main = [], wx = null, wxReq = 0, cloudFrames = null;
  const clearMain = () => { main.forEach((l) => map.removeLayer(l)); main = []; };
  const useBase = (photo) => { if (photo) { map.removeLayer(darkBase); photoBase.addTo(map); } else { map.removeLayer(photoBase); darkBase.addTo(map); } };

  function gibsTime(group, k) {
    const g = sat[group];
    if (!g || !g.time) return null;
    if (!g.period_min) return g.time.slice(0, 10);
    const t = new Date(g.time);
    t.setUTCMinutes(t.getUTCMinutes() - k * g.period_min);
    return t.toISOString().slice(0, 19) + "Z";
  }
  function showClouds() {
    useBase(false);
    const groups = ["ir_goes_east", "ir_goes_west", "ir_himawari"].filter((g) => sat[g]);
    if (!groups.length) { status("Live cloud pictures are unavailable right now (NASA GIBS not reachable)."); return; }
    // underneath: today's satellite photo, so Europe and Africa (no live geostationary pictures here) aren't empty
    const under = sat.truecolor ? [L.tileLayer(sat.truecolor.url.replace("{time}", sat.truecolor.time), { maxNativeZoom: sat.truecolor.max_zoom, maxZoom: 12, opacity: 0.6 }).addTo(map)] : [];
    main = [...under];
    // one set of layers per picture, all kept on the map (hidden until shown): each loads once, then playing is smooth
    const period = sat[groups[0]].period_min || 10;
    const step = Math.max(1, Math.round(20 / period));      // a picture every 20 min, over the last 3 hours
    const ks = []; for (let k = Math.round(180 / period); k >= 0; k -= step) ks.push(k);
    if (ks[ks.length - 1] !== 0) ks.push(0);
    cloudFrames = ks.map((k) => {
      const fr = { k, date: new Date(gibsTime(groups[0], k)), pending: 0, layers: [] };
      fr.layers = groups.map((g) => {
        const l = L.tileLayer(sat[g].url.replace("{time}", gibsTime(g, k)),
          { maxNativeZoom: sat[g].max_zoom, maxZoom: 12, opacity: 0, attribution: "NASA GIBS · NOAA, JMA" });
        fr.pending++;
        l.on("load", () => { fr.pending = Math.max(0, fr.pending - 1); });
        l.on("loading", () => { fr.pending = Math.max(fr.pending, 1); });
        return l;
      });
      fr.ready = () => fr.pending === 0;
      return fr;
    });
    // load "now" first, then the older pictures one after another so the satellite server isn't flooded
    const order = [...cloudFrames].reverse();
    let o = 0;
    const loadNext = () => {
      if (!cloudFrames || o >= order.length) return;
      const fr = order[o++];
      fr.layers.forEach((l) => l.addTo(map));
      const wait = setInterval(() => { if (!cloudFrames || fr.ready()) { clearInterval(wait); setTimeout(loadNext, 100); } }, 300);
    };
    loadNext();
    let shown = null;
    setFrames(cloudFrames, cloudFrames.length - 1, "Satellite pictures every 20 min, last 3 hours (newest is 1 to 2 h old). Europe and Africa: today's photo.", (f) => {
      if (shown && shown !== f) shown.layers.forEach((l) => l.setOpacity(0));
      f.layers.forEach((l) => { if (!map.hasLayer(l)) l.addTo(map); l.setOpacity(0.85); });
      shown = f;
    });
  }
  function showTrueColor() {
    useBase(false);
    const g = sat.truecolor;
    if (!g) { status("Satellite photo unavailable right now (NASA GIBS not reachable)."); return; }
    const day = (k) => { const d = new Date(g.time + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - k); return d.toISOString().slice(0, 10); };
    const tl = L.tileLayer(g.url.replace("{time}", day(0)), { maxNativeZoom: g.max_zoom, maxZoom: 12, attribution: "NASA GIBS · VIIRS" }).addTo(map);
    main = [tl];
    const list = [6, 5, 4, 3, 2, 1, 0].map((k) => ({ k, date: new Date(day(k) + "T12:00:00Z"), label: new Date(day(k) + "T12:00:00Z").toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) }));
    setFrames(list, list.length - 1, "One picture per day. Black gaps are where the satellite hasn't passed yet.", (f) => tl.setUrl(g.url.replace("{time}", day(f.k))));
  }
  function showRadar() {
    useBase(false);
    const all = radar.frames || [];
    if (!all.length) { status("Rain radar unavailable right now."); return; }
    const fr = all.filter((_, i) => (all.length - 1 - i) % 2 === 0);  // every 20 min: half the requests to RainViewer
    // one layer whose picture changes per frame: RainViewer refuses bursts of requests for every frame at once
    const tl = L.tileLayer(fr[fr.length - 1].url, { maxNativeZoom: radar.max_zoom || 7, maxZoom: 12, opacity: 0.85, attribution: "RainViewer",
      keepBuffer: 0, updateWhenZooming: false }).addTo(map);
    main = [tl];
    setFrames(fr.map((f, i) => ({ i, date: new Date(f.time * 1000) })), fr.length - 1, "Past 2 hours, radar only covers some countries.",
      (f) => tl.setUrl(fr[f.i].url));
  }
  // forecast fields: the server gives a lattice; we colour it in, in map (Mercator) space, with smooth blending
  const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  const imerc = (y) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
  function fieldImage(g, key, t) {
    const sc = SCALES[key], speed = key === "wind";
    const F = g.fields[speed ? "wind_speed_10m" : key][t];
    const nI = g.lats.length, nJ = g.lons.length, s = g.step;
    const lat0 = g.lats[0], lon0 = g.lons[0];
    const W = Math.min(1400, nJ * 12), H = Math.min(1400, nI * 12);
    const south = Math.max(-84, lat0), north = Math.min(84, g.lats[nI - 1]);
    const y0 = merc(south), y1 = merc(north);
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d"), img = ctx.createImageData(W, H);
    for (let py = 0; py < H; py++) {
      const lat = imerc(y1 - (py + 0.5) / H * (y1 - y0));
      const fi = (lat - lat0) / s, i0 = Math.floor(fi), di = fi - i0;
      for (let px = 0; px < W; px++) {
        const fj = (px + 0.5) / W * (nJ - 1), j0 = Math.floor(fj), dj = fj - j0;
        const get = (i, j) => (F[Math.max(0, Math.min(nI - 1, i))] || [])[Math.max(0, Math.min(nJ - 1, j))];
        const a = get(i0, j0), b = get(i0, j0 + 1), c = get(i0 + 1, j0), d = get(i0 + 1, j0 + 1);
        if (a == null || b == null || c == null || d == null) continue;
        const v = (a * (1 - dj) + b * dj) * (1 - di) + (c * (1 - dj) + d * dj) * di;
        const col = colour(sc, v), o = (py * W + px) * 4;
        img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = col[3];
      }
    }
    ctx.putImageData(img, 0, 0);
    return { url: cv.toDataURL(), bounds: [[south, g.lons[0]], [north, g.lons[nJ - 1]]] };
  }
  function windArrows(g, t) {
    const sp = g.fields.wind_speed_10m[t], dir = g.fields.wind_direction_10m[t];
    const grp = L.layerGroup();
    const every = Math.max(1, Math.round(Math.max(g.lats.length, g.lons.length) / 14));
    for (let i = 0; i < g.lats.length; i += every) for (let j = 0; j < g.lons.length; j += every) {
      if (sp[i][j] == null || dir[i][j] == null) continue;
      const deg = (dir[i][j] + 180) % 360;  // direction the wind blows towards
      grp.addLayer(L.marker([g.lats[i], g.lons[j]], { interactive: false, icon: L.divIcon({ className: "arrow",
        html: `<div style="transform:rotate(${deg}deg)">↑</div>`, iconSize: [16, 16] }) }));
    }
    return grp;
  }
  async function showForecast(key) {
    useBase(false);
    const req = ++wxReq;
    status("Loading the forecast…");
    const b = map.getBounds();
    const pad = (b.getEast() - b.getWest()) * 0.15;
    try {
      wx = await api(`/api/wx/grid?west=${(b.getWest() - pad).toFixed(2)}&south=${Math.max(-85, b.getSouth() - 2).toFixed(2)}&east=${(b.getEast() + pad).toFixed(2)}&north=${Math.min(85, b.getNorth() + 2).toFixed(2)}`);
    } catch (e) { status("The forecast is unavailable right now (Open-Meteo not reachable, or its free daily limit was reached)."); return; }
    if (req !== wxReq || active !== key) return;
    status("");
    clearMain();
    const ov = L.imageOverlay("data:,", [[0, 0], [1, 1]], { opacity: 0.8, className: "wx-img", attribution: "Forecast: Open-Meteo" }).addTo(map);
    main = [ov];
    let arrows = null;
    const now = Date.now();
    const list = wx.times.map((t, i) => ({ i, date: new Date(t + "Z") }));
    let start = list.findIndex((f) => f.date.getTime() >= now - 30 * 60000);
    if (start < 0) start = list.length - 1;
    if (wx.data_at && Date.now() - wx.data_at * 1000 > 3.5 * 3600e3) status(`Showing the forecast fetched at ${new Date(wx.data_at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} (the free weather service is busy).`);
    setFrames(list, start, "Forecast from Open-Meteo. Coarse: good for the big picture, not your street.", (f) => {
      const im = fieldImage(wx, key, f.i);
      ov.setUrl(im.url); ov.setBounds(im.bounds);
      if (key === "wind") { if (arrows) map.removeLayer(arrows); arrows = windArrows(wx, f.i).addTo(map); main.push(arrows); }
    });
  }
  let moveT = null;
  map.on("moveend", () => {
    if (!SCALES[active] && active !== "wind") return;
    clearTimeout(moveT);
    const keep = +$("t-slider").value;
    moveT = setTimeout(async () => { await showForecast(active); showFrame(keep); }, 500);
  });

  function select(key) {
    if (playing) $("play").click();
    if (cloudFrames) { cloudFrames.forEach((fr) => fr.layers.forEach((l) => map.removeLayer(l))); cloudFrames = null; }
    active = key;
    document.querySelectorAll(".lyr").forEach((b) => b.classList.toggle("on", b.dataset.l === key));
    status(""); clearMain(); legend(key);
    try { localStorage.setItem("ww-layer", key); } catch (e) { /* private mode */ }
    if (key === "none") { useBase(false); $("legend").hidden = true; setFrames([], 0, "", () => {}); return; }
    $("legend").hidden = false;
    if (key === "clouds") showClouds();
    else if (key === "truecolor") showTrueColor();
    else if (key === "radar") showRadar();
    else showForecast(key);
  }
  document.querySelectorAll(".lyr").forEach((b) => { b.onclick = () => select(b.dataset.l); });
  $("collapse").onclick = () => { $("panel").classList.toggle("min"); $("collapse").textContent = $("panel").classList.contains("min") ? "›" : "‹"; };
  $("t-labels").onchange = () => ($("t-labels").checked ? labels.addTo(map) : map.removeLayer(labels));

  // --- on top: my place and its alerts; earthquakes ---------------------------------------------------
  let meLayer = null, quakeLayer = null;
  async function drawMe() {
    if (meLayer) map.removeLayer(meLayer);
    if (!$("t-me").checked) return;
    const me = await api("/api/me").catch(() => null);
    if (!me || !me.location) return;
    const al = (me.status && me.status.alerts) || [];
    const tier = al[0] ? al[0].tier : "safe";
    const word = { safe: "No danger expected", advisory: "Be prepared", warning: "Warning", emergency: "DANGER NOW" }[tier];
    const body = al.length ? al.slice(0, 4).map((a) => `<b>${esc(a.title)}</b><br>${esc(a.detail)}<br><i>${esc(a.action)}</i>`).join("<hr>") : "No danger expected in the next 3 days.";
    meLayer = L.marker([me.location.lat, me.location.lon], { zIndexOffset: 1000, icon: L.divIcon({ className: "", html: `<div class="me-pin ${tier}"></div>`, iconSize: [22, 22] }) })
      .bindPopup(`<b>${esc(me.location.name)}: ${word}</b><br>${body}<br><a href="/">Open my alerts</a>`).addTo(map);
    return me;
  }
  async function drawQuakes() {
    if (quakeLayer) map.removeLayer(quakeLayer);
    if (!$("t-quakes").checked) return;
    const qs = await api("/api/wx/quakes").catch(() => []);
    quakeLayer = L.layerGroup(qs.map((q) => L.circleMarker([q.lat, q.lon], { radius: 3 + (q.mag - 4) * 3, color: "#fff", weight: 1,
      fillColor: q.mag >= 6.5 ? "#ef4444" : q.mag >= 5.5 ? "#f97316" : "#facc15", fillOpacity: 0.85 })
      .bindPopup(`<b>M${q.mag.toFixed(1)} earthquake</b><br>${esc(q.place)}<br>${fmt(new Date(q.time))}${q.tsunami ? "<br><b>Tsunami flag</b>" : ""}`))).addTo(map);
  }
  $("t-me").onchange = drawMe; $("t-quakes").onchange = drawQuakes;
  const me = await drawMe();
  if (me && me.location && /[?&]me\b/.test(location.search)) map.setView([me.location.lat, me.location.lon], 5);
  drawQuakes();
  setInterval(drawMe, 60000); setInterval(drawQuakes, 5 * 60000);

  let first = "none";  // World watch opens on the plain map: the threats stand out
  try { first = localStorage.getItem("ww-layer") || first; } catch (e) { /* private mode */ }
  select(document.querySelector(`.lyr[data-l="${first}"]`) ? first : "none");
})();
