
// ---------- calcs (same ids and logic as the dashboard) ----------
dash.calc('gpu_latest', {
  title: 'Latest GPU-hour rent and 12-month change',
  description: 'Most recent monthly median per series, and the change against the same month a year earlier.',
  inputs: ['gpu_prices'],
  fn: (gpu_prices) => {
    const bySeries = d3.group(gpu_prices, (r) => r.series);
    const out = [];
    for (const [series, rows] of bySeries) {
      const sorted = rows.slice().sort((a, b) => d3.ascending(a.month, b.month));
      const last = sorted[sorted.length - 1];
      const [y, m] = last.month.split('-');
      const prior = sorted.find((r) => r.month === `${+y - 1}-${m}`);
      const latest = +last.usd_per_gpu_hr;
      const year_ago = prior ? +prior.usd_per_gpu_hr : null;
      out.push({ series, label: last.label, month: last.month, latest, year_ago,
        yoy_pct: year_ago ? Math.round((latest / year_ago - 1) * 1000) / 10 : null });
    }
    return out;
  }
});

dash.calc('token_demand', {
  title: 'Latest token demand and growth per year by source',
  description: 'Latest tokens per day (trillions) for OpenRouter (latest complete week) and Google disclosures, and the compound growth multiple per year between the first and latest observation.',
  inputs: ['token_weekly', 'token_disclosures'],
  fn: (token_weekly, token_disclosures) => {
    const series = [
      ['openrouter', 'OpenRouter', token_weekly.filter((r) => r.complete === 'yes').map((r) => ({ date: r.week, v: +r.tokens_t_per_day }))],
      ['google_all', 'Google, all products', token_disclosures.filter((r) => r.source === 'Google (all surfaces)').map((r) => ({ date: r.date, v: +r.tokens_t_per_day }))],
      ['google_api', 'Google, model APIs', token_disclosures.filter((r) => r.source === 'Google (model APIs)').map((r) => ({ date: r.date, v: +r.tokens_t_per_day }))],
    ];
    return series.map(([source, label, pts]) => {
      const s = pts.slice().sort((a, b) => d3.ascending(a.date, b.date));
      const a = s[0], b = s[s.length - 1];
      const yrs = (Date.parse(b.date) - Date.parse(a.date)) / (365.25 * 864e5);
      return { source, label, first_date: a.date, first_t_per_day: a.v, latest_date: b.date, latest_t_per_day: b.v,
        x_per_year: yrs > 0 ? Math.round(Math.pow(b.v / a.v, 1 / yrs) * 10) / 10 : null };
    });
  }
});

dash.calc('inference_margin', {
  title: 'Inference margin by model, chip and speed band',
  description: 'OpenRouter 8:1 blended price per million tokens vs InferenceX TCO cost per million tokens at benchmark peak; gross margin and token revenue per GPU-hour at 100% of peak.',
  inputs: ['serving_econ', 'model_prices'],
  fn: (serving_econ, model_prices) => {
    const price = new Map(model_prices.map((p) => [p.model, +p.usd_per_m_blended_8to1]));
    return serving_econ.map((r) => {
      const p = price.get(r.model) ?? null;
      const cost = r.cost_per_m_tco === '' || r.cost_per_m_tco == null ? null : +r.cost_per_m_tco;
      const tps = r.tok_s_per_gpu === '' || r.tok_s_per_gpu == null ? null : +r.tok_s_per_gpu;
      return { model: r.model, chip: r.chip, band: +r.band, price_usd_per_m: p, cost_usd_per_m_peak: cost, tok_s_per_gpu: tps,
        owner_cost_usd_per_gpu_hr: r.implied_tco_usd_hr === '' ? null : +r.implied_tco_usd_hr,
        margin_pct_peak: p && cost != null ? Math.round((1 - cost / p) * 1000) / 10 : null,
        revenue_usd_per_gpu_hr_peak: p && tps ? Math.round(p * tps * 3600 / 1e6 * 100) / 100 : null };
    });
  }
});

dash.calc('token_vs_rent', {
  title: 'GB300 token revenue vs contract rent',
  description: 'Token revenue per GPU-hour for a GB300 NVL72 serving DeepSeek V4 Pro at chat speed and half of benchmark peak, against the GB300 five-year contract rent.',
  inputs: ['inference_margin', 'benchmarks'],
  fn: (inference_margin, benchmarks) => {
    const utilization = 0.5;
    const r = inference_margin.find((x) => x.model === 'DeepSeek-V4-Pro' && x.chip === 'GB300 NVL72' && x.band === 50);
    const b = benchmarks.find((x) => x.metric === 'gb300_5yr_contract');
    if (!r || !b || r.revenue_usd_per_gpu_hr_peak == null) return [];
    const revenue = Math.round(r.revenue_usd_per_gpu_hr_peak * utilization * 100) / 100;
    const rent = +b.value;
    return [{ chip: 'GB300 NVL72', model: 'DeepSeek-V4-Pro', utilization, revenue_usd_per_gpu_hr: revenue, contract_rent: rent, multiple: Math.round(revenue / rent) }];
  }
});

dash.calc('cer_summary', {
  title: 'Compute Economics Rating by operator',
  description: 'Weighted score (sum of metric score × weight), pillar averages, grade band and the share of weight resting on disclosed data.',
  inputs: ['cer_scores', 'cer_methodology'],
  fn: (cer_scores, cer_methodology) => {
    const meta = new Map(cer_methodology.map((m) => [m.metric_id, { pillar: m.pillar, w: +m.weight }]));
    const key = { 'Unit economics': 'ue', 'Customer quality (KYC)': 'dq', 'Execution': 'ex', 'Fleet and residual value': 'fl', 'Financial resilience': 'cs' };
    const band = (s) => (s >= 4.25 ? 'CE-AA' : s >= 3.75 ? 'CE-A' : s >= 3.25 ? 'CE-BBB' : s >= 2.75 ? 'CE-BB' : s >= 2.25 ? 'CE-B' : 'CE-CCC');
    const out = [];
    for (const [company, rows] of d3.group(cer_scores, (r) => r.company)) {
      const rec = { company, archetype: rows[0].archetype };
      let score = 0, disclosed = 0;
      const pill = {};
      for (const r of rows) {
        const m = meta.get(r.metric_id); if (!m) continue;
        const s = +r.score, k = key[m.pillar];
        score += s * m.w;
        if (r.basis === 'Disclosed') disclosed += m.w;
        (pill[k] = pill[k] || { sw: 0, w: 0 }); pill[k].sw += s * m.w; pill[k].w += m.w;
      }
      for (const k of Object.values(key)) {
        rec[k] = pill[k] ? Math.round((pill[k].sw / pill[k].w) * 10) / 10 : null;
        rec[k + '_contrib'] = pill[k] ? Math.round(pill[k].sw * 100) / 100 : 0;
      }
      rec.score = Math.round(score * 100) / 100;
      rec.grade = band(rec.score);
      rec.disclosed_pct = Math.round(disclosed * 100);
      out.push(rec);
    }
    return out.sort((a, b) => b.score - a.score);
  }
});

