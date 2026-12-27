import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ExecutionHostId } from '#shared/execution-host/execution-host'
import {
  composeWorktreeHostIdentity,
  type HostScopedWorktreeKey
} from '#shared/worktree/host-qualified-identity'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { MarkerRaiseState } from '@/store/slices/workspace-attention/workspace-attention-contract'
import {
  isRememberedRemovedWorktree,
  resetAuthoritativelyRemovedWorktreeMemoryForTests
} from '@/store/slices/worktrees/listing/authoritative-worktree-removal-memory'
import { readRemovedWorkspaceChat } from '@/lib/agent-session/launch/structured-chat-removed-workspace'
import { applyWorktreeRemovedEvent } from './worktree-removed-event-apply'

const state = () => useAppStore.getState()
const WORKTREE_ID = 'repo-1::/work/queenfish'
const unreadKey = composeWorktreeHostIdentity('local', WORKTREE_ID)
const unreadMarkers: Partial<Record<HostScopedWorktreeKey, MarkerRaiseState>> = {}
unreadMarkers[unreadKey] = 'pending'

const queenfishRow = (hostId: ExecutionHostId) =>
  makeWorktree({
    id: WORKTREE_ID,
    repoId: 'repo-1',
    path: '/work/queenfish',
    hostId,
    isUnread: true
  })

const detectedRow = (hostId: ExecutionHostId) => ({
  ...queenfishRow(hostId),
  ownership: 'orca-managed' as const,
  selectedCheckout: false,
  visible: true
})

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  resetAuthoritativelyRemovedWorktreeMemoryForTests()
  useAppStore.setState({
    worktreesByRepo: { 'repo-1': [queenfishRow('local')] },
    detectedWorktreesByRepo: {
      'repo-1': {
        repoId: 'repo-1',
        authoritative: true,
        source: 'git',
        worktrees: [detectedRow('local')]
      }
    },
    workspaceUnreadRaisedByMarkers: unreadMarkers
  })
})

afterEach(() => {
  resetAuthoritativelyRemovedWorktreeMemoryForTests()
})

it('drops the removed workspace from managed and detected rows and clears its unread state', () => {
  applyWorktreeRemovedEvent({
    worktreeId: WORKTREE_ID,
    repoId: 'repo-1',
    hostId: 'local'
  })
  expect(state().worktreesByRepo['repo-1']).toBeUndefined()
  expect(state().detectedWorktreesByRepo['repo-1']).toBeUndefined()
  expect(state().workspaceUnreadRaisedByMarkers[unreadKey]).toBeUndefined()
  expect(isRememberedRemovedWorktree(WORKTREE_ID)).toBe(true)
})

it('marks the workspace removed for a chat that still shows it, and not for a listed one', () => {
  applyWorktreeRemovedEvent({
    worktreeId: WORKTREE_ID,
    repoId: 'repo-1',
    hostId: 'local'
  })
  expect(readRemovedWorkspaceChat(state(), WORKTREE_ID)).toBe(true)
  expect(readRemovedWorkspaceChat(state(), 'repo-1::/work/other')).toBe(false)
})

it('keeps this host’s twin row when another host’s removal names its own copy', () => {
  useAppStore.setState({
    detectedWorktreesByRepo: {
      'repo-1': {
        repoId: 'repo-1',
        authoritative: true,
        source: 'git',
        worktrees: [detectedRow('local'), detectedRow('ssh:conn-1')]
      }
    }
  })
  applyWorktreeRemovedEvent({
    worktreeId: WORKTREE_ID,
    repoId: 'repo-1',
    hostId: 'ssh:conn-1'
  })
  const remaining = state().detectedWorktreesByRepo['repo-1']?.worktrees ?? []
  expect(remaining.map((worktree) => worktree.hostId)).toEqual(['local'])
})
