<script lang="ts">
  import ToolDisclosure from './ToolDisclosure.svelte';
  import { figure, type StepRow } from '../viewmodels/criWalkthrough';
  export let rows: StepRow[];
</script>

<ToolDisclosure title="Step-By-Step calculations">
  <ol class="walkthrough">
    {#each rows as step, index}
      <li>
        <span class="number" aria-hidden="true">{index + 1}</span>
        <div class="step">
          <h3>{step.label}</h3>
          <p>{step.why}</p>
          {#if step.draws}
            <table>
              <thead><tr><th scope="col">Liquid</th><th scope="col">Calculated</th><th scope="col">Syringe</th><th scope="col">Draw</th></tr></thead>
              <tbody>
                {#each step.draws as draw}
                  <tr>
                    <th scope="row">{draw.liquid}</th>
                    <td class="ideal"><span class="mobile-label" aria-hidden="true">Calculated </span>{figure(draw.ideal)} mL</td>
                    <td class="syringe"><span class="mobile-label" aria-hidden="true">Syringe </span>{draw.syringe}</td>
                    <td class="draw"><span class="mobile-label" aria-hidden="true">Draw </span><strong>{figure(draw.actual)} mL</strong></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {/if}
          <div class="working">
            {#each step.math.split('\n') as line}<div>{line}</div>{/each}
          </div>
          {#if step.note}<p class="note">{step.note}</p>{/if}
        </div>
      </li>
    {/each}
  </ol>
</ToolDisclosure>

<style>
  .walkthrough { max-width: 80ch; list-style: none; margin: 0 auto; padding: 0; }
  li { display: grid; grid-template-columns: 1.6rem minmax(0, 1fr); gap: 0.75rem; padding: 0.85rem 0; }
  li:first-child { padding-top: 0; }
  li:last-child { padding-bottom: 0; }
  li + li { border-top: 1px solid var(--ui-divider); }
  .number { display: grid; place-items: center; align-self: start; min-height: 1.6rem; border-radius: 50%; background: var(--ui-accent-surface); color: var(--ui-text-100); font-size: 0.8rem; font-weight: 700; }
  .step { min-width: 0; overflow-wrap: anywhere; }
  h3 { margin: 0; color: var(--ui-text-100); font-weight: 700; font-size: 1rem; }
  p { margin: 0.25rem 0 0; color: var(--ui-text-200); font-size: 0.9rem; line-height: 1.5; }
  .working { margin-top: 0.4rem; padding-inline-start: 0.65rem; border-inline-start: 2px solid var(--ui-accent-border); color: var(--ui-text-100); font-variant-numeric: tabular-nums; font-size: 0.93rem; }
  .working div + div { margin-top: 0.2rem; }
  .note { font-weight: 600; }
  table { width: 100%; margin: 0.5rem 0; border-collapse: collapse; text-align: left; font-size: 0.85rem; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.3rem 0.45rem; vertical-align: top; border-bottom: 1px solid var(--ui-divider); }
  thead th { color: var(--ui-text-300); }
  tbody th, td { color: var(--ui-text-100); }
  .mobile-label { display: none; }
  @media (max-width: 600px) {
    li { grid-template-columns: 1.35rem minmax(0, 1fr); gap: 0.45rem; }
    .number { min-height: 1.35rem; }
    table, tbody { display: block; }
    thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    tbody tr { display: grid; grid-template-columns: 1fr 1fr; grid-template-areas: "liquid liquid" "ideal draw" "syringe syringe"; gap: 0.1rem 0.5rem; padding: 0.4rem 0; border-bottom: 1px solid var(--ui-divider); }
    th, td { padding: 0; border: 0; }
    tbody th { grid-area: liquid; }
    .ideal { grid-area: ideal; }
    .draw { grid-area: draw; }
    .syringe { grid-area: syringe; }
    .mobile-label { display: inline; margin-inline-end: 0.35em; color: var(--ui-text-300); }
  }
</style>