// ---------- helpers ----------
window.va = window.va || {};
va.status = (...ids) => {
  const st = ids.map((id) => dash.data(id).status);
  if (st.every((s) => s === 'ok')) return 'ok';
  if (st.includes('error')) return 'error';
  return 'loading';
};
va.placeholder = (el, status) => { el.replaceChildren(); el.textContent = status === 'error' ? 'This chart could not load its data.' : '—'; };
va.tip = (el) => {
  let t = el.querySelector(':scope > .va-tip');
  if (!t) { t = document.createElement('div'); t.className = 'va-tip'; t.hidden = true; el.appendChild(t); }
  return t;
};
va.showTip = (el, tip, x, y, title, lines) => {
  tip.replaceChildren();
  const h = document.createElement('div'); h.className = 'va-tip-title'; h.textContent = title; tip.appendChild(h);
  for (const [color, text] of lines) {
    const row = document.createElement('div');
    const sw = document.createElement('i'); sw.className = 'va-sw'; sw.style.background = color; sw.style.marginRight = '6px';
    row.appendChild(sw); row.appendChild(document.createTextNode(text)); tip.appendChild(row);
  }
  tip.hidden = false;
  const w = el.clientWidth, tw = tip.offsetWidth;
  tip.style.left = Math.max(0, Math.min(w - tw, x + 12)) + 'px';
  tip.style.top = Math.max(0, y - 10) + 'px';
};
va.month = d3.utcParse('%Y-%m');
va.day = d3.utcParse('%Y-%m-%d');
va.fmtMonth = d3.utcFormat('%b %Y');

va.lineChart = (el, series, opt) => {
  el.replaceChildren();
  const W = el.clientWidth, H = opt.height || 260;
  const m = { top: 10, right: 12, bottom: 26, left: 46 };
  const all = series.flatMap((s) => s.points);
  const x = d3.scaleUtc().domain(d3.extent(all, (p) => p.x)).range([m.left, W - m.right]);
  const y = (opt.log ? d3.scaleLog() : d3.scaleLinear())
    .domain(opt.log ? [d3.min(all, (p) => p.y) * 0.7, d3.max(all, (p) => p.y) * 1.4] : [0, d3.max(all, (p) => p.y) * 1.1])
    .range([H - m.bottom, m.top]);
  if (!opt.log) y.nice();
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', opt.aria);
  const yTicks = opt.logTicks ? opt.logTicks.filter((v) => v >= y.domain()[0] && v <= y.domain()[1]) : y.ticks(5);
  svg.append('g').attr('class', 'va-grid').attr('transform', `translate(${m.left},0)`)
    .call(d3.axisLeft(y).tickValues(yTicks).tickSize(-(W - m.left - m.right)).tickFormat(opt.yFmt));
  svg.append('g').attr('transform', `translate(0,${H - m.bottom})`).call(d3.axisBottom(x).ticks(Math.max(2, Math.floor(W / 110))).tickSizeOuter(0));
  for (const s of series) {
    const pts = s.points.slice().sort((a, b) => a.x - b.x);
    if (!s.dots) svg.append('path').datum(pts).attr('fill', 'none').style('stroke', s.color).attr('stroke-width', 2).attr('d', d3.line().x((p) => x(p.x)).y((p) => y(p.y)));
    if (s.dots) svg.append('g').selectAll('circle').data(pts).join('circle').attr('cx', (p) => x(p.x)).attr('cy', (p) => y(p.y)).attr('r', 4).style('fill', s.color);
  }
  const tip = va.tip(el);
  const hover = svg.append('line').attr('y1', m.top).attr('y2', H - m.bottom).style('stroke', 'var(--cds-chart-reference)').attr('hidden', true);
  svg.append('rect').attr('x', m.left).attr('y', m.top).attr('width', Math.max(0, W - m.left - m.right)).attr('height', H - m.top - m.bottom).attr('fill', 'transparent')
    .on('pointermove', (ev) => {
      const [px, py] = d3.pointer(ev);
      const t = x.invert(px);
      const lines = [];
      for (const s of series) {
        const near = d3.least(s.points, (p) => Math.abs(p.x - t));
        if (near && Math.abs(near.x - t) < 864e5 * (opt.window || 40)) lines.push([s.color, `${s.label}: ${opt.tipFmt(near.y)}${near.note ? ' (' + near.note + ')' : ''}`]);
      }
      if (!lines.length) { tip.hidden = true; hover.attr('hidden', true); return; }
      hover.attr('x1', px).attr('x2', px).attr('hidden', null);
      va.showTip(el, tip, px, py, va.fmtMonth(t), lines);
    })
    .on('pointerleave', () => { tip.hidden = true; hover.attr('hidden', true); });
};

for (const sw of document.querySelectorAll('.va [data-color]')) sw.style.background = dash.colors[+sw.dataset.color];

// ---------- words filled from the data ----------
const vaRow = (id, pred) => { const d = dash.data(id); return d.status === 'ok' && Array.isArray(d.data) ? d.data.find(pred) : null; };
const vaText = (name, get, fmt) => dash.draw(name, (el) => {
  const v = get();
  const st = dash.data(el.dataset.source ? el.dataset.source.split(' ')[0] : '').status;
  if (st !== 'loading') el.classList.remove('dash-skeleton');
  el.textContent = v == null ? '—' : fmt(v);
});
vaText('va-rev', () => vaRow('token_vs_rent', () => true)?.revenue_usd_per_gpu_hr, (v) => '$' + Math.round(v));
vaText('va-mult', () => vaRow('token_vs_rent', () => true)?.multiple, (v) => v + ' times');
vaText('va-rent', () => vaRow('token_vs_rent', () => true)?.contract_rent, (v) => '$' + v.toFixed(2));
vaText('va-growth', () => vaRow('token_demand', (r) => r.source === 'openrouter')?.x_per_year, (v) => Math.round(v) + '×');
vaText('va-or', () => vaRow('token_demand', (r) => r.source === 'openrouter')?.latest_t_per_day, (v) => v.toFixed(1));
vaText('va-gapi', () => vaRow('token_demand', (r) => r.source === 'google_api')?.latest_t_per_day, (v) => Math.round(v).toString());
vaText('va-h100', () => vaRow('gpu_latest', (r) => r.series === 'h100_list')?.latest, (v) => '$' + v.toFixed(2) + ' an hour');
vaText('va-h100-yoy', () => vaRow('gpu_latest', (r) => r.series === 'h100_list')?.yoy_pct, (v) => (v > 0 ? 'up ' : 'down ') + Math.abs(v).toFixed(1) + '%');
vaText('va-cov', () => +vaRow('benchmarks', (r) => r.metric === 'ddtl4_dscr_covenant')?.value || null, (v) => v.toFixed(2) + '×');
vaText('va-top', () => vaRow('cer_summary', () => true)?.company, (v) => v);
vaText('va-top-grade', () => vaRow('cer_summary', () => true)?.grade, (v) => v);

