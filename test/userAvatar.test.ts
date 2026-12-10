// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import UserAvatar from '../src/components/UserAvatar.vue'

describe('UserAvatar', () => {
  it('shows the initial when there is no photo, or the photo does not load', async () => {
    expect(mount(UserAvatar, { props: { name: 'pat' } }).text()).toBe('P')

    const wrapper = mount(UserAvatar, { props: { name: 'pat', src: 'https://img.clerk.com/gone' } })
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toBe('P')

    // A table reuses the component for the next row: a new address gets its own try.
    await wrapper.setProps({ src: 'https://img.clerk.com/other' })
    expect(wrapper.find('img').exists()).toBe(true)
  })
})
