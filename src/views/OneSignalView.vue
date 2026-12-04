<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useUser } from '@clerk/vue'
import PageHeader from '../components/PageHeader.vue'
import PanelCard from '../components/PanelCard.vue'
import DataTable from '../components/DataTable.vue'
import StateBlock from '../components/StateBlock.vue'
import StatTile from '../components/StatTile.vue'
import StatusPill from '../components/StatusPill.vue'
import SegmentedControl from '../components/SegmentedControl.vue'
import FilterBar from '../components/FilterBar.vue'
import LineChart from '../components/LineChart.vue'
import UserChip from '../components/UserChip.vue'
import UserAvatar from '../components/UserAvatar.vue'
import UserId from '../components/UserId.vue'
import HoverCard from '../components/HoverCard.vue'
import { loadUserCard } from '../lib/data/userCard'
import TablePager from '../components/TablePager.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import { useQuery, describeError } from '../lib/useQuery'
import {
  fetchPushNotifications,
  pushKind,
  pushStates,
  pushTotals,
  serviceProblem,
  type PushKind,
  type PushNotification,
  DASHBOARDS,
  sendTestPush,
} from '../lib/data/services'
import type { Column, Series } from '../lib/uiTypes'
import { bucketLabel } from '../lib/timeRange'
import { fetchUsers } from '../lib/data/users'
import { formatCompact, formatCount, formatDateTime, formatRelative } from '../lib/format'

// OneSignal: the push notifications this project sent, and whether they arrived.
//
// Before this page a failed push was invisible. push-on-item-insert writes
// nothing to a table, and its failures only reach the edge function's logs, so
// Health can say nothing about push. OneSignal keeps the count per notification.
//
// Follows the project switcher. bagful-dev has no push on purpose (its webhook
// is unset and it holds no OneSignal secrets), so there this page says it is
// not connected, which is the true answer.

const notifications = useQuery((signal) => fetchPushNotifications(signal))

const problem = computed(() => serviceProblem(notifications.error.value))
const loadError = computed(() => {
  const error = notifications.error.value
  return error && !problem.value ? describeError(error).detail : ''
})

// ── the search ──────────────────────────────────────────────────────────────
// Nothing is listed until something is asked: past a handful of users the
// newest notifications are a few seconds of other people's shopping. OneSignal
// cannot search by text or person, so the matching happens here, over as many of
// the newest as have been paged in. The charts are drawn from the same ones.
const PAGE = 50
/** Paged in behind the first, as the page opens: 300 in all. */
const OPENING_PAGES = 5
const MORE_PAGES = 5
const SHOWN = 25

type Scope = 'all' | PushKind | 'failed'
const scope = ref<Scope>('all')
const segments = [
  { value: 'all', label: 'All' },
  { value: 'added', label: 'Added', title: 'Somebody added an item to a list' },
  { value: 'bought', label: 'Bought', title: 'Somebody checked out a list' },
  { value: 'test', label: 'Tests', title: 'Sent from this dashboard' },
  { value: 'failed', label: 'Failed', title: 'A device failed, or nothing was delivered' },
]
function setScope(next: string) {
  scope.value = segments.some((s) => s.value === next) ? (next as Scope) : 'all'
}
const query = ref('')
const searching = computed(() => query.value.trim() !== '' || scope.value !== 'all')

const older = ref<PushNotification[]>([])
const exhausted = ref(false)
/** The function answered an older page with the newest one again. */
const cannotPage = ref(false)
const loadingOlder = ref(false)
const olderError = ref('')
let controller = new AbortController()

// The newest page again, while some of it is still going out.
const fresher = shallowRef(new Map<string, PushNotification>())
const current = (row: PushNotification) => fresher.value.get(row.id) ?? row
const all = computed(() => [...(notifications.data.value ?? []), ...older.value].map(current))

