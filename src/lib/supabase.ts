import { computed, ref, type ComputedRef } from 'vue'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { useAuth } from '@clerk/vue'

// Two app databases, one catalog, one Clerk session.
//
// Bagful has two projects with IDENTICAL schemas and very different
// consequences: `bagful` holds real lists, `bagful-dev` holds whatever
// was last tried. This dashboard can point at either, and switching is a
// deliberate act rather than a config edit and a restart.
//
// The catalog project deliberately does NOT switch with them. There is only one,
// shared live by both apps, which is the whole reason it exists as its own
// project. So a switch changes every list number on screen and leaves every
// product number exactly where it was, and the UI says so.
//
// What this file still does not have is a service-role key, and must never. The
// dashboard sees across lists because public.admin_users says the signed-in
// account may, checked inside every admin_* function. The browser holds nothing
// more privileged than Bagful's own bundle does — twice over now, which changes
// nothing: an anon key is publishable by design and RLS is what stands behind it.

export type AppProject = 'production' | 'development'

interface ProjectConfig {
  key: AppProject
  label: string
  url: string | undefined
  anonKey: string | undefined
}

const PROJECTS: Record<AppProject, ProjectConfig> = {
  production: {
    key: 'production',
    label: 'bagful',
    url: import.meta.env.VITE_PROD_SUPABASE_URL,
    anonKey: import.meta.env.VITE_PROD_SUPABASE_ANON_KEY,
  },
  development: {
    key: 'development',
    label: 'bagful-dev',
    url: import.meta.env.VITE_DEV_SUPABASE_URL,
    anonKey: import.meta.env.VITE_DEV_SUPABASE_ANON_KEY,
  },
}

const catalogUrl = import.meta.env.VITE_CATALOG_SUPABASE_URL as string | undefined
const catalogAnonKey = import.meta.env.VITE_CATALOG_SUPABASE_ANON_KEY as string | undefined

function isConfigured(project: ProjectConfig): boolean {
  return Boolean(project.url && project.anonKey)
}

function configuredProjects(): AppProject[] {
  return (Object.keys(PROJECTS) as AppProject[]).filter((key) => isConfigured(PROJECTS[key]))
}

/** True only when there is a choice to make. One project means no switcher. */
export function canSwitchProjects(): boolean {
  return configuredProjects().length > 1
}

const STORAGE_KEY = 'bagful-admin-project'

/**
 * Which project to open on.
 *
 * Development wins a tie, always. Landing on production by default would make
 * the safe case the one you have to notice, and the whole point of the badge is
 * that you never have to notice the safe case.
 *
 * A stored choice is honoured, including a stored 'production' — being thrown
 * back to dev on every reload would make the switcher useless for the job it
 * exists for. What keeps that safe is that production is unmistakable on screen
 * and that switching TO it is confirmed.
 */
function initialProject(): AppProject {
  const available = configuredProjects()
  if (available.length === 0) return 'development'

  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if ((saved === 'production' || saved === 'development') && available.includes(saved)) {
      return saved
    }
  } catch {
    // Storage disabled. The default below applies and simply will not persist.
  }

  return available.includes('development') ? 'development' : available[0]
}

const active = ref<AppProject>(initialProject())

/** The current project. Read it, do not write it — see setActiveProject. */
export const activeProject: ComputedRef<AppProject> = computed(() => active.value)

/**
 * Point the dashboard at another project.
 *
 * Everything downstream reacts: App.vue re-runs the admin check (being an admin
 * on one project says nothing about the other), remounts the view so every
 * in-flight query is abandoned and reissued, and leaves any detail route it was
 * on, because a list id from one database means nothing in the other.
 */
export function setActiveProject(next: AppProject): void {
  if (!isConfigured(PROJECTS[next]) || next === active.value) return
  active.value = next
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    // Storage disabled. The switch still applies for this session.
  }
}

/**
 * The Supabase project ref, parsed out of its URL.
 *
 * Shown on every screen. Two identical schemas are told apart by this string and
 * nothing else, and a dashboard that does not say which database it is reading
 * is a dashboard you cannot trust a number from.
 */
export function projectRef(url: string | undefined): string | null {
  if (!url) return null
  const match = /^https:\/\/([a-z0-9]+)\.supabase\./i.exec(url.trim())
  return match ? match[1] : null
}

