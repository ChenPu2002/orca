import { describe, expect, it } from 'vitest'
import { structuredSessionNotices } from './native-chat-structured-session-notices'

// Regression this catches: a chat whose workspace was removed kept offering a Retry action that
// can never succeed because the folder is permanently gone. The decision, not the words, is the
// contract: the launch notice stays an error but carries no action.

const launchNotice = (removedWorkspace: boolean) =>
  structuredSessionNotices({
    launch: { lifecycle: 'failed', failure: null, retry: () => {} },
    agentLabel: 'Claude',
    sessionError: null,
    composerError: null,
    removedWorkspace
  }).find((notice) => notice.key === 'launch')

describe('structuredSessionNotices launch notice for a removed workspace', () => {
  it('offers the retry action while the workspace still exists', () => {
    expect(launchNotice(false)?.action).toBeDefined()
  })

  it('keeps the error but drops the retry action once the workspace is removed', () => {
    const notice = launchNotice(true)
    expect(notice?.kind).toBe('error')
    expect(notice?.action).toBeUndefined()
  })
})