// OneSignal answers "Sending" for the first seconds, so the statuses are asked
// for again until nothing is, or for two minutes. Only the statuses: replacing
// the first page would throw away everything paged in behind it.
const CHECK_MS = 5_000
const CHECKS = 24
let timer: ReturnType<typeof setTimeout> | undefined
function checkSending(left = CHECKS) {
  clearTimeout(timer)
  const sending = (notifications.data.value ?? []).map(current).some((row) => !row.canceled && row.remaining > 0)
  if (!sending || !left) return
  const { signal } = controller
  timer = setTimeout(async () => {
    try {
      const page = await fetchPushNotifications(signal)
      if (signal.aborted) return
      fresher.value = new Map(page.map((row) => [row.id, row]))
    } catch {
      // The next check is the retry.
    }
    if (!signal.aborted) checkSending(left - 1)
  }, CHECK_MS)
}

async function loadOlder(pages: number) {
  if (loadingOlder.value) return
  const { signal } = controller
  loadingOlder.value = true
  olderError.value = ''
  try {
    for (let i = 0; i < pages && !exhausted.value; i++) {
      const page = await fetchPushNotifications(signal, all.value.length)
      if (signal.aborted) return
      // New sends shift the offsets, so a page can repeat rows. A function
      // deployed before paging repeats all of them, which ends it here.
      const known = new Set(all.value.map((row) => row.id))
      const fresh = page.filter((row) => !known.has(row.id))
      older.value = [...older.value, ...fresh]
      if (page.length >= PAGE && !fresh.length) cannotPage.value = true
      if (page.length < PAGE || !fresh.length) exhausted.value = true
    }
  } catch (caught) {
    if (!signal.aborted) olderError.value = describeError(caught as Error).detail
  } finally {
    if (!signal.aborted) loadingOlder.value = false
  }
}

function openingPages() {
  const first = notifications.data.value
  if (!first) return
  if (first.length < PAGE) exhausted.value = true
  else void loadOlder(OPENING_PAGES)
}

// A new first page (a refresh, or the other project) starts the paging over.
watch(
  () => notifications.data.value,
  () => {
    controller.abort()
    controller = new AbortController()
    older.value = []
    exhausted.value = false
    cannotPage.value = false
    loadingOlder.value = false
    olderError.value = ''
    fresher.value = new Map()
    checkSending()
    openingPages()
  },
  { immediate: true },
)
onUnmounted(() => {
  clearTimeout(timer)
  controller.abort()
})

/** Lower case, without diacritics: "paine" finds "Pâine". */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

interface Person {
  name: string
  src: string | null
}
const person = (row: { user_id: string; display_name: string; image_url: string | null }): [string, Person] =>
  [row.user_id, { name: row.display_name || row.user_id, src: row.image_url }]

// A name is not in a notification's recipients, only ids are, so what was typed
// is looked up among the people here first. The sender is also in the text.
const people = shallowRef(new Map<string, Person>())
const peopleError = ref('')
let lookup = new AbortController()
watch(query, async (typed) => {
  lookup.abort()
  lookup = new AbortController()
  const { signal } = lookup
  people.value = new Map()
  peopleError.value = ''
  const term = typed.trim()
  if (term.length < 2) return
  try {
    const { rows } = await fetchUsers({ query: term, sort: 'display_name', dir: 'asc', limit: 25 }, signal)
    if (!signal.aborted) people.value = new Map(rows.map(person))
  } catch (caught) {
    if (!signal.aborted) peopleError.value = describeError(caught as Error).detail
  }
})
onUnmounted(() => lookup.abort())

/** Whether somebody who matches what was typed sent or received it. */
const involves = (row: PushNotification) =>
  [row.from, ...(row.to ?? [])].some((id) => id !== undefined && people.value.has(id))
const noRecipients = computed(
  () => people.value.size > 0 && all.value.length > 0 && !all.value.some((row) => row.to),
)

const matches = computed(() => {
  if (!searching.value) return []
  const words = fold(query.value).split(/\s+/).filter(Boolean)
  return all.value.filter((row) => {
    if (scope.value === 'failed') {
      if (!(row.errored > 0 || (row.delivered === 0 && row.remaining === 0 && !row.canceled))) return false
    } else if (scope.value !== 'all' && pushKind(row.text) !== scope.value) return false
    const text = fold(row.text)
    return words.every((word) => text.includes(word)) || involves(row)
  })
})
const offset = ref(0)
watch([query, scope], () => (offset.value = 0))
const rows = computed(() => matches.value.slice(offset.value, offset.value + SHOWN))

