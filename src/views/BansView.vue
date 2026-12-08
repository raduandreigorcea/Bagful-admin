<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import UserChip from '../components/UserChip.vue'
import ListIcon from '../components/ListIcon.vue'
import PageHeader from '../components/PageHeader.vue'
import PanelCard from '../components/PanelCard.vue'
import DataTable from '../components/DataTable.vue'
import TablePager from '../components/TablePager.vue'
import StateBlock from '../components/StateBlock.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import BanAccountDialog from '../components/BanAccountDialog.vue'
import FilterBar from '../components/FilterBar.vue'
import SegmentedControl from '../components/SegmentedControl.vue'
import { useQuery, useQueryGroup, describeError } from '../lib/useQuery'
import {
  fetchDeletedLists,
  restoreList,
  type DeletedListRow,
} from '../lib/data/lists'
import { fetchBannedIds, fetchBannedUsers } from '../lib/data/users'
import { fetchClerkBanned } from '../lib/data/services'
import { liftEverywhere, sharedClerkWarning } from '../lib/banAccount'
import { mergeBans, type BanRow } from '../lib/bans'
import { stepBackFromEmptyPage } from '../lib/useTableState'
import type { Column } from '../lib/uiTypes'
import { formatCount, formatDateTime, formatRelative } from '../lib/format'

// Everything an admin has taken out of circulation, and the way back from each.
//
// Two tables, never merged and never both on screen. They are two different
// removals that only look alike from a distance: a banned account is refused at
// the door and still exists everywhere else -- it keeps its memberships, and the
// lists it belongs to carry on without it -- while a withdrawn list is
// hidden wholesale and takes every item and purchase inside it out of view along
// with itself. One combined table would have to invent a column meaning "thing",
// and the two halves would still need different actions in it.
//
// ─── WHY A TOGGLE RATHER THAN TWO STACKED PANELS ────────────────────────────
//
// Both lists are small today and stacking them read fine. They do not stay
// small: a ban is the response to abuse, and abuse arrives in volume. At any
// serious number, a page that renders both puts thousands of rows of the list
// you are not reading between you and the one you are.
//
// People is the default. A ban refuses a real person the app right now, which is
// the more urgent of the two to be looking at.

// ─── which list is on screen ─────────────────────────────────────────────────

type Scope = 'people' | 'lists'

const scope = ref<Scope>('people')
const onPeople = computed(() => scope.value === 'people')

// SegmentedControl speaks in plain strings, so the narrowing back to Scope
// happens here rather than being assumed by a v-model. Same shape ProductsView
// uses for the same reason: a control that can emit any string must not be able
// to put any string into this ref.
function setScope(next: string) {
  scope.value = next === 'lists' ? 'lists' : 'people'
  // A search for a person means nothing in the list of lists.
  filter.value = ''
  offset.value = 0
}

// A page at a time, searched by the database: abuse arrives in volume, and both of
// these only ever grow.
const LIMIT = 50
const filter = ref('')
const offset = ref(0)
watch(filter, () => (offset.value = 0))
const params = () => ({ query: filter.value, limit: LIMIT, offset: offset.value })

// Only the list on screen is fetched. Both used to run on mount, which was
// worth it while the segments carried counts and needed both answers; they do
// not any more, so the hidden query was a round trip for a table nobody was
// looking at -- and at any serious number of bans it is the exact cost the
// toggle exists to avoid. `enabled` is the option useQuery added for this,
// against the same bug on the Products page: it cancels what is in flight when
// a list is hidden and runs when one is shown, and it keeps whatever it already
// fetched, so coming back shows the old rows while they are re-read rather than
// an empty table.
const appBans = useQuery((signal) => fetchBannedUsers(params(), signal), {
  key: () => ['banned-users', params()],
  watch: [filter, offset],
  enabled: () => onPeople.value,
})
// Clerk's side of the same bans. Allowed to fail without taking the page down: it
// is owners only, and a project with no Clerk key answers not_configured. Then the
// table is the app's bans alone, as it was before this was read.
const clerkBans = useQuery((signal) => fetchClerkBanned(signal), {
  key: () => ['clerk-banned'],
  enabled: () => onPeople.value,
})
const clerkUsers = computed(() => clerkBans.data.value?.users ?? [])
const clerkPartial = computed(() => clerkBans.data.value?.complete === false)
// Which of Clerk's bans the app holds too. A page of the app's bans cannot say:
// one that is on page three is not a Clerk-only ban.
const heldHere = useQuery((signal) => fetchBannedIds(clerkUsers.value.map((user) => user.id), signal), {
  key: () => ['banned-ids', clerkUsers.value.map((user) => user.id)],
  watch: [clerkUsers],
  enabled: () => onPeople.value && clerkUsers.value.length > 0,
})

