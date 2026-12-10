/// <reference lib="webworker" />
import type { Database, SqlJsStatic } from 'sql.js';
import {
  quoteSqlIdent,
  replaceDatabaseSafely,
  SAMPLE_DB_SQL,
  type SchemaObject,
  type SqlCellValue,
  type TableColumnInfo,
} from '../lib/sqliteUtils';
import { isWebAssemblyAvailable } from '../lib/wasmSupport';

export type SqliteEngineKind = 'wasm' | 'pure-js';
export type SqliteFallbackReason = 'wasm-disabled' | 'wasm-init-failed' | null;

export type WorkerPayload =
  | { type: 'loadBuffer'; buffer: ArrayBuffer; preferPureJs?: boolean }
  | { type: 'loadSample'; preferPureJs?: boolean }
  | { type: 'getSchema' }
  | {
      type: 'getTablePage';
      table: string;
      page: number;
      pageSize: number;
      sortCol?: string | null;
      sortDir?: 'ASC' | 'DESC';
      filter?: string;
    }
  | { type: 'getTableAllRows'; table: string }
  | { type: 'getTableSchema'; table: string }
  | { type: 'execQuery'; sql: string }
  | { type: 'exportDb' };

export type WorkerRequest = WorkerPayload & { id: number };

export type WorkerResponse =
  | { id: number; ok: true; data: unknown }
  | { id: number; ok: false; error: string };

interface SqlRuntime {
  SQL: SqlJsStatic;
  engine: SqliteEngineKind;
  fallbackReason: SqliteFallbackReason;
}

let sqlPromise: Promise<SqlRuntime> | null = null;
let db: Database | null = null;

async function initWasmSql(): Promise<SqlJsStatic> {
  const [{ default: initSqlJs }, { default: sqlWasmUrl }] = await Promise.all([
    import('sql.js'),
    import('sql.js/dist/sql-wasm.wasm?url'),
  ]);
  return initSqlJs({
    locateFile: () => sqlWasmUrl,
  });
}

type InitSqlJsFn = (config?: { locateFile?: (file: string, prefix?: string) => string }) => Promise<SqlJsStatic>;

async function initPureJsSql(): Promise<SqlJsStatic> {
  const mod = (await import('sql.js/dist/sql-asm-memory-growth.js')) as unknown as {
    default?: InitSqlJsFn;
  } & Partial<InitSqlJsFn>;
  const initAsmSqlJs: InitSqlJsFn | undefined =
    typeof mod.default === 'function'
      ? mod.default
      : typeof mod === 'function'
        ? (mod as unknown as InitSqlJsFn)
        : undefined;
  if (!initAsmSqlJs) {
    throw new Error('Failed to load pure-JS sql.js fallback module.');
  }
  return initAsmSqlJs();
}

function getSql(preferPureJs = false): Promise<SqlRuntime> {
  if (!sqlPromise) {
    sqlPromise = (async (): Promise<SqlRuntime> => {
      const canUseWasm = !preferPureJs && isWebAssemblyAvailable();
      if (canUseWasm) {
        try {
          const SQL = await initWasmSql();
          return { SQL, engine: 'wasm', fallbackReason: null };
        } catch {
          // Fall back cleanly to pure-JS sql-asm.js if WASM init fails at runtime
          const SQL = await initPureJsSql();
          return { SQL, engine: 'pure-js', fallbackReason: 'wasm-init-failed' };
        }
      }
      const SQL = await initPureJsSql();
      return { SQL, engine: 'pure-js', fallbackReason: 'wasm-disabled' };
    })().catch((err) => {
      sqlPromise = null;
      throw err;
    });
  }
  return sqlPromise;
}

function requireDb(): Database {
  if (!db) {
    throw new Error('No database is currently loaded.');
  }
  return db;
}

function readSchema(database: Database): SchemaObject[] {
  const res = database.exec(
    `SELECT type, name, tbl_name, sql FROM sqlite_master
     WHERE name NOT LIKE 'sqlite_%'
     ORDER BY CASE type WHEN 'table' THEN 1 WHEN 'view' THEN 2 WHEN 'index' THEN 3 ELSE 4 END, name ASC`,
  );
  if (res.length === 0) return [];
  const objects: SchemaObject[] = res[0].values.map((row) => ({
    type: String(row[0]) as SchemaObject['type'],
    name: String(row[1]),
    tblName: String(row[2]),
    sql: row[3] ? String(row[3]) : '',
  }));

  for (const obj of objects) {
    if (obj.type === 'table' || obj.type === 'view') {
      try {
        const countRes = database.exec(`SELECT COUNT(*) FROM ${quoteSqlIdent(obj.name)}`);
        obj.rowCount = Number(countRes[0]?.values[0]?.[0] ?? 0);
      } catch {
        obj.rowCount = undefined;
      }
    }
  }
  return objects;
}

