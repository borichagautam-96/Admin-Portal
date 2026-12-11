/**
 * Dependency-free charts (the Content-Security-Policy allows no third-party scripts).
 * Every function returns an HTML/SVG string. Text from data always goes through esc();
 * numbers are coerced with Number() so nothing else can reach the markup.
 *
 *   Charts.columns({ data: [{ label, value, title }], height, ariaLabel, integer })
 *   Charts.hbars({ data: [{ label, value, valueLabel, sub }], max, ariaLabel })
 *
 * Colours come from CSS classes (see analytics.css), so they follow the theme tokens.
 */
(function () {
  const escape = (v) => (window.esc ? window.esc(v) : String(v));
  const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  const fix = (n) => (Math.round(n * 10) / 10).toString();

  // Round the top of the axis up to a tidy number and pick a step so there are at most 5 gridlines.
  function niceScale(max, integer) {
    if (!(max > 0)) return { step: 1, top: integer === false ? 1 : 4 };
    const exp = Math.pow(10, Math.floor(Math.log10(max / 5)));
    let step = exp;
    for (const m of [1, 2, 5, 10]) {
      step = m * exp;
      if (Math.ceil(max / step - 1e-9) <= 5) break;
    }
    if (integer !== false && step < 1) step = 1;
    return { step, top: Math.ceil(max / step - 1e-9) * step };
  }

  function empty(text) {
    return `<div class="chart-empty">${escape(text || 'No data for this period.')}</div>`;
  }

  function columns(opts) {
    const data = (opts && opts.data) || [];
    const values = data.map((d) => num(d.value));
    if (!data.length || Math.max(0, ...values) === 0) return empty(opts && opts.emptyText);

    const W = 640;
    const H = Math.max(140, Number(opts.height) || 220);
    const padL = 36, padR = 8, padT = 12, padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const { step, top } = niceScale(Math.max(...values), opts.integer);
    const band = plotW / data.length;
    const barW = Math.min(band * 0.7, 36);
    const y = (v) => padT + plotH - (v / top) * plotH;

    let grid = '';
    for (let t = 0; t <= top + 1e-9; t += step) {
      grid += `<line class="chart-grid" x1="${padL}" x2="${W - padR}" y1="${fix(y(t))}" y2="${fix(y(t))}"/>` +
              `<text class="chart-tick" x="${padL - 6}" y="${fix(y(t) + 3.5)}" text-anchor="end">${escape(fix(t))}</text>`;
    }

    let bars = '';
    data.forEach((d, i) => {
      const v = values[i];
      const x = padL + i * band + (band - barW) / 2;
      const h = (v / top) * plotH;
      const tip = d.title || `${d.label}: ${v}`;
      bars += `<g><title>${escape(tip)}</title>` +
              `<rect class="chart-bar" x="${fix(x)}" y="${fix(padT + plotH - h)}" width="${fix(barW)}" height="${fix(h)}" rx="3"/>` +
              `<text class="chart-xlabel" x="${fix(x + barW / 2)}" y="${H - 8}" text-anchor="middle">${escape(d.label)}</text></g>`;
    });

    return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escape(opts.ariaLabel || 'Column chart')}" preserveAspectRatio="xMidYMid meet">${grid}${bars}</svg>`;
  }

  function hbars(opts) {
    const data = (opts && opts.data) || [];
    const values = data.map((d) => num(d.value));
    if (!data.length || Math.max(0, ...values) === 0) return empty(opts && opts.emptyText);

    const max = opts.max > 0 ? Number(opts.max) : Math.max(...values);
    const rows = data.map((d, i) => {
      const pct = Math.min(100, (values[i] / max) * 100);
      const label = d.valueLabel !== undefined ? d.valueLabel : values[i];
      const sub = d.sub ? `<span class="hbar-sub">${escape(d.sub)}</span>` : '';
      return `<li class="hbar-row">` +
             `<span class="hbar-label">${escape(d.label)}${sub}</span>` +
             `<span class="hbar-track" aria-hidden="true"><span class="hbar-fill" style="width: ${fix(pct)}%;"></span></span>` +
             `<span class="hbar-val">${escape(label)}</span></li>`;
    }).join('');

    return `<ul class="hbar-list" aria-label="${escape(opts.ariaLabel || 'Bar chart')}">${rows}</ul>`;
  }

  window.Charts = { columns, hbars, niceScale };
})();
