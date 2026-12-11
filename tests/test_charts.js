// Chart helper: axis maths, empty states, and that hostile labels / bad numbers cannot reach the markup.
// Run with: node tests/test_charts.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..', 'portal', 'static', 'js');
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'security.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'charts.js'), 'utf8'), sandbox);
const { Charts } = sandbox.window;

// ---- axis scale
const s = (max, integer) => JSON.parse(JSON.stringify(Charts.niceScale(max, integer)));   // plain object: the vm sandbox has its own prototypes
assert.deepStrictEqual(s(7), { step: 2, top: 8 });
assert.deepStrictEqual(s(47), { step: 10, top: 50 });
assert.deepStrictEqual(s(1), { step: 1, top: 1 });          // integer axis never uses fractions
assert.deepStrictEqual(s(0), { step: 1, top: 4 });
assert.deepStrictEqual(s(100, false), { step: 20, top: 100 });
assert.deepStrictEqual(s(1, false), { step: 0.2, top: 1 });
for (const max of [1, 2, 3, 5, 9, 13, 99, 101, 1234, 99999]) {
  const { step, top } = s(max);
  assert.ok(top >= max, `top covers max (${max})`);
  assert.ok(top / step <= 5, `at most 5 gridlines (${max})`);
}

// ---- empty states
assert.ok(Charts.columns({ data: [] }).includes('chart-empty'));
assert.ok(Charts.columns({ data: [{ label: 'a', value: 0 }] }).includes('chart-empty'));
assert.ok(Charts.hbars({ data: [] }).includes('chart-empty'));
assert.ok(Charts.hbars({ data: [{ label: 'a', value: 0 }] }).includes('No data for this period.'));
assert.ok(Charts.columns({ data: [], emptyText: 'Nothing <b>here</b>' }).includes('Nothing &lt;b&gt;here&lt;/b&gt;'));

// ---- hostile labels and numbers
const evil = '<img src=x onerror=alert(1)>"\'`';
const col = Charts.columns({ data: [{ label: evil, value: 5, title: evil }, { label: 'ok', value: 'abc' }, { label: 'neg', value: -3 }, { label: 'nan', value: NaN }], ariaLabel: evil });
assert.ok(!col.includes('<img'), 'label is escaped in columns');
assert.ok(!/NaN|Infinity|undefined|-\d/.test(col.replace(/-?\d+\.?\d*e-?\d+/g, '')), 'no NaN / Infinity / negative sizes in the SVG: ' + col.match(/(NaN|Infinity|undefined)/));
const hb = Charts.hbars({ data: [{ label: evil, value: 5, valueLabel: evil, sub: evil }, { label: 'x', value: 'abc' }], ariaLabel: evil });
assert.ok(!hb.includes('<img'), 'label / valueLabel / sub are escaped in hbars');

// ---- geometry
const one = Charts.columns({ data: [{ label: 'a', value: 10 }, { label: 'b', value: 5 }] });
const heights = [...one.matchAll(/class="chart-bar"[^>]*height="([\d.]+)"/g)].map((m) => Number(m[1]));
assert.strictEqual(heights.length, 2);
assert.ok(Math.abs(heights[0] - 2 * heights[1]) < 0.2, 'bar heights are proportional');
assert.ok(heights[0] > 0 && heights[0] <= 182, 'tallest bar fits in the plot area');

// hbars never exceed 100% and honour an explicit max (percent scale)
const pct = Charts.hbars({ data: [{ label: 'r', value: 250 }], max: 100 });
assert.ok(pct.includes('width: 100%'), 'fill is capped at 100%');
const half = Charts.hbars({ data: [{ label: 'r', value: 50 }], max: 100 });
assert.ok(half.includes('width: 50%'));

console.log('charts: all assertions passed');
