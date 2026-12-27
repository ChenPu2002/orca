import type { ExecutionHostId } from '../../execution-host/execution-host'

/** Names the workspace a completed removal took, so id-keyed surfaces retire without waiting for a repo listing. */
export type WorktreeRemovedEvent = {
  worktreeId: string
  repoId: string
  /** The host whose checkout deleted; null when the removal did not name one. */
  hostId: ExecutionHostId | null
}
