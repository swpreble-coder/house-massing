import { expect, test } from '@playwright/test';

test('wings, chimneys, and decks can be added and removed', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#view-caption')).toHaveText('30 ft wide × 100 ft deep × 12 ft walls, 6/12 gable');
  await expect(page.getByRole('button', { name: "Main — 30' × 100' × 12'" })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#rise-field')).toBeHidden();

  await page.getByRole('button', { name: 'Add chimney' }).click();
  await expect(page.locator('#rise-field')).toBeVisible();
  await expect(page.locator('#rise')).toHaveValue('3');
  await expect(page.locator('#openings')).toBeHidden();
  await expect(page.locator('#view-caption')).toContainText('Chimney 1');
  await page.locator('#rise').fill('4');
  await page.getByRole('button', { name: 'Refresh Model' }).click();
  await expect(page.locator('#roof-readout')).toContainText('4 ft above the highest roof');

  await page.getByRole('button', { name: 'Add deck' }).click();
  await expect(page.locator('#floor-field')).toBeVisible();
  await expect(page.locator('#floor')).toHaveValue('4');
  await expect(page.locator('#view-caption')).toContainText('Deck 1, floor at 4 ft');
  await page.locator('#floor').fill('11');
  await page.getByRole('button', { name: 'Refresh Model' }).click();
  await expect(page.locator('#view-caption')).toContainText('floor at 11 ft');

  await page.getByRole('button', { name: 'Add wing' }).click();
  await expect(page.locator('#height-field')).toBeVisible();
  await expect(page.getByRole('button', { name: "W2 — 16' × 20' × 12'" })).toHaveAttribute('aria-expanded', 'true');
  await page.locator('#part-name').fill('left');
  await page.locator('#width').fill('22');
  await expect(page.getByRole('button', { name: "Left — 22' × 20' × 12'" })).toBeVisible();
  await page.getByRole('button', { name: 'Refresh Model' }).click();
  await expect(page.locator('#view-caption')).toContainText('22 ft wide');
  await expect(page.locator('#export-note')).toContainText('Wall footprint');

  await page.locator('#remove-part').click();
  await expect(page.getByRole('button', { name: "Main — 30' × 100' × 12'" })).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Deck 1' }).click();
  await page.locator('#remove-part').click();
  await page.getByRole('button', { name: 'Chimney 1' }).click();
  await page.locator('#remove-part').click();
  await expect(page.locator('#view-caption')).toHaveText('30 ft wide × 100 ft deep × 12 ft walls, 6/12 gable');
  await expect(page.locator('#export-note')).toContainText('975.36 × 594.36 × 3108.96 cm');
});
