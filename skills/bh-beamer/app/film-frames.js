// Geometry of the film: where a picture sits so that no head is cut off. Also small helpers for elements and motion.
window.BHFilmFrames = (function () {
  'use strict';
  var W = 1920; var H = 1080; var MOVE = 0.08;
  var clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };
  function el(tag, cls, parent, text) {
    var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; if (parent) parent.appendChild(e); return e;
  }
  function place(e, box) {
    e.style.left = Math.round(box.x) + 'px'; e.style.top = Math.round(box.y) + 'px';
    e.style.width = Math.round(box.w) + 'px'; e.style.height = Math.round(box.h) + 'px';
  }
  // Fits a picture into a box without cropping.
  function fit(m, x, y, w, h) {
    var s = Math.min(w / m.w, h / m.h);
    return { x: x + (w - m.w * s) / 2, y: y + (h - m.h * s) / 2, w: m.w * s, h: m.h * s };
  }
  // Moves a cropped picture along one axis so that the outline of the faces (from a0 to a1), grown by the camera move
  // towards f, stays on the screen with a rim before and after it. Null if no position does that.
  function keep(pos, size, screen, a0, a1, f, before, after) {
    var edge = function (a) { return (f + (a - f) * (1 + MOVE)) * size; };
    var lo = Math.max(screen - size, before - edge(a0)); var hi = Math.min(0, screen - after - edge(a1));
    return lo > hi ? null : clamp(pos, lo, hi);
  }
  // Fills the screen if little gets lost and no face is cut; else the picture stays whole in front of its backdrop.
  // eye is the height (0..1) at which the faces should end up.
  function full(m, eye) {
    var whole = function () { var box = fit(m, 50, 40, W - 100, H - 80); box.whole = true; return box; };
    var ratio = m.w / m.h;
    if (ratio < 1.25 || ratio > 2.3) return whole();
    var s = Math.max(W / m.w, H / m.h); var w = m.w * s; var h = m.h * s;
    var f = m.focus || [0.5, 0.5]; var a = m.faces ? m.area : null;
    // Where the faces are is unknown: only a small crop from the height is safe.
    if (m.faces && !a && 1 - H / h > 0.1) return whole();
    var x = clamp(W / 2 - f[0] * w, W - w, 0); var y = clamp((m.faces ? eye : 0.5) * H - (m.faces ? f[1] : 0.5) * h, H - h, 0);
    if (a) {
      x = keep(x, w, W, a[0], a[0] + a[2], f[0], 40, 40); y = keep(y, h, H, a[1], a[1] + a[3], f[1], 80, 40);
      if (x === null || y === null) return whole();
    }
    return { x: x, y: y, w: w, h: h, whole: false };
  }
  function focusOf(m, box) { var f = m.focus || [0.5, 0.5]; return { x: box.x + f[0] * box.w, y: box.y + f[1] * box.h }; }
  // Where the faces are on screen, grown by the camera move. Without their outline it is only a guess from the middle.
  function zone(m, box, amount) {
    if (!m.faces) return null;
    var p = focusOf(m, box); var a = m.area; var k = 1 + amount;
    if (!a) return { x0: p.x - 300, x1: p.x + 300, y0: p.y - 200, y1: p.y + 200, guess: true, y: p.y };
    var grow = function (v, c) { return c + (v - c) * k; };
    return { x0: grow(box.x + a[0] * box.w, p.x), x1: grow(box.x + (a[0] + a[2]) * box.w, p.x), y0: grow(box.y + a[1] * box.h, p.y), y1: grow(box.y + (a[1] + a[3]) * box.h, p.y), y: p.y };
  }
  // A small, blurred and darkened copy serves as the backdrop, so nothing has to be blurred while it is shown.
  function backdrop(source, w, h, canvas) {
    var c = canvas || document.createElement('canvas'); c.width = 320; c.height = 180;
    var g = c.getContext('2d'); var s = Math.max(360 / w, 220 / h);
    g.filter = 'blur(9px) saturate(1.15)';
    g.drawImage(source, (320 - w * s) / 2, (180 - h * s) / 2, w * s, h * s);
    g.filter = 'none'; g.fillStyle = 'rgba(8, 10, 16, .5)'; g.fillRect(0, 0, 320, 180);
    return c;
  }
  // Every motion is kept in a list, so that pause holds all of them.
  function animate(list, e, frames, ms, opts) {
    var o = { duration: ms, fill: 'both', easing: 'cubic-bezier(.33, 0, .2, 1)' };
    Object.keys(opts || {}).forEach(function (k) { o[k] = opts[k]; });
    var a = e.animate(frames, o); list.push(a); return a;
  }
  return { el: el, place: place, fit: fit, full: full, focusOf: focusOf, zone: zone, animate: animate, backdrop: backdrop, clamp: clamp, W: W, H: H, MOVE: MOVE };
})();
