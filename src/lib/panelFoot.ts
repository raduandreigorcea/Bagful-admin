import type { InjectionKey, ShallowRef } from 'vue'

/** The spare slot at the end of the enclosing panel's footer, once it exists. */
export const panelFootKey: InjectionKey<ShallowRef<HTMLElement | null>> = Symbol('panelFoot')
