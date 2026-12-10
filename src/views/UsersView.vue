<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import UserChip from '../components/UserChip.vue'
import PageHeader from '../components/PageHeader.vue'
import PanelCard from '../components/PanelCard.vue'
import DataTable from '../components/DataTable.vue'
import TablePager from '../components/TablePager.vue'
import FilterBar from '../components/FilterBar.vue'
import StatusPill from '../components/StatusPill.vue'
import CopyValue from '../components/CopyValue.vue'
import UserId from '../components/UserId.vue'
import DeviceCell from '../components/DeviceCell.vue'
import { useQuery, describeError } from '../lib/useQuery'
import { useTableState } from '../lib/useTableState'
import { fetchUsers, isUserSort } from '../lib/data/users'
import { collectPages } from '../lib/csv'
import { cachedSubscriber, fetchClerkSummary, fetchReplayers, fetchVersions, fetchPushSubscribers, serviceProblem, subscriberPill } from '../lib/data/services'
import type { AdminUserRow } from '../lib/data/types'
import type { Column } from '../lib/uiTypes'
import { formatCount, formatDateTime, formatRelative, shortUserId } from '../lib/format'

// Every account, and whether each one can be sent a notification.
//
// Sorting and paging are server-side: the RPC gets the sort and the offset, and
// the table only reports the click. Sorting 25 of 300 rows in the browser would
// look like sorting and be a lie.


const router = useRouter()

// The query, sort, direction and page, and the rules that keep them coherent --
// including the one that matters most here, that USER_SORTS is checked before a
// header click can reach admin_list_users. See useTableState.ts.
const { query, sort, dir, offset, limit, params, onSort } = useTableState({
  isSort: isUserSort,
  sort: 'last_active',
})

const users = useQuery((signal) => fetchUsers(params.value, signal), { key: () => ['users', params.value], watch: [params] })

// How many accounts Clerk holds, beside how many have a profile here: the gap is
// people who signed in once and never made a list. A failure is not worth a
// banner, the number just does not appear.
const clerkTotal = useQuery((signal) =>
  fetchClerkSummary(signal).then((summary) => summary.total, () => null), { key: () => ['clerk-total'] })

const exportAll = () =>
  collectPages((offset, limit) =>
    fetchUsers({ ...params.value, offset, limit }, new AbortController().signal),
  )

const columns: Column<AdminUserRow>[] = [
  // They sum to 100 because fixed layout scales the whole set down when they do
  // not, which once made a column overflow while claiming a share of a set that
  // added up to 105.
  { key: 'display_name', label: 'Account', sortable: true, width: '21%', minPx: 200 },
  { key: 'user_id', label: 'Clerk id', width: '12%', hideBelow: 1400 },
  { key: 'push', label: 'Notifications', width: '12%', title: 'From OneSignal: whether this person has a device subscribed to push.' },
  { key: 'devices', label: 'Devices', width: '15%', hideBelow: 1100 },
  { key: 'version', label: 'Version', width: '10%', hideBelow: 1100, title: 'From OneSignal: the app version on their subscribed devices. Where there is none, the last version PostHog saw in the past 30 days.' },
  { key: 'telemetry', label: 'Telemetry', width: '9%', hideBelow: 1100, title: 'From PostHog: On when this person recorded a session in the last 30 days (Session replay is on in their Settings). Off can also mean the app has not been opened since.' },
  { key: 'first_seen', label: 'First seen', sortable: true, width: '10%', hideBelow: 1100, title: 'Derived, not recorded: nothing logs a signup' },
  { key: 'last_active', label: 'Last active', sortable: true, width: '11%', minPx: 110, title: 'Derived, not recorded: nothing logs a session' },
]

const rows = computed(() => users.data.value?.rows ?? [])