// ---------- demand chart ----------
dash.draw('va-demand', (el) => {
  const st = va.status('token_weekly', 'token_disclosures');
  if (st !== 'ok') return va.placeholder(el, st);
  const w = dash.data('token_weekly').data.filter((r) => r.complete === 'yes');
  const c = dash.data('token_disclosures').data;
  va.lineChart(el, [
    { label: 'OpenRouter', color: dash.colors[0], points: w.map((r) => ({ x: va.day(r.week), y: +r.tokens_t_per_day })) },
    { label: 'Google, all products', color: dash.colors[1], dots: true, points: c.filter((r) => r.source === 'Google (all surfaces)').map((r) => ({ x: va.day(r.date), y: +r.tokens_t_per_day, note: r.reported })) },
    { label: 'Google APIs', color: dash.colors[2], dots: true, points: c.filter((r) => r.source === 'Google (model APIs)').map((r) => ({ x: va.day(r.date), y: +r.tokens_t_per_day, note: r.reported })) },
  ], { log: true, height: 280, window: 20, logTicks: [0.1, 0.3, 1, 3, 10, 30, 100, 300],
    aria: 'Tokens served per day in trillions, log scale: OpenRouter weekly and Google disclosures',
    yFmt: (v) => v + 'T', tipFmt: (v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1)) + 'T tokens/day' });
});

