<script lang="ts">
  import SegmentedToggle from './SegmentedToggle.svelte';
  import CRIWalkthrough from './CRIWalkthrough.svelte';
  import { bagSteps } from '../viewmodels/criWalkthrough';
  import { normalizeConcToMgPerMl, unitConstant } from '../helpers/doseMapping';
  import { criValuesDiffer, doseDifferenceText, formatCriValue } from '../helpers/criRounding';
  import { tick } from 'svelte';
  import { patient } from '../stores/patient';
  import { CUSTOM_MEDICATION_ID, MEDICATIONS, getDefaultMedicationDoseUnit } from '@defs';
  import type { DoseUnit } from '@defs';
  import { optimizeDrugBag } from '../helpers/drugInBag';

  type Input = number | '' | undefined;
  type Drug = {
    key: number;
    id: string;
    name: string;
    concentration: Input;
    dose: Input;
    unit: DoseUnit;
  };
  let nextKey = 0;
  function blankDrug(): Drug {
    return { key: nextKey++, id: '', name: '', concentration: '', dose: '', unit: 'mg/kg/hr' };
  }
  let drugs: Drug[] = [blankDrug()];
  let bagVolumeMl: Input = '';
  let duration: Input = '';
  let rate: Input = '';
  let mode: 'duration' | 'rate' = 'rate';
  let rateIncrement: 1 | 0.1 = 1;
  let submittedInput: string | null = null;
  const units: DoseUnit[] = ['mg/kg/day', 'mg/kg/hr', 'mg/kg/min', 'mcg/kg/hr', 'mcg/kg/min'];
  const positive = (value: Input | null): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
  const fmt = (value: number, digits = 3) => String(Number(formatCriValue(value, digits)));
  const volume = (value: number) => value > 0 && value < 0.000001 ? value.toPrecision(3) : fmt(value, 6);

  function formatBagConcentration(mgPerMl: number) {
    const useMicrograms = mgPerMl < 0.1;
    const concentration = useMicrograms ? mgPerMl * 1000 : mgPerMl;
    return { value: Number(concentration.toPrecision(4)), unit: useMicrograms ? 'mcg/mL' : 'mg/mL' };
  }

  async function addDrug() {
    const drug = blankDrug();
    drugs = [...drugs, drug];
    await tick();
    document.getElementById(`drugbag-drug-${drug.key}`)?.focus();
  }
  function selectDrug(drug: Drug) {
    drug.unit = getDefaultMedicationDoseUnit(drug.id);
    drugs = drugs;
  }
  $: sharedReady = positive($patient.weightKg) && positive(bagVolumeMl)
    && positive(mode === 'duration' ? duration : rate);
  $: activeInputs = drugs.map(drug => {
    const med = MEDICATIONS.find(m => m.id === drug.id);
    const custom = drug.id === CUSTOM_MEDICATION_ID;
    const name = custom ? drug.name.trim() || 'Custom' : med?.name || 'Medication';
    const concentration = custom ? drug.concentration : med ? normalizeConcToMgPerMl(med.concentration) : null;
    const stockMcgPerMl = med?.concentration.units === 'mcg/mL' ? med.concentration.value : undefined;
    const started = drug.id !== '' || drug.dose !== '' && drug.dose != null;
    return { drug, name, concentration, stockMcgPerMl, started, valid: positive(drug.dose) && positive(concentration) };
  }).filter(result => result.started);
  $: ready = sharedReady && activeInputs.length > 0 && activeInputs.every(result => result.valid);
  $: inputSignature = JSON.stringify([$patient.weightKg, bagVolumeMl, mode, duration, rate, rateIncrement, drugs]);
  $: if (submittedInput !== null && submittedInput !== inputSignature) submittedInput = null;
  async function calculate() {
    await tick();
    const missingDrug = activeInputs.find(result => !result.valid);
    const missingId = !positive($patient.weightKg) ? 'patient-weight'
      : !positive(bagVolumeMl) ? 'drugbag-bag'
      : !positive(mode === 'duration' ? duration : rate) ? 'drugbag-time'
      : missingDrug ? `drugbag-${!missingDrug.drug.id ? 'drug' : !positive(missingDrug.drug.dose) ? 'dose' : 'stock'}-${missingDrug.drug.key}`
      : !activeInputs.length ? `drugbag-drug-${drugs[0].key}` : null;
    if (missingId) document.getElementById(missingId)?.focus();
    else submittedInput = inputSignature;
  }
  $: outcome = ready ? optimizeDrugBag({
    weightKg: $patient.weightKg!, bagMl: Number(bagVolumeMl), increment: rateIncrement,
    drugs: activeInputs.map(result => ({ name: result.name, doseMgKgHr: Number(result.drug.dose) * unitConstant(result.drug.unit), concentrationMgMl: Number(result.concentration) })),
    ...(mode === 'duration'
      ? { mode: 'duration' as const, durationHr: Number(duration) }
      : { mode: 'rate' as const, rateMlHr: Number(rate) }),
  }) : null;
  $: plan = outcome?.plan;
  $: active = plan ? activeInputs.map((result, index) => ({ ...result, ...plan!.drugs[index], delivered: plan!.drugs[index].deliveredMgKgHr / unitConstant(result.drug.unit) })) : [];
  $: pumpRate = plan?.rate;
  $: runtime = plan?.hours;
  $: roundedRate = plan && mode === 'rate' && criValuesDiffer(plan.rate, Number(rate));
  $: steps = plan ? bagSteps(plan, {
    volume: Number(bagVolumeMl), weight: Number($patient.weightKg), increment: rateIncrement,
    ...(mode === 'duration' ? { duration: Number(duration) } : { targetRate: Number(rate) }),
  }, active.map(d => ({
    name: d.name, dose: Number(d.drug.dose), unit: d.drug.unit, stock: Number(d.concentration), stockMcgPerMl: d.stockMcgPerMl,
    deliveredText: fmt(d.delivered) + ' ' + d.drug.unit,
  }))) : [];
