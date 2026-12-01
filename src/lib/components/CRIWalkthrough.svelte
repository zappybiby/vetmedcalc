<script lang="ts">
  import CalculationStep from './CalculationStep.svelte';
  import ToolDisclosure from './ToolDisclosure.svelte';
  import { figure, type StepRow } from '../viewmodels/criWalkthrough';
  export let rows: StepRow[];
  export let method: string;
</script>

<ToolDisclosure title="Step-by-step calculations" subtitle={method}>
  <ol class="list-decimal pl-6">
    {#each rows as step}
      <CalculationStep label={step.label} explanation={step.why} math={step.math} note={step.note}>
        {#if step.draws}
          <table aria-label="Calculated and measurable syringe draws">
            <thead class="ui-label">
              <tr><th scope="col">Liquid</th><th scope="col">Calculated</th><th scope="col">Syringe</th><th scope="col">Draw</th></tr>
            </thead>
            <tbody>
              {#each step.draws as draw}
                <tr>
                  <th scope="row">{draw.liquid}</th>
                  <td class="ideal"><span class="mobile-label" aria-hidden="true">Calculated </span>{figure(draw.ideal)} mL</td>
                  <td class="syringe"><span class="mobile-label" aria-hidden="true">Syringe </span>{draw.syringe}</td>
                  <td class="draw"><span class="mobile-label" aria-hidden="true">Draw </span><strong class="ui-row-value">{figure(draw.actual)} mL</strong></td>
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
      </CalculationStep>
    {/each}
  </ol>
</ToolDisclosure>

<style>
  table { width: 100%; border-collapse: collapse; text-align: left; font-size: 0.875rem; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.25rem 0.5rem; vertical-align: baseline; }
  th:first-child { padding-inline-start: 0; }
  th:last-child, td:last-child { padding-inline-end: 0; }
  tbody tr + tr { border-top: 1px solid var(--ui-divider); }
  thead { border-bottom: 1px solid var(--ui-divider); }
  th:nth-child(2), th:last-child, .ideal, .draw { text-align: right; }
  th { font-weight: 600; }
  .mobile-label { display: none; }

  @media (max-width: 639px) {
    table, tbody { display: block; }
    thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    tbody tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-areas: "liquid liquid" "ideal draw" "syringe syringe"; gap: 2px 8px; padding-block: 6px; }
    th, td { padding: 0; border: 0; }
    tbody th { grid-area: liquid; }
    .ideal { grid-area: ideal; text-align: left; }
    .draw { grid-area: draw; text-align: left; }
    .syringe { grid-area: syringe; }
    .mobile-label { display: inline; margin-inline-end: 0.35em; color: var(--ui-text-300); }
  }
</style>
