<script lang="ts">
  import ToolDisclosure from './ToolDisclosure.svelte';
  import {
    buildBloodTransfusionPlan,
    type BloodTransfusionPlan,
    type TransfusionInterval,
  } from '../viewmodels/bloodTransfusionViewModel';

  let totalVolumeMl: number | '' = '';
  let totalTimeHr: number | '' = '';

  function numeric(value: number | '' | null | undefined): number | null {
    if (value == null || value === '') return null;
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function fmt(value: number | null | undefined, digits = 2): string {
    if (value == null || Number.isNaN(value)) return 'N/A';
    const num = Number(value);
    if (Math.abs(num) < 10 ** -digits) return Number(0).toFixed(digits);
    return num.toFixed(digits);
  }

  function fmtSigned(value: number | null | undefined, digits = 2): string {
    if (value == null || Number.isNaN(value)) return 'N/A';
    const num = Number(value);
    if (Math.abs(num) < 10 ** -digits) return Number(0).toFixed(digits);
    const rounded = fmt(num, digits);
    if (rounded === 'N/A') return rounded;
    return num > 0 ? `+${rounded}` : rounded;
  }

  function formatMinutes(value: number | null | undefined): string {
    if (value == null || Number.isNaN(value)) return 'N/A';
    const rounded = Math.round(value * 10) / 10;
    return Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1);
  }

  function intervalLabel(step: TransfusionInterval): string {
    return `${formatMinutes(step.startMin)}-${formatMinutes(step.endMin)} min`;
  }

  let volumeValue: number | null = null;
  let timeValue: number | null = null;
  $: volumeValue = numeric(totalVolumeMl);
  $: timeValue = numeric(totalTimeHr);

  let issues: string[] = [];
  let showIssues = false;
  let hasInput = false;
  $: hasInput = totalVolumeMl !== '' || totalTimeHr !== '';
  $: {
    const next: string[] = [];
    if (volumeValue != null && volumeValue <= 0) {
      next.push('Total volume must be greater than 0 mL.');
    }
    if (timeValue != null && timeValue <= 1) {
      next.push('Total time must be greater than 1 hour.');
    }
    issues = next;
    showIssues = hasInput && next.length > 0;
  }

  let plan: BloodTransfusionPlan | null = null;
  $: plan = (volumeValue != null && timeValue != null && issues.length === 0)
    ? buildBloodTransfusionPlan({ targetVolumeMl: volumeValue, totalHours: timeValue })
    : null;

  let summaryOpen = false;
  $: if (!hasInput) summaryOpen = false;
</script>

