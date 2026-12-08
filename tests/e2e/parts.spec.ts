import { expect, test } from '@playwright/test';

test('parts can be added, edited, and removed', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#view-caption')).toHaveText('No model yet.');
  await expect(page.locator('#export')).toBeDisabled();
  await expect(page.locator('#model-empty')).toBeVisible();

  await page.getByRole('button', { name: 'Add wing' }).click();
  await expect(page.locator('summary')).toContainText('Main');
  await expect(page.locator('#height')).toBeVisible();
  await expect(page.locator('#width')).toHaveValue('30');
  await expect(page.locator('label', { has: page.locator('#depth') }).locator('.source-mark')).toBeVisible();
  await page.getByRole('button', { name: 'Refresh Model' }).click();
  await expect(page.locator('#view-caption')).toHaveText('30 ft wide × 100 ft deep × 12 ft walls, 6/12 gable');
  await expect(page.locator('#model-dirty')).toBeHidden();

  await page.getByRole('button', { name: 'Add chimney' }).click();
  await expect(page.locator('#rise')).toBeVisible();
  await expect(page.locator('#rise')).toHaveValue('3');
  await expect(page.locator('#openings')).toBeHidden();
  await page.locator('#rise').fill('4');
  await page.getByRole('button', { name: 'Refresh Model' }).click();
  await expect(page.locator('#roof-readout')).toContainText('4 ft above the highest roof');

  await page.getByRole('button', { name: 'Add deck' }).click();
  await expect(page.locator('#floor')).toBeVisible();
  await expect(page.locator('#floor')).toHaveValue('4');
  await page.locator('#floor').fill('11');
  await page.getByRole('button', { name: 'Refresh Model' }).click();
  await expect(page.locator('#view-caption')).toContainText('floor at 11 ft');

  await page.getByRole('button', { name: 'Add wing' }).click();
  await expect(page.locator('#height')).toBeVisible();
  await page.locator('#part-name').fill('left');
  await page.locator('#width').fill('22');
  await page.getByRole('button', { name: 'Refresh Model' }).click();
  await expect(page.locator('summary', { hasText: 'left' })).toBeVisible();
  await expect(page.locator('#view-caption')).toContainText('22 ft wide');
  await expect(page.locator('#export-note')).toContainText('Wall footprint');

  await page.getByRole('button', { name: 'Remove left' }).click();
  await page.getByRole('button', { name: 'Remove Deck 1' }).click();
  await page.getByRole('button', { name: 'Remove Chimney 1' }).click();
  await page.getByRole('button', { name: 'Refresh Model' }).click();
  await expect(page.locator('#part-name')).toHaveValue('Main');
  await expect(page.locator('#view-caption')).toHaveText('30 ft wide × 100 ft deep × 12 ft walls, 6/12 gable');
  await expect(page.locator('#export-note')).toContainText('975.36 × 594.36 × 3108.96 cm');
});
