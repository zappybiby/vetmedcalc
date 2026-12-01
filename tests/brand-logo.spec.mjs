import { expect, test } from '@playwright/test';

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, 'The brand logo is shown in the desktop header.');
});

test('each logo renders its decorations and seasonal headwear', async ({ page }) => {
  const seasons = {
    'new-year': '01-01', 'super-bowl': '02-08', valentines: '02-14',
    easter: '04-05', 'earth-day': '04-22', 'fourth-of-july': '07-04',
    regular: '08-01', halloween: '10-31', thanksgiving: '11-26', christmas: '12-01',
  };
  for (const [season, date] of Object.entries(seasons)) {
    await test.step(season, async () => {
      await page.clock.setFixedTime(new Date(`2026-${date}T16:00:00`));
      await page.goto('./');
      const logo = page.getByRole('img', { name: "Brian's VetMedCalc" });
      await expect(logo).toHaveAttribute('data-season', season);
      await expect(logo.locator('.decoration')).toHaveCount(season === 'regular' ? 1 : 4);
      if (season !== 'regular') await expect(logo.locator('use[href$="#headwear"]')).toBeVisible();
      for (const decoration of await logo.locator('.decoration').all()) {
        await expect(decoration).toBeVisible();
      }
    });
  }
});

test('hover pauses and resumes the snowflakes at the same frame', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T12:00:00'));
  await page.goto('./');
  const logo = page.getByRole('img', { name: "Brian's VetMedCalc" });
  const flake = logo.locator('.decoration').first();
  const hat = logo.locator('use[href$="#headwear"]');
  await expect(hat).toBeVisible();
  const hatAtRest = await hat.boundingBox();
  const flakeAtRest = await flake.boundingBox();
  const animation = await flake.evaluateHandle(el => el.getAnimations()[0]);
  expect(await animation.evaluate(a => a.playState)).toBe('paused');
  await logo.hover();
  await expect.poll(() => animation.evaluate(a => a.currentTime)).toBeGreaterThan(400);
  expect(await flake.boundingBox()).not.toEqual(flakeAtRest);
  expect(await hat.boundingBox()).toEqual(hatAtRest);

  await page.mouse.move(0, 0);
  const pausedAt = await animation.evaluate(async a => {
    await a.ready;
    return a.currentTime;
  });
  expect(await animation.evaluate(a => a.playState)).toBe('paused');
  const pausedPosition = await flake.boundingBox();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await animation.evaluate(a => a.currentTime)).toBe(pausedAt);
  expect(await flake.boundingBox()).toEqual(pausedPosition);
  await logo.hover();
  expect(await animation.evaluate(async a => {
    await a.ready;
    return a.currentTime;
  })).toBeGreaterThanOrEqual(pausedAt);
  await expect.poll(() => animation.evaluate(a => a.currentTime)).toBeGreaterThan(pausedAt);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await logo.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  expect(await flake.boundingBox()).toEqual(flakeAtRest);
});