const needle = computed(() => filter.value.trim().toLowerCase())
const matches = (...fields: (string | null | undefined)[]) =>
  !needle.value || fields.some((field) => field?.toLowerCase().includes(needle.value))

// Bans made only in Clerk sit under the app's, on the first page. Withheld until
// the app has said which ones are its own.
const clerkOnly = computed(() => {
  if (!heldHere.data.value) return []
  const here = new Set(heldHere.data.value)
  return clerkUsers.value.filter((user) => !here.has(user.id))
})

const banned = {
  data: computed(() => {
    const page = appBans.data.value
    if (page === null) return null
    const onPage = new Set(page.rows.map((row) => row.user_id))
    const extra = offset.value === 0 ? clerkOnly.value.filter((user) => matches(user.name, user.email, user.id)) : []
    return mergeBans(page.rows, [...clerkUsers.value.filter((user) => onPage.has(user.id)), ...extra])
  }),
  loading: appBans.loading,
  error: appBans.error,
  refetch: () => Promise.all([appBans.refetch(), clerkBans.refetch()]),
}
const deleted = useQuery((signal) => fetchDeletedLists(params(), signal), {
  key: () => ['deleted-lists', params()],
  watch: [filter, offset],
  enabled: () => !onPeople.value,
})
const page = useQueryGroup([appBans, clerkBans, deleted])

const shown = computed(() => (onPeople.value ? appBans.data.value : deleted.data.value))
const total = computed(() => shown.value?.total ?? 0)
stepBackFromEmptyPage(() => shown.value, offset, LIMIT)

const bannedRows = computed(() => banned.data.value ?? [])
const deletedRows = computed(() => deleted.data.value?.rows ?? [])

const banning = ref(false)

// Not `rows.length === 0`: that is also true before the first response, and an
// empty list and an unanswered query are different answers. Same rule as
// TablePager's "Counting…".
const noBans = computed(() => !needle.value && banned.data.value !== null && banned.data.value.length === 0)
const noneDeleted = computed(() => !needle.value && deleted.data.value !== null && deleted.data.value.rows.length === 0)

const bannedError = computed(() =>
  banned.error.value ? describeError(banned.error.value).detail : '',
)
const deletedError = computed(() =>
  deleted.error.value ? describeError(deleted.error.value).detail : '',
)


// Names only. The counts these carried were a way of keeping the hidden list
// visible, which is not what the control is for: it names a choice, and a label
// that also reports a figure is two things at once.
const segments = [
  {
    value: 'people',
    label: 'People',
    title: 'Accounts the app refuses. They keep their lists; a ban is a door, not a delete.',
  },
  {
    value: 'lists',
    label: 'Lists',
    title: 'Lists an admin withdrew, hidden along with every item and purchase inside them.',
  },
]

const bannedColumns: Column<BanRow>[] = [
  { key: 'display_name', label: 'Account', width: '24%' },
  { key: 'banned_at', label: 'Banned', sortable: false, width: '12%' },
  { key: 'reason', label: 'Reason', sortable: false, width: '44%', title: 'From the audit trail' },
  { key: 'lists', label: 'Lists', numeric: true, width: '8%', title: 'Still a member of' },
  { key: 'actions', label: '', align: 'right', width: '12%' },
]

const deletedColumns: Column<DeletedListRow>[] = [
  { key: 'name', label: 'List', width: '36%' },
  { key: 'deleted_at', label: 'Withdrawn', sortable: false, width: '22%' },
  { key: 'members', label: 'Members', numeric: true, width: '13%' },
  { key: 'items_total', label: 'Items', numeric: true, width: '13%', title: 'Still inside it' },
  { key: 'actions', label: '', align: 'right', width: '16%' },
]

// ─── the two reversals ───────────────────────────────────────────────────────
//
// One pending target at a time across both tables, because there is one dialog.
// Which kind it is decides what the dialog says and which RPC runs, so it is
// held as a tagged value rather than as two refs that could both be set.