const totals = computed(() => (notifications.data.value ? pushTotals(all.value) : null))
// The period covered. OneSignal has no date range, so the honest answer to
// "since when" is the oldest one loaded.
const since = computed(() => {
  const stamps = all.value.map((row) => row.at).filter((at): at is string => at !== null).sort()
  return stamps.length ? formatDateTime(stamps[0]) : ''
})
const notDelivered = computed(() => (totals.value ? totals.value.unsubscribed + totals.value.errored : null))
const rate = computed(() => {
  const t = totals.value
  if (!t || notDelivered.value === null) return null
  const sum = t.delivered + notDelivered.value
  return sum ? Math.round((t.delivered / sum) * 100) : null
})

// ── per day ─────────────────────────────────────────────────────────────────
// Every day from the oldest looked at to the newest, quiet ones included. The
// oldest is left out while there is more behind it: only part of it is loaded,
// and it would draw as a quiet day.
const DAY_MS = 86_400_000
const days = computed(() => {
  const byDay = new Map<number, PushNotification[]>()
  for (const row of all.value) {
    if (!row.at) continue
    const day = Math.floor(Date.parse(row.at) / DAY_MS)
    byDay.set(day, [...(byDay.get(day) ?? []), row])
  }
  if (!byDay.size) return []
  const last = Math.max(...byDay.keys())
  const first = Math.min(...byDay.keys()) + (exhausted.value && !cannotPage.value ? 0 : 1)
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => ({
    at: new Date((first + i) * DAY_MS),
    rows: byDay.get(first + i) ?? [],
  }))
})
const dayLabels = computed(() => days.value.map((day) => bucketLabel(day.at, 'day')))
const sentSeries = computed<Series[]>(() =>
  (['added', 'bought'] as const).map((kind) => ({
    key: kind,
    label: KINDS[kind].label,
    values: days.value.map((day) => day.rows.filter((row) => pushKind(row.text) === kind).length),
  })),
)
const deliverySeries = computed<Series[]>(() => {
  const perDay = days.value.map((day) => pushTotals(day.rows))
  return [
    { key: 'delivered', label: 'Delivered', values: perDay.map((t) => t.delivered) },
    { key: 'missed', label: 'Not delivered', values: perDay.map((t) => t.unsubscribed + t.errored) },
  ]
})
const charts = computed(() => [
  { title: 'Sent per day', series: sentSeries.value },
  { title: 'Deliveries per day', series: deliverySeries.value },
])

// The ids on the rows shown, turned into people. loadUserCard remembers each,
// so a face and the card behind it are one request.
/** Faces shown in To before the rest are counted. */
const FACES = 4
const known = shallowRef(new Map<string, Person>())
function resolve(ids: (string | undefined)[]) {
  for (const id of ids) {
    if (!id || known.value.has(id)) continue
    // A failure leaves the initial of an unknown; the next search asks again.
    loadUserCard(id).then(
      (card) => {
        if (card) known.value = new Map(known.value).set(id, { name: card.name, src: card.imageUrl })
      },
      () => {},
    )
  }
}
watch(rows, (shown) => resolve(shown.flatMap((row) => [row.from, ...recipients(row).slice(0, FACES)])))
const who = (id: string) => people.value.get(id) ?? known.value.get(id)

/** The recipients, whoever was searched for first. */
const recipients = (row: PushNotification) =>
  [...(row.to ?? [])].sort((a, b) => Number(people.value.has(b)) - Number(people.value.has(a)))

/** "Ana added Milk" in two parts, so the sender has a column and the rest has room. */
function parts(row: PushNotification): { sender: string; what: string } {
  const kind = pushKind(row.text)
  const at = kind === 'added' || kind === 'bought' ? row.text.indexOf(` ${kind} `) : -1
  if (at === -1) return { sender: kind === 'test' ? 'Dashboard' : '', what: row.text || '(no text)' }
  return { sender: row.text.slice(0, at), what: row.text.slice(at + kind!.length + 2) }
}