// Notification state for the people on this page, one OneSignal answer each.
// Asked after the page of users is known, and never allowed to hold it up or
// break it: where OneSignal is not connected or does
// not answer, the cells simply stay empty.
const pushState = useQuery((signal) => fetchPushSubscribers(rows.value.map((row) => row.user_id), signal), {
  key: () => ['push-subscribers', rows.value.map((row) => row.user_id)],
  watch: [rows],
  enabled: () => rows.value.length > 0,
})
// Same idea for telemetry: asked after the page is known, and silent when PostHog is not connected.
const replayState = useQuery((signal) => fetchReplayers(rows.value.map((row) => row.user_id), signal), {
  key: () => ['replayers', rows.value.map((row) => row.user_id)],
  watch: [rows],
  enabled: () => rows.value.length > 0,
})
// And for the Version column where OneSignal has no device to read it from.
const versionState = useQuery((signal) => fetchVersions(rows.value.map((row) => row.user_id), signal), {
  key: () => ['versions', rows.value.map((row) => row.user_id)],
  watch: [rows],
  enabled: () => rows.value.length > 0,
})
// A placeholder only while there is nothing true to show for these rows: asking
// again about the same people must not blank what is already known.
const waiting = (query: { loading: { value: boolean }; stale: { value: boolean } }) => query.loading.value || query.stale.value
const versionById = computed(() => new Map((versionState.data.value ?? []).map((v) => [v.userId, v.version])))
const replayById = computed(() => new Map((replayState.data.value ?? []).map((r) => [r.userId, r.replay])))
const pushById = computed(() => {
  const fresh = pushState.data.value
  if (fresh) return new Map(fresh.map((sub) => [sub.userId, sub]))
  // Not answered yet: what an earlier visit learned, if anything.
  const remembered: [string, NonNullable<ReturnType<typeof cachedSubscriber>>][] = []
  for (const row of rows.value) {
    const sub = cachedSubscriber(row.user_id)
    if (sub) remembered.push([row.user_id, sub])
  }
  return new Map(remembered)
})
const pillById = computed(() => new Map([...pushById.value].map(([id, sub]) => [id, subscriberPill(sub)])))
const pushNote = computed(() => {
  const error = pushState.error.value
  if (!error) return ''
  return serviceProblem(error) ? 'Notifications are not connected on this database.' : 'Could not read notification state from OneSignal.'
})
const total = computed(() => users.data.value?.total ?? 0)
/** Nothing has answered yet, so `total` is a placeholder rather than a count. */
const countUnknown = computed(() => users.data.value === null)
const error = computed(() => (users.error.value ? describeError(users.error.value).detail : ''))

function open(row: AdminUserRow) {
  void router.push(`/users/${encodeURIComponent(row.user_id)}`)
}

/** Inactive for longer than this reads as dormant rather than quiet. */
const DORMANT_DAYS = 30

function dormant(lastActive: string): boolean {
  return (Date.now() - new Date(lastActive).getTime()) / 86_400_000 > DORMANT_DAYS
}
</script>

