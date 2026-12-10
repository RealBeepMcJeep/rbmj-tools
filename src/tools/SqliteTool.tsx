import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { CopyButton } from '../components/CopyButton';
import { IconClose, IconDownload, ToolIcon } from '../components/Icons';
import { downloadText, triggerDownload } from '../lib/download';
import {
  exportRowsToCsv,
  exportRowsToJson,
  formatBlobPreview,
  formatCellForText,
  type SchemaObject,
  type SqlCellValue,
  type SqlTableResult,
  type TableColumnInfo,
} from '../lib/sqliteUtils';
import { isWebAssemblyAvailable } from '../lib/wasmSupport';
import type {
  SqliteEngineKind,
  SqliteFallbackReason,
  WorkerPayload,
  WorkerRequest,
  WorkerResponse,
} from './sqlite.worker';

const PAGE_SIZE = 100;

export default function SqliteTool() {
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(1);
  const pendingRef = useRef<
    Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>
  >(new Map());

  const [wasmAvailable] = useState<boolean>(() => isWebAssemblyAvailable());
  const [engineKind, setEngineKind] = useState<SqliteEngineKind | null>(() =>
    isWebAssemblyAvailable() ? null : 'pure-js',
  );
  const [fallbackReason, setFallbackReason] = useState<SqliteFallbackReason>(() =>
    isWebAssemblyAvailable() ? null : 'wasm-disabled',
  );
  const [dbName, setDbName] = useState<string | null>(null);
  const [schema, setSchema] = useState<SchemaObject[]>([]);
  const [selectedObject, setSelectedObject] = useState<string | null>(null);
  const [viewerTab, setViewerTab] = useState<'data' | 'schema'>('data');

  // Table pagination / sorting / filter
  const [tableData, setTableData] = useState<{
    columns: string[];
    rows: SqlCellValue[][];
    totalRows: number;
  } | null>(null);
  const [page, setPage] = useState(0);
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('ASC');
  const [filterText, setFilterText] = useState('');
  const [tableSchema, setTableSchema] = useState<{
    columns: TableColumnInfo[];
    createSql: string;
  } | null>(null);

  // Query console
  const [sqlInput, setSqlInput] = useState('SELECT * FROM open_tasks;');
  const [queryHistory, setQueryHistory] = useState<string[]>([]);
  const [queryResult, setQueryResult] = useState<{
    results: SqlTableResult[];
    durationMs: number;
    rowsModified: number;
  } | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  // Full cell modal
  const [inspectedCell, setInspectedCell] = useState<{ column: string; value: string } | null>(
    null,
  );

  const initWorker = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate();
    }
    for (const pending of pendingRef.current.values()) {
      pending.reject(new Error('SQLite worker was reset.'));
    }
    pendingRef.current.clear();

    const w = new Worker(new URL('./sqlite.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = pendingRef.current.get(msg.id);
      if (!entry) return;
      pendingRef.current.delete(msg.id);
      if (msg.ok) entry.resolve(msg.data);
      else entry.reject(new Error(msg.error));
    };
    w.onerror = (err) => {
      for (const pending of pendingRef.current.values()) {
        pending.reject(new Error(err.message || 'SQLite worker error'));
      }
      pendingRef.current.clear();
    };
    workerRef.current = w;
    return w;
  }, []);

  useEffect(() => {
    initWorker();
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [initWorker]);

  const sendWorker = useCallback(
    <T,>(payload: WorkerPayload, transfer?: Transferable[]): Promise<T> => {
      const worker = workerRef.current ?? initWorker();
      const id = reqIdRef.current++;
      return new Promise<T>((resolve, reject) => {
        pendingRef.current.set(id, {
          resolve: resolve as (v: unknown) => void,
          reject,
        });
        const msg = { ...payload, id } as WorkerRequest;
        if (transfer && transfer.length > 0) {
          worker.postMessage(msg, transfer);
        } else {
          worker.postMessage(msg);
        }
      });
    },
    [initWorker],
  );

  const loadTableView = useCallback(
    async (
      tableName: string,
      pageNum: number,
      sCol: string | null,
      sDir: 'ASC' | 'DESC',
      filter: string,
    ) => {
      try {
        const [pageRes, schemaRes] = await Promise.all([
          sendWorker<{ columns: string[]; rows: SqlCellValue[][]; totalRows: number }>({
            type: 'getTablePage',
            table: tableName,
            page: pageNum,
            pageSize: PAGE_SIZE,
            sortCol: sCol,
            sortDir: sDir,
            filter,
          }),
          sendWorker<{ columns: TableColumnInfo[]; createSql: string }>({
            type: 'getTableSchema',
            table: tableName,
          }),
        ]);
        setTableData(pageRes);
        setTableSchema(schemaRes);
      } catch (err) {
        setQueryError(err instanceof Error ? err.message : 'Failed to load table.');
      }
    },
    [sendWorker],
  );

  useEffect(() => {
    if (!selectedObject) return;
    const obj = schema.find((s) => s.name === selectedObject);
    if (obj && (obj.type === 'table' || obj.type === 'view')) {
      void loadTableView(selectedObject, page, sortCol, sortDir, filterText);
    } else if (obj) {
      setTableData(null);
      setTableSchema({ columns: [], createSql: obj.sql });
      setViewerTab('schema');
    }
  }, [selectedObject, page, sortCol, sortDir, filterText, schema, loadTableView]);

  const handleLoadSample = async () => {
    setBusy(true);
    setQueryError(null);
    setQueryResult(null);
    try {
      const res = await sendWorker<{
        schema: SchemaObject[];
        engine: SqliteEngineKind;
        fallbackReason: SqliteFallbackReason;
      }>({ type: 'loadSample', preferPureJs: !wasmAvailable });
      setEngineKind(res.engine);
      setFallbackReason(res.fallbackReason);
      setDbName('sample.sqlite');
      setSchema(res.schema);
      const firstTable = res.schema.find((o) => o.type === 'table')?.name ?? null;
      setSelectedObject(firstTable);
      setPage(0);
      setSortCol(null);
      setFilterText('');
      setViewerTab('data');
      setSqlInput('SELECT * FROM open_tasks;');
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : 'Failed to create sample database.');
    } finally {
      setBusy(false);
    }
  };

  const handleLoadFile = async (file: File) => {
    setBusy(true);
    setQueryError(null);
    setQueryResult(null);
    try {
      const buffer = await file.arrayBuffer();
      const res = await sendWorker<{
        schema: SchemaObject[];
        engine: SqliteEngineKind;
        fallbackReason: SqliteFallbackReason;
      }>({ type: 'loadBuffer', buffer, preferPureJs: !wasmAvailable }, [buffer]);
      setEngineKind(res.engine);
      setFallbackReason(res.fallbackReason);
      setDbName(file.name);
      setSchema(res.schema);
      const firstTable = res.schema.find((o) => o.type === 'table' || o.type === 'view')?.name ?? null;
      setSelectedObject(firstTable);
      setPage(0);
      setSortCol(null);
      setFilterText('');
      setViewerTab('data');
      if (firstTable) {
        setSqlInput(`SELECT * FROM "${firstTable.replace(/"/g, '""')}" LIMIT 50;`);
      }
    } catch (err) {
      setQueryError(
        err instanceof Error ? `Invalid SQLite file: ${err.message}` : 'Invalid SQLite file.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRunQuery = async () => {
    const trimmed = sqlInput.trim();
    if (!trimmed) return;
    setBusy(true);
    setQueryError(null);
    try {
      const res = await sendWorker<{
        results: SqlTableResult[];
        durationMs: number;
        rowsModified: number;
        schema: SchemaObject[];
      }>({ type: 'execQuery', sql: trimmed });
      setQueryResult({
        results: res.results,
        durationMs: res.durationMs,
        rowsModified: res.rowsModified,
      });
      setSchema(res.schema);
      setQueryHistory((prev) => [trimmed, ...prev.filter((q) => q !== trimmed)].slice(0, 15));
      if (selectedObject) {
        const stillExists = res.schema.some((s) => s.name === selectedObject);
        if (stillExists) {
          void loadTableView(selectedObject, page, sortCol, sortDir, filterText);
        }
      }
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : 'SQL execution failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetWorker = () => {
    initWorker();
    setBusy(false);
    setDbName(null);
    setSchema([]);
    setSelectedObject(null);
    setTableData(null);
    setTableSchema(null);
    setQueryResult(null);
    setQueryError('Worker reset. Load a database file or Sample DB to continue.');
  };

  const handleExportTable = async (format: 'csv' | 'json') => {
    if (!selectedObject) return;
    const all = await sendWorker<SqlTableResult>({ type: 'getTableAllRows', table: selectedObject });
    if (format === 'csv') {
      downloadText(exportRowsToCsv(all.columns, all.rows), `${selectedObject}.csv`, 'text/csv;charset=utf-8');
    } else {
      downloadText(
        exportRowsToJson(all.columns, all.rows),
        `${selectedObject}.json`,
        'application/json;charset=utf-8',
      );
    }
  };

  const handleExportQuery = (result: SqlTableResult, format: 'csv' | 'json') => {
    if (format === 'csv') {
      downloadText(exportRowsToCsv(result.columns, result.rows), 'query-result.csv', 'text/csv;charset=utf-8');
    } else {
      downloadText(
        exportRowsToJson(result.columns, result.rows),
        'query-result.json',
        'application/json;charset=utf-8',
      );
    }
  };

  const handleDownloadDb = async () => {
    const bytes = await sendWorker<Uint8Array>({ type: 'exportDb' });
    triggerDownload(
      new Blob([bytes as BlobPart], { type: 'application/x-sqlite3' }),
      dbName || 'database.sqlite',
    );
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void handleLoadFile(f);
  };

  const groupedSchema = useMemo(
    () => ({
      tables: schema.filter((o) => o.type === 'table'),
      views: schema.filter((o) => o.type === 'view'),
      indexes: schema.filter((o) => o.type === 'index'),
      triggers: schema.filter((o) => o.type === 'trigger'),
    }),
    [schema],
  );

  const totalPages = tableData ? Math.max(1, Math.ceil(tableData.totalRows / PAGE_SIZE)) : 1;

  const renderCell = (col: string, val: SqlCellValue) => {
    if (val === null || val === undefined) {
      return <span className="null-pill">NULL</span>;
    }
    if (val instanceof Uint8Array) {
      return (
        <span
          className="blob-pill"
          style={{ cursor: 'pointer' }}
          title="Click to inspect full hex"
          onClick={() => setInspectedCell({ column: col, value: formatCellForText(val) })}
        >
          {formatBlobPreview(val)}
        </span>
      );
    }
    const str = String(val);
    if (str.length > 60) {
      return (
        <span
          style={{ cursor: 'pointer', textDecoration: 'underline dotted' }}
          title="Click to inspect full value"
          onClick={() => setInspectedCell({ column: col, value: str })}
        >
          {str}
        </span>
      );
    }
    return str;
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="tool-header">
        <div>
          <h1 className="tool-title">
            <ToolIcon id="sqlite" size={22} />
            SQLite Explorer
          </h1>
          <p className="tool-subtitle">
            Inspect schemas, paginate tables, and run arbitrary SQL inside a dedicated Web Worker
            using locally bundled sql.js.
          </p>
        </div>

        <div className="row">
          {engineKind && (
            <span
              className={`badge ${engineKind === 'pure-js' ? 'badge-warning' : 'badge-success'}`}
              data-testid="sqlite-engine-badge"
            >
              {engineKind === 'pure-js'
                ? fallbackReason === 'wasm-init-failed'
                  ? 'Engine: Pure JS fallback (WASM unavailable)'
                  : 'Engine: Pure JS fallback (WebAssembly disabled)'
                : 'Engine: SQLite WASM (Local)'}
            </span>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            data-testid="sqlite-load-sample"
            onClick={() => void handleLoadSample()}
          >
            Load Sample Database
          </button>
          <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>
            Open .sqlite File
            <input
              type="file"
              accept=".sqlite,.sqlite3,.db,.s3db,.sl3"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  void handleLoadFile(f);
                  e.target.value = '';
                }
              }}
            />
          </label>
          {dbName && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleDownloadDb()}
            >
              <IconDownload />
              <span>Download .sqlite</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={handleResetWorker}
            title="Cancel running query and reset Web Worker"
          >
            Reset Worker
          </button>
        </div>
      </div>

      {engineKind === 'pure-js' && (
        <div className="alert alert-warning" role="status" data-testid="sqlite-wasm-warning">
          <strong>
            {fallbackReason === 'wasm-init-failed'
              ? 'WebAssembly could not initialize — running in pure-JS fallback mode.'
              : 'WebAssembly is disabled in your browser — running in pure-JS fallback mode.'}
          </strong>{' '}
          SQLite Explorer still works 100% locally via pure JavaScript (
          <code className="mono">sql-asm.js</code>), with reduced performance (slower startup and
          queries on large databases). Enabling WebAssembly (for example, setting{' '}
          <code className="mono">javascript.options.wasm = true</code> in Firefox{' '}
          <code className="mono">about:config</code> or adjusting site privacy settings) restores
          full speed.
        </div>
      )}

      {!dbName ? (
        <div
          className={`dropzone${dragging ? ' dragging' : ''}`}
          style={{ padding: '48px 20px' }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>
            Drop a .sqlite / .sqlite3 / .db file here
          </div>
          <div style={{ color: 'var(--text-secondary)', marginBottom: 14 }}>
            Or click &ldquo;Load Sample Database&rdquo; above to explore immediately.
          </div>
          {queryError && (
            <div className="alert alert-error" style={{ maxWidth: 520, margin: '0 auto' }}>
              {queryError}
            </div>
          )}
        </div>
      ) : (
        <div className="sqlite-layout">
          <div className="card stack" style={{ padding: 12, gap: 10 }}>
            <div className="row-between">
              <strong style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {dbName}
              </strong>
              <span className="badge">{groupedSchema.tables.length} tables</span>
            </div>

            {(
              [
                ['Tables', groupedSchema.tables],
                ['Views', groupedSchema.views],
                ['Indexes', groupedSchema.indexes],
                ['Triggers', groupedSchema.triggers],
              ] as const
            ).map(
              ([label, items]) =>
                items.length > 0 && (
                  <div key={label} className="stack" style={{ gap: 3 }}>
                    <div className="nav-section-label" style={{ padding: '4px 6px 2px' }}>
                      {label}
                    </div>
                    {items.map((obj) => (
                      <button
                        key={`${obj.type}-${obj.name}`}
                        type="button"
                        className={`note-item${selectedObject === obj.name ? ' active' : ''}`}
                        style={{ padding: '6px 8px' }}
                        data-testid={`sqlite-schema-${obj.name}`}
                        onClick={() => {
                          setSelectedObject(obj.name);
                          setPage(0);
                          setSortCol(null);
                          setFilterText('');
                          setViewerTab(obj.type === 'table' || obj.type === 'view' ? 'data' : 'schema');
                        }}
                      >
                        <div className="row-between" style={{ width: '100%' }}>
                          <span className="mono" style={{ fontSize: 12.5 }}>
                            {obj.name}
                          </span>
                          {obj.rowCount !== undefined && (
                            <span className="badge" style={{ fontSize: 10.5 }}>
                              {obj.rowCount}
                            </span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                ),
            )}
          </div>

          <div className="stack" style={{ gap: 16 }}>
            {selectedObject && (
              <div className="card stack">
                <div className="row-between">
                  <div className="row">
                    <strong className="mono" style={{ fontSize: 14 }}>
                      {selectedObject}
                    </strong>
                    <div className="segmented">
                      <button
                        type="button"
                        className={viewerTab === 'data' ? 'active' : ''}
                        disabled={!tableData}
                        onClick={() => setViewerTab('data')}
                      >
                        Data
                      </button>
                      <button
                        type="button"
                        className={viewerTab === 'schema' ? 'active' : ''}
                        onClick={() => setViewerTab('schema')}
                      >
                        Schema
                      </button>
                    </div>
                  </div>

                  {tableData && (
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleExportTable('csv')}
                      >
                        Export CSV
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleExportTable('json')}
                      >
                        Export JSON
                      </button>
                    </div>
                  )}
                </div>

                {viewerTab === 'data' && tableData && (
                  <>
                    <div className="row-between">
                      <input
                        type="search"
                        className="input"
                        style={{ maxWidth: 280 }}
                        placeholder="Quick filter rows..."
                        value={filterText}
                        onChange={(e) => {
                          setFilterText(e.target.value);
                          setPage(0);
                        }}
                      />
                      <div className="row" style={{ fontSize: 12.5 }}>
                        <span style={{ color: 'var(--text-secondary)' }}>
                          {tableData.totalRows.toLocaleString()} rows · Page {page + 1} of{' '}
                          {totalPages}
                        </span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={page === 0}
                          onClick={() => setPage(0)}
                        >
                          «
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={page === 0}
                          onClick={() => setPage((p) => Math.max(0, p - 1))}
                        >
                          Prev
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={page + 1 >= totalPages}
                          onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                        >
                          Next
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={page + 1 >= totalPages}
                          onClick={() => setPage(totalPages - 1)}
                        >
                          »
                        </button>
                      </div>
                    </div>

                    <div className="data-table-wrap">
                      <table className="data-table" data-testid="sqlite-data-table">
                        <thead>
                          <tr>
                            {tableData.columns.map((col) => (
                              <th
                                key={col}
                                className="sortable"
                                onClick={() => {
                                  if (sortCol === col) {
                                    setSortDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
                                  } else {
                                    setSortCol(col);
                                    setSortDir('ASC');
                                  }
                                }}
                              >
                                {col}
                                {sortCol === col ? (sortDir === 'ASC' ? ' ▲' : ' ▼') : ''}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {tableData.rows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={Math.max(1, tableData.columns.length)}
                                style={{ textAlign: 'center', color: 'var(--text-secondary)' }}
                              >
                                No matching rows.
                              </td>
                            </tr>
                          ) : (
                            tableData.rows.map((row, rIdx) => (
                              <tr key={rIdx}>
                                {row.map((cell, cIdx) => (
                                  <td key={cIdx}>{renderCell(tableData.columns[cIdx], cell)}</td>
                                ))}
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                {viewerTab === 'schema' && tableSchema && (
                  <div className="stack">
                    {tableSchema.columns.length > 0 && (
                      <div className="data-table-wrap">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>#</th>
                              <th>Column</th>
                              <th>Type</th>
                              <th>Not Null</th>
                              <th>Default</th>
                              <th>PK</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tableSchema.columns.map((c) => (
                              <tr key={c.cid}>
                                <td>{c.cid}</td>
                                <td>{c.name}</td>
                                <td>{c.type || 'ANY'}</td>
                                <td>{c.notnull ? 'YES' : ''}</td>
                                <td>{c.dflt_value ?? <span className="null-pill">NULL</span>}</td>
                                <td>{c.pk ? 'PK' : ''}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {tableSchema.createSql && (
                      <div>
                        <div className="row-between" style={{ marginBottom: 6 }}>
                          <span className="field-label" style={{ margin: 0 }}>
                            CREATE Statement
                          </span>
                          <CopyButton text={tableSchema.createSql} />
                        </div>
                        <pre
                          className="mono"
                          style={{
                            margin: 0,
                            padding: 12,
                            borderRadius: 8,
                            background: 'var(--bg-canvas)',
                            border: '1px solid var(--border-default)',
                            overflowX: 'auto',
                          }}
                        >
                          {tableSchema.createSql}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="card stack">
              <div className="row-between">
                <span className="field-label" style={{ margin: 0 }}>
                  SQL Query Console (⌘Enter / Ctrl+Enter to run)
                </span>
                {queryHistory.length > 0 && (
                  <select
                    className="select"
                    style={{ width: 'auto', maxWidth: 260 }}
                    aria-label="Recent SQL queries"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) setSqlInput(e.target.value);
                    }}
                  >
                    <option value="">Recent queries ({queryHistory.length})...</option>
                    {queryHistory.map((q, i) => (
                      <option key={i} value={q}>
                        {q.replace(/\s+/g, ' ').slice(0, 60)}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <textarea
                className="textarea mono"
                rows={4}
                data-testid="sqlite-query-input"
                value={sqlInput}
                onChange={(e) => setSqlInput(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleRunQuery();
                  }
                }}
                placeholder="SELECT * FROM projects;"
              />

              <div className="row-between">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  data-testid="sqlite-run-query"
                  onClick={() => void handleRunQuery()}
                >
                  {busy ? 'Running...' : 'Run SQL'}
                </button>
                {queryResult && (
                  <span className="badge badge-success">
                    {queryResult.durationMs} ms ·{' '}
                    {queryResult.results.reduce((acc, r) => acc + r.rows.length, 0)} rows returned
                    {queryResult.rowsModified > 0 ? ` · ${queryResult.rowsModified} modified` : ''}
                  </span>
                )}
              </div>

              {queryError && <div className="alert alert-error">{queryError}</div>}

              {queryResult &&
                queryResult.results.map((res, idx) => (
                  <div key={idx} className="stack" style={{ gap: 8 }}>
                    <div className="row-between">
                      <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                        Result set {idx + 1} ({res.rows.length} rows)
                      </span>
                      <div className="row">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleExportQuery(res, 'csv')}
                        >
                          CSV
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleExportQuery(res, 'json')}
                        >
                          JSON
                        </button>
                      </div>
                    </div>
                    <div className="data-table-wrap">
                      <table className="data-table" data-testid="sqlite-query-results">
                        <thead>
                          <tr>
                            {res.columns.map((c, ci) => (
                              <th key={ci}>{c}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {res.rows.map((r, ri) => (
                            <tr key={ri}>
                              {r.map((cell, ci) => (
                                <td key={ci}>{renderCell(res.columns[ci], cell)}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {inspectedCell && (
        <div
          className="modal-backdrop"
          onClick={() => setInspectedCell(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Cell value viewer"
        >
          <div className="modal-box" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div className="row-between" style={{ padding: '12px 14px', borderBottom: '1px solid var(--border-default)' }}>
              <strong className="mono">{inspectedCell.column}</strong>
              <div className="row">
                <CopyButton text={inspectedCell.value} />
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={() => setInspectedCell(null)}
                  aria-label="Close modal"
                >
                  <IconClose />
                </button>
              </div>
            </div>
            <pre
              className="mono"
              style={{
                margin: 0,
                padding: 14,
                maxHeight: '60vh',
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {inspectedCell.value}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
