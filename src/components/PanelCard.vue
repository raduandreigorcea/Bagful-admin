<script setup lang="ts">
// The one container. Everything on a page is one of these, so the page is a
// grid of panels and nothing has to invent its own frame.
//
// It owns the header row (title, an optional note, and an actions slot) and
// nothing else. Body layout belongs to whatever is inside, because a table, a
// chart and a definition list want different padding and a container that tries
// to serve all three ends up fighting each of them.

import { provide, shallowRef } from 'vue'
import AppSpinner from './AppSpinner.vue'
import { panelFootKey } from '../lib/panelFoot'

defineProps({
  title: { type: String, default: '' },
  /** Refetching what is already on screen. Beside the title rather than over
   *  the body, because the numbers there are still true until the new ones land. */
  busy: { type: Boolean, default: false },
  /** One line under the title. Where a derived metric admits it is derived. */
  note: { type: String, default: '' },
  /** Removes body padding, for a table that should meet the panel edge. */
  flush: { type: Boolean, default: false },
  /** Lets the panel stretch to its grid row rather than hug its content. */
  fill: { type: Boolean, default: false },
})

// A table's own control (Export CSV) moves down into the footer when there is
// one, instead of taking a strip to itself above the pager.
const footExtra = shallowRef<HTMLElement | null>(null)
provide(panelFootKey, footExtra)
</script>

<template>
  <section class="panel" :class="{ 'panel--fill': fill }">
    <header v-if="title || $slots.actions" class="panel__head">
      <div class="panel__heading">
        <div class="panel__titlerow">
          <h3 v-if="title" class="panel__title">{{ title }}</h3>
          <AppSpinner v-if="busy" :size="12" label="Refreshing" class="panel__spinner" />
        </div>
        <p v-if="note" class="panel__note">{{ note }}</p>
      </div>
      <div v-if="$slots.actions" class="panel__actions">
        <slot name="actions" />
      </div>
    </header>
    <div class="panel__body" :class="{ 'panel__body--flush': flush }">
      <slot />
    </div>
    <footer v-if="$slots.footer" class="panel__foot">
      <div class="panel__foot-main"><slot name="footer" /></div>
      <div ref="footExtra" class="panel__foot-extra"></div>
    </footer>
  </section>
</template>

<style scoped>
.panel {
  background: var(--bg-surface);
  border: var(--border-width-thin) solid var(--border-main);
  /* Deliberately tighter than Bagful's AppCard, which rounds at 24px. That
     radius is right for a single card on a phone; at a grid of twelve panels it
     reads as soft and eats the alignment between their edges. */
  border-radius: var(--radius-lg);
  display: flex;
  flex-direction: column;
  min-width: 0;
  /* Deliberately NOT `overflow: hidden`. It would round the tinted head and foot
     against this edge in one declaration, and it would also clip the chart
     tooltip in LineChart, which is absolutely positioned and routinely reaches
     past the panel it is drawn in. The head and foot round themselves instead,
     one radius shorter to sit inside this border. */
  box-shadow: var(--elevation-soft);
}

.panel--fill {
  height: 100%;
}

.panel__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-bottom: var(--border-width-thin) solid var(--border-light);
  min-height: 48px;
}

.panel__heading {
  min-width: 0;
}

.panel__titlerow {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.panel__spinner {
  color: var(--admin-text-faint);
}

.panel__title {
  margin: 0;
  font-size: var(--text-base);
  font-weight: var(--weight-semibold);
  color: var(--text-primary);
  letter-spacing: -0.01em;
}

.panel__note {
  margin: 2px 0 0;
  font-size: var(--text-xs);
  color: var(--text-secondary);
  line-height: var(--leading-snug);
}

.panel__actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: none;
}

.panel__body {
  padding: var(--space-5) var(--space-4);
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.panel__body--flush {
  padding: 0;
}

.panel__foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-top: var(--border-width-thin) solid var(--border-light);
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.panel__foot-main {
  flex: 1;
  min-width: 0;
}

.panel__foot-extra:empty {
  display: none;
}
</style>
