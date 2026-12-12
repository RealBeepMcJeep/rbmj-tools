/// <reference types="vite/client" />

declare module '*.wasm?url' {
  const url: string;
  export default url;
}

declare module '*.lua?url' {
  const url: string;
  export default url;
}

declare module 'sql.js/dist/sql-asm-memory-growth.js' {
  import type initSqlJs from 'sql.js';
  export default initSqlJs;
}

declare module 'sql.js/dist/sql-asm.js' {
  import type initSqlJs from 'sql.js';
  export default initSqlJs;
}