export interface TargetInfo {
  project: AppProject
  ref: string | null
  label: string
  kind: 'production' | 'development'
  configured: boolean
}

function describe(project: ProjectConfig): TargetInfo {
  return {
    project: project.key,
    ref: projectRef(project.url),
    label: isConfigured(project) ? project.label : `${project.label} (not configured)`,
    kind: project.key,
    configured: isConfigured(project),
  }
}

/** Every project, for the switcher, including ones with no credentials. */
export function allTargets(): TargetInfo[] {
  return (Object.keys(PROJECTS) as AppProject[]).map((key) => describe(PROJECTS[key]))
}

/**
 * The project currently being read.
 *
 * A computed, not a plain call: it is rendered in the topbar, the sidebar and on
 * two pages, and all four have to change the instant the switcher does.
 */
export const appTarget: ComputedRef<TargetInfo> = computed(() => describe(PROJECTS[active.value]))

export function catalogTarget(): { ref: string | null; label: string; configured: boolean } {
  const ref_ = projectRef(catalogUrl)
  return {
    ref: ref_,
    label: ref_ ?? 'not configured',
    configured: Boolean(catalogUrl && catalogAnonKey),
  }
}

/** The Clerk instance this build authenticates against, for the same badge. */
export function clerkIssuer(): string | null {
  const key = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined
  if (!key) return null
  // A publishable key is `pk_test_<base64 of "issuer.host$">`. Decoding it is how
  // the badge names the instance without another environment variable to keep in
  // step with this one.
  const encoded = key.replace(/^pk_(test|live)_/, '')
  try {
    return atob(encoded).replace(/\$$/, '') || null
  } catch {
    return null
  }
}

// Reads that die at the network layer get one short retry, for the reason
// Bagful's copy of this documents: after a machine sleeps the first request
// often goes out on a dead keep-alive socket and fails without reaching
// Supabase. HTTP responses are never retried, and neither are mutations.
const RETRY_DELAYS_MS = [250, 750]

// Nearly everything this dashboard reads is an RPC, and an RPC is a POST, so
// "GET only" retried almost nothing. These are the RPCs and the edge function
// that only read, named one by one: forgetting a new read costs a retry, whereas
// forgetting a new write on a denylist would run it twice.
const READ_RPC =
  /^(is_admin|catalog_stats|admin_(lists|list_detail|list_users|list_admins|deleted_lists|catalog_misses|overview|activity_series|health|event_digest|security_events|rate_limits|local_products|user_detail|banned_users)|catalog_admin_(products|near_duplicates|merges|run_listings))$/

// The edge function takes reads and actions on one path, told apart by the body: an
// action carries `action`. A repeated one can send a second push or mint a second
// impersonation link, so anything not plainly a read is left alone.
function isServiceRead(body: unknown): boolean {
  if (typeof body !== 'string') return false
  try {
    return !('action' in (JSON.parse(body) as object))
  } catch {
    return false
  }
}

export function isSafeToRepeat(url: RequestInfo | URL, method: string, body?: unknown): boolean {
  if (method === 'GET' || method === 'HEAD') return true
  if (method !== 'POST') return false
  const path = new URL(typeof url === 'string' || url instanceof URL ? url : url.url).pathname
  if (path === '/functions/v1/admin-services') return isServiceRead(body)
  const rpc = /^\/rest\/v1\/rpc\/([^/]+)$/.exec(path)
  return Boolean(rpc && READ_RPC.test(rpc[1]))
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function fetchWithRetry(url: RequestInfo | URL, options: RequestInit = {}): Promise<Response> {
  const method = (options.method || 'GET').toUpperCase()
  const retriable = isSafeToRepeat(url, method, options.body)
  let init = options
  let refreshed = false
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, init)
      // An expired or not-yet-valid session token (a tab that sat in the
      // background, a clock a few seconds off) comes back as 401. Ask Clerk for a
      // brand-new one and repeat once; anything else is returned as it is.
      if (response.status === 401 && retriable && !refreshed && getTokenFn) {
        refreshed = true
        const token = await getTokenFn(true)
        if (token) {
          const headers = new Headers(init.headers)
          headers.set('Authorization', `Bearer ${token}`)
          init = { ...init, headers }
          continue
        }
      }
      return response
    } catch (error) {
      const aborted =
        options.signal?.aborted || (error as { name?: string })?.name === 'AbortError'
      if (!retriable || aborted || attempt >= RETRY_DELAYS_MS.length) throw error
      await sleep(RETRY_DELAYS_MS[attempt])
    }
  }
}

