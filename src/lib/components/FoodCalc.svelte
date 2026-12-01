<script lang="ts">
  import SegmentedToggle from './SegmentedToggle.svelte';
  import { PET_FOOD_CANS } from '@defs';
  import type { PetFoodCanDef, Species } from '@defs';
  import { buildFoodFeedingPlan, formatCanPortion, type FoodFeedingPlan } from '../helpers/food';
  import { patient, type Patient } from '../stores/patient';

  const DEFAULT_INTERVAL_HOURS = 6;
  const DEFAULT_RER_FACTOR = 1.0;


  let p: Patient = { weightKg: null, species: '', name: '' };
  $: p = $patient;

  let selectedSpecies: Species = 'dog';
  $: selectedSpecies = p.species || 'dog';

  let weightKg: number | null = null;
  $: weightKg = p.weightKg != null && !Number.isNaN(p.weightKg) && p.weightKg > 0 ? p.weightKg : null;

  let rerFactor: number | '' = DEFAULT_RER_FACTOR;
  let intervalHours: number | '' = DEFAULT_INTERVAL_HOURS;
  let customKcalPerCan: number | '' = '';
  let copiedFoodId: string | null = null;
  let copyingFoodId: string | null = null;
  let copyMessage = '';
  let fallbackNote = '';
  let copyContext = '';

  // A copied note describes one specific set of patient and feeding inputs.
  $: {
    const nextContext = JSON.stringify([p.name, selectedSpecies, weightKg, rerFactor, intervalHours, customKcalPerCan]);
    if (copyContext !== nextContext) {
      copyContext = nextContext;
      copiedFoodId = null;
      copyingFoodId = null;
      copyMessage = '';
      fallbackNote = '';
    }
  }

  function numeric(value: number | '' | null | undefined): number | null {
    if (value == null || value === '') return null;
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function fmt(value: number | null | undefined, digits = 2): string {
    if (value == null || Number.isNaN(value)) return '—';
    const num = Number(value);
    if (Math.abs(num) < 10 ** -digits) return Number(0).toFixed(digits);
    return num.toFixed(digits);
  }

  function fmtWhole(value: number | null | undefined): string {
    if (value == null || Number.isNaN(value)) return '—';
    return Math.round(Number(value)).toString();
  }

  function selectSpecies(species: Species): void {
    patient.update(prev => prev.species === species ? prev : { ...prev, species });
  }

  function feedingNote(plan: FoodFeedingPlan): string {
    const foodName = plan.food.id === 'custom' ? 'Custom food'
      : plan.food.id === 'hills-ad-urgent-care' ? "Hill's a/d" : plan.food.name;
    // Keep tiny positive portions from becoming zero in the copied note.
    const decimalCans = Number(plan.exactCansPerInterval.toFixed(2))
      || Number(plan.exactCansPerInterval.toPrecision(2));
    const calories = Math.round(decimalCans * plan.food.kcalPerCan);

    return `${foodName}: ${decimalCans} ${decimalCans === 1 ? 'can' : 'cans'} ` +
      `every ${plan.intervalHours} ${plan.intervalHours === 1 ? 'hour' : 'hours'} (${calories} kcal/feed).`;
  }

  async function copyNote(plan: FoodFeedingPlan): Promise<void> {
    const note = feedingNote(plan);
    const context = copyContext;
    copiedFoodId = null;
    copyingFoodId = plan.food.id;
    copyMessage = '';
    fallbackNote = '';

    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(note);
      if (context !== copyContext) return;
      copiedFoodId = plan.food.id;
      copyMessage = `Copied ${plan.food.id === 'custom' ? 'custom food' : plan.food.name} feeding note.`;
    } catch {
      if (context !== copyContext) return;
      fallbackNote = note;
      copyMessage = 'Clipboard unavailable. Select and copy the note below.';
    } finally {
      if (context === copyContext) copyingFoodId = null;
    }
  }

  function foodBrandRank(food: PetFoodCanDef): number {
    if (food.name.startsWith("Hill's ")) return 0;
    if (food.name.startsWith('Royal Canin ')) return 1;
    if (food.name.startsWith('Purina ')) return 2;
    return 3;
  }

  let rerFactorValue: number | null = null;
  let intervalHoursValue: number | null = null;
  let customKcalPerCanValue: number | null = null;
  $: rerFactorValue = numeric(rerFactor);
  $: intervalHoursValue = numeric(intervalHours);
  $: customKcalPerCanValue = numeric(customKcalPerCan);

  let foods: readonly PetFoodCanDef[] = [];
  $: foods = PET_FOOD_CANS
    .filter(food => food.species === selectedSpecies || food.species === 'both')
    .sort((a, b) => foodBrandRank(a) - foodBrandRank(b));

  let issues: string[] = [];
  $: {
    const next: string[] = [];

    if (rerFactorValue != null && rerFactorValue <= 0) {
      next.push('RER factor must be greater than 0.');
    }
    if (intervalHoursValue != null && intervalHoursValue <= 0) {
      next.push('Interval hours must be greater than 0.');
    }

    issues = next;
  }

  let plans: FoodFeedingPlan[] = [];
  $: plans = (
    weightKg != null &&
    rerFactorValue != null &&
    intervalHoursValue != null &&
    issues.length === 0
  )
    ? foods.map(food => buildFoodFeedingPlan({
        weightKg,
        rerFactor: rerFactorValue,
        intervalHours: intervalHoursValue,
        food,
      }))
    : [];

  let firstPlan: FoodFeedingPlan | undefined;
  $: firstPlan = plans[0];

  let customPlan: FoodFeedingPlan | null = null;
  $: customPlan = (
    weightKg != null &&
    rerFactorValue != null &&
    intervalHoursValue != null &&
    customKcalPerCanValue != null &&
    customKcalPerCanValue > 0 &&
    issues.length === 0
  )
    ? buildFoodFeedingPlan({
        weightKg,
        rerFactor: rerFactorValue,
        intervalHours: intervalHoursValue,
        food: {
          id: 'custom',
          name: 'Custom',
          canSize: '',
          species: 'both',
          kcalPerCan: customKcalPerCanValue,
        },
      })
    : null;

  let displayedPlans: FoodFeedingPlan[] = [];
  $: displayedPlans = customPlan ? [customPlan, ...plans] : plans;
