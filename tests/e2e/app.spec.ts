import { expect, test, type Page } from '@playwright/test';

const ALL_ROUTES = [
  '#/',
  '#/qr-generate',
  '#/qr-scan',
  '#/hash',
  '#/encrypt',
  '#/dice',
  '#/base64',
  '#/gpg',
  '#/sqlite',
  '#/notepad',
  '#/mob-target',
];

function attachGuards(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const externalRequests: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });
  page.on('request', (req) => {
    const url = req.url();
    if (
      !url.startsWith('http://127.0.0.1:') &&
      !url.startsWith('http://localhost:') &&
      !url.startsWith('data:') &&
      !url.startsWith('blob:')
    ) {
      externalRequests.push(url);
    }
  });

  return {
    assertClean() {
      expect(externalRequests, `Unexpected external network requests: ${externalRequests.join(', ')}`).toEqual([]);
      expect(pageErrors, `Uncaught page errors: ${pageErrors.join('\n')}`).toEqual([]);
      expect(consoleErrors, `Console errors: ${consoleErrors.join('\n')}`).toEqual([]);
    },
  };
}

test('all routes load cleanly with 0 console/page errors and 0 external requests', async ({ page }) => {
  const guards = attachGuards(page);

  for (const hash of ALL_ROUTES) {
    await page.goto(`/${hash}`);
    await expect(page.locator('main h1').first()).toBeVisible();
  }

  guards.assertClean();
});

test('Dice tool: button clicks and keyboard typing produce exact binary, hex, and base64', async ({
  page,
}) => {
  const guards = attachGuards(page);
  await page.goto('/#/dice');

  await page.getByTestId('die-btn-1').click();
  await page.getByTestId('die-btn-2').click();
  await page.getByTestId('die-btn-3').click();
  await page.locator('#dice-sequence-input').focus();
  await page.keyboard.type('456');

  await expect(page.getByTestId('dice-roll-count')).toHaveText('6');
  await expect(page.getByTestId('dice-bit-count')).toHaveText('10');
  await expect(page.getByTestId('dice-binary-output')).toHaveValue('01000110 11');
  await expect(page.getByTestId('dice-hex-output')).toHaveValue('46');
  await expect(page.getByTestId('dice-base64-output')).toHaveValue('Rg==');

  guards.assertClean();
});

test('Base64 tool: UTF-8 and emoji encode/decode round-trip', async ({ page }) => {
  const guards = attachGuards(page);
  await page.goto('/#/base64');

  const sample = 'rbmj-tools 🔐 日本語';
  await page.locator('#b64-text-in').fill(sample);
  const encoded = await page.getByTestId('b64-text-output').inputValue();
  expect(encoded.length).toBeGreaterThan(10);

  await page.getByRole('button', { name: 'Swap ⇄' }).click();
  await expect(page.getByTestId('b64-text-output')).toHaveValue(sample);

  guards.assertClean();
});

test('Hasher tool: computes exact SHA-256 of "abc" and verifies match', async ({ page }) => {
  const guards = attachGuards(page);
  await page.goto('/#/hash');

  const expectedSha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  await page.locator('#hash-text-input').fill('abc');
  await expect(page.getByTestId('hash-sha256-output')).toHaveValue(expectedSha256);

  await page.locator('#hash-verify-input').fill(expectedSha256.toUpperCase());
  await expect(page.getByTestId('hash-verify-badge')).toHaveText('Match (SHA-256)');

  guards.assertClean();
});

test('Password Encrypt tool: encrypt -> decrypt round-trip and wrong password error', async ({
  page,
}) => {
  const guards = attachGuards(page);
  await page.goto('/#/encrypt');

  await page.locator('#enc-password').fill('e2e-pass-2026');
  await page.locator('#enc-text-input').fill('Confidential E2E Message!');
  await page.getByRole('button', { name: 'Encrypt Text' }).click();

  const outputBox = page.getByTestId('encrypt-text-output');
  await expect(outputBox).not.toHaveValue('');
  const ciphertext = await outputBox.inputValue();
  expect(ciphertext).not.toContain('Confidential');

  // Switch output into Decrypt mode
  await page.getByRole('button', { name: 'Use as Input' }).click();
  await page.getByRole('button', { name: 'Decrypt Text' }).click();
  await expect(outputBox).toHaveValue('Confidential E2E Message!');

  // Wrong password produces error
  await page.locator('#enc-password').fill('wrong-password');
  await page.getByRole('button', { name: 'Decrypt Text' }).click();
  await expect(page.getByTestId('encrypt-error')).toContainText('Wrong password');

  guards.assertClean();
});

