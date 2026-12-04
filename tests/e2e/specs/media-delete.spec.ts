import { test, expect } from '@playwright/test';
import { runSql } from '../db/sql';
import { AUTH_FILE } from './helpers';

test.use({ storageState: AUTH_FILE });

// 1x1 PNG; tagged e2e-img- so db/cleanup.sql removes the row if the test dies midway.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('an image can be deleted from the media list and stops showing on the site', async ({ page }) => {
  await page.goto('/cms/media.php');
  await page.locator('#image').setInputFiles({ name: 'e2e-delete.png', mimeType: 'image/png', buffer: PNG });
  await page.locator('#alt_text').fill('e2e-img-delete');
  await page.locator('#title_text').fill('e2e-img-delete');
  await Promise.all([
    page.waitForURL(/media\.php\?edit=\d+/),
    page.locator('#image').evaluate((el) => (el as HTMLInputElement).form!.requestSubmit()),
  ]);
  const id = Number(new URL(page.url()).searchParams.get('edit'));
  expect(id).toBeGreaterThan(0);

  // Put it on the first published doctor so deletion is checked against a page that uses it.
  const [docId, oldPhoto] = runSql(`SELECT CONCAT(id, ':', IFNULL(photo_id, 'NULL')) FROM doctors WHERE deleted_at IS NULL AND status = 'published' ORDER BY sort_order, full_name LIMIT 1;`)
    .trim().split('\n').pop()!.split(':');
  runSql(`UPDATE doctors SET photo_id = ${id} WHERE id = ${Number(docId)};`);
  try {
    const path = runSql(`SELECT file_path FROM media_assets WHERE id = ${id};`).trim().split('\n').pop()!;
    await page.goto('/doctors');
    await expect(page.locator(`img[src*="${path}"]`).first()).toBeAttached();

    // The button must be visible without scrolling the table sideways, even on a phone.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/cms/media.php');
    const del = page.getByRole('button', { name: 'Delete e2e-img-delete' });
    const [b, wrap] = await Promise.all([del.boundingBox(), page.locator('.table-wrap').boundingBox()]);
    expect(b!.x + b!.width, 'Delete button inside the visible table area').toBeLessThanOrEqual(wrap!.x + wrap!.width);
    page.once('dialog', (d) => d.accept());
    await Promise.all([
      page.waitForURL(/media\.php$/),
      page.getByRole('button', { name: 'Delete e2e-img-delete' }).click(),
    ]);
    await expect(page.getByText('Image deleted.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete e2e-img-delete' })).toHaveCount(0);
    expect(runSql(`SELECT deleted_at IS NOT NULL FROM media_assets WHERE id = ${id};`).trim().split('\n').pop()).toBe('1');

    await page.goto('/doctors');
    await expect(page.locator(`img[src*="${path}"]`)).toHaveCount(0);
    const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src));
    expect(broken, 'no broken images after delete').toEqual([]);
  } finally {
    runSql(`UPDATE doctors SET photo_id = ${oldPhoto === 'NULL' ? 'NULL' : Number(oldPhoto)} WHERE id = ${Number(docId)};`);
  }
});
