import { test, expect, type Page } from '@playwright/test';
import { runSql } from '../db/sql';

/*
 * Doctor cards must all be the same height whatever the doctor's details are, and specialty photos
 * must stay a modest size. Adds two published doctors tagged `e2e-card-` (one with every field at
 * its longest, one with nothing optional) so the grid has rows of mixed content; db/cleanup.sql
 * removes them if the run dies before afterAll.
 */

const LONG = 'Dr. Bartholomew Alexander Maximilian Shrestha-Rajbhandari';

test.describe.configure({ mode: 'serial' });

test.describe('cards have consistent sizes', () => {
  test.beforeAll(() => {
    runSql(`
      INSERT INTO doctors (slug, full_name, specialty_id, nmc_registration_number, status, availability_status, sort_order)
      SELECT 'e2e-card-long', '${LONG}', (SELECT id FROM specialties WHERE deleted_at IS NULL ORDER BY sort_order LIMIT 1),
             'NMC-123456789012345678901234567890', 'published', 'accepting', 0;
      INSERT INTO doctors (slug, full_name, status, availability_status, sort_order)
      VALUES ('e2e-card-short', 'Dr. Om', 'published', 'accepting', 0);
      SET @d = (SELECT id FROM doctors WHERE slug = 'e2e-card-long');
      INSERT INTO doctor_qualifications (doctor_id, qualification, sort_order) VALUES
        (@d, 'MBBS, MD Internal Medicine (Tribhuvan University Institute of Medicine)', 1),
        (@d, 'DM Nephrology, Fellowship in Interventional Nephrology and Transplant Medicine', 2);
      INSERT INTO doctor_schedules (doctor_id, day_of_week, start_time, end_time, location_label, sort_order) VALUES
        (@d, 1, '08:00', '12:00', 'Main Clinic, Second Floor Consultation Room Number Four', 1),
        (@d, 3, '14:00', '18:00', 'Branch Clinic Near Traffic Chowk Opposite the Bus Park', 2),
        (@d, 5, '09:00', '13:00', 'Main Clinic, Second Floor Consultation Room Number Four', 3);`);
  });

  test.afterAll(() => {
    runSql(`DELETE FROM doctors WHERE slug LIKE 'e2e-card-%';`);
  });

  async function cardHeights(page: Page, selector: string) {
    return page.locator(selector).evaluateAll((els) => els
      .filter((e) => (e as HTMLElement).offsetParent !== null)
      .map((e) => Math.round(e.getBoundingClientRect().height)));
  }

  for (const width of [1440, 1000, 390]) {
    test(`doctor cards are one height at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/doctors');
      await expect(page.getByRole('heading', { name: LONG })).toBeAttached();
      const heights = await cardHeights(page, '.doc-grid .doc-card');
      expect(heights.length, 'cards rendered').toBeGreaterThanOrEqual(3);
      // Side by side (2+ columns) they must match; stacked on a phone each card keeps its own height.
      if (width > 560) expect(Math.max(...heights) - Math.min(...heights), `card heights ${heights.join(', ')}`).toBeLessThanOrEqual(1);

      // Long text is clamped inside the card, not spilling out of it.
      const spill = await page.locator('.doc-grid .doc-card').evaluateAll((cards) => cards.flatMap((card) => {
        const c = card.getBoundingClientRect();
        return [...card.querySelectorAll<HTMLElement>('h3, .doc-qual, .doc-reg, .doc-hours, .doc-actions')]
          .filter((el) => { const r = el.getBoundingClientRect(); return r.right > c.right + 1 || r.bottom > c.bottom + 1; })
          .map((el) => el.className || el.tagName);
      }));
      expect(spill, 'text inside its card').toEqual([]);
      await page.screenshot({ path: `screenshots/cards/doctors-${width}.png`, fullPage: true });
    });

    test(`home doctor cards are one height at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      const heights = await cardHeights(page, '.doc-grid-home .doc-card');
      expect(Math.max(...heights) - Math.min(...heights), `card heights ${heights.join(', ')}`).toBeLessThanOrEqual(1);
    });

    test(`specialty photos are a modest, equal size at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/specialties');
      const boxes = await page.locator('.spec-media .photo-ph').evaluateAll((els) => els.map((e) => {
        const r = e.getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height) };
      }));
      expect(boxes.length).toBeGreaterThan(0);
      const max = width >= 1000 ? 440 : 520;
      for (const b of boxes) expect(b.w, `photo width at ${width}px`).toBeLessThanOrEqual(Math.min(max, width));
      expect(new Set(boxes.map((b) => `${b.w}x${b.h}`)).size, `photo sizes ${JSON.stringify(boxes)}`).toBe(1);
      await page.screenshot({ path: `screenshots/cards/specialties-${width}.png`, fullPage: true });
    });
  }
});