test('QR Generate renders SVG and QR Scanner decodes generated QR PNG locally', async ({
  page,
}) => {
  const guards = attachGuards(page);
  await page.goto('/#/qr-generate');

  const qrPayload = 'https://realbeepmcjeep.github.io/rbmj-tools/?e2e=ok';
  await page.locator('#qr-text-input').fill(qrPayload);
  const svg = page.getByTestId('qr-svg-preview').locator('svg');
  await expect(svg).toBeVisible();

  // Capture a clean PNG of the rendered QR card to feed into the QR Scanner
  const qrPngBuffer = await page.getByTestId('qr-svg-preview').screenshot();

  await page.goto('/#/qr-scan');
  await expect(page.getByTestId('qr-engine-badge')).toContainText(
    /Scanner engine: (Native BarcodeDetector|ZXing WASM \(Local\))/,
  );
  await expect(page.getByTestId('qr-wasm-warning')).toHaveCount(0);

  await page.locator('#qr-file-input').setInputFiles({
    name: 'test-qr.png',
    mimeType: 'image/png',
    buffer: qrPngBuffer,
  });

  await expect(page.getByTestId('qr-latest-result')).toHaveText(qrPayload);

  guards.assertClean();
});

test('QR Scanner uses locally bundled ZXing WASM when native BarcodeDetector is absent', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(globalThis, 'BarcodeDetector');
  });
  const guards = attachGuards(page);
  await page.goto('/#/qr-generate');

  const qrPayload = 'https://realbeepmcjeep.github.io/rbmj-tools/?zxing=ok';
  await page.locator('#qr-text-input').fill(qrPayload);
  const qrPngBuffer = await page.getByTestId('qr-svg-preview').screenshot();

  await page.goto('/#/qr-scan');
  await expect(page.getByTestId('qr-engine-badge')).toContainText('ZXing WASM (Local)');
  await expect(page.getByTestId('qr-wasm-warning')).toHaveCount(0);

  await page.locator('#qr-file-input').setInputFiles({
    name: 'test-qr-zxing.png',
    mimeType: 'image/png',
    buffer: qrPngBuffer,
  });

  await expect(page.getByTestId('qr-latest-result')).toHaveText(qrPayload);

  guards.assertClean();
});

test('SQLite Explorer: loads Sample DB in Web Worker, shows tables, and runs custom SELECT', async ({
  page,
}) => {
  const guards = attachGuards(page);
  await page.goto('/#/sqlite');

  await page.getByTestId('sqlite-load-sample').click();
  await expect(page.getByTestId('sqlite-schema-projects')).toBeVisible();
  await expect(page.getByTestId('sqlite-schema-tasks')).toBeVisible();
  await page.getByTestId('sqlite-schema-projects').click();
  await expect(page.getByTestId('sqlite-data-table')).toContainText('rbmj-tools');

  await page
    .getByTestId('sqlite-query-input')
    .fill("SELECT name, owner FROM projects WHERE status = 'active' ORDER BY id;");
  await page.getByTestId('sqlite-run-query').click();

  const results = page.getByTestId('sqlite-query-results');
  await expect(results).toContainText('rbmj-tools');
  await expect(results).toContainText('offline-vault');
  await expect(results).not.toContainText('field-notes');

  guards.assertClean();
});

