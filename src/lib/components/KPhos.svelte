<script lang="ts">
  import SegmentedToggle from './SegmentedToggle.svelte';
  import KPhosTargetField from './KPhosTargetField.svelte';
  import CRIWalkthrough from './CRIWalkthrough.svelte';
  import { kphosPreparationIssue, kphosPumpRate, kphosSteps } from '../viewmodels/kphosWalkthrough';
  import {
    KPHOS_BASE_FLUIDS,
    KPHOS_K_MEQ_PER_ML,
    KPHOS_PHOS_MMOL_PER_ML,
    getKPhosBaseFluid,
    type KPhosBaseFluid,
    type KPhosBaseFluidId,
  } from '@defs';
  import {
    KPHOS_EXCESS_WARNING_FRACTION,
    calculateKPhosPlan,
    getKPhosExcessFraction,
    type KPhosKTargetBasis,
    type KPhosPhosTargetBasis,
    type KPhosMode,
    type KPhosPlan,
    type KPhosPlanInput,
  } from '../helpers/kphos';
  import { patient, type Patient } from '../stores/patient';

  type NumberInput = number | '' | null | undefined;

  let p: Patient = { weightKg: null, species: '', name: '' };
  $: p = $patient;

  let mode: KPhosMode = 'bag';
  function selectDestination(cri: boolean) {
    mode = cri ? 'cri' : 'bag';
  }
  let kTargetBasis: KPhosKTargetBasis = 'added';
  let phosTargetBasis: KPhosPhosTargetBasis = 'total';
  let mainFluidId: KPhosBaseFluidId = 'norm-r';
  let criDiluentFluidId: KPhosBaseFluidId = 'normal-saline';
  let mainBagVolumeMl: number | '' = 1000;
  let mainFluidRateMlHr: number | '' = '';
  let phosTargetMmolKgHr: number | '' = '';
  let kTargetMeqPerL: number | '' = '';
  let criDurationHr: number | '' = 12;
  let criRateMlHr: number | '' = '';

  let mainFluid: KPhosBaseFluid = getKPhosBaseFluid(mainFluidId);
  let criDiluentFluid: KPhosBaseFluid = getKPhosBaseFluid(criDiluentFluidId);
  $: mainFluid = getKPhosBaseFluid(mainFluidId);
  $: criDiluentFluid = getKPhosBaseFluid(criDiluentFluidId);

  function numeric(value: NumberInput): number | null {
    if (value == null || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function isPresent(value: NumberInput): boolean {
    return value != null && value !== '';
  }

  function isPositive(value: number | null): boolean {
    return value != null && value > 0;
  }

  function fmt(value: number | null | undefined, digits = 2): string {
    if (value == null || Number.isNaN(value)) return '—';
    const rounded = Number(value.toFixed(digits));
    return String(Object.is(rounded, -0) ? 0 : rounded);
  }

  function fmtCompact(value: number | null | undefined, maxDigits = 2): string {
    if (value == null || Number.isNaN(value)) return '—';
    const rounded = Number(value.toFixed(maxDigits));
    return (Object.is(rounded, -0) ? 0 : rounded).toLocaleString('en-US', { maximumFractionDigits: maxDigits });
  }

  function fmtStock(value: number | null | undefined): string {
    if (value == null || Number.isNaN(value)) return '—';
    return fmt(value, Math.abs(value) < 0.1 && value !== 0 ? 3 : 2);
  }

  function fmtDose(value: number | null | undefined): string {
    if (value == null || Number.isNaN(value)) return '—';
    const magnitude = Math.abs(value);
    return fmt(value, magnitude > 0 && magnitude < 0.01 ? 4 : magnitude < 0.1 ? 3 : 2);
  }

  function fmtConcentration(value: number | null | undefined): string {
    if (value == null || Number.isNaN(value)) return '—';
    return fmt(value, Math.abs(value) > 0 && Math.abs(value) < 0.1 ? 3 : 2);
  }

  function fmtContribution(value: number, digits = 1): string {
    const formatted = fmt(value, digits);
    return value > 0 ? `+${formatted}` : formatted;
  }

  function fmtConcentrationContribution(value: number): string {
    const formatted = fmtConcentration(value);
    return value > 0 ? `+${formatted}` : formatted;
  }


  let weightKg: number | null = null;
  let bagVolumeValue: number | null = null;
  let mainRateValue: number | null = null;
  let phosTargetValue: number | null = null;
  let kTargetValue: number | null = null;
  let criDurationValue: number | null = null;
  let criRateValue: number | null = null;
  $: weightKg = numeric(p.weightKg);
  $: bagVolumeValue = numeric(mainBagVolumeMl);
  $: mainRateValue = numeric(mainFluidRateMlHr);
  $: phosTargetValue = numeric(phosTargetMmolKgHr);
  $: kTargetValue = numeric(kTargetMeqPerL);
  $: criDurationValue = numeric(criDurationHr);
  $: criRateValue = numeric(criRateMlHr);

  let planInput: KPhosPlanInput;
  let plan: KPhosPlan;
  $: planInput = {
    mode,
    mainFluid,
    criDiluentFluid,
    weightKg,
    mainBagVolumeMl: bagVolumeValue,
    mainFluidRateMlHr: mainRateValue,
    phosTargetMmolKgHr: isPresent(phosTargetMmolKgHr) ? phosTargetValue : null,
    kTargetBasis,
    phosTargetBasis,
    kTargetMeqPerL: isPresent(kTargetMeqPerL) ? kTargetValue : null,
    criDurationHr: criDurationValue,
    criRateMlHr: isPresent(criRateMlHr) ? criRateValue : null,
  };
  $: plan = calculateKPhosPlan(planInput);
  $: pumpDisplay = kphosPumpRate(plan);

  let hasAnyTarget = false;
  let kBasisLabel = 'Added';
  $: hasAnyTarget = plan.hasPhosTarget || plan.hasKTarget;
  $: kBasisLabel = kTargetBasis === 'added' ? 'Added' : 'Total';

  let issues: string[] = [];
  $: {
    const next: string[] = [];

    if (plan.hasPhosTarget) {
      if (phosTargetValue == null || phosTargetValue < 0) next.push('Phosphate target must be 0 or greater.');
      if (!isPositive(weightKg)) next.push('Enter patient weight.');
      if (!isPositive(mainRateValue)) next.push('Enter the fluid rate.');
      if (mode === 'bag' && !isPositive(bagVolumeValue)) next.push('Enter bag volume.');
      if (mode === 'cri' && !isPositive(criDurationValue)) next.push('Enter the CRI duration.');
      if (mode === 'cri' && isPresent(criRateMlHr) && !isPositive(criRateValue)) {
        next.push('CRI rate must be greater than 0 or blank.');
      }
      const preparationIssue = kphosPreparationIssue(plan);
      if (preparationIssue) next.push(preparationIssue);
    }

    if (isPresent(kTargetMeqPerL)) {
      if (kTargetValue == null || kTargetValue < 0) next.push(`${kBasisLabel} potassium target must be greater than 0 or blank.`);
      if (plan.hasKTarget && !isPositive(bagVolumeValue)) next.push('Enter bag volume.');
    }

    issues = [...new Set(next)];
  }

  let alerts: string[] = [];
  $: {
    const next: string[] = [];
    if (plan.fluidsMeetPhosTarget && plan.hasPhosTarget && plan.kPhosRawStockMl === 0) {
      next.push('The selected fluids already meet the phosphate target.');
    } else if (mode === 'bag' && (plan.kPhosRawStockMl ?? 0) > 0 && plan.kPhosStockMl === 0) {
      next.push('The KPhos draw rounds to 0 mL. The main bag receives no added phosphate.');
    }
    if (phosTargetValue != null && plan.selectedPhosDeliveryMmolKgHr != null) {
      const excessFraction = getKPhosExcessFraction(phosTargetValue, plan.selectedPhosDeliveryMmolKgHr);
      if (excessFraction != null && excessFraction >= KPHOS_EXCESS_WARNING_FRACTION) {
        next.push(Number.isFinite(excessFraction)
          ? `${phosTargetBasis === 'total' ? 'Total' : 'Added'} phosphate exceeds the target by ${fmt(excessFraction * 100, 0)}%.`
          : `${phosTargetBasis === 'total' ? 'Total' : 'Added'} phosphate exceeds the zero target by ${fmt(plan.phosTargetExcessMmolKgHr, 4)} mmol/kg/hr.`);
      }
    }
    if (plan.kTargetExcessMeqPerL != null) {
      next.push(`${kBasisLabel} potassium already exceeds the target by ${fmt(plan.kTargetExcessMeqPerL, 2)} mEq/L; no KCl is needed.`);
    }
    if (mode === 'cri' && plan.criRequestedRateFeasible === false) {
      next.push(plan.criRateIssue === 'diluent-exceeds-phos-target'
        ? `${criDiluentFluid.label} exceeds the phosphate target at that rate. Use a lower rate or a phosphate-free diluent. The calculated rate for undiluted KPhos is ${pumpDisplay.value} mL/hr.`
        : `The entered CRI rate is too low. The calculated rate for undiluted KPhos is ${pumpDisplay.value} mL/hr.`);
    }
    alerts = next;
  }

  let kPhosAddedKMeq = 0;
  let kPhosAddedPhosMmol = 0;
  let kPhosAddedKMeqPerL = 0;
  let kPhosAddedPhosMmolPerL = 0;
  let criDiluentKMeq = 0;
  let criDiluentPhosMmol = 0;
  let finalCriKMeq = 0;
  let finalCriPhosMmol = 0;
  let finalCriKMeqPerMl = 0;
  let finalCriPhosMmolPerMl = 0;
  $: kPhosAddedKMeq = (plan.kPhosStockMl ?? 0) * KPHOS_K_MEQ_PER_ML;
  $: kPhosAddedPhosMmol = (plan.kPhosStockMl ?? 0) * KPHOS_PHOS_MMOL_PER_ML;
  $: kPhosAddedKMeqPerL = bagVolumeValue != null && bagVolumeValue > 0
    ? kPhosAddedKMeq * 1000 / bagVolumeValue
    : 0;
  $: kPhosAddedPhosMmolPerL = bagVolumeValue != null && bagVolumeValue > 0
    ? kPhosAddedPhosMmol * 1000 / bagVolumeValue
    : 0;
  $: criDiluentKMeq = criDiluentFluid.nativeKMeqPerL * (plan.criDiluentVolumeMl ?? 0) / 1000;
  $: criDiluentPhosMmol = criDiluentFluid.nativePhosMmolPerL * (plan.criDiluentVolumeMl ?? 0) / 1000;
  $: finalCriKMeq = kPhosAddedKMeq + criDiluentKMeq;
  $: finalCriPhosMmol = kPhosAddedPhosMmol + criDiluentPhosMmol;
  $: finalCriKMeqPerMl = plan.criTotalVolumeMl != null && plan.criTotalVolumeMl > 0
    ? finalCriKMeq / plan.criTotalVolumeMl
    : 0;
  $: finalCriPhosMmolPerMl = plan.criTotalVolumeMl != null && plan.criTotalVolumeMl > 0
    ? finalCriPhosMmol / plan.criTotalVolumeMl
    : 0;
</script>

<section class="ui-tool-stack text-body" aria-label="KPhos/KCl calculator">
  <article class="ui-card min-w-0" data-testid="kphos-input-card">
    <div data-testid="kphos-statements">
      <section class="kphos-form-section kphos-target-section ui-card-padding" aria-labelledby="kphos-targets-heading">
        <header class="kphos-target-heading">
          <h2 class="ui-section-title lg:sr-only" id="kphos-targets-heading">Electrolyte targets</h2>
          <div class="kphos-destination">
            <span class="ui-label">Add to</span>
            <div class="kphos-mode-control lg:hidden">
              <SegmentedToggle label="Add to" first="Bag" second="CRI" secondSelected={mode === 'cri'} onToggle={selectDestination} />
            </div>
            <div class="hidden lg:block">
              <SegmentedToggle label="Add to" first="Main bag" second="Separate CRI" secondSelected={mode === 'cri'} onToggle={selectDestination} />
            </div>
          </div>
        </header>
        <div class="kphos-targets">
          <KPhosTargetField electrolyte="phosphate" {mode} bind:basis={phosTargetBasis} bind:value={phosTargetMmolKgHr} />
          <KPhosTargetField electrolyte="potassium" {mode} bind:basis={kTargetBasis} bind:value={kTargetMeqPerL} />
        </div>
      </section>

      <div class="kphos-fluid-sections">
        <section class="kphos-form-section ui-card-padding" aria-labelledby="kphos-main-fluid-heading">
          <h2 class="ui-section-title" id="kphos-main-fluid-heading">Main fluid</h2>
          <div class="kphos-fluid-fields" class:kphos-no-bag={mode === 'cri' && !plan.hasKTarget}>
            <div class="ui-field">
              <label class="ui-label" for="kphos-main-fluid">Fluid type</label>
              <select id="kphos-main-fluid" class="field-select" aria-label="Fluid type" bind:value={mainFluidId}>
                {#each KPHOS_BASE_FLUIDS as fluid}<option value={fluid.id}>{fluid.label}</option>{/each}
              </select>
            </div>
            {#if mode === 'bag' || plan.hasKTarget}
              <div class="ui-field">
                <label class="ui-label" for="kphos-main-bag-volume">Bag volume</label>
                <label class="ui-quantity">
                  <input id="kphos-main-bag-volume" class="field-control" type="number" min="0" step="1" inputmode="decimal" aria-label="Bag volume (mL)" bind:value={mainBagVolumeMl} />
                  <span class="ui-unit" aria-hidden="true">mL</span>
                </label>
              </div>
            {/if}
            <div class="ui-field">
              <label class="ui-label" for="kphos-main-fluid-rate">Fluid rate</label>
              <label class="ui-quantity">
                <input id="kphos-main-fluid-rate" class="field-control" type="number" min="0" step="0.1" inputmode="decimal" aria-label="Fluid rate (mL/hr)" bind:value={mainFluidRateMlHr} />
                <span class="ui-unit" aria-hidden="true">mL/hr</span>
              </label>
            </div>
          </div>
        </section>

        {#if mode === 'cri'}
          <section class="kphos-form-section ui-card-padding" aria-labelledby="kphos-cri-heading">
            <h2 class="ui-section-title" id="kphos-cri-heading">CRI preparation</h2>
            <div class="kphos-fluid-fields">
              <div class="ui-field">
                <label class="ui-label" for="kphos-cri-diluent">Diluent</label>
                <select id="kphos-cri-diluent" class="field-select" aria-label="CRI diluent" bind:value={criDiluentFluidId}>
                  {#each KPHOS_BASE_FLUIDS as fluid}<option value={fluid.id}>{fluid.label}</option>{/each}
                </select>
              </div>
              <div class="ui-field">
                <label class="ui-label" for="kphos-cri-duration">Duration</label>
                <label class="ui-quantity">
                  <input id="kphos-cri-duration" class="field-control" type="number" min="0" step="0.1" inputmode="decimal" aria-label="Duration (hr)" bind:value={criDurationHr} />
                  <span class="ui-unit" aria-hidden="true">hr</span>
                </label>
              </div>
              <div class="ui-field">
                <label class="ui-label" for="kphos-cri-rate">CRI rate</label>
                <label class="ui-quantity">
                  <input id="kphos-cri-rate" class="field-control" type="number" min="0" step="0.1" inputmode="decimal" placeholder="optional" aria-label="CRI rate (mL/hr)" bind:value={criRateMlHr} />
                  <span class="ui-unit" aria-hidden="true">mL/hr</span>
                </label>
              </div>
            </div>
          </section>
        {/if}
      </div>
    </div>
  </article>

  {#if hasAnyTarget}
    <div class="ui-tool-stack" data-testid="kphos-results">
      {#if issues.length}
        <div class="ui-alert ui-alert-warning"><strong>Needed:</strong> {issues.join(' ')}</div>
      {:else}
        <section class="ui-tool-stack" aria-label="Preparation and delivery">
          {#if alerts.length}
            <div class="ui-alert ui-alert-warning">{alerts.join(' ')}</div>
          {/if}
          <div class="ui-tool-stack" data-testid="kphos-source-summary">
            <div class="ui-card kphos-plan">
              <section class="ui-card-padding" aria-labelledby="kphos-preparation">
                <h2 class="ui-section-title" id="kphos-preparation">Preparation</h2>
                {#if mode === 'cri' && plan.hasPhosTarget}
                  <div class="kphos-recipe">
                    <h3 class="ui-label">Mix the KPhos CRI</h3>
                    <dl class="kphos-prep-values">
                      <div><dt>Potassium phosphate (KPhos)</dt><dd class="ui-row-value" data-testid="kphos-stock-volume">{fmtStock(plan.kPhosStockMl)} <span class="ui-unit">mL</span></dd></div>
                      <div><dt>Diluent · {criDiluentFluid.label}</dt><dd class="ui-row-value" data-testid="cri-diluent-volume">{fmtStock(plan.criDiluentVolumeMl)} <span class="ui-unit">mL</span></dd></div>
                      <div><dt>{pumpDisplay.label}</dt><dd><strong class="ui-row-value" data-testid="cri-pump-rate">{pumpDisplay.value} <span class="ui-unit">mL/hr</span></strong> for {fmtCompact(plan.criActualRuntimeHr)} hr</dd></div>
                    </dl>
                  </div>
                {/if}
                {#if mode === 'bag' || plan.hasKTarget}
                  <div class="kphos-recipe">
                    <h3 class="ui-label">Add to {mode === 'cri' ? 'the separate' : 'the'} {fmtCompact(bagVolumeValue)} mL {mainFluid.label} bag</h3>
                    <dl class="kphos-prep-values">
                      {#if mode === 'bag' && plan.hasPhosTarget}
                        <div><dt>Potassium phosphate (KPhos)</dt><dd class="ui-row-value" data-testid="kphos-stock-volume">{fmtStock(plan.kPhosStockMl)} <span class="ui-unit">mL</span></dd></div>
                      {/if}
                      {#if plan.hasKTarget}
                        <div><dt>Potassium chloride (KCl)</dt><dd class="ui-row-value" data-testid="kcl-stock-volume">{fmtStock(plan.kClStockMl)} <span class="ui-unit">mL</span></dd></div>
                      {/if}
                    </dl>
                  </div>
                {:else}
                  <span class="sr-only" data-testid="kcl-stock-volume">No KCl requested</span>
                {/if}
              </section>
              <section class="ui-card-padding kphos-delivery-summary" aria-label="Total delivery from all sources" data-testid="kphos-delivery-summary">
                <h2 class="ui-section-title">Total delivery from all sources</h2>
                {#if plan.totalKDeliveryMeqKgHr != null && plan.totalPhosDeliveryMmolKgHr != null}
                  <dl class="kphos-delivery-values">
                    <div>
                      <dt class="ui-label">Phosphate</dt>
                      <dd data-testid="total-phos-delivery"><strong class="ui-result-value">{fmtDose(plan.totalPhosDeliveryMmolKgHr)}</strong> <span class="ui-unit">mmol/kg/hr</span></dd>
                    </div>
                    <div>
                      <dt class="ui-label">Potassium</dt>
                      <dd data-testid="total-k-delivery"><strong class="ui-result-value">{fmtDose(plan.totalKDeliveryMeqKgHr)}</strong> <span class="ui-unit">mEq/kg/hr</span></dd>
                    </div>
                  </dl>
                {:else}
                  <p class="mt-2 ui-meta">
                    Enter patient weight and fluid rate to see delivery.
                    <span class="sr-only" data-testid="total-phos-delivery">—</span>
                    <span class="sr-only" data-testid="total-k-delivery">—</span>
                  </p>
                {/if}
              </section>
            </div>
            <div class="ui-card ui-card-padding composition" class:two-tables={mode === 'cri' && plan.hasPhosTarget}>
              <table aria-label={mode === 'bag' ? 'Fluid bag composition' : plan.hasKTarget ? 'Main fluid bag composition' : 'Main fluid source'}>
                <caption class="ui-section-title">{mode === 'cri' && !plan.hasKTarget ? 'Main fluid delivery' : 'Main bag composition'}</caption>
                <thead>
                  <tr><th scope="col">Source</th><th scope="col">Potassium</th><th scope="col">Phosphate</th></tr>
                </thead>
                <tbody>
                  {#if mode === 'cri' && !plan.hasKTarget}
                    <tr data-testid="starting-fluid-component">
                      <th scope="row">Running fluid <span class="source-detail">{mainFluid.label} at {fmtCompact(mainRateValue)} mL/hr</span></th>
                      <td>{fmtDose(plan.mainNativeKDeliveryMeqKgHr)} <span class="ui-unit">mEq/kg/hr</span></td>
                      <td>{fmtDose(plan.mainNativePhosDeliveryMmolKgHr)} <span class="ui-unit">mmol/kg/hr</span></td>
                    </tr>
                  {:else}
                    <tr data-testid="starting-fluid-component">
                      <th scope="row">Starting bag <span class="source-detail">{fmtCompact(bagVolumeValue)} mL {mainFluid.label}</span></th>
                      <td>{fmtConcentration(mainFluid.nativeKMeqPerL)} <span class="ui-unit">mEq/L</span></td>
                      <td>{fmtConcentration(mainFluid.nativePhosMmolPerL)} <span class="ui-unit">mmol/L</span></td>
                    </tr>
                    {#if mode === 'bag' && plan.hasPhosTarget}
                      <tr data-testid="kphos-component">
                        <th scope="row">KPhos additive <span class="source-detail">{fmtStock(plan.kPhosStockMl)} mL</span></th>
                        <td>{fmtConcentrationContribution(kPhosAddedKMeqPerL)} <span class="ui-unit">mEq/L</span></td>
                        <td>{fmtConcentrationContribution(kPhosAddedPhosMmolPerL)} <span class="ui-unit">mmol/L</span></td>
                      </tr>
                    {/if}
                    {#if plan.hasKTarget}
                      <tr data-testid="kcl-component">
                        <th scope="row">KCl additive <span class="source-detail">{fmtStock(plan.kClStockMl)} mL</span></th>
                        <td>{fmtConcentrationContribution(plan.kClAddedMeqPerL ?? 0)} <span class="ui-unit">mEq/L</span></td>
                        <td>0 <span class="ui-unit">mmol/L</span></td>
                      </tr>
                    {/if}
                    <tr class="composition-total" data-testid="final-bag-component">
                      <th scope="row">{mode === 'bag' ? 'Final bag' : 'Final main bag'}</th>
                      <td data-testid="final-main-bag-k">{fmtConcentration(plan.finalMainBagKMeqPerL)} <span class="ui-unit">mEq/L</span></td>
                      <td>{fmtConcentration(plan.finalMainBagPhosMmolPerL)} <span class="ui-unit">mmol/L</span></td>
                    </tr>
                  {/if}
                </tbody>
              </table>

              {#if mode === 'cri' && plan.hasPhosTarget}
                <table aria-label="KPhos CRI composition">
                  <caption class="ui-section-title">KPhos CRI composition</caption>
                  <thead>
                    <tr><th scope="col">Source</th><th scope="col">Potassium</th><th scope="col">Phosphate</th></tr>
                  </thead>
                  <tbody>
                    <tr data-testid="kphos-component">
                      <th scope="row">KPhos stock drug <span class="source-detail">{fmtStock(plan.kPhosStockMl)} mL</span></th>
                      <td>{fmt(kPhosAddedKMeq, 1)} <span class="ui-unit">mEq</span></td>
                      <td>{fmt(kPhosAddedPhosMmol, 1)} <span class="ui-unit">mmol</span></td>
                    </tr>
                    <tr data-testid="cri-diluent-component">
                      <th scope="row">Diluent <span class="source-detail">{fmtStock(plan.criDiluentVolumeMl)} mL {criDiluentFluid.label}</span></th>
                      <td>{fmtContribution(criDiluentKMeq, 2)} <span class="ui-unit">mEq</span></td>
                      <td>{fmtContribution(criDiluentPhosMmol, 2)} <span class="ui-unit">mmol</span></td>
                    </tr>
                  </tbody>
                  <tbody data-testid="final-cri-component">
                    <tr class="composition-total">
                      <th scope="row">Prepared CRI <span class="source-detail">{fmtStock(plan.criTotalVolumeMl)} mL total</span></th>
                      <td>{fmt(finalCriKMeq, 2)} <span class="ui-unit">mEq</span></td>
                      <td>{fmt(finalCriPhosMmol, 2)} <span class="ui-unit">mmol</span></td>
                    </tr>
                    <tr>
                      <th scope="row">Final concentration</th>
                      <td>{fmtConcentration(finalCriKMeqPerMl)} <span class="ui-unit">mEq/mL</span></td>
                      <td>{fmtConcentration(finalCriPhosMmolPerMl)} <span class="ui-unit">mmol/mL</span></td>
                    </tr>
                  </tbody>
                </table>
              {/if}
            </div>
          </div>
        </section>
        <CRIWalkthrough method={mode === 'bag' ? 'Main fluid bag' : plan.hasPhosTarget ? 'Separate KPhos CRI' : 'KCl in the main bag'} rows={kphosSteps(planInput, plan)} />
      {/if}
    </div>
  {/if}

  <div class="sr-only" aria-live="polite" aria-atomic="true">
    {#if issues.length}
      KPhos/KCl setup needs more information.
    {:else if hasAnyTarget}
      KPhos/KCl calculation updated. KPhos {plan.hasPhosTarget ? `${fmtStock(plan.kPhosStockMl)} mL` : 'not requested'}. KCl {plan.hasKTarget ? `${fmtStock(plan.kClStockMl)} mL` : 'not requested'}. Total potassium {fmt(plan.totalKDeliveryMeqKgHr, 4)} mEq/kg/hr. Total phosphate {fmt(plan.totalPhosDeliveryMmolKgHr, 4)} mmol/kg/hr.
    {/if}
  </div>
</section>

<style>
  .kphos-form-section,
  .kphos-targets,
  .kphos-fluid-fields {
    display: grid;
    min-width: 0;
    gap: var(--ui-group-gap);
  }

  .kphos-target-heading,
  .kphos-destination {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
  }

  .kphos-target-heading { justify-content: space-between; }
  .kphos-mode-control { width: 8rem; }
  .kphos-fluid-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }

  .kphos-fluid-sections {
    display: grid;
    border-top: 1px solid var(--ui-divider);
  }

  .kphos-fluid-sections > section + section {
    border-top: 1px solid var(--ui-divider);
  }

  @media (max-width: 639px) {
    .kphos-mode-control { width: 6.5rem; }
    .kphos-fluid-fields:not(.kphos-no-bag) > :first-child { grid-column: 1 / -1; }
  }

  @media (min-width: 640px) {
    .kphos-fluid-fields:not(.kphos-no-bag) {
      grid-template-columns: minmax(0, 1.3fr) repeat(2, minmax(0, 1fr));
    }
  }

  @media (min-width: 960px) {
    .kphos-targets {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: calc(2 * var(--ui-card-padding) + 1px);
    }

    .kphos-fluid-sections { grid-auto-columns: minmax(0, 1fr); grid-auto-flow: column; }
    .kphos-fluid-sections > section + section {
      border-top: 0;
      border-inline-start: 1px solid var(--ui-divider);
    }
  }

  .kphos-plan {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  @media (min-width: 1024px) {
    .kphos-target-section {
      grid-template-columns: minmax(12.5rem, 0.7fr) minmax(0, 2fr);
      align-items: end;
    }
    .kphos-target-heading {
      display: block;
      padding-inline-end: var(--ui-card-padding);
      border-inline-end: 1px solid var(--ui-divider);
    }
    .kphos-destination {
      display: grid;
      gap: var(--ui-field-gap);
    }
    .kphos-destination > .ui-label { padding-inline-start: var(--spacing); }
    .kphos-targets { gap: var(--ui-group-gap); }
  }

  .kphos-recipe { margin-top: 8px; }
  .kphos-recipe + .kphos-recipe {
    padding-top: 8px;
    border-top: 1px solid var(--ui-divider);
  }

  .kphos-prep-values, .kphos-delivery-values {
    display: grid;
    gap: 4px;
    margin-top: 4px;
    color: var(--ui-text-300);
    font-size: 0.875rem;
    line-height: 1.25rem;
    font-variant-numeric: tabular-nums;
  }

  .kphos-prep-values > div, .kphos-delivery-values > div {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    gap: 8px;
  }

  .kphos-plan dd { text-align: end; }
  .kphos-prep-values .ui-row-value { font-size: 1.0625rem; }
  .kphos-delivery-values { gap: 8px; margin-top: 8px; }
  .kphos-delivery-values > div + div {
    border-block-start: 1px solid var(--ui-divider);
    padding-block-start: 8px;
  }
  .kphos-delivery-summary { border-top: 1px solid var(--ui-divider); }

  .composition {
    display: grid;
    align-items: start;
    gap: var(--ui-group-gap);
  }

  .composition table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    color: var(--ui-text-200);
    font-size: 0.875rem;
    line-height: 1.25rem;
    font-variant-numeric: tabular-nums;
  }

  .composition caption { padding-bottom: 6px; text-align: start; }
  .composition :is(th, td) { padding: 5px 8px; text-align: end; }
  .composition th:first-child { width: 42%; text-align: start; }
  .composition thead { background: var(--ui-surface-3); }
  .composition thead th { font-size: 0.8125rem; font-weight: 600; }
  .composition tbody tr { border-top: 1px solid var(--ui-divider); }
  .composition tbody th { font-weight: 600; }
  .composition .ui-unit { white-space: nowrap; }

  .source-detail { display: block; color: var(--ui-text-300); font-weight: 400; }
  .composition-total { background: var(--ui-surface-3); color: var(--ui-text-100); font-weight: 700; }
  .composition-total th { font-weight: 700; }

  @media (max-width: 639px) {
    .composition :is(th, td) { padding-inline: 6px; }
    .composition th:first-child { width: 40%; }
  }

  @media (min-width: 960px) {
    .composition.two-tables { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: calc(2 * var(--ui-card-padding)); }
    .source-detail { display: inline; margin-inline-start: 6px; }
    .kphos-plan { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .kphos-delivery-summary { border-top: 0; border-inline-start: 1px solid var(--ui-divider); }
    .kphos-recipe h3, .kphos-prep-values dt {
      color: var(--ui-text-100);
      font-size: 1rem;
      font-weight: 650;
    }
    .kphos-prep-values .ui-row-value { font-size: 1.5rem; line-height: 1.25; }
    .kphos-prep-values .ui-unit { font-size: 0.875rem; }
  }

  @media screen and (min-width: 1280px) {
    .kphos-plan:has(.kphos-recipe + .kphos-recipe) {
      grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
    }
    .kphos-plan > section:has(.kphos-recipe + .kphos-recipe) {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-content: start;
      column-gap: var(--ui-card-padding);
    }
    .kphos-plan .ui-section-title { grid-column: 1 / -1; }
    .kphos-recipe + .kphos-recipe {
      border-block-start: 0;
      padding-block-start: 0;
      border-inline-start: 1px solid var(--ui-divider);
      padding-inline-start: var(--ui-card-padding);
    }
  }
</style>
