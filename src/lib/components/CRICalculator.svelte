<script lang="ts">
  import ToolDisclosure from './ToolDisclosure.svelte';
  import { onDestroy } from 'svelte';
  import type { DoseUnit } from '../helpers/doseMapping';
  import { buildCRIViewModel, type CRIViewModel } from '../viewmodels/criViewModel';
  import { patient } from '../stores/patient';
  import type { Patient } from '../stores/patient';
  import { CUSTOM_MEDICATION_ID, MEDICATIONS, getDefaultMedicationDoseUnit } from '@defs';
  import type { MedicationDef } from '@defs';
  import { buildCriLabel, CRI_LABEL_PRINT_STYLES, renderCriLabelMarkup } from '../labels/criLabel';

  type MathToken = { kind: 'num' | 'op' | 'text'; text: string };
  type PrepareLine = { label: string; value: string };
  type SummaryCard = { label: string; value: string; secondary?: string };

  let p: Patient = { weightKg: null, species: '', name: '' };
  $: p = $patient;

  let medId: string = MEDICATIONS[0]?.id ?? '';
  let customDrugName = '';
  let customConcentrationMgMl: number | '' = '';

  let isCustomDrug = false;
  $: isCustomDrug = medId === CUSTOM_MEDICATION_ID;

  let customMed: MedicationDef | undefined;
  $: customMed = isCustomDrug && customConcentrationMgMl !== '' && Number(customConcentrationMgMl) > 0
    ? {
        id: CUSTOM_MEDICATION_ID,
        name: customDrugName.trim() || 'Custom',
        concentration: { value: Number(customConcentrationMgMl), units: 'mg/mL' },
      }
    : undefined;

  let med: MedicationDef | undefined;
  $: med = isCustomDrug ? customMed : MEDICATIONS.find((m) => m.id === medId);

  let doseUnit: DoseUnit = getDefaultMedicationDoseUnit(medId);
  let desiredDose: number | '' = '';
  let durationHr: number | '' = '';
  let desiredRateMlPerHr: number | '' = '';
  let targetKind: 'rate' | 'concentration' = 'rate';
  let desiredConcentration: number | '' = '';
  let concentrationUnit: 'mg' | 'mcg' = 'mg';
  let fluidLimitMlKgDay: number | '' = '';

  function changeConcentrationUnit(next: 'mg' | 'mcg') {
    if (desiredConcentration != null && desiredConcentration !== '' && next !== concentrationUnit) {
      desiredConcentration = Number((desiredConcentration * (next === 'mcg' ? 1000 : 0.001)).toPrecision(12));
    }
    concentrationUnit = next;
  }

  let unitFlash = false;
  let unitFlashTimer: ReturnType<typeof setTimeout> | null = null;
  const unitFlashDurationMs = 650;

  function triggerUnitFlash() {
    unitFlash = false;
    if (unitFlashTimer) clearTimeout(unitFlashTimer);
    requestAnimationFrame(() => {
      unitFlash = true;
      unitFlashTimer = setTimeout(() => {
        unitFlash = false;
      }, unitFlashDurationMs);
    });
  }

  onDestroy(() => {
    if (unitFlashTimer) clearTimeout(unitFlashTimer);
  });

  let previousMedId = medId;
  $: if (medId !== previousMedId) {
    const nextUnit = getDefaultMedicationDoseUnit(medId);
    const shouldFlash = doseUnit !== nextUnit;
    doseUnit = nextUnit;
    previousMedId = medId;
    if (shouldFlash) triggerUnitFlash();
  }

  function concMgPerMl(m?: MedicationDef | null) {
    if (!m) return null;
    return m.concentration.units === 'mg/mL'
      ? m.concentration.value
      : m.concentration.value / 1000;
  }

  function formatConcDisplay(m?: MedicationDef | null): string {
    if (!m) return '';
    if (m.name.toLowerCase() === 'fentanyl') {
      const mg = concMgPerMl(m) ?? 0;
      const mcg = Math.round(mg * 1000);
      return `${mcg} mcg/mL`;
    }
    return `${m.concentration.value} ${m.concentration.units}`;
  }

  function fmt(x: number | null | undefined, digits = 2) {
    if (x == null || Number.isNaN(x)) return '—';
    return Number(x).toFixed(digits);
  }

  let vm: CRIViewModel | null = null;
  $: outcome = buildCRIViewModel({
    p,
    med,
    desiredDose,
    doseUnit,
    durationHr,
    desiredRateMlPerHr: targetKind === 'rate' ? desiredRateMlPerHr : '',
    targetConcentrationMgMl: targetKind === 'concentration' && desiredConcentration != null && desiredConcentration !== ''
      ? desiredConcentration / (concentrationUnit === 'mcg' ? 1000 : 1) : undefined,
    maxFluidMlKgDay: fluidLimitMlKgDay,
    concentrationUnit: targetKind === 'concentration' ? concentrationUnit : 'mg',
  });
  $: vm = outcome && 'resultCard' in outcome ? outcome : null;

  let prepareLines: PrepareLine[] = [];
  $: prepareLines = vm
    ? [
        ...vm.drawCards.map((card) => ({
          label: card.kind === 'diluent' ? 'Diluent' : 'Stock',
          value: card.volumeText,
        })),
      ]
    : [];

  let summaryCards: SummaryCard[] = [];
  $: summaryCards = vm
    ? [
        {
          label: 'Delivers',
          value: vm.resultCard.deliveredDoseText,
          secondary: vm.resultCard.doseNoteText,
        },
        {
          label: 'Lasts',
          value: vm.resultCard.runtimeText,
          secondary: vm.resultCard.runtimeNoteText,
        },
        {
          label: 'Final concentration',
          value: vm.resultCard.finalConcentrationText,
        },
      ]
    : [];

  let stockLine: PrepareLine | null = null;
  $: stockLine = prepareLines.find((line) => line.label === 'Stock') ?? null;

  let diluentLine: PrepareLine | null = null;
  $: diluentLine = prepareLines.find((line) => line.label === 'Diluent') ?? null;

  const alertBase = 'ui-alert';
  const defaultAlert = 'border-slate-600/40 bg-surface-sunken text-slate-200';
  const alertStyles: Record<string, string> = {
    warn: 'border-amber-300/30 bg-amber-950/40 text-amber-100',
    info: 'border-sky-300/25 bg-sky-950/55 text-sky-100'
  };

  function tokenizeMath(expr: string): MathToken[] {
    const tokens: MathToken[] = [];
    const re = /(-?\d+(?:\.\d+)?)|([=×÷→()+;])/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = re.exec(expr)) !== null) {
      const idx = match.index;
      if (idx > lastIndex) {
        tokens.push({ kind: 'text', text: expr.slice(lastIndex, idx) });
      }

      if (match[1]) tokens.push({ kind: 'num', text: match[1] });
      else if (match[2]) tokens.push({ kind: 'op', text: match[2] });

      lastIndex = idx + match[0].length;
    }

    if (lastIndex < expr.length) {
      tokens.push({ kind: 'text', text: expr.slice(lastIndex) });
    }

    return tokens;
  }

  function printCriLabel(): void {
    if (!vm || !med) return;

    const labelMarkup = renderCriLabelMarkup(buildCriLabel({ medication: med, viewModel: vm, patientWeightKg: p.weightKg }));

    const iframe = document.createElement('iframe');
    iframe.title = 'CRI Label Print';
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument;
    if (!doc) {
      iframe.remove();
      return;
    }

    const pageMarkup = `<div class="cri-label-page"><div class="cri-label-sheet">${labelMarkup}</div></div>`;

    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8" />
<title>CRI Label</title>
<style>${CRI_LABEL_PRINT_STYLES}</style>
</head><body class="print-mode-single">${pageMarkup}</body></html>`);
    doc.close();

    const win = iframe.contentWindow;
    if (!win) {
      iframe.remove();
      return;
    }

    const cleanup = () => {
      setTimeout(() => {
        iframe.remove();
      }, 0);
    };

    win.addEventListener('afterprint', cleanup, { once: true });
    win.focus();
    setTimeout(() => {
      win.print();
      cleanup();
    }, 100);
  }
</script>

<section class="ui-tool-stack text-slate-200" aria-label="CRI calculator">
  <article class="ui-card ui-card-padding grid gap-2 sm:gap-3">
    <div class="cri-inputs">
      <div class="cri-layout">
        <section class="cri-section cri-infusion" aria-labelledby="cri-infusion-title">
          <h3 class="cri-section-title" id="cri-infusion-title">Infusion</h3>
          <div class="cri-field cri-full">
            <label for="cri-med">Medication</label>
            <select id="cri-med" bind:value={medId} class="field-select">
              <option value={CUSTOM_MEDICATION_ID}>Custom</option>
              {#each MEDICATIONS as m}
                <option value={m.id}>{m.name} — {formatConcDisplay(m)}</option>
              {/each}
            </select>
          </div>
          <div class="cri-field">
            <label for="cri-dose">Dose</label>
            <div class="cri-dose-value">
              <input id="cri-dose" class="field-control" type="number" min="0" step="0.001"
                bind:value={desiredDose} inputmode="decimal" placeholder="0.4" />
              <select bind:value={doseUnit} aria-label="Dose unit" class="field-select" class:unit-flash={unitFlash}>
                <option value="mg/kg/hr">mg/kg/hr</option>
                <option value="mg/kg/min">mg/kg/min</option>
                <option value="mg/kg/day">mg/kg/day</option>
                <option value="mcg/kg/hr">mcg/kg/hr</option>
                <option value="mcg/kg/min">mcg/kg/min</option>
              </select>
            </div>
          </div>
          <div class="cri-field">
            <label for="cri-duration">Duration</label>
            <div class="cri-quantity cri-hours">
              <input id="cri-duration" class="field-control" type="number" min="0" step="0.1"
                bind:value={durationHr} inputmode="decimal" placeholder="12" aria-describedby="cri-duration-unit" />
              <span class="cri-unit" id="cri-duration-unit">hr</span>
            </div>
          </div>
          {#if isCustomDrug}
            <div class="cri-extra-fields cri-full">
              <div class="cri-field">
                <label for="cri-custom-name">Drug name</label>
                <input id="cri-custom-name" class="field-control" type="text" bind:value={customDrugName} autocomplete="off" />
              </div>
              <div class="cri-field">
                <label for="cri-custom-concentration">Stock concentration</label>
                <div class="cri-quantity">
                  <input id="cri-custom-concentration" class="field-control" type="number" min="0" step="0.001"
                    inputmode="decimal" bind:value={customConcentrationMgMl} aria-describedby="cri-stock-unit" />
                  <span class="cri-unit" id="cri-stock-unit">mg/mL</span>
                </div>
              </div>
            </div>
          {/if}
        </section>

        <section class="cri-section cri-dilution" aria-labelledby="cri-dilution-title">
          <h3 class="cri-section-title" id="cri-dilution-title">Dilution <span>optional</span></h3>
          <div class="cri-field">
            <div class="cri-switch" role="group" aria-label="Dilution target">
              <button type="button" aria-pressed={targetKind === 'rate'} on:click={() => targetKind = 'rate'}>Target rate</button>
              <button type="button" aria-pressed={targetKind === 'concentration'} on:click={() => targetKind = 'concentration'}>Concentration</button>
            </div>
            {#if targetKind === 'rate'}
              <div class="cri-quantity">
                <input id="cri-rate" class="field-control" type="number" min="0" step="any" inputmode="decimal"
                  aria-label="Target rate" aria-describedby="cri-rate-unit" bind:value={desiredRateMlPerHr} />
                <span class="cri-unit" id="cri-rate-unit">mL/hr</span>
              </div>
            {:else}
              <div class="cri-quantity cri-strength">
                <input id="cri-final-conc" class="field-control" type="number" min="0" step="any" inputmode="decimal"
                  aria-label="Final concentration" aria-describedby="cri-conc-unit" bind:value={desiredConcentration} />
                <select id="cri-conc-unit" class="field-select cri-unit-select" aria-label="Final concentration unit" value={concentrationUnit}
                  on:change={event => changeConcentrationUnit(event.currentTarget.value as 'mg' | 'mcg')}>
                  <option value="mg">mg/mL</option>
                  <option value="mcg">mcg/mL</option>
                </select>
              </div>
            {/if}
          </div>
          <div class="cri-field">
            <label for="cri-fluid-limit">Max fluid rate</label>
            <div class="cri-quantity cri-fluid">
              <input id="cri-fluid-limit" class="field-control" type="number" min="0" step="any" inputmode="decimal"
                aria-describedby="cri-fluid-unit" bind:value={fluidLimitMlKgDay} />
              <span class="cri-unit" id="cri-fluid-unit">mL/kg/day</span>
            </div>
          </div>
        </section>
      </div>
    </div>

    {#if med?.notes}
      <div class="border-t ui-rule pt-2 text-[12px] text-amber-300">{med.notes}</div>
    {/if}
  </article>

  {#if outcome && 'error' in outcome}
    <div class={`${alertBase} ${alertStyles.warn}`} role="alert">{outcome.error}</div>
  {/if}
  {#if vm}
    {#if vm.alerts.length}
      <div class="grid gap-2 md:grid-cols-2" aria-live="polite">
        {#each vm.alerts as a}
          <div class={`${alertBase} ${alertStyles[a.severity] ?? defaultAlert}`}>{a.message}</div>
        {/each}
      </div>
    {/if}

    <article class="ui-card overflow-hidden">
      <section class="ui-card-padding">
        <div class="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
          <div class="min-w-0">
            <div class="ui-label-strong">Instruction</div>
            <div class="mt-1.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-1 ui-instruction sm:gap-x-2 sm:gap-y-1.5">
              <span class="flex min-w-0 flex-wrap items-baseline gap-x-1.5 sm:gap-x-2" class:w-full={!!diluentLine}>
                <span>Draw up</span>
                {#if stockLine}
                  <span class="ui-statement-value whitespace-nowrap">{stockLine.value}</span>
                  <span>of</span>
                {/if}
                <span class="min-w-0 break-words font-semibold text-slate-100">{med?.name ?? 'drug'}</span>
              </span>
              {#if diluentLine}
                <span class="inline-flex items-baseline gap-x-1.5 whitespace-nowrap sm:gap-x-2">
                  <span>+</span>
                  <span class="ui-statement-value">{diluentLine.value}</span>
                  <span>diluent</span>
                </span>
              {/if}
              <span class="inline-flex items-baseline gap-x-1.5 whitespace-nowrap sm:gap-x-2">
                <span>and run at</span>
                <span><span class="ui-statement-value">{vm.resultCard.pumpRateText}</span>.</span>
              </span>
            </div>
          </div>

          <button
            type="button"
            class="ui-button hidden min-h-10 items-center justify-center whitespace-nowrap px-3 py-2 text-sm font-bold print:hidden md:inline-flex"
            on:click={printCriLabel}
            disabled={!med}
          >
            Print label
          </button>
        </div>
      </section>

      <div class="grid gap-y-0 border-t ui-rule md:grid-cols-3">
        {#each summaryCards as card, index}
          <section class={`cri-summary-cell ui-card-padding grid min-w-0 grid-cols-[minmax(0,0.72fr)_minmax(0,1fr)] items-baseline gap-2 sm:block ${index > 0 ? 'border-t ui-rule md:border-t-0 md:border-l' : ''}`}>
            <div class="ui-label-strong">{card.label}</div>
            <div class="ui-result-value text-right sm:mt-1.5 sm:text-left">{card.value}</div>
            {#if card.secondary}
              <div class="ui-meta mt-1">{card.secondary}</div>
            {/if}
          </section>
        {/each}
      </div>
    </article>

    <ToolDisclosure title="Step-By-Step calculations">
      <div>
        <div class="grid gap-2">
          {#each vm.stepByStep.rows as row}
            <div class="cri-calculation-step ui-inset grid gap-1.5 px-2.5 py-2 sm:px-3 lg:grid-cols-[168px_minmax(0,1fr)] lg:items-center lg:gap-3 lg:py-1.5">
              <div class="text-[12px] font-semibold leading-snug text-slate-200">{row.label}</div>

              <div class="ui-formula">
                <span class="whitespace-pre-wrap break-words">
                  {#each tokenizeMath(row.math) as t}
                    <span class={t.kind === 'num'
                      ? 'font-semibold text-slate-100'
                      : t.kind === 'op'
                        ? 'text-slate-400'
                        : 'text-slate-200'}
                    >
                      {t.text}
                    </span>
                  {/each}
                </span>
              </div>
            </div>
          {/each}
        </div>
      </div>
    </ToolDisclosure>
  {/if}
</section>

<style>
  .cri-inputs {
    container-type: inline-size;
    --field-gap: 6px;
    --caption-height: 29px;
    --input-height: 36px;
  }

  .cri-layout {
    position: relative;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    gap: 24px;
  }

  .cri-layout::before {
    position: absolute;
    inset-block: 0;
    inset-inline-start: 50%;
    width: 1px;
    background: var(--ui-divider);
    content: '';
  }

  .cri-section {
    display: grid;
    min-width: 0;
    gap: var(--field-gap) 10px;
    align-content: start;
  }

  .cri-infusion { grid-template-columns: minmax(0, 2.1fr) minmax(0, 1fr); }
  .cri-dilution { grid-template-columns: minmax(0, 1fr); }
  .cri-section-title, .cri-full { grid-column: 1 / -1; }

  .cri-section-title {
    display: flex;
    align-items: baseline;
    gap: 7px;
    margin: 0;
    color: var(--ui-text-100);
    font: inherit;
    font-size: 15px;
    font-weight: 650;
    line-height: 20px;
  }

  .cri-section-title span, .cri-unit {
    color: var(--ui-text-300);
    font-size: 12px;
    font-weight: 400;
  }

  .cri-section-title span { line-height: 1; }

  .cri-field {
    display: grid;
    min-width: 0;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: var(--caption-height) var(--input-height);
    align-items: stretch;
    gap: var(--field-gap);
  }

  .cri-field > label {
    display: flex;
    align-items: center;
    margin: 0;
    color: var(--ui-text-200);
    font-size: 13px;
    font-weight: 550;
    line-height: 18px;
  }

  .cri-field .field-control, .cri-field .field-select {
    box-sizing: border-box;
    width: 100%;
    height: var(--input-height);
    min-height: var(--input-height);
    margin: 0;
    padding-block: 4px;
  }

  .cri-dose-value, .cri-extra-fields {
    display: grid;
    min-width: 0;
    gap: 6px;
  }

  .cri-dose-value { grid-template-columns: minmax(0, 1fr) max-content; }
  .cri-dose-value .field-select {
    width: auto;
    padding-inline: 8px 25px;
    background-position: right 6px center;
  }
  .cri-extra-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 10px; }

  .cri-quantity {
    position: relative;
    min-width: 0;
    --suffix-space: 54px;
  }

  .cri-quantity .field-control { padding-inline-end: var(--suffix-space); }
  .cri-hours { --suffix-space: 31px; }
  .cri-fluid { --suffix-space: 78px; }
  .cri-strength { --suffix-space: 92px; }

  .cri-unit {
    position: absolute;
    inset-inline-end: 9px;
    top: 50%;
    transform: translateY(-50%);
    line-height: 16px;
    white-space: nowrap;
    pointer-events: none;
  }

  .cri-strength .cri-unit-select {
    position: absolute;
    inset-block-start: 2px;
    inset-inline-end: 2px;
    height: calc(100% - 4px);
    min-height: 0;
    width: 82px;
    border: 0;
    border-inline-start: 1px solid var(--ui-divider);
    border-radius: 0 6px 6px 0;
    box-shadow: none;
    padding-inline: 7px 21px;
    background-color: transparent;
    background-position: right 5px center;
    font-size: 13px;
  }

  .cri-switch {
    display: inline-flex;
    justify-self: start;
    align-items: stretch;
    isolation: isolate;
    max-width: 100%;
    border-radius: 5px;
    background: var(--ui-field-bg);
    box-shadow: inset 0 0 0 1px var(--ui-field-border);
  }

  .cri-switch button {
    position: relative;
    margin: 0;
    padding: 0 8px;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: var(--ui-text-200);
    font-family: inherit;
    font-size: 13px;
    font-weight: 550;
    line-height: 18px;
    white-space: nowrap;
    cursor: pointer;
  }

  .cri-switch button:first-child { border-radius: 5px 0 0 5px; }
  .cri-switch button:last-child { border-radius: 0 5px 5px 0; }

  .cri-switch button[aria-pressed='true'] {
    background: color-mix(in srgb, var(--ui-accent-border) 10%, var(--ui-field-bg));
    box-shadow: inset 0 0 0 1px var(--ui-field-border);
    color: var(--ui-text-100);
  }

  .cri-switch button[aria-pressed='true']::after {
    position: absolute;
    inset-inline: 7px;
    bottom: 2px;
    height: 2px;
    border-radius: 1px;
    background: var(--ui-accent-border);
    pointer-events: none;
    content: '';
  }

  .cri-switch button:focus-visible {
    z-index: 1;
    outline: 2px solid var(--ui-accent-border);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .cri-switch button[aria-pressed='false']:hover { background: var(--ui-hover-surface); }
  }

  @container (max-width: 36.5rem) {
    .cri-layout { grid-template-columns: minmax(0, 1fr); gap: 12px; }
    .cri-layout::before { display: none; }
    .cri-dilution { border-block-start: 1px solid var(--ui-divider); padding-block-start: 12px; }
  }

  @container (max-width: 17rem) {
    .cri-infusion, .cri-extra-fields { grid-template-columns: minmax(0, 1fr); }
  }

  @media (max-width: 767px) {
    .cri-inputs { --input-height: 40px; }
    .cri-summary-cell { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 8px; padding-block: 8px; }
    .cri-summary-cell .ui-label-strong { font-size: 10px; white-space: nowrap; }
    .cri-summary-cell .ui-result-value { font-size: 15px; font-weight: 600; text-align: right; }
    .cri-summary-cell:first-child .ui-result-value { font-size: 18px; font-weight: 800; }
    .cri-summary-cell .ui-meta { grid-column: 1 / -1; margin-top: 0; text-align: right; }
    .cri-calculation-step { border: 0; border-radius: 0; background: transparent; box-shadow: none; padding: 4px 0 8px; }
    .cri-calculation-step + .cri-calculation-step { border-top: 1px solid var(--ui-result-divider); padding-top: 12px; }
  }

  @media (pointer: coarse) {
    .cri-inputs { --input-height: 44px; --caption-height: 44px; }
    .cri-switch button { padding-inline: 12px; }
    .cri-strength .cri-unit-select { height: var(--input-height); inset-block-start: 0; }
  }
</style>