test('Notepad: persistence, zero-plaintext lock, cross-tab sync, Markdown XSS protection, and Mermaid SVG', async ({
  context,
}) => {
  const page1 = await context.newPage();
  const guards1 = attachGuards(page1);

  await page1.goto('/#/notepad');
  await page1.evaluate(() => window.localStorage.clear());
  await page1.reload();

  // Create a fresh note and type content
  await page1.getByTestId('notepad-new-btn').click();
  await page1.getByTestId('notepad-title-input').fill('E2E Sync Note');
  const cmContent1 = page1.getByTestId('notepad-editor').locator('.cm-content');
  await cmContent1.click();
  await page1.keyboard.type('Initial persisted line');

  // Wait for debounced autosave (150ms)
  await expect(page1.getByText('Saved', { exact: true })).toBeVisible();
  await page1.waitForTimeout(300);

  // Reload and verify persistence from localStorage
  await page1.reload();
  await expect(page1.getByTestId('notepad-editor').locator('.cm-content')).toContainText(
    'Initial persisted line',
  );

  // Open Tab 2 in the SAME BrowserContext and verify real-time cross-tab sync!
  const page2 = await context.newPage();
  const guards2 = attachGuards(page2);
  await page2.goto('/#/notepad');
  await expect(page2.getByTestId('notepad-editor').locator('.cm-content')).toContainText(
    'Initial persisted line',
  );

  await page1.getByTestId('notepad-editor').locator('.cm-content').click();
  await page1.keyboard.press('End');
  await page1.keyboard.type(' + LIVE_TAB_SYNC_TOKEN');

  await expect(page2.getByTestId('notepad-editor').locator('.cm-content')).toContainText(
    'LIVE_TAB_SYNC_TOKEN',
  );

  // Close Tab 2 before testing lock/unlock on Tab 1
  guards2.assertClean();
  await page2.close();

  // Lock note with password and assert ZERO plaintext in localStorage
  const secretToken = 'ZERO_PLAINTEXT_CANARY_42';
  await page1.getByTestId('notepad-editor').locator('.cm-content').click();
  await page1.keyboard.type(` ${secretToken}`);
  await page1.waitForTimeout(300);

  await page1.getByTestId('notepad-lock-btn').click();
  await page1.getByTestId('notepad-lock-password').fill('vault-pw-99');
  await page1.getByTestId('notepad-lock-confirm').fill('vault-pw-99');
  await page1.getByTestId('notepad-lock-submit').click();

  await expect(page1.getByTestId('notepad-lock-now-btn')).toBeVisible();

  const rawStorage = await page1.evaluate(() =>
    window.localStorage.getItem('rbmj-notepad-notes-v1'),
  );
  expect(rawStorage).toBeTruthy();
  expect(rawStorage).not.toContain(secretToken);
  expect(rawStorage).not.toContain('Initial persisted line');

  // Reload -> note must be locked -> unlock with password
  await page1.reload();
  await expect(page1.getByTestId('notepad-unlock-input')).toBeVisible();
  await page1.getByTestId('notepad-unlock-input').fill('vault-pw-99');
  await page1.getByTestId('notepad-unlock-submit').click();
  await expect(page1.getByTestId('notepad-editor').locator('.cm-content')).toContainText(
    secretToken,
  );

  // Switch to Markdown -> verify rendered HTML preview + XSS stripped
  await page1.getByTestId('notepad-new-btn').click();
  await page1.getByTestId('notepad-lang-select').selectOption('markdown');
  await page1.getByTestId('notepad-editor').locator('.cm-content').click();
  await page1.keyboard.type(
    '# Safe Heading\n\n<script>window.__xssFired = true;</script>\n\n<img src="x" onerror="window.__xssFired = true" />\n\n**Bold Text**',
  );

  const mdPreview = page1.getByTestId('markdown-preview');
  await expect(mdPreview.locator('h1')).toHaveText('Safe Heading');
  await expect(mdPreview.locator('strong')).toHaveText('Bold Text');
  const mdHtml = await mdPreview.innerHTML();
  expect(mdHtml).not.toContain('<script');
  expect(mdHtml).not.toContain('onerror');
  const xssFired = await page1.evaluate(
    () => (window as unknown as { __xssFired?: boolean }).__xssFired === true,
  );
  expect(xssFired).toBe(false);

  // Switch to Mermaid -> verify <svg> graph renders cleanly
  await page1.getByTestId('notepad-new-btn').click();
  await page1.getByTestId('notepad-lang-select').selectOption('mermaid');
  await page1.getByTestId('notepad-editor').locator('.cm-content').click();
  await page1.keyboard.type('flowchart LR; A[Start]-->B[Done]');

  const mermaidSvg = page1.getByTestId('mermaid-svg-container').locator('svg');
  await expect(mermaidSvg).toBeVisible();
  await expect(mermaidSvg).toContainText('Start');
  await expect(mermaidSvg).toContainText('Done');

  guards1.assertClean();
});

