import { expect, test } from '@playwright/test';

test('the 95 house edits plan openings and names a wall the opening crosses', async ({ page }) => {
  await page.goto('/?house=95');
  await expect(page.locator('#house-lock')).toContainText('windows and doors');
  await expect(page.locator('#openings')).toBeHidden();
  await expect(page.locator('#plan-openings')).toBeVisible();
  await expect(page.locator('#plan-part')).toHaveValue('main_2story');

  const before = await page.locator('#plan-opening-list .opening').count();
  await page.locator('#add-plan-window').click();
  await expect(page.locator('#plan-opening-list .opening')).toHaveCount(before + 1);
  const card = page.locator('#plan-opening-list .opening').last();
  await expect(card).toContainText('Window on the front');
  await card.getByLabel('Width').fill('500');
  await expect(card.locator('.opening-warn')).toContainText('Crosses the right edge of the front wall.');

  await card.locator('.opening-remove').click();
  await expect(page.locator('#plan-opening-list .opening')).toHaveCount(before);
});

test('the typed house still edits wing openings', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#openings')).toBeVisible();
  await expect(page.locator('#plan-openings')).toBeHidden();
  await expect(page.locator('#opening-list .opening').first()).toBeVisible();
});