type Pending =
  | { kind: 'user'; row: BanRow }
  | { kind: 'list'; row: DeletedListRow }

const pending = ref<Pending | null>(null)
const busy = ref(false)
const actionError = ref('')

/**
 * Open and close the dialog, rather than assigning `pending` at four call sites.
 *
 * Both of these clear the error, and that is the whole reason they exist.
 * confirmReversal() was the only thing resetting it, so a failed reversal left
 * the message behind: cancel, press a different row, and the fresh dialog opened
 * already reporting a failure that belonged to another row and had nothing to do
 * with the question being asked.
 */
function ask(next: Pending) {
  actionError.value = ''
  pending.value = next
}

function dismiss() {
  pending.value = null
  actionError.value = ''
}

const dialogTitle = computed(() => {
  const target = pending.value
  if (!target) return ''
  return target.kind === 'user'
    ? `Lift the ban on ${target.row.display_name || 'this account'}?`
    : `Restore ${target.row.name || 'this list'}?`
})

const dialogMessage = computed(() => {
  const target = pending.value
  if (!target) return ''
  return target.kind === 'user'
    ? 'Both refusals come off, in Bagful and in Clerk, and they can sign in and open the app again straight away. Their lists and everything in them are untouched, since a ban never removed them.' + sharedClerkWarning('this lets them sign in there again.')
    : 'Its members get it back, along with every item and purchase inside it.'
})

const dialogConfirm = computed(() => (pending.value?.kind === 'user' ? 'Lift ban' : 'Restore'))

