import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { build, preview } from 'vite';
import { layoutProfiles } from '../tests/helpers/layout-profiles.mjs';
import { scenarios, setDisclosures } from '../tests/helpers/populated-tabs.mjs';

const { values } = parseArgs({ options: {
  out: { type: 'string', default: 'style-audit' },
  baseline: { type: 'string' },
  theme: { type: 'string', default: 'dark' },
} });
if (!['dark', 'light'].includes(values.theme)) throw Error('Choose dark or light for --theme');
const output = path.resolve(values.out);
const previous = values.baseline ? JSON.parse(await readFile(values.baseline, 'utf8')) : null;
const screens = Object.fromEntries(Object.entries(layoutProfiles).map(([name, profile]) => [name, profile.viewport]));

// Executed inside Chromium. Box gaps and text gaps are deliberately separate measurements.
function measure(panel) {
  const box = el => el.getBoundingClientRect();
  const origin = box(panel);
  const px = n => Math.round(n * 10) / 10;
  function visible(el) {
    if (!el || !el.checkVisibility() || !el.getClientRects().length) return false;
    for (let node = el; node && node !== panel; node = node.parentElement) {
      const rect = box(node);
      if (rect.width <= 1 && rect.height <= 1 && getComputedStyle(node).overflow === 'hidden') return false;
    }
    return true;
  }
  function typography(el) {
    const s = getComputedStyle(el);
    return { fontPx: parseFloat(s.fontSize), weight: Number(s.fontWeight), casing: s.textTransform };
  }
  const fields = [];
  for (const el of panel.querySelectorAll('input:not([type=radio]),select,[role=radiogroup]')) {
    if (!visible(el)) continue;
    const fieldGroup = el.closest('.ui-field');
    const owners = Array.from(el.labels ?? []);
    const label = owners.find(owner => owner.matches('.ui-label')) ??
      owners.map(owner => owner.querySelector('.ui-label')).find(Boolean) ??
      (el.matches('[role=radiogroup]') ? fieldGroup?.querySelector(':scope > .ui-label') : null) ??
      (el.matches('input') ? fieldGroup?.querySelector('[role=radiogroup] input:checked')?.labels[0] : null);
    const r = box(el);
    const field = {
      name: el.id || el.getAttribute('aria-label') || label?.textContent.trim() || el.tagName,
      x: px(r.left-origin.left), y: px(r.top-origin.top), width: px(r.width), height: px(r.height),
      ...typography(el),
    };
    if (visible(label)) {
      const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      const rects = [];
      let node;
      while ((node = walker.nextNode())) {
        if (!node.textContent.trim() || node.parentElement.closest('select,textarea') || !visible(node.parentElement)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        rects.push(...range.getClientRects());
      }
      const bottom = Math.max(...rects.map(rect => rect.bottom));
      if (rects.length && bottom <= r.top + 1) {
        field.label = {
          ...typography(label),
          boxGap: label.contains(el) ? null : px(r.top-box(label).bottom),
          textGap: px(r.top-bottom), leftOffset: px(Math.min(...rects.map(rect => rect.left))-r.left),
        };
      }
    }
    fields.push(field);
  }
  const emphasis = [];
  const roles = {
    heading: 'h2,h3,.ui-section-title', result: '.ui-result-value,.ui-row-value,.ui-statement-value',
    unit: '.ui-unit',
  };
  for (const [role, selector] of Object.entries(roles)) {
    for (const el of panel.querySelectorAll(selector)) {
      if (visible(el)) emphasis.push({ role, text: el.innerText.trim(), ...typography(el) });
    }
  }
  const spacing = [];
  const controls = 'input,select,textarea,button';
  const headings = 'h2,h3,h4,.ui-section-title';
  const has = (el, selector) => el.matches(selector) || Boolean(el.querySelector(selector));
  function describe(el) {
    const caption = el.querySelector('label,.ui-label,h2,h3,summary');
    const text = el.getAttribute('aria-label') || el.id || caption?.textContent.trim() ||
      (el.matches('label,summary,' + headings) ? el.textContent.trim() : '') || el.classList[0] || el.localName;
    return text.replace(/\s+/g, ' ').slice(0, 65);
  }
  for (const parent of [panel, ...panel.querySelectorAll('*')]) {
    if (!(parent instanceof HTMLElement) || !visible(parent) || parent.closest('select,svg,button')) continue;
    const children = [...parent.children].filter(el => el instanceof HTMLElement && visible(el) &&
      box(el).width > 1 && box(el).height > 1 && getComputedStyle(el).position !== 'absolute');
    if (parent.matches('.ui-card,.ui-card-padding,.ui-inset,section,article,header,th,td')) {
      const style = getComputedStyle(parent);
      const inset = ['Top','Right','Bottom','Left'].map(side => px(parseFloat(style['padding'+side])));
      spacing.push({ kind: parent.matches('th,td') ? 'Cell padding' : 'Card or section padding',
        from: describe(parent), to: '', axis: 'top / right / bottom / left', pixels: inset.join(' / ') });
    }
    for (const el of children) {
      const a = box(el);
      for (const axis of ['vertical','horizontal']) {
        const vertical = axis === 'vertical';
        const near = vertical ? 'top' : 'left', far = vertical ? 'bottom' : 'right';
        const crossNear = vertical ? 'left' : 'top', crossFar = vertical ? 'right' : 'bottom';
        let next, gap = Infinity;
        for (const other of children) {
          if (other === el) continue;
          const b = box(other);
          const distance = b[near] - a[far];
          if (Math.min(a[crossFar],b[crossFar]) - Math.max(a[crossNear],b[crossNear]) <= 1) continue;
          if (distance >= -0.1 && distance < gap) { next = other; gap = distance; }
        }
        if (!next) continue;
        let kind;
        if (el.matches(headings + ',header,summary') && vertical) kind = 'Heading to content';
        else if (has(el,'.ui-card') && has(next,'.ui-card')) kind = 'Card to card';
        else if (has(el,controls) && has(next,controls)) kind = vertical ? 'Form rows or groups' : 'Adjacent controls or groups';
        else if (el.matches('tr,[role=row]') && next.matches('tr,[role=row]')) kind = 'Table rows';
        else if (el.matches('section,article,.ui-inset') && next.matches('section,article,.ui-inset')) kind = 'Sections';
        else continue;
        spacing.push({kind, from:describe(el), to:describe(next), axis, pixels:px(gap)});
      }
    }
  }
  return { panelWidth: px(origin.width), fields, emphasis, spacing };
}

async function capturePanel(page, panel, file) {
  const viewport = page.viewportSize();
  const height = Math.ceil((await panel.boundingBox()).height);
  // Chromium can switch touch emulation to a fine pointer when it automatically resizes an oversized screenshot.
  if (height > viewport.height) await page.setViewportSize({ width: viewport.width, height: height + 1 });
  try {
    await panel.screenshot({ path: file, animations: 'disabled', scale: 'css' });
  } finally {
    if (height > viewport.height) await page.setViewportSize(viewport);
  }
}

const observations = [];
await mkdir(output, { recursive: true });
await build();
const site = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
try {
  const browser = await chromium.launch();
  try {
    for (const [screen, profile] of Object.entries(layoutProfiles)) {
      for (const [tab, populate] of Object.entries(scenarios)) {
        const page = await browser.newPage({ ...profile, colorScheme: values.theme });
        await page.goto(site.resolvedUrls.local[0]);
        if (values.theme === 'light') await page.getByRole('switch', { name: 'Light mode' }).click();
        await page.locator('#patient-weight').fill('10');
        await page.getByRole('tab', { name: tab, exact: true }).click();
        const panel = page.getByRole('tabpanel').locator(':scope > div:visible');
        for await (const state of populate(panel)) {
          await setDisclosures(panel, true);
          await page.evaluate(async () => { document.activeElement.blur(); await document.fonts.ready; });
          const screenshot = [screen, tab, state].join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.png';
          observations.push({ screen, tab, state, screenshot, ...await panel.evaluate(measure) });
          await capturePanel(page, panel, path.join(output, screenshot));
        }
        await page.close();
      }
    }
  } finally { await browser.close(); }
} finally { await site.close(); }

const snapshot = { version: 2, theme: values.theme, screens, observations };
function flatten(data, includeSpacing) {
  const entries = new Map();
  for (const item of data.observations) {
    const prefix = [item.screen, item.tab, item.state].join(' / ');
    entries.set(prefix + ' / panel width', String(item.panelWidth));
    const repetitions = new Map();
    const gaps = includeSpacing ? item.spacing.map(s => [[s.kind, s.from, s.to, s.axis].join(' / '), s]) : [];
    for (const [key, value] of [...item.fields.map(f => [f.name, f]), ...item.emphasis.map(e => [e.role + ' ' + e.text, e]), ...gaps]) {
      const occurrence = (repetitions.get(key) ?? 0) + 1;
      repetitions.set(key, occurrence);
      entries.set(prefix + ' / ' + key + ' #' + occurrence, JSON.stringify(value));
    }
  }
  return entries;
}
const changes = [];
if (previous) {
  if (![1,2].includes(previous.version) || JSON.stringify(previous.screens) !== JSON.stringify(screens)) throw Error('Incompatible audit baseline');
  const before = flatten(previous, previous.version >= 2), after = flatten(snapshot, previous.version >= 2);
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    if (before.get(key) !== after.get(key)) changes.push([key, before.get(key) ?? 'absent', after.get(key) ?? 'absent']);
  }
}
const escape = value => String(value ?? '—').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const table = (headers, rows) => '<table><thead><tr>' + headers.map(h => '<th>'+escape(h)+'</th>').join('') +
  '</tr></thead><tbody>' + rows.map(row => '<tr>'+row.map(cell => '<td>'+escape(cell)+'</td>').join('')+'</tr>').join('') + '</tbody></table>';
