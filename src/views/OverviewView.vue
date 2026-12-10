<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import PanelCard from '../components/PanelCard.vue'
import StatTile from '../components/StatTile.vue'
import LineChart from '../components/LineChart.vue'
import type { Series } from '../lib/uiTypes'
import BarChart from '../components/BarChart.vue'
import PieChart from '../components/PieChart.vue'
import StateBlock from '../components/StateBlock.vue'
import StatusPill from '../components/StatusPill.vue'
import SegmentedControl from '../components/SegmentedControl.vue'
import { useQuery, useQueryGroup, describeError } from '../lib/useQuery'
import {
  deltaOf,
  fetchActivitySeries,
  fetchOverview,
  fetchCumulativeWindow,
} from '../lib/data/overview'
import { probeProjects } from '../lib/data/health'
import { fetchPostHogActivity, fetchVersionSpread, recentCount } from '../lib/data/services'
import { catalogConfigured, fetchCatalogStats } from '../lib/data/catalog'
import { countryName } from '../lib/data/scrapers'
import { DEFAULT_RANGE, TIME_RANGES, bucketLabel, resolveRange } from '../lib/timeRange'
import { formatCompact, formatCount, formatRelative } from '../lib/format'

// The landing screen. Totals that ignore the range, a window that respects it,
// and the shape of activity over time.

const rangeKey = ref<string>(DEFAULT_RANGE)
const range = computed(() => resolveRange(rangeKey.value))

const overview = useQuery((signal) => fetchOverview(range.value, signal), { key: () => ['overview', range.value], watch: [range] })
// Both windows at once, not the earlier one -- deltaOf() does the subtraction.
const cumulative = useQuery((signal) => fetchCumulativeWindow(range.value, signal), {
  key: () => ['cumulative', range.value],
  watch: [range],
})
const series = useQuery((signal) => fetchActivitySeries(range.value, signal), { key: () => ['series', range.value], watch: [range] })
const probes = useQuery((signal) => probeProjects(signal), { key: () => ['probes'] })
const catalog = useQuery((signal) => fetchCatalogStats(signal), { key: () => ['catalog-stats'], enabled: () => catalogConfigured() })

// All four. `busy` used to watch three of them, so the spinner stopped while
// the delta and the probes were still in flight.
const page = useQueryGroup([overview, cumulative, series, probes, catalog])

const rangeSegments = TIME_RANGES.map((r) => ({
  value: r.key,
  label: r.label,
  title: r.description,
}))

/** A window delta, or null while either half of the comparison is missing. */
function delta(field: keyof NonNullable<typeof overview.data.value>['window']) {
  const current = overview.data.value?.window[field]
  const both = cumulative.data.value?.[field]
  if (current === undefined || both === undefined) return null
  return deltaOf(current, both)
}

const buckets = computed(() => series.data.value ?? [])
const chartLabels = computed(() => buckets.value.map((b) => bucketLabel(b.bucket, range.value.bucket)))

const activitySeries = computed<Series[]>(() => [
  { key: 'items_added', label: 'Items added', values: buckets.value.map((b) => b.items_added) },
  { key: 'purchases', label: 'Items bought', values: buckets.value.map((b) => b.purchases) },
  { key: 'active_users', label: 'Active users', values: buckets.value.map((b) => b.active_users) },
  { key: 'members_joined', label: 'Members joined', values: buckets.value.map((b) => b.members_joined) },
])

/** Sparkline data for the tiles, from the same buckets the chart uses. */
const sparks = computed(() => ({
  items: buckets.value.map((b) => b.items_added),
  purchases: buckets.value.map((b) => b.purchases),
  actives: buckets.value.map((b) => b.active_users),
  joins: buckets.value.map((b) => b.members_joined),
}))

// A large database serves totals from a snapshot; say how old when it does.
const countedEarlier = computed(() => {
  const data = overview.data.value
  return data?.totals_at && data.totals_at !== data.generated_at ? formatRelative(data.totals_at) : ''
})

// Allowed to fail, like the searches: where PostHog is not connected the card says so.
const versionSpread = useQuery((signal) => fetchVersionSpread(signal), { key: () => ['version-spread'] })
const versionSlices = computed(() =>
  (versionSpread.data.value ?? []).map((row) => ({ key: row.version, label: `v${row.version}`, value: row.people })),
)

const listSizes = computed(() =>
  (overview.data.value?.distribution.list_sizes ?? []).map((row) => ({
    key: `size-${row.members}`,
    label: row.members === 1 ? '1 member' : `${row.members} members`,
    value: row.lists,
  })),
)

const membershipSpread = computed(() =>
  (overview.data.value?.distribution.members_per_user ?? []).map((row) => ({
    key: `hh-${row.lists}`,
    label:
      row.lists === 0
        ? 'In no list'
        : row.lists === 1
          ? 'In 1 list'
          : `In ${row.lists} lists`,
    value: row.users,
  })),
)

