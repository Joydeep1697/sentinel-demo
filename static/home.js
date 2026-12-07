/* Sentinel home: one question, "is there any danger where I am?", answered in plain words. */
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const api = async (path, opts = {}) => {
    const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
    if (!r.ok) throw new Error(`${r.status}`);
    return r.json();
  };
  const show = (id) => ["v-start", "v-busy", "v-status"].forEach((v) => { $(v).hidden = v !== id; });
  const HEAD = { emergency: "Danger now", warning: "Warning", advisory: "Be prepared" };
  const name = (a) => a.title.split("·").slice(1).join("·").trim() || a.title;
  let me = null, lastSt = null, lastPlace = "", lastW = null;
  // Sentinel speaks: a short spoken briefing, like a warning on the radio (free, built into the browser)
  function say(text) {
    if (!("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.95;
    speechSynthesis.speak(u);
  }
  function briefing() {
    const h = new Date().getHours();
    const hi = h < 12 ? "Good morning." : h < 17 ? "Good afternoon." : "Good evening.";
    const al = (lastSt && lastSt.alerts) || [];
    let msg = `${hi} This is Sentinel, for ${lastPlace}. `;
    if (!al.length) msg += "No danger is expected in the next three days. ";
    else al.slice(0, 3).forEach((a) => { msg += `${HEAD[a.tier]}: ${name(a)}. ${a.detail} ${a.action} `; });
    if (lastW) msg += `It is ${lastW.temp} degrees now, ${lastW.sky}. Tomorrow: ${lastW.tomorrow}.`;
    return msg;
  }

  // --- the answer ---------------------------------------------------------------------------------
  function renderStatus(st, place) {
    const al = (st && st.alerts) || [];
    const top = al[0] ? al[0].tier : null;
    const srcs = Object.values((st && st.sources) || {});
    const failed = srcs.length && srcs.every((v) => v.startsWith("error") || v.startsWith("off") || v.startsWith("n/a"));
    const box = $("status");
    box.className = "card status " + (top || (failed ? "advisory" : "safe"));
    if (top === "emergency") {
      $("st-icon").textContent = "🚨";
      $("st-title").textContent = `Danger now: ${name(al[0])}`;
      $("st-sub").textContent = al[0].action;
    } else if (top === "warning") {
      const kinds = [...new Set(al.filter((a) => a.tier === "warning").map(name))];
      $("st-icon").textContent = "⚠️";
      $("st-title").textContent = `Be careful: ${kinds.join(", ")}`;
      $("st-sub").textContent = `Expected near ${place} in the next few days. See what to do below.`;
    } else if (top === "advisory") {
      $("st-icon").textContent = "🟡";
      $("st-title").textContent = "Mostly safe. Stay alert.";
      $("st-sub").textContent = `Nothing dangerous near ${place}, but keep an eye on the points below.`;
    } else if (failed) {
      $("st-icon").textContent = "❔";
      $("st-title").textContent = "Couldn't check right now";
      $("st-sub").textContent = "Is the internet working? Sentinel will try again in a few minutes.";
    } else {
      $("st-icon").textContent = "✅";
      $("st-title").textContent = "You are safe right now";
      $("st-sub").textContent = `No danger expected near ${place} in the next 3 days.`;
    }
    $("alerts").innerHTML = al.map((a) => `<div class="card alert ${a.tier}">
        <h3>${HEAD[a.tier]}: ${esc(name(a))}</h3>
        <div>${esc(a.detail)}</div>
        <div class="todo">What to do: ${esc(a.action)}</div>
        <div class="src">From: ${esc(a.source)}</div></div>`).join("");
    $("checked").textContent = st && st.checked_at
      ? `Watching ${place}. Last checked at ${new Date(st.checked_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Sentinel checks again by itself every few minutes.`
      : "";
  }
  async function renderWeather() {
    const w = lastW = await api("/api/me/now").catch(() => null);
    if (!w) { $("weather").hidden = true; return; }
    const rain = w.rain_today >= 1 ? `, about ${w.rain_today} mm of rain` : "";
    $("weather").innerHTML = `<b>${w.temp}°C</b> now, ${esc(w.sky)}${w.feels !== w.temp ? ` (feels like ${w.feels}°C)` : ""}.<br>
      Today ${w.today_min}° to ${w.today_max}°C${rain}. Tomorrow: ${esc(w.tomorrow)}${w.tomorrow_rain >= 1 ? `, ${w.tomorrow_rain} mm of rain` : ""}.`;
    $("weather").hidden = false;
  }
  async function load(check = false) {
    me = await api("/api/me").catch(() => null);
    if (!me) { show("v-start"); $("start-msg").textContent = "Sentinel isn't running. Start it on the computer and reload."; return; }
    $("topic").textContent = me.channels.ntfy.topic;
    if (!me.location) { show("v-start"); return; }
    let st = me.status;
    if (check || !st || !st.checked_at) {
      show("v-busy");
      $("busy-text").textContent = `Checking the weather and dangers near ${me.location.name}…`;
      st = await api("/api/me/check", { method: "POST" }).catch(() => st);
    }
    show("v-status");
    const place = /°[NS]/.test(me.location.name) ? "you" : me.location.name;  // no town name found: don't show coordinates
    renderStatus(st, place);
    lastSt = st; lastPlace = place;
    renderWeather();
  }

  // --- choosing the place ---------------------------------------------------------------------------
  async function setPlace(lat, lon, placeName, elevation) {
    show("v-busy");
    $("busy-text").textContent = "Finding your place…";
    try {
      await api("/api/me/location", { method: "POST", body: JSON.stringify({ lat, lon, name: placeName || null, elevation: elevation ?? null }) });
      await load(true);
    } catch (e) { show("v-start"); $("start-msg").textContent = "Sorry, that didn't work. Please try again."; }
  }
  $("b-geo").onclick = () => {
    $("start-msg").textContent = "";
    if (!navigator.geolocation) { $("start-msg").textContent = "This browser can't find your location. Please type your town."; return; }
    $("b-geo").textContent = "📍 Finding you…";
    navigator.geolocation.getCurrentPosition((p) => setPlace(p.coords.latitude, p.coords.longitude),
      () => { $("b-geo").textContent = "📍 Check my location"; $("start-msg").textContent = "Location is turned off. Please type your town instead."; },
      { timeout: 15000, maximumAge: 600000 });
  };
  let t = null;
  $("q").oninput = () => {
    clearTimeout(t);
    const q = $("q").value.trim();
    if (q.length < 2) { $("hits").hidden = true; return; }
    t = setTimeout(async () => {
      const hits = await api(`/api/places/search?q=${encodeURIComponent(q)}`).catch(() => []);
      $("hits").innerHTML = hits.map((h, i) => `<li data-i="${i}">${esc(h.name)}<span>${esc([h.admin1, h.country].filter(Boolean).join(", "))}</span></li>`).join("")
        || "<li>No town found. Try another spelling.</li>";
      $("hits").hidden = false;
      $("hits").onclick = (e) => { const li = e.target.closest("li[data-i]"); if (li) { const h = hits[+li.dataset.i]; $("hits").hidden = true; setPlace(h.lat, h.lon, h.name, h.elevation); } };
    }, 300);
  };
  $("b-change").onclick = () => { $("q").value = ""; $("b-geo").textContent = "📍 Check my location"; show("v-start"); };
  $("b-again").onclick = () => load(true);
  $("b-speak").onclick = () => say(briefing());

  // --- phone ------------------------------------------------------------------------------------
  $("b-phone").onclick = () => { $("v-phone").hidden = false; $("v-phone").scrollIntoView({ behavior: "smooth" }); };
  $("b-phone-close").onclick = () => { $("v-phone").hidden = true; };
  $("b-copy").onclick = () => navigator.clipboard?.writeText($("topic").textContent).then(() => { $("phone-msg").textContent = "Copied."; });
  $("b-test").onclick = async () => {
    $("phone-msg").textContent = "Sending a test alarm…";
    try {
      const r = await api("/api/me/test", { method: "POST", body: JSON.stringify({ tier: "emergency" }) });
      $("phone-msg").textContent = (r.delivered || {}).ntfy === "sent" ? "Sent! Your phone should ring now (if the app is set up)." : "Couldn't reach the phone service. Is the internet on?";
      poll();
    } catch (e) { $("phone-msg").textContent = "Couldn't send the test."; }
  };

  // --- the alarm on this screen ---------------------------------------------------------------------
  let since = null, siren = null, ctx = null;
  function alarm(a) {
    $("alarm-title").textContent = `${name(a)} · ${a.place || ""}`;
    $("alarm-detail").textContent = a.detail;
    $("alarm-action").textContent = a.action;
    $("alarm").hidden = false;
    setTimeout(() => say(`Emergency. ${name(a)}. ${a.detail} ${a.action}`), 1500);
    if (siren) return;
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      ctx.resume();
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "square"; g.gain.value = 0.08; o.connect(g).connect(ctx.destination); o.start();
      let up = true;
      siren = { o, t: setInterval(() => { o.frequency.setValueAtTime(up ? 960 : 640, ctx.currentTime); up = !up; }, 450) };
    } catch (e) { /* no sound: the screen still flashes */ }
  }
  $("alarm-ok").onclick = () => { $("alarm").hidden = true; if ("speechSynthesis" in window) speechSynthesis.cancel(); if (siren) { clearInterval(siren.t); siren.o.stop(); siren = null; } };
  async function poll() {
    const items = await api(`/api/me/feed?since=${since ?? 0}`).catch(() => null);
    if (!items) return;
    if (since === null) { since = items.length ? items[items.length - 1].id : 0; return; }
    for (const a of items) { since = Math.max(since, a.id); if (a.tier === "emergency") alarm(a); }
    if (items.some((a) => !a.key.startsWith("test:"))) load();
  }
  poll();
  setInterval(poll, 15000);
  setInterval(() => { if (!$("v-status").hidden) load(); }, 5 * 60000);
  load();
})();
