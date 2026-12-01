import { expect, test } from '@playwright/test';

import { scenarios, setDisclosures } from './helpers/populated-tabs.mjs';

async function measure(page, checkHeight) {
  return page.evaluate(async ({ vertical, viewport }) => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    const violations = [];
    function check(name, width, height, availableWidth, availableHeight) {
      if (width > availableWidth + 1) violations.push(`${name}: width ${width} > ${availableWidth}px`);
      if (vertical && height > availableHeight + 1) violations.push(`${name}: height ${height} > ${availableHeight}px`);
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

for (const [tab, populate] of Object.entries(scenarios)) {
  test(`${tab} fits the viewport with populated results`, async ({ page, isMobile }) => {
    await page.goto('./');
    // Fail on a new tab until it has a populated fixture.
    expect((await page.getByRole('tab').allTextContents()).sort()).toEqual(Object.keys(scenarios).sort());
    await page.locator('#patient-weight').fill('10');
    await page.getByRole('tab', { name: tab, exact: true }).click();
    const panel = page.getByRole('tabpanel').locator(':scope > div:visible');
    for await (const state of populate(panel)) {
      await setDisclosures(panel, true);
      const fields = panel.locator('input:visible:enabled, select:visible:enabled, textarea:visible:enabled');
      const empty = await fields.evaluateAll(elements => elements.filter(el => {
        const row = el.closest('.batch-patient-row');
        return !el.value && !(row && !row.nextElementSibling);
      }).map(el => el.id || el.getAttribute('aria-label') || el.outerHTML));
      expect(empty, `${state}: unfilled layout fixture`).toEqual([]);
      expect.soft(await measure(page, false), `${state}: expanded horizontal overflow`).toEqual([]);
      if (!isMobile) {
        // TODO: Redesign step-by-step calculations to fit fully expanded on desktop.
        await setDisclosures(panel, false);
        expect.soft(await measure(page, true), `${state}: desktop overflow`).toEqual([]);
      }
    }
  });
}