/** The delivered pill says to how many, which was a column of its own. */
const outcomes = (row: PushNotification) =>
  pushStates(row).map((state) => (state.label === 'Delivered' ? { ...state, label: `${formatCount(row.delivered)} delivered` } : state))

const columns: Column<PushNotification>[] = [
  { key: 'kind', label: 'Type', width: '10%' },
  { key: 'from', label: 'From', width: '15%' },
  { key: 'text', label: 'What', width: '26%' },
  { key: 'to', label: 'To', width: '16%' },
  { key: 'at', label: 'Sent', width: '11%' },
  { key: 'status', label: 'Delivery', width: '22%', title: 'Per device, as OneSignal counts them. Hover a pill for what it means.' },
]

// Not green: Delivered is green, and a type pill the same colour as a state pill
// reads as a second status.
const KINDS: Record<PushKind, { label: string; tone: 'live' | 'accent' | 'idle' }> = {
  added: { label: 'Added', tone: 'live' },
  bought: { label: 'Bought', tone: 'accent' },
  test: { label: 'Test', tone: 'idle' },
}

const asRow = (row: unknown) => row as PushNotification

// A test notification to one phone, to check push works end to end without
// waiting for somebody to add an item. OneSignal knows a device by its owner's
// Clerk id, so that is what is asked for. It starts as the signed-in admin's own.
const { user: me } = useUser()
// The same shape the edge function accepts; checked here so a typo is caught
// before the round trip.
const CLERK_ID = /^user_[A-Za-z0-9]{10,64}$/

const testOpen = ref(false)
const testId = ref('')
const testBusy = ref(false)
const testError = ref('')
const testNotice = ref<{ title: string; message: string } | null>(null)

function openTest() {
  testId.value = me.value?.id ?? ''
  testError.value = ''
  testOpen.value = true
}

function closeTest() {
  if (!testBusy.value) testOpen.value = false
}

async function sendTest() {
  if (testBusy.value) return
  const id = testId.value.trim()
  if (!CLERK_ID.test(id)) {
    testError.value = 'That is not a Clerk ID. It is "user_" followed by letters and digits.'
    return
  }
  testBusy.value = true
  testError.value = ''
  try {
    const { sent } = await sendTestPush(id, new AbortController().signal)
    testOpen.value = false
    testNotice.value = sent
      ? { title: 'Test notification sent', message: 'It should reach the phone in a few seconds.' }
      : { title: 'Nobody to send to', message: 'That account has no phone subscribed to notifications on this project, so nothing was delivered.' }
    void notifications.refetch()
  } catch (caught) {
    testError.value = caught instanceof Error ? caught.message : String(caught)
  } finally {
    testBusy.value = false
  }
}
</script>