// ---------- open vs closed ----------
dash.calc('open_closed_latest', {
  title: 'Open vs closed tokens: latest full week vs a year earlier',
  inputs: ['open_closed'],
  fn: (open_closed) => {
    const full = open_closed.filter((r) => r.complete === 'yes').sort((a, b) => d3.ascending(a.week, b.week));
    const last = full[full.length - 1];
    if (!last) return [];
    const back = new Date(Date.parse(last.week + 'T00:00:00Z') - 364 * 864e5).toISOString().slice(0, 10);
    const prior = full.find((r) => r.week === back);
    const share = (r) => Math.round(+r.open_t / (+r.open_t + +r.closed_t) * 100);
    return [{ week: last.week, open_t: +last.open_t, closed_t: +last.closed_t, open_share_pct: share(last),
      year_ago_week: prior ? prior.week : null, open_share_pct_year_ago: prior ? share(prior) : null,
      open_x: prior ? Math.round(+last.open_t / +prior.open_t) : null, closed_x: prior ? Math.round(+last.closed_t / +prior.closed_t) : null,
      china_share_of_open_pct: Math.round(+last.open_china_t / +last.open_t * 100) }];
  }
});
vaText('va-oc-openx', () => vaRow('open_closed_latest', () => true)?.open_x, (v) => v + '×');
vaText('va-oc-closedx', () => vaRow('open_closed_latest', () => true)?.closed_x, (v) => v + '×');
vaText('va-oc-share', () => vaRow('open_closed_latest', () => true)?.open_share_pct, (v) => v + '%');
vaText('va-oc-share0', () => vaRow('open_closed_latest', () => true)?.open_share_pct_year_ago, (v) => v + '%');
vaText('va-oc-china', () => vaRow('open_closed_latest', () => true)?.china_share_of_open_pct, (v) => v + '%');
dash.draw('va-oc', (el) => {
  const st = va.status('open_closed');
  if (st !== 'ok') return va.placeholder(el, st);
  const rows = dash.data('open_closed').data.filter((r) => r.complete === 'yes').map((r) => ({ week: r.week, d: va.day(r.week), open: +r.open_t, closed: +r.closed_t }));
  el.replaceChildren();
  const W = el.clientWidth, H = 280, m = { top: 10, right: 12, bottom: 26, left: 46 };
  const x = d3.scaleBand().domain(rows.map((r) => r.week)).range([m.left, W - m.right]).padding(0.15);
  const y = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.open + r.closed) * 1.05]).nice().range([H - m.bottom, m.top]);
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
    .attr('aria-label', 'Weekly OpenRouter tokens from open-weight and closed models, stacked, since January 2025');
  svg.append('g').attr('class', 'va-grid').attr('transform', `translate(${m.left},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => v + 'T').tickSize(-(W - m.left - m.right)));
  const fmt = d3.utcFormat('%b %y');
  const step = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor(W / 80))));
  svg.append('g').attr('transform', `translate(0,${H - m.bottom})`).call(d3.axisBottom(x).tickValues(rows.filter((r, i) => i % step === 0).map((r) => r.week)).tickFormat((w) => fmt(va.day(w))).tickSizeOuter(0));
  const tip = va.tip(el);
  for (const r of rows) {
    svg.append('rect').attr('x', x(r.week)).attr('width', x.bandwidth()).attr('y', y(r.closed)).attr('height', y(0) - y(r.closed)).style('fill', 'var(--cds-chart-muted)');
    svg.append('rect').attr('x', x(r.week)).attr('width', x.bandwidth()).attr('y', y(r.closed + r.open)).attr('height', y(r.closed) - y(r.closed + r.open)).style('fill', dash.colors[0]);
    svg.append('rect').attr('x', x(r.week)).attr('width', x.bandwidth()).attr('y', m.top).attr('height', H - m.bottom - m.top).attr('fill', 'transparent')
      .on('pointermove', (ev) => { const [px, py] = d3.pointer(ev, el); va.showTip(el, tip, px, py, `Week of ${d3.utcFormat('%b %-d, %Y')(r.d)}`, [[dash.colors[0], `Open weights: ${r.open.toFixed(1)}T`], ['var(--cds-chart-muted)', `Closed: ${r.closed.toFixed(1)}T`], [dash.colors[0], `Open share: ${Math.round(r.open / (r.open + r.closed) * 100)}%`]]); })
      .on('pointerleave', () => { tip.hidden = true; });
  }
});

// ---------- Jevons: cheaper tokens, more compute ----------
const VA_JV_TOK0 = '2026-04-06', VA_JV_RENT0 = '2026-04';
dash.calc('jevons_summary', {
  title: 'Token volume and GPU rent since April 2026, indexed',
  description: 'OpenRouter tokens per day in the latest full week against the week of April 6, 2026, and H100 and B200 list rent in the latest month against April 2026.',
  inputs: ['token_weekly', 'gpu_prices'],
  fn: (token_weekly, gpu_prices) => {
    const w = token_weekly.filter((r) => r.complete === 'yes').sort((a, b) => d3.ascending(a.week, b.week));
    const t0 = w.find((r) => r.week === VA_JV_TOK0), t1 = w[w.length - 1];
    const rent = (s) => { const rs = gpu_prices.filter((r) => r.series === s).sort((a, b) => d3.ascending(a.month, b.month)); const a = rs.find((r) => r.month === VA_JV_RENT0), b = rs[rs.length - 1]; return a && b ? Math.round((+b.usd_per_gpu_hr / +a.usd_per_gpu_hr - 1) * 1000) / 10 : null; };
    return [{ tokens_x: t0 && t1 ? Math.round(+t1.tokens_t_per_day / +t0.tokens_t_per_day * 10) / 10 : null, latest_week: t1 ? t1.week : null,
      h100_pct: rent('h100_list'), b200_pct: rent('b200_list') }];
  }
});
const vaPct = (v) => (v >= 0 ? 'up ' : 'down ') + Math.abs(v).toFixed(0) + '%';
vaText('va-jv-tok', () => vaRow('jevons_summary', () => true)?.tokens_x, (v) => 'about ' + v.toFixed(0) + '\u00d7');
vaText('va-jv-h100', () => vaRow('jevons_summary', () => true)?.h100_pct, vaPct);
vaText('va-jv-b200', () => vaRow('jevons_summary', () => true)?.b200_pct, vaPct);
dash.draw('va-jevons', (el) => {
  const st = va.status('token_weekly', 'gpu_prices');
  if (st !== 'ok') return va.placeholder(el, st);
  const w = dash.data('token_weekly').data.filter((r) => r.complete === 'yes' && r.week >= VA_JV_TOK0);
  const base = +(w.find((r) => r.week === VA_JV_TOK0) || {}).tokens_t_per_day;
  const g = dash.data('gpu_prices').data;
  const idx = (s) => { const rs = g.filter((r) => r.series === s && r.month >= VA_JV_RENT0); const b0 = +(rs.find((r) => r.month === VA_JV_RENT0) || {}).usd_per_gpu_hr; return rs.map((r) => ({ x: va.month(r.month), y: +r.usd_per_gpu_hr / b0 * 100 })); };
  const series = [
    { label: 'OpenRouter tokens/day', color: dash.colors[0], points: w.map((r) => ({ x: va.day(r.week), y: +r.tokens_t_per_day / base * 100 })) },
    { label: 'B200 list rent', color: dash.colors[1], points: idx('b200_list') },
    { label: 'H100 list rent', color: dash.colors[2], points: idx('h100_list') },
  ];
  va.lineChart(el, series, { log: true, height: 280, window: 20, logTicks: [50, 100, 200, 400, 800, 1600],
    aria: 'OpenRouter tokens per day and H100 and B200 list rent, indexed to April 2026 = 100, log scale',
    yFmt: (v) => v + '%', tipFmt: (v) => Math.round(v) + '% of April' });
  const svg = d3.select(el).select('svg');
  const W = el.clientWidth, H = 280, m = { top: 10, bottom: 26, left: 46, right: 12 };
  const all = series.flatMap((s) => s.points);
  const y = d3.scaleLog().domain([d3.min(all, (p) => p.y) * 0.7, d3.max(all, (p) => p.y) * 1.4]).range([H - m.bottom, m.top]);
  svg.append('line').attr('x1', m.left).attr('x2', W - m.right).attr('y1', y(100)).attr('y2', y(100)).style('stroke', 'var(--cds-chart-reference)').attr('stroke-dasharray', '5 4').attr('stroke-width', 1.5).style('pointer-events', 'none');
  svg.append('text').attr('class', 'va-lbl').attr('x', W - m.right).attr('y', y(100) + 14).attr('text-anchor', 'end').text('April level');
});

// ---------- tokens per TCO dollar ----------
dash.draw('va-tco', (el) => {
  const st = va.status('frontier_models');
  if (st !== 'ok') return va.placeholder(el, st);
  const rows = dash.data('frontier_models').data.filter((r) => String(r.band) === '50');
  el.replaceChildren();
  const modelOrder = ['DeepSeek-V4-Pro', 'Kimi-K3', 'GLM-5.2', 'Muse-Spark-Open'];
  const chipOrder = ['H200', 'B200', 'B300', 'MI355X', 'GB300 NVL72'];
  const models = modelOrder.filter((m) => rows.some((r) => r.model === m));
  const W = el.clientWidth, barH = 16, gap = 5, headH = 22, panelGap = 12, m = { left: 96, right: 110 };
  let H = 4;
  const layout = models.map((mod) => { const chips = chipOrder.filter((c) => rows.some((r) => r.model === mod && r.chip === c)); const top = H; H += headH + chips.length * (barH + gap) + panelGap; return { mod, chips, top }; });
  const vals = rows.map((r) => +r.tokens_per_usd_m).filter((v) => Number.isFinite(v) && v > 0);
  const x = d3.scaleLinear().domain([0, d3.max(vals) || 1]).range([m.left, Math.max(m.left + 10, W - m.right)]);
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
    .attr('aria-label', 'Millions of tokens per dollar of ownership cost by chip for four frontier open models at chat speed');
  const tip = va.tip(el);
  for (const { mod, chips, top } of layout) {
    const rs = rows.filter((r) => r.model === mod);
    const h200 = rs.find((r) => r.chip === 'H200');
    const base = h200 && h200.tokens_per_usd_m !== '' && Number.isFinite(+h200.tokens_per_usd_m) ? +h200.tokens_per_usd_m : null;
    svg.append('text').attr('x', 0).attr('y', top + 15).style('fill', 'var(--color-fg)').style('font-size', 'var(--cds-font-size-body)').style('font-weight', 'var(--cds-font-weight-medium)').style('font-family', 'var(--font-anthropic-sans)').text(mod.replace(/-/g, ' '));
    chips.forEach((c, i) => {
      const r = rs.find((q) => q.chip === c);
      const y = top + headH + i * (barH + gap);
      const v = r && r.tokens_per_usd_m !== '' && r.tokens_per_usd_m != null ? +r.tokens_per_usd_m : NaN;
      svg.append('text').attr('class', 'va-lbl').attr('x', m.left - 8).attr('y', y + barH / 2).attr('dy', '0.35em').attr('text-anchor', 'end').text(c);
      if (!Number.isFinite(v)) { svg.append('text').attr('class', 'va-lbl').attr('x', m.left).attr('y', y + barH / 2).attr('dy', '0.35em').style('fill', 'var(--color-bad)').text('cannot reach chat speed'); return; }
      const color = c === 'GB300 NVL72' ? dash.colors[0] : 'var(--cds-chart-muted)';
      svg.append('rect').attr('x', m.left).attr('y', y).attr('height', barH).attr('width', Math.max(1, x(v) - m.left)).attr('rx', 2).style('fill', color)
        .on('pointermove', (ev) => { const [px, py] = d3.pointer(ev, el); va.showTip(el, tip, px, py, `${mod} · ${c}`, [[color, `${v.toFixed(1)}M tokens per $ of ownership cost`], [color, `${r.framework}, ${r.precision}, ${r.physical_chips} GPUs`]]); })
        .on('pointerleave', () => { tip.hidden = true; });
      const mult = base && c !== 'H200' ? ` · ${(v / base).toFixed(1)}× H200` : '';
      svg.append('text').attr('class', 'va-lbl').attr('x', x(v) + 6).attr('y', y + barH / 2).attr('dy', '0.35em').style('fill', 'var(--color-fg)').text(`${v.toFixed(1)}M${mult}`);
    });
  }
});

// ---------- token revenue vs rent ----------
dash.draw('va-revenue', (el) => {
  const st = va.status('token_vs_rent', 'inference_margin');
  if (st !== 'ok') return va.placeholder(el, st);
  const head = dash.data('token_vs_rent').data[0];
  if (!head) return va.placeholder(el, 'loading');
  const u = head.utilization, rent = head.contract_rent;
  const order = ['H200', 'B200', 'MI355X', 'GB300 NVL72'];
  const rows = order.map((c) => dash.data('inference_margin').data.find((r) => r.model === 'DeepSeek-V4-Pro' && r.chip === c && r.band === 50))
    .filter((r) => r && r.revenue_usd_per_gpu_hr_peak != null).map((r) => ({ chip: r.chip, rev: r.revenue_usd_per_gpu_hr_peak * u, owner: r.owner_cost_usd_per_gpu_hr }));
  el.replaceChildren();
  const W = el.clientWidth, barH = 26, gap = 12, m = { top: 22, right: 70, bottom: 8, left: 96 };
  const H = m.top + m.bottom + rows.length * (barH + gap);
  const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.rev) * 1.05]).range([m.left, W - m.right]);
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
    .attr('aria-label', 'Token revenue per GPU-hour by chip serving DeepSeek V4 Pro at half of benchmark peak, against the GB300 five-year contract rent');
  const tip = va.tip(el);
  rows.forEach((r, i) => {
    const y = m.top + i * (barH + gap);
    const color = r.chip === 'GB300 NVL72' ? dash.colors[0] : 'var(--cds-chart-muted)';
    svg.append('text').attr('class', 'va-lbl').attr('x', m.left - 8).attr('y', y + barH / 2).attr('dy', '0.35em').attr('text-anchor', 'end').text(r.chip);
    svg.append('rect').attr('x', m.left).attr('y', y).attr('height', barH).attr('width', Math.max(1, x(r.rev) - m.left)).attr('rx', 2).style('fill', color)
      .on('pointermove', (ev) => { const [px, py] = d3.pointer(ev, el); va.showTip(el, tip, px, py, `${r.chip} · DeepSeek V4 Pro`, [[color, `$${r.rev.toFixed(2)} token revenue per GPU-hour`], [color, `$${(r.owner ?? 0).toFixed(2)} ownership cost per GPU-hour`], [color, `${(r.rev / rent).toFixed(1)}× the contract rent`]]); })
      .on('pointerleave', () => { tip.hidden = true; });
    svg.append('text').attr('class', 'va-lbl').attr('x', x(r.rev) + 6).attr('y', y + barH / 2).attr('dy', '0.35em').style('fill', 'var(--color-fg)').text('$' + Math.round(r.rev));
  });
  svg.append('line').attr('x1', x(rent)).attr('x2', x(rent)).attr('y1', m.top - 6).attr('y2', H - m.bottom).style('stroke', 'var(--cds-chart-reference)').attr('stroke-dasharray', '4 3').attr('stroke-width', 1.5);
  svg.append('text').attr('class', 'va-lbl').attr('x', x(rent) + 4).attr('y', m.top - 10).text(`Contract rent $${rent.toFixed(2)}`);
});

// ---------- GPU rents ----------
dash.draw('va-rents', (el) => {
  const st = va.status('gpu_prices');
  if (st !== 'ok') return va.placeholder(el, st);
  const rows = dash.data('gpu_prices').data;
  const def = [['h100_list', 'H100 list', 0], ['b200_list', 'B200 list', 1]];
  va.lineChart(el, def.map(([id, label, c]) => ({ label, color: dash.colors[c], points: rows.filter((r) => r.series === id).map((r) => ({ x: va.month(r.month), y: +r.usd_per_gpu_hr })) })),
    { height: 260, aria: 'Monthly median on-demand rent per GPU-hour for H100 and B200 since May 2023', yFmt: (v) => '$' + v, tipFmt: (v) => '$' + v.toFixed(2) });
});

// ---------- Price as a demand signal ----------
dash.calc('scarcity_premium', {
  title: 'H100 cost per token relative to B200, by month and model',
  inputs: ['gpu_prices', 'throughput'],
  fn: (gpu_prices, throughput) => {
    const rent = (s) => new Map(gpu_prices.filter((r) => r.series === s).map((r) => [r.month, +r.usd_per_gpu_hr]));
    const h = rent('h100_list'), b = rent('b200_list');
    const models = ['DeepSeek-R1', 'gpt-oss-120b', 'Llama-3.3-70B'];
    const out = [];
    for (const model of models) {
      const th = throughput.find((r) => r.model === model && r.gpu === 'H100'), tb = throughput.find((r) => r.model === model && r.gpu === 'B200');
      if (!th || !tb) continue;
      const k = +tb.output_tok_s_per_gpu / +th.output_tok_s_per_gpu;
      for (const [month, hv] of h) if (b.has(month)) out.push({ month, model, premium: Math.round(hv / b.get(month) * k * 100) / 100 });
    }
    return out.sort((x, y) => d3.ascending(x.month, y.month));
  }
});
dash.calc('scarcity_summary', {
  title: 'Latest and peak H100 cost-per-token premium by model',
  inputs: ['scarcity_premium'],
  fn: (scarcity_premium) => Array.from(d3.group(scarcity_premium, (r) => r.model), ([model, rs]) => {
    const last = rs[rs.length - 1], peak = rs.reduce((a, r) => (r.premium > a.premium ? r : a), rs[0]);
    return { model, latest: last.premium, latest_month: last.month, peak: peak.premium, peak_month: peak.month };
  })
});
vaText('va-sp-latest', () => vaRow('scarcity_summary', (r) => r.model === 'DeepSeek-R1')?.latest, (v) => v.toFixed(1) + ' times');
vaText('va-sp-peak', () => vaRow('scarcity_summary', (r) => r.model === 'DeepSeek-R1')?.peak, (v) => v.toFixed(1) + '×');
dash.draw('va-premium', (el) => {
  const st = va.status('scarcity_premium');
  if (st !== 'ok') return va.placeholder(el, st);
  const rows = dash.data('scarcity_premium').data;
  const names = [['DeepSeek-R1', 0], ['gpt-oss-120b', 1], ['Llama-3.3-70B', 2]];
  const series = names.map(([m, c]) => ({ label: m, color: dash.colors[c], points: rows.filter((r) => r.model === m).map((r) => ({ x: va.month(r.month), y: r.premium })) }));
  va.lineChart(el, series, { height: 260, window: 40, aria: 'H100 cost per token as a multiple of B200 cost per token, by month, for three models', yFmt: (v) => v + '×', tipFmt: (v) => v.toFixed(2) + '× a B200 token' });
  const svg = d3.select(el).select('svg');
  const W = el.clientWidth, H = 260, m = { top: 10, bottom: 26, left: 46, right: 12 };
  const maxY = d3.max(rows, (r) => r.premium) * 1.1;
  const y = d3.scaleLinear().domain([0, maxY]).nice().range([H - m.bottom, m.top]);
  svg.append('line').attr('x1', m.left).attr('x2', W - m.right).attr('y1', y(1)).attr('y2', y(1)).style('stroke', 'var(--cds-chart-reference)').attr('stroke-dasharray', '5 4').attr('stroke-width', 1.5).style('pointer-events', 'none');
  svg.append('text').attr('class', 'va-lbl').attr('x', W - m.right).attr('y', y(1) - 6).attr('text-anchor', 'end').text('Parity');
});

// ---------- Supply: gigawatts ----------
const vaNum = (id, f) => { const r = vaRow('supply_estimates', (x) => x.id === id); const v = r ? r[f] : null; return v === '' || v == null ? null : +v; };
vaText('va-gw-low', () => vaNum('add_2027', 'low_gw'), (v) => String(v));
vaText('va-gw-high', () => vaNum('add_2027', 'high_gw'), (v) => String(v));
vaText('va-gw-26', () => vaNum('add_2026_ms', 'base_gw'), (v) => String(v));
vaText('va-ai25', () => vaNum('ai_cap_2025', 'base_gw'), (v) => String(v));
vaText('va-ai30', () => vaNum('ai_cap_2030', 'base_gw'), (v) => String(Math.round(v)));
vaText('va-crwv-a', () => vaNum('crwv_active', 'base_gw'), (v) => String(v));
vaText('va-crwv-c', () => vaNum('crwv_contracted', 'base_gw'), (v) => String(v));
dash.draw('va-gw', (el) => {
  const st = va.status('supply_estimates');
  if (st !== 'ok') return va.placeholder(el, st);
  const all = dash.data('supply_estimates').data;
  const rows = ['add_2026_ms', 'add_2027', 'adv_2027'].map((id) => all.find((r) => r.id === id)).filter(Boolean)
    .map((r) => ({ label: r.id === 'adv_2027' ? 'Already in advanced construction for 2027' : `Added in ${r.year}`, base: +r.base_gw, low: r.low_gw === '' || r.low_gw == null ? null : +r.low_gw, high: r.high_gw === '' || r.high_gw == null ? null : +r.high_gw, basis: r.basis }));
  el.replaceChildren();
  const W = el.clientWidth, barH = 24, gap = 16, m = { top: 6, right: 60, bottom: 24, left: Math.min(250, W * 0.42) };
  const H = m.top + m.bottom + rows.length * (barH + gap);
  const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.high ?? r.base) * 1.08]).nice().range([m.left, W - m.right]);
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', 'Global datacenter gigawatts added per year, published estimates with low and high range');
  svg.append('g').attr('class', 'va-grid').attr('transform', `translate(0,${H - m.bottom})`).call(d3.axisBottom(x).ticks(5).tickFormat((v) => v + ' GW').tickSize(-(H - m.top - m.bottom)));
  const tip = va.tip(el);
  rows.forEach((r, i) => {
    const y = m.top + i * (barH + gap);
    const color = r.label.startsWith('Added in 2027') ? dash.colors[0] : 'var(--cds-chart-muted)';
    svg.append('text').attr('class', 'va-lbl').attr('x', m.left - 8).attr('y', y + barH / 2).attr('dy', '0.35em').attr('text-anchor', 'end').style('fill', 'var(--color-fg)').text(r.label);
    svg.append('rect').attr('x', m.left).attr('y', y).attr('height', barH).attr('width', Math.max(1, x(r.base) - m.left)).attr('rx', 2).style('fill', color)
      .on('pointermove', (ev) => { const [px, py] = d3.pointer(ev, el); va.showTip(el, tip, px, py, r.label, [[color, `${r.base} GW${r.low != null ? ` (range ${r.low}–${r.high} GW)` : ''}`], [color, r.basis]]); })
      .on('pointerleave', () => { tip.hidden = true; });
    if (r.low != null && r.high != null) {
      svg.append('line').attr('x1', x(r.low)).attr('x2', x(r.high)).attr('y1', y + barH / 2).attr('y2', y + barH / 2).style('stroke', 'var(--color-fg)').attr('stroke-width', 1.5).style('pointer-events', 'none');
      for (const v of [r.low, r.high]) svg.append('line').attr('x1', x(v)).attr('x2', x(v)).attr('y1', y + 5).attr('y2', y + barH - 5).style('stroke', 'var(--color-fg)').attr('stroke-width', 1.5).style('pointer-events', 'none');
    }
    svg.append('text').attr('class', 'va-lbl').attr('x', x(r.high ?? r.base) + 6).attr('y', y + barH / 2).attr('dy', '0.35em').style('fill', 'var(--color-fg)').text(r.base + ' GW');
  });
});

for (const id of ['#bal-gw', '#bal-eff', '#bal-dem']) for (const s of document.querySelectorAll(id)) s.addEventListener('change', () => { dash.draw('va-balance'); dash.draw('va-balance-read'); });
va.balance = () => {
  const sel = (id, d) => { const s = document.querySelector(id); return s ? s.value : d; };
  const a25 = vaNum('ai_cap_2025', 'base_gw'), a30 = vaNum('ai_cap_2030', 'base_gw');
  const gwSel = sel('#bal-gw', 'data');
  const gw = gwSel === 'data' ? (a25 && a30 ? Math.pow(a30 / a25, 1 / 5) : null) : +gwSel;
  const eff = +sel('#bal-eff', '2'), dem = +sel('#bal-dem', '3');
  if (!gw) return null;
  const years = d3.range(2026, 2031);
  const pts = years.map((y, i) => ({ year: y, supply: Math.pow(gw * eff, i), demand: Math.pow(dem, i) }));
  const cross = pts.find((p, i) => i > 0 && p.supply > p.demand);
  return { gw, eff, dem, pts, cross, supplyGrowth: gw * eff };
};
dash.draw('va-balance', (el) => {
  const st = va.status('supply_estimates');
  if (st !== 'ok') return va.placeholder(el, st);
  const b = va.balance(); if (!b) return va.placeholder(el, 'loading');
  el.replaceChildren();
  const W = el.clientWidth, H = 260, m = { top: 12, right: 70, bottom: 26, left: 50 };
  const x = d3.scaleLinear().domain([2026, 2030]).range([m.left, W - m.right]);
  const maxV = d3.max(b.pts, (p) => Math.max(p.supply, p.demand));
  const y = d3.scaleLog().domain([1, Math.max(10, maxV * 1.3)]).range([H - m.bottom, m.top]);
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img').attr('aria-label', 'Projected token supply capacity and token demand, indexed to 2026, log scale');
  const ticks = [1, 10, 100, 1000, 10000, 100000].filter((v) => v <= y.domain()[1]);
  svg.append('g').attr('class', 'va-grid').attr('transform', `translate(${m.left},0)`).call(d3.axisLeft(y).tickValues(ticks).tickFormat((v) => d3.format(',')(v) + '×').tickSize(-(W - m.left - m.right)));
  svg.append('g').attr('transform', `translate(0,${H - m.bottom})`).call(d3.axisBottom(x).ticks(5).tickFormat(d3.format('d')).tickSizeOuter(0));
  if (b.cross) {
    svg.append('rect').attr('x', x(b.cross.year - 0.5) > m.left ? x(b.cross.year - 0.5) : m.left).attr('y', m.top).attr('width', W - m.right - Math.max(m.left, x(b.cross.year - 0.5))).attr('height', H - m.top - m.bottom).style('fill', 'var(--color-bad)').attr('fill-opacity', 0.07);
    svg.append('text').attr('class', 'va-lbl').attr('x', W - m.right - 4).attr('y', m.top + 12).attr('text-anchor', 'end').text('Supply ahead: rents correct');
  }
  const tip = va.tip(el);
  for (const [key, c] of [['supply', 0], ['demand', 1]]) {
    svg.append('path').datum(b.pts).attr('fill', 'none').style('stroke', dash.colors[c]).attr('stroke-width', 2.5).attr('d', d3.line().x((p) => x(p.year)).y((p) => y(p[key])));
    svg.append('g').selectAll('circle').data(b.pts).join('circle').attr('cx', (p) => x(p.year)).attr('cy', (p) => y(p[key])).attr('r', 3.5).style('fill', dash.colors[c])
      .on('pointermove', (ev, p) => { const [px, py] = d3.pointer(ev, el); va.showTip(el, tip, px, py, String(p.year), [[dash.colors[0], `Supply capacity: ${d3.format(',.1f')(p.supply)}× 2026`], [dash.colors[1], `Demand: ${d3.format(',.1f')(p.demand)}× 2026`]]); })
      .on('pointerleave', () => { tip.hidden = true; });
  }
  const last = b.pts[b.pts.length - 1];
  let ys = y(last.supply), yd = y(last.demand);
  if (Math.abs(ys - yd) < 16) { const mid = (ys + yd) / 2, up = last.supply >= last.demand; ys = mid + (up ? -8 : 8); yd = mid + (up ? 8 : -8); }
  svg.append('text').attr('class', 'va-lbl').attr('x', x(2030) + 6).attr('y', ys).attr('dy', '0.35em').style('fill', dash.colors[0]).text('Supply');
  svg.append('text').attr('class', 'va-lbl').attr('x', x(2030) + 6).attr('y', yd).attr('dy', '0.35em').style('fill', dash.colors[1]).text('Demand');
});
dash.draw('va-balance-read', (el) => {
  const b = dash.data('supply_estimates').status === 'ok' ? va.balance() : null;
  if (!b) { el.textContent = '—'; return; }
  const f = (v) => v.toFixed(1) + '×';
  el.textContent = `With these choices, the world can serve ${f(b.supplyGrowth)} more tokens each year (${f(b.gw)} more data-center power, each serving ${f(b.eff)} more), while demand grows ${f(b.dem)} a year. ` +
    (b.cross ? `Supply catches up with demand in ${b.cross.year}. From then, GPUs are no longer scarce, and rents on older chips should fall toward what their tokens are worth.` : `Demand stays ahead of supply through 2030, so GPUs stay scarce and older chips keep their high rents.`) +
    ' Both lines start at 1 in 2026, treating today’s tight market as the starting point.';
});

// ---------- DSCR breach map ----------
va.loan = { capex: 70000, ltv: 0.7, rate: 0.095, tenor: 5, mrate: 6, util: 0.85, opex: 1 };
va.runDscr = (p, share, lam) => {
  const D = p.capex * p.ltv, r = p.rate, N = p.tenor;
  const ds = (D * r) / (1 - Math.pow(1 + r, -N));
  let min = Infinity;
  for (let t = 1; t <= N; t++) {
    const merch = p.mrate * Math.exp(-lam * (t - 0.5)) * p.util;
    const cfads = 8760 * (share * p.crate + (1 - share) * merch) - 8760 * p.opex;
    min = Math.min(min, cfads / ds);
  }
  return min;
};
dash.draw('va-dscr', (el) => {
  const st = va.status('benchmarks');
  if (st !== 'ok') return va.placeholder(el, st);
  const b = (k) => +(dash.data('benchmarks').data.find((r) => r.metric === k) || {}).value;
  const p = { ...va.loan, crate: b('gb300_5yr_contract') };
  const cov = b('ddtl4_dscr_covenant');
  const named = [[0, 'Flat'], [b('b200_dcf_decay'), 'B200 expected'], [b('h100_decay_2023_25'), 'H100 2023–25'], [b('h100_resale_decay'), 'H100 resale-implied']];
  const lams = [0, 0.1, 0.2, b('b200_dcf_decay'), 0.35, b('h100_decay_2023_25'), 0.5, b('h100_resale_decay'), 0.7].filter((v) => Number.isFinite(v)).sort((a, c) => a - c);
  const shares = d3.range(0, 101, 10);
  el.replaceChildren();
  const W = el.clientWidth, m = { top: 4, right: 4, bottom: 34, left: Math.min(170, W * 0.3) };
  const cw = (W - m.left - m.right) / shares.length, ch = 24;
  const H = m.top + m.bottom + lams.length * ch;
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
    .attr('aria-label', `Worst-year debt service coverage for each share of hours contracted and each annual rent decline, against a ${cov.toFixed(2)}x covenant`);
  const tip = va.tip(el);
  const pct = (lam) => Math.round((1 - Math.exp(-lam)) * 100);
  lams.forEach((lam, j) => {
    const nm = (named.find(([v]) => Math.abs(v - lam) < 1e-9) || [])[1];
    svg.append('text').attr('class', 'va-lbl').attr('x', m.left - 6).attr('y', m.top + j * ch + ch / 2).attr('dy', '0.35em').attr('text-anchor', 'end')
      .style('fill', nm ? 'var(--color-fg)' : null).text(nm && cw > 30 ? `${pct(lam)}% · ${nm}` : `${pct(lam)}%`);
    shares.forEach((s, i) => {
      const v = va.runDscr(p, s / 100, lam);
      const band = v < cov ? 'bad' : v < cov * 1.25 ? 'warn' : 'ok';
      const x = m.left + i * cw, y = m.top + j * ch;
      svg.append('rect').attr('x', x + 0.5).attr('y', y + 0.5).attr('width', cw - 1).attr('height', ch - 1).style('fill', `var(--color-${band})`).attr('fill-opacity', 0.4)
        .on('pointermove', (ev) => { const [px, py] = d3.pointer(ev, el); va.showTip(el, tip, px, py, `${s}% contracted · rent falls ${pct(lam)}% a year`, [[`var(--color-${band})`, `Worst year: ${v.toFixed(2)}× the loan payment`]]); })
        .on('pointerleave', () => { tip.hidden = true; });
      if (cw >= 30) svg.append('text').attr('x', x + cw / 2).attr('y', y + ch / 2).attr('dy', '0.35em').attr('text-anchor', 'middle').style('pointer-events', 'none').style('font-size', '11px').style('fill', 'var(--color-fg)').style('font-family', 'var(--font-anthropic-sans)').text((Math.abs(v) < 0.05 ? 0 : v).toFixed(1));
      if (s === 30 && nm === 'H100 2023–25') svg.append('rect').attr('x', x).attr('y', y).attr('width', cw).attr('height', ch).attr('fill', 'none').style('stroke', 'var(--color-fg)').attr('stroke-width', 2).style('pointer-events', 'none');
    });
  });
  shares.forEach((s, i) => { if (s % 20 === 0) svg.append('text').attr('class', 'va-lbl').attr('x', m.left + i * cw + cw / 2).attr('y', H - m.bottom + 14).attr('text-anchor', 'middle').text(s + '%'); });
  svg.append('text').attr('class', 'va-lbl').attr('x', m.left + (W - m.left - m.right) / 2).attr('y', H - 4).attr('text-anchor', 'middle').text('Share of hours on a fixed contract →');
});

// ---------- Rating methodology table and disclosure share ----------
dash.draw('va-method', (el) => {
  const d = dash.data('cer_methodology');
  el.replaceChildren();
  if (d.status !== 'ok') { const td = el.insertRow().insertCell(); td.colSpan = 6; td.textContent = d.status === 'error' ? 'The methodology could not load.' : '—'; return; }
  for (const r of d.data) {
    const tr = el.insertRow();
    tr.insertCell().textContent = r.pillar;
    tr.insertCell().textContent = r.metric;
    const w = tr.insertCell(); w.className = 'va-num'; w.textContent = Math.round(+r.weight * 100) + '%';
    for (const k of ['s5', 's3', 's1']) tr.insertCell().textContent = r[k];
  }
});
dash.draw('va-basis', (el) => {
  const d = dash.data('cer_summary');
  el.replaceChildren();
  if (d.status !== 'ok') { const li = document.createElement('li'); li.textContent = d.status === 'error' ? 'Could not load.' : '—'; el.appendChild(li); return; }
  for (const r of d.data) {
    const li = document.createElement('li');
    li.textContent = `${r.company}: ${r.score.toFixed(2)} (${r.grade}), ${r.disclosed_pct}% of the weight on disclosed figures`;
    el.appendChild(li);
  }
});

// ---------- Compute Economics Rating ----------
dash.draw('va-cer', (el) => {
  const st = va.status('cer_summary');
  if (st !== 'ok') return va.placeholder(el, st);
  const rows = dash.data('cer_summary').data;
  el.replaceChildren();
  const keys = ['ue', 'dq', 'ex', 'fl', 'cs'];
  const names = { ue: 'Unit economics', dq: 'Customer quality', ex: 'Execution', fl: 'Fleet', cs: 'Financial resilience' };
  const W = el.clientWidth, rowH = 36, m = { top: 18, right: 100, bottom: 22, left: 90 };
  const H = m.top + m.bottom + rows.length * rowH;
  const x = d3.scaleLinear().domain([0, 5]).range([m.left, W - m.right]);
  const y = d3.scaleBand().domain(rows.map((r) => r.company)).range([m.top, H - m.bottom]).padding(0.28);
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
    .attr('aria-label', 'Compute Economics Rating score by operator, split into weighted pillar contributions out of 5');
  svg.append('g').attr('class', 'va-grid').attr('transform', `translate(0,${H - m.bottom})`).call(d3.axisBottom(x).tickValues([0, 1, 2, 3, 4, 5]).tickSize(-(H - m.top - m.bottom)));
  svg.append('g').attr('transform', `translate(${m.left},0)`).call(d3.axisLeft(y).tickSize(0)).call((g) => g.select('.domain').remove());
  for (const [cut, g] of [[2.25, 'B'], [2.75, 'BB'], [3.25, 'BBB'], [3.75, 'A'], [4.25, 'AA']]) {
    svg.append('line').attr('x1', x(cut)).attr('x2', x(cut)).attr('y1', m.top).attr('y2', H - m.bottom).style('stroke', 'var(--cds-chart-reference)').attr('stroke-dasharray', '2 3');
    svg.append('text').attr('class', 'va-lbl').attr('x', x(cut) + 2).attr('y', m.top - 6).text(g);
  }
  const tip = va.tip(el);
  for (const r of rows) {
    let acc = 0;
    keys.forEach((k, i) => {
      const v = r[k + '_contrib'], color = dash.colors[i];
      svg.append('rect').attr('x', x(acc)).attr('y', y(r.company)).attr('height', y.bandwidth()).attr('width', Math.max(0, x(acc + v) - x(acc))).style('fill', color)
        .on('pointermove', (ev) => { const [px, py] = d3.pointer(ev, el); va.showTip(el, tip, px, py, `${r.company} · ${r.grade}`, [[color, `${names[k]}: ${v.toFixed(2)} of the score`]]); })
        .on('pointerleave', () => { tip.hidden = true; });
      acc += v;
    });
    svg.append('text').attr('class', 'va-lbl').attr('x', x(5) + 8).attr('y', y(r.company) + y.bandwidth() / 2).attr('dy', '0.35em').style('fill', 'var(--color-fg)').text(`${r.score.toFixed(2)} · ${r.grade}`);
  }
});

// ---------- Compute Economics Rating v2 tables ----------
function vaPlainTable(id, src, cols, num = []) {
  dash.draw(id, (el) => {
    const d = dash.data(src);
    el.replaceChildren();
    if (d.status !== 'ok') { const td = el.insertRow().insertCell(); td.colSpan = cols.length; td.textContent = d.status === 'error' ? 'Could not load.' : '—'; return; }
    for (const r of d.data) {
      const tr = el.insertRow();
      cols.forEach((c, i) => { const td = tr.insertCell(); if (num.includes(i)) td.className = 'va-num'; td.textContent = (r[c] || '–').replace(/(\d)x\b/g, '$1×'); if (i === 0) td.style.fontWeight = '600'; });
    }
  });
}
vaPlainTable('va-cer2-ops', 'cer2_ops', ['operator', 'ce_grade', 'score', 'next_dollar_cost', 'interest_cover', 'debt_to_ebitda', 'due_2yr_to_liquidity', 'ig_share', 'largest_customer'], [2]);
vaPlainTable('va-cer2-fac', 'cer2_fac', ['facility', 'buyer', 'agency_rating', 'contract_dscr', 'asset_alone_flat_24_35_46', 'token_capture_35_46', 'ce_grade']);
vaPlainTable('va-cer2-asset', 'cer2_asset', ['chip', 'market_rent', 'fair_rent', 'scarcity_premium', 'rent_to_full_cost', 'years_below_cost_24_35_46', 'token_capture_to_cover_cost'], [1, 2]);
