/**
 * Declarative event handlers (replaces inline onclick="..." attributes).
 *
 * The Content-Security-Policy forbids inline script, so markup carries
 * data-onclick / data-onchange / data-oninput / data-onsubmit / data-onkeydown /
 * data-onkeyup attributes instead, and this file runs them. It does NOT use
 * eval or new Function: the attribute text is parsed by a small parser that
 * understands only what the interface needs (calls like Component.method(args),
 * literals, `this.value`, `event.preventDefault()`, `if (...) ...;` and `{ ... }`)
 * and every call is checked against an allow-list. Anything else is refused,
 * so even markup that slipped past output encoding cannot run arbitrary code.
 */
(function () {
  'use strict';

  const EVENTS = ['click', 'change', 'input', 'submit', 'keydown', 'keyup'];
  const BLOCKED_PROPS = new Set(['constructor', '__proto__', 'prototype', '__defineGetter__', '__defineSetter__',
    '__lookupGetter__', '__lookupSetter__', 'innerHTML', 'outerHTML', 'srcdoc']);
  const GLOBAL_FUNCTIONS = { parseInt, parseFloat, unescape, Number, String };
  const WINDOW_ALLOWED = new Set(['open', 'location', 'toggleAppSidebar', 'signOutWithMotion', 'playSidebarIntro']);
  const WINDOW_CALLS = new Set(['open', 'toggleAppSidebar', 'signOutWithMotion', 'playSidebarIntro']);
  const ELEMENT_CALLS = new Set(['click', 'focus', 'blur', 'select', 'reset', 'scrollIntoView']);
  const EVENT_CALLS = new Set(['preventDefault', 'stopPropagation', 'stopImmediatePropagation']);

  /* ------------------------------------------------------------------ tokenizer */
  const PUNCT3 = ['===', '!=='];
  const PUNCT2 = ['&&', '||', '==', '!=', '<=', '>=', '?.'];
  const PUNCT1 = '(){}[],;:.?!<>-';

  function tokenize(src) {
    const tokens = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (/[0-9]/.test(c)) {
        let j = i + 1;
        while (j < src.length && /[0-9.]/.test(src[j])) j++;
        tokens.push({ t: 'num', v: parseFloat(src.slice(i, j)) });
        i = j;
        continue;
      }
      if (c === "'" || c === '"') {
        let j = i + 1, out = '';
        while (j < src.length && src[j] !== c) {
          if (src[j] === '\\') {
            const n = src[j + 1];
            if (n === 'u' && /^[0-9a-fA-F]{4}$/.test(src.slice(j + 2, j + 6))) {
              out += String.fromCharCode(parseInt(src.slice(j + 2, j + 6), 16));
              j += 6;
              continue;
            }
            out += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'r' ? '\r' : n === 'b' ? '\b' : n === 'f' ? '\f' : n;
            j += 2;
          } else {
            out += src[j++];
          }
        }
        if (j >= src.length) throw new Error('Unterminated string');
        tokens.push({ t: 'str', v: out });
        i = j + 1;
        continue;
      }
      if (/[A-Za-z_$]/.test(c)) {
        let j = i + 1;
        while (j < src.length && /[\w$]/.test(src[j])) j++;
        tokens.push({ t: 'id', v: src.slice(i, j) });
        i = j;
        continue;
      }
      const three = src.slice(i, i + 3), two = src.slice(i, i + 2);
      if (PUNCT3.includes(three)) { tokens.push({ t: 'p', v: three }); i += 3; continue; }
      if (PUNCT2.includes(two)) {
        // "?." followed by a digit is a ternary and a number, not optional chaining
        if (two === '?.' && /[0-9]/.test(src[i + 2] || '')) { tokens.push({ t: 'p', v: '?' }); i += 1; continue; }
        tokens.push({ t: 'p', v: two }); i += 2; continue;
      }
      if (PUNCT1.includes(c)) { tokens.push({ t: 'p', v: c }); i++; continue; }
      throw new Error('Unexpected character ' + c);
    }
    return tokens;
  }

  /* ------------------------------------------------------------------ parser (builds an AST) */
  function parse(src) {
    const tokens = tokenize(src);
    let pos = 0;
    const peek = () => tokens[pos];
    const isP = (v) => peek() && peek().t === 'p' && peek().v === v;
    const isId = (v) => peek() && peek().t === 'id' && peek().v === v;
    const next = () => tokens[pos++];
    const expectP = (v) => { if (!isP(v)) throw new Error('Expected ' + v); pos++; };

    function parseProgram() {
      const body = [];
      while (pos < tokens.length) body.push(parseStatement());
      return { k: 'block', body };
    }
    function parseStatement() {
      if (isP(';')) { pos++; return { k: 'empty' }; }
      if (isP('{')) {
        pos++;
        const body = [];
        while (!isP('}')) { if (pos >= tokens.length) throw new Error('Unclosed block'); body.push(parseStatement()); }
        pos++;
        return { k: 'block', body };
      }
      if (isId('if')) {
        pos++;
        expectP('(');
        const test = parseExpr();
        expectP(')');
        const then = parseStatement();
        let otherwise = null;
        if (isId('else')) { pos++; otherwise = parseStatement(); }
        return { k: 'if', test, then, otherwise };
      }
      const expr = parseExpr();
      if (isP(';')) pos++;
      return { k: 'expr', expr };
    }
    function parseExpr() {
      const test = parseOr();
      if (isP('?')) {
        pos++;
        const a = parseExpr();
        expectP(':');
        const b = parseExpr();
        return { k: 'cond', test, a, b };
      }
      return test;
    }
    function parseOr() {
      let left = parseAnd();
      while (isP('||')) { pos++; left = { k: 'or', l: left, r: parseAnd() }; }
      return left;
    }
    function parseAnd() {
      let left = parseEquality();
      while (isP('&&')) { pos++; left = { k: 'and', l: left, r: parseEquality() }; }
      return left;
    }
    function parseEquality() {
      let left = parseRelational();
      while (isP('==') || isP('===') || isP('!=') || isP('!==')) {
        const op = next().v;
        left = { k: 'bin', op, l: left, r: parseRelational() };
      }
      return left;
    }
    function parseRelational() {
      let left = parseUnary();
      while (isP('<') || isP('>') || isP('<=') || isP('>=')) {
        const op = next().v;
        left = { k: 'bin', op, l: left, r: parseUnary() };
      }
      return left;
    }
    function parseUnary() {
      if (isP('!')) { pos++; return { k: 'not', arg: parseUnary() }; }
      if (isP('-')) { pos++; return { k: 'neg', arg: parseUnary() }; }
      return parsePostfix();
    }
    function parseArgs() {
      const args = [];
      if (isP(')')) { pos++; return args; }
      for (;;) {
        args.push(parseExpr());
        if (isP(',')) { pos++; continue; }
        expectP(')');
        return args;
      }
    }
    function parsePostfix() {
      let node = parsePrimary();
      for (;;) {
        if (isP('.')) {
          pos++;
          const name = next();
          if (!name || name.t !== 'id') throw new Error('Expected property name');
          node = { k: 'member', obj: node, prop: name.v, optional: false };
        } else if (isP('?.')) {
          pos++;
          if (isP('(')) { pos++; node = { k: 'call', callee: node, args: parseArgs(), optional: true }; continue; }
          const name = next();
          if (!name || name.t !== 'id') throw new Error('Expected property name');
          node = { k: 'member', obj: node, prop: name.v, optional: true };
        } else if (isP('(')) {
          pos++;
          node = { k: 'call', callee: node, args: parseArgs(), optional: false };
        } else {
          return node;
        }
      }
    }
    function parsePrimary() {
      const tok = next();
      if (!tok) throw new Error('Unexpected end');
      if (tok.t === 'num' || tok.t === 'str') return { k: 'lit', v: tok.v };
      if (tok.t === 'id') {
        if (tok.v === 'true') return { k: 'lit', v: true };
        if (tok.v === 'false') return { k: 'lit', v: false };
        if (tok.v === 'null') return { k: 'lit', v: null };
        if (tok.v === 'undefined') return { k: 'lit', v: undefined };
        return { k: 'id', name: tok.v };
      }
      if (tok.v === '(') { const e = parseExpr(); expectP(')'); return e; }
      if (tok.v === '[') {
        const items = [];
        while (!isP(']')) {
          items.push(parseExpr());
          if (isP(',')) pos++; else break;
        }
        expectP(']');
        return { k: 'arr', items };
      }
      if (tok.v === '{') {
        const props = [];
        while (!isP('}')) {
          const key = next();
          if (!key || (key.t !== 'id' && key.t !== 'str' && key.t !== 'num')) throw new Error('Bad object key');
          expectP(':');
          props.push([String(key.v), parseExpr()]);
          if (isP(',')) pos++; else break;
        }
        expectP('}');
        return { k: 'obj', props };
      }
      throw new Error('Unexpected token ' + tok.v);
    }
    return parseProgram();
  }

  /* ------------------------------------------------------------------ evaluator */
  const isComponentName = (n) => /^[A-Z]\w*Component$/.test(n);

  function resolveRoot(name, ctx) {
    if (name === 'this') return ctx.el;
    if (name === 'event') return ctx.event;
    if (name === 'window') return window;
    if (name === 'document') return document;
    if (name === 'State' || name === 'API') return window[name];
    if (isComponentName(name)) return window[name];
    if (Object.prototype.hasOwnProperty.call(GLOBAL_FUNCTIONS, name)) return GLOBAL_FUNCTIONS[name];
    throw new Error('Blocked identifier ' + name);
  }

  function readProp(obj, prop) {
    if (BLOCKED_PROPS.has(prop)) throw new Error('Blocked property ' + prop);
    if (obj === window && !WINDOW_ALLOWED.has(prop) && !isComponentName(prop)) throw new Error('Blocked window property ' + prop);
    if (obj === document && prop !== 'getElementById') throw new Error('Blocked document property ' + prop);
    if (obj === window.location && prop !== 'reload') throw new Error('Blocked location property ' + prop);
    return obj[prop];
  }

  function allowedCall(obj, prop, fn) {
    if (typeof fn !== 'function') return false;
    if (BLOCKED_PROPS.has(prop)) return false;
    if (obj === window) return WINDOW_CALLS.has(prop) || false;
    if (obj === document) return prop === 'getElementById';
    if (obj === window.location) return prop === 'reload';
    if (obj instanceof Event) return EVENT_CALLS.has(prop);
    if (obj instanceof Element) return ELEMENT_CALLS.has(prop);
    // the application's own objects: State, API and the *Component modules
    return obj === window.State || obj === window.API || Object.keys(window).some((k) => isComponentName(k) && window[k] === obj);
  }

  function evalNode(n, ctx) {
    switch (n.k) {
      case 'lit': return n.v;
      case 'id': return resolveRoot(n.name, ctx);
      case 'member': {
        const base = evalNode(n.obj, ctx);
        if (base === undefined || base === null) { if (n.optional) return undefined; throw new Error('Cannot read ' + n.prop); }
        return readProp(base, n.prop);
      }
      case 'call': {
        if (n.callee.k === 'id') {                      // parseInt(...), unescape(...)
          if (!Object.prototype.hasOwnProperty.call(GLOBAL_FUNCTIONS, n.callee.name)) throw new Error('Blocked function ' + n.callee.name);
          return GLOBAL_FUNCTIONS[n.callee.name].apply(null, n.args.map((a) => evalNode(a, ctx)));
        }
        if (n.callee.k !== 'member') throw new Error('Unsupported call');
        const obj = evalNode(n.callee.obj, ctx);
        if (obj === undefined || obj === null) { if (n.callee.optional || n.optional) return undefined; throw new Error('Cannot call on null'); }
        const fn = obj[n.callee.prop];
        if ((fn === undefined || fn === null) && (n.optional || n.callee.optional)) return undefined;
        if (!allowedCall(obj, n.callee.prop, fn)) throw new Error('Blocked call ' + n.callee.prop);
        return fn.apply(obj, n.args.map((a) => evalNode(a, ctx)));
      }
      case 'not': return !evalNode(n.arg, ctx);
      case 'neg': return -evalNode(n.arg, ctx);
      case 'or': return evalNode(n.l, ctx) || evalNode(n.r, ctx);
      case 'and': return evalNode(n.l, ctx) && evalNode(n.r, ctx);
      case 'cond': return evalNode(n.test, ctx) ? evalNode(n.a, ctx) : evalNode(n.b, ctx);
      case 'bin': {
        const l = evalNode(n.l, ctx), r = evalNode(n.r, ctx);
        switch (n.op) {
          case '==': return l == r;   // eslint-disable-line eqeqeq
          case '!=': return l != r;   // eslint-disable-line eqeqeq
          case '===': return l === r;
          case '!==': return l !== r;
          case '<': return l < r;
          case '>': return l > r;
          case '<=': return l <= r;
          case '>=': return l >= r;
        }
        throw new Error('Bad operator');
      }
      case 'arr': return n.items.map((i) => evalNode(i, ctx));
      case 'obj': {
        const out = {};
        for (const [k, v] of n.props) { if (BLOCKED_PROPS.has(k)) throw new Error('Blocked key'); out[k] = evalNode(v, ctx); }
        return out;
      }
      case 'empty': return undefined;
      case 'expr': return evalNode(n.expr, ctx);
      case 'if':
        if (evalNode(n.test, ctx)) return evalNode(n.then, ctx);
        return n.otherwise ? evalNode(n.otherwise, ctx) : undefined;
      case 'block': { let last; for (const s of n.body) last = evalNode(s, ctx); return last; }
    }
    throw new Error('Unsupported syntax');
  }

  /* ------------------------------------------------------------------ dispatcher */
  const cache = new Map();
  function compile(src) {
    let ast = cache.get(src);
    if (!ast) {
      ast = parse(src);
      if (cache.size > 2000) cache.clear();
      cache.set(src, ast);
    }
    return ast;
  }

  function run(src, el, event) {
    try {
      evalNode(compile(src), { el, event });
    } catch (err) {
      console.error('Handler refused or failed:', src, err);
    }
  }

  // Walk from the clicked element up to the document, like a browser runs inline handlers.
  // event.stopPropagation() inside a handler ends the walk.
  function dispatch(type, event) {
    const attr = 'data-on' + type;
    let el = event.target instanceof Element ? event.target : (event.target && event.target.parentElement);
    let stopped = false;
    const realStop = event.stopPropagation.bind(event);
    event.stopPropagation = function () { stopped = true; realStop(); };
    while (el && el !== document) {
      if (el.hasAttribute && el.hasAttribute(attr)) {
        run(el.getAttribute(attr), el, event);
        if (stopped) break;
      }
      el = el.parentElement;
    }
  }

  EVENTS.forEach((type) => document.addEventListener(type, (event) => dispatch(type, event), false));

  window.Handlers = { parse, run };   // exposed for tests
})();
