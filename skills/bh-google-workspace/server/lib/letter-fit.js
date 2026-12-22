'use strict';
/**
 * Puts the sender line and the address of a letter where the window of LetterXpress wants them for registered mail:
 * sender 45 to 50 mm, code 50 to 67 mm (empty), address 67 to 90 mm (22.12.2026). Only the layout changes, never a word.
 */
const SENDER_TOP_MM = 45.4; const ADDRESS_TOP_MM = 68; const SENDER_HEIGHT_MM = 3.3;
const MARGIN_TOP_MM = 20; const ADDRESS_LINES = 6;
const MM = (mm) => ({ magnitude: Math.round(mm * 72 / 25.4 * 10) / 10, unit: 'PT' });
const ZERO = { magnitude: 0, unit: 'PT' };

const textOf = (el) => (el.paragraph?.elements || []).map((e) => e.textRun?.content || '').join('').trim();
const rangeOf = (el) => ({ startIndex: el.startIndex, endIndex: el.endIndex });

/** → { requests, problem } for the Doc as the Docs API returns it. */
function fitRequests(doc) {
  const blocks = (doc.body?.content || []).filter((el) => el.paragraph || el.table);
  const at = blocks.findIndex((el) => el.paragraph && textOf(el));
  const sender = blocks[at];
  if (!sender || !/ · /.test(textOf(sender))) return { problem: 'Das ist kein Brief mit Absenderzeile (Name · Straße · Ort) am Anfang.' };
  let next = at + 1;
  while (blocks[next]?.paragraph && !textOf(blocks[next])) next += 1; // empty lines between sender and address
  const cell = blocks[next]?.table?.tableRows?.[0]?.tableCells?.[0];
  const column = (cell ? cell.content : blocks.slice(next)).filter((el) => el.paragraph).slice(0, ADDRESS_LINES);
  const end = column.findIndex((el) => !textOf(el));
  const count = end < 0 ? column.length : end;
  if (count < 2) return { problem: 'Unter der Absenderzeile steht keine Anschrift.' };
  const gaps = blocks.slice(at + 1, next);
  const requests = [
    { updateDocumentStyle: { documentStyle: { marginTop: MM(MARGIN_TOP_MM), marginBottom: MM(20), marginLeft: MM(25), marginRight: MM(20), pageSize: { width: MM(210), height: MM(297) } }, fields: 'marginTop,marginBottom,marginLeft,marginRight,pageSize' } },
    { updateParagraphStyle: { range: rangeOf(sender), paragraphStyle: { spaceAbove: MM(SENDER_TOP_MM - MARGIN_TOP_MM), spaceBelow: MM(ADDRESS_TOP_MM - SENDER_TOP_MM - SENDER_HEIGHT_MM) }, fields: 'spaceAbove,spaceBelow' } },
  ];
  for (const el of column) {
    requests.push({ updateParagraphStyle: { range: rangeOf(el), paragraphStyle: { spaceAbove: ZERO, spaceBelow: ZERO, lineSpacing: count >= ADDRESS_LINES ? 88 : 100 }, fields: 'spaceAbove,spaceBelow,lineSpacing' } },
      { updateTextStyle: { range: rangeOf(el), textStyle: { fontSize: { magnitude: 10, unit: 'PT' } }, fields: 'fontSize' } });
  }
  for (const el of gaps.reverse()) requests.push({ deleteContentRange: { range: rangeOf(el) } }); // from the back, so the indexes stay right
  return { requests };
}

/** Reads the Doc and moves the address. → '' or what stands in the way. */
async function fit(gapi, documentId) {
  const url = `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`;
  const doc = await gapi.gapiJSON('GET', url);
  if (doc.status !== 200) return `Dokument nicht lesbar (${doc.status}).`;
  const { requests, problem } = fitRequests(doc.data);
  if (problem) return problem;
  const r = await gapi.gapiJSON('POST', `${url}:batchUpdate`, { requests });
  return r.status === 200 ? '' : `Die Lage ließ sich nicht setzen (${r.status}): ${JSON.stringify(r.data).slice(0, 200)}`;
}

module.exports = { fit, fitRequests };
