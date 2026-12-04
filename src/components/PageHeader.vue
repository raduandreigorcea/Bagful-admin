<script setup lang="ts">
import { type PropType } from 'vue'
import { formatRelative } from '../lib/format'
import AppIcon from './AppIcon.vue'
import { providePageRefresh } from '../lib/pageRefresh'

// Every page opens with the same four things: what it is, what it is for, when
// its numbers were read, and how to read them again.
//
// The timestamp matters more here than it looks. Nothing on this dashboard
// revalidates in the background, deliberately, so "as of when" always has an
// answer -- and this is where it is given.

defineProps({
  title: { type: String, required: true },
  description: { type: String, default: '' },
  fetchedAt: { type: Number as PropType<number | null>, default: null },
  busy: { type: Boolean, default: false },
  /** The service's own dashboard, opened in a new tab beside Refresh. */
  dashboard: { type: Object as PropType<{ label: string; href: string } | null>, default: null },
})

const emit = defineEmits<{ (e: 'refresh'): void }>()

providePageRefresh(() => emit('refresh'))
</script>

<template>
  <header class="head">
    <div class="head__text">
      <h1 class="head__title">{{ title }}</h1>
      <p v-if="description" class="head__desc">{{ description }}</p>
    </div>

    <div class="head__tools">
      <!-- First in a right-aligned row: its width changes with the wording
           ("now", "30 s ago"), and from here that moves no control. -->
      <span v-if="fetchedAt" class="head__stamp" :title="new Date(fetchedAt).toISOString()">
        Read {{ formatRelative(new Date(fetchedAt)) }}
      </span>

      <slot name="tools" />

      <a
        v-if="dashboard"
        class="u-btn"
        :href="dashboard.href"
        target="_blank"
        rel="noopener noreferrer"
        :title="`Open ${dashboard.label} in a new tab`"
      >
        <AppIcon name="external-link" :size="13" />
        {{ dashboard.label }}
      </a>

      <button
        type="button"
        class="u-btn head__refresh"
        :disabled="busy"
        title="Run every query on this page again"
        @click="emit('refresh')"
      >
        <AppIcon
          class="head__refresh-glyph"
          :class="{ 'head__refresh-glyph--spin': busy }"
          name="rotate-cw"
          :size="13"
        />
        Refresh
      </button>
    </div>
  </header>
</template>

<style scoped>
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
  flex-wrap: wrap;
}

/* The description gives way before the controls do: it wraps, they stay on the
   title's row. */
.head__text {
  flex: 1 1 18rem;
  min-width: 0;
}

.head__title {
  margin: 0;
  font-size: var(--text-xl);
  font-weight: var(--weight-extrabold);
  letter-spacing: -0.02em;
  color: var(--text-primary);
  line-height: var(--leading-tight);
  text-wrap: balance;
}

.head__desc {
  margin: var(--space-1) 0 0;
  font-size: var(--text-sm);
  color: var(--text-secondary);
  line-height: var(--leading-snug);
  max-width: 68ch;
  text-wrap: pretty;
}

.head__tools a.u-btn {
  text-decoration: none;
}

.head__tools {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
  justify-content: flex-end;
  margin-left: auto;
  max-width: 100%;
}

.head__stamp {
  margin-right: var(--space-1);
  font-size: var(--text-xs);
  color: var(--admin-text-faint);
  white-space: nowrap;
}

/* Geometry comes from .u-btn. This says only the one thing that is true of
   Refresh and of no other button: a disabled Refresh is busy, not forbidden. */
.head__refresh:disabled {
  cursor: progress;
}

.head__refresh-glyph--spin {
  display: inline-block;
  animation: head-spin 0.9s linear infinite;
}

@keyframes head-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .head__refresh-glyph--spin {
    animation: none;
  }
}
</style>
