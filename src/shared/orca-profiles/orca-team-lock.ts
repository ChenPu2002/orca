import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { OrcaCloudCapabilities } from './orca-cloud-capabilities'
import type { OrcaProfileAuthStatus } from './orca-profiles'

/** Orca Cloud sends this with the session while the active team's trial has ended unpaid. */
export const orcaTeamLockSchema = lazyZodSchema(() =>
  z.object({
    reason: z.literal('trial_ended'),
    orgId: z.string().min(1),
    orgName: z.string().min(1),
    /** Who else to ask about billing; null when nobody is known. */
    contact: z
      .object({ email: z.email(), name: z.string().min(1).optional() })
      .nullable()
      .catch(null),
    canManageBilling: z.boolean().catch(false),
    /** False once the subscription itself ended, so there is no invoice left to pay. */
    payable: z.boolean().catch(false)
  })
)

export type OrcaTeamLock = z.infer<typeof orcaTeamLockSchema>

/** Only for the team the lock names, so switching teams never carries it over. */
export function teamLockFor(
  capabilities: OrcaCloudCapabilities | undefined,
  activeOrgId: string | undefined
): OrcaTeamLock | undefined {
  const lock = capabilities?.teamLock
  return lock && lock.orgId === activeOrgId ? lock : undefined
}

export function getOrcaTeamLock(
  auth: OrcaProfileAuthStatus | null | undefined
): OrcaTeamLock | undefined {
  return auth?.state === 'connected'
    ? teamLockFor(auth.capabilities, auth.cloud?.activeOrgId)
    : undefined
}

/** English, for a terminal refused before the gate is on screen. */
export function teamLockMessage(lock: OrcaTeamLock): string {
  const next = lock.canManageBilling
    ? lock.payable
      ? 'Open Plan & billing in the Orca console to restore it.'
      : 'Contact Orca (help@stably.ai) to restore it.'
    : `Contact ${lock.contact ? (lock.contact.name ? `${lock.contact.name} (${lock.contact.email})` : lock.contact.email) : 'a team owner'} to restore it.`
  return `${lock.orgName}'s Orca trial has ended. ${next}`
}
