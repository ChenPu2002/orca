import { describe, expect, it } from 'vitest'
import { isFileExplorerDirMissingError } from '../panel/file-explorer-read-error'

// Regression this catches: a removed workspace's root read failed with Node's raw ENOENT, which
// the explorer treated as a read error with a Retry that can never succeed. The classifier is the
// contract: only a directory that no longer exists counts as missing, so authorization and other
// failures keep the read-error path.

describe('isFileExplorerDirMissingError', () => {
  it('classifies Node’s ENOENT directory listing as missing', () => {
    expect(isFileExplorerDirMissingError({ code: 'ENOENT' })).toBe(true)
    expect(
      isFileExplorerDirMissingError(
        new Error("ENOENT: no such file or directory, scandir '/work/queenfish'")
      )
    ).toBe(true)
  })

  it('keeps unreadable and unrelated failures as read errors', () => {
    expect(
      isFileExplorerDirMissingError(new Error("EACCES: permission denied, scandir '/work/repo'"))
    ).toBe(false)
    expect(isFileExplorerDirMissingError({ code: 'EACCES' })).toBe(false)
    expect(isFileExplorerDirMissingError(new Error('request failed'))).toBe(false)
    expect(isFileExplorerDirMissingError(null)).toBe(false)
  })
})
