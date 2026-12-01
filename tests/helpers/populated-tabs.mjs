import { expect } from '@playwright/test';

async function fill(panel, values) {
  for (const [selector, value] of Object.entries(values)) {
    await panel.locator(selector).fill(String(value));
  }
}

// Each state yields after its results appear so an empty form cannot pass for an expanded one.
export const scenarios = {
  async *'CRI calculator'(p) {
    await p.locator('#cri-med').selectOption('custom');
    await fill(p, { '#cri-custom-name': 'Example medication', '#cri-custom-concentration': 1,
      '#cri-dose': 0.01, '#cri-duration': 12, '#cri-rate': 2, '#cri-fluid-limit': 24 });
    await p.getByText('Instruction', { exact: true }).waitFor();
    yield 'custom medication at target rate';
    await p.getByRole('button', { name: 'Concentration', exact: true }).click();
    await p.locator('#cri-final-conc').fill('0.05');
    await p.getByText('Instruction', { exact: true }).waitFor();
    yield 'custom medication at target concentration';
  },
  async *'Multi-Drug CRI'(p) {
    await fill(p, { '#drugbag-bag': 250, '#drugbag-time': 20 });
    await p.getByRole('button', { name: 'Add medication' }).click();
    await p.locator('#drugbag-drug-0').selectOption('custom');
    await p.locator('#drugbag-drug-1').selectOption('norepinephrine-1');
    await fill(p, { '#drugbag-name-0': 'Example medication', '#drugbag-stock-0': 1,
      '#drugbag-dose-0': 0.02, '#drugbag-dose-1': 0.2 });
    const calculate = p.getByRole('button', { name: 'Calculate', exact: true });
    if (await calculate.isVisible()) await calculate.click();
    await p.getByRole('table', { name: 'Medication preparation' }).waitFor();
    yield 'two medications at a set rate';
    await p.getByRole('switch', { name: 'Calculation mode' }).click();
    await p.locator('#drugbag-time').fill('12');
    if (await calculate.isVisible()) await calculate.click();
    await p.getByRole('table', { name: 'Medication preparation' }).waitFor();
    yield 'two medications for a set duration';
  },
  async *'Ins / outs'(p) {
    await fill(p, { '#io-duration': 6, '#ins-total': 120, '#out-total': 40 });
    await p.getByLabel('Ins and outs results').waitFor();
    yield 'total intake';
    await p.getByRole('switch', { name: 'Fluid in rate mode' }).click();
    await p.locator('#ins-rate').fill('20');
    yield 'hourly intake';
  },
  async *'Tube Feeding'(p) {
    await p.getByLabel(/Diet density/).fill('0.9');
    await p.getByLabel('RER factor').fill('1');
    await p.getByLabel('Interval (hours)').fill('6');
    await p.locator('summary').waitFor();
    yield 'intermittent';
    await p.getByRole('switch', { name: 'Feeding mode' }).click();
    await p.getByRole('heading', { name: 'Continuous rate' }).waitFor();
    yield 'continuous';
  },
  async *'Food calc'(p) {
    await p.getByLabel('RER factor').fill('1');
    await p.getByLabel('Interval (hours)').fill('6');
    await p.getByLabel('Custom kcal/can').fill('225');
    await p.getByRole('table', { name: 'Food portions' }).waitFor();
    yield 'dog and custom food';
    await p.getByRole('switch', { name: 'Species' }).click();
    yield 'cat and custom food';
  },
  async *'KPhos/KCl'(p) {
    await fill(p, { '#kphos-phos-target': 0.01, '#kphos-k-target': 30,
      '#kphos-main-bag-volume': 500, '#kphos-main-fluid-rate': 20 });
    await p.getByLabel('Preparation and delivery').waitFor();
    yield 'both targets in bag';
    await p.getByRole('switch', { name: 'Add KPhos to' }).click();
    await fill(p, { '#kphos-cri-duration': 12, '#kphos-cri-rate': 2 });
    await p.getByLabel('Preparation and delivery').waitFor();
    yield 'both targets with separate CRI';
  },
  async *'Blood transfusion'(p) {
    await p.getByPlaceholder('e.g., 250').fill('250');
    await p.getByPlaceholder('e.g., 3').fill('3');
    await p.getByRole('table').waitFor();
    yield 'transfusion schedule';
  },
  async *'CPR labels'(p) {
    await p.locator('#cpr-patient-name').fill('Example patient');
    yield 'single label';
    await p.getByRole('switch', { name: 'Batch mode' }).click();
    // Batch mode always creates another empty entry row. Fill both initial patients.
    for (const i of [1, 2]) {
      await p.getByLabel(`Patient ${i} name`).fill(`Example patient ${i}`);
      await p.getByLabel(`Patient ${i} species`).selectOption(i === 1 ? 'dog' : 'cat');
      await p.getByLabel(`Patient ${i} weight (kg)`).fill('10');
    }
    await expect(p.getByRole('button', { name: 'Print all labels (2)' })).toBeEnabled();
    yield 'batch labels';
  },
};

export async function setDisclosures(panel, expandSteps) {
  for (const summary of await panel.locator('details > summary:visible').all()) {
    const isStepByStep = /^step.by.step calculations$/i.test((await summary.innerText()).trim());
    const shouldOpen = !isStepByStep || expandSteps;
    if (await summary.evaluate(el => el.parentElement.open) !== shouldOpen) await summary.click();
  }
}