type TokenResolver = (fresh?: boolean) => Promise<string | null>
let getTokenFn: TokenResolver | null = null

// Clerk can answer null for a moment right after it loads or wakes. Sending that
// as "no token" made the request anonymous, which the database rightly refused
// as 42501 -- a panel saying "Not authorised" to an admin. Wait a beat instead.
async function resolveToken(): Promise<string | null> {
  if (!getTokenFn) return null
  for (const delay of [0, 200, 600]) {
    if (delay) await sleep(delay)
    const token = await getTokenFn()
    if (token) return token
  }
  return null
}

function clientOptions() {
  return {
    auth: { persistSession: false, autoRefreshToken: false },
    // supabase-js resolves this once per request and attaches the header itself.
    // Shared by every client here: one Clerk session authenticates all three
    // projects, because all three name that issuer in their Third-Party Auth
    // settings.
    accessToken: resolveToken,
    global: { fetch: fetchWithRetry },
  }
}

// One client per project, built on first use and kept. Switching does not tear a
// client down: coming back to a project should not pay for a new connection, and
// the clients hold no per-session state to go stale (persistSession is off and
// the token comes from the resolver on every request).
const clients = new Map<AppProject, SupabaseClient>()
let catalogClient: SupabaseClient | null = null

/** The app database currently selected. Throws when it is unconfigured. */
export function getAppSupabase(): SupabaseClient {
  const project = PROJECTS[active.value]
  if (!project.url || !project.anonKey) {
    throw new Error(
      `The ${project.key} project is not configured. Set VITE_${
        project.key === 'production' ? 'PROD' : 'DEV'
      }_SUPABASE_URL and the matching anon key.`,
    )
  }

  const existing = clients.get(project.key)
  if (existing) return existing

  const created = createClient(project.url, project.anonKey, clientOptions())
  clients.set(project.key, created)
  return created
}

/**
 * The catalog project, or null where it is not configured.
 *
 * Does not switch, and that is not an oversight. There is one catalog, shared
 * live by production and development alike, which is exactly why it is its own
 * project in its own organisation. Null is a supported state: the Products and
 * Pipeline sections say so and nothing else is affected.
 */
export function getCatalogSupabase(): SupabaseClient | null {
  if (!catalogUrl || !catalogAnonKey) return null
  if (!catalogClient) catalogClient = createClient(catalogUrl, catalogAnonKey, clientOptions())
  return catalogClient
}

/**
 * How the clients learn to mint tokens.
 *
 * Installed once from App.vue rather than per component, because the data layer
 * is plain functions that run outside any component context and useAuth() needs
 * one. Same split Bagful makes.
 */
export function setTokenResolver(resolve: TokenResolver): void {
  getTokenFn = resolve
}

/** Inside a component, where useAuth() is available. */
export function useSupabaseAuthBridge(): void {
  const { getToken } = useAuth()
  // The plain session token, NOT getToken({ template: 'supabase' }).
  //
  // All three projects authenticate through Supabase's native Third-Party Auth,
  // which verifies a Clerk session token against Clerk's JWKS directly. The
  // `supabase` JWT template is the older integration, and asking for it cost two
  // things for no benefit:
  //
  //   * Half the clock tolerance. A template token carries nbf = iat - 5; the
  //     session token carries nbf = iat - 10. Five seconds is the entire margin
  //     between a working dashboard and `JWT not yet valid` on every panel, and
  //     that error was seen here once.
  //   * A round trip. The session token is already in memory and refreshed by
  //     the SDK; a template token is minted by a separate call to Clerk's API on
  //     every resolve.
  //
  // It also removes a dependency on a template configured in the Clerk dashboard
  // and described nowhere in either repo.
  setTokenResolver(async (fresh) => getToken.value(fresh ? { skipCache: true } : undefined))
}
