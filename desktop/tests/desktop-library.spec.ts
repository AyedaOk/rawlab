import { test, expect } from '@playwright/test';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

function nativeBridge(paths: string[]) {
  return `
    const paths = ${JSON.stringify(paths)};
    const png = ${JSON.stringify(png)};
    const calls = [];
    const callbacks = [];
    Object.assign(window, { isTauri: true, __libraryCalls: calls, __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback: callback => callbacks.push(callback) - 1,
      invoke: async (command, args) => {
        calls.push({ command, args: args ? JSON.parse(JSON.stringify(args)) : args });
        if (command === 'plugin:event|listen') {
          if (args.event === 'tauri://close-requested') window.requestCloseForTest = () => callbacks[args.handler]({event: args.event, id: 1, payload: null});
          return 1;
        }
        if (command === 'plugin:window|destroy') return null;
        if (command === 'external_session' || command === 'supersede_previews') return null;
        if (command === 'plugin:app|version') return '0.1.0';
        if (command === 'plugin:dialog|open') return ['/photos/a.ARW', '/photos/b.ARW', '/photos/b.ARW'];
        if (command === 'plugin:fs|stat') return { size: 64, mtime: null };
        if (command === 'plugin:path|basename') return args.path.split('/').pop();
        if (command === 'raw_source_version') return 'v1';
        if (command === 'render_raw_preview' && window.pauseThumbnail && !window.resumeThumbnail)
          await new Promise(resolve => { window.resumeThumbnail = resolve; });
        if (command === 'processing_models') return { models: { denoise: [{ id: 'hf:rawdenoise-okeinla-v1.1', name: 'Okeinla 1.1', available: true }], sharpen: [], provider: 'cpu' } };
        if (command === 'render_raw_preview') return { version: 1, width: 2, height: 2, png, quality: args.highQuality ? 'high' : 'fast', metadata: { rawWidth: 2, rawHeight: 2 } };
        if (command === 'process_raw') return { version: 1, width: 2, height: 2, png, before: png, resultId: 'result-1', output: args.output, quality: 'fast', sourceVersion: 'v1', metadata: {} };
        if (command === 'render_processed') return { version: 1, width: 2, height: 2, png, before: png, quality: 'fast', sourceVersion: 'v1', metadata: {} };
        if (command === 'desktop_control') {
          const request = args.request;
          if (request.operation === window.failSave && request.path === '/photos/b.ARW') throw new Error('disk full');
          if (request.operation === 'library_list') return { paths };
          if (request.operation === 'library_add') {
            if (window.failImport) throw new Error('disk full');
            return { paths: request.paths };
          }
          if (request.operation === 'preset_list') return { names: [] };
          if (request.operation === 'batch_status') return { snapshot: null, jobs: [], completed: 0, remaining: 0 };
          if (request.operation === 'recipe_load') return { outcome: 'missing', recipe: null };
          if (request.operation === 'recipe_save') return { saved: true };
          if (request.operation === 'library_metadata') return { rating: 0, labels: [] };
          if (request.operation === 'library_metadata_save') return { rating: 0, labels: [] };
          if (request.operation === 'library_remove') return { paths: [] };
        }
        throw new Error('Unexpected native command: ' + command);
      }
    }});
  `;
}

function removeCalls(page: import('@playwright/test').Page, path: string) {
  return page.evaluate((target) => (window as any).__libraryCalls.some((call: any) =>
    call.command === 'desktop_control'
    && call.args.request.operation === 'library_remove'
    && call.args.request.paths.includes(target)), path);
}