</script>

<section class="ui-tool-stack drugbag-layout text-body" aria-label="Multi-Drug CRI calculator">
  <section class="ui-card ui-card-padding ui-tool-stack" aria-labelledby="drugbag-setup">
    <h2 class="ui-section-title" id="drugbag-setup">Infusion setup</h2>
    <div class="bag-settings-fields">
      <div class="ui-field">
        <label class="ui-label" for="drugbag-bag">Bag volume</label>
        <label class="ui-quantity">
          <input id="drugbag-bag" class="field-control" type="number" min="0" step="any" bind:value={bagVolumeMl} inputmode="decimal" aria-describedby="drugbag-volume-unit" />
          <span class="ui-unit" aria-hidden="true" id="drugbag-volume-unit">mL</span>
        </label>
      </div>
      <div class="ui-field">
        <label class="ui-label" for="drugbag-precision">Pump precision</label>
        <select id="drugbag-precision" class="field-select" bind:value={rateIncrement}>
          <option value={1}>1 mL/hr</option>
          <option value={0.1}>0.1 mL/hr</option>
        </select>
      </div>
      <fieldset class="ui-field mode-control">
        <legend class="ui-label">Calculate by</legend>
        <SegmentedToggle label="Calculation mode" first="Duration" second="Rate" secondSelected={mode === 'rate'} onToggle={rateMode => mode = rateMode ? 'rate' : 'duration'} />
      </fieldset>
      <div class="ui-field">
        <label class="ui-label" for="drugbag-time">{mode === 'duration' ? 'Duration' : 'Pump rate'}</label>
        <label class="ui-quantity">
          {#if mode === 'duration'}
            <input id="drugbag-time" class="field-control" type="number" min="0" step="any" bind:value={duration} inputmode="decimal" aria-describedby="drugbag-time-unit" />
          {:else}
            <input id="drugbag-time" class="field-control" type="number" min="0" step="any" bind:value={rate} inputmode="decimal" aria-describedby="drugbag-time-unit" />
          {/if}
          <span class="ui-unit" aria-hidden="true" id="drugbag-time-unit">{mode === 'duration' ? 'hr' : 'mL/hr'}</span>
        </label>
      </div>
    </div>
  </section>

  <section class="ui-card ui-card-padding ui-tool-stack" aria-labelledby="medications-title">
    <header class="medications-header">
      <h2 class="ui-section-title" id="medications-title">Medications</h2>
      <button class="ui-button ui-action-quiet add-drug" type="button" on:click={addDrug}><span aria-hidden="true">+</span>Add medication</button>
    </header>
    <div class="drug-list">
      {#each drugs as drug, index (drug.key)}
        <div class="drug-row" role="group" aria-label={`Medication ${index + 1}`} class:has-column-labels={index === 0} class:custom-medication={drug.id === CUSTOM_MEDICATION_ID}>
          <div class="medication-fields">
            <div class="ui-field">
              <label class={`ui-label row-label ${drugs.length === 1 ? 'max-md:sr-only' : ''}`} for={`drugbag-drug-${drug.key}`}>Medication <span class:sr-only={drugs.length === 1}>{index + 1}</span></label>
              <div class="drug-picker">
                <select id={`drugbag-drug-${drug.key}`} class="field-select medication-select" bind:value={drug.id} on:change={() => selectDrug(drug)}>
                  <option value="">Select medication</option>
                  <option value={CUSTOM_MEDICATION_ID}>Custom</option>
                  {#each MEDICATIONS as option}
                    <option value={option.id}>{option.name} — {option.concentration.value} {option.concentration.units}</option>
                  {/each}
                </select>
                {#if drugs.length > 1}
                  <button class="ui-button ui-action-quiet remove-drug" type="button" title={`Remove medication ${index + 1}`} aria-label={`Remove medication ${index + 1}`} on:click={() => drugs = drugs.filter(item => item.key !== drug.key)}>×</button>
                {/if}
              </div>
            </div>
            {#if drug.id === CUSTOM_MEDICATION_ID}
              <div class="ui-field">
                <label class="ui-label" for={`drugbag-name-${drug.key}`}>Drug name</label>
                <input id={`drugbag-name-${drug.key}`} class="field-control" bind:value={drug.name} />
              </div>
              <div class="ui-field">
                <label class="ui-label" for={`drugbag-stock-${drug.key}`}>Stock drug concentration</label>
                <label class="ui-quantity">
                  <input id={`drugbag-stock-${drug.key}`} class="field-control" type="number" min="0" step="any" bind:value={drug.concentration} inputmode="decimal" aria-describedby={`drugbag-stock-unit-${drug.key}`} />
                  <span class="ui-unit" aria-hidden="true" id={`drugbag-stock-unit-${drug.key}`}>mg/mL</span>
                </label>
              </div>
            {/if}
          </div>
          <div class="ui-field">
            <label class="ui-label row-label" for={`drugbag-dose-${drug.key}`}>Dose <span class="sr-only">{index + 1}</span></label>
            <div class="dose-entry">
              <input id={`drugbag-dose-${drug.key}`} class="field-control" type="number" min="0" step="any" bind:value={drug.dose} inputmode="decimal" aria-describedby={`drugbag-unit-${drug.key}`} />
              <select id={`drugbag-unit-${drug.key}`} aria-label={`Dose unit ${index + 1}`} class="field-select" bind:value={drug.unit}>
                {#each units as unit}<option value={unit}>{unit}</option>{/each}
              </select>
            </div>
          </div>
        </div>
      {/each}
    </div>
    <button class="ui-button ui-button-primary calculate-button" type="button" on:click={calculate}>Calculate</button>
  </section>

  <div class="ui-tool-stack output-column" class:awaiting-calculation={submittedInput === null}>
  {#if outcome?.error}
    <div class="ui-alert ui-alert-warning" role="alert">{outcome.error}</div>
  {:else if plan}
    <article class="ui-card prep-card" aria-labelledby="bag-prep-title">
      <div class="ui-card-padding prep-heading">
        <h2 class="ui-section-title" id="bag-prep-title">Bag preparation</h2>
        <div class="prep-summary">
          <p class="ui-instruction">Remove <strong class="ui-statement-value" data-testid="drugbag-removal">{plan.removalMl} mL</strong> from bag, then add...</p>
          <dl class="prep-timing">
            <div class="timing-metric">
              <dt class="ui-instruction">Pump rate</dt>
              <dd class="ui-statement-value">{fmt(pumpRate!, 1)} <span class="ui-unit">mL/hr</span></dd>
            </div>
            <div class="timing-metric">
              <dt class="ui-instruction">Duration</dt>
              <dd class="ui-statement-value">{fmt(runtime!, 2)} <span class="ui-unit">hours</span></dd>
            </div>
          </dl>
        </div>
        {#if roundedRate}
          <p class={Number(rate) < rateIncrement ? 'mt-2 ui-alert ui-alert-warning' : 'mt-2 ui-meta'}>
            Requested {rate} mL/hr rounds to {pumpRate} mL/hr at {rateIncrement} mL/hr increments.
          </p>
        {/if}
        {#each active.filter(result => result.belowFirstMark) as result}
          <p class="mt-2 ui-alert ui-alert-warning">
            {result.name}: calculated draw {fmt(result.rawDraw, 4)} mL rounds up to the first syringe mark ({result.draw} mL).
          </p>
        {/each}
      </div>
      <div class="results-grid ui-card-padding">
        <div class="result-table" role="table" aria-label="Medication preparation">
          <div class="result-row result-headings ui-label" role="row">
            <div role="columnheader">Medication</div>
            <div role="columnheader">Bag concentration</div>
            <div role="columnheader">Delivered dose</div>
            <div role="columnheader" class="draw-volume">Add to bag</div>
          </div>
          <div role="rowgroup">
            {#each active as result}
              {@const concentration = formatBagConcentration(result.bagConcentrationMgMl)}
              {@const difference = doseDifferenceText(Number(result.drug.dose), result.delivered)}
              <div class="result-row draw-result" role="row">
                <div role="rowheader" class="drug-name">{result.name}</div>
                <div role="cell" class="bag-concentration">
                  <span class="mobile-result-label ui-label" aria-hidden="true">In bag</span>
                  <strong class="ui-row-value">{concentration.value} <span class="ui-unit">{concentration.unit}</span></strong>
                </div>
                <div role="cell" class="delivered-result">
                  <span class="mobile-result-label ui-label" aria-hidden="true">Delivers</span>
                  <strong class="ui-row-value">{fmt(result.delivered)} <span class="ui-unit result-unit">{result.drug.unit}</span></strong>
                  {#if difference}
                    <span class="text-caption text-secondary">({difference})</span>
                  {/if}
                </div>
                <div role="cell" class="draw-volume">
                  <span class="ui-row-value">{volume(result.draw)} <span class="ui-unit">mL</span></span>
                  {#if result.fills > 1}<span class="ui-meta block">{result.fills} fills of a {result.syringe.sizeCc} mL syringe</span>{/if}
                </div>
              </div>
            {/each}
          </div>
        </div>
      </div>
    </article>
  {/if}

  {#if plan}
    <CRIWalkthrough rows={steps} method={mode === 'rate' ? 'Pump rate' : 'Bag duration'} />
  {/if}
  </div>
</section>

<style>
  .medications-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ui-group-gap);
  }
  .bag-settings-fields {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    align-items: end;
    gap: var(--ui-group-gap);
  }
  .mode-control { display: block; border: 0; padding: 0; margin: 0; }
  .mode-control legend { margin-bottom: var(--ui-field-gap); }
  .drug-list { display: grid; gap: 8px; min-width: 0; }
  .drug-row {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(15rem, 1fr);
    gap: 8px;
    min-width: 0;
    align-items: end;
  }
  @media (min-width: 768px) {
    .drug-row:not(.has-column-labels) .row-label {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
  .medication-fields { min-width: 0; }
  .dose-entry { display: grid; grid-template-columns: minmax(0, 1fr) minmax(8rem, 1fr); }
  .dose-entry input { border-inline-end: 0; border-start-end-radius: 0; border-end-end-radius: 0; }
  .dose-entry select { border-start-start-radius: 0; border-end-start-radius: 0; }
  .dose-entry :focus-visible { position: relative; z-index: 1; }
  .drug-picker { display: flex; min-width: 0; gap: var(--ui-field-gap); }
  .drug-picker select { flex: 1; }
  .custom-medication .medication-fields {
    display: grid;
    grid-template-columns: minmax(8rem, 1fr) minmax(0, 1.4fr) minmax(7rem, 1fr);
    align-items: end;
    gap: 8px;
  }
  .custom-medication .medication-select {
    padding-right: 1.2rem;
    background-position: right 0.3rem center;
  }
  .remove-drug { flex: 0 0 var(--ui-control-height); padding: 0; font-size: 20px; line-height: 1; }
  .add-drug { gap: 6px; }
  .add-drug > span { font-size: 18px; line-height: 1; }
  .calculate-button { display: none; }
  .output-column:empty { display: none; }
  .prep-card {
    --prep-row-inset: 10px;
    --prep-table-border-width: 1px;
    overflow: hidden;
  }
  .prep-heading { margin-inline: calc(var(--prep-row-inset) + var(--prep-table-border-width)); }
  .prep-summary {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px 16px;
    margin-top: 6px;
    overflow-wrap: anywhere;
  }
  .prep-timing { display: flex; flex-wrap: wrap; gap: 6px 16px; }
  .timing-metric { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 8px; }
  .timing-metric + .timing-metric { border-inline-start: 1px solid var(--ui-divider); padding-inline-start: 16px; }
  .results-grid { padding-top: 0; }
  .result-table { overflow: hidden; border: var(--prep-table-border-width) solid var(--ui-inset-border); border-radius: 6px; }
  .result-row {
    display: grid;
    grid-template-columns: minmax(0, 27fr) minmax(0, 24fr) minmax(0, 34fr) minmax(0, 15fr);
    align-items: center;
    gap: 10px;
    padding: 8px var(--prep-row-inset);
    overflow-wrap: anywhere;
  }
  .result-headings { background: var(--ui-surface); }
  .draw-result { background: var(--ui-surface-3); border-top: 1px solid var(--ui-result-divider); }
  .draw-result:nth-child(even) { background: color-mix(in srgb, var(--ui-surface-2) 78%, var(--ui-surface-3)); }
  .drug-name { color: var(--ui-text-100); font-size: 0.875rem; font-weight: 600; line-height: 1.25rem; }
  .result-unit { white-space: nowrap; }
  .mobile-result-label { display: none; }
  .draw-volume { text-align: right; }
  @media (max-width: 767px) {
    .bag-settings-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .output-column.awaiting-calculation { display: none; }
    .drug-row { grid-template-columns: minmax(0, 1fr); }
    .drug-row + .drug-row { border-top: 1px solid var(--ui-divider); padding-top: 12px; }
    .custom-medication .medication-fields {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .custom-medication .medication-fields > :first-child { grid-column: 1 / -1; }
    .calculate-button { display: inline-flex; }
    .prep-timing { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); width: 100%; gap: 8px; }
    .timing-metric { display: block; }
    .timing-metric + .timing-metric { padding-inline-start: 8px; }
    .result-headings {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .draw-result {
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: baseline;
      gap: 4px 8px;
    }
    .draw-result:first-child { border-top: 0; }
    .bag-concentration, .delivered-result { grid-column: 1 / -1; }
    .mobile-result-label { display: inline; color: var(--ui-text-200); margin-right: 4px; }
    .draw-volume { grid-column: 2; grid-row: 1; }
  }
</style>