test('P0 regression: importing old backup clears unlocked secret from editor and never leaks it to localStorage', async ({
  page,
}) => {
  const guards = attachGuards(page);
  await page.goto('/#/notepad');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  // 1. Create note X while unlocked with public draft text
  await page.getByTestId('notepad-new-btn').click();
  await page.getByTestId('notepad-title-input').fill('Backup Repro Note');
  const cm = page.getByTestId('notepad-editor').locator('.cm-content');
  await cm.click();
  await page.keyboard.type('Public draft v1');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.waitForTimeout(250);

  // 2. Export backup JSON while note X is unlocked
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON' }).click();
  const download = await downloadPromise;
  const backupPath = await download.path();
  expect(backupPath).toBeTruthy();

  // 3. Lock note X with password and type TOPSECRET
  await page.getByTestId('notepad-lock-btn').click();
  await page.getByTestId('notepad-lock-password').fill('secret-pw-123');
  await page.getByTestId('notepad-lock-confirm').fill('secret-pw-123');
  await page.getByTestId('notepad-lock-submit').click();
  await expect(page.getByTestId('notepad-lock-now-btn')).toBeVisible();

  await cm.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' TOPSECRET');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.waitForTimeout(250);

  // Verify TOPSECRET is NOT in localStorage while locked
  const storageWhileLocked = await page.evaluate(
    () => window.localStorage.getItem('rbmj-notepad-notes-v1') ?? '',
  );
  expect(storageWhileLocked).not.toContain('TOPSECRET');

  // 4. Import the old unlocked backup
  await page.locator('input[type="file"][accept*=".json"]').setInputFiles(backupPath!);

  // 5. Verify TOPSECRET is cleared from the editor immediately and old public draft is shown
  await expect(page.getByTestId('notepad-editor').locator('.cm-content')).toContainText(
    'Public draft v1',
  );
  await expect(page.getByTestId('notepad-editor').locator('.cm-content')).not.toContainText(
    'TOPSECRET',
  );

  // 6. Type afterwards and verify TOPSECRET NEVER appears in editor or localStorage
  await page.getByTestId('notepad-editor').locator('.cm-content').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' safe-edit');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.waitForTimeout(250);

  const storageAfterImport = await page.evaluate(
    () => window.localStorage.getItem('rbmj-notepad-notes-v1') ?? '',
  );
  expect(storageAfterImport).toContain('safe-edit');
  expect(storageAfterImport).not.toContain('TOPSECRET');
  await expect(page.getByTestId('notepad-editor').locator('.cm-content')).not.toContainText(
    'TOPSECRET',
  );

  guards.assertClean();
});

