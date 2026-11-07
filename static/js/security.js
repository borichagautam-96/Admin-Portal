/**
 * Output encoding helpers. Every value that came from a user (or from the
 * server) must pass through one of these before it is placed in markup.
 *
 *   esc(v)     text or quoted attribute value:   <b>${esc(name)}</b>   value="${esc(x)}"
 *   jsArg(v)   an argument inside an inline handler: data-onclick="fn(${jsArg(id)})"
 *              (a JSON literal, then HTML-encoded, so it cannot leave the string)
 */
(function () {
  const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
  window.esc = function (value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"'`]/g, (c) => MAP[c]);
  };
  window.jsArg = function (value) {
    // JSON.stringify yields a valid JS literal; U+2028/2029 and "</" are neutralised too
    const json = JSON.stringify(value === undefined ? null : value)
      .replace(/\u2028/g, '\u2028').replace(/\u2029/g, '\u2029').replace(/</g, '\u003c');
    return window.esc(json);
  };
})();
