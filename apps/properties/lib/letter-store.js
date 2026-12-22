'use strict';
/** Tables of the statement letter: own wording, the chosen attachments and the released letters, which never change. */
const FIXED = ['id', 'statement', 'revision', 'sha256', 'size', 'pages', 'content', 'released_by', 'released_at'];
const LETTER_SQL = `
CREATE TABLE IF NOT EXISTS letter_template (id INTEGER PRIMARY KEY CHECK (id = 1), texts TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS letter_attachment (id INTEGER PRIMARY KEY AUTOINCREMENT, statement INTEGER NOT NULL REFERENCES "utility_statement"(id), position INTEGER NOT NULL,
  document_ref TEXT NOT NULL, pages TEXT NOT NULL, label TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS utility_letter (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE, statement INTEGER NOT NULL REFERENCES "utility_statement"(id), revision INTEGER NOT NULL,
  sha256 TEXT NOT NULL, size INTEGER NOT NULL, pages INTEGER NOT NULL, content TEXT NOT NULL, released_by TEXT NOT NULL, released_at TEXT NOT NULL, shipment TEXT, handed_over_at TEXT, UNIQUE (statement, revision));
CREATE TRIGGER IF NOT EXISTS utility_letter_frozen BEFORE UPDATE ON utility_letter WHEN (OLD.number IS NOT NULL AND NEW.number IS NOT OLD.number) OR ${FIXED.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(' OR ')}
BEGIN SELECT RAISE(ABORT, 'FROZEN'); END;
CREATE TRIGGER IF NOT EXISTS utility_letter_kept BEFORE DELETE ON utility_letter BEGIN SELECT RAISE(ABORT, 'FROZEN'); END;
CREATE TRIGGER IF NOT EXISTS utility_letter_no_replace BEFORE INSERT ON utility_letter WHEN EXISTS (SELECT 1 FROM utility_letter l WHERE l.id = NEW.id OR l.number = NEW.number OR (l.statement = NEW.statement AND l.revision = NEW.revision))
BEGIN SELECT RAISE(ABORT, 'FROZEN'); END;`;

module.exports = { LETTER_SQL };