<template>
  <div class="page">
    <PageHeader
      :dashboard="DASHBOARDS.onesignal"
      title="OneSignal"
      description="Search pushes and check delivery."
      :fetched-at="notifications.fetchedAt.value"
      :busy="notifications.fetching.value"
      @refresh="notifications.refetch"
    >
      <template #tools>
        <button type="button" class="u-btn" title="Send a test notification to a phone" @click="openTest">
          Test notification
        </button>
      </template>
    </PageHeader>

    <PanelCard v-if="problem" title="OneSignal">
      <StateBlock state="empty" :title="problem.title" :message="problem.message" />
    </PanelCard>

    <template v-else>
      <div class="u-band">
        <div>
          <StatTile
            label="Notifications looked at"
            :value="notifications.data.value ? all.length : null"
            :hint="since ? `The newest, back to ${since}` : ''"
            :loading="notifications.loading.value"
          />
        </div>
        <div>
          <StatTile
            label="Delivered"
            :value="totals?.delivered ?? null"
            :hint="rate === null ? 'Device deliveries' : `${rate}% of device deliveries`"
            :loading="notifications.loading.value"
          />
        </div>
        <div>
          <StatTile
            label="Not delivered"
            :value="notDelivered"
            :hint="totals ? `${formatCount(totals.unsubscribed)} unsubscribed devices, ${formatCount(totals.errored)} failed` : ''"
            polarity="down-good"
            :loading="notifications.loading.value"
          />
        </div>
      </div>

      <div class="grid">
        <div v-for="chart in charts" :key="chart.title" class="span-6">
          <PanelCard :title="chart.title" note="From the notifications looked at." :busy="loadingOlder" fill>
            <StateBlock v-if="notifications.loading.value" state="loading" :lines="4" />
            <StateBlock
              v-else-if="days.length < 2"
              state="empty"
              title="Not enough days yet"
              message="A line needs two whole days of notifications."
              compact
            />
            <LineChart v-else :series="chart.series" :labels="dayLabels" :format="formatCompact" />
          </PanelCard>
        </div>
      </div>

      <PanelCard title="Search notifications" :busy="loadingOlder" flush>
        <div class="u-toolbar os__search">
          <FilterBar v-model="query" class="os__query" placeholder="Search by person or product" :busy="loadingOlder">
            <template #end>
              <span v-if="searching && notifications.data.value" class="u-toolbar__count u-num">
                {{ formatCount(matches.length) }} of {{ formatCount(all.length) }}
              </span>
            </template>
          </FilterBar>
          <SegmentedControl :model-value="scope" :segments="segments" aria-label="Which notifications" @update:model-value="setScope" />
        </div>

        <StateBlock
          v-if="loadError"
          state="error"
          title="Could not read the notifications"
          :message="loadError"
          compact
        />
        <StateBlock
          v-else-if="!searching"
          state="empty"
          title="Search to see notifications"
          message="Type a name or a product, or pick a filter."
          compact
        />
        <DataTable
          v-else
          :columns="columns"
          :rows="rows"
          row-key="id"
          :loading="notifications.loading.value"
          :empty-title="loadingOlder ? 'Still looking' : 'No match'"
          empty-message="Nothing among the notifications looked at. Search further back below."
        >
          <template #cell-kind="{ row }">
            <StatusPill
              v-if="pushKind(asRow(row).text)"
              :tone="KINDS[pushKind(asRow(row).text)!].tone"
              :label="KINDS[pushKind(asRow(row).text)!].label"
            />
          </template>
          <template #cell-from="{ row }">
            <UserChip
              v-if="asRow(row).from"
              :id="asRow(row).from"
              :name="who(asRow(row).from!)?.name ?? parts(asRow(row)).sender"
              :src="who(asRow(row).from!)?.src"
              :size="20"
            />
            <span v-else class="u-truncate">{{ parts(asRow(row)).sender || '--' }}</span>
          </template>
          <template #cell-text="{ row }">
            <span class="push__text" :title="asRow(row).text">{{ parts(asRow(row)).what }}</span>
          </template>
          <template #cell-to="{ row }">
            <span v-if="recipients(asRow(row)).length" class="stack">
              <!-- Each face opens the card for that person: name, lists, id, profile. -->
              <span v-for="id in recipients(asRow(row)).slice(0, FACES)" :key="id" class="stack__face">
                <UserId :id="id">
                  <UserAvatar :id="id" :src="who(id)?.src" :name="who(id)?.name" :size="26" />
                  <span class="u-sr">{{ who(id)?.name ?? id }}</span>
                </UserId>
              </span>
              <HoverCard
                v-if="recipients(asRow(row)).length > FACES"
                class="stack__more"
                interactive
                @open="resolve(recipients(asRow(row)))"
              >
                +{{ recipients(asRow(row)).length - FACES }}
                <template #card>
                  <ul class="stack__list">
                    <li v-for="id in recipients(asRow(row)).slice(FACES)" :key="id">
                      <UserChip :id="id" :name="who(id)?.name" :src="who(id)?.src" :size="20" />
                      <span class="stack__id u-mono">{{ id }}</span>
                    </li>
                  </ul>
                </template>
              </HoverCard>
            </span>
            <span v-else class="u-muted" title="Sent before notifications recorded who received them">--</span>
          </template>
          <template #cell-at="{ row }">
            <time v-if="asRow(row).at" :title="formatDateTime(asRow(row).at)">{{ formatRelative(asRow(row).at) }}</time>
          </template>
          <template #cell-status="{ row }">
            <span class="push__states">
              <StatusPill
                v-for="state in outcomes(asRow(row))"
                :key="state.label"
                :tone="state.tone"
                :label="state.label"
                :title="state.title"
                :busy="state.tone === 'live'"
              />
            </span>
          </template>
        </DataTable>

        <p v-if="peopleError" class="os__note os__error">Could not look up people: {{ peopleError }}</p>
        <p v-else-if="noRecipients" class="os__note">
          None of these say who received them. Only notifications sent after push-on-item-insert is redeployed do.
        </p>

        <div v-if="searching && notifications.data.value" class="os__more">
          <span v-if="olderError" class="os__error">{{ olderError }}</span>
          <span v-else-if="cannotPage">
            Only the newest {{ PAGE }} can be searched: this project's admin-services function needs redeploying to go further back.
          </span>
          <span v-else-if="exhausted">That is everything OneSignal returned.</span>
          <span v-else>Looked back to {{ since }}.</span>
          <button v-if="!exhausted" type="button" class="u-btn" :disabled="loadingOlder" @click="loadOlder(MORE_PAGES)">
            {{ loadingOlder ? 'Looking…' : 'Search further back' }}
          </button>
        </div>

        <template v-if="matches.length > SHOWN" #footer>
          <TablePager :total="matches.length" :offset="offset" :limit="SHOWN" @go="(next: number) => (offset = next)" />
        </template>
      </PanelCard>
    </template>

    <ConfirmDialog
      :open="testOpen"
      title="Send a test notification"
      message="The phone gets a push that says it is a test. It does nothing else."
      confirm-label="Send"
      :busy="testBusy"
      :error="testError"
      focus-selector="input"
      @confirm="sendTest"
      @cancel="closeTest"
    >
      <label class="os__field">
        <span class="os__label">Clerk ID</span>
        <input
          v-model="testId"
          class="os__input"
          placeholder="user_..."
          autocomplete="off"
          spellcheck="false"
          :disabled="testBusy"
          @keydown.enter.prevent="sendTest"
        />
        <span class="os__hint">Starts as yours. Copy someone else's from their page under Users.</span>
      </label>
    </ConfirmDialog>

    <ConfirmDialog
      :open="testNotice !== null"
      :title="testNotice?.title ?? ''"
      :message="testNotice?.message ?? ''"
      confirm-label="OK"
      hide-cancel
      @confirm="testNotice = null"
      @cancel="testNotice = null"
    />
  </div>
