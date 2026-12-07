/* Static demo: answers the page's /api calls from files written by sentinel/export_static.py,
 * so the recorded April 2024 replay plays from GitHub Pages without the Python server. */
(function () {
  const realFetch = window.fetch.bind(window);
  const BASE = location.pathname.replace(/[^/]*$/, "");
  let i = 0, idx = null;
  const chunks = {}, approved = new Set();
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  async function index() { return idx || (idx = await (await realFetch(BASE + "api/sim/index.json")).json()); }
  async function snap(k) {
    const x = await index();
    k = Math.max(0, Math.min(k, x.count - 1));
    const c = Math.floor(k / x.chunk);
    if (!chunks[c]) chunks[c] = realFetch(`${BASE}api/sim/chunk-${String(c).padStart(3, "0")}.json`).then((r) => r.json());
    const s = JSON.parse(JSON.stringify((await chunks[c])[k - c * x.chunk]));
    for (const k of ["shelters", "hospitals", "languages", "drone_base"]) if (!(k in s) && x.static[k]) s[k] = x.static[k];
    s.residents = s.residents.map((d, j) => { const r = Object.assign({}, x.static._res[j]); x.static._dyn.forEach((k, n) => { r[k] = d[n]; }); return r; });
    for (const q of s.requests || []) if (approved.has(q.id) && q.status === "pending") { q.status = "approved"; q.decided_by = "you (coordinator)"; }
    // prefetch the next chunk so playback never waits
    const n = c + 1; if (n < x.chunks && !chunks[n]) chunks[n] = realFetch(`${BASE}api/sim/chunk-${String(n).padStart(3, "0")}.json`).then((r) => r.json());
    return s;
  }
  window.fetch = async (url, opts = {}) => {
    const u = new URL(typeof url === "string" ? url : url.url, location.href);
    const at = u.pathname.indexOf("/api/");
    if (at < 0) return realFetch(url, opts);
    const p = u.pathname.slice(at + 1);
    if (p === "api/sim/state" || p === "api/sim/catchup") return json(await snap(i));
    if (p === "api/sim/reset") { i = 0; approved.clear(); return json(await snap(0)); }
    if (p === "api/sim/step") { i++; return json(await snap(i)); }
    if (p.startsWith("api/sim/requests/")) { approved.add(p.split("/").pop()); return json(await snap(i)); }
    if (p.startsWith("api/sim/calls/")) return json(await snap(i));
    if (["api/scenarios", "api/replay", "api/validation", "api/speech"].includes(p)) return realFetch(BASE + p + ".json");
    if (/\.(png|bin)$/.test(p)) return realFetch(BASE + p);
    return json({ detail: "Not available in the online demo: run Sentinel on a laptop for this feature." }, 404);
  };
  window.SENTINEL_STATIC = true;
})();
