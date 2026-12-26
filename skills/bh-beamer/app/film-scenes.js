// Builds one scene of a film as its own layer: title, chapter, photo, pair, trio, collage, clip and end card.
window.BHFilmScenes = (function () {
  'use strict';
  var F = window.BHFilmFrames; var el = F.el; var W = F.W; var H = F.H;

  // The blurred copy of the same picture behind everything that does not fill the screen.
  function backdrop(layer, item) {
    if (!item || !item.bg) return el('div', 'fm-bg fm-plain', layer.el);
    var c = el('canvas', 'fm-bg', layer.el); c.width = 320; c.height = 180; c.getContext('2d').drawImage(item.bg, 0, 0);
    return c;
  }
  function picture(parent, cls, item) { var img = el('img', cls, parent); img.src = item.img.src; img.alt = ''; return img; }
  // A picture or a playing clip in a box of the screen. Under a clip its last picture already waits.
  function mediaNode(layer, parent, item, box) {
    var node;
    if (item.meta.type === 'clip') {
      node = el('div', 'fm-media', parent);
      var video = el('video', 'fm-fill', node); video.muted = !item.meta.sound; video.preload = 'auto'; video.setAttribute('playsinline', '');
      var last = item.still ? picture(node, 'fm-fill fm-still', item.still) : null;
      layer.videos.push({ node: video, still: last, url: item.url, meta: item.meta, k: item.k });
    } else node = picture(parent, 'fm-media', item);
    F.place(node, box);
    return node;
  }
  // Remembers where the faces are. Without their outline the effects stay off.
  function guard(layer, m, box, amount) {
    var z = F.zone(m, box, amount); if (!z) return;
    layer.zones.push(z); if (z.guess) layer.blind = true;
  }
  // Slow camera move towards the faces; every other scene pulls back instead.
  function camera(layer, node, m, box, amount) {
    var p = F.focusOf(m, box);
    node.style.transformOrigin = Math.round(p.x - box.x) + 'px ' + Math.round(p.y - box.y) + 'px';
    var near = 'scale(' + (1 + amount) + ')'; var far = 'scale(1.001)';
    F.animate(layer.motion, node, [{ transform: layer.out ? near : far }, { transform: layer.out ? far : near }], layer.ms + 1600, { easing: 'linear' });
  }
  function single(layer, item, eye) {
    var m = item.meta; var box = F.full(m, eye);
    var still = m.type !== 'clip';
    if (box.whole) backdrop(layer, item);
    var node = mediaNode(layer, layer.el, item, box);
    if (box.whole) node.className += ' fm-framed';
    if (still || m.live) camera(layer, node, m, box, box.whole ? 0.035 : F.MOVE);
    guard(layer, m, box, box.whole ? 0.035 : F.MOVE);
    return box;
  }
  function enter(layer, node, i, from) {
    F.animate(layer.entry, node, [{ opacity: 0, transform: from }, { opacity: 1, transform: node.style.transform || 'none' }], 1100, { delay: 150 + i * 260, easing: 'cubic-bezier(.2, .7, .2, 1)' });
  }
  // Words appear calmly, one line after the other.
  function words(layer, box, lines) {
    lines.forEach(function (l, i) {
      if (!l[1]) return;
      var e = el('div', l[0], box, l[1]);
      F.animate(layer.entry, e, [{ opacity: 0, transform: 'translateY(34px)' }, { opacity: 1, transform: 'none' }], 1300, { delay: 500 + i * 280, easing: 'cubic-bezier(.2, .7, .2, 1)' });
    });
  }
  // A portrait card on the right, the words beside it.
  function beside(layer, item) {
    backdrop(layer, item);
    var box = F.fit(item.meta, 940, 50, 920, 920); var node = mediaNode(layer, layer.el, item, box); node.className += ' fm-framed';
    camera(layer, node, item.meta, box, 0.035); guard(layer, item.meta, box, 0.035);
  }
  // Title and end card: words go where the faces are not; if they fit nowhere, the picture moves aside.
  function cover(layer, scene, items, film) {
    var end = scene.type === 'end'; var item = items[0]; var side = false; var high = false;
    var title = scene.text || (end ? 'Bis zum nächsten Mal' : film.title); var sub = scene.sub || film.subtitle;
    if (item) {
      var probe = F.full(item.meta, 0.36); var z = F.zone(item.meta, probe, F.MOVE);
      side = probe.whole && item.meta.w < item.meta.h * 1.25;
      if (z && !side) {
        if (z.guess) high = z.y > H * (end ? 0.42 : 0.55);
        else {
          // Each further line of a long title lets the words reach further into the picture.
          var more = title.length > 44 ? 230 : title.length > 26 ? 115 : 0;
          var under = Math.max(0, z.y1 - ((end ? 590 : 720) - more)); var over = Math.max(0, 370 + more - z.y0);
          high = over < under; side = Math.min(over, under) > 60;
        }
      }
      if (side) beside(layer, item); else single(layer, item, 0.36);
    } else el('div', 'fm-bg fm-plain', layer.el);
    if (item && !side) el('div', 'fm-scrim' + (end ? ' end' : '') + (high ? ' high' : ''), layer.el);
    var text = el('div', 'fm-words fm-cover' + (end ? ' final' : '') + (side || !item ? ' mid' : high ? ' high' : '') + (!item ? ' centre' : ''), layer.el);
    var rule = el('div', 'fm-rule', text);
    F.animate(layer.entry, rule, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], 1200, { delay: 300 });
    words(layer, text, [['fm-title' + (title.length > 18 ? ' long' : ''), title], ['fm-sub', sub]]);
  }
  // The year stands on its own beside the picture, never on top of it.
  function chapter(layer, scene, items) {
    var item = items[0];
    backdrop(layer, item);
    if (item) {
      var box = F.fit(item.meta, 800, 90, 1040, 900); var node = mediaNode(layer, layer.el, item, box); node.className += ' fm-framed';
      enter(layer, node, 0, 'translateX(90px)');
      guard(layer, item.meta, box, 0);
    }
    var text = el('div', 'fm-words fm-yearbox' + (item ? '' : ' centre'), layer.el);
    words(layer, text, [['fm-year' + (String(scene.text).length > 5 ? ' long' : ''), scene.text], ['fm-sub', scene.sub || scene.caption]]);
  }
  // A caption gets its own strip below the cards, so it never lies on a face.
  function row(layer, items, low) {
    backdrop(layer, items[0]);
    var n = items.length; var gap = n > 2 ? 36 : 48; var max = (W - 2 * 60 - (n - 1) * gap) / n;
    var boxes = items.map(function (it) { return F.fit(it.meta, 0, low ? 50 : 60, max, low ? H - 220 : H - 120); });
    var x = (W - boxes.reduce(function (s, b) { return s + b.w; }, 0) - (n - 1) * gap) / 2;
    boxes.forEach(function (box, i) {
      box.x = x; x += box.w + gap;
      var node = mediaNode(layer, layer.el, items[i], box); node.className += ' fm-framed';
      enter(layer, node, i, 'translateY(' + (i % 2 ? -90 : 90) + 'px)');
    });
  }
  // Prints with a white border, lying a little crooked. They never cover each other.
  var SPOTS = {
    3: [[50, 60, 1010, 960], [1080, 60, 780, 470], [1080, 550, 780, 470]],
    5: [[50, 50, 590, 470], [665, 70, 590, 460], [1280, 50, 590, 470], [270, 555, 670, 480], [980, 545, 670, 480]]
  };
  var TILT = [-2.4, 1.8, -1.2, 2.2, -1.8];
  function print(layer, item, inner, i) {
    var card = el('div', 'fm-print', layer.el);
    F.place(card, { x: inner.x - 16, y: inner.y - 16, w: inner.w + 32, h: inner.h + 32 });
    mediaNode(layer, card, item, { x: 16, y: 16, w: inner.w, h: inner.h });
    card.style.transform = 'rotate(' + TILT[i] + 'deg)';
    enter(layer, card, i, 'translateY(46px) scale(1.12) rotate(' + TILT[i] * 2.5 + 'deg)');
  }
  // Four prints stand in two rows, each row drawn together in the middle whatever the shapes are.
  function four(layer, list, low) {
    var boxes = list.map(function (it) { return F.fit(it.meta, 0, 0, 850, low ? 380 : 450); });
    var rows = [[0, 1], [2, 3]];
    var heights = rows.map(function (r) { return Math.max(boxes[r[0]].h, boxes[r[1]].h) + 32; });
    var y = ((low ? 930 : H) - heights[0] - heights[1] - 50) / 2;
    rows.forEach(function (r, n) {
      var x = (W - boxes[r[0]].w - boxes[r[1]].w - 64 - 56) / 2;
      r.forEach(function (i) {
        var b = boxes[i];
        print(layer, list[i], { x: x + 16, y: y + (heights[n] - b.h) / 2, w: b.w, h: b.h }, i);
        x += b.w + 32 + 56;
      });
      y += heights[n] + 50;
    });
  }
  function collage(layer, items, low) {
    backdrop(layer, items[0]);
    var k = low ? 0.84 : 1;
    var list = items.slice(0, 5); var spots = SPOTS[list.length];
    if (list.length === 4) { four(layer, list, low); return; }
    // With three prints the most upright picture gets the tall place on the left.
    if (list.length === 3) list.sort(function (a, b) { return a.meta.w / a.meta.h - b.meta.w / b.meta.h; });
    list.forEach(function (item, i) {
      var s = spots[i];
      print(layer, item, F.fit(item.meta, s[0] + 18, s[1] * k + 18, s[2] - 36, s[3] * k - 36), i);
    });
  }
  function caption(layer, scene, kind) {
    if (!scene.caption) return;
    var near = layer.zones.filter(function (z) { return z.x0 < 1100; });
    var high = near.some(function (z) { return z.y1 > H - 230; }) && !near.some(function (z) { return z.y0 < 200; });
    var box = el('div', 'fm-words fm-caption' + (high ? ' high' : '') + (kind === 'travel' ? ' fm-place' : '') + (scene.caption.length > 34 ? ' long' : ''), layer.el);
    el('div', 'fm-shade' + (high ? ' high' : ''), layer.el).appendChild(box);
    words(layer, box, [['fm-line', scene.caption]]);
  }

  // Returns the layer with its motions; items holds only the media that actually arrived.
  function build(scene, items, film, options) {
    // In pairs and collages a clip stands still as its last picture.
    if (items.length > 1) items = items.map(function (it) { return it.meta.type !== 'clip' ? it : it.still; }).filter(Boolean);
    var layer = { el: el('div', 'fm-scene fm-t-' + scene.type), motion: [], entry: [], videos: [], zones: [], ms: options.ms, out: options.index % 2 === 1, type: scene.type };
    if (scene.type === 'title' || scene.type === 'end') cover(layer, scene, items, film);
    else if (scene.type === 'chapter') chapter(layer, scene, items);
    else if (scene.type === 'collage' && items.length > 2) collage(layer, items, !!scene.caption);
    else if (items.length > 1) row(layer, items.slice(0, 3), !!scene.caption);
    else single(layer, items[0], 0.45);
    if (['title', 'end', 'chapter'].indexOf(scene.type) < 0) caption(layer, scene, film.kind);
    el('div', 'fm-vignette', layer.el);
    return layer;
  }
  return { build: build };
})();
