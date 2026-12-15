// Minimal standalone runtime for the Neocloud Credit and Compute Monitor.
// Loads CSV datasets, runs derived calculations, and redraws marked elements.
(function () {
  const DATASETS = {
    gpu_prices: 'data/gpu_hour_prices.csv',
    token_weekly: 'data/openrouter_weekly_tokens.csv',
    token_disclosures: 'data/company_token_disclosures.csv',
    serving_econ: 'data/serving_economics.csv',
    model_prices: 'data/model_prices.csv',
    benchmarks: 'data/credit_benchmarks.csv',
    cer_scores: 'data/cer_scores.csv',
    cer_methodology: 'data/cer_methodology.csv',
    cer2_asset: 'data/cer_v2_asset.csv',
    cer2_fac: 'data/cer_v2_facilities.csv',
    cer2_ops: 'data/cer_v2_operators.csv',
    frontier_models: 'data/inferencex_frontier_models.csv',
    throughput: 'data/inferencex_throughput.csv',
    open_closed: 'data/openrouter_open_closed_weekly.csv',
    supply_estimates: 'data/compute_supply_estimates.csv',
  };
  const raw = {};      // id -> {status, data}
  const calcs = {};    // id -> {inputs, fn}
  const calcCache = {};
  const draws = {};    // name -> fn
  const listeners = [];

  const cssVar = (i) => `var(--c${i})`;
  const dash = {
    colors: [0, 1, 2, 3, 4, 5, 6, 7].map(cssVar),
    data(id) {
      if (raw[id]) return raw[id];
      if (calcs[id]) {
        if (calcCache[id]) return calcCache[id];
        const ins = calcs[id].inputs.map((i) => dash.data(i));
        if (ins.some((d) => d.status === 'error')) return { status: 'error', data: null };
        if (ins.some((d) => d.status !== 'ok')) return { status: 'loading', data: null };
        try {
          const out = { status: 'ok', data: calcs[id].fn(...ins.map((d) => d.data)) };
          calcCache[id] = out;
          return out;
        } catch (e) { console.error('calc', id, e); return { status: 'error', data: null }; }
      }
      return { status: 'missing', data: [] };
    },
    calc(id, def) { calcs[id] = def; },
    loader() {},
    onData(fn) { listeners.push(fn); try { fn(); } catch (e) { console.error(e); } },
    draw(name, fn) {
      if (fn) { draws[name] = typeof fn === 'function' ? fn : (el) => (fn.update || fn.mount)(el); return; }
      runDraw(name);
    },
    refresh() {}, params: () => ({}), setParams() {}, resetParams() {}, setLink() {},
  };
  function runDraw(name) {
    const fn = draws[name]; if (!fn) return;
    for (const el of document.querySelectorAll(`[data-draw="${name}"]`)) {
      try { fn(el); } catch (e) { console.error('draw', name, e); }
    }
  }
  function redrawAll() {
    for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } }
    for (const name of Object.keys(draws)) runDraw(name);
  }
  window.dash = dash;

  for (const id of Object.keys(DATASETS)) raw[id] = { status: 'loading', data: [] };
  const loads = Object.entries(DATASETS).map(([id, url]) =>
    fetch(url).then((r) => { if (!r.ok) throw new Error(url); return r.text(); })
      .then((t) => {
        const rows = d3.csvParse(t, (d) => { for (const k in d) if (d[k] === '') d[k] = null; return d; });
        raw[id] = { status: 'ok', data: rows };
      })
      .catch((e) => { console.error(e); raw[id] = { status: 'error', data: [] }; }));

  window.addEventListener('DOMContentLoaded', () => {
    redrawAll();
    Promise.all(loads).then(() => { for (const k in calcCache) delete calcCache[k]; redrawAll(); });
    let w = window.innerWidth, t;
    window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { if (window.innerWidth !== w) { w = window.innerWidth; redrawAll(); } }, 150); });
  });
})();