</script>

<section class="ui-tool-stack text-body" aria-label="Food calculator">
  <div class="ui-card min-w-0 overflow-hidden">
    <div class="food-setup ui-card-padding">
      <div class="ui-inputs-four grid grid-cols-2 items-end gap-2 sm:gap-3 md:grid-cols-4">
        <div class="ui-field">
          <div class="ui-label">Species</div>
          <SegmentedToggle label="Species" first="Dog" second="Cat" secondSelected={selectedSpecies === 'cat'} onToggle={cat => selectSpecies(cat ? 'cat' : 'dog')} />
        </div>

        <label class="ui-field">
          <span class="ui-label">RER factor</span>
          <input
            class="field-control"
            type="number"
            min="0"
            step="0.01"
            bind:value={rerFactor}
            inputmode="decimal"
            placeholder="e.g., 1.0"
          />
        </label>

        <label class="ui-field">
          <span class="ui-label">Interval</span>
          <span class="ui-quantity">
            <input
              class="field-control"
              type="number"
              min="0"
              step="0.25"
              bind:value={intervalHours}
              inputmode="decimal"
              aria-label="Interval (hours)"
              placeholder="e.g., 6"
            />
            <span class="ui-unit">hr</span>
          </span>
        </label>

        <label class="ui-field">
          <span class="ui-label">Custom food</span>
          <span class="ui-quantity">
            <input
              class="field-control"
              type="number"
              min="0"
              step="1"
              bind:value={customKcalPerCan}
              inputmode="decimal"
              aria-label="Custom food (kcal/can)"
              placeholder="Optional"
            />
            <span class="ui-unit">kcal/can</span>
          </span>
        </label>
      </div>

      {#if issues.length}
        <div class="mt-2 ui-alert ui-alert-warning sm:mt-3" role="alert">
          {#each issues as issue}
            <div>{issue}</div>
          {/each}
        </div>
      {/if}

      {#if firstPlan}
        <p class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm sm:mt-3" aria-label="Feeding target">
          <span><span class="ui-label">Target</span> <strong class="ui-row-value">{fmtWhole(firstPlan.targetKcalPerDay)}</strong> <span class="ui-unit">kcal/day</span></span>
          <span><strong class="ui-row-value">{fmtWhole(firstPlan.kcalPerInterval)}</strong> <span class="ui-unit">kcal</span> every {intervalHoursValue} hr</span>
        </p>
      {/if}

      <p role="status" aria-live="polite" class:sr-only={!fallbackNote} class:mt-2={!!fallbackNote} class="ui-meta">{copyMessage}</p>
      {#if fallbackNote}
        <label class="ui-field mt-2">
          <span class="ui-label">Feeding note</span>
          <textarea
            class="field-control food-note"
            rows="2"
            readonly
            value={fallbackNote}
            on:focus={(event) => event.currentTarget.select()}
          ></textarea>
        </label>
      {/if}
    </div>

    {#if firstPlan}
      <table class="food-table w-full table-fixed border-t ui-rule text-left text-sm" aria-label="Food portions">
        <colgroup>
          <col class="food-name-column" />
          <col class="hidden xl:table-column" />
          <col class="hidden xl:table-column" />
          <col class="food-portion-column" />
          <col class="hidden md:table-column" />
          <col class="hidden md:table-column" />
          <col class="food-copy-column" />
        </colgroup>
        <thead class="border-b ui-rule bg-surface-sunken">
          <tr>
            <th scope="col" class="ui-label">Food</th>
            <th scope="col" class="ui-label hidden text-right xl:table-cell">Can size</th>
            <th scope="col" class="ui-label hidden text-right xl:table-cell">kcal/can</th>
            <th scope="col" class="food-portion-cell ui-label md:text-right">Per feeding</th>
            <th scope="col" class="ui-label hidden text-right md:table-cell">Exact <span class="ui-unit">(cans)</span></th>
            <th scope="col" class="ui-label hidden text-right md:table-cell">kcal/feed</th>
            <th scope="col" class="food-copy-cell ui-label"><span class="md:sr-only">Note</span></th>
          </tr>
        </thead>
        <tbody class="ui-table-rows">
          {#each displayedPlans as plan (plan.food.id)}
            <tr>
              <th scope="row" class="font-normal">
                <div class="break-words font-semibold leading-snug text-foreground">{plan.food.id === 'custom' ? 'Custom food' : plan.food.name}</div>
                <div class="mt-0.5 ui-meta-compact tabular-nums xl:hidden">
                  {#if plan.food.canSize}{plan.food.canSize} · {/if}{fmtWhole(plan.food.kcalPerCan)} kcal/can
                </div>
              </th>
              <td class="hidden text-right tabular-nums xl:table-cell">{plan.food.canSize || '—'}</td>
              <td class="hidden text-right tabular-nums xl:table-cell">{fmtWhole(plan.food.kcalPerCan)}</td>
              <td class="food-portion-cell md:text-right">
                <div class="ui-row-value leading-snug">{formatCanPortion(plan.roundedCansPerInterval)}</div>
                <div class="mt-0.5 ui-meta-compact tabular-nums md:hidden">{fmt(plan.exactCansPerInterval, 2)} exact</div>
                <div class="mt-0.5 ui-meta-compact tabular-nums md:hidden">{fmtWhole(plan.roundedKcalPerInterval)} kcal/feed</div>
              </td>
              <td class="hidden text-right tabular-nums md:table-cell">{fmt(plan.exactCansPerInterval, 2)}</td>
              <td class="hidden text-right tabular-nums md:table-cell">{fmtWhole(plan.roundedKcalPerInterval)}</td>
              <td class="food-copy-cell">
                <button
                  type="button"
                  class="ui-button ui-button-compact ui-action-quiet min-w-11 whitespace-nowrap"
                  aria-label={`Copy note for ${plan.food.id === 'custom' ? 'custom food' : plan.food.name}`}
                  title={copiedFoodId === plan.food.id ? 'Copied feeding note' : 'Copy feeding note'}
                  disabled={copyingFoodId !== null}
                  on:click={() => copyNote(plan)}
                >
                  <svg class="h-4 w-4 md:hidden" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                    {#if copiedFoodId === plan.food.id}
                      <path d="m4 10 4 4 8-8" stroke-linecap="round" stroke-linejoin="round" />
                    {:else}
                      <rect x="7" y="6" width="10" height="11" rx="1.5" />
                      <path d="M12 6V4.5A1.5 1.5 0 0 0 10.5 3h-6A1.5 1.5 0 0 0 3 4.5v8A1.5 1.5 0 0 0 4.5 14H7" />
                    {/if}
                  </svg>
                  <span class="hidden md:inline">{copiedFoodId === plan.food.id ? 'Copied' : 'Copy note'}</span>
                </button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
</section>

<style>
  @media (min-width: 1024px) {
    .food-setup { max-width: 51.5rem; margin-inline: auto; }
  }
  .food-note { min-height: 64px; resize: vertical; }

  .food-table th,
  .food-table td {
    padding: 0.5rem 0.625rem;
    vertical-align: top;
  }

  .food-name-column {
    width: 54%;
  }

  .food-copy-column {
    width: 3.5rem;
  }

  .food-table .food-portion-cell {
    padding-right: 0.25rem;
    padding-left: 0.25rem;
  }

  .food-table .food-copy-cell {
    padding-right: 0.375rem;
    padding-left: 0.375rem;
    text-align: center;
  }

  @media (max-width: 359px) {
    .food-name-column { width: 52%; }
  }

  @media (min-width: 768px) {
    .food-note { min-height: 54px; height: 54px; }

    .food-table th,
    .food-table td {
      padding-right: 0.75rem;
      padding-left: 0.75rem;
      vertical-align: middle;
    }

    .food-table tbody th,
    .food-table tbody td {
      padding-block: 4px;
    }

    .food-table .food-portion-cell {
      padding-right: 0.75rem;
      padding-left: 0.75rem;
    }

    .food-name-column {
      width: 43%;
    }

    .food-portion-column {
      width: 18%;
    }

    .food-copy-column {
      width: 8rem;
    }

    .food-table .food-copy-cell {
      padding-right: 0.75rem;
      padding-left: 0.75rem;
      text-align: right;
    }
  }

  @media (min-width: 80rem) {
    .food-name-column { width: 38%; }
    .food-portion-column { width: 12%; }
    .food-copy-column { width: 6.75rem; }
    .food-table tbody :is(th, td) { padding-block: 3px; }
  }
</style>