test('SQLite Explorer has zero horizontal overflow at 375px mobile viewport', async ({ page }) => {
  const guards = attachGuards(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/#/sqlite');

  await page.getByTestId('sqlite-load-sample').click();
  await expect(page.getByTestId('sqlite-schema-projects')).toBeVisible();
  await page.getByTestId('sqlite-schema-projects').click();
  await expect(page.getByTestId('sqlite-data-table')).toContainText('rbmj-tools');

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

  guards.assertClean();
});

test('WebAssembly disabled (hardened Firefox mode): all routes load cleanly, QR pure-JS decodes, SQLite sql-asm runs, and warning banners render', async ({
  page,
}) => {
  // Simulate hardened Firefox (javascript.options.wasm = false, no native BarcodeDetector)
  await page.addInitScript(() => {
    Reflect.deleteProperty(globalThis, 'WebAssembly');
    Reflect.deleteProperty(globalThis, 'BarcodeDetector');
  });

  const guards = attachGuards(page);

  // 1. Every route loads with 0 console errors, 0 uncaught page errors, and 0 external requests
  for (const hash of ALL_ROUTES) {
    await page.goto(`/${hash}`);
    await expect(page.locator('main h1').first()).toBeVisible();
  }

  // Confirm WebAssembly is genuinely undefined in page context
  const wasmType = await page.evaluate(() => typeof globalThis.WebAssembly);
  expect(wasmType).toBe('undefined');

  // 2. Generate a QR PNG, then decode it on #/qr-scan using the pure-JS fallback
  await page.goto('/#/qr-generate');
  const qrPayload = 'https://realbeepmcjeep.github.io/rbmj-tools/?no-wasm=pure-js';
  await page.locator('#qr-text-input').fill(qrPayload);
  await expect(page.getByTestId('qr-svg-preview').locator('svg')).toBeVisible();
  const qrPngBuffer = await page.getByTestId('qr-svg-preview').screenshot();

  await page.goto('/#/qr-scan');
  await expect(page.getByTestId('qr-engine-badge')).toContainText(
    'Pure JS fallback (WebAssembly disabled)',
  );
  const qrWarning = page.getByTestId('qr-wasm-warning');
  await expect(qrWarning).toBeVisible();
  await expect(qrWarning).toHaveClass(/alert-warning/);
  await expect(qrWarning).toContainText('WebAssembly is disabled');
  await expect(qrWarning).toContainText('pure-JS fallback mode');
  await expect(qrWarning).toContainText('javascript.options.wasm = true');

  await page.locator('#qr-file-input').setInputFiles({
    name: 'no-wasm-qr.png',
    mimeType: 'image/png',
    buffer: qrPngBuffer,
  });
  await expect(page.getByTestId('qr-latest-result')).toHaveText(qrPayload);

  // 3. SQLite Explorer shows prominent warning banner and executes queries in pure-JS sql-asm.js worker under strict CSP
  await page.goto('/#/sqlite');
  const sqliteWarning = page.getByTestId('sqlite-wasm-warning');
  await expect(sqliteWarning).toBeVisible();
  await expect(sqliteWarning).toHaveClass(/alert-warning/);
  await expect(sqliteWarning).toContainText('WebAssembly is disabled');
  await expect(sqliteWarning).toContainText('pure-JS fallback mode');
  await expect(sqliteWarning).toContainText('javascript.options.wasm = true');
  await expect(page.getByTestId('sqlite-engine-badge')).toContainText(
    'Pure JS fallback (WebAssembly disabled)',
  );

  await page.getByTestId('sqlite-load-sample').click();
  await expect(page.getByTestId('sqlite-schema-projects')).toBeVisible();
  await expect(page.getByTestId('sqlite-schema-tasks')).toBeVisible();
  await page.getByTestId('sqlite-schema-projects').click();
  await expect(page.getByTestId('sqlite-data-table')).toContainText('rbmj-tools');

  await page
    .getByTestId('sqlite-query-input')
    .fill("SELECT name, owner FROM projects WHERE status = 'active' ORDER BY id;");
  await page.getByTestId('sqlite-run-query').click();

  const results = page.getByTestId('sqlite-query-results');
  await expect(results).toContainText('rbmj-tools');
  await expect(results).toContainText('offline-vault');
  await expect(results).not.toContainText('field-notes');

  // 4. Mob Target NN runs in pure TS with zero WASM and zero fallback warnings
  await page.goto('/#/mob-target');
  await expect(page.getByTestId('mob-target-status')).toContainText('Pure TS (No WASM)');
  await expect(page.getByTestId('mob-rank-list')).toContainText('pirate');
  await expect(page.getByTestId('mob-rank-list')).toContainText('roberts');
  await page.getByTestId('mob-preset-cityguard').click();
  await expect(page.getByTestId('mob-rank-list')).toContainText('cityguard');

  guards.assertClean();
});

test('Mob Target NN: strict lazy loading — visiting Home or Base64 never requests the .lua model', async ({
  page,
}) => {
  const guards = attachGuards(page);
  const luaRequests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('nn_mob_target') || req.url().endsWith('.lua')) {
      luaRequests.push(req.url());
    }
  });

  await page.goto('/#/');
  await expect(page.locator('main h1').first()).toBeVisible();
  await page.goto('/#/base64');
  await expect(page.locator('main h1').first()).toBeVisible();

  expect(luaRequests).toEqual([]);
  guards.assertClean();
});