test('RAW import skips restored paths and repeats within the picker', async ({ page }) => {
  await page.addInitScript(nativeBridge(['/photos/a.ARW']));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Select a.ARW' })).toBeVisible();
  await page.getByRole('button', { name: 'Import Pictures', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Select b.ARW' })).toHaveCount(1);
  await expect(page.locator('.photo-card')).toHaveCount(2);
});

test('returning from Edit resumes the rest of a RAW import', async ({ page }) => {
  await page.addInitScript(nativeBridge([]));
  await page.goto('/');
  await page.evaluate(() => { (window as any).pauseThumbnail = true; });
  await page.getByRole('button', { name: 'Import Pictures', exact: true }).click();
  await page.waitForFunction(() => !!(window as any).resumeThumbnail);
  await page.getByRole('button', { name: 'Select a.ARW' }).dblclick();
  const back = page.getByRole('button', { name: 'Back to library' });
  await expect(back).toBeVisible();
  await page.evaluate(() => (window as any).resumeThumbnail());
  await back.click();
  await expect(page.getByRole('button', { name: 'Select b.ARW' }).locator('img'))
    .toHaveAttribute('src', /^data:image\/png;base64,/);
});

test('failed RAW library writes leave the picker selection retryable', async ({ page }) => {
  await page.addInitScript(nativeBridge([]));
  await page.goto('/');
  const picker = page.getByRole('button', { name: 'Import Pictures', exact: true });
  await page.evaluate(() => { (window as any).failImport = true; });
  await picker.click();
  await expect(page.getByText(/Could not save library:.*disk full/)).toBeVisible();
  await expect(page.locator('.photo-card')).toHaveCount(0);
  await page.evaluate(() => { (window as any).failImport = false; });
  await picker.click();
  await expect(page.locator('.photo-card')).toHaveCount(2);
});

test('Delete only removes visible selected photos', async ({ page }) => {
  await page.addInitScript(nativeBridge(['/photos/a.ARW', '/photos/b.ARW']));
  await page.goto('/');
  await page.locator('.photo-card').first().click();
  await page.locator('.photo-card').last().click({ modifiers: ['Control'] });
  const filter = page.getByRole('button', { name: 'Filter photographs' });
  await filter.click();
  await page.getByLabel('Filter filename').fill('a.ARW');
  await filter.click();
  await expect(page.locator('.library-footer')).toContainText('1 selected');
  await page.keyboard.press('Delete');
  await expect(page.locator('.photo-card')).toHaveCount(0);
  expect(await removeCalls(page, '/photos/a.ARW')).toBe(true);
  expect(await removeCalls(page, '/photos/b.ARW')).toBe(false);
});

test('switching and closing only flush edited fields once', async ({ page }) => {
  await page.addInitScript(nativeBridge(['/photos/a.ARW', '/photos/b.ARW']));
  await page.goto('/');
  await page.getByRole('button', { name: 'Select a.ARW' }).dblclick();
  await page.getByRole('button', { name: 'Rate 3 stars' }).click();
  await page.getByRole('button', { name: 'Edit b.ARW' }).click();
  await page.getByRole('slider', { name: 'Blend with denoised' }).fill('41');
  await page.evaluate(() => (window as any).requestCloseForTest());
  const calls = await page.evaluate(() => (window as any).__libraryCalls);
  expect(calls.some((call: any) => call.command === 'plugin:window|destroy')).toBe(true);
  expect(calls.map((call: any) => call.args?.request)
    .filter((request: any) => request?.operation.endsWith('_save'))
    .map((request: any) => [request.operation, request.path]))
    .toEqual([['library_metadata_save', '/photos/a.ARW'], ['recipe_save', '/photos/b.ARW']]);
});

test('removes library photographs with Delete and the context menu', async ({ page }) => {
  await page.addInitScript(nativeBridge(['/photos/a.ARW', '/photos/b.ARW']));
  await page.goto('/');
  const cards = page.locator('.photo-card');
  await expect(cards).toHaveCount(2);

  await page.getByRole('button', { name: 'Select a.ARW' }).click();
  await page.getByRole('button', { name: 'Preferences' }).click();
  const close = page.locator('.settings-modal').getByRole('button', { name: 'Close' });
  await close.focus();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Backspace');
  await close.click();
  expect(await removeCalls(page, '/photos/a.ARW')).toBe(false);
  await page.keyboard.press('Delete');
  await expect(page.getByRole('button', { name: 'Select a.ARW' })).toHaveCount(0);
  await expect(cards).toHaveCount(1);
  expect(await removeCalls(page, '/photos/a.ARW')).toBe(true);

  await page.getByRole('button', { name: 'Select b.ARW' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove from library' }).click();
  await expect(page.getByRole('button', { name: 'Select b.ARW' })).toHaveCount(0);
  expect(await removeCalls(page, '/photos/b.ARW')).toBe(true);
  await expect(cards).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Alpine lake/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeDisabled();
  await expect(page.locator('.empty-state')).toHaveText('Import pictures or a folder to begin.');
});

for (const operation of ['recipe_save', 'library_metadata_save']) {
  test(`failed ${operation} keeps the whole selection until retry and removal`, async ({ page }) => {
    const paths = ['/photos/a.ARW', '/photos/b.ARW'];
    await page.addInitScript(nativeBridge(paths));
    await page.goto('/');
    const second = page.getByRole('button', { name: 'Select b.ARW' });
    await second.dblclick();
    await page.evaluate(op => { (window as any).failSave = op; }, operation);
    if (operation === 'recipe_save') {
      await page.getByRole('slider', { name: 'Blend with denoised' }).fill('41');
    } else {
      await page.getByRole('button', { name: 'Rate 3 stars' }).click();
    }
    await page.getByRole('button', { name: 'Back to library' }).click();
    await page.getByRole('button', { name: 'Select a.ARW' }).click();
    await second.click({ modifiers: ['Control'] });
    await page.keyboard.press('Delete');
    await expect(page.getByText(/Could not remove photos/)).toBeVisible();
    await expect(page.locator('.photo-card.selected')).toHaveCount(2);
    for (const path of paths) expect(await removeCalls(page, path)).toBe(false);

    await page.evaluate(() => { (window as any).failSave = null; });
    const retry = page.getByRole('button', { name: 'Retry save' });
    await retry.click();
    await expect(retry).toBeHidden();
    const attempts = await page.evaluate(op => (window as any).__libraryCalls
      .map((call: any) => call.args?.request)
      .filter((request: any) => request?.operation === op && request.path === '/photos/b.ARW'), operation);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
    await page.keyboard.press('Delete');
    await expect(page.locator('.photo-card')).toHaveCount(0);
    for (const path of paths) expect(await removeCalls(page, path)).toBe(true);
  });
}

test('header shows the application version instead of the design label', async ({ page }) => {
  await page.addInitScript(nativeBridge([]));
  await page.goto('/');
  await expect(page.locator('.brand small')).toHaveText('v0.1.0');
  await expect(page.getByText('DESIGN PREVIEW')).toHaveCount(0);
});

test('local mask layers inherit the default denoise model', async ({ page }) => {
  await page.addInitScript(nativeBridge(['/photos/a.ARW']));
  await page.goto('/');
  const card = page.getByRole('button', { name: 'Select a.ARW' });
  await expect(card).toBeVisible();
  await card.dblclick();
  await expect(page.locator('.main-photo')).toHaveAttribute('src', /^data:image\/png;base64,/);
  await page.getByRole('button', { name: 'Add mask', exact: true }).click();
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const call = (window as any).__libraryCalls.filter((entry: any) => entry.command === 'process_raw').at(-1);
    return call?.args.recipe.layers[1]?.modelId;
  })).toBe('hf:rawdenoise-okeinla-v1.1');
});

test('a failed recipe load no longer blocks closing', async ({ page }) => {
  await page.addInitScript(() => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
    const callbacks = new Map<number, (event: any) => unknown>();
    let callbackId = 0;
    let closeHandler: (event: any) => unknown = () => {};
    let closeReady = false;
    let destroyed = 0;
    Object.assign(window, {
      isTauri: true,
      __destroyed: () => destroyed,
      __closeReady: () => closeReady,
      __requestClose: () => closeHandler({ event: 'tauri://close-requested', id: 1, payload: null }),
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback: (callback: (event: any) => unknown) => {
          const id = ++callbackId;
          callbacks.set(id, callback);
          return id;
        },
        invoke: async (command: string, args: any) => {
          if (command === 'external_session' || command === 'supersede_previews') return null;
          if (command === 'plugin:event|listen') {
            if (args.event === 'tauri://close-requested') {
              closeHandler = callbacks.get(args.handler)!;
              closeReady = true;
            }
            return callbackId;
          }
          if (command === 'plugin:event|unlisten') return null;
          if (command === 'plugin:window|destroy') { destroyed++; return null; }
          if (command === 'processing_models') return { models: { denoise: [{ id: 'denoise', name: 'Denoise', available: true }], sharpen: [], provider: 'cpu' } };
          if (command === 'render_raw_preview') return { version: 1, width: 100, height: 80, png, quality: 'fast', metadata: { rawWidth: 100, rawHeight: 80 } };
          if (command === 'desktop_control') {
            const request = args.request;
            if (request.operation === 'library_list') return { paths: ['/photos/a.ARW'] };
            if (request.operation === 'preset_list') return { names: [] };
            if (request.operation === 'recipe_load') return { outcome: 'invalid', error: 'Malformed recipe JSON', recipe: null };
            if (request.operation === 'recipe_save') return { saved: true };
            if (request.operation === 'library_metadata' || request.operation === 'library_metadata_save') return { rating: 0, labels: [] };
          }
          throw new Error('Unexpected native command: ' + command);
        },
      },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Select a.ARW' }).dblclick();
  await expect(page.getByText(/Could not restore recipe for .*:.*Malformed recipe JSON/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__closeReady())).toBe(true);
  await page.evaluate(() => (window as any).__requestClose());
  await expect.poll(() => page.evaluate(() => (window as any).__destroyed())).toBe(1);
});
