import { test, expect, type Page } from '@playwright/test';
import { runSql } from '../db/sql';
import { AUTH_FILE, openSection, saveSection, resetSection } from './helpers';

test.use({ storageState: AUTH_FILE });

/*
 * Uploads images of very different shapes and sizes through CMS > Media, assigns each one to every
 * CMS image slot (doctor photo, specialty image, blog featured image, home hero + about photo, about intro photo,
 * header/footer logo), and checks that every public image fills its frame without stretching it
 * or the frame. Media rows are tagged `e2e-img-` and removed by db/cleanup.sql.
 */

const VARIANTS = [
  { name: 'tiny-square', w: 40, h: 40, type: 'image/png' },
  { name: 'portrait-tall', w: 600, h: 1800, type: 'image/jpeg' },
  { name: 'panorama-wide', w: 3000, h: 500, type: 'image/jpeg' },
  { name: 'high-res', w: 4000, h: 3000, type: 'image/jpeg' },
  { name: 'webp-landscape', w: 1200, h: 900, type: 'image/webp' },
] as const;

type Variant = (typeof VARIANTS)[number];
const WIDTHS = [1440, 390];
const PAGES = ['/', '/about', '/doctors', '/specialties', '/blog'];

/** Draws a labelled test card in the browser and returns the encoded file bytes. */
async function makeImage(page: Page, v: Variant): Promise<Buffer> {
  const b64 = await page.evaluate(({ w, h, type, name }) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d')!;
    const g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#286963'); g.addColorStop(1, '#FFCC2A');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.strokeStyle = '#ffffff'; x.lineWidth = Math.max(2, Math.min(w, h) / 40);
    x.strokeRect(0, 0, w, h);
    x.beginPath(); x.arc(w / 2, h / 2, Math.min(w, h) / 3, 0, Math.PI * 2); x.stroke();
    x.fillStyle = '#ffffff'; x.font = `${Math.max(8, Math.min(w, h) / 8)}px sans-serif`;
    x.textAlign = 'center'; x.fillText(`${name} ${w}x${h}`, w / 2, h / 2);
    return c.toDataURL(type, 0.8).split(',')[1];
  }, v);
  return Buffer.from(b64, 'base64');
}

/** Uploads through CMS > Media and returns the new media id. */
async function upload(page: Page, v: Variant): Promise<number> {
  await page.goto('/cms/media.php');
  const ext = v.type.split('/')[1].replace('jpeg', 'jpg');
  await page.locator('#image').setInputFiles({ name: `e2e-${v.name}.${ext}`, mimeType: v.type, buffer: await makeImage(page, v) });
  await page.locator('#alt_text').fill(`e2e-img-${v.name}`);
  await page.locator('#title_text').fill(`e2e-img-${v.name}`);
  await Promise.all([
    page.waitForURL(/media\.php\?edit=\d+/),
    page.locator('#image').evaluate((el) => (el as HTMLInputElement).form!.requestSubmit()),
  ]);
  const id = Number(new URL(page.url()).searchParams.get('edit'));
  expect(id, `upload of ${v.name} created a media row`).toBeGreaterThan(0);
  return id;
}

async function setImage(page: Page, slug: string, key: string, field: string, id: number) {
  const panel = await openSection(page, slug, key);
  await panel.locator(`#f-${key}-${field}`).selectOption(String(id));
  await saveSection(panel);
}

/** Every rendered image must fill its frame, keep the frame's own aspect ratio, and not be distorted. */
async function checkImages(page: Page, where: string) {
  const problems = await page.evaluate(() => {
    const out: string[] = [];
    const frames = '.doc-photo, .post-photo, .featured-photo, .photo-ph, .about-photo, .brand, .footer-brand';
    document.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
      const frame = img.closest(frames) as HTMLElement | null;
      if (!frame || !img.getBoundingClientRect().width) return;
      const id = `${frame.className.split(' ')[0]} <img src=${img.getAttribute('src')}>`;
      if (!img.complete || img.naturalWidth === 0) { out.push(`${id}: did not load`); return; }
      const fit = getComputedStyle(img).objectFit;
      const logo = frame.matches('.brand, .footer-brand');
      if (fit !== (logo ? 'contain' : 'cover')) out.push(`${id}: object-fit ${fit}`);
      if (logo) return;
      const f = frame.getBoundingClientRect();
      const r = img.getBoundingClientRect();
      if (Math.abs(r.width - f.width) > 2 || Math.abs(r.height - f.height) > 2)
        out.push(`${id}: image ${r.width.toFixed(0)}x${r.height.toFixed(0)} does not fill frame ${f.width.toFixed(0)}x${f.height.toFixed(0)}`);
      const ar = getComputedStyle(frame).aspectRatio;
      const m = ar.match(/([\d.]+)\s*\/\s*([\d.]+)/);
      if (m) {
        const want = f.width * Number(m[2]) / Number(m[1]);
        if (Math.abs(f.height - want) > 2) out.push(`${id}: frame stretched to ${f.height.toFixed(0)}px tall, its ${ar} ratio wants ${want.toFixed(0)}px`);
      }
      if (r.right > innerWidth + 1) out.push(`${id}: overflows the viewport`);
    });
    return out;
  });
  expect(problems, `image fit on ${where}`).toEqual([]);
}

