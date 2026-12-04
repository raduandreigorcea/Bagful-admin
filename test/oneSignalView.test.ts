// @vitest-environment happy-dom
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { PushNotification } from '../src/lib/data/services'

// The page lists nothing until asked, and then looks further back than the one
// page OneSignal hands out.

const note = (id: number, text: string): PushNotification => ({
  id: `n${id}`, text, at: '2026-12-01T10:00:00Z', delivered: 1, unsubscribed: 0, errored: 0, remaining: 0, canceled: false,
})
const pages: Record<number, PushNotification[]> = {
  0: Array.from({ length: 50 }, (_, i) => note(i, 'Ana added Milk')),
  50: [note(50, 'Mihai added Pâine')],
}
const asked = vi.hoisted(() => [] as number[])

vi.mock('../src/lib/data/users', () => ({
  fetchUserDetail: async (id: string) =>
    id === 'user_dana' ? { profile: { user_id: id, display_name: 'Dana', image_url: null, lists: 1 }, is_admin: false } : null,
  fetchUsers: async ({ query }: { query: string }) => ({
    rows: query === 'dana' || query === 'user_dana' ? [{ user_id: 'user_dana', display_name: 'Dana', image_url: null }] : [],
    total: 0,
    offset: 0,
  }),
}))
vi.mock('@clerk/vue', () => ({ useUser: () => ({ user: { value: null } }) }))
vi.mock('../src/lib/data/services', async (original) => ({
  ...(await original<typeof import('../src/lib/data/services')>()),
  fetchPushNotifications: async (_signal: AbortSignal, offset = 0) => {
    asked.push(offset)
    return pages[offset] ?? []
  },
}))

import OneSignalView from '../src/views/OneSignalView.vue'
import FilterBar from '../src/components/FilterBar.vue'

describe('searching notifications', () => {
  it('says so when the function cannot page back, rather than calling that everything', async () => {
    const old = pages[50]
    pages[50] = pages[0]
    const wrapper = mount(OneSignalView, { global: { stubs: { PageHeader: true, RouterLink: RouterLinkStub } } })
    await flushPromises()
    wrapper.findComponent(FilterBar).vm.$emit('update:modelValue', 'milk')
    await flushPromises()
    expect(wrapper.text()).toContain('needs redeploying')
    pages[50] = old
    asked.length = 0
  })

  it('finds what somebody received, by their name', async () => {
    const old = pages[50]
    pages[50] = [{ ...note(60, 'Ana added Eggs'), from: 'user_ana', to: ['user_dana'] }]
    const wrapper = mount(OneSignalView, { global: { stubs: { PageHeader: true, RouterLink: RouterLinkStub } } })
    await flushPromises()
    wrapper.findComponent(FilterBar).vm.$emit('update:modelValue', 'dana')
    await flushPromises()
    expect(wrapper.find('table').text()).toContain('Eggs')
    expect(wrapper.find('table').text()).toContain('Dana')
    expect(wrapper.find('table').text()).not.toContain('Milk')
    pages[50] = old
    asked.length = 0
  })

  it('asks again while something is still sending, and stops once it has gone', async () => {
    vi.useFakeTimers()
    const first = pages[0]
    pages[0] = [{ ...note(1, 'Ana added Milk'), delivered: 0, remaining: 1 }]
    const wrapper = mount(OneSignalView, { global: { stubs: { PageHeader: true, RouterLink: RouterLinkStub } } })
    await vi.advanceTimersByTimeAsync(0)
    wrapper.findComponent(FilterBar).vm.$emit('update:modelValue', 'milk')
    await vi.advanceTimersByTimeAsync(0)
    expect(wrapper.find('table').text()).toContain('Sending')
    pages[0] = [note(1, 'Ana added Milk')]
    await vi.advanceTimersByTimeAsync(5_000)
    expect(wrapper.find('table').text()).toContain('1 delivered')
    const calls = asked.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(asked.length).toBe(calls)
    pages[0] = first
    asked.length = 0
    vi.useRealTimers()
  })

  it('lists nothing unasked, then finds an older one whatever its accents', async () => {
    const wrapper = mount(OneSignalView, { global: { stubs: { PageHeader: true, RouterLink: RouterLinkStub } } })
    await flushPromises()
    expect(wrapper.text()).toContain('Search to see notifications')
    expect(wrapper.find('table').exists()).toBe(false)
    // Paged back on opening, for the charts as much as the search.
    expect(asked).toEqual([0, 50])

    wrapper.findComponent(FilterBar).vm.$emit('update:modelValue', 'paine')
    await flushPromises()
    expect(asked).toEqual([0, 50])
    expect(wrapper.find('table').text()).toContain('Pâine')
    expect(wrapper.find('table').text()).not.toContain('Milk')
    expect(wrapper.text()).toContain('That is everything OneSignal returned.')
  })
})