/** Catalog products per market. A product two countries both sell counts in each. */
const catalogCountries = computed(() =>
  Object.entries(catalog.data.value?.countries ?? {}).map(([code, counts]) => ({
    key: code,
    label: countryName(code),
    value: counts.products,
  })),
)

// The database cannot count searches, but PostHog does (one event per search). Asked
// separately and allowed to fail: where PostHog is not connected the tile says nothing
// counted them. PostHog keeps 30 days of daily counts, so a
// longer window shows 30.
const posthog = useQuery((signal) => fetchPostHogActivity(signal), { key: () => ['posthog-activity'] })
const searchDays = computed(() => Math.min(30, Math.max(1, Math.ceil(range.value.hours / 24))))
const searchCount = computed(() =>
  posthog.data.value ? recentCount(posthog.data.value, 'search_performed', searchDays.value) : null,
)
// Daily searches for the sparkline: at least a week, so a one-day window still draws a line.
const searchSpark = computed(() => {
  const parts = Object.values(posthog.data.value?.counts.search_performed ?? {})
  const days = parts.reduce((n, values) => Math.max(n, values.length), 0)
  const daily = Array.from({ length: days }, (_, i) => parts.reduce((sum, values) => sum + (values[i] ?? 0), 0))
  return daily.slice(-Math.max(7, searchDays.value))
})
const searchHint = computed(() => `PostHog, last ${searchDays.value} day${searchDays.value === 1 ? '' : 's'}`)

const overviewError = computed(() => describeError(overview.error.value))
</script>

<template>
  <div class="page">
    <PageHeader
      title="Overview"
      description="Totals now, and what moved in the window."
      :fetched-at="page.fetchedAt.value"
      :busy="page.busy.value"
      @refresh="page.refresh"
    >
      <template #tools>
        <SegmentedControl v-model="rangeKey" :segments="rangeSegments" aria-label="Time range" />
      </template>
    </PageHeader>

    <StateBlock
      v-if="overview.error.value"
      state="error"
      :title="overviewError.title"
      :message="overviewError.detail"
    />

    <template v-else>
      <!-- Totals. These ignore the range on purpose: a 24h view should not make
           it look as though there are three lists in the world. -->
      <div class="u-band">
        <div>
          <StatTile
            label="Users"
            :value="overview.data.value?.totals.users ?? null"
            :delta="delta('new_users')"
            :spark="sparks.actives"
            hint="Profiles that exist"
          />
        </div>
        <div>
          <StatTile
            label="Active users"
            :value="overview.data.value?.window.active_users ?? null"
            :delta="delta('active_users')"
            :spark="sparks.actives"
            spark-color="var(--chart-3)"
            hint="Wrote something in the window"
          />
        </div>
        <div>
          <StatTile
            label="Lists"
            :value="overview.data.value?.totals.lists ?? null"
            :delta="delta('new_lists')"
            :spark="sparks.joins"
            spark-color="var(--chart-2)"
            hint="Groups that exist"
          />
        </div>
        <div>
          <StatTile
            label="Open list items"
            :value="overview.data.value?.totals.list_items_open ?? null"
            :delta="delta('items_added')"
            :spark="sparks.items"
            hint="Unchecked, right now"
          />
        </div>
        <div>
          <StatTile
            label="Items bought"
            :value="overview.data.value?.totals.purchases ?? null"
            :delta="delta('purchases')"
            :spark="sparks.purchases"
            spark-color="var(--chart-2)"
            hint="Rows in purchase history"
          />
        </div>
        <div>
          <StatTile
            label="Searches"
            :value="searchCount"
            :spark="searchSpark"
            spark-color="var(--chart-3)"
            :hint="searchHint"
            :loading="posthog.loading.value"
            :unrecorded="!posthog.loading.value && searchCount === null"
            unrecorded-reason="Searches are only counted by PostHog, and it did not answer"
          />
        </div>
      </div>

      <div class="grid">
        <div class="span-8">
          <PanelCard
            title="Activity"
            :note="`Counted per ${range.bucket}.`"
            fill
          >
            <StateBlock v-if="series.loading.value" state="loading" :lines="5" />
            <StateBlock
              v-else-if="series.error.value"
              state="error"
              title="Could not load the series"
              :message="series.error.value.message"
            />
            <LineChart
              v-else
              :series="activitySeries"
              :labels="chartLabels"
              :height="240"
              :format="formatCompact"
            />
          </PanelCard>
        </div>
        <div class="span-4 spread-cell">
          <PanelCard title="System" note="Reachability measured from this browser." fill>
            <StateBlock v-if="probes.loading.value" state="loading" :lines="3" />
            <div v-else class="system">
              <div v-for="probe in probes.data.value ?? []" :key="probe.target" class="system__row">
                <StatusPill :tone="probe.ok ? 'good' : 'bad'" :label="probe.ok ? 'Reachable' : 'Failing'" />
                <span class="system__name">{{ probe.label }}</span>
                <span class="system__value u-num">
                  {{ probe.latencyMs === null ? '--' : `${Math.round(probe.latencyMs)} ms` }}
                </span>
              </div>

              <dl class="system__facts">
                <div>
                  <dt>Memberships</dt>
                  <dd class="u-num">{{ formatCount(overview.data.value?.totals.memberships ?? 0) }}</dd>
                </div>
                <div>
                  <dt>Checkouts</dt>
                  <dd class="u-num">{{ formatCount(overview.data.value?.totals.checkouts ?? 0) }}</dd>
                </div>
                <div>
                  <dt>Contributed products</dt>
                  <dd class="u-num">{{ formatCount(overview.data.value?.totals.community_products ?? 0) }}</dd>
                </div>
                <div>
                  <dt>Audit events</dt>
                  <dd class="u-num">{{ formatCount(overview.data.value?.totals.security_events ?? 0) }}</dd>
                </div>
              </dl>

              <p v-if="countedEarlier" class="system__counted">Totals counted {{ countedEarlier }}.</p>

              <RouterLink to="/health" class="system__link">Open System Health</RouterLink>
            </div>
          </PanelCard>
        </div>
      </div>

      <div class="grid">
        <div class="span-4">
          <PanelCard title="App versions" note="People by the version they last used, PostHog, past 30 days." fill>
            <StateBlock v-if="versionSpread.loading.value" state="loading" :lines="4" />
            <StateBlock
              v-else-if="versionSpread.error.value"
              state="error"
              title="Could not load versions"
              :message="versionSpread.error.value.message"
            />
            <StateBlock
              v-else-if="!versionSlices.length"
              state="empty"
              title="No versions yet"
              message="PostHog has not seen anyone in the past 30 days."
            />
            <PieChart v-else :bars="versionSlices" :format="formatCount" />
          </PanelCard>
        </div>
        <div class="span-4">
          <PanelCard title="Catalog by country" note="Scraped products in each market." fill>
            <StateBlock v-if="catalog.loading.value" state="loading" :lines="4" />
            <StateBlock
              v-else-if="catalog.error.value"
              state="error"
              title="Could not load the catalog"
              :message="catalog.error.value.message"
            />
            <StateBlock
              v-else-if="!catalogCountries.length"
              state="empty"
              title="No counts yet"
              message="The catalog has not been counted, or is not configured."
            />
            <PieChart v-else :bars="catalogCountries" :format="formatCompact" />
          </PanelCard>
        </div>
        <div class="span-4 spread-cell">
          <PanelCard title="Lists and members" note="Members per list, then lists per account." fill>
            <StateBlock v-if="overview.loading.value" state="loading" :lines="4" />
            <StateBlock
              v-else-if="!listSizes.length && !membershipSpread.length"
              state="empty"
              title="No lists"
              message="Nothing to distribute yet."
            />
            <div v-else class="spreads">
              <section v-if="listSizes.length">
                <h3 class="spreads__title">Members per list</h3>
                <BarChart :bars="listSizes" :format="formatCount" dense />
              </section>
              <section v-if="membershipSpread.length">
                <h3 class="spreads__title">Lists per account</h3>
                <BarChart :bars="membershipSpread" :format="formatCount" dense />
              </section>
            </div>
          </PanelCard>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.system__counted {
  margin: 0;
  font-size: var(--text-2xs);
  color: var(--text-secondary);
}

