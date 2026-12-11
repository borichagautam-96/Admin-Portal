/**
 * Glass layer behaviours (pairs with css/glass.css). Plain JS, no libraries:
 * the portal's CSP only allows same-origin scripts and runs on-premise.
 *
 *  1. Springs      - real damped-spring curves (as Framer Motion uses) turned
 *                    into CSS linear() easings and published as CSS variables.
 *  2. Slide pill   - ONE engine that glides + stretches a highlight between the
 *                    active items of the sidebar, tab bars and segmented toggles.
 *                    Re-binds itself when a view re-renders its markup.
 *  3. Aurora/orb   - animated backdrop and a light that trails the pointer.
 *
 * Under prefers-reduced-motion everything is placed instantly.
 */
(function () {
  'use strict';

  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var root = document.documentElement;

  /* ------------------------------------------------------------------ 1. Springs */
  /** Step response of a damped spring, sampled into a CSS linear() easing. */
  function spring(stiffness, damping, mass) {
    mass = mass || 1;
    var w0 = Math.sqrt(stiffness / mass);
    var zeta = damping / (2 * Math.sqrt(stiffness * mass));
    var wd = w0 * Math.sqrt(Math.max(0, 1 - zeta * zeta));
    function x(t) {
      if (zeta < 1) {
        return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + (zeta * w0 / wd) * Math.sin(wd * t));
      }
      return 1 - (1 + w0 * t) * Math.exp(-w0 * t);
    }
    var dt = 1 / 60, pts = [], settled = 0, t, v, end = 3;
    for (t = 0; t <= end; t += dt) {
      v = x(t);
      pts.push(v);
      settled = Math.abs(1 - v) < 0.002 ? settled + 1 : 0;
      if (settled > 6) break;
    }
    pts[pts.length - 1] = 1;
    // keep the string short: at most ~48 stops
    var step = Math.max(1, Math.ceil(pts.length / 48)), out = [];
    for (var i = 0; i < pts.length; i += step) out.push(pts[i].toFixed(3));
    if (out[out.length - 1] !== '1.000') out.push('1');
    return { easing: 'linear(' + out.join(', ') + ')', ms: Math.round(Math.min(end, pts.length * dt) * 1000) };
  }

  function publishSprings() {
    var ok = window.CSS && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 1)');
    if (!ok) return; // keep the cubic-bezier fallbacks from the stylesheet
    var defs = { soft: [170, 18], snappy: [420, 26], bouncy: [240, 14] };
    Object.keys(defs).forEach(function (name) {
      var s = spring(defs[name][0], defs[name][1]);
      root.style.setProperty('--spring-' + name, s.easing);
      root.style.setProperty('--spring-' + name + '-dur', s.ms + 'ms');
    });
  }

  /* ------------------------------------------------------------------ 2. Slide pill */
  var TARGETS = [
    { box: '.sidebar-nav',                item: '.nav-item',        active: '.active',    kind: 'nav',       hover: true },
    { box: '.um-tabs:not(.df-tabs)',      item: '.um-tab',          active: '.active',    kind: 'tab' },
    { box: '.fb-tabs',                    item: '.fb-tab',          active: '.is-active', kind: 'underline' },
    { box: '.calendar-view-toggle',       item: '.view-toggle-btn', active: '.active',    kind: 'seg' },
    // Dashboard Today / Tomorrow / This Week buttons: no wrapper class, so find it by its children
    { box: ':has(> #filterTomorrowBtn)',  item: '.btn',             active: '.active',    kind: 'seg', mark: 'glass-seg' },
    // Reports > Billing / Analytics tabs and the Day / Week buttons of the room availability sheet
    { box: '.an-tabs',                    item: '.btn',             active: '.active',    kind: 'seg', mark: 'glass-seg' },
    { box: '.avail-modes',                item: '.btn',             active: '.active',    kind: 'seg', mark: 'glass-seg' }
  ];

  var bound = new WeakMap();   // container -> controller
  var live = new Set();        // controllers currently in the document

  function Pill(cfg, box) {
    this.cfg = cfg;
    this.box = box;
    this.last = null;
    this.el = document.createElement('span');
    this.el.className = 'glass-pill glass-pill--' + cfg.kind;
    this.el.setAttribute('aria-hidden', 'true');
    if (cfg.mark) box.classList.add(cfg.mark);
    box.classList.add('has-pill');
    box.insertBefore(this.el, box.firstChild);
    this.pending = false;
    var self = this;
    if (window.ResizeObserver) {
      this.ro = new ResizeObserver(function () { self.schedule(false); });
      this.ro.observe(box);
    }
    if (cfg.hover) this.bindHover();
    if (cfg.kind === 'nav') this.bindEarlyGlide();
  }

  Pill.prototype.items = function () {
    var sel = this.cfg.item, out = [], kids = this.box.children;
    for (var i = 0; i < kids.length; i++) if (kids[i].matches(sel)) out.push(kids[i]);
    return out;
  };

  Pill.prototype.activeItem = function () {
    var list = this.items(), sel = this.cfg.active;
    for (var i = 0; i < list.length; i++) {
      if (list[i].matches(sel) && list[i].offsetParent !== null) return list[i];
    }
    return null;
  };

  Pill.prototype.schedule = function (animate) {
    var self = this;
    if (animate) this.wantAnim = true;
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(function () {
      self.pending = false;
      var a = self.wantAnim; self.wantAnim = false;
      self.sync(a);
    });
  };

  Pill.prototype.ensureAttached = function () {
    if (this.el.parentNode !== this.box) this.box.insertBefore(this.el, this.box.firstChild);
    if (!this.box.classList.contains('has-pill')) this.box.classList.add('has-pill');
  };

  /* A stylesheet animation on the pill outranks its inline transform (CSS
     animations beat normal author styles), so any animation that is not our
     own glide would freeze the highlight in the wrong place. Cancel those. */
  Pill.prototype.killForeignAnimations = function () {
    var self = this;
    [this.el, this.hoverEl].forEach(function (el) {
      if (!el || !el.getAnimations) return;
      el.getAnimations().forEach(function (anim) {
        if (anim !== self.anim) anim.cancel();
      });
    });
  };

  /* Easing for the two edges of the glass. The leading edge races (and overshoots a touch, like a spring); the
     trailing edge follows a beat later. The pill is the span between them, so it stretches while it travels and
     neither edge ever stops mid-way (two separately eased segments used to slow to a near-halt at the stretched
     midpoint, which read as the highlight sticking). */
  function easeOutBack(t) { var c = 1.15, u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; }
  function easeInOutCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function leadEase(t) { return easeOutBack(Math.min(1, t / 0.80)); }
  function trailEase(t) { return easeInOutCubic(Math.max(0, Math.min(1, (t - 0.12) / 0.88))); }

  Pill.prototype.sync = function (animate) {
    this.ensureAttached();
    this.killForeignAnimations();
    var a = this.activeItem();
    if (!a) { this.el.classList.remove('is-on'); this.last = null; return; }
    this.moveTo(a, animate);
  };

  // Glide to an item right now, before it is the active one (see bindEarlyGlide).
  Pill.prototype.glideTo = function (item) {
    this.ensureAttached();
    this.moveTo(item, true);
  };

  Pill.prototype.moveTo = function (a, animate) {
    var el = this.el;
    var to = { x: a.offsetLeft, y: a.offsetTop, w: a.offsetWidth, h: a.offsetHeight };
    var from = this.last;
    this.last = to;
    var same = from && from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h;
    if (same && el.classList.contains('is-on')) return;

    var set = function (r) {
      el.style.transform = 'translate(' + r.x + 'px,' + r.y + 'px)';
      el.style.width = r.w + 'px';
      el.style.height = r.h + 'px';
    };
    set(to);
    var firstShow = !el.classList.contains('is-on');
    if (!firstShow && from && animate && !reduce && el.animate) {
      // Move with transform only (translate + scale from the top-left corner). That runs on the compositor and never
      // re-lays-out the page, and it keeps running while the page is busy rendering the new section.
      el.style.transformOrigin = '0 0';
      var frame = function (r) {
        return { transform: 'translate(' + r.x + 'px,' + r.y + 'px) scale(' + (to.w ? r.w / to.w : 1) + ',' + (to.h ? r.h / to.h : 1) + ')' };
      };
      var vertical = Math.abs(to.y - from.y) >= Math.abs(to.x - from.x);
      var sameRow = vertical ? true : Math.abs(to.y - from.y) < Math.min(to.h, from.h) / 2;
      var kf, duration, easing;
      if (sameRow) {
        var pos = vertical ? 'y' : 'x', size = vertical ? 'h' : 'w';
        var s0 = from[pos], e0 = s0 + from[size], s1 = to[pos], e1 = s1 + to[size];
        var dir = (s1 + e1) >= (s0 + e0) ? 1 : -1;
        var CAP = 3.2, N = 28;       // the stretched glass never spans more than about three items, however far it travels
        kf = [];
        for (var i = 0; i < N; i++) {
          var t = i / (N - 1), lead = leadEase(t), trail = trailEase(t), a0, a1;
          if (dir > 0) { a1 = e0 + (e1 - e0) * lead; a0 = s0 + (s1 - s0) * trail; }
          else { a0 = s0 + (s1 - s0) * lead; a1 = e0 + (e1 - e0) * trail; }
          if (a1 - a0 > CAP * to[size]) { if (dir > 0) a0 = a1 - CAP * to[size]; else a1 = a0 + CAP * to[size]; }
          if (a1 - a0 < 2) a1 = a0 + 2;
          kf.push(frame(vertical ? { x: to.x, y: a0, w: to.w, h: a1 - a0 } : { x: a0, y: to.y, w: a1 - a0, h: to.h }));
        }
        duration = 520; easing = 'linear';           // the shape is already in the frames
      } else {
        kf = [frame(from), frame(to)]; duration = 440; easing = 'cubic-bezier(0.22, 1, 0.36, 1)';
      }
      if (this.anim) this.anim.cancel();
      var self = this;
      var anim = this.anim = el.animate(kf, { duration: duration, easing: easing });
      el.classList.add('is-moving');           // CSS drops the live blur while it moves (cheaper to paint)
      el.classList.remove('is-landed');
      anim.onfinish = function () {
        el.classList.remove('is-moving');
        void el.offsetWidth;
        el.classList.add('is-landed');         // CSS: a glint sweeps across the glass as it settles
        clearTimeout(self.landTimer);
        self.landTimer = setTimeout(function () { el.classList.remove('is-landed'); }, 800);
      };
      anim.oncancel = function () { el.classList.remove('is-moving'); };
    }
    el.classList.add('is-on');
  };

  /* Start the glide the instant a sidebar item is clicked. The page's own work for the new section (rendering a form,
     fetching data) is one long task, and the highlight used to wait for it before it moved at all (~0.1 s of
     standing still). The click is held back for a single frame so the glide is committed to the compositor first,
     then replayed to the normal handlers; from there the glide keeps running while the page works. */
  Pill.prototype.bindEarlyGlide = function () {
    var self = this, box = this.box;
    box.addEventListener('click', function (e) {
      var it = e.target.closest && e.target.closest('.nav-item[data-view]');
      if (!it || it.parentNode !== box || it._glassReplay || reduce) return;
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      if (it.classList.contains('active') || it.offsetParent === null) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      self.glideTo(it);
      requestAnimationFrame(function () {
        setTimeout(function () {
          it._glassReplay = true;
          try { it.click(); } finally { it._glassReplay = false; }
          // if that click did not end up selecting this item, put the highlight back where it belongs
          setTimeout(function () { self.last = null; self.schedule(false); }, 900);
        }, 0);
      });
    }, true);
  };

  /* A softer second pill that follows the pointer over the sidebar items */
  Pill.prototype.bindHover = function () {
    var self = this, box = this.box;
    var h = document.createElement('span');
    h.className = 'glass-pill glass-pill--hover';
    h.setAttribute('aria-hidden', 'true');
    box.insertBefore(h, box.firstChild);
    function move(e) {
      var it = e.target.closest && e.target.closest('.nav-item');
      if (!it || it.parentNode !== box || it.offsetParent === null) return;
      if (h.parentNode !== box) box.insertBefore(h, box.firstChild);
      self.killForeignAnimations();
      var first = !h.classList.contains('is-on');
      if (first) { h.style.transition = 'none'; }
      h.style.transform = 'translate(' + it.offsetLeft + 'px,' + it.offsetTop + 'px)';
      h.style.width = it.offsetWidth + 'px';
      h.style.height = it.offsetHeight + 'px';
      if (first) { void h.offsetWidth; h.style.transition = ''; }
      h.classList.add('is-on');
    }
    box.addEventListener('pointerover', move);
    box.addEventListener('pointerleave', function () { h.classList.remove('is-on'); });
    this.hoverEl = h;
  };

  function scan() {
    bindKpiTilt();
    TARGETS.forEach(function (cfg) {
      var boxes;
      try { boxes = document.querySelectorAll(cfg.box); } catch (e) { return; }
      boxes.forEach(function (box) {
        var ctl = bound.get(box);
        if (!ctl) {
          ctl = new Pill(cfg, box);
          bound.set(box, ctl);
          live.add(ctl);
          ctl.schedule(false);
        } else {
          ctl.ensureAttached();
          live.add(ctl);
        }
      });
    });
    live.forEach(function (c) { if (!document.contains(c.box)) live.delete(c); });
    mountSwitches();
    enhanceSelects();
  }

  var scanQueued = false;
  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(function () { scanQueued = false; scan(); });
  }

  function controllerFor(node) {
    var hit = null;
    live.forEach(function (c) { if (!hit && c.box.contains(node)) hit = c; });
    return hit;
  }

  function observe() {
    new MutationObserver(function (records) {
      var rescan = false;
      for (var i = 0; i < records.length; i++) {
        var r = records[i], t = r.target;
        if (r.type === 'attributes') {
          if (t.nodeType !== 1 || t.classList.contains('glass-pill')) continue;
          if (t.id === 'loginView') rescan = true;
          var c = controllerFor(t);
          if (c) c.schedule(true);
        } else if (r.type === 'childList') {
          var onlyPill = true, n;
          for (n = 0; n < r.addedNodes.length; n++) {
            var a = r.addedNodes[n];
            if (!(a.nodeType === 1 && a.classList.contains('glass-pill'))) onlyPill = false;
          }
          for (n = 0; n < r.removedNodes.length; n++) {
            var d = r.removedNodes[n];
            if (!(d.nodeType === 1 && d.classList.contains('glass-pill'))) onlyPill = false;
          }
          if (!onlyPill) {
            rescan = true;
            var c2 = controllerFor(t);
            if (c2) c2.schedule(false);
          }
        }
      }
      if (rescan) queueScan();
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });
  }

  /* ------------------------------------------------------------------ 3. Aurora + orb */
  function mountBackdrop() {
    if (document.querySelector('.glass-aurora')) return;
    var aur = document.createElement('div');
    aur.className = 'glass-aurora';
    aur.setAttribute('aria-hidden', 'true');
    // four colour orbs, then a grid on top of them (kept after the orbs so the orbs stay children 1-4 for the CSS)
    aur.innerHTML = '<i></i><i></i><i></i><i></i><b class="glass-grid-wrap"><b class="glass-grid"></b><b class="glass-grid-lit"></b></b>';
    document.body.insertBefore(aur, document.body.firstChild);

    if (reduce || !window.matchMedia('(pointer: fine)').matches) return;
    var orb = document.createElement('div');
    orb.className = 'glass-orb';
    orb.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(orb, document.body.firstChild);

    var tx = 0, ty = 0, x = 0, y = 0, vx = 0, vy = 0, running = false;
    // depth: the orbs and the grid shift a little against the pointer, each by its own amount, so the page has layers
    var orbs = aur.querySelectorAll('i'), gridWrap = aur.querySelector('.glass-grid-wrap'), lit = aur.querySelector('.glass-grid-lit');
    var DEPTH = [22, -30, 36, -16], GRID_DEPTH = -7, PAD = 48;      // px at the far edge of the screen; the grid layer overhangs by PAD
    var nx = 0, ny = 0, px = 0, py = 0;                              // pointer offset from the centre, -1..1 (target / smoothed)
    // a spring toward the pointer: stiff enough to feel attached, soft enough to trail
    var K = 90, C = 16;
    var last = 0;
    function tick(now) {
      var dt = Math.min(0.032, (now - last) / 1000 || 0.016);
      last = now;
      vx += (K * (tx - x) - C * vx) * dt;
      vy += (K * (ty - y) - C * vy) * dt;
      x += vx * dt; y += vy * dt;
      px += (nx - px) * Math.min(1, dt * 3.2);
      py += (ny - py) * Math.min(1, dt * 3.2);
      orb.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)';
      for (var i = 0; i < orbs.length; i++) orbs[i].style.translate = (px * DEPTH[i]).toFixed(1) + 'px ' + (py * DEPTH[i]).toFixed(1) + 'px';
      var gx = px * GRID_DEPTH, gy = py * GRID_DEPTH;
      gridWrap.style.translate = gx.toFixed(1) + 'px ' + gy.toFixed(1) + 'px';
      // the spotlight uses the same trailing position as the glow, in the grid layer's own coordinates
      lit.style.setProperty('--sx', (x + PAD - gx).toFixed(0) + 'px');
      lit.style.setProperty('--sy', (y + PAD - gy).toFixed(0) + 'px');
      if (Math.abs(tx - x) + Math.abs(ty - y) + Math.abs(vx) + Math.abs(vy) + (Math.abs(nx - px) + Math.abs(ny - py)) * 40 > 0.4) requestAnimationFrame(tick);
      else running = false;
    }
    function wake() { if (!running) { running = true; last = performance.now(); requestAnimationFrame(tick); } }
    document.addEventListener('pointermove', function (e) {
      tx = e.clientX; ty = e.clientY;
      nx = (tx / Math.max(1, window.innerWidth) - 0.5) * 2;
      ny = (ty / Math.max(1, window.innerHeight) - 0.5) * 2;
      if (!orb.classList.contains('is-on')) { x = tx; y = ty; orb.classList.add('is-on'); lit.classList.add('is-on'); }
      wake();
    }, { passive: true });
    document.addEventListener('pointerleave', function () {
      orb.classList.remove('is-on'); lit.classList.remove('is-on');
      nx = 0; ny = 0; wake();                                        // the layers settle back to the middle
    });
  }


  /* ------------------------------------------------------------------ 4. Theme switch (light / dark-orange) */
  var THEME_KEY = 'glass_theme';
  function currentTheme() { return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; }

  function applyTheme(t) {
    root.setAttribute('data-theme', t);
    try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* private mode: still works for this visit */ }
    document.querySelectorAll('.theme-switch').forEach(function (b) {
      b.setAttribute('aria-checked', t === 'dark' ? 'true' : 'false');
    });
    live.forEach(function (c) { c.schedule(false); });
  }

  /* Swap the palette inside ONE transition-free frame. The old code faded
     background/box-shadow/color on every element at once (html.theme-fade *)
     while every "transition: all" component ALSO animated its recolor - two
     waves of parallel paint-heavy transitions, which is what made the theme
     switch laggy. html.theme-swap (glass.css) zeroes those transitions, so
     the swap is a single style recalculation; the smooth part is the
     composited reveal in setTheme below. */
  function swapInstantly(t) {
    root.classList.add('theme-swap');
    applyTheme(t);
    void root.offsetWidth; /* flush: recolor lands before the class drops */
    root.classList.remove('theme-swap');
  }

  /* Cheap decorative ripple for browsers without View Transitions: one
     composited transform/opacity circle, no per-element work. */
  function themeRipple(ox, oy, toTheme) {
    var x = ox == null ? window.innerWidth - 40 : ox;
    var y = oy == null ? 40 : oy;
    var el = document.createElement('div');
    el.className = 'theme-ripple' + (toTheme === 'light' ? ' to-light' : '');
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 780);
  }

  function setTheme(t, animate, ox, oy) {
    if (!animate || reduce || !document.startViewTransition) {
      swapInstantly(t);
      if (animate && !reduce) themeRipple(ox, oy, t);
      return;
    }
    themeRipple(ox, oy, t);              // a glow wave rides along with the circular reveal
    var x = ox == null ? window.innerWidth - 40 : ox;
    var y = oy == null ? 40 : oy;
    var r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    var vt = document.startViewTransition(function () { swapInstantly(t); });
    vt.ready.then(function () {
      document.documentElement.animate(
        { clipPath: [
            'circle(0px at ' + x + 'px ' + y + 'px)',
            'circle(' + Math.ceil(r) + 'px at ' + x + 'px ' + y + 'px)'
          ] },
        { duration: 780, easing: 'cubic-bezier(0.33, 0, 0.2, 1)', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(function () { /* view transition superseded: fine */ });
  }

  var SUN = '<svg class="ts-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON = '<svg class="ts-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

  function makeSwitch(extraClass) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-switch' + (extraClass ? ' ' + extraClass : '');
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-label', 'Dark mode');
    b.title = 'Light / dark mode';
    b.setAttribute('aria-checked', currentTheme() === 'dark' ? 'true' : 'false');
    b.innerHTML = '<span class="ts-thumb"></span>' + SUN + MOON;
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var rect = b.getBoundingClientRect();
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      // the switch's own animation (CSS: .theme-switch.is-flipping): stretch, turning icons, pulse ring
      b.style.setProperty('--ts-ring', next === 'dark' ? 'rgba(255, 122, 26, 0.85)' : 'rgba(70, 130, 255, 0.75)');
      b.classList.remove('is-flipping');
      void b.offsetWidth;                         // restart the animation if it is clicked again quickly
      b.classList.add('is-flipping');
      setTimeout(function () { b.classList.remove('is-flipping'); }, 900);
      setTheme(next, true, rect.left + rect.width / 2, rect.top + rect.height / 2);
    });
    return b;
  }

  function mountSwitches() {
    ['.navbar-right', '.hub-top-actions'].forEach(function (sel) {
      var host = document.querySelector(sel);
      if (host && !host.querySelector(':scope > .theme-switch')) host.insertBefore(makeSwitch(), host.firstChild);
    });
    // Sign-in screen has no header: float one in the corner while it is showing
    var lv = document.getElementById('loginView');
    // (mounted INSIDE #loginView: it has its own stacking context, so a body-level switch would sit underneath it)
    var floatSw = document.querySelector('.theme-switch--float');
    var loginShowing = lv && lv.children.length && getComputedStyle(lv).display !== 'none';
    if (loginShowing && (!floatSw || floatSw.parentNode !== lv)) {
      if (floatSw) floatSw.remove();
      lv.appendChild(makeSwitch('theme-switch--float'));
    } else if (!loginShowing && floatSw) floatSw.remove();
  }

  /* -------------------------------------------------- 3D tilt (pop-out cards) */
  /* One engine for every card surface in the app: KPI boxes, module-hub
     tiles, conference room cards, dashboard quick actions, device-form
     types, pantry items, meal cards, ODC packages, shop-round cards.
     Drives --tilt-x / --tilt-y; the CSS does the pop (lift, scale, depth).
     Binding is per element, so anything works in any container.
     (Section headers are deliberately NOT tilted: they stay static.) */
  var TILT_GROUPS = [
    ['.kpi-card, .hub-tile, .room-card-selector, .quick-action-card, .df-type-card, .pantry-item-card, .meal-card, .odc-package-card, .shop-round-card', 7, 9]
  ];

  function bindTiltGroup(sel, fxMax, fyMax) {
    document.querySelectorAll(sel).forEach(function (card) {
      if (card.__tiltBound) return;
      card.__tiltBound = true;
      card.addEventListener('pointermove', function (e) {
        var r = card.getBoundingClientRect();
        var px = (e.clientX - r.left) / r.width - 0.5;   // -0.5 .. 0.5
        var py = (e.clientY - r.top) / r.height - 0.5;
        card.style.setProperty('--tilt-x', (-py * fxMax).toFixed(2) + 'deg');
        card.style.setProperty('--tilt-y', (px * fyMax).toFixed(2) + 'deg');
        card.classList.add('is-3d');
      }, { passive: true });
      card.addEventListener('pointerleave', function () {
        card.classList.remove('is-3d');
        card.style.setProperty('--tilt-x', '0deg');
        card.style.setProperty('--tilt-y', '0deg');
      }, { passive: true });
    });
  }

  function bindKpiTilt() {
    if (reduce) return;
    TILT_GROUPS.forEach(function (g) { bindTiltGroup(g[0], g[1], g[2]); });
  }

  /* ------------------------------------------- Login screen: layered parallax */
  /* (removed - the login screen keeps its flat, calm presentation) */

  /* ------------------------------------------------- custom select dropdowns */
  /* Every <select> is rebuilt as a glass trigger + a floating option panel:
     the native OS popup (blue Windows menu) cannot be styled. The native
     select stays in the DOM as the hidden source of truth, so every existing
     .value read, change listener and form keeps working untouched. */
  var dds = [];          // live controllers
  var ddOpen = null;     // currently open controller
  var ddPanel = null;    // shared floating panel

  var CHEVRON = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var CHECK = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5 4.8 9 10 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function ensurePanel() {
    if (ddPanel) return ddPanel;
    ddPanel = document.createElement('div');
    ddPanel.className = 'lt-dd-panel';
    ddPanel.id = 'lt-dd-panel';
    ddPanel.setAttribute('role', 'listbox');
    ddPanel.addEventListener('click', function (e) {
      var el = e.target;
      while (el && el !== ddPanel && !el.classList.contains('lt-dd-option')) el = el.parentNode;
      if (!el || el === ddPanel || el.classList.contains('is-disabled')) return;
      if (ddOpen) ddOpen.pick(el.__value);
    });
    document.body.appendChild(ddPanel);
    return ddPanel;
  }

  function closeDD() {
    if (!ddOpen) return;
    ddOpen.wrap.classList.remove('is-open');
    ddOpen.trigger.setAttribute('aria-expanded', 'false');
    if (ddPanel) { ddPanel.classList.remove('open', 'flip'); ddPanel.style.visibility = ''; }
    ddOpen = null;
  }

  // widest option text -> trigger min-width (mimics how a native select sizes itself)
  function measureMinWidth(sel, template) {
    var meas = template.cloneNode(true);
    meas.style.cssText += ';position:absolute;visibility:hidden;left:-9999px;top:0;width:auto;min-width:0;';
    var lab = meas.querySelector('.lt-dd-label');
    var max = 0;
    for (var i = 0; i < sel.options.length; i++) {
      lab.textContent = sel.options[i].textContent.trim();
      if (meas.offsetWidth > max) max = meas.offsetWidth;
    }
    meas.remove();
    return max ? max + 'px' : '';
  }

  function makeDD(sel) {
    var wrap = document.createElement('span');
    wrap.className = 'lt-dd';

    var inline = sel.getAttribute('style') || '';
    var wm = inline.match(/(?:^|;)\s*width\s*:\s*([^;]+)/);
    var explicitW = wm ? wm[1].trim() : '';
    var autoWidth = explicitW === 'auto';             // "width: auto" means "as wide as the longest option", not full width
    if (autoWidth) explicitW = '';
    if (explicitW) wrap.style.width = explicitW;
    else if (sel.classList.contains('form-select') && !autoWidth) wrap.style.width = '100%';

    // inline look (padding/font-size/...) moves to the trigger; layout props stay out
    var triggerStyles = inline.replace(/(?:^|;)\s*(?:width|height|min-width|max-width|display|position|top|left|right|bottom)\s*:[^;]*/g, '').replace(/^;+/, '');

    var trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'lt-dd-trigger';
    if (triggerStyles) trigger.setAttribute('style', triggerStyles);
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.innerHTML = '<span class="lt-dd-label"></span><span class="lt-dd-chevron">' + CHEVRON + '</span>';

    sel.classList.add('lt-dd-native');
    sel.removeAttribute('style');
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    wrap.insertBefore(trigger, sel);

    var ctl = {
      sel: sel, wrap: wrap, trigger: trigger,
      label: trigger.querySelector('.lt-dd-label'),
      items: [], focusIdx: 0
    };

    if (!explicitW && !sel.classList.contains('form-select')) {
      var mw = measureMinWidth(sel, trigger);
      if (mw) trigger.style.minWidth = mw;
    } else if (autoWidth) {
      // an auto-width filter sizes itself to its longest option (measured on screen, because a detached copy has no width)
      var probe = trigger.cloneNode(true);
      probe.style.cssText += ';position:absolute;visibility:hidden;left:-9999px;top:0;width:auto;min-width:0;';
      document.body.appendChild(probe);
      var plab = probe.querySelector('.lt-dd-label'), widest = 0;
      for (var oi = 0; oi < sel.options.length; oi++) {
        plab.textContent = sel.options[oi].textContent.trim();
        widest = Math.max(widest, probe.offsetWidth);
      }
      probe.remove();
      if (widest) trigger.style.minWidth = widest + 'px';
    }

    ctl.sync = function () {
      trigger.disabled = sel.disabled;
      var o = sel.options[sel.selectedIndex];
      var text = o ? o.textContent.trim() : '';
      ctl.label.textContent = text;
      trigger.setAttribute('aria-label', text || 'Select an option');
    };

    ctl.position = function () {
      var r = trigger.getBoundingClientRect();
      var vh = window.innerHeight, vw = window.innerWidth;
      var w = Math.max(r.width, 180);
      var maxH, top, bottom;
      var below = vh - r.bottom - 12;
      var above = r.top - 12;
      var want = Math.min(ddPanel.scrollHeight, 280);
      var flip = below < Math.min(want, 220) && above > below;
      if (!flip) { top = r.bottom + 6; maxH = Math.max(below, 140); }
      else { bottom = vh - r.top + 6; maxH = Math.max(above, 140); }
      var left = Math.min(Math.max(r.left, 8), vw - w - 8);
      ddPanel.classList.toggle('flip', !!flip);
      ddPanel.style.top = top != null ? top + 'px' : 'auto';
      ddPanel.style.bottom = bottom != null ? bottom + 'px' : 'auto';
      ddPanel.style.left = left + 'px';
      ddPanel.style.width = w + 'px';
      ddPanel.style.maxHeight = maxH + 'px';
    };

    ctl.open = function () {
      if (ddOpen === ctl) { closeDD(); return; }
      closeDD();
      if (trigger.disabled) return;
      ctl.sync();
      var panel = ensurePanel();
      panel.innerHTML = '';
      ctl.items = [];
      var idx = sel.selectedIndex;
      for (var i = 0; i < sel.options.length; i++) {
        var o = sel.options[i];
        var el = document.createElement('div');
        el.className = 'lt-dd-option' + (o.disabled ? ' is-disabled' : '') + (i === idx ? ' is-selected' : '');
        el.setAttribute('role', 'option');
        el.setAttribute('aria-selected', i === idx ? 'true' : 'false');
        el.__value = o.value;
        el.__ctl = ctl;
        var lab = document.createElement('span');
        lab.className = 'lt-dd-optlabel';
        lab.textContent = o.textContent.trim();
        var chk = document.createElement('span');
        chk.className = 'lt-dd-check';
        chk.innerHTML = CHECK;
        el.appendChild(lab); el.appendChild(chk);
        panel.appendChild(el);
        ctl.items.push(el);
      }
      ctl.focusIdx = idx >= 0 ? idx : ctl.firstEnabled();
      if (ctl.items[ctl.focusIdx]) ctl.items[ctl.focusIdx].classList.add('is-focused');
      panel.classList.remove('open', 'flip');
      panel.style.visibility = 'hidden';
      ctl.position();
      panel.style.visibility = '';
      void panel.offsetWidth; // flush so the open transition always plays
      panel.classList.add('open');
      wrap.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      trigger.setAttribute('aria-controls', 'lt-dd-panel');
      var f = ctl.items[ctl.focusIdx];
      if (f && f.scrollIntoView) { try { f.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
      ddOpen = ctl;
    };

    ctl.firstEnabled = function () {
      for (var i = 0; i < sel.options.length; i++) if (!sel.options[i].disabled) return i;
      return sel.selectedIndex;
    };

    ctl.move = function (dir) {
      var n = ctl.items.length, i = ctl.focusIdx;
      for (var step = 0; step < n; step++) {
        i += dir;
        if (i < 0 || i >= n) return;
        if (!ctl.items[i].classList.contains('is-disabled')) break;
      }
      if (i === ctl.focusIdx) return;
      if (ctl.items[ctl.focusIdx]) ctl.items[ctl.focusIdx].classList.remove('is-focused');
      ctl.focusIdx = i;
      var el = ctl.items[i];
      el.classList.add('is-focused');
      try { el.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    };

    ctl.pick = function (value) {
      var changed = sel.value !== value;
      if (changed) {
        sel.value = value;
        try { sel.dispatchEvent(new Event('change', { bubbles: true })); }
        catch (e) { var ev = document.createEvent('Event'); ev.initEvent('change', true, false); sel.dispatchEvent(ev); }
      }
      closeDD();
      try { trigger.focus(); } catch (e) {}
    };

    trigger.addEventListener('click', function () { ctl.open(); });
    trigger.addEventListener('keydown', function (e) {
      var k = e.key;
      if (k === 'Escape') { if (ddOpen) { closeDD(); e.preventDefault(); } return; }
      if (ddOpen !== ctl) {
        if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') { e.preventDefault(); ctl.open(); }
        return;
      }
      if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); ctl.move(k === 'ArrowDown' ? 1 : -1); }
      else if (k === 'Enter') {
        e.preventDefault();
        var el = ctl.items[ctl.focusIdx];
        if (el && !el.classList.contains('is-disabled')) ctl.pick(el.__value);
      }
      else if (k === 'Tab') closeDD();
    });
    sel.addEventListener('change', function () { ctl.sync(); });

    dds.push(ctl);
    ctl.sync();
  }

  function enhanceSelects() {
    var sels = document.querySelectorAll('select');
    for (var i = 0; i < sels.length; i++) {
      var sel = sels[i];
      if (sel.__ltdd) continue;
      sel.__ltdd = true;
      if (sel.closest('.lt-dd')) continue;   // our own hidden native select
      try { makeDD(sel); } catch (e) { sel.__ltdd = false; }
    }
    for (var j = dds.length - 1; j >= 0; j--) {
      if (!document.contains(dds[j].sel)) { dds.splice(j, 1); continue; }
      dds[j].sync();
    }
    if (ddOpen && !document.contains(ddOpen.trigger)) closeDD();
  }

  function bindDDGlobals() {
    document.addEventListener('pointerdown', function (e) {
      if (!ddOpen) return;
      if (ddOpen.trigger.contains(e.target) || (ddPanel && ddPanel.contains(e.target))) return;
      closeDD();
    }, true);
    document.addEventListener('keydown', function (e) {          // Escape anywhere closes
      if (ddOpen && e.key === 'Escape') { closeDD(); }
    });
    // Scrolling closed the list. The listener hears EVERY scroll on the page, including the list's own: scrolling the options
    // with the wheel or the arrow keys (scrollIntoView) shut the dropdown the moment it moved. Now the list's own scrolling is
    // ignored, and when something behind it scrolls the list follows its trigger; it closes only once the trigger is out of sight.
    window.addEventListener('scroll', function (e) {
      if (!ddOpen) return;
      var t = e.target;
      if (ddPanel && t && t.nodeType === 1 && (t === ddPanel || ddPanel.contains(t))) return;
      var r = ddOpen.trigger.getBoundingClientRect();
      var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      var inView = r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
      var topEl = inView ? document.elementFromPoint(cx, cy) : null;
      if (topEl && (topEl === ddOpen.trigger || ddOpen.trigger.contains(topEl))) ddOpen.position();
      else closeDD();
    }, true);
    window.addEventListener('resize', function () { if (ddOpen) closeDD(); });
  }

  /* ------------------------------------------------------------------ boot */
  function start() {
    publishSprings();
    mountBackdrop();
    scan();
    observe();
    bindKpiTilt();
    bindDDGlobals();
    window.addEventListener('resize', function () { live.forEach(function (c) { c.schedule(false); }); });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () { live.forEach(function (c) { c.schedule(false); }); });
    }
    // sidebar collapse resizes its items over a transition; re-measure when it ends
    var side = document.getElementById('appSidebar');
    if (side) side.addEventListener('transitionend', function (e) {
      if (e.propertyName === 'width') live.forEach(function (c) { c.schedule(false); });
    });
  }

  window.GlassUI = { spring: spring, rescan: scan, setTheme: setTheme };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
