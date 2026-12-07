/* My alerts: personal, government-style alerts for where you are. Pop-ups for warnings, a ringing
   full-screen alarm for emergencies. Phone delivery goes through the free ntfy app (set up in the dialog). */
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const api = async (path, opts = {}) => {
    const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
    if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 120)}`);
    return r.json();
  };
  let swReg = null;
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").then((r) => { swReg = r; }).catch(() => {});

  // --- the dialog -----------------------------------------------------------------------------------
  async function render() {
    const me = await api("/api/me").catch(() => null);
    if (!me) return;
    $("me-where").innerHTML = me.location
      ? `Watching <b>${esc(me.location.name)}</b> (${me.location.lat.toFixed(3)}, ${me.location.lon.toFixed(3)})`
      : "Not set yet: choose your location below.";
    $("me-topic").textContent = me.channels.ntfy.topic;
    $("me-call").innerHTML = me.channels.call.on
      ? `On: a real call reads the alert aloud (${esc(me.channels.call.how)}).`
      : `Emergencies ring your phone through the ntfy app's top-priority alarm, and this page shows a full-screen alarm. Free, no phone call needed.`;
    $("me-t-call").hidden = !me.channels.call.on;
    const st = me.status || {};
    const al = st.alerts || [];
    $("me-alerts").innerHTML = al.length
      ? al.map((a) => `<div class="me-alert ${a.tier}"><b class="t-${a.tier}">${esc(a.title)}</b>${esc(a.detail)}<div class="muted small">${esc(a.action)}</div></div>`).join("")
      : `<div class="muted">${st.checked_at ? "No alerts for your location right now." : "Not checked yet."}</div>`;
    $("me-sources").textContent = st.checked_at
      ? `Last check ${new Date(st.checked_at).toLocaleTimeString()} · ` + Object.entries(st.sources || {}).map(([k, v]) => `${k}: ${v}`).join(" · ")
      : "";
    notifState();
    $("me-btn").classList.toggle("hot", al.some((a) => a.tier === "emergency"));
  }
  const say = (t) => { $("me-msg").textContent = t; };
  const notifState = () => {
    $("me-notif-st").textContent = !("Notification" in window) ? "not supported here"
      : Notification.permission === "granted" ? "on" : Notification.permission === "denied" ? "blocked in the browser settings" : "";
    $("me-notif").hidden = "Notification" in window && Notification.permission === "granted";
  };
  async function setLoc(lat, lon, name) {
    say("Saving your location…");
    try {
      const r = await api("/api/me/location", { method: "POST", body: JSON.stringify({ lat, lon, name }) });
      say(`Watching ${r.name}. Checking now…`);
      await render();
      const c = await api("/api/me/check", { method: "POST" });
      say(`Checked: ${c.alerts.length} alert(s), ${c.sent.length} sent.`);
      setTimeout(render, 500);
    } catch (e) { say(e.message); }
  }
  $("me-btn").onclick = () => { $("medlg").showModal(); render(); };
  $("me-close").onclick = () => $("medlg").close();
  $("me-geo").onclick = () => {
    if (!navigator.geolocation) return say("This browser can't share its location.");
    say("Asking the browser for your location…");
    navigator.geolocation.getCurrentPosition((p) => setLoc(p.coords.latitude, p.coords.longitude),
      (e) => say(`Location not available (${e.message}). Use the place on the map instead.`), { timeout: 15000 });
  };
  $("me-here").onclick = () => {
    const p = window.sentinelPlace;
    if (!p) return say("Open a place first (search a city at the top).");
    setLoc(p.lat, p.lon, p.name);
  };
  $("me-copy").onclick = () => navigator.clipboard?.writeText($("me-topic").textContent).then(() => say("Topic copied."));
  $("me-notif").onclick = async () => { if ("Notification" in window) await Notification.requestPermission(); notifState(); };
  const test = async (tier, call = false) => {
    say("Sending…");
    try {
      const r = await api("/api/me/test", { method: "POST", body: JSON.stringify({ tier, call }) });
      say(`Sent: ${Object.entries(r.delivered || {}).map(([k, v]) => `${k} ${v}`).join(", ") || "browser"}.`);
      poll();
    } catch (e) { say(e.message); }
  };
  $("me-t-warn").onclick = () => test("warning");
  $("me-t-emg").onclick = () => test("emergency");
  $("me-t-call").onclick = () => test("emergency", true);
  $("me-check").onclick = async () => {
    say("Checking every source…");
    try { const c = await api("/api/me/check", { method: "POST" }); say(`${c.alerts.length} alert(s), ${c.sent.length} new sent.`); render(); }
    catch (e) { say(e.message); }
  };

  // --- incoming alerts: system pop-up, and a ringing full-screen alarm for emergencies ------------------
  let since = null, ctx = null, siren = null;
  function popup(a) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const opts = { body: `${a.detail}\n${a.action}`, tag: a.key, renotify: true, requireInteraction: a.tier !== "advisory" };
    const title = `${a.title} · ${a.place || ""}`;
    if (swReg) swReg.showNotification(title, opts); else new Notification(title, opts);
  }
  function ring() {
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      ctx.resume();
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "square"; g.gain.value = 0.08;
      o.connect(g).connect(ctx.destination); o.start();
      let up = true;
      siren = { o, t: setInterval(() => { o.frequency.setValueAtTime(up ? 960 : 640, ctx.currentTime); up = !up; }, 450) };
    } catch (e) { /* no audio: the screen still flashes */ }
    if (navigator.vibrate) navigator.vibrate([600, 300, 600, 300, 600]);
  }
  function alarm(a) {
    $("alarm-title").textContent = `${a.title.split("·").slice(1).join("·").trim() || a.title} · ${a.place || ""}`;
    $("alarm-detail").textContent = a.detail;
    $("alarm-action").textContent = a.action;
    $("alarm-src").textContent = `Source: ${a.source}. Sentinel prototype, not an official warning. Follow your local authorities.`;
    if ($("medlg").open) $("medlg").close();  // the alarm must be on top of everything
    $("alarm").hidden = false;
    if (!siren) ring();
  }
  $("alarm-ok").onclick = () => {
    $("alarm").hidden = true;
    if (siren) { clearInterval(siren.t); siren.o.stop(); siren = null; }
  };
  async function poll() {
    const items = await api(`/api/me/feed?since=${since ?? 0}`).catch(() => null);
    if (!items) return;
    if (since === null) { since = items.length ? items[items.length - 1].id : 0; return; }  // don't replay old alerts
    for (const a of items) {
      since = Math.max(since, a.id);
      popup(a);
      if (a.tier === "emergency") alarm(a);
    }
    if (items.length) render();
  }
  poll();
  setInterval(poll, 15000);
  render();
})();
