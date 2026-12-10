import { describe, expect, it, vi } from 'vitest'

// The dashboard's only destructive-looking calls. Each is a thin wrapper, and
// the thing worth asserting about a thin wrapper is that it passes the right
// argument names -- PostgREST resolves an RPC by argument NAME, so a rename in
// the SQL and a stale name here fail at runtime as a 404 that mentions neither.

const rpc = vi.fn()
const abortSignal = vi.fn()

vi.mock('../src/lib/supabase', () => ({
  getAppSupabase: () => ({ rpc }),
  getCatalogSupabase: () => null,
}))

const { deleteList, restoreList, fetchDeletedLists } = await import(
  '../src/lib/data/lists'
)
const { fetchBannedUsers } = await import('../src/lib/data/users')

function resolving(data: unknown = null, error: unknown = null) {
  abortSignal.mockResolvedValue({ data, error })
  rpc.mockReturnValue({ abortSignal })
}

const signal = () => new AbortController().signal

describe('list deletion calls', () => {
  it('names the list by p_id when deleting', async () => {
    resolving()
    await deleteList('h-1', signal())
    expect(rpc).toHaveBeenCalledWith('admin_delete_list', { p_id: 'h-1' })
  })

  it('names the list by p_id when restoring', async () => {
    resolving()
    await restoreList('h-1', signal())
    expect(rpc).toHaveBeenCalledWith('admin_restore_list', { p_id: 'h-1' })
  })

  it('returns an empty list rather than null when nothing is deleted', async () => {
    // A view that has to guard against null AND empty is a view with two empty
    // states, and one of them will be wrong.
    resolving(null)
    await expect(fetchDeletedLists({}, signal())).resolves.toMatchObject({ rows: [], total: 0 })
  })

  it('passes the abort signal through to PostgREST', async () => {
    resolving([])
    const s = signal()
    await fetchDeletedLists({}, s)
    expect(abortSignal).toHaveBeenCalledWith(s)
  })

  it('names the failing RPC and keeps the code when the database refuses', async () => {
    resolving(null, { message: 'not an admin', code: '42501' })
    await expect(deleteList('h-1', signal())).rejects.toMatchObject({
      message: expect.stringContaining('admin_delete_list'),
      code: '42501',
    })
  })
})

describe('ban calls', () => {
  it('asks for one page of the banned, searched by the database', async () => {
    // The argument names are the contract: one the SQL does not have is a 404
    // naming neither, so the call shape is asserted like the rest.
    resolving([])
    await fetchBannedUsers({ query: ' spam ', offset: 50 }, signal())
    expect(rpc).toHaveBeenCalledWith('admin_banned_users', { p_query: 'spam', p_limit: 50, p_offset: 50 })
  })

  it('returns an empty list rather than null when nobody is banned', async () => {
    // Same rule as fetchDeletedLists: a view that has to guard against
    // null AND empty is a view with two empty states, and one will be wrong.
    resolving(null)
    await expect(fetchBannedUsers({}, signal())).resolves.toMatchObject({ rows: [], total: 0 })
  })
})
