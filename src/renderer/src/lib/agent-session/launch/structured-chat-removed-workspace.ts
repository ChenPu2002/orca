// A chat whose workspace's checkout was deleted (a session-scoped workspace's GC) can never start
// again in that folder; the pane says so instead of offering a Retry that cannot succeed.

import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { AppState } from '@/store/types'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { isRememberedRemovedWorktree } from '@/store/slices/worktrees/listing/authoritative-worktree-removal-memory'

type RemovedChatCatalog = Pick<
  AppState,
  'worktreesByRepo' | 'detectedWorktreesByRepo' | 'folderWorkspaces'
>

function anyRowListsWorkspace(state: RemovedChatCatalog, workspaceKey: string): boolean {
  for (const rows of Object.values(selectWorktreesByRepo(state))) {
    if (rows.some((worktree) => worktree.id === workspaceKey)) {
      return true
    }
  }
  for (const detected of Object.values(selectDetectedWorktreesByRepo(state))) {
    if (detected.worktrees.some((worktree) => worktree.id === workspaceKey)) {
      return true
    }
  }
  return selectFolderWorkspaces(state).some((folder) => folder.id === workspaceKey)
}

/** Whether a completed removal took this chat's workspace: remembered as removed, and no row lists it. */
export function readRemovedWorkspaceChat(
  state: RemovedChatCatalog,
  workspaceKey: string | null | undefined
): boolean {
  if (!workspaceKey) {
    return false
  }
  // A recreated workspace at the same path re-lists and retracts the removal verdict.
  return isRememberedRemovedWorktree(workspaceKey) && !anyRowListsWorkspace(state, workspaceKey)
}

export function removedWorkspaceChatText(t: Translate = translate): string {
  return t(
    'components.native-chat.removedWorkspaceChat.text',
    'This workspace was removed with its chat session, so this chat can no longer start here.'
  )
}
