import { expect, test } from '@playwright/test';

test('the 95 house edits plan openings and names a wall the opening crosses', async ({ page }) => {
  await page.goto('/?house=95');
  await expect(page.locator('#house-lock')).toContainText('windows below');
  await expect(page.locator('#openings')).toBeHidden();
  await expect(page.locator('#plan-openings')).toBeVisible();
  await expect(page.locator('#plan-part')).toHaveValue('main_2story');

  const cards = page.locator('#plan-opening-list .opening');
  await expect(cards).toHaveCount(6);
  await expect(cards.nth(0)).toContainText('Door on the front');
  await expect(cards.nth(1)).toContainText('Window on the front');
  await expect(cards.nth(1).getByLabel('Width')).toHaveValue('4');
  await expect(cards.nth(2)).toContainText('Window on the front');
  await expect(cards.nth(3)).toContainText('Window on the rear');
  await expect(cards.nth(4)).toContainText('Window on the rear');
  await expect(cards.nth(5)).toContainText('Garage door on the rear');

  const card = cards.nth(1);
  await card.getByLabel('Width').fill('80');
  await expect(card.locator('.opening-warn')).toContainText('Crosses the right edge of the front wall.');
});

test('the typed house still edits wing openings', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#openings')).toBeVisible();
  await expect(page.locator('#plan-openings')).toBeHidden();
  await expect(page.locator('#opening-list .opening').first()).toBeVisible();
});
