'use strict';
/** Music that fits a show. Web radios with little talk; the Beamer plays the address itself. */
const antenne = (name) => `https://stream.antenne.de/${name}/stream/mp3`;
const klassik = (name) => `https://stream.klassikradio.de/${name}/mp3-192/`;
const MUSIC = {
  piano: { label: 'Klavier', url: klassik('piano') },
  apresski: { label: 'Après-Ski', url: antenne('apres-ski') },
  chillout: { label: 'Chillout', url: antenne('chillout') },
  christmas: { label: 'Weihnachten', url: klassik('christmas') },
  relax: { label: 'Entspannt', url: antenne('relax') },
  lovesongs: { label: 'Lovesongs', url: antenne('lovesongs') },
  none: { label: 'Ohne Musik', url: '' },
};
const has = (id) => Object.hasOwn(MUSIC, id);
const of = (id) => { const key = has(id) ? id : 'none'; return { id: key, ...MUSIC[key] }; };
const names = () => Object.keys(MUSIC);
const choices = () => names().map((id) => ({ id, label: MUSIC[id].label }));

module.exports = { has, of, names, choices };
