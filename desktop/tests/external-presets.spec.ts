import { expect, test, type Page } from '@playwright/test';

async function openExternal(page: Page, unreadable = false) {
  await page.addInitScript((unreadable) => {
    const recipe = (blend: number) => ({ layers: [{ id: 0, name: 'Global', blend, marks: [], points: [] }] });
    const pending: Record<string, () => void> = {};
    Object.assign(window, { isTauri: true, pending, __TAURI_INTERNALS__: {
      invoke: async (command: string, args: any) => {
        if (command === 'external_session') return { mode: 'single', sources: ['/a.ARW'], output: '/a.dng', recipeSource: '/source.ARW' };
        if (command === 'plugin:dialog|open') return ['/b.ARW'];
        if (command === 'plugin:fs|stat') return { size: 64, mtime: null };
        if (command === 'plugin:path|basename') return 'b.ARW';
        if (command === 'render_raw_preview') return { width: 100, height: 100, metadata: {rawWidth:100, rawHeight:100},
          png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=' };
        if (command === 'processing_models') return { models: { denoise: [], sharpen: [], provider: 'cpu' } };
        if (command !== 'desktop_control') return null;
        const request = args.request;
        switch (request.operation) {
          case 'library_list': return { paths: [] };
          case 'library_metadata': return { rating: 0, labels: [] };
          case 'preset_list': return { names: ['First', 'Second'] };
          case 'recipe_load':
            if (request.path === '/b.ARW') return { recipe: recipe(37) };
            if (request.path === '/a.ARW') return { recipe: recipe(22) };
            return unreadable ? { outcome: 'unreadable', error: 'read failed' } : { recipe: null };
          case 'preset_load':
            if (request.width === 100) await new Promise<void>(resolve => { pending[request.name] = resolve; });
            return { recipe: { ...recipe(request.name === 'First' ? 41 : 62), chromaticAberration: true, lensCorrection: true } };
          default: return {};
        }
      },
    } });
  }, unreadable);
  await page.goto('/');
  return page.getByRole('slider', { name: 'Blend with denoised' });
}

test('external read failure blocks edits until the photo recipe is restored', async ({page}) => {
  const blend = await openExternal(page, true);
  await expect(page.getByText(/read failed/)).toBeVisible();
  await expect(blend).toBeDisabled();
  const exportButton = page.getByRole('button', {name: /Export.*Darktable/});
  await expect(exportButton).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Presets', exact: true})).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Reset settings'})).toBeDisabled();
  await page.getByRole('button', {name: 'Retry restore'}).click();
  await expect(blend).toHaveValue('22');
  await expect(blend).toBeEnabled();
  await expect(exportButton).toBeEnabled();
});

test('another imported RAW cannot replace the Darktable single export', async ({page}) => {
  const blend = await openExternal(page);
  await expect(blend).toHaveValue('22');
  await page.getByRole('button', {name: 'Library', exact: true}).click();
  await page.getByRole('button', {name: 'Import Pictures', exact: true}).click();
  await page.getByRole('button', {name: 'Select b.ARW', exact: true}).dblclick();
  await expect(blend).toHaveValue('37');
  await expect(blend).toBeEnabled();
  await expect(page.getByRole('button', {name: /Export.*Darktable/})).toBeDisabled();
});

test('applying a preset restores both optics settings', async ({page}) => {
  const blend = await openExternal(page);
  await expect(blend).toHaveValue('22');
  await page.getByRole('button', {name: 'Presets', exact: true}).click();
  await page.locator('.preset-choice').filter({hasText: 'First'}).click();
  await page.waitForFunction(() => !!(window as any).pending.First);
  await page.evaluate(() => (window as any).pending.First());
  await expect(blend).toHaveValue('41');
  for (const name of ['Chromatic aberration', 'Lens correction']) {
    await expect(page.getByRole('group', {name}).getByRole('button', {name: 'On', exact: true})).toHaveAttribute('aria-pressed', 'true');
  }
});

test('missing external recipe falls back to the photo and late presets respect newer choices and edits', async ({page}) => {
  const blend = await openExternal(page);
  await expect(blend).toHaveValue('22');
  await page.getByRole('button', {name: 'Presets', exact: true}).click();
  const choose = async (name: string) => {
    await page.locator('.preset-choice').filter({hasText: name}).click();
    await page.waitForFunction(name => !!(window as any).pending[name], name);
  };
  await choose('First');
  await choose('Second');
  const release = (name: string) => page.evaluate(async name => {
    (window as any).pending[name]();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, name);
  await release('First');
  await expect(blend).toHaveValue('22');
  await blend.fill('85');
  await release('Second');
  await expect(blend).toHaveValue('85');
});
