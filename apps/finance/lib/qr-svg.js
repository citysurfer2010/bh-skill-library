'use strict';
/** A QR code as SVG, error correction M as EPC069-12 asks. Dark modules on white, also in the dark theme (scanners need it). */
const qrcode = require('qrcode-generator');

function svg(text, label = 'QR-Code') {
  const q = qrcode(0, 'M');
  q.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  q.addData(text, 'Byte');
  q.make();
  const n = q.getModuleCount(); const m = 4; const size = n + 2 * m;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${label.replace(/[<>&"]/g, '')}"><rect width="${size}" height="${size}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
}

module.exports = { svg };
