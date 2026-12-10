import path from 'node:path';
import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import {
  exportRowsToCsv,
  exportRowsToJson,
  formatBlobPreview,
  quoteSqlIdent,
  replaceDatabaseSafely,
  SAMPLE_DB_SQL,
} from '../../src/lib/sqliteUtils';

describe('SQLite engine and export utilities', () => {
  it('loads sql.js, creates sample schema, queries tables/views, and exports DB bytes', async () => {
    const wasmPath = path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
    const SQL = await initSqlJs({ locateFile: () => wasmPath });
    const db = new SQL.Database();
    try {
      db.run(SAMPLE_DB_SQL);

      const master = db.exec(
        `SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name`,
      );
      const names = master[0].values.map((r) => `${r[0]}:${r[1]}`);
      expect(names).toContain('table:projects');
      expect(names).toContain('table:tasks');
      expect(names).toContain('view:open_tasks');
      expect(names).toContain('index:idx_tasks_project');
      expect(names).toContain('trigger:trg_task_insert');

      const openTasks = db.exec('SELECT project, title FROM open_tasks');
      expect(openTasks[0].values.length).toBeGreaterThanOrEqual(2);

      // Trigger populated audit_log
      const auditCount = db.exec('SELECT COUNT(*) FROM audit_log');
      expect(Number(auditCount[0].values[0][0])).toBe(6);

      // Export and reload binary DB
      const exported = db.export();
      expect(exported.length).toBeGreaterThan(1024);
      const reopened = new SQL.Database(exported);
      const count = reopened.exec('SELECT COUNT(*) FROM projects');
      expect(Number(count[0].values[0][0])).toBe(3);
      reopened.close();
    } finally {
      db.close();
    }
  });

  it('escapes CSV fields, NULLs, BLOBs, and exports clean JSON', () => {
    const cols = ['id', 'note', 'raw'];
    const rows = [
      [1, 'hello, "world"\nline2', new Uint8Array([0xde, 0xad, 0xbe, 0xef])],
      [2, null, null],
    ];

    const csv = exportRowsToCsv(cols, rows);
    expect(csv).toBe('id,note,raw\r\n1,"hello, ""world""\nline2",0xdeadbeef\r\n2,,');

    const json = JSON.parse(exportRowsToJson(cols, rows));
    expect(json).toEqual([
      { id: 1, note: 'hello, "world"\nline2', raw: '0xdeadbeef' },
      { id: 2, note: null, raw: null },
    ]);

    expect(formatBlobPreview(new Uint8Array([0x0a, 0xff]))).toBe('0x0aff (2 B)');
    expect(quoteSqlIdent('my"table')).toBe('"my""table"');
  });

  it('preserves existing open database when loading an invalid non-SQLite buffer', async () => {
    const wasmPath = path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
    const SQL = await initSqlJs({ locateFile: () => wasmPath });
    const existingDb = new SQL.Database();
    existingDb.run('CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT); INSERT INTO items VALUES (1, "kept");');

    const garbage = new TextEncoder().encode('this is definitely not a sqlite database file');
    try {
      expect(() =>
        replaceDatabaseSafely(
          existingDb,
          () => new SQL.Database(garbage),
          (candidate) => candidate.exec('SELECT name FROM sqlite_master'),
        ),
      ).toThrow();

      // Existing database must remain open and intact
      const res = existingDb.exec('SELECT label FROM items WHERE id = 1');
      expect(res[0].values[0][0]).toBe('kept');
    } finally {
      existingDb.close();
    }
  });

  it('runs pure-JS sql-asm-memory-growth fallback with WebAssembly undefined', async () => {
    const originalWasm = globalThis.WebAssembly;
    try {
      Reflect.deleteProperty(globalThis, 'WebAssembly');
      expect(typeof globalThis.WebAssembly).toBe('undefined');

      const mod = (await import('sql.js/dist/sql-asm-memory-growth.js')) as unknown as {
        default?: typeof initSqlJs;
      };
      const initAsmSql =
        typeof mod.default === 'function'
          ? mod.default
          : (mod as unknown as typeof initSqlJs);
      const SQL = await initAsmSql();
      const db = new SQL.Database();
      try {
        db.run(SAMPLE_DB_SQL);
        const res = db.exec("SELECT name FROM projects WHERE status = 'active' ORDER BY id");
        expect(res[0].values).toEqual([['rbmj-tools'], ['offline-vault']]);

        const bytes = db.export();
        expect(bytes.length).toBeGreaterThan(1024);
      } finally {
        db.close();
      }
    } finally {
      Object.defineProperty(globalThis, 'WebAssembly', {
        value: originalWasm,
        writable: true,
        configurable: true,
      });
    }
  });
});