<template>
  <div class="page">
    <PageHeader
      title="Users"
      :description="pushNote || 'Every profile on this database.'"
      :fetched-at="users.fetchedAt.value"
      :busy="users.fetching.value"
      @refresh="users.refetch"
    />

    <PanelCard flush>
      <div class="u-toolbar">
        <FilterBar
          v-model="query"
          placeholder="Search by name or Clerk id"
          :busy="users.fetching.value"
        >
          <template #end>
            <!-- Withheld until it is known: see the note in TablePager. -->
            <span v-if="!countUnknown" class="u-toolbar__count u-num">
              {{ formatCount(total) }} accounts<template v-if="clerkTotal.data.value != null">
                · {{ formatCount(clerkTotal.data.value) }} in Clerk</template>
            </span>
          </template>
        </FilterBar>
      </div>

      <DataTable
        :columns="columns"
        :rows="rows"
        row-key="user_id"
        :sort="sort"
        :dir="dir"
        export-name="users"
        :export-all="exportAll"
        :loading="users.loading.value"
        :stale="users.stale.value"
        :error="error"
        clickable
        empty-title="No accounts match"
        empty-message="Clear the search, or check that you are pointed at the database you meant."
        @sort="onSort"
        @select="open"
      >
        <template #cell-display_name="{ row }">
          <div class="who">
            <!-- Not linked: the whole row is already the way in, and a link
                 inside a row that navigates on click is one target too many. -->
            <UserChip
              :id="String(row.user_id)"
              :name="row.display_name ? String(row.display_name) : null"
              :src="row.image_url ? String(row.image_url) : null"
              :link="false"
            />
            <StatusPill v-if="row.is_admin" tone="accent" label="Admin" :dot="false" />
            <StatusPill v-if="Number(row.owned_lists) > 0" tone="idle" label="Owner" :dot="false" />
          </div>
        </template>

        <template #cell-user_id="{ row }">
          <!-- The copy button is the focusable part, so the card opens from it. -->
          <UserId :id="String(row.user_id)" wraps>
            <CopyValue :value="String(row.user_id)" :display="shortUserId(String(row.user_id))" label="Clerk id" />
          </UserId>
        </template>

        <template #cell-push="{ row }">
          <!-- Nothing to report (no device) is plain text: a grey pill on every
               row buried the people who actually have notifications on. -->
          <span v-if="pillById.get(String(row.user_id))?.tone === 'idle'" class="u-muted" :title="pillById.get(String(row.user_id))!.title">{{ pillById.get(String(row.user_id))!.label }}</span>
          <StatusPill
            v-else-if="pillById.get(String(row.user_id))"
            :tone="pillById.get(String(row.user_id))!.tone"
            :label="pillById.get(String(row.user_id))!.label"
            :title="pillById.get(String(row.user_id))!.title"
          />
          <span v-else-if="waiting(pushState)" class="u-skeleton users__bar" aria-busy="true" />
          <span v-else class="u-muted" :title="pushNote">–</span>
        </template>

        <template #cell-telemetry="{ row }">
          <StatusPill v-if="replayById.get(String(row.user_id))" tone="good" label="On" />
          <span v-else-if="replayById.has(String(row.user_id))" class="u-muted">Off</span>
          <span v-else-if="waiting(replayState)" class="u-skeleton users__bar users__bar--short" aria-busy="true" />
          <span v-else class="u-muted">–</span>
        </template>

        <template #cell-devices="{ row }">
          <span v-if="waiting(pushState) && !pushById.has(String(row.user_id))" class="u-skeleton users__bar users__bar--long" aria-busy="true" />
          <DeviceCell v-else :devices="pushById.get(String(row.user_id))?.devices ?? []" show="label" />
        </template>

        <template #cell-version="{ row }">
          <span v-if="waiting(pushState) && !pushById.has(String(row.user_id))" class="u-skeleton users__bar users__bar--short" aria-busy="true" />
          <DeviceCell v-else :devices="pushById.get(String(row.user_id))?.devices ?? []" show="version" :fallback="versionById.get(String(row.user_id))" />
        </template>

        <template #cell-first_seen="{ row }">
          <span :title="formatDateTime(String(row.first_seen))">{{ formatRelative(String(row.first_seen)) }}</span>
        </template>

        <template #cell-last_active="{ row }">
          <span class="last" :title="formatDateTime(String(row.last_active))">
            <span :class="{ 'u-muted': dormant(String(row.last_active)) }">
              {{ formatRelative(String(row.last_active)) }}
            </span>
          </span>
        </template>
      </DataTable>

      <template #footer>
        <TablePager
          :total="total"
          :offset="offset"
          :limit="limit"
          :loading="users.fetching.value"
          @go="offset = $event"
        />
      </template>
    </PanelCard>
  </div>
</template>

<style scoped>
.who {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.last {
  display: inline-flex;
}

/* The size of the pill or text that replaces it, so nothing jumps when it lands. */
.users__bar {
  width: 56px;
  height: 18px;
}

.users__bar--short {
  width: 36px;
}

.users__bar--long {
  width: 120px;
}
</style>
