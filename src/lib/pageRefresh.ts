import { onScopeDispose, shallowRef } from 'vue'

// How to read the current page again. PageHeader owns that (it is the Refresh
// button), and an error block deep in a panel needs the same thing without
// every view threading it down.
export const pageRefresh = shallowRef<(() => void) | null>(null)

export function providePageRefresh(refresh: () => void) {
  pageRefresh.value = refresh
  onScopeDispose(() => {
    if (pageRefresh.value === refresh) pageRefresh.value = null
  })
}