test.describe.configure({ mode: 'serial' });

test.describe('CMS photos of any size fit their frames', () => {
  let original = '';

  test.beforeAll(() => {
    // The first published doctor / specialty / featured post get the test images; remember their own.
    original = runSql(`SELECT CONCAT_WS(',',
      (SELECT CONCAT(id, ':', IFNULL(photo_id, 'NULL')) FROM doctors WHERE deleted_at IS NULL AND status = 'published' ORDER BY sort_order, full_name LIMIT 1),
      (SELECT CONCAT(id, ':', IFNULL(image_id, 'NULL')) FROM specialties WHERE deleted_at IS NULL AND status = 'published' ORDER BY sort_order, title LIMIT 1));`).trim().split('\n').pop()!;
    runSql(`CREATE TABLE IF NOT EXISTS e2e_img_posts AS SELECT id, featured_image_id FROM blog_posts;`);
  });

  test.afterAll(() => {
    const [doc, spec] = original.split(',').map((p) => p.split(':'));
    const n = (s: string) => (s === 'NULL' ? 'NULL' : String(Number(s)));
    runSql(`UPDATE doctors SET photo_id = ${n(doc[1])} WHERE id = ${Number(doc[0])};
      UPDATE specialties SET image_id = ${n(spec[1])} WHERE id = ${Number(spec[0])};
      UPDATE blog_posts p JOIN e2e_img_posts b ON b.id = p.id SET p.featured_image_id = b.featured_image_id;
      DROP TABLE e2e_img_posts;`);
  });

  for (const v of VARIANTS) {
    test(`${v.name} (${v.w}x${v.h}, ${v.type})`, async ({ page }) => {
      test.setTimeout(120_000);
      const id = await upload(page, v);
      const [doc, spec] = original.split(',').map((p) => Number(p.split(':')[0]));
      runSql(`UPDATE doctors SET photo_id = ${id} WHERE id = ${doc};
        UPDATE specialties SET image_id = ${id} WHERE id = ${spec};
        UPDATE blog_posts SET featured_image_id = ${id};`);
      try {
        await setImage(page, 'home', 'hero', 'primary_media_id', id);
        await setImage(page, 'home', 'about', 'primary_media_id', id);
        await setImage(page, 'about', 'intro', 'primary_media_id', id);
        await setImage(page, 'global', 'header', 'logo', id);
        await setImage(page, 'global', 'footer', 'logo', id);
        const post = runSql(`SELECT slug FROM blog_posts WHERE status = 'published' ORDER BY is_featured DESC, published_at DESC LIMIT 1;`).trim().split('\n').pop();
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          for (const p of [...PAGES, `/blog/${post}`]) {
            await page.goto(p);
            await page.evaluate(() => Promise.all([...document.images].map((i) => { i.loading = 'eager'; return i.decode().catch(() => {}); })));
            await checkImages(page, `${p} @${width}`);
            if (p === '/') {
              const bg = await page.locator('.hero').evaluate((e) => getComputedStyle(e).backgroundImage + ' ' + getComputedStyle(e).backgroundSize);
              expect(bg, 'hero uses the CMS image, sized to cover').toMatch(/uploads\/media\/.+cover/);
            }
            await page.screenshot({ path: `screenshots/images/${v.name}${p.replace(/\W+/g, '-')}-${width}.png`, fullPage: false });
          }
        }
      } finally {
        for (const [slug, key] of [['home', 'hero'], ['home', 'about'], ['about', 'intro'], ['global', 'header'], ['global', 'footer']])
          await resetSection(page, slug, key);
      }
    });
  }
});