function getTableColumns(database: Database, table: string): TableColumnInfo[] {
  const res = database.exec(`PRAGMA table_info(${quoteSqlIdent(table)})`);
  if (res.length === 0) return [];
  return res[0].values.map((row) => ({
    cid: Number(row[0]),
    name: String(row[1]),
    type: String(row[2] ?? ''),
    notnull: Number(row[3] ?? 0),
    dflt_value: row[4] === null || row[4] === undefined ? null : String(row[4]),
    pk: Number(row[5] ?? 0),
  }));
}

function handleTablePage(
  database: Database,
  req: Extract<WorkerRequest, { type: 'getTablePage' }>,
) {
  const qTable = quoteSqlIdent(req.table);
  const colsInfo = getTableColumns(database, req.table);
  const colNames = colsInfo.map((c) => c.name);

  let whereClause = '';
  const params: string[] = [];
  const trimmedFilter = req.filter?.trim() ?? '';
  if (trimmedFilter && colNames.length > 0) {
    const likes = colNames.map((c) => `CAST(${quoteSqlIdent(c)} AS TEXT) LIKE ?`);
    whereClause = ` WHERE ${likes.join(' OR ')}`;
    const pattern = `%${trimmedFilter}%`;
    for (let i = 0; i < colNames.length; i++) {
      params.push(pattern);
    }
  }

  let orderClause = '';
  if (req.sortCol && colNames.includes(req.sortCol)) {
    const dir = req.sortDir === 'DESC' ? 'DESC' : 'ASC';
    orderClause = ` ORDER BY ${quoteSqlIdent(req.sortCol)} ${dir}`;
  }

  const countStmt = database.prepare(`SELECT COUNT(*) AS cnt FROM ${qTable}${whereClause}`);
  let totalRows = 0;
  try {
    if (params.length > 0) countStmt.bind(params);
    if (countStmt.step()) {
      totalRows = Number(countStmt.get()[0] ?? 0);
    }
  } finally {
    countStmt.free();
  }

  const offset = Math.max(0, req.page) * req.pageSize;
  const dataStmt = database.prepare(
    `SELECT * FROM ${qTable}${whereClause}${orderClause} LIMIT ? OFFSET ?`,
  );
  const rows: SqlCellValue[][] = [];
  let columns: string[] = colNames;
  try {
    dataStmt.bind([...params, req.pageSize, offset]);
    columns = dataStmt.getColumnNames();
    while (dataStmt.step()) {
      rows.push(dataStmt.get() as SqlCellValue[]);
    }
  } finally {
    dataStmt.free();
  }

  return { columns, rows, totalRows };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    let data: unknown;
    switch (req.type) {
      case 'loadBuffer': {
        const { SQL, engine, fallbackReason } = await getSql(req.preferPureJs);
        const bytes = new Uint8Array(req.buffer);
        const swapped = replaceDatabaseSafely(
          db,
          () => new SQL.Database(bytes),
          (candidate) => readSchema(candidate),
        );
        db = swapped.db;
        data = { schema: swapped.meta, engine, fallbackReason };
        break;
      }
      case 'loadSample': {
        const { SQL, engine, fallbackReason } = await getSql(req.preferPureJs);
        if (db) db.close();
        db = new SQL.Database();
        db.run(SAMPLE_DB_SQL);
        data = { schema: readSchema(db), engine, fallbackReason };
        break;
      }
      case 'getSchema': {
        data = { schema: readSchema(requireDb()) };
        break;
      }
      case 'getTablePage': {
        data = handleTablePage(requireDb(), req);
        break;
      }
      case 'getTableAllRows': {
        const database = requireDb();
        const res = database.exec(`SELECT * FROM ${quoteSqlIdent(req.table)}`);
        data =
          res.length > 0
            ? { columns: res[0].columns, rows: res[0].values }
            : { columns: getTableColumns(database, req.table).map((c) => c.name), rows: [] };
        break;
      }
      case 'getTableSchema': {
        const database = requireDb();
        const columns = getTableColumns(database, req.table);
        const ddlRes = database.exec(
          `SELECT sql FROM sqlite_master WHERE name = '${req.table.replace(/'/g, "''")}'`,
        );
        const createSql = ddlRes[0]?.values[0]?.[0] ? String(ddlRes[0].values[0][0]) : '';
        data = { columns, createSql };
        break;
      }
      case 'execQuery': {
        const database = requireDb();
        const started = performance.now();
        const results = database.exec(req.sql);
        const durationMs = Math.round((performance.now() - started) * 100) / 100;
        const rowsModified = database.getRowsModified();
        const schema = readSchema(database);
        data = {
          results: results.map((r) => ({ columns: r.columns, rows: r.values })),
          durationMs,
          rowsModified,
          schema,
        };
        break;
      }
      case 'exportDb': {
        const bytes = requireDb().export();
        const response: WorkerResponse = { id: req.id, ok: true, data: bytes };
        self.postMessage(response, [bytes.buffer]);
        return;
      }
    }

    const response: WorkerResponse = { id: req.id, ok: true, data };
    self.postMessage(response);
  } catch (err) {
    const response: WorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
