import { expect, test } from '@playwright/test';

import { scenarios, setDisclosures } from './helpers/populated-tabs.mjs';

async function measure(page, checkHeight) {
  return page.evaluate(async ({ vertical, viewport }) => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    const violations = [];
    function check(name, width, height, availableWidth, availableHeight) {
      if (width > availableWidth) violations.push(`${name}: width ${width} > ${availableWidth}px`);
      if (vertical && height > availableHeight) violations.push(`${name}: height ${height} > ${availableHeight}px`);
    }
    const doc = document.scrollingElement;
    check('page', doc.scrollWidth, doc.scrollHeight,
      Math.min(viewport.width, doc.clientWidth), Math.min(viewport.height, doc.clientHeight));
    for (const el of document.querySelectorAll('main *, footer *')) {
      if (!(el instanceof HTMLElement) || !el.clientWidth || !el.clientHeight ||
          !el.checkVisibility() || el.closest('.sr-only, input, select, textarea')) continue;
      const css = getComputedStyle(el);
      // Responsive tables keep their header accessible using a clipped one-pixel box.
      if (el.clientWidth <= 1 && el.clientHeight <= 1 && (css.clipPath !== 'none' || css.clip !== 'auto')) continue;
      const name = el.getAttribute('aria-label') || el.id || el.classList[0] || el.tagName;
      // A clipped card or independently scrolling panel also hides content from the viewport.
      check(name, css.overflowX === 'visible' ? 0 : el.scrollWidth,
        css.overflowY === 'visible' ? 0 : el.scrollHeight, el.clientWidth, el.clientHeight);
    }
    return violations;
  }, { vertical: checkHeight, viewport: page.viewportSize() });
}

test('all populated tabs fit the viewport', async ({ page, isMobile }) => {
  test.setTimeout(120_000);
  for (const [tab, populate] of Object.entries(scenarios)) {
    await test.step(tab, async () => {
      await page.goto('./');
      // Fail on a new tab until it has a populated fixture.
      expect((await page.getByRole('tab').allTextContents()).sort()).toEqual(Object.keys(scenarios).sort());
      await page.locator('#patient-weight').fill('10');
      await page.getByRole('tab', { name: tab, exact: true }).click();
      const panel = page.getByRole('tabpanel').locator(':scope > div:visible');
      for await (const state of populate(panel)) {
        await test.step(state, async () => {
          // TODO: Redesign step-by-step calculations to fit fully expanded on desktop.
          await setDisclosures(panel, isMobile);
          if (tab === 'CRI Calculator' && !isMobile) {
            for (const row of ['#cri-med, #cri-rate, #cri-final-conc', '#cri-dose, #cri-duration, #cri-fluid-limit']) {
              const tops = await panel.locator(row).evaluateAll(fields => fields.map(field => field.getBoundingClientRect().top));
              expect(Math.max(...tops) - Math.min(...tops), `row alignment for ${row}`).toBeLessThan(1);
            }
          }
          const fields = panel.locator('input:not([type=radio]):visible:enabled, select:visible:enabled, textarea:visible:enabled');
          const empty = await fields.evaluateAll(elements => elements.filter(el => {
            const row = el.closest('.batch-patient-row');
            return !el.value && !(row && !row.nextElementSibling);
          }).map(el => el.id || el.getAttribute('aria-label') || el.outerHTML));
          expect(empty, 'unfilled layout fixture').toEqual([]);
          expect.soft(await measure(page, !isMobile), 'viewport overflow').toEqual([]);
        });
      }
    });
  }
});