async function confirmReversal() {
  const target = pending.value
  if (!target || busy.value) return
  busy.value = true
  actionError.value = ''
  try {
    if (target.kind === 'user') {
      // Both doors, so a ban that was only ever half applied is lifted whole.
      try {
        await liftEverywhere(target.row.user_id, new AbortController().signal)
        pending.value = null
      } finally {
        // Even on a failure: one door may already be open, and the table should say so.
        await banned.refetch()
      }
    } else {
      await restoreList(target.row.id, new AbortController().signal)
      pending.value = null
      await deleted.refetch()
    }
  } catch (caught) {
    actionError.value = caught instanceof Error ? caught.message : String(caught)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="page">
    <PageHeader
      title="Bans"
      description="Banned accounts and withdrawn lists."
      :fetched-at="page.fetchedAt.value"
      :busy="page.busy.value"
      @refresh="page.refresh"
    >
      <template #tools>
        <SegmentedControl
          :model-value="scope"
          :segments="segments"
          aria-label="Which bans"
          @update:model-value="setScope"
        />
        <button type="button" class="u-btn ban-open" @click="banning = true">Ban account</button>
      </template>
    </PageHeader>

    <PanelCard flush>

      <template v-if="onPeople">
        <p v-if="clerkPartial" class="u-muted ban-partial" role="status">
          Bans made in Clerk itself are only looked for among its newest accounts. Bans made here are all listed.
        </p>
        <StateBlock
          v-if="noBans"
          state="empty"
          title="Nobody is banned"
          message="Use Ban account above. A ban refuses an account in Bagful and in Clerk, and waits here until it is lifted."
        />
        <div v-if="!noBans" class="u-toolbar">
          <FilterBar v-model="filter" placeholder="Search by name, reason or ID" />
        </div>
        <DataTable
          v-if="!noBans"
          :columns="bannedColumns"
          :rows="bannedRows"
          row-key="user_id"
          :loading="banned.loading.value"
          :stale="appBans.stale.value"
          :error="bannedError"
          empty-title="No ban matches"
          empty-message="Try part of a name, or a word from the reason."
        >
          <template #cell-display_name="{ row }">
            <UserChip
              :id="String(row.user_id)"
              :name="row.display_name ? String(row.display_name) : null"
              :src="row.image_url ? String(row.image_url) : null"
            />
          </template>

          <template #cell-banned_at="{ row }">
            <span v-if="row.banned_at" :title="formatDateTime(String(row.banned_at))">
              {{ formatRelative(String(row.banned_at)) }}
            </span>
            <span v-else class="u-muted" title="Clerk does not record when">–</span>
          </template>

          <!-- A ban may be given with no reason at all, so an empty cell is an
               ordinary answer rather than a missing one. It says so in words
               instead of leaving a blank that reads as a failed lookup. -->
          <template #cell-reason="{ row }">
            <span v-if="row.reason" class="reason" :title="String(row.reason)">{{ row.reason }}</span>
            <span v-else class="reason reason--none">No reason given</span>
            <!-- Who gave it. The audit row records an id, and an id is not
                 somebody a reader recognises -- admin_banned_users resolves it
                 against profiles now, so this is a face and a name. The id is
                 still copyable, one click away on the profile this links to,
                 and the chip falls back to the shortened id when the account
                 has no profile row (the bootstrap admin). -->
            <span v-if="row.banned_by" class="reason__by">
              by
              <UserChip
                :id="String(row.banned_by)"
                :name="row.banned_by_name ? String(row.banned_by_name) : null"
                :src="row.banned_by_image_url ? String(row.banned_by_image_url) : null"
                :size="18"
              />
            </span>
          </template>

          <template #cell-lists="{ row }">{{ row.lists === null ? '–' : formatCount(Number(row.lists)) }}</template>

          <template #cell-actions="{ row }">
            <button type="button" class="u-btn" @click="ask({ kind: 'user', row })">
              Lift ban
            </button>
          </template>
        </DataTable>
      </template>

      <template v-else>
        <StateBlock
          v-if="noneDeleted"
          state="empty"
          title="Nothing withdrawn"
          message="When an admin deletes a list it waits here until it is restored."
        />
        <div v-if="!noneDeleted" class="u-toolbar">
          <FilterBar v-model="filter" placeholder="Search by list name" />
        </div>
        <DataTable
          v-if="!noneDeleted"
          :columns="deletedColumns"
          :rows="deletedRows"
          row-key="id"
          :loading="deleted.loading.value"
          :stale="deleted.stale.value"
          :error="deletedError"
          empty-title="No list matches"
          empty-message="Try part of the list's name."
        >
          <!-- A link, because a restore is decided by looking at what is inside
               and this row is the only place a withdrawn list is listed. -->
          <template #cell-name="{ row }">
            <RouterLink :to="`/lists/${row.id}`" class="who">
              <ListIcon :value="row.emoji" />
              <span class="who__name">{{ row.name }}</span>
            </RouterLink>
          </template>

          <template #cell-deleted_at="{ row }">
            <span :title="formatDateTime(String(row.deleted_at))">
              {{ formatRelative(String(row.deleted_at)) }}
            </span>
          </template>

          <template #cell-members="{ row }">{{ formatCount(Number(row.members)) }}</template>
          <template #cell-items_total="{ row }">{{ formatCount(Number(row.items_total)) }}</template>

          <template #cell-actions="{ row }">
            <button type="button" class="u-btn" @click="ask({ kind: 'list', row })">
              Restore
            </button>
          </template>
        </DataTable>
      </template>
      <template v-if="total > LIMIT" #footer>
        <TablePager
          :total="total"
          :offset="offset"
          :limit="LIMIT"
          :loading="onPeople ? appBans.fetching.value : deleted.fetching.value"
          @go="offset = $event"
        />
      </template>
    </PanelCard>

    <BanAccountDialog :open="banning" @close="banning = false" @banned="banned.refetch()" />

    <ConfirmDialog
      :open="pending !== null"
      :title="dialogTitle"
      :message="dialogMessage"
      :confirm-label="dialogConfirm"
      :busy="busy"
      :error="actionError"
      @confirm="confirmReversal"
      @cancel="dismiss"
    />
  </div>
</template>

<style scoped>
.ban-partial {
  margin: 0;
  padding: 0.75rem 1rem 0;
}

.who {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  text-decoration: none;
  color: inherit;
}

.who:hover .who__name {
  color: var(--admin-link);
  text-decoration: underline;
}

.who__name {
  font-weight: var(--weight-medium);
  min-width: 0;
}

/* Two lines before it cuts: the reason is what this table is read for. */
.reason {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.reason--none {
  color: var(--admin-text-faint);
  font-style: italic;
}

/* Flex for the same reason as .feed__who: "by" is loose text beside a chip, and
   a chip's synthesised baseline comes from its avatar rather than its name. As
   flex items the two centre on each other. */
.reason__by {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  max-width: 100%;
  font-size: var(--text-2xs);
  color: var(--admin-text-faint);
}
</style>
