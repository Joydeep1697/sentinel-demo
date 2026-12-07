/* Sentinel World watch: every danger on the planet that Sentinel is watching, and what its agents did about it. */
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const api = async (p, opts) => { const r = await fetch(p, opts); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
  const ICON = { quake: "🌐", tsunami: "🌊", cyclone: "🌀", flood: "💧", volcano: "🌋", wildfire: "🔥", drought: "🏜️", storm: "⛈️",
    landslide: "⛰️", heat: "🌡️", cold: "❄️", wind: "💨", rain: "🌧️" };
  const LV = { critical: "CRITICAL", high: "HIGH", watch: "WATCH" };
  const people = (m) => (m >= 1 ? `≈ ${m.toLocaleString([], { maximumFractionDigits: 1 })} M people` : m > 0 ? `≈ ${Math.round(m * 1000).toLocaleString()} k people` : "");
  const ago = (iso) => {
    if (!iso) return "";
    const d = new Date(iso.length <= 10 ? iso + "T00:00:00Z" : iso.endsWith("Z") || /[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z");
    const m = Math.round((Date.now() - d) / 60000);
    if (isNaN(m)) return "";
    if (m < 0) return m > -1440 ? "today" : `in ${Math.round(-m / 1440)} d`;
    return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };

  let map = null, layer = null, reach = null, st = null, filter = "all", selId = null, since = null, voice = false;
  const markers = {};
  try { voice = localStorage.getItem("ww-voice") === "1"; } catch (e) { /* private mode */ }

  // --- clock ---------------------------------------------------------------------------------------
  setInterval(() => { $("wb-clock").textContent = new Date().toISOString().slice(11, 19) + " UTC"; }, 1000);

  // --- voice: Sentinel reads its alerts aloud (free, built into the browser) -------------------------
  function setVoice(on) {
    voice = on;
    $("wb-voice").textContent = on ? "🔊 Voice on" : "🔈 Voice off";
    $("wb-voice").classList.toggle("on", on);
    try { localStorage.setItem("ww-voice", on ? "1" : "0"); } catch (e) { /* private mode */ }
  }
  function say(text) {
    if (!voice || !("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.97; u.pitch = 0.9;
    speechSynthesis.speak(u);
  }
  $("wb-voice").onclick = () => { setVoice(!voice); if (voice) say(briefing()); };
  setVoice(voice);

  function briefing() {
    if (!st) return "Sentinel World watch is starting.";
    const c = st.counts, top = st.threats.filter((t) => t.level !== "watch").slice(0, 3);
    let s = `Sentinel World watch. World status: level ${st.level.n}, ${st.level.label.toLowerCase()}. `;
    s += `${c.critical} critical and ${c.high} high threats. `;
    top.forEach((t) => { s += `${LV[t.level]}: ${t.title.replace(/·/g, ",")}. `; });
    return s;
  }

  // --- the threat list and the map ------------------------------------------------------------------
  const req = (t) => (st.requests || []).find((r) => r.id === t.id);
  function actions(t) {
    const r = req(t);
    if (!r) return "";
    if (r.status === "pending") return `<div class="act"><button class="ok-btn" data-ok="${esc(t.id)}">Approve full response near ${esc(r.place.name)}</button><button class="no-btn" data-no="${esc(t.id)}">Not now</button></div>`;
    if (r.status === "approved") return `<div class="act"><span class="state">✓ Approved.</span><button class="ok-btn" data-open="${esc(t.id)}">Open response</button></div>`;
    return `<div class="act"><span class="state" style="color:var(--muted)">Coordinator said not now.</span></div>`;
  }
  function card(t) {
    const ex = t.exposure;
    return `<div class="th ${t.level}${t.id === selId ? " sel" : ""}" data-id="${esc(t.id)}">
      <div class="t1"><span class="lv">${LV[t.level]}</span><span>${ICON[t.hazard] || "⚠️"} ${esc(t.title)}</span></div>
      <div class="t2">${esc(t.detail)}</div>
      <div class="t3">${[people(ex.people_m) && people(ex.people_m) + " within " + ex.reach_km + " km", `nearest city ${esc(ex.nearest.name)} (${ex.nearest.km} km)`, esc(t.source), ago(t.at)].filter(Boolean).join(" · ")}</div>
      ${t.level !== "watch" ? actions(t) : ""}</div>`;
  }
  function drawList() {
    const list = st.threats.filter((t) => filter === "all" || t.level === filter);
    $("th-list").innerHTML = list.length ? list.slice(0, 150).map(card).join("")
      : `<div class="th-empty">${filter === "all" ? "Nothing dangerous on the feeds right now." : "None at this level right now."}</div>`;
    $("th-sub").textContent = `${st.threats.length} on watch`;
  }
  function popup(t) {
    return `<div class="wpop"><h4>${ICON[t.hazard] || ""} ${esc(t.title)}</h4><div>${esc(t.detail)}</div>
      <div class="meta">${esc(people(t.exposure.people_m) || "No big city")} within ${t.exposure.reach_km} km · ${esc(t.source)} · ${ago(t.at)}</div>
      <div style="margin-top:4px"><b>What people there should do:</b> ${esc(t.todo)}</div>
      ${t.url ? `<div><a href="${esc(t.url)}" target="_blank" rel="noopener">Source report ↗</a></div>` : ""}${t.level !== "watch" ? actions(t) : ""}</div>`;
  }
  function drawMap() {
    if (!map) return;
    if (layer) map.removeLayer(layer);
    if (!$("t-world").checked) return;
    layer = L.layerGroup();
    for (const t of [...st.threats].reverse()) {  // critical drawn last, on top
      const m = L.marker([t.lat, t.lon], { zIndexOffset: { critical: 900, high: 500, watch: 0 }[t.level],
        icon: L.divIcon({ className: "", iconSize: [14, 14], html: `<div class="wm ${t.level}"><i></i>${t.level !== "watch" ? `<span class="em">${ICON[t.hazard] || ""}</span>` : ""}</div>` }) })
        .bindPopup(() => popup(t), { maxWidth: 320 });
      m.on("click", () => select(t.id, false));
      markers[t.id] = m;
      layer.addLayer(m);
    }
    layer.addTo(map);
  }
  function select(id, fly = true) {
    selId = id;
    const t = st && st.threats.find((x) => x.id === id);
    if (!t || !map) return;
    if (reach) map.removeLayer(reach);
    reach = L.circle([t.lat, t.lon], { radius: t.exposure.reach_km * 1000, color: t.level === "critical" ? "#ff3b3b" : t.level === "high" ? "#ff9f1a" : "#facc15",
      weight: 1, fillOpacity: 0.08, dashArray: "4 4" }).addTo(map);
    if (fly) map.flyTo([t.lat, t.lon], Math.max(map.getZoom(), 5), { duration: 1.2 });
    if (fly && markers[t.id]) setTimeout(() => markers[t.id].openPopup(), 1300);
    document.querySelectorAll(".th").forEach((el) => el.classList.toggle("sel", el.dataset.id === id));
  }
  function drawBar() {
    const lv = st.level, c = st.counts;
    $("wb-level").className = `lvl l${lv.n}`;
    $("wb-level").textContent = `LEVEL ${lv.n} · ${lv.label}`;
    $("wb-counts").innerHTML = `<b class="c">${c.critical}</b> critical · <b class="h">${c.high}</b> high · <b class="w">${c.watch}</b> watch`;
    $("wb-people").textContent = st.people_m ? `${people(st.people_m)} near danger` : "";
    const src = Object.entries(st.sources || {});
    const bad = src.filter(([, v]) => !v.startsWith("ok"));
    $("wb-scan").className = "scan" + (bad.length ? " bad" : "");
    $("wb-scan").title = src.map(([k, v]) => `${k}: ${v}`).join("\n") || "Starting";
    const NAMES = { usgs: "USGS quakes", gdacs: "GDACS", eonet: "NASA EONET", cities: "City forecasts" };
    $("th-src").innerHTML = src.length ? "Feeds: " + src.map(([k, v]) => `${NAMES[k] || k} <span style="color:${v.startsWith("ok") ? "var(--ok)" : "var(--high)"}">${v.startsWith("ok") ? "✓" : "✗"}</span>`).join(" · ")
      + ` · <a href="/audit" style="color:var(--accent)">Audit log</a>` : "Feeds: starting…";
  }
  async function load() {
    st = await api("/api/world").catch(() => st);
    if (!st) return;
    drawBar(); drawList(); drawMap();
  }

  // --- the agents' ticker and the alert banner ---------------------------------------------------------
  let tick = [];
  function drawTicker() {
    if (!tick.length) return;
    $("tk-text").innerHTML = tick.slice(-14).map((e) => `<span class="${e.level === "critical" ? "c" : e.level === "high" ? "h" : ""}">${esc(e.at.slice(11, 16))} <b>${esc(e.agent.toUpperCase())}</b> ${esc(e.text)}</span>`).join(" &nbsp;◆&nbsp; ");
  }
  let siren = null;
  function beep(level) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; g.gain.value = 0.06; o.connect(g).connect(ctx.destination);
      const f = level === "critical" ? [880, 660, 880, 660] : [660, 880];
      f.forEach((hz, i) => o.frequency.setValueAtTime(hz, ctx.currentTime + i * 0.25));
      o.start(); o.stop(ctx.currentTime + f.length * 0.25);
    } catch (e) { /* no sound */ }
  }
  function banner(events) {
    const det = events.find((e) => e.kind === "detected");
    const t = det && st && st.threats.find((x) => x.id === det.threat);
    if (!t) return;
    const steps = events.filter((e) => e.threat === t.id).map((e) => `${e.agent}: ${e.text}`);
    $("banner").className = t.level;
    $("bn-lvl").textContent = `${LV[t.level]} ALERT`;
    $("bn-title").textContent = `${ICON[t.hazard] || "⚠️"} ${t.title}`;
    $("bn-detail").textContent = `${t.detail} ${people(t.exposure.people_m) ? people(t.exposure.people_m) + " within " + t.exposure.reach_km + " km." : ""}`;
    $("bn-steps").innerHTML = steps.slice(0, 4).map((s) => `<div>${esc(s)}</div>`).join("");
    $("banner").hidden = false;
    $("bn-go").onclick = () => { $("banner").hidden = true; select(t.id); };
    beep(t.level);
    say(`${LV[t.level]} alert. ${t.title.replace(/·/g, ",")}. ${t.detail} ${t.todo}`);
    clearTimeout(siren);
    siren = setTimeout(() => { $("banner").hidden = true; }, 45000);
  }
  $("bn-ok").onclick = () => { $("banner").hidden = true; if ("speechSynthesis" in window) speechSynthesis.cancel(); };

  async function poll() {
    const ev = await api(`/api/world/feed?since=${since ?? 0}`).catch(() => null);
    if (!ev) return;
    const firstPoll = since === null;
    tick = tick.concat(ev).slice(-60);
    if (ev.length) since = ev[ev.length - 1].id; else if (firstPoll) since = 0;
    drawTicker();
    if (ev.length) await load();
    if (!firstPoll) {
      const fresh = ev.filter((e) => e.banner);
      if (fresh.length) {  // a new or worse danger: show the worst one
        const worst = fresh.find((e) => e.level === "critical") || fresh[0];
        banner(ev.filter((e) => e.threat === worst.threat));
      }
    }
  }

  // --- buttons -------------------------------------------------------------------------------------
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-ok],button[data-no],button[data-open]");
    if (b) {
      e.stopPropagation();
      const id = b.dataset.ok || b.dataset.no || b.dataset.open;
      if (b.dataset.open) { const r = st.requests.find((x) => x.id === id); location.href = `/control?watch=${r.lat},${r.lon}`; return; }
      b.disabled = true;
      const r = await api("/api/world/decide", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, decision: b.dataset.ok ? "approve" : "reject" }) }).catch(() => null);
      await load(); poll();
      if (r && r.status === "approved") location.href = `/control?watch=${r.lat},${r.lon}`;
      return;
    }
    const c = e.target.closest(".th[data-id]");
    if (c) select(c.dataset.id);
  });
  $("th-filter").onclick = (e) => {
    const b = e.target.closest("button[data-f]");
    if (!b) return;
    filter = b.dataset.f;
    document.querySelectorAll("#th-filter button").forEach((x) => x.classList.toggle("on", x === b));
    drawList();
  };
  $("th-min").onclick = () => { $("threats").classList.toggle("min"); $("th-min").textContent = $("threats").classList.contains("min") ? "+" : "–"; };
  $("th-check").onclick = async () => {
    $("wb-scan").classList.add("busy"); $("th-check").disabled = true;
    await api("/api/world/check", { method: "POST" }).catch(() => null);
    $("th-check").disabled = false; $("wb-scan").classList.remove("busy");
    await load(); poll();
  };
  $("t-world").onchange = drawMap;

  function start() {
    map = window.sentinelMap;
    if (window.innerWidth <= 640) { $("panel").classList.add("min"); $("collapse").textContent = "›"; }  // phones: the map first
    load().then(() => {
      // the opening view: the worst danger on Earth, unless you came for your own place
      const top = st && st.threats.find((t) => t.level !== "watch");
      if (top && !/[?&]me\b/.test(location.search)) select(top.id, false);
    });
    poll();
    setInterval(poll, 10000);
    setInterval(load, 60000);
  }
  if (window.sentinelMap) start(); else window.addEventListener("sentinel-map", start, { once: true });
})();
