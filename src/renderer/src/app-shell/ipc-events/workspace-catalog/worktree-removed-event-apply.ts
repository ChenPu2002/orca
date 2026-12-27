import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import type { WorktreeRemovedEvent } from '#shared/worktree/removal/worktree-removed-event'
import { hostWorktreeTarget } from '#shared/worktree/host-qualified-identity'
import { useAppStore } from '@/store/index'
import { rememberAuthoritativelyRemovedWorktrees } from '@/store/slices/worktrees/listing/authoritative-worktree-removal-memory'
import { applyRemoveWorktreeSuccessState } from '@/store/slices/worktrees/teardown/remove-worktree-store-cleanup'
import { flushPurgedWorkspaceEdits } from '@/store/slices/worktrees/teardown/removed-workspace-unsaved-files'
import {
  selectDetectedWorktreesByRepo,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { worktreeBelongsToHost } from '@/store/repos/repo-host-identity'

/**
 * A removal this window did not ask for finished on its host: drop the workspace's rows and state
 * now, keyed by id, instead of waiting for a repo listing that may never prove it authoritative.
 */
export function applyWorktreeRemovedEvent(event: WorktreeRemovedEvent): void {
  const state = useAppStore.getState()
  const hostId = event.hostId ?? LOCAL_EXECUTION_HOST_ID
  // Fence session suppression and later fallback reads against the removed id before state goes.
  rememberAuthoritativelyRemovedWorktrees(hostId, [event.worktreeId])
  // Why before the purge, like the window's own delete: delayed views must commit text the purge
  // may offer back.
  flushPurgedWorkspaceEdits(state, [{ id: event.worktreeId, hostId }])
  if (hostId === LOCAL_EXECUTION_HOST_ID) {
    // Main only announces a local removal once no other host owns the same id, so the full purge
    // cannot take a surviving twin's state with it.
    const tabIds = new Set((state.tabsByWorktree[event.worktreeId] ?? []).map((tab) => tab.id))
    applyRemoveWorktreeSuccessState(useAppStore.setState, event.worktreeId, tabIds, hostId)
  } else {
    // Another host's copy went; retire only that host's attributable state, keeping any twin here.
    state.purgeWorktreeTerminalState([hostWorktreeTarget({ id: event.worktreeId, hostId })])
  }
  // Rows come from listings, not the purge: drop this host's row so the sidebar cannot keep the
  // entry (and its unread flag) until some later scan happens to omit it.
  useAppStore.setState((s) => {
    let rowsChanged = false
    const worktreesByRepo = { ...selectWorktreesByRepo(s) }
    const rows = worktreesByRepo[event.repoId]
    if (rows) {
      const remaining = rows.filter(
        (worktree) => worktree.id !== event.worktreeId || !worktreeBelongsToHost(worktree, hostId)
      )
      rowsChanged ||= remaining.length !== rows.length
      if (remaining.length > 0) {
        worktreesByRepo[event.repoId] = remaining
      } else {
        delete worktreesByRepo[event.repoId]
      }
    }
    const detectedByRepo = { ...selectDetectedWorktreesByRepo(s) }
    const detected = detectedByRepo[event.repoId]
    if (detected) {
      const remainingDetected = detected.worktrees.filter(
        (worktree) => worktree.id !== event.worktreeId || !worktreeBelongsToHost(worktree, hostId)
      )
      rowsChanged ||= remainingDetected.length !== detected.worktrees.length
      if (remainingDetected.length > 0) {
        detectedByRepo[event.repoId] = {
          ...detected,
          worktrees: remainingDetected
        }
      } else {
        delete detectedByRepo[event.repoId]
      }
    }
    return rowsChanged ? { worktreesByRepo, detectedWorktreesByRepo: detectedByRepo } : s
  })
  state.removeWorkspaceSpaceWorktrees?.(
    event.hostId ? [{ id: event.worktreeId, executionHostId: event.hostId }] : [event.worktreeId]
  )
}