test('Mob Target NN: fetches and caches .lua model, runs presets & live typing, pins inspector, and reloads from Cache API with zero re-fetch', async ({
  page,
}) => {
  const guards = attachGuards(page);
  const luaRequests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('nn_mob_target') || req.url().endsWith('.lua')) {
      luaRequests.push(req.url());
    }
  });

  // Ensure clean Cache API state before first visit
  await page.goto('/#/');
  await page.evaluate(async () => {
    if ('caches' in window) {
      await caches.delete('rbmj-tools-nn-v1');
    }
  });
  expect(luaRequests).toEqual([]);

  // First visit to #/mob-target fetches the unmodified .lua asset once and caches it
  await page.goto('/#/mob-target');
  await expect(page.getByTestId('mob-target-status')).toContainText('147,387 params');
  await expect(page.getByTestId('mob-target-cache-status')).toHaveText('Loaded & cached');
  expect(luaRequests.length).toBe(1);

  // Default preset: Dread Pirate Roberts (paired)
  const rankList = page.getByTestId('mob-rank-list');
  await expect(rankList).toContainText('pirate');
  await expect(rankList).toContainText('roberts');
  await expect(rankList).toContainText('expansion ← roberts');
  await expect(rankList).toContainText('dread');
  await expect(page.getByTestId('mob-command-footer')).toContainText('kill pirate');

  // Keyboard accessibility: Tab from rank pin button to sibling Copy button and press Enter
  const pinBtn = page.getByTestId('mob-rank-pin-pirate');
  const copyBtn = page.getByTestId('mob-rank-copy-pirate');
  await pinBtn.focus();
  await page.keyboard.press('Tab');
  await expect(copyBtn).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(copyBtn).toHaveAttribute('data-copied', 'true');

  // Switch preset to Tired-Looking Dwarf and verify weak badge, expansion, and tau divider
  await page.getByTestId('mob-preset-dwarf').click();
  await expect(rankList).toContainText('dwarf');
  await expect(rankList).toContainText('expansion ← tired-looking');
  await expect(rankList).toContainText('weak');
  await expect(page.getByTestId('mob-tau-divider')).toBeVisible();

  // Click a token in the heatmap to pin it in the inspector
  await page.getByTestId('mob-tok-2').click();
  await expect(page.getByTestId('mob-inspector-token')).toHaveText('dwarf');

  // Toggle numeric token table and verify keyboard Enter pins row in inspector
  await page.getByTestId('mob-token-table-toggle').click();
  await expect(page.getByTestId('mob-token-table')).toBeVisible();
  await expect(page.getByTestId('mob-token-table')).toContainText('tired-looking');
  const tiredTableRow = page.getByTestId('mob-token-table').locator('tbody tr').nth(1);
  await tiredTableRow.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('mob-inspector-token')).toHaveText('tired-looking');

  // Live typing updates predictions cleanly
  await page.getByTestId('mob-clear-btn').click();
  await expect(page.getByTestId('mob-empty-state')).toBeVisible();
  await page.getByTestId('mob-name-input').fill('A fierce obsidian dragon');
  await expect(page.getByTestId('mob-rank-list')).toContainText('dragon');
  await expect(page.getByTestId('mob-rank-list')).toContainText('obsidian');

  // Reload #/mob-target -> must serve .lua from Cache API with ZERO additional network requests
  const requestsBeforeReload = luaRequests.length;
  await page.reload();
  await expect(page.getByTestId('mob-target-status')).toContainText('147,387 params');
  await expect(page.getByTestId('mob-target-cache-status')).toHaveText('Cached locally');
  expect(luaRequests.length).toBe(requestsBeforeReload);

  guards.assertClean();
});

test('Mob Target NN has zero horizontal overflow at 375px mobile viewport', async ({ page }) => {
  const guards = attachGuards(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/#/mob-target');

  await expect(page.getByTestId('mob-rank-list')).toContainText('pirate');
  await expect(page.getByTestId('mob-token-inspector')).toBeVisible();

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

  guards.assertClean();
});
