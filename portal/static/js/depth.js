/**
 * Depth: the pointer-driven parts of the 3D effects that sit on top of glass.js.
 *
 *  1. Cards (KPI boxes, quick-action cards, module tiles): glass.js already tilts them; this adds where the light is
 *     (--gx / --gy, in %) and where the pointer is on the card (--px / --py, -1..1) so the CSS can draw a moving glare
 *     and slide the card's contents a little against the tilt.
 *
 * Only custom properties are written here; every visual is in css/depth.css. Nothing runs for people who ask for
 * reduced motion or have no fine pointer (touch), so those people see the calm static version.
 */
(function () {
  'use strict';

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine = window.matchMedia && window.matchMedia('(pointer: fine)').matches;
  if (reduce || !fine) return;

  var CARDS = '.kpi-card, .quick-action-card, .hub-tile';
  var hovered = null;       // the card currently carrying the light
  var pending = null;       // the latest pointer event, handled once per frame
  var frame = 0;

  function clearCard(card) {
    if (!card) return;
    card.style.removeProperty('--gx'); card.style.removeProperty('--gy');
    card.style.removeProperty('--px'); card.style.removeProperty('--py');
  }

  function onCards(e) {
    var card = e.target && e.target.closest ? e.target.closest(CARDS) : null;
    if (hovered && hovered !== card) clearCard(hovered);
    hovered = card;
    if (!card) return;
    var r = card.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    var fy = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    card.style.setProperty('--gx', (fx * 100).toFixed(1) + '%');
    card.style.setProperty('--gy', (fy * 100).toFixed(1) + '%');
    card.style.setProperty('--px', ((fx - 0.5) * 2).toFixed(3));
    card.style.setProperty('--py', ((fy - 0.5) * 2).toFixed(3));
  }

  function flush() {
    frame = 0;
    var e = pending;
    pending = null;
    if (!e) return;
    onCards(e);
  }

  document.addEventListener('pointermove', function (e) {
    pending = e;
    if (!frame) frame = requestAnimationFrame(flush);
  }, { passive: true });

  // the pointer left the window: put the light and the layers back at rest
  document.addEventListener('pointerleave', function () {
    clearCard(hovered); hovered = null;
  });
})();
