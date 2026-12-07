/* Static demo: answers the page's /api calls from files written by sentinel/export_static.py,
 * so recorded runs (Kedarnath June 2013, Dubai April 2024) play from a static host without the Python server. */
(function () {
  const realFetch = window.fetch.bind(window);
  const BASE = location.pathname.replace(/[^/]*$/, "");
  const key = (d) => String(d).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  let cur = new URLSearchParams(location.search).get("dataset");
  let i = 0, ds = null;
  const runs = {}, approved = new Set();
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  async function datasets() { return ds || (ds = await (await realFetch(BASE + "api/datasets.json")).json()); }
  async function dir(d) {
    const x = await datasets();
    const k = x.keys[d || cur] ? key(d || cur) : key(x.default);
    return `${BASE}api/ds/${k}/`;
  }
  async function run() {
    const root = await dir();
    if (!runs[root]) runs[root] = { idx: realFetch(root + "sim/index.json").then((r) => r.json()), chunks: {} };
    return [root, runs[root]];
  }
  async function snap(k) {
    const [root, R] = await run();
    const x = await R.idx;
    k = Math.max(0, Math.min(k, x.count - 1));
    const c = Math.floor(k / x.chunk);
    const load = (n) => realFetch(`${root}sim/chunk-${String(n).padStart(3, "0")}.json`).then((r) => r.json());
    if (!R.chunks[c]) R.chunks[c] = load(c);
    const s = JSON.parse(JSON.stringify((await R.chunks[c])[k - c * x.chunk]));
    for (const f of ["shelters", "hospitals", "languages", "drone_base"]) if (!(f in s) && x.static[f]) s[f] = x.static[f];
    s.residents = s.residents.map((d, j) => { const r = Object.assign({}, x.static._res[j]); x.static._dyn.forEach((f, n) => { r[f] = d[n]; }); return r; });
    for (const q of s.requests || []) if (approved.has(q.id) && q.status === "pending") { q.status = "approved"; q.decided_by = "you (coordinator)"; }
    // prefetch the next chunk so playback never waits
    const n = c + 1; if (n < x.chunks && !R.chunks[n]) R.chunks[n] = load(n);
    return s;
  }
  window.fetch = async (url, opts = {}) => {
    const u = new URL(typeof url === "string" ? url : url.url, location.href);
    const at = u.pathname.indexOf("/api/");
    if (at < 0) return realFetch(url, opts);
    const p = u.pathname.slice(at + 1);
    const d = u.searchParams.get("dataset");
    if (p === "api/sim/state" || p === "api/sim/catchup") return json(await snap(i));
    if (p === "api/sim/reset") {
      try { const b = JSON.parse(opts.body || "{}"); if (b.dataset) cur = b.dataset; } catch (e) { /* keep current */ }
      i = 0; approved.clear(); return json(await snap(0));
    }
    if (p === "api/sim/step") { i++; return json(await snap(i)); }
    if (p.startsWith("api/sim/requests/")) { approved.add(p.split("/").pop()); return json(await snap(i)); }
    if (p.startsWith("api/sim/calls/")) return json(await snap(i));
    if (p === "api/scenarios" || p === "api/speech") return realFetch(BASE + p + ".json");
    if (p === "api/replay" || p === "api/validation") return realFetch((await dir(d)) + p.slice(4) + ".json");
    if (/\.(png|bin)$/.test(p)) return realFetch((await dir(d)) + p.slice(4));
    return json({ detail: "Not available in the online demo: run Sentinel on a laptop for this feature." }, 404);
  };
  window.SENTINEL_STATIC = true;
})();