/* A cell that would sit alone on its row once the grid goes two across takes
   the whole of it, rather than leaving a hole beside it. */
@media (max-width: 1100px) {
  .grid > .spread-cell {
    grid-column: span 12;
  }
}

.spreads {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.spreads__title {
  margin: 0 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  color: var(--text-secondary);
}

/* A flex row, not a run of text with a chip dropped into it.
 *
 * UserChip is inline-flex and its first child is an image, so a browser asked
 * for its baseline synthesises one from that image's bottom edge -- which sat
 * the name nearly four pixels above the list name printed right next to
 * it, at the same size. Making both of them flex items centres them on each
 * other instead, and at one font size that is the same thing as sharing a
 * baseline. Any line that puts a chip beside loose text needs this. */

.system {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.system__row {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
}

.system__name {
  color: var(--text-primary);
}

.system__value {
  color: var(--text-secondary);
  font-size: var(--text-xs);
}

.system__facts {
  margin: 0;
  display: grid;
  grid-template-columns: 1fr auto;
  gap: var(--space-1) var(--space-3);
  padding-top: var(--space-3);
  border-top: var(--border-width-thin) solid var(--border-light);
}

.system__facts > div {
  display: contents;
}

.system__facts dt {
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.system__facts dd {
  margin: 0;
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  color: var(--text-primary);
  text-align: right;
}

.system__link {
  font-size: var(--text-xs);
  color: var(--admin-link);
  text-decoration: none;
  font-weight: var(--weight-semibold);
}

.system__link:hover {
  text-decoration: underline;
}
</style>
