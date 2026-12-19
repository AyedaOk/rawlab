import { expect, test } from '@playwright/test';

test('library groups fast thumbnails, shows progress during a slow read and continues past errors', async ({ page }) => {
  await page.addInitScript(() => {
    const paths = Array.from({ length: 20 }, (_, i) => `/photos/${i}.ARW`);
    const reads: string[] = [];
    const commits: number[] = [];
    new MutationObserver(records => {
      const count = records.filter(record => (record.target as Element).matches('.photo-card img[src^="data:"]')).length;
      if (count) commits.push(count);
    }).observe(document, { subtree: true, attributeFilter: ['src'] });
    Object.assign(window, { isTauri: true, reads, commits, __TAURI_INTERNALS__: {
      invoke: async (command: string, args: any) => {
        if (command === 'external_session' || command === 'supersede_previews') return null;
        if (command === 'desktop_control') {
          switch (args.request.operation) {
            case 'library_list': return { paths };
            case 'preset_list': return { names: [] };
            case 'library_metadata': return { rating: 0, labels: [] };
            case 'batch_status': return { snapshot: null, jobs: [], completed: 0, remaining: 0 };
          }
        }
        if (command === 'render_raw_preview' && args.background) {
          reads.push(args.path);
          if (args.path === paths[2]) await new Promise(resolve => { (window as any).releaseRead = resolve; });
          if (args.path === paths[3]) throw new Error('broken RAW');
          return { width: 1, height: 1, metadata: {}, png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=' };
        }
        throw new Error(`Unexpected command: ${command}`);
      },
    } });
  });
  await page.goto('/');
  const loaded = page.locator('.photo-card img[src^="data:"]');
  await expect(loaded).toHaveCount(2);
  expect(await page.evaluate(() => (window as any).reads.length)).toBe(3);
  expect(await page.evaluate(() => (window as any).commits)).toEqual([2]);
  await page.evaluate(() => (window as any).releaseRead());
  await expect(page.getByRole('button', { name: 'Select 3.ARW', exact: true })).toContainText('Preview unavailable');
  await expect(loaded).toHaveCount(19);
  expect(await page.evaluate(() => (window as any).reads.length)).toBe(20);
});
