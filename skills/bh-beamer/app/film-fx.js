// Quiet effects per kind of film: snow, warm light, golden sparkle. At most 24 moving parts and never across a face.
window.BHFilmFx = (function () {
  'use strict';
  var F = window.BHFilmFrames; var W = F.W; var H = F.H;
  var KEY = 'bh-film-fx';
  var on = true;
  try { on = localStorage.getItem(KEY) !== 'off'; } catch (e) { /* without storage the effects stay on */ }
  var seed = 7;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }

  function hits(zones, x, y, pad) {
    return zones.some(function (z) { return x > z.x0 - pad && x < z.x1 + pad && (y === null || (y > z.y0 - pad && y < z.y1 + pad)); });
  }
  // Looks for a free spot; a part that finds none is left out. y null means the whole column must be free.
  function spot(zones, column, pad) {
    for (var i = 0; i < 12; i++) {
      var x = rnd() * W; var y = column ? null : rnd() * H;
      if (!hits(zones, x, y, pad)) return { x: x, y: y };
    }
    return null;
  }
  function part(layer, box, cls, x, y, size) {
    var e = F.el('i', cls, box);
    e.style.left = Math.round(x) + 'px'; e.style.top = Math.round(y) + 'px'; e.style.width = e.style.height = Math.round(size) + 'px';
    return e;
  }
  function snow(layer, box) {
    for (var i = 0; i < 24; i++) {
      var p = spot(layer.zones, true, 50); if (!p) continue;
      var size = 5 + rnd() * 9; var ms = 9000 + rnd() * 8000; var drift = (rnd() - 0.5) * 60;
      var e = part(layer, box, 'fx-flake', p.x, -30, size); e.style.opacity = (0.45 + rnd() * 0.45).toFixed(2);
      F.animate(layer.motion, e, [{ transform: 'translate(0, 0)' }, { transform: 'translate(' + drift + 'px, ' + (H + 60) + 'px)' }], ms, { iterations: Infinity, delay: -rnd() * ms, easing: 'linear' });
    }
  }
  // The warm light sits in an upper corner without faces; if both have some, it stays off.
  function glow(layer, box) {
    var free = function (x0) { return !layer.zones.some(function (z) { return z.x0 < x0 + 620 && z.x1 > x0 && z.y0 < 400; }); };
    var left = free(0); if (!left && !free(W - 620)) return;
    var e = F.el('b', 'fx-sun' + (left ? '' : ' right'), box);
    F.animate(layer.motion, e, [{ opacity: 0.55, transform: 'scale(1)' }, { opacity: 0.9, transform: 'scale(1.12)' }], 5200, { iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' });
  }
  function lights(layer, box) {
    glow(layer, box);
    for (var i = 0; i < 14; i++) {
      var size = 30 + rnd() * 90; var p = spot(layer.zones, false, size / 2 + 30); if (!p) continue;
      var e = part(layer, box, 'fx-dot', p.x - size / 2, p.y - size / 2, size); var ms = 6000 + rnd() * 5000;
      F.animate(layer.motion, e, [{ opacity: 0.1, transform: 'translateY(14px)' }, { opacity: 0.75, transform: 'translateY(-26px)' }], ms, { iterations: Infinity, direction: 'alternate', delay: -rnd() * ms, easing: 'ease-in-out' });
    }
  }
  function sparkle(layer, box) {
    for (var i = 0; i < 24; i++) {
      var size = 10 + rnd() * 22; var p = spot(layer.zones, false, 40); if (!p) continue;
      var e = part(layer, box, 'fx-spark', p.x - size / 2, p.y - size / 2, size); var ms = 2600 + rnd() * 2800;
      F.animate(layer.motion, e, [{ opacity: 0, transform: 'scale(.3)' }, { opacity: 0.95, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.3)' }], ms, { iterations: Infinity, delay: -rnd() * ms, easing: 'ease-in-out' });
    }
  }
  var KINDS = { ski: snow, summer: lights, christmas: sparkle };
  // Cards and collages stay plain: too many faces to steer clear of. So does a picture whose faces have no outline.
  function add(layer, kind) {
    var make = KINDS[kind];
    if (!on || !make || layer.blind || layer.type === 'pair' || layer.type === 'trio' || layer.type === 'collage') return;
    var box = F.el('div', 'fx', layer.el); layer.fx = box;
    make(layer, box);
  }
  function toggle() {
    on = !on;
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (e) { /* then it applies until the app restarts */ }
    return on;
  }
  return { add: add, toggle: toggle, has: function (kind) { return !!KINDS[kind]; }, isOn: function () { return on; } };
})();
