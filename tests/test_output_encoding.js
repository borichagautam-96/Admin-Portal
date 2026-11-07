// Output-encoding helpers: esc() for text/attributes, jsArg() for inline handler arguments.
// Run with: node tests/test_output_encoding.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const code = fs.readFileSync(path.join(__dirname, '..', 'portal', 'static', 'js', 'security.js'), 'utf8');
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
const { esc, jsArg } = sandbox.window;

// text and attribute contexts
assert.strictEqual(esc('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
assert.strictEqual(esc('"><svg onload=alert(1)>'), '&quot;&gt;&lt;svg onload=alert(1)&gt;');
assert.strictEqual(esc("' onmouseover='alert(1)"), '&#39; onmouseover=&#39;alert(1)');
assert.strictEqual(esc('R&D <Q&A>'), 'R&amp;D &lt;Q&amp;A&gt;');
assert.strictEqual(esc('`${alert(1)}`'), '&#96;${alert(1)}&#96;');
assert.strictEqual(esc(null), '');
assert.strictEqual(esc(undefined), '');
assert.strictEqual(esc(0), '0');
assert.strictEqual(esc(false), 'false');
assert.strictEqual(esc(12.5), '12.5');

// handler arguments: after the browser decodes the attribute, the value must still be ONE JS literal
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#96;/g, '`').replace(/&amp;/g, '&');
const hostile = [
  "');alert(1);('", '");alert(1);("', "\\');alert(1);//", '</script><script>alert(1)</script>',
  '\u2028alert(1)', "a'b\"c`d${e}", '${alert(1)}', 'x\nalert(1)//',
];
for (const value of hostile) {
  const attr = jsArg(value);
  assert.ok(!/["'<>]/.test(attr.replace(/&(quot|#39|lt|gt|amp|#96);/g, '')), 'no raw quote or tag character in the attribute text: ' + attr);
  const literal = decode(attr);
  // evaluating the decoded text must give back exactly the original string and run nothing else
  let ran = false;
  const result = vm.runInNewContext('(' + literal + ')', { alert: () => { ran = true; } });
  assert.strictEqual(result, value);
  assert.strictEqual(ran, false);
}
assert.strictEqual(decode(jsArg(42)), '42');
assert.strictEqual(decode(jsArg(true)), 'true');
assert.strictEqual(decode(jsArg(null)), 'null');
assert.strictEqual(decode(jsArg(undefined)), 'null');

console.log('output encoding: all assertions passed');
