<script lang="ts">
  import CRIWalkthrough from './CRIWalkthrough.svelte';
  import SegmentedToggle from './SegmentedToggle.svelte';
  import { onDestroy } from 'svelte';
  import type { DoseUnit } from '../helpers/doseMapping';
  import { formatCriMass } from '../helpers/criRounding';
  import { buildCRIViewModel, type CRIViewModel } from '../viewmodels/criViewModel';
  import { patient } from '../stores/patient';
  import type { Patient } from '../stores/patient';
  import { CUSTOM_MEDICATION_ID, MEDICATIONS, getDefaultMedicationDoseUnit } from '@defs';
  import type { MedicationDef } from '@defs';
  import { buildCriLabel, CRI_LABEL_PRINT_STYLES, renderCriLabelMarkup } from '../labels/criLabel';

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

  function formatConcDisplay(m: MedicationDef): string {
    return `${m.concentration.value} ${m.concentration.units}`;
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

  $: stockDraw = vm?.drawCards.find(card => card.kind === 'stock');
  $: diluentDraw = vm?.drawCards.find(card => card.kind === 'diluent');

  const alertStyles = {
    warn: 'ui-alert-warning',
    info: 'ui-alert-info'
  };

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

<section class="ui-tool-stack text-body" aria-label="CRI calculator">
  <article class="ui-card ui-card-padding grid gap-2 sm:gap-3">
    <div class="cri-inputs">
      <div class="cri-layout">
        <section class="cri-section cri-infusion" aria-labelledby="cri-infusion-title">
          <h3 class="ui-section-title cri-full" id="cri-infusion-title">Infusion</h3>
          <div class="ui-field cri-full">
            <label class="ui-label" for="cri-med">Medication</label>
            <select id="cri-med" bind:value={medId} class="field-select">
              <option value={CUSTOM_MEDICATION_ID}>Custom</option>
              {#each MEDICATIONS as m}
                <option value={m.id}>{m.name} — {formatConcDisplay(m)}</option>
              {/each}
            </select>
          </div>
          <div class="ui-field">
            <label class="ui-label" for="cri-dose">Dose</label>
            <div class="cri-dose-value">
              <input id="cri-dose" class="field-control" type="number" min="0" step="0.001"
                bind:value={desiredDose} inputmode="decimal" placeholder="0.4" aria-describedby="cri-dose-unit" />
              <select id="cri-dose-unit" bind:value={doseUnit} aria-label="Dose unit" class="field-select" class:unit-flash={unitFlash}>
                <option value="mg/kg/hr">mg/kg/hr</option>
                <option value="mg/kg/min">mg/kg/min</option>
                <option value="mg/kg/day">mg/kg/day</option>
                <option value="mcg/kg/hr">mcg/kg/hr</option>
                <option value="mcg/kg/min">mcg/kg/min</option>
              </select>
            </div>
          </div>
          <div class="ui-field">
            <label class="ui-label" for="cri-duration">Duration</label>
            <label class="ui-quantity">
              <input id="cri-duration" class="field-control" type="number" min="0" step="0.1"
                bind:value={durationHr} inputmode="decimal" placeholder="12" aria-describedby="cri-duration-unit" />
              <span class="ui-unit" aria-hidden="true" id="cri-duration-unit">hr</span>
            </label>
          </div>
          {#if isCustomDrug}
            <div class="cri-extra-fields cri-full">
              <div class="ui-field">
                <label class="ui-label" for="cri-custom-name">Drug name</label>
                <input id="cri-custom-name" class="field-control" type="text" bind:value={customDrugName} autocomplete="off" />
              </div>
              <div class="ui-field">
                <label class="ui-label" for="cri-custom-concentration">Stock drug concentration</label>
                <label class="ui-quantity">
                  <input id="cri-custom-concentration" class="field-control" type="number" min="0" step="0.001"
                    inputmode="decimal" bind:value={customConcentrationMgMl} aria-describedby="cri-stock-unit" />
                  <span class="ui-unit" aria-hidden="true" id="cri-stock-unit">mg/mL</span>
                </label>
              </div>
            </div>
          {/if}
        </section>

        <section class="cri-section cri-dilution" aria-labelledby="cri-dilution-title">
          <h3 class="ui-section-title cri-full" id="cri-dilution-title">Dilution <span class="font-normal text-muted">(optional)</span></h3>
          <div class="ui-field">
            <div class="ui-label hidden lg:block">
              Dilute to a
              <button
                class="ui-inline-switch"
                type="button"
                title={targetKind === 'rate' ? 'Switch to target concentration' : 'Switch to target rate'}
                on:click={() => targetKind = targetKind === 'rate' ? 'concentration' : 'rate'}
              >{targetKind === 'rate' ? 'target rate' : 'target concentration'}</button>
            </div>
            <div class="w-fit max-w-full lg:hidden">
              <SegmentedToggle label="Dilution target" first="Target rate" second="Concentration"
                secondSelected={targetKind === 'concentration'} onToggle={concentration => targetKind = concentration ? 'concentration' : 'rate'} />
            </div>
            {#if targetKind === 'rate'}
              <label class="ui-quantity">
                <input id="cri-rate" class="field-control" type="number" min="0" step="any" inputmode="decimal"
                  placeholder="Optional" aria-label="Target rate" aria-describedby="cri-rate-unit" bind:value={desiredRateMlPerHr} />
                <span class="ui-unit" aria-hidden="true" id="cri-rate-unit">mL/hr</span>
              </label>
            {:else}
              <div class="cri-dose-value">
                <input id="cri-final-conc" class="field-control" type="number" min="0" step="any" inputmode="decimal"
                  placeholder="Optional" aria-label="Final concentration" aria-describedby="cri-conc-unit" bind:value={desiredConcentration} />
                <select id="cri-conc-unit" class="field-select" aria-label="Final concentration unit" value={concentrationUnit}
                  on:change={event => changeConcentrationUnit(event.currentTarget.value as 'mg' | 'mcg')}>
                  <option value="mg">mg/mL</option>
                  <option value="mcg">mcg/mL</option>
                </select>
              </div>
            {/if}
          </div>
          <div class="ui-field">
            <label class="ui-label" for="cri-fluid-limit">Max fluid rate</label>
            <label class="ui-quantity">
              <input id="cri-fluid-limit" class="field-control" type="number" min="0" step="any" inputmode="decimal"
                placeholder="Optional" aria-describedby="cri-fluid-unit" bind:value={fluidLimitMlKgDay} />
              <span class="ui-unit" aria-hidden="true" id="cri-fluid-unit">mL/kg/day</span>
            </label>
          </div>
        </section>
      </div>
    </div>

    {#if med?.notes}
      <p class="ui-instruction">{med.notes}</p>
    {/if}
  </article>

  {#if outcome && 'error' in outcome}
    <div class="ui-alert ui-alert-warning" role="alert">{outcome.error}</div>
  {/if}
  {#if vm}
    {@const metrics = [
      { label: 'Delivers', value: vm.resultCard.deliveredDoseText },
      { label: 'Lasts', value: vm.resultCard.runtimeText },
      { label: 'Final concentration', value: vm.resultCard.finalConcentrationText },
    ]}
    {#if vm.alerts.length}
      <div class="grid gap-2 {vm.alerts.length > 1 ? 'md:grid-cols-2' : ''}" aria-live="polite">
        {#each vm.alerts as a}
          <div class="ui-alert {alertStyles[a.severity]}">{a.message}</div>
        {/each}
      </div>
    {/if}

    <article class="ui-card overflow-hidden">
      <section class="ui-card-padding">
        <div class="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
          <div class="min-w-0">
            <h3 class="ui-section-title">Instruction</h3>
            {#if stockDraw && med}
              <p class="ui-instruction mt-1">
                <span class:block={!!diluentDraw} class:mb-1={!!diluentDraw}>
                  Draw up <strong class="ui-statement-value mx-0.5"><span class="whitespace-nowrap">{stockDraw.volumeText}</span> <span class="whitespace-nowrap">({formatCriMass(stockDraw.massMg)})</span></strong> of
                  <strong class="inline-block max-w-full break-words font-semibold text-foreground">{med.name} <span class="whitespace-nowrap">{formatConcDisplay(med)}</span></strong>
                </span>
                {#if diluentDraw}
                  <span class="whitespace-nowrap">+ <strong class="ui-statement-value">{diluentDraw.volumeText}</strong> diluent</span>
                {/if}
                <span class="whitespace-nowrap">and run at <strong class="ui-statement-value">{vm.resultCard.pumpRateText}</strong>.</span>
              </p>
              {#if vm.resultCard.pumpRateNoteText}
                <p class="ui-meta">{vm.resultCard.pumpRateNoteText}</p>
              {/if}
            {/if}
          </div>

          <button
            type="button"
            class="ui-button hidden whitespace-nowrap md:inline-flex print:hidden"
            on:click={printCriLabel}
            disabled={!med}
          >
            Print label
          </button>
        </div>
      </section>

      <dl class="cri-summary border-t ui-rule">
        {#each metrics as metric}
          {@const [value, unit] = metric.value.split(' ')}
          <div class="cri-metric ui-card-padding">
            <dt class="ui-section-title">{metric.label}</dt>
            <dd class="ui-result-value">{value} <span class="ui-unit">{unit}</span></dd>
          </div>
        {/each}
      </dl>
      <div class="cri-delivery-details border-t ui-rule">
        <span>{vm.resultCard.deliveredMgPerHrText}</span>
        <span>{vm.resultCard.deliveredMgPerKgHrText}</span>
        <span>Fluid {vm.resultCard.fluidMlKgDayText}</span>
      </div>
    </article>

    <CRIWalkthrough rows={vm.stepByStep.rows} method={vm.stepByStep.method} />
  {/if}
</section>

<style>
  .cri-summary {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .cri-metric { min-width: 0; }
  .cri-metric + .cri-metric { border-inline-start: 1px solid var(--ui-result-divider); }
  .cri-metric dd { margin-top: 2px; overflow-wrap: anywhere; }

  .cri-delivery-details {
    display: flex;
    flex-wrap: wrap;
    gap: 4px var(--ui-group-gap);
    padding: 8px var(--ui-card-padding);
    color: var(--ui-text-300);
    font-size: 0.8125rem;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
  }

  .cri-delivery-details span + span {
    border-inline-start: 1px solid var(--ui-result-divider);
    padding-inline-start: var(--ui-group-gap);
  }

  .cri-inputs { container-type: inline-size; }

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
    gap: var(--ui-group-gap);
    align-content: start;
  }

  .cri-infusion { grid-template-columns: minmax(0, 2.1fr) minmax(0, 1fr); }
  .cri-dilution { grid-template-columns: minmax(0, 1fr); }
  .cri-full { grid-column: 1 / -1; }

  .cri-dose-value, .cri-extra-fields {
    display: grid;
    min-width: 0;
    gap: var(--ui-field-gap);
  }

  .cri-dose-value { grid-template-columns: minmax(0, 1fr) max-content; }
  .cri-dose-value .field-select {
    width: auto;
    padding-inline: 8px 25px;
    background-position: right 6px center;
  }
  .cri-extra-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--ui-group-gap); }

  @container (max-width: 36.5rem) {
    .cri-layout { grid-template-columns: minmax(0, 1fr); gap: 12px; }
    .cri-layout::before { display: none; }
    .cri-dilution { border-block-start: 1px solid var(--ui-divider); padding-block-start: 12px; }
  }

  @container (max-width: 17rem) {
    .cri-infusion, .cri-extra-fields { grid-template-columns: minmax(0, 1fr); }
  }

  @media (max-width: 767px) {
    .cri-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .cri-metric:first-child {
      grid-column: 1 / -1;
      border-block-end: 1px solid var(--ui-result-divider);
    }
    .cri-metric:nth-child(2) { border-inline-start: 0; }
  }
</style>
