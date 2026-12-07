/* Sentinel: live map of the agents acting in a scenario (past disaster replay, live forecast or drill). */
(async function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const api = async (path, opts = {}) => {
    const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  };

  // --- scenario: a past disaster (backtest), Dubai live / drill, or any place built so far -----------
  const qs = new URLSearchParams(location.search);
  const sc = await api("api/scenarios").catch(() => ({ default: "replay", items: [] }));
  let dataset = qs.get("dataset") || (qs.get("scenario") === "live" ? (qs.get("drill") === "1" ? "live-drill" : "live") : sc.default);
  let drill = false;
  if (dataset === "live-drill") { dataset = "live"; drill = true; }
  if (dataset.startsWith("board:")) {  // live, all hazards: open the most urgent one
    const b = await api(`api/live/board?slug=${encodeURIComponent(dataset.slice(6))}`).catch(() => null);
    dataset = (b && b.active) || sc.default;
  }
  const liveSlug = /^place:([a-z0-9-]+):(?:[a-z]+-)?live$/.exec(dataset)?.[1] || null;
  const sel = $("scenario");
  const groups = {};
  for (const it of sc.items) (groups[it.group] = groups[it.group] || []).push(it);
  sel.innerHTML = Object.entries(groups).map(([g, its]) => `<optgroup label="${esc(g)}">` + its.map((it) =>
    `<option value="${esc(it.id || "")}"${it.built ? "" : " disabled"} title="${esc(it.kind || "")}">${it.flagship ? "★ " : ""}${esc(it.label)}${it.built ? "" : " (not built yet)"}</option>`).join("") + "</optgroup>").join("")
    + `<optgroup label="Anywhere"><option value="__new">+ Past dates or a flood drill, any place…</option></optgroup>`;
  sel.value = drill ? "live-drill" : (liveSlug && [...sel.options].some((o) => o.value === "board:" + liveSlug) ? "board:" + liveSlug : dataset);
  sel.onchange = () => {
    if (sel.value === "__new") { sel.value = drill ? "live-drill" : dataset; openPlaceDialog(); return; }
    location.search = "?dataset=" + encodeURIComponent(sel.value);
  };
  const resetBody = (extra = {}) => JSON.stringify({ dataset, drill, ...extra });
  let firstState = await api("api/sim/state").catch(() => null);
  if (!firstState || firstState.modes.dataset !== dataset || firstState.modes.drill !== drill) {
    $("modes").textContent = dataset !== "replay" ? "loading the scenario (a live forecast is fetched from Open-Meteo)…" : "";
    firstState = await api("api/sim/reset", { method: "POST", body: resetBody() });
  }
  const dq = encodeURIComponent(dataset);
  const meta = await api(`api/replay?dataset=${dq}`);
  const HZ = { flood: ["Flood risk", "mm/h rain", (f) => f.rain_mm_h],
    heat: ["Heat risk", "°C feels-like (area avg)", (f) => Math.max(0, f.rain_max_mm_h - 25)],
    cold: ["Cold risk", "°C feels-like (area avg)", (f) => Math.max(0, 5 - f.rain_mm_h)],
    quake: ["Damage risk", "estimated shaking, MMI (area max)", (f) => f.rain_max_mm_h],
    volcano: ["Volcano risk", "earthquakes in the last 24 h", (f) => f.rain_max_mm_h],
    drought: ["Drought risk", "SPEI-90 (area avg, below -1.5 = severe)", (f) => Math.max(0, -f.rain_mm_h)],
    fire: ["Fire weather risk", "hot-dry-windy index (area max)", (f) => f.rain_max_mm_h],
    landslide: ["Landslide risk", "mm/h rain", (f) => f.rain_mm_h],
    wind: ["Wind risk", "km/h gusts (area avg)", (f) => f.rain_max_mm_h] }[meta.hazard || "flood"] || [];
  const [riskLabel, driverLabel, chartValue] = HZ;
  document.querySelector(".rain span").textContent = driverLabel;
  const buf = new Uint8Array(await (await fetch(`api/replay/risk.bin?dataset=${dq}`)).arrayBuffer());
  const placeName = meta.place ? meta.place.name : "Dubai";
  window.sentinelPlace = meta.place || null;  // for My alerts: "use the place on screen"
  const item = sc.items.find((it) => it.id === (drill ? "live-drill" : dataset));
  if (meta.place || dataset === "live") {
    const where = meta.place ? `${meta.place.name}${meta.place.country ? ", " + meta.place.country : ""}` : "Dubai";
    const what = String(meta.scenario || "").includes("past-")
      ? `replay of ${meta.frames[0].time.slice(0, 10)} to ${meta.frames[meta.frames.length - 1].time.slice(0, 10)}${item && item.kind ? " · " + item.kind : ""}`
      : meta.drill ? "FLOOD DRILL · a past storm's rain added to today's real forecast"
        : `live forecast (Open-Meteo, ${meta.generated_at.slice(11, 16)} UTC)`
          + (meta.frames.slice(meta.now_frame).some((f) => f.cells_high > 0) ? "" : ` · no ${riskLabel.toLowerCase()} in 72 h, on watch`);
    document.querySelector(".brand .sub").textContent = `${where} · ${what}`;
    document.title = `Sentinel · ${placeName}`;
  }
  document.querySelector('[data-tab="check"]').hidden = !(await fetch(`api/validation?dataset=${dq}`).then((r) => r.json()).then((v) => Object.keys(v.sources || {}).length).catch(() => 0));
  const lead = (firstState.residents || [])[0];
  if (lead) $("lead-name").textContent = lead.name.split(" ")[0];

  // --- any place on Earth: search, pick a scenario, build in the background ------------------------
  function openPlaceDialog() {
    const dlg = $("placedlg");
    let pick = null;
    const today = new Date();
    $("pd-q").value = ""; $("pd-results").innerHTML = ""; $("pd-log").textContent = ""; $("pd-build").disabled = true;
    dlg.showModal();
    const search = async () => {
      const q = $("pd-q").value.trim();
      if (q.length < 2) return;
      $("pd-results").innerHTML = '<li class="muted">searching…</li>';
      try {
        const hits = await api(`api/places/search?q=${encodeURIComponent(q)}`);
        $("pd-results").innerHTML = hits.map((h, i) => `<li data-i="${i}">${esc(h.name)}<span class="muted">${h.admin1 ? ", " + esc(h.admin1) : ""}${h.country ? ", " + esc(h.country) : ""}</span></li>`).join("") || '<li class="muted">no match</li>';
        $("pd-results").onclick = (e) => {
          const li = e.target.closest("li[data-i]");
          if (!li) return;
          pick = hits[Number(li.dataset.i)];
          [...$("pd-results").children].forEach((x) => x.classList.toggle("on", x === li));
          $("pd-build").disabled = false;
        };
      } catch (err) { $("pd-results").innerHTML = `<li class="muted">${esc(err.message)}</li>`; }
    };
    $("pd-go").onclick = search;
    $("pd-q").onkeydown = (e) => { if (e.key === "Enter") search(); };
    $("pd-past").onchange = $("pd-live").onchange = $("pd-drill").onchange = () => { $("pd-dates").hidden = !$("pd-past").checked; };
    $("pd-close").onclick = () => dlg.close();
    $("pd-build").onclick = async () => {
      const scenario = $("pd-past").checked ? "past" : $("pd-drill").checked ? "drill" : "live";
      $("pd-build").disabled = true;
      $("pd-log").textContent = "Starting…";
      try {
        let job = await api("api/places/build", { method: "POST", body: JSON.stringify({
          name: pick.name, lat: pick.lat, lon: pick.lon, country: pick.country, country_code: pick.country_code,
          timezone: pick.timezone, admin1: pick.admin1, half_km: Number($("pd-size").value), scenario,
          start: $("pd-start").value || null, end: $("pd-end").value || null }) });
        while (job.status === "running") {
          await new Promise((r) => setTimeout(r, 1500));
          job = await api(`api/places/jobs/${job.id}`);
          $("pd-log").textContent = job.log.join("\n");
        }
        if (job.status === "done") location.search = "?dataset=" + encodeURIComponent(job.dataset);
        else { $("pd-log").textContent += "\n" + job.error; $("pd-build").disabled = false; }
      } catch (err) { $("pd-log").textContent = err.message; $("pd-build").disabled = false; }
    };
    if (!$("pd-start").value) {
      const d = (n) => new Date(today.getTime() - n * 864e5).toISOString().slice(0, 10);
      $("pd-start").value = d(12); $("pd-end").value = d(8);
    }
  }
  const { nrows, ncols, west, east, south, north, cell_deg } = meta.aoi;
  const frameSize = nrows * ncols;
  const frames = meta.frames;
  const bounds = [[south, west], [north, east]];

  // --- map + layers ---------------------------------------------------------------
  const map = L.map("map", { zoomSnap: 0.25, minZoom: 3, maxZoom: 18 });
  // free basemaps, no API key and no watermark (Esri: attribution required; OSM: tile usage policy)
  const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
  const esri = (path, attribution, maxZoom = 18) => L.tileLayer(`${ESRI}/${path}/MapServer/tile/{z}/{y}/{x}`, { attribution, maxZoom });
  const ESRI_REF = "Esri, HERE, Garmin, &copy; OpenStreetMap contributors";
  // default: real satellite imagery with roads and place names on top, so villages, rivers and roads all show
  const satellite = L.layerGroup([
    esri("World_Imagery", "Imagery &copy; Esri, Maxar, Earthstar Geographics"),
    esri("Reference/World_Transportation", ESRI_REF),
    esri("Reference/World_Boundaries_and_Places", ESRI_REF),
  ]).addTo(map);
  const streets = L.layerGroup([
    esri("Canvas/World_Dark_Gray_Base", "Tiles &copy; " + ESRI_REF, 16),
    esri("Canvas/World_Dark_Gray_Reference", ESRI_REF, 16),
  ]);
  const osmStd = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 19,
  });
  const terrain = L.imageOverlay(`api/replay/terrain.png?dataset=${dq}`, bounds, { opacity: 0.6, interactive: false });
  // Fill the map with the area. The page lays itself out after this runs, so refit whenever the map's box changes
  // size, until the user zooms or pans themselves.
  let userMoved = false;
  const fit = () => {
    const el = map.getContainer();
    if (userMoved || el.clientHeight < 150 || el.clientWidth < 150) return;
    map.invalidateSize();
    map.fitBounds(bounds, { padding: [8, 8], maxZoom: 15, animate: false });
  };
  fit();
  new ResizeObserver(fit).observe(map.getContainer());
  setTimeout(fit, 1500);
  for (const ev of ["wheel", "pointerdown", "touchstart", "keydown"])
    map.getContainer().addEventListener(ev, () => { userMoved = true; }, { passive: true });

  const mkCanvas = () => { const c = document.createElement("canvas"); c.width = ncols; c.height = nrows; return c; };
  const riskCanvas = mkCanvas(), riskCtx = riskCanvas.getContext("2d"), riskImg = riskCtx.createImageData(ncols, nrows);
  const riskLayer = L.imageOverlay(riskCanvas.toDataURL(), bounds, { opacity: 0.85, className: "risk-layer", interactive: false }).addTo(map);
  const obsCanvas = mkCanvas(), obsCtx = obsCanvas.getContext("2d");
  const obsLayer = L.imageOverlay(obsCanvas.toDataURL(), bounds, { opacity: 0.9, className: "obs-layer", interactive: false }).addTo(map);

  const places = L.layerGroup().addTo(map);
  const people = L.layerGroup().addTo(map);
  const fleet = L.layerGroup().addTo(map);
  const air = L.layerGroup().addTo(map);
  const satLayers = {};
  const validation = await api(`api/validation?dataset=${dq}`).catch(() => ({ sources: {} }));
  const satName = (k) => ({ s2: "Satellite water 17 Apr (Sentinel-2)", s1: "Radar water 27 Apr (Sentinel-1)" }[k] || "Seen from space: " + (validation.sources[k].label || k).split(":")[0]);
  for (const k of Object.keys(validation.sources))
    satLayers[satName(k)] = L.imageOverlay(`api/validation/${k}.png?dataset=${dq}`, bounds, { opacity: 0.95, className: "risk-layer", interactive: false });
  L.control.layers({ "Satellite + roads & places (Esri)": satellite, "Dark map (Esri)": streets, "Street map (OpenStreetMap)": osmStd }, {
    ...satLayers,
    "Terrain shading (Copernicus DEM)": terrain, [`${riskLabel} (Predictor)`]: riskLayer,
    "Drone-confirmed flooding": obsLayer, "Residents (fictional)": people, "Volunteers": fleet, "Drones": air, "Shelters & hospitals": places,
  }, { position: "topright" }).addTo(map);

  // --- reality check tab ---------------------------------------------------------------
  (function drawCheck() {
    const src = validation.sources;
    if (!Object.keys(src).length) return;
    const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");
    const card = (k, layerName) => {
      const v = src[k];
      if (!v) return "";
      const zones = v.top_zones.slice(0, 5).map((z) => `<tr><td>${esc(z.zone)}</td><td>${z.observed_wet_cells}</td><td>${z.predicted_high_cells}</td></tr>`).join("");
      return `<div class="card"><h4>${esc(v.label)}</h4>
        <div class="checknums"><div><b>${v.auc.toFixed(2)}</b><span>AUC (0.5 = guessing)</span></div>
          <div><b>${v.lift ?? "–"}×</b><span>more likely ${v.signal === "change" ? "changed" : "wet"} if flagged</span></div>
          <div><b>${pct(v.recall)}</b><span>of ${v.signal === "change" ? "changed" : "wet"} cells flagged</span></div></div>
        <div class="meta">${v.cells_observed_wet} ${k === "obs" && v.signal === "change" ? "changed" : "wet"} cells of ${v.cells_seen} the satellite could see.${v.risk_frames_until ? ` Prediction uses only data up to ${v.risk_frames_until.slice(5).replace("T", " ")}.` : " Compared with the highest risk the Predictor gave each cell during the event."}</div>
        ${v.before_first_flood ? `<div class="meta"><b>Using only the hours before the first flood</b> (risk up to ${esc(v.before_first_flood.risk_frames_until.slice(5).replace("T", " "))}): AUC ${v.before_first_flood.auc.toFixed(2)}, ${v.before_first_flood.lift ?? "–"}× more likely changed if flagged.</div>` : ""}
        <table class="ztable"><tr><th>Most water seen in</th><th>wet</th><th>flagged</th></tr>${zones}</table>
        <button data-sat="${esc(layerName)}">Show on map</button></div>`;
    };
    const rec = validation.records;
    const fmt = (t) => t ? t.slice(5).replace("T", " ") : "–";
    const recCard = !rec ? "" : `<div class="card"><h4>Records check: did Sentinel warn before each place was hit?</h4>
        <div class="checknums"><div><b>${rec.warned_in_time} of ${rec.places_hit}</b><span>damaged places warned before the first flood</span></div>
          ${rec.milestones.map((x) => `<div><b>${x.lead_h} h</b><span>warning before the ${esc(x.label)}</span></div>`).join("")}</div>
        <table class="ztable"><tr><th>Place (damage on record)</th><th>warned</th><th>ahead of ${fmt(rec.first_flood)}</th></tr>
          ${rec.places.map((r) => `<tr title="${esc(r.record)}"><td>${esc(r.zone)}</td><td>${r.warned_at ? fmt(r.warned_at) + ` <span class="meta">${esc(r.warned_by)}</span>` : "not warned"}</td><td>${r.lead_h == null ? "–" : (r.lead_h > 0 ? r.lead_h + " h" : "late")}</td></tr>`).join("")}</table>
        <div class="meta">Every place is timed against the first flood (${fmt(rec.first_flood)}), the earliest damage on record. Warnings use only rain that had already fallen. Source: <a href="${esc(rec.url || "#")}" target="_blank" rel="noopener" style="color:#67e8f9">${esc(rec.source)}</a>.${rec.other_warned.length ? " Also warned, no record either way: " + rec.other_warned.map((o) => esc(o.zone)).join(", ") + "." : ""}</div></div>`;
    $("check").classList.remove("muted");
    $("check").innerHTML = recCard + `<p class="meta" style="margin:8px 0">Where did the Predictor's high-risk cells (≥ ${Math.round(validation.risk_high_threshold * 100)}%) line up with what satellites saw after the event? A cell counts when at least ${Math.round(validation.wet_share_threshold * 100)}% of it was new water${src.obs && src.obs.signal === "change" ? " or ground stripped bare by the flood" : ""}.</p>`
      + Object.keys(src).map((k) => card(k, satName(k))).join("")
      + (meta.rain_mode === "hindsight" ? `<p class="meta">No weather forecast from that time is archived, so at each hour Sentinel only knew the rain that had already fallen, and assumed the last ${meta.warning_mode ? "3 h of rain would continue" : "rain would continue"} (a nowcast). Nothing from later hours is used for warnings.</p>`
        : meta.rain_mode ? `<p class="meta">True backtest: Sentinel only saw the rain forecast issued ${esc(meta.rain_mode.replace("forecast ", ""))}, as archived by Open-Meteo.</p>` : "")
      + `<p class="meta">Free Copernicus and USGS Landsat data via Microsoft Planetary Computer. Prototype model, uncalibrated: this is an honest check, not a claim of accuracy.</p>`;
    $("check").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-sat]");
      if (!b) return;
      const layer = satLayers[b.dataset.sat];
      if (map.hasLayer(layer)) { map.removeLayer(layer); b.textContent = "Show on map"; }
      else { layer.addTo(map); b.textContent = "Hide from map"; }
    });
  })();

  const stops = [[10, [253, 230, 138]], [40, [245, 158, 11]], [60, [234, 88, 12]], [80, [239, 68, 68]], [100, [220, 38, 38]]];
  const lut = new Uint8ClampedArray(101 * 4);
  for (let v = 10; v <= 100; v++) {
    let i = 0; while (i < stops.length - 2 && v > stops[i + 1][0]) i++;
    const [a, ca] = stops[i], [b, cb] = stops[i + 1], f = Math.min(1, Math.max(0, (v - a) / (b - a)));
    for (let k = 0; k < 3; k++) lut[v * 4 + k] = ca[k] + (cb[k] - ca[k]) * f;
    lut[v * 4 + 3] = 70 + 150 * Math.min(1, (v - 10) / 50);
  }
  let drawnFrame = -1;
  function drawRisk(t) {
    if (t === drawnFrame) return;
    drawnFrame = t;
    const off = t * frameSize, d = riskImg.data;
    for (let i = 0; i < frameSize; i++) {
      const l = buf[off + i] * 4, j = i * 4;
      d[j] = lut[l]; d[j + 1] = lut[l + 1]; d[j + 2] = lut[l + 2]; d[j + 3] = lut[l + 3];
    }
    riskCtx.putImageData(riskImg, 0, 0);
    riskLayer.setUrl(riskCanvas.toDataURL());
  }
  let obsCount = 0;
  function drawObserved(cells) {
    if (cells.length === obsCount) return;
    obsCount = cells.length;
    obsCtx.clearRect(0, 0, ncols, nrows);
    obsCtx.fillStyle = "rgba(34, 211, 238, 0.85)";
    for (const [r, c] of cells) obsCtx.fillRect(c, r, 1, 1);
    obsLayer.setUrl(obsCanvas.toDataURL());
  }

  // --- markers ---------------------------------------------------------------------
  const STATUS = {
    registered: ["#94a3b8", "registered, not yet at risk"], calling: ["#38bdf8", "being called"],
    no_answer: ["#38bdf8", "no answer yet, will retry"], unreachable: ["#ef4444", "unreachable: welfare check"],
    safe_in_place: ["#a3e635", "warned, safe where they are"], self_evacuating: ["#a3e635", "warned, leaving on their own"],
    needs_help: ["#f59e0b", "needs help"], awaiting_approval: ["#f59e0b", "needs help: awaiting coordinator approval"],
    awaiting_dispatch: ["#f59e0b", "approved: finding a volunteer"], assigned: ["#c084fc", "volunteer assigned"],
    picked_up: ["#c084fc", "in a volunteer's vehicle"], helped: ["#2dd4bf", "safe at shelter / hospital"],
    coordinator_handling: ["#e2e8f0", "coordinator handling directly"],
  };
  const resMarkers = new Map(), volMarkers = new Map(), droneMarkers = new Map(), px4Markers = new Map(), px4Trails = new Map();
  let routeLines = L.layerGroup().addTo(fleet), droneTrails = L.layerGroup().addTo(air);
  const divIcon = (html, cls = "icon", size = 20) => L.divIcon({ html, className: cls, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });

  function drawStatic(s) {
    places.clearLayers();
    for (const sh of s.shelters) L.marker([sh.lat, sh.lon], { icon: divIcon("⛺") }).bindTooltip(`${esc(sh.name)}<br>${sh.occupants}/${sh.capacity} people`).addTo(places);
    for (const h of s.hospitals) L.marker([h.lat, h.lon], { icon: divIcon("🏥") }).bindTooltip(`${esc(h.name)} (approx. location)<br>alerts: ${h.alerts} (${esc(s.modes.alerts)}; real hospitals are never contacted)`).addTo(places);
    L.marker(s.drone_base, { icon: divIcon("🛰️") }).bindTooltip("Drone base (simulated)").addTo(places);
  }

  function drawPeople(s) {
    for (const r of s.residents) {
      const [color, label] = STATUS[r.status] || ["#fff", r.status];
      let m = resMarkers.get(r.id);
      if (!m) {
        m = L.circleMarker([r.lat, r.lon], { radius: r.id === "R000" ? 7 : 4.5, weight: 1.2, color: "#0b1220", fillOpacity: 0.95 }).addTo(people);
        m.on("click", () => showResident(r.id));
        resMarkers.set(r.id, m);
      }
      m.setLatLng([r.lat, r.lon]);
      m.setStyle({ fillColor: color, color: r.spotted_by_drone ? "#22d3ee" : r.id === "R000" ? "#fff" : "#0b1220", weight: r.spotted_by_drone || r.id === "R000" ? 2.5 : 1.2 });
      m.bindTooltip(`<b>${esc(r.title)} ${esc(r.name)}</b> · ${esc(r.zone)}<br>${esc(label)}${r.needs.length ? "<br>needs: " + esc(r.needs.join(", ").replace(/_/g, " ")) : ""}${r.destination ? "<br>→ " + esc(r.destination) : ""}<br><span style="opacity:.7">fictional resident · ${r.language.toUpperCase()}</span>`);
    }
    routeLines.clearLayers();
    for (const v of s.volunteers) {
      const busy = v.status !== "available" && v.status !== "cooldown";
      let m = volMarkers.get(v.id);
      const color = busy ? "#c084fc" : "#475569";
      if (!m) { m = L.marker([v.lat, v.lon], { icon: divIcon("", "vol", 14) }).addTo(fleet); volMarkers.set(v.id, m); }
      m.setLatLng([v.lat, v.lon]);
      m.setIcon(divIcon(`<div class="vol" style="background:${color}"></div>`, "", 14));
      m.setOpacity(busy ? 1 : 0.55);
      m.bindTooltip(`${esc(v.name)} (volunteer, fictional)<br>${v.vehicle.replace("_", " ")} · ${v.status.replace(/_/g, " ")} · trips ${v.trips}${v.task && v.task.route_km ? ` · ${v.task.route_km} km by road` : ""}`);
      if (busy && v.task) {
        if (v.task.path && v.task.path.length > 1) {
          // real road route (OSM), solid; red if the volunteer must cross flooded streets
          L.polyline(v.task.path, { color: v.task.dry === false ? "#ef4444" : "#c084fc", weight: 3, opacity: 0.9 }).addTo(routeLines);
          if (v.status === "to_pickup")
            L.polyline([[v.task.res_lat, v.task.res_lon], [v.task.dest_lat, v.task.dest_lon]], { color: "#c084fc", weight: 1.5, dashArray: "3 6", opacity: 0.5 }).addTo(routeLines);
        } else {
          const pts = v.status === "to_destination" ? [[v.lat, v.lon], [v.task.dest_lat, v.task.dest_lon]]
            : [[v.lat, v.lon], [v.task.res_lat, v.task.res_lon], [v.task.dest_lat, v.task.dest_lon]];
          L.polyline(pts, { color: "#c084fc", weight: 2, dashArray: "5 5", opacity: 0.8 }).addTo(routeLines);
        }
      }
    }
    droneTrails.clearLayers();
    for (const d of s.drones) {
      let m = droneMarkers.get(d.id);
      if (!m) { m = L.marker([d.lat, d.lon], { icon: divIcon("✈", "icon drone", 22), zIndexOffset: 1000 }).addTo(air); droneMarkers.set(d.id, m); }
      m.setLatLng([d.lat, d.lon]);
      m.setOpacity(d.status === "docked" || d.status === "charging" ? 0.4 : 1);
      m.bindTooltip(`Drone ${d.id} (simulated) · ${d.status}${d.target_zone ? " · " + esc(d.target_zone) : ""}<br>battery ${Math.round(d.battery * 100)}% · flooded cells seen ${d.observed_cells}`);
      if (d.path.length > 1 && d.status !== "docked") L.polyline(d.path, { color: "#22d3ee", weight: 1.5, opacity: 0.6 }).addTo(droneTrails);
      if (d.status === "surveying" && d.target) L.circle(d.target, { radius: 1500, color: "#22d3ee", weight: 1, fillOpacity: 0.05 }).addTo(droneTrails);
      // PX4 SITL autopilot telemetry (SENTINEL_DRONES=px4): where the real flight controller actually is
      const t = d.px4;
      if (t && t.connected && t.lat != null) {
        let pm = px4Markers.get(d.id);
        if (!pm) { pm = L.marker([t.lat, t.lon], { icon: divIcon("✈", "icon drone px4", 24), zIndexOffset: 1100 }).addTo(air); px4Markers.set(d.id, pm); }
        pm.setLatLng([t.lat, t.lon]);
        pm.bindTooltip(`Drone ${d.id} · PX4 autopilot (SITL)<br>${esc(t.mode || "")} · ${t.alt_m ?? 0} m · battery ${t.battery != null ? Math.round(t.battery * 100) + "%" : "?"}`);
        const tr = px4Trails.get(d.id) || [];
        const last = tr[tr.length - 1];
        if (!last || Math.abs(last[0] - t.lat) + Math.abs(last[1] - t.lon) > 1e-4) tr.push([t.lat, t.lon]);
        px4Trails.set(d.id, tr.slice(-400));
        if (tr.length > 1) L.polyline(tr, { color: "#fb923c", weight: 2, opacity: 0.8 }).addTo(droneTrails);
        m.setOpacity(0.35);
      }
    }
  }

  // --- panel --------------------------------------------------------------------------
  const hhmm = (iso) => iso.slice(11, 16);
  function drawFeed(s) {
    $("feed").innerHTML = s.events.slice().reverse().map((e) =>
      `<li${e.why ? ` title="Why: ${esc(e.why)}"` : ""}><span class="t">${hhmm(e.sim_time)}</span><span class="agent a-${e.agent}">${e.agent}</span> ${esc(e.text)}${e.why ? ' <span class="whyi">ⓘ</span>' : ""}</li>`).join("");
  }
  // --- free text-to-speech in the browser -------------------------------------------------
  const LANGS = () => (state && state.languages) || {};
  const langName = (code) => (LANGS()[code] || [code])[0];
  const dirAttr = (code) => ((LANGS()[code] || [])[3] ? ` dir="rtl" lang="${code}"` : ` lang="${code}"`);
  function pickVoice(tag) {
    const vs = speechSynthesis.getVoices(), base = tag.split("-")[0];
    return vs.find((v) => v.lang === tag) || vs.find((v) => v.lang.startsWith(base + "-")) || vs.find((v) => v.lang === base) || null;
  }
  function speak(text, tag, onend) {
    if (!("speechSynthesis" in window)) { onend && onend(false); return false; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = tag;
    const v = pickVoice(tag);
    if (v) u.voice = v;
    u.onend = () => onend && onend(true);
    speechSynthesis.speak(u);
    return !!v;
  }
  if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => {};
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-say]");
    if (!b) return;
    const c = state.calls[Number(b.dataset.say)];
    const ok = speak(c.script + (c.reply ? " … " + c.reply : ""), c.voice || "en-GB");
    if (!ok) b.title = `No ${langName(c.language)} voice installed on this device; add one in your OS language settings.`;
  });

  function drawCalls(s) {
    const n = s.calls.length;
    $("calls").innerHTML = s.calls.slice().reverse().map((c, k) => {
      const u = c.understanding;
      const dir = dirAttr(c.language);
      return `<div class="card call"><h4>${esc(c.name)} <span class="muted">· ${esc(c.zone)} · ${esc(langName(c.language))} · ${hhmm(c.time)}${c.live ? " · LIVE" : ""}</span>
        <button class="say" data-say="${n - 1 - k}" title="Play this call with your browser's free text-to-speech">🔊</button></h4>
        <div class="script"${dir}>📞 ${esc(c.script)}</div>
        ${c.answered ? (c.reply ? `<div class="reply"${dir}>🗣 “${esc(c.reply)}”</div>` : '<div class="muted">waiting for reply…</div>')
          : `<div class="muted">No answer (attempt ${c.attempt}).</div>`}
        ${u ? `<div class="u">→ ${esc(u.summary_en)} <span class="muted">[${esc(u.engine)}]</span></div>` : ""}</div>`;
    }).join("") || '<p class="muted">No calls yet. Guardian calls residents once the Predictor flags their area.</p>';
  }
  function reqCard(q, s, compact = false) {
    const who = q.residents.map((rid) => s.residents.find((r) => r.id === rid)).filter(Boolean);
    const list = who.slice(0, compact ? 3 : 20).map((r) => `${esc(r.title)} ${esc(r.name)}${r.needs.length ? " (" + esc(r.needs.join(", ").replace(/_/g, " ")) + ")" : ""}`).join("<br>");
    const more = who.length > (compact ? 3 : 20) ? `<br>+${who.length - (compact ? 3 : 20)} more` : "";
    const title = q.kind === "evacuation" ? "Evacuate" : "Welfare check";
    return `<div class="card ${q.status}"><h4>${title} · ${esc(q.zone)}</h4>
      <div class="meta">${esc(q.reason)} Requested ${hhmm(q.time)}.</div>
      <div class="who">${list}${more}</div>
      ${q.status === "pending" ? `<div class="btns"><button class="btn-approve" data-req="${q.id}" data-d="approve">Approve</button>
        <button class="btn-reject" data-req="${q.id}" data-d="reject">Reject</button></div>`
        : `<div class="meta">${q.status} by ${esc(q.decided_by)}</div>`}</div>`;
  }
  function drawApprovals(s) {
    const pending = s.requests.filter((q) => q.status === "pending");
    $("appr-count").textContent = pending.length || "";
    $("approvals").innerHTML = (pending.length ? "" : '<p class="muted">Nothing waiting. Sentinel asks a human coordinator before any evacuation or welfare-check visit.</p>')
      + s.requests.slice().reverse().map((q) => reqCard(q, s)).join("");
    const t = $("approval-toast");
    if (pending.length) {
      t.hidden = false;
      t.innerHTML = `<h4>Human approval needed (${pending.length})</h4>` + reqCard(pending[0], s, true);
    } else t.hidden = true;
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-req]");
    if (!b) return;
    b.disabled = true;
    render(await api(`api/sim/requests/${b.dataset.req}`, { method: "POST", body: JSON.stringify({ decision: b.dataset.d, by: "coordinator" }) }));
  });
  function drawZones(s) {
    $("hotspots").innerHTML = s.hotspots.map((h) => {
      const pct = Math.round(h.risk_now * 100);
      return `<li><b>${esc(h.zone)}</b>: ${h.risk_now >= 0.5 ? `<span style="color:var(--bad)">${pct}% risk now</span>`
        : `<span style="color:var(--warn)">50% risk in ${h.eta_h} h</span> <span class="muted">(now ${pct}%)</span>`}</li>`;
    }).join("") || '<li class="muted">Calm. No zones forecast to flood.</li>';
  }
  function showResident(rid) {
    const r = state.residents.find((x) => x.id === rid);
    const calls = state.calls.filter((c) => c.rid === rid);
    switchTab("calls");
    if (!calls.length) $("calls").insertAdjacentHTML("afterbegin", `<div class="card"><h4>${esc(r.title)} ${esc(r.name)}</h4><div class="muted">Not called yet (${esc(STATUS[r.status]?.[1] || r.status)}).</div></div>`);
  }

  // --- live anywhere: type a city, use my location, or pick a point on the map ----------------------
  let picking = false;
  // plain-language steps for the build log ("[1/5] Terrain: ..." -> "the shape of the land")
  const STEPS = ["the shape of the land (hills, valleys, rivers)", "how much rain the ground can take",
    "neighbourhoods and hospitals", "roads, for helpers to drive on", "the map picture",
    "today's weather and dangers"];
  function plainStep(log) {
    let n = 0;
    for (const line of log) {
      const m = /^\[(\d)\/5\]/.exec(line);
      if (m) n = Number(m[1]);
      if (/^Live board|^Rain:|^[a-z]+: /.test(line) && n >= 5) n = 6;
    }
    return n;
  }
  async function watchPlace(p) {
    // build the place (terrain, roads, hospitals: a few minutes the first time), check every hazard on today's data
    $("watch-results").hidden = true;
    const who = `${p.name}${p.country ? ", " + p.country : ""}`;
    const t0 = Date.now();
    $("wj-title").textContent = `Loading ${who}…`;
    $("wj-step").textContent = "Starting…";
    $("wj-bar").style.width = "3%";
    $("wj-log").textContent = "";
    $("watch-job").hidden = false;
    try {
      let job = await api("api/places/build", { method: "POST", body: JSON.stringify({
        name: p.name, lat: p.lat, lon: p.lon, country: p.country, country_code: p.country_code,
        timezone: p.timezone, admin1: p.admin1, scenario: "live" }) });
      while (job.status === "running") {
        await new Promise((r) => setTimeout(r, 1500));
        job = await api(`api/places/jobs/${job.id}`);
        const n = Math.max(1, plainStep(job.log));
        const mins = Math.floor((Date.now() - t0) / 60000);
        $("wj-step").textContent = `Step ${n} of ${STEPS.length}: ${STEPS[n - 1]}`;
        $("wj-bar").style.width = `${Math.round((n - 0.5) / STEPS.length * 100)}%`;
        $("wj-time").textContent = `${mins ? mins + " min so far. " : ""}A new place takes a few minutes the first time, then opens instantly. The current place stays on screen until it's ready.`;
        $("wj-log").textContent = job.log.join("\n");
      }
      if (job.status === "done") { $("wj-step").textContent = `${who} is ready. Opening…`; $("wj-bar").style.width = "100%"; location.search = "?dataset=" + encodeURIComponent(job.dataset); }
      else { $("wj-step").textContent = `Sorry, ${who} couldn't be loaded. Please try again.`; $("wj-log").textContent += "\n" + job.error; }
    } catch (err) { $("wj-step").textContent = "Sorry, something went wrong. Please try again."; $("wj-log").textContent += "\n" + err.message; }
  }
  $("wj-cancel").onclick = () => { $("watch-job").hidden = true; };
  const watchPoint = async (lat, lon) => {
    $("wj-title").textContent = "Finding the place…"; $("wj-step").textContent = ""; $("wj-time").textContent = ""; $("wj-log").textContent = ""; $("watch-job").hidden = false;
    const p = await api(`api/places/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`)
      .catch(() => ({ name: `${lat.toFixed(3)}, ${lon.toFixed(3)}`, lat, lon }));
    watchPlace(p);
  };
  // opened from World watch after a coordinator approved the full response: load that place right away
  const ww = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(qs.get("watch") || "");
  if (ww) { history.replaceState(null, "", "/control"); watchPoint(+ww[1], +ww[2]); }
  let searchT = null;
  $("watch-q").oninput = () => {
    clearTimeout(searchT);
    const q = $("watch-q").value.trim();
    if (q.length < 2) { $("watch-results").hidden = true; return; }
    searchT = setTimeout(async () => {
      const ul = $("watch-results");
      ul.hidden = false; ul.innerHTML = '<li class="muted">searching…</li>';
      try {
        const hits = await api(`api/places/search?q=${encodeURIComponent(q)}`);
        ul.innerHTML = hits.map((h, i) => `<li data-i="${i}">${esc(h.name)}<span class="muted">${h.admin1 ? esc(h.admin1) + ", " : ""}${esc(h.country || "")}</span></li>`).join("")
          || '<li class="muted">no match, try another spelling or pick on the map</li>';
        ul.onclick = (e) => { const li = e.target.closest("li[data-i]"); if (li) watchPlace(hits[Number(li.dataset.i)]); };
      } catch (err) { ul.innerHTML = `<li class="muted">search unavailable: ${esc(err.message)}</li>`; }
    }, 350);
  };
  $("watch-q").onkeydown = (e) => { if (e.key === "Escape") $("watch-results").hidden = true; };
  document.addEventListener("click", (e) => { if (!e.target.closest(".watch")) $("watch-results").hidden = true; });
  const myLocation = () => new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error("this browser has no location"));
    navigator.geolocation.getCurrentPosition((p) => res(p.coords), (e) => rej(new Error(e.message || "location blocked")),
      { timeout: 15000, maximumAge: 600000 });
  });
  $("watch-me").onclick = async () => {
    try { const c = await myLocation(); watchPoint(c.latitude, c.longitude); }
    catch (err) { $("wj-title").textContent = "Couldn't get your location"; $("wj-step").textContent = "Type a city in the search box, or pick a point on the map."; $("wj-log").textContent = err.message; $("watch-job").hidden = false; }
  };
  const setPicking = (on) => { picking = on; $("map").classList.toggle("picking", on); $("watch-map").classList.toggle("on", on); $("pick-hint").hidden = !on; };
  $("watch-map").onclick = () => setPicking(!picking);
  $("pick-cancel").onclick = (e) => { e.preventDefault(); setPicking(false); };
  map.on("click", (ev) => { if (!picking) return; ev.picked = true; setPicking(false); watchPoint(ev.latlng.lat, ev.latlng.lng); });
  // first visit (no place watched yet, nothing asked for in the URL): open live where the user is
  if (!window.SENTINEL_STATIC && !qs.get("dataset") && !sc.items.some((it) => it.group === "Live · recent places")) {
    myLocation().then((c) => watchPoint(c.latitude, c.longitude)).catch(() => {});
  }

  // --- cell explanation ---------------------------------------------------------------
  let marker = null;
  map.on("click", async (ev) => {
    if (picking || ev.picked) return;
    const row = Math.floor((north - ev.latlng.lat) / cell_deg), col = Math.floor((ev.latlng.lng - west) / cell_deg);
    if (row < 0 || col < 0 || row >= nrows || col >= ncols) return;
    if (marker) marker.remove();
    const s0 = north - row * cell_deg, w0 = west + col * cell_deg;
    marker = L.rectangle([[s0 - cell_deg, w0], [s0, w0 + cell_deg]], { color: "#38bdf8", weight: 2, fill: false }).addTo(map);
    const e = await api(`api/explain?row=${row}&col=${col}&t=${state.frame}&dataset=${dq}`);
    switchTab("cell");
    if (!e.land) { $("explain").innerHTML = '<span class="muted">Sea / water cell, not modelled.</span>'; return; }
    const bar = (v) => `<div class="bar"><i style="width:${Math.round(v * 100)}%"></i></div>`;
    const unit = meta.frame_hours === 24 ? " days" : " h";
    const eta = e.eta_h < 0 ? `not within 12${unit}` : e.eta_h === 0 ? "now" : `in ${e.eta_h}${unit}`;
    if (e.hazard === "quake") {
      const q = e.quake || {};
      $("explain").innerHTML = `<table>
        <tr><td><b>${riskLabel}</b></td><td><b>${Math.round(e.risk * 100)}%</b></td></tr>
        <tr><td>Estimated shaking</td><td>MMI ${e.mmi}</td></tr>
        <tr><td>Tsunami risk here</td><td>${e.tsunami_pct}%${e.tsunami_arrival_min != null ? ` <span class="muted">(wave ~${e.tsunami_arrival_min} min after the quake)</span>` : ""}</td></tr>
        <tr><td>Earthquake</td><td>M${q.mag} · ${esc(q.time || "")} UTC · ${q.depth_km} km deep</td></tr>
        <tr><td>Elevation</td><td>${e.elevation_m} m</td></tr>
        </table><div class="muted" style="margin-top:6px">${e.model_version} · USGS catalogue · Bakun &amp; Wentworth 1997 · earthquakes cannot be forecast: this is a fast alert · prototype</div>`;
      return;
    }
    if (e.hazard === "volcano") {
      $("explain").innerHTML = `<table>
        <tr><td><b>${riskLabel}</b></td><td><b>${Math.round(e.risk * 100)}%</b></td></tr>
        <tr><td>Earthquakes in the last 24 h</td><td>${e.quakes_24h} <span class="muted">(normal: ${e.baseline_per_day} a day)</span></td></tr>
        <tr><td>Closeness to the swarm</td><td>${e.near_swarm_pct}%</td></tr>
        <tr><td>Elevation</td><td>${e.elevation_m} m</td></tr>
        </table><div class="muted" style="margin-top:6px">${e.model_version} · EMSC earthquake catalogue · an eruption MAY follow; this does not say when or where · prototype</div>`;
      return;
    }
    if (e.hazard === "landslide") {
      $("explain").innerHTML = `<table>
        <tr><td><b>${riskLabel}</b></td><td><b>${Math.round(e.risk * 100)}%</b></td></tr>
        <tr><td>Reaches 50%</td><td>${eta}</td></tr>
        <tr><td>Slope (250 m average)</td><td>${e.slope_deg}° <span class="muted">· steepness factor ${e.susceptibility}</span></td></tr>
        <tr><td>Rain vs landslide threshold</td><td>${e.exceedance_pct}%</td></tr>
        <tr><td>Rain now / last 24 h</td><td>${e.rain_now_mm_h} mm/h / ${e.rain_last_24h_mm} mm</td></tr>
        <tr><td>Elevation</td><td>${e.elevation_m} m</td></tr>
        </table><div class="muted" style="margin-top:6px">${e.model_version} · threshold I = 14.82·D^-0.39 mm/h (Caine 1980) · prototype, uncalibrated</div>`;
      return;
    }
    if (e.hazard) {
      $("explain").innerHTML = `<table>
        <tr><td><b>${riskLabel}</b></td><td><b>${Math.round(e.risk * 100)}%</b></td></tr>
        <tr><td>Reaches 50%</td><td>${eta}</td></tr>
        <tr><td>${esc(e.driver)} now</td><td>${e.value_now} ${e.unit}</td></tr>
        <tr><td>${e.worst_word} in the next 24 h</td><td>${e.worst_next_24h} ${e.unit}</td></tr>
        <tr><td>Danger level</td><td>${e.danger_word} ${e.danger} ${e.unit}</td></tr>
        <tr><td>Elevation</td><td>${e.elevation_m} m${e.lapse ? ' <span class="muted">(-6.5 °C per km applied)</span>' : ""}</td></tr>
        </table><div class="muted" style="margin-top:6px">${e.model_version} · prototype, uncalibrated</div>`;
      return;
    }
    $("explain").innerHTML = `<table>
      <tr><td><b>${riskLabel}</b></td><td><b>${Math.round(e.risk * 100)}%</b></td></tr>
      <tr><td>Reaches 50%</td><td>${eta}</td></tr>
      <tr><td>Water index</td><td>${e.water_index_mm} mm</td></tr>
      <tr><td>Rain now / last 6 h / so far</td><td>${e.rain_now_mm_h} / ${e.rain_last_6h_mm} / ${e.rain_so_far_mm} mm</td></tr>
      <tr><td>Elevation</td><td>${e.elevation_m} m</td></tr>
      <tr><td colspan="2"><b>Terrain susceptibility ${e.susceptibility.toFixed(2)}</b></td></tr>
      ${Object.entries(e.factors).map(([k, v]) => `<tr><td>${k.replace("_", " ")} <span class="muted">×${v.weight} · ${esc(v.detail)}</span>${bar(v.score)}</td><td>${v.score.toFixed(2)}</td></tr>`).join("")}
      </table><div class="muted" style="margin-top:6px">${e.model_version} · prototype, uncalibrated</div>`;
  });

  // --- tabs ---------------------------------------------------------------------------
  function switchTab(name) {
    document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.id === "tab-" + name));
  }
  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));

  // --- timeline -------------------------------------------------------------------------
  const chart = $("rainchart");
  const maxRain = Math.max(...frames.map(chartValue), 1);
  function drawChart(t) {
    const w = (chart.width = chart.clientWidth * devicePixelRatio), h = (chart.height = 44 * devicePixelRatio);
    const c = chart.getContext("2d"), bw = w / frames.length;
    frames.forEach((f, i) => {
      const bh = (chartValue(f) / maxRain) * (h - 12 * devicePixelRatio);
      c.fillStyle = i <= t ? "#38bdf8" : "#2b3a5c";
      c.fillRect(i * bw, h - bh, Math.max(1, bw - 1), bh);
      if (meta.frame_hours === 24 ? f.time.slice(8, 10) === "01" : f.time.endsWith("T00:00")) {
        c.fillStyle = "#8796b3"; c.font = `${10 * devicePixelRatio}px system-ui`;
        c.fillText(f.time.slice(5, 10), i * bw + 2, 10 * devicePixelRatio); c.fillRect(i * bw, 0, 1, h);
      }
    });
    c.fillStyle = "#f8fafc"; c.fillRect(t * bw + bw / 2 - 1, 0, 2 * devicePixelRatio, h);
  }

  // --- render loop ------------------------------------------------------------------------
  let state = null, staticDrawn = false, lastPending = 0;
  function render(s) {
    state = s;
    if (!staticDrawn) { drawStatic(s); staticDrawn = true; }
    drawRisk(s.frame);
    drawObserved(s.observed);
    drawPeople(s);
    const dt = new Date(s.time + ":00");
    $("clock-date").textContent = dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) + " · " + (s.modes.place || "Dubai");
    $("clock-time").textContent = hhmm(s.time);
    $("stat-rain").textContent = s.rain_mm_h.toFixed(1);
    const m = s.metrics;
    $("m-warned").textContent = m.warned; $("m-helped").textContent = m.helped; $("m-missed").textContent = m.missed;
    $("m-calls").textContent = m.calls_placed; $("m-drones").textContent = m.drone_flights; $("m-hosp").textContent = m.hospital_alerts;
    $("modes").textContent = `orchestrator: ${s.modes.orchestrator} · phone: ${s.modes.phone} · understanding: ${s.modes.nlu} · routing: ${s.modes.routing} · drones: ${s.modes.drones} · hospital alerts: ${s.modes.alerts}${s.modes.auto_approve ? " · AUTO-APPROVE (test)" : ""}`;
    drawFeed(s); drawCalls(s); drawApprovals(s); drawZones(s); drawChart(s.frame);
    openLiveCall(s);
    const pending = m.pending_approvals;
    if (pending > lastPending && $("pause-on-approval").checked && timer) setPlaying(false);
    lastPending = pending;
    if (s.done) {
      setPlaying(false);
      $("summary").hidden = false;
      $("summary").innerHTML = `<div class="box"><div class="muted">Storm replay complete · ${esc(s.time.slice(0, 10))}</div>
        <div class="nums"><div><b>${m.warned}</b>warned</div><div><b style="color:var(--ok)">${m.helped}</b>helped out</div><div><b style="color:${m.missed ? "var(--bad)" : "var(--ok)"}">${m.missed}</b>missed</div></div>
        <div class="muted">${m.calls_placed} calls · ${m.drone_flights} drone flights · ${m.hospital_alerts} hospital alerts<br>
        ${m.reached_before_impact} of ${m.in_flooded_cells} registered residents in flooded streets were reached before the water.<br>Fictional residents · prototype model · simulation</div>
        <p><button onclick="document.getElementById('summary').hidden=true">Close</button></p></div>`;
    } else $("summary").hidden = true;
  }

  let timer = null, busy = false;
  async function tick() {
    if (busy || !state || state.done || callOpenFor) return;
    busy = true;
    try { render(await api("api/sim/step?minutes=10", { method: "POST" })); } finally { busy = false; }
  }
  function setPlaying(on) {
    clearInterval(timer); timer = null;
    $("btn-play").textContent = on ? "❚❚" : "▶";
    if (on && $("speed").value === "live") { $("speed").value = "3"; }  // playing fast leaves real time
    if (on) timer = setInterval(tick, 1000 / Number($("speed").value));
  }
  $("btn-play").onclick = () => setPlaying(!timer);
  $("speed").onchange = () => timer && setPlaying(true);
  $("btn-step").onclick = tick;
  async function reset() {
    setPlaying(false); obsCount = -1; lastPending = 0; callOpenFor = null;
    render(await api("api/sim/reset", { method: "POST", body: resetBody({ browser_call: $("browser-call").checked }) }));
  }
  $("btn-reset").onclick = reset;
  $("browser-call").onchange = reset;

  // --- free live call in the browser ----------------------------------------------------------
  let callOpenFor = null, whisper = false, recorder = null;
  api("api/speech").then((r) => (whisper = r.whisper)).catch(() => {});
  function openLiveCall(s) {
    const c = s.calls.slice().reverse().find((x) => x.live && x.answered && !x.reply);
    const r = c && s.residents.find((x) => x.id === c.rid);
    if (!c || !r || r.status !== "calling") { $("live-call").hidden = true; callOpenFor = null; return; }
    if (callOpenFor === c.rid + c.attempt) return;
    callOpenFor = c.rid + c.attempt;
    setPlaying(false);
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const how = whisper ? "local Whisper (free, offline)" : SR ? "your browser's speech recognition (free)" : "typing (no speech recognition in this browser)";
    $("live-call").hidden = false;
    $("live-call").innerHTML = `<div class="box">
      <div class="ring">📞 Sentinel is calling <b>${esc(c.name)}</b> in ${esc(langName(c.language))}. You are ${esc(r.title)} ${esc(r.name.split(" ")[0])}.</div>
      <div class="script"${dirAttr(c.language)}>${esc(c.script)}</div>
      <div class="btns"><button id="lc-play">▶ Hear the call</button>
        <button id="lc-talk" class="btn-approve">🎙 Answer by voice</button></div>
      <div class="muted" id="lc-status">Reply is transcribed by ${how}.</div>
      <div class="btns"><input id="lc-text"${dirAttr(c.language)} placeholder="…or type the reply" style="flex:1">
        <button id="lc-send">Send</button></div></div>`;
    const status = (t) => ($("lc-status").textContent = t);
    const send = async (text) => {
      if (!text) return status("Nothing heard. Try again or type the reply.");
      status("Understanding the reply…");
      render(await api(`api/sim/calls/${c.rid}/reply`, { method: "POST", body: JSON.stringify({ text, lang: c.language }) }));
    };
    $("lc-play").onclick = () => { if (!speak(c.script, c.voice)) status(`No ${langName(c.language)} voice on this device; the text is shown above. Add one in OS language settings.`); };
    $("lc-send").onclick = () => send($("lc-text").value.trim());
    $("lc-text").onkeydown = (e) => e.key === "Enter" && send($("lc-text").value.trim());
    $("lc-talk").onclick = async () => {
      speechSynthesis && speechSynthesis.cancel();
      if (whisper && navigator.mediaDevices) {
        if (recorder && recorder.state === "recording") { recorder.stop(); return; }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const chunks = [];
        recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (e) => chunks.push(e.data);
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          status("Transcribing with Whisper…");
          const blob = new Blob(chunks, { type: recorder.mimeType });
          const res = await fetch(`api/sim/calls/${c.rid}/audio?lang=${c.language}`, { method: "POST", body: blob });
          if (res.ok) render(await res.json()); else status("Transcription failed; please type the reply.");
        };
        recorder.start();
        $("lc-talk").textContent = "⏹ Stop and send";
        status("Recording… speak now.");
      } else if (SR) {
        const rec = new SR();
        rec.lang = c.voice; rec.interimResults = false; rec.maxAlternatives = 1;
        rec.onresult = (e) => { const t = e.results[0][0].transcript; $("lc-text").value = t; send(t); };
        rec.onerror = (e) => status(`Speech recognition error (${e.error}). Type the reply instead.`);
        rec.start();
        status("Listening… speak now.");
      } else status("This browser has no speech recognition. Type the reply, or install faster-whisper.");
    };
    $("lc-play").click();
  }
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "SELECT") return;
    if (e.code === "Space") { e.preventDefault(); setPlaying(!timer); }
    if (e.code === "ArrowRight") tick();
  });
  window.addEventListener("resize", () => state && drawChart(state.frame));

  // --- LIVE: the agents' clock follows real time; new data every 15 min is swapped in without a reset ---------
  const isLive = () => state && state.modes.live;
  async function liveTick() {
    if (!isLive() || busy || callOpenFor || $("speed").value !== "live") return;
    busy = true;
    try { render(await api("api/sim/catchup", { method: "POST" })); } finally { busy = false; }
  }
  if (firstState && firstState.modes.live) {
    $("speed").value = "live";
    document.querySelector(".brand .sub").insertAdjacentHTML("afterbegin", '<span class="livebadge">LIVE</span>');
    liveTick();
  }
  setInterval(liveTick, 30000);
  let boardStamp = null;
  async function refreshBoard() {
    if (!liveSlug) return;
    const b = await api(`api/live/board?slug=${liveSlug}`).catch(() => null);
    if (!b) { $("liveboard").textContent = "The live board could not be loaded."; return; }
    $("tab-live-btn").hidden = false;
    const tz = b.timezone;
    const local = (iso) => iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }) : "";
    const cls = (x) => x.status !== "ok" ? "off" : x.cells_high > 0 && x.first_high ? "high" : (x.share_high || 0) > 0 ? "watch" : "calm";
    const word = (x) => x.status === "quiet" ? "quiet" : x.status !== "ok" ? "no data" : x.cells_high > 0 ? `${x.cells_high} cells high` : "calm";
    const when = (x) => x.status !== "ok" ? esc(x.note || "") : x.first_high ? `high risk from ${esc(x.first_high.replace("T", " "))}` : "no high risk in the next hours";
    const f = b.feeds || {};
    const riv = f.rivers || {}, sat = f.satellites || {}, fir = f.fires || {};
    $("liveboard").innerHTML = `<div class="muted">Every hazard on today's real data for <b>${esc(b.place)}</b>. Updated ${local(b.generated_at)} (${esc(tz)}), refreshes every ${b.refresh_min} min. Click one to act on it.</div>`
      + b.hazards.map((x) => `<div class="hz ${cls(x)}${x.dataset === dataset ? " on" : ""}" data-ds="${esc(x.dataset || "")}">
          <span class="n">${esc(x.name || x.hazard)}${x.dataset === dataset ? " · agents acting" : ""}</span><span class="v">${word(x)}</span>
          <span class="d">${when(x)}${x.status === "ok" && x.extreme != null ? ` · extreme ${x.extreme} ${esc(x.unit)}` : ""}</span></div>`).join("")
      + `<div class="feeds"><h4>Other live feeds</h4>
          <div><b>Rivers</b> (GloFAS): ${riv.status === "ok" ? `peak ${Math.round(riv.peak_7d_m3s)} m³/s on ${esc(riv.peak_day)}, ${riv.ratio}x the last 30 days` : esc(riv.note || "no data")}</div>
          <div><b>Satellites</b>: ${sat.status === "ok" ? `Sentinel-2 ${esc(sat.sentinel2 ? sat.sentinel2.date.replace("T", " ") + ` (${Math.round(sat.sentinel2.cloud ?? 0)}% cloud)` : "none in 30 days")} · Sentinel-1 ${esc(sat.sentinel1 ? sat.sentinel1.date.replace("T", " ") : "none in 30 days")}` : esc(sat.note || "no data")}</div>
          <div><b>Fires</b> (NASA FIRMS): ${fir.status === "ok" ? `${fir.count} detections in 48 h` : esc(fir.note || "no data")}</div></div>`;
    $("liveboard").querySelectorAll(".hz[data-ds]").forEach((el) => {
      if (el.dataset.ds && el.dataset.ds !== dataset) el.onclick = () => (location.search = "?dataset=" + encodeURIComponent(el.dataset.ds));
    });
    if (boardStamp && boardStamp !== b.generated_at) render(await api("api/sim/state"));  // new data swapped in
    boardStamp = b.generated_at;
  }
  refreshBoard();
  setInterval(refreshBoard, 60000);

  render(firstState);
  // PX4 autopilots keep flying in real time while the replay is paused: keep their telemetry fresh
  setInterval(async () => {
    if (!state || !String(state.modes.drones).startsWith("px4") || timer || busy) return;
    render(await api("api/sim/state"));
  }, 1000);
  window.sentinel = { api, render, tick, get state() { return state; } };
})();
