import { beforeEach } from 'vitest'
import { clearQueryCache } from '../src/lib/useQuery'

// Answers are remembered for the life of a tab; a test is its own tab.
beforeEach(clearQueryCache)