<section class="ui-tool-stack text-body" aria-label="Blood transfusion planner">
  <div class="grid min-w-0 gap-2 sm:gap-3">
    <div class="ui-card min-w-0 ui-card-padding">
      <div class="ui-inputs-two grid gap-2 min-[360px]:grid-cols-2 sm:gap-3">
        <label class="ui-field">
          <span class="ui-label">Total volume</span>
          <span class="ui-quantity">
            <input
              class="field-control"
              type="number"
              min="0"
              step="1"
              bind:value={totalVolumeMl}
              inputmode="decimal"
              aria-label="Total volume (mL)"
              placeholder="e.g., 250"
            />
            <span class="ui-unit">mL</span>
          </span>
        </label>

        <label class="ui-field">
          <span class="ui-label">Total time</span>
          <span class="ui-quantity">
            <input
              class="field-control"
              type="number"
              min="0"
              step="0.1"
              bind:value={totalTimeHr}
              inputmode="decimal"
              aria-label="Total time (hr)"
              placeholder="e.g., 3"
            />
            <span class="ui-unit">hr</span>
          </span>
        </label>
      </div>

      {#if showIssues}
        <div class="mt-3 ui-alert ui-alert-warning" role="alert">
          {#each issues as issue}
            <div>{issue}</div>
          {/each}
        </div>
      {/if}

      <div class="blood-setup-note mt-2 ui-meta">
        First hour ramps at 20/40/60/80% of the final rate, then continues at the final rate.
      </div>
    </div>

    {#if hasInput}
      <div class="ui-card min-w-0 ui-card-padding">
        <h3 class="ui-section-title">Step-by-step plan</h3>
        {#if plan}
          <div class="mt-2 sm:mt-3">
            <table class="blood-schedule w-full text-right text-sm tabular-nums" aria-label="Transfusion schedule">
              <thead class="bg-surface-sunken">
                <tr class="border-b ui-rule">
                  <th scope="col" class="ui-label text-left">Interval</th>
                  <th scope="col" class="ui-label">Rate <span class="ui-unit">(mL/hr)</span></th>
                  <th scope="col" class="ui-label">Volume <span class="ui-unit">(mL)</span></th>
                  <th scope="col" class="ui-label">Cumulative <span class="ui-unit">(mL)</span></th>
                </tr>
              </thead>
              <tbody class="ui-table-rows">
                {#each plan.steps as step}
                  <tr>
                    <th scope="row" class="text-left font-semibold">{intervalLabel(step)}</th>
                    <td class="ui-row-value">
                      <span class="ui-label sm:hidden" aria-hidden="true">Rate <span class="ui-unit">(mL/hr)</span></span>
                      {fmt(step.rateMlHr, 0)}
                    </td>
                    <td>
                      <span class="ui-label sm:hidden" aria-hidden="true">Volume <span class="ui-unit">(mL)</span></span>
                      {fmt(step.volumeMl, 2)}
                    </td>
                    <td>
                      <span class="ui-label sm:hidden" aria-hidden="true">Cumulative <span class="ui-unit">(mL)</span></span>
                      {fmt(step.cumulativeMl, 2)}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {:else}
          <div class="mt-3 text-sm text-muted">Enter a total volume and a total time greater than 1 hour.</div>
        {/if}
      </div>

      <ToolDisclosure title="Summary" bind:open={summaryOpen}>
        <div id="blood-transfusion-summary">
          {#if plan}
            <div class="grid gap-2 text-sm md:grid-cols-2 md:gap-x-6">
              <div class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
                <span class="text-secondary">Ideal final rate</span>
                <span class="ui-row-value">{fmt(plan.summary.idealFinalRateMlHr, 2)} <span class="ui-unit">mL/hr</span></span>
              </div>
              <div class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
                <span class="text-secondary">Final rate (rounded)</span>
                <span class="ui-row-value">{fmt(plan.summary.finalRateMlHr, 0)} <span class="ui-unit">mL/hr</span></span>
              </div>
              <div class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
                <span class="text-secondary">Total time</span>
                <span class="ui-row-value">{fmt(plan.summary.totalHours, 2)} <span class="ui-unit">hr</span></span>
              </div>
              <div class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
                <span class="text-secondary">Target volume</span>
                <span class="ui-row-value">{fmt(plan.summary.targetVolumeMl, 2)} <span class="ui-unit">mL</span></span>
              </div>
              <div class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
                <span class="text-secondary">Delivered volume</span>
                <span class="ui-row-value">{fmt(plan.summary.deliveredVolumeMl, 2)} <span class="ui-unit">mL</span></span>
              </div>
              <div class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
                <span class="text-secondary">Delta vs target</span>
                <span class="ui-row-value">{fmtSigned(plan.summary.deltaMl, 2)} <span class="ui-unit">mL</span></span>
              </div>
            </div>
            <div class="mt-2 ui-meta">
              Rates are rounded to whole mL/hr (minimum 1). Delivered volume can differ slightly from target.
            </div>
          {:else}
            <div class="text-sm text-muted">Enter a total volume and a total time greater than 1 hour.</div>
          {/if}
        </div>
      </ToolDisclosure>
    {/if}
  </div>
</section>

<style>
  .blood-schedule :is(th, td) { padding: 8px 12px; }
  @media (min-width: 1024px) {
    .blood-setup-note { text-align: center; }
  }
  @media (max-width: 639px) {
    .blood-schedule, .blood-schedule tbody { display: block; }
    .blood-schedule thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .blood-schedule tbody tr { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px 8px; padding-block: 8px; }
    .blood-schedule :is(th, td) { min-width: 0; padding: 0; }
    .blood-schedule tbody th { grid-column: 1 / -1; }
    .blood-schedule td { display: grid; align-content: start; gap: 2px; text-align: left; }
  }
</style>
