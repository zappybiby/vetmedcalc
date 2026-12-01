<script lang="ts">
  import BloodTransfusion from './BloodTransfusion.svelte';
  import CPRLabelsTool from './CPRLabelsTool.svelte';
  import CRICalculator from './CRICalculator.svelte';
  import DrugInBag from './DrugInBag.svelte';
  import FoodCalc from './FoodCalc.svelte';
  import InsOuts from './InsOuts.svelte';
  import KPhos from './KPhos.svelte';
  import PatientPanel from './PatientPanel.svelte';
  import RERCalculator from './RERCalculator.svelte';
  import { cprBatchMode } from '../stores/cprUi';

  type Tab = { id: string; label: string };
  const tabs: Tab[] = [
    { id: 'cri',     label: 'CRI Calculator' },
    { id: 'drugbag', label: 'Multi-Drug CRI' },
    { id: 'insouts', label: 'Ins & Outs' },
    { id: 'rer',     label: 'Tube Feeding' },
    { id: 'food',    label: 'Food Calculator' },
    { id: 'kphos',   label: 'KPhos/KCl' },
    { id: 'blood',   label: 'Blood Transfusion' },
    { id: 'cpr',     label: 'CPR Labels' },
  ];

  let active: Tab['id'] = 'cri';
  const desktopWidths: Record<string, string> = {
    cri: '56rem', drugbag: '56rem', insouts: '38rem', rer: '50rem',
    food: '65rem', kphos: '65rem', blood: '50rem', cpr: '36rem',
  };

  function selectTab(id: Tab['id']) {
    if (active === 'cpr' && id !== 'cpr' && $cprBatchMode) {
      cprBatchMode.set(false);
    }
    active = id;
  }

  function navigateTabs(event: KeyboardEvent, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % tabs.length; break;
      case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    selectTab(tabs[next].id);
    document.getElementById(`tab-${active}`)?.focus();
  }
</script>

<section class="ui-tool-stack w-full" aria-label="Main tools">
  <div class="ui-tablist">
    <div class="contents" role="tablist" aria-label="Tool tabs">
      {#each tabs as t, i}
        <button
          type="button"
          id={`tab-${t.id}`}
          class="ui-tab"
          role="tab"
          aria-controls="tool-panel"
          aria-selected={active === t.id}
          tabindex={active === t.id ? 0 : -1}
          on:keydown={event => navigateTabs(event, i)}
          on:click={() => selectTab(t.id)}
        >
          {t.label}
        </button>
      {/each}
    </div>
    <slot name="tab-extra" />
  </div>

  {#if !$cprBatchMode}
    <div class="patient-header" style:--cri-tool-width={desktopWidths.cri}>
      <slot name="brand" />
      <PatientPanel />
    </div>
  {/if}

  <div
    class="tool-panel mx-auto w-full max-w-[1040px] min-w-0"
    style:--desktop-tool-width={active === 'cpr' && $cprBatchMode ? '44rem' : desktopWidths[active]}
    id="tool-panel"
    role="tabpanel"
    aria-labelledby={`tab-${active}`}
  >
    <div hidden={active !== 'cri'}>
      <CRICalculator />
    </div>
    <div hidden={active !== 'drugbag'}>
      <DrugInBag />
    </div>
    <div hidden={active !== 'insouts'}>
      <InsOuts />
    </div>
    <div hidden={active !== 'rer'}>
      <RERCalculator />
    </div>
    <div hidden={active !== 'food'}>
      <FoodCalc />
    </div>
    <div hidden={active !== 'kphos'}>
      <KPhos />
    </div>
    <div hidden={active !== 'blood'}>
      <BloodTransfusion />
    </div>
    <div hidden={active !== 'cpr'}>
      <CPRLabelsTool />
    </div>
  </div>
</section>

<style>
  @media (min-width: 1024px) {
    .tool-panel { max-width: var(--desktop-tool-width); }
  }
</style>