</template>

<style scoped>
.os__search {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.os__query {
  flex: 1 1 18rem;
  min-width: 0;
}

.os__more {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-top: var(--border-width-thin) solid var(--border-light);
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

/* Faces overlapped, each ringed in the row's surface so they stay apart. */
.stack {
  display: flex;
  align-items: center;
  padding-left: 2px;
}

.stack__face {
  display: inline-flex;
  border: 2px solid var(--bg-surface);
  border-radius: var(--radius-pill);
}

.stack__face + .stack__face {
  margin-left: -8px;
}

.stack__face:hover,
.stack__face:focus-within {
  position: relative;
  z-index: 1;
}

.stack__face :deep(.hover) {
  display: inline-flex;
  border-radius: var(--radius-pill);
  text-decoration: none;
  cursor: pointer;
}

.stack__more {
  margin-left: var(--space-1-5);
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.stack__list {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.stack__id {
  display: block;
  font-size: var(--text-2xs);
  color: var(--admin-text-faint);
  word-break: break-all;
}

.os__note {
  margin: 0;
  padding: var(--space-3) var(--space-4) 0;
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.os__error {
  color: var(--danger-text);
}

.os__field {
  display: grid;
  gap: var(--space-1-5);
  margin-top: var(--space-3);
}

.os__label {
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  color: var(--text-primary);
}

.os__input {
  width: 100%;
  padding: var(--space-2);
  font: inherit;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  border: var(--border-width-thin) solid var(--border-main);
  border-radius: var(--radius-md);
  background: var(--bg-main);
  color: var(--text-primary);
}

.os__hint {
  font-size: var(--text-2xs);
  color: var(--admin-text-faint);
}

/* Two lines, then cut: a product name is the point of the row. */
.push__text {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  color: var(--text-primary);
}

.push__states {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
}
</style>
