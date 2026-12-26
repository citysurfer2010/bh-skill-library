'use strict';
/**
 * Pure storyboard: title, chapters, photos, portrait pairs and trios, collages, every few scenes something moving, end.
 * `beats` counts beats of the music; without bpm it counts whole seconds.
 */
const { byTime, quality } = require('./film-select.js');
const { portrait, arrange, sections, CHAPTER_PICTURES, STILLS_PER_CLIP } = require('./film-layout.js');
const { collect, frame, focus } = require('./film-media.js');

const SECONDS = { title: 6, chapter: 3, photo: 4, pair: 5, trio: 5.5, collage: 6, live: 4, end: 7 };
const LIMIT = { single: { seconds: 180, scenes: 45 }, series: { seconds: 240, scenes: 55 } };
const MIN_SECONDS = 120; const END_TEXT = 'Bis zum nächsten Mal';
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];


function subtitle(show) {
  if (show.type !== 'event') return show.when || '';
  const [part] = show.parts; const place = part.when.includes(' · ') ? part.when.split(' · ')[0] : '';
  const month = MONTHS[Number(part.from.slice(5, 7)) - 1];
  const named = part.when.includes(month) || (place && !part.label.includes(month));
  return [named ? `${month} ${part.year}` : part.year, place].filter(Boolean).join(', ');
}

/** slow: still scenes stand longer, when the pictures arrive slowly. */
function beatsFor(scene, bpm, slow = 1) {
  const clip = scene.type === 'clip' ? scene.items[0] : null;
  const length = !clip ? SECONDS[scene.type] * slow : clip.live_of ? SECONDS.live : clip.meta.ms / 1000;
  if (!bpm) return Math.max(1, clip && !clip.live_of ? Math.floor(length) : Math.round(length));
  const pairs = (length * bpm) / 120; // half the number of beats, so that changes fall on every second beat
  return Math.max(1, clip && !clip.live_of ? Math.floor(pairs) : Math.round(pairs)) * 2;
}

const secondsOf = (scenes, bpm, slow) => scenes.reduce((n, s) => n + beatsFor(s, bpm, slow) * (bpm ? 60 / bpm : 1), 0);
const strength = (s) => Math.max(...s.items.map((p) => (s.type === 'clip' ? Math.min(p.meta.faces || 0, 4) + (p.meta.sound ? 1 : 0) + p.rank : p.quality)));
const still = (s) => !['title', 'chapter', 'end', 'clip'].includes(s.type);

/** In every chapter the strongest scenes with at least two pictures stay, however many years there are. */
function protect(list) {
  const kept = new Set(); let pictures = 0;
  for (const s of list.filter(still).sort((a, b) => strength(b) - strength(a))) {
    if (pictures >= CHAPTER_PICTURES) break;
    kept.add(s); pictures += s.items.length;
  }
  return kept;
}

/** The picture behind a chapter card: the chapter's best that the next scene does not show (again). */
function backdrop(photos, after, pool) {
  const next = new Set(after?.items.flatMap((x) => [x.path, x.live_of]));
  const usable = (list) => list.filter((p) => !next.has(p.path)).sort((a, b) => b.quality - a.quality);
  const own = usable(photos);
  return (own.length ? own : usable(pool)).slice(0, 1);
}

/** Shortens to the limits: weak clips while there are many of them, otherwise weak stills. */
function fit(scenes, kept, { seconds, count }, bpm, slow) {
  while (secondsOf(scenes, bpm, slow) > seconds || scenes.length > count) {
    const clips = scenes.filter((s) => s.type === 'clip'); const loose = scenes.filter((s) => still(s) && !kept.has(s));
    const from = clips.length && (clips.length * STILLS_PER_CLIP > scenes.filter(still).length || !loose.length) ? clips : loose;
    if (!from.length) break;
    scenes.splice(scenes.indexOf(from.reduce((a, s) => (strength(s) < strength(a) ? s : a))), 1);
  }
  return scenes;
}

/**
 * photos: chosen pictures, clips: videos with a prepared clip ({ meta, rank }). Returns { film, sources };
 * sources[k] says where medium k comes from and is never sent to the Beamer.
 */
function build({ show, photos, clips, music = null, slow = 1 }) {
  const bpm = music?.bpm || 0; const series = show.type !== 'event';
  const base = series ? LIMIT.series : LIMIT.single;
  // The music has to last until the end.
  const limit = { count: base.scenes, seconds: music?.duration_ms ? Math.min(base.seconds, Math.floor(music.duration_ms / 1000)) : base.seconds };
  const pool = photos.map((p) => ({ ...p, quality: p.quality ?? quality(p) })).sort(byTime);
  const wide = pool.filter((p) => !portrait(p)); const from = wide.length ? wide : pool;
  const best = (list, value) => list.reduce((a, p) => (!a || value(p) > value(a) ? p : a), null);
  const cover = best(from, (p) => p.quality);
  const group = best(from.filter((p) => p !== cover), (p) => p.faces.length * 10 + p.quality);
  const body = pool.filter((p) => p !== cover && p !== group);
  // Title and end stand still: their live videos stay out.
  const moving = clips.filter((c) => !c.live_of || (c.live_of !== cover?.path && c.live_of !== group?.path));
  const yearOf = (x) => String(x.taken || '').slice(0, 4) || String(show.parts[x.part]?.year || '');
  const parts = series ? sections(body, moving, yearOf) : [{ photos: body, clips: moving }];

  const assemble = (most) => {
    const scenes = []; const kept = new Set();
    for (const s of parts) {
      const list = arrange(s.photos, s.clips, most);
      if (s.text) { scenes.push({ type: 'chapter', text: s.text, items: [], photos: s.photos }); protect(list).forEach((x) => kept.add(x)); }
      scenes.push(...list);
    }
    if (cover) scenes.unshift({ type: 'title', text: show.label, sub: subtitle(show), items: [cover] });
    if (group) scenes.push({ type: 'end', text: END_TEXT, items: [group] });
    fit(scenes, kept, limit, bpm, slow);
    // Chosen only now: what follows a chapter card is known after the film was shortened.
    scenes.forEach((s, i) => { if (s.type === 'chapter') s.items = backdrop(s.photos, scenes[i + 1], pool); });
    return scenes;
  };
  // Many portraits shown three at a time make a short film: then fewer of them share a scene.
  let scenes = assemble(3);
  for (const most of [2, 1]) if (secondsOf(scenes, bpm, slow) < MIN_SECONDS && scenes.some((s) => s.type === 'pair' || s.type === 'trio')) scenes = assemble(most);

  const list = collect(); let section = '';
  const out = scenes.map((s) => {
    // In series and own shows the first picture of every event says where it was.
    const part = s.items[0] && show.parts[s.items[0].part]; const caption = series && part && !['title', 'chapter', 'end'].includes(s.type) && part !== section ? [part.label, part.when].filter((x, i) => x && (!i || !part.label.includes(x))).join(' · ') : '';
    if (caption) section = part;
    return { type: s.type, media: s.items.map((x) => (s.type === 'clip' ? list.clip(x) : list.photo(x))), ...(s.text ? { text: s.text } : {}), ...(s.sub ? { sub: s.sub } : {}), ...(caption ? { caption } : {}), beats: beatsFor(s, bpm, slow) };
  });
  const film = { show: show.id, title: show.label, subtitle: subtitle(show), kind: show.type === 'own' ? 'own' : show.kind, music, seconds: Math.round(secondsOf(scenes, bpm, slow)), scenes: out, media: list.media };
  return { film, sources: list.sources };
}

module.exports = { build, frame, focus, subtitle };
