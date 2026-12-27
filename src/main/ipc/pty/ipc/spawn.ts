import { formatTerminalStartFailure } from '../../../../shared/terminal/pty/lifecycle/terminal-start-failure'
import { getPtyIpc } from '../../../runtime/terminal/pty/pty-host-bindings'
import { resolvePersistedStablePaneOwner } from '../pane/stable-owner'
import { resolveEarlyPaneKey } from './spawn-begin'
import { runPtyIpcSpawn } from './spawn-run'
import type { PtySpawnIpcArgs, PtySpawnIpcDeps } from '../spawn/spawn-types'
import {
  getConnectionExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import { attachOnlyViewOf, attachViewAfterHiddenStart } from '../pane/attach-only-view'
import { normalizePtySpawnSessionId } from '../spawn/spawn-operation'
import { attachPaneView, mayAttachPty } from './attach-pane'
import {
  getActiveTeamLock,
  isActiveAccessBlocked
} from '../../../orca-profiles/cloud-auth/active-team-capabilities'
import { teamLockMessage } from '#shared/orca-profiles/orca-team-lock'
import { isDeferredDaemonInitPending } from '../../../daemon/providers/lifecycle/daemon-provider-state'
import { isHostStoppingOrShuttingDown } from '../../../host/host-shutdown-state'
import { LocalPtyHostShuttingDownError } from '../provider/local-startup-promises'

function hasSavedOwner(deps: PtySpawnIpcDeps, args: PtySpawnIpcArgs): boolean {
  const key = resolveEarlyPaneKey(args)
  return Boolean(
    key &&
    args.worktreeId &&
    resolvePersistedStablePaneOwner(deps.store, key, args.worktreeId, args.connectionId)
  )
}

function assertTerminalAccess(): void {
  const teamLock = getActiveTeamLock()
  if (teamLock) {
    throw new Error(teamLockMessage(teamLock))
  }
  if (isActiveAccessBlocked()) {
    throw new Error('Sign in is required by your organization before starting terminals.')
  }
}

export function installPtySpawnIpcHandler(deps: PtySpawnIpcDeps): void {
  const ipcMain = getPtyIpc()
  const { getLocalPtyStartupPromise } = deps

  ipcMain.handle('pty:spawn', async (event, args: PtySpawnIpcArgs) => {
    assertTerminalAccess()
    const execute = async (): Promise<Awaited<ReturnType<typeof runPtyIpcSpawn>>> => {
      const mayAttach = (id: string) => mayAttachPty(deps, event, id, args)
      const sessionId = normalizePtySpawnSessionId(args.sessionId)
      if (sessionId && !mayAttach(sessionId)) {
        throw new Error('terminal_pane_owner_changed')
      }
      const hostId = getConnectionExecutionHostId(args.connectionId)
      if (hostId === LOCAL_EXECUTION_HOST_ID && isHostStoppingOrShuttingDown()) {
        throw new LocalPtyHostShuttingDownError()
      }
      const overlapDeferredInit =
        hostId === LOCAL_EXECUTION_HOST_ID &&
        isDeferredDaemonInitPending() &&
        args.replacesPtyId === undefined &&
        !args.sessionId &&
        !attachOnlyViewOf(args) &&
        !hasSavedOwner(deps, args)
      const startupPromise = getLocalPtyStartupPromise(hostId)
      if (startupPromise) {
        if (overlapDeferredInit) {
          // Overlap cold daemon startup with independent pane/agent launch preflight before provider lookup.
          const admitted = startupPromise.then(assertTerminalAccess)
          admitted.catch(() => {})
          return await runPtyIpcSpawn(deps, args, admitted, mayAttach)
        }
        await startupPromise
        assertTerminalAccess()
      }
      if (attachOnlyViewOf(args)) {
        if (sessionId && !mayAttach(sessionId)) {
          throw new Error('terminal_pane_owner_changed')
        }
        const attach = () => runPtyIpcSpawn(deps, args, undefined, mayAttach)
        return sessionId && args.initiallyHidden !== true
          ? attachViewAfterHiddenStart(
              sessionId,
              deps.transitionSpawnHiddenRendererPtyDeliveryState,
              attach
            )
          : attach()
      }
      return await runPtyIpcSpawn(deps, args, undefined, mayAttach)
    }
    try {
      return await execute()
    } catch (error) {
      const message = formatTerminalStartFailure(error)
      if (message) {
        throw new Error(message)
      }
      throw error
    }
  })
  ipcMain.handle('pty:attachPane', (event, request: unknown) =>
    attachPaneView(deps, request, event)
  )
}
