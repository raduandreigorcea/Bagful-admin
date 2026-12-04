// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import StateBlock from '../src/components/StateBlock.vue'
import { pageRefresh } from '../src/lib/pageRefresh'

afterEach(() => {
  pageRefresh.value = null
})

describe('an error block', () => {
  it('reads the page again from where the error is', async () => {
    const refresh = vi.fn()
    pageRefresh.value = refresh
    const wrapper = mount(StateBlock, { props: { state: 'error', title: 'x' } })
    await wrapper.get('button').trigger('click')
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('offers nothing on an empty state, or with no page to read again', () => {
    expect(mount(StateBlock, { props: { state: 'error' } }).find('button').exists()).toBe(false)
    pageRefresh.value = () => {}
    expect(mount(StateBlock, { props: { state: 'empty' } }).find('button').exists()).toBe(false)
  })
})
