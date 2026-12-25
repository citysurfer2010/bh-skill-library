const { guarded } = require('../../lib/remote.js');
const { playPhotos, findShow } = require('../../lib/screen.js');
module.exports = { name: 'play_photos', description: 'Starts a picture show with fitting music on the Beamer (id from photoshows_list). Pictures run in the order they were taken; the remote control goes back and forth.',
  inputSchema: { type: 'object', required: ['show'], properties: { show: { type: 'string', description: 'Id of the picture show from photoshows_list' }, with_music: { type: 'boolean', description: 'false plays it silently, default true' } } },
  handler: guarded(async ({ show, with_music: withMusic = true }) => {
    const s = await findShow(String(show));
    await playPhotos({ show: s.id, title: s.label, ...(withMusic && s.music?.url ? { musicUrl: s.music.url, music: s.music.label } : {}) });
    return `${s.label} (${s.when}) laeuft auf dem Beamer.`;
  }) };