const unique = values => [...new Set(values)].join(', ');
const face = f => f ? [f.fontPx + 'px', f.weight, f.casing].join(' / ') : null;
const sections = observations.map(item => {
  const rows = item.fields.map(f => [f.name, f.x, f.y, f.width, f.height, face(f.label), f.label?.boxGap, f.label?.textGap, f.label?.leftOffset]);
  return '<details><summary>'+[item.screen,item.tab,item.state].map(escape).join(' · ')+'</summary>' +
    '<a href="'+item.screenshot+'">View full size screenshot</a>' +
    table(['Control','Left','Top','Width','Height','Label size / weight / case','Box gap','Text gap','Label left offset'],rows) +
    table(['Role','Visible text','Size / weight / case'],item.emphasis.map(e => [e.role,e.text,face(e)])) +
    table(['Spacing','From','To','Direction','CSS px'],item.spacing.map(s => [s.kind,s.from,s.to,s.axis,s.pixels]))+'</details>';
});
const overview = observations.filter((item,i,all) => all.findIndex(s => s.tab === item.tab && s.screen === item.screen) === i);
const html = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>VetMedCalc style audit</title><style>body{font:15px/1.5 system-ui;margin:2rem auto;padding:0 1rem;max-width:80rem;color:#15283a}table{border-collapse:collapse;font-variant-numeric:tabular-nums;margin:1rem 0;width:100%}th,td{border-bottom:1px solid #ccd3d9;text-align:left;padding:.3rem .5rem;overflow-wrap:anywhere}summary{cursor:pointer;font-weight:600}details{padding:.65rem 0}a{color:#18588c}</style><h1>VetMedCalc style audit</h1>' +
  `<p>Captured in ${values.theme} mode at ${screens.desktop.width} × ${screens.desktop.height} CSS pixels on desktop and ${screens.mobile.width} × ${screens.mobile.height} on Galaxy S24+ portrait. The overview uses the first populated state per tab. Expand a state for its measurements and screenshot.</p>` +
  table(['Viewport','Tab','Panel width','Control heights','Label size / weight / case','Text gaps'],overview.map(s => [s.screen,s.tab,s.panelWidth,unique(s.fields.map(f => f.height)),unique(s.fields.filter(f => f.label).map(f => face(f.label))),unique(s.fields.filter(f => f.label).map(f => f.label.textGap))])) +
  '<h2>Spacing between elements</h2><p>Distances run from one visible sibling box to the nearest aligned sibling in each direction. For groups these are wrapper edges. Padding is measured separately, including padding on inner card sections and table cells.</p>' +
  table(['Viewport','Tab','Vertical card gaps','Vertical form gaps','Horizontal form gaps','Heading to content'],overview.map(item =>
    [item.screen,item.tab,...['Card to card','Form rows or groups','Adjacent controls or groups','Heading to content'].map(kind =>
      unique(item.spacing.filter(s => s.kind === kind && (kind !== 'Card to card' || s.axis === 'vertical')).map(s => s.pixels).sort((a,b)=>a-b)) || '—')])) +
  '<h2>Measurements by state</h2><p>Left and top are relative to the panel. Box gap starts at the bottom of the label element. Text gap starts at the last rendered text line. A positive left offset means the label starts to the right of the field. Missing values indicate no measurable caption above that control.</p>' +
  sections.join('') + (previous ? '<h2>Baseline comparison</h2><p>'+changes.length+' changed entries.</p>'+
    (previous.version === 1 ? '<p>Spacing measurements begin with this run. The older baseline covers fields and typography.</p>' : '')+
    table(['Element','Before','After'],changes) : '')+'</html>';
await writeFile(path.join(output,'index.html'),html);
await writeFile(path.join(output,'measurements.json'), JSON.stringify(snapshot,null,2)+'\n');
console.log('Style audit:', path.join(output,'index.html'), previous ? `(${changes.length} changed entries)` : '');
