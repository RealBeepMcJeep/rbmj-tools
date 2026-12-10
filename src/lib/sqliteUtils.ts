/**
 * Pure SQLite formatting, quoting, CSV/JSON export, and sample schema helpers.
 */

export type SqlCellValue = string | number | null | Uint8Array;

export interface SqlTableResult {
  columns: string[];
  rows: SqlCellValue[][];
}

export interface SchemaObject {
  type: 'table' | 'view' | 'index' | 'trigger';
  name: string;
  tblName: string;
  sql: string;
  rowCount?: number;
}

export interface TableColumnInfo {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

export function quoteSqlIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

export function formatBlobPreview(bytes: Uint8Array, maxPreviewBytes = 12): string {
  const slice = bytes.subarray(0, maxPreviewBytes);
  let hex = '0x';
  for (let i = 0; i < slice.length; i++) {
    hex += slice[i].toString(16).padStart(2, '0');
  }
  const suffix = bytes.length > maxPreviewBytes ? '…' : '';
  return `${hex}${suffix} (${bytes.length} B)`;
}

export function formatCellForText(val: SqlCellValue): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Uint8Array) {
    let hex = '0x';
    for (let i = 0; i < val.length; i++) {
      hex += val[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
  return String(val);
}

export function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function exportRowsToCsv(columns: string[], rows: SqlCellValue[][]): string {
  const lines: string[] = [];
  lines.push(columns.map(escapeCsvField).join(','));
  for (const row of rows) {
    lines.push(
      row
        .map((cell) => {
          if (cell === null || cell === undefined) return '';
          return escapeCsvField(formatCellForText(cell));
        })
        .join(','),
    );
  }
  return lines.join('\r\n');
}

export function exportRowsToJson(columns: string[], rows: SqlCellValue[][]): string {
  const records = rows.map((row) => {
    const obj: Record<string, string | number | null> = {};
    columns.forEach((col, idx) => {
      const val = row[idx];
      if (val === null || val === undefined) {
        obj[col] = null;
      } else if (val instanceof Uint8Array) {
        obj[col] = formatCellForText(val);
      } else {
        obj[col] = val;
      }
    });
    return obj;
  });
  return JSON.stringify(records, null, 2);
}

export interface CloseableDatabase {
  close(): void;
}

/**
 * Opens and validates a replacement SQLite database before closing the current one,
 * guaranteeing that an invalid/corrupted file never destroys the active session.
 */
export function replaceDatabaseSafely<TDb extends CloseableDatabase, TMeta>(
  currentDb: TDb | null,
  openNew: () => TDb,
  validate: (candidate: TDb) => TMeta,
): { db: TDb; meta: TMeta } {
  const nextDb = openNew();
  let meta: TMeta;
  try {
    meta = validate(nextDb);
  } catch (err) {
    nextDb.close();
    throw err;
  }
  if (currentDb) {
    currentDb.close();
  }
  return { db: nextDb, meta };
}

export const SAMPLE_DB_SQL = `
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  owner TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  title TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 2,
  done INTEGER NOT NULL DEFAULT 0,
  payload BLOB
);

CREATE INDEX idx_tasks_project ON tasks(project_id);

CREATE VIEW open_tasks AS
  SELECT t.id, p.name AS project, t.title, t.priority
  FROM tasks t
  JOIN projects p ON p.id = t.project_id
  WHERE t.done = 0
  ORDER BY t.priority ASC, t.id ASC;

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TRIGGER trg_task_insert AFTER INSERT ON tasks
BEGIN
  INSERT INTO audit_log(event, at) VALUES ('Inserted task: ' || NEW.title, datetime('now'));
END;

INSERT INTO projects (name, owner, status, created_at) VALUES
  ('rbmj-tools', 'rbmj', 'active', '2026-01-10'),
  ('offline-vault', 'alice', 'active', '2026-02-14'),
  ('field-notes', 'bob', 'archived', '2025-11-03');

INSERT INTO tasks (project_id, title, priority, done, payload) VALUES
  (1, 'Bundle ZXing WASM locally', 1, 1, X'5741534D0001'),
  (1, 'Add SQLite Worker explorer', 1, 1, X'53514C495445'),
  (1, 'Polish Mermaid diagram zoom', 2, 0, NULL),
  (2, 'Audit PBKDF2 iteration bounds', 1, 0, X'DEADBEEFCAFE'),
  (2, 'Verify zero plaintext on disk', 1, 1, NULL),
  (3, 'Archive 2025 scratch notes', 3, 1, NULL);
`;
