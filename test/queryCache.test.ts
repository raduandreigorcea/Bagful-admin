import { describe, expect, it } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { effectScope, ref } from 'vue'
import { clearQueryCache, pendingQueries, useQuery } from '../src/lib/useQuery'

// What makes going back to a page instant, and the two ways it could lie.

const inScope = <T>(body: () => T) => {
  const scope = effectScope()
  return { value: scope.run(body) as T, stop: () => scope.stop() }
}
const later = () => {
  let answer!: (value: string) => void
  const promise = new Promise<string>((resolve) => (answer = resolve))
  return { promise, answer }
}

describe('a keyed query', () => {
  it('shows the last answer at once and replaces it with the new one', async () => {
    const first = inScope(() => useQuery(async () => 'old', { key: () => ['users'] }))
    await flushPromises()
    first.stop()

    const next = later()
    const again = inScope(() => useQuery(() => next.promise, { key: () => ['users'] }))
    expect(again.value.data.value).toBe('old')
    expect(again.value.loading.value).toBe(false)
    expect(again.value.fetching.value).toBe(true)

    next.answer('new')
    await flushPromises()
    expect(again.value.data.value).toBe('new')
    again.stop()
  })

  it('calls the previous page stale until the next one arrives', async () => {
    const page = ref(1)
    let next = later()
    const query = inScope(() => useQuery(() => next.promise, { key: () => ['rows', page.value], watch: [page] }))
    next.answer('one')
    await flushPromises()
    expect(query.value.stale.value).toBe(false)

    next = later()
    page.value = 2
    await flushPromises()
    expect(query.value.stale.value).toBe(true)
    next.answer('two')
    await flushPromises()
    expect(query.value.stale.value).toBe(false)
    query.stop()
  })

  it('forgets everything when told to', async () => {
    const first = inScope(() => useQuery(async () => 'dev', { key: () => ['x'] }))
    await flushPromises()
    first.stop()
    clearQueryCache()
    const again = inScope(() => useQuery(() => later().promise, { key: () => ['x'] }))
    expect(again.value.data.value).toBeNull()
    again.stop()
  })

  it('stops counting a request whose page was left', () => {
    const before = pendingQueries.value
    const query = inScope(() => useQuery(() => later().promise))
    expect(pendingQueries.value).toBe(before + 1)
    query.stop()
    expect(pendingQueries.value).toBe(before)
  })
})
