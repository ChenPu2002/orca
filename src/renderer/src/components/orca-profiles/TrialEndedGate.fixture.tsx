import { defineFixture } from '../../component-fixtures/component-fixture'
import type { OrcaProfileAuthStatus } from '../../../../shared/orca-profiles/orca-profiles'
import type { OrcaTeamLock } from '../../../../shared/orca-profiles/orca-team-lock'
import { TrialEndedGate } from './TrialEndedGate'

const MEMBER_LOCK: OrcaTeamLock = {
  reason: 'trial_ended',
  orgId: 'org_acme',
  orgName: 'Acme',
  contact: { email: 'bo@acme.com', name: 'Bo Buyer' },
  canManageBilling: false,
  payable: true
}

function gateFixture(
  lock: Partial<OrcaTeamLock>,
  organizations: OrcaProfileAuthStatus['organizations'] = []
) {
  const orcaProfileAuthStatus: OrcaProfileAuthStatus = {
    activeProfileId: 'local-default',
    configured: true,
    state: 'connected',
    persistence: 'encrypted',
    cloud: {
      cloudProfileId: 'prof_1',
      userId: 'usr_1',
      email: 'alex@acme.com',
      activeOrgId: 'org_acme',
      linkedAt: 1
    },
    organizations,
    capabilities: { flags: {}, refreshedAt: 1, teamLock: { ...MEMBER_LOCK, ...lock } }
  }
  return defineFixture({
    width: 860,
    store: { orcaProfileAuthStatus },
    render: () => (
      <div className="relative h-[600px] w-full">
        <TrialEndedGate contained />
      </div>
    )
  })
}

export const member = gateFixture({})
export const memberUnnamedContact = gateFixture({ contact: { email: 'finance@acme.com' } })
export const admin = gateFixture({ canManageBilling: true }, [
  { orgId: 'org_acme', name: 'Acme' },
  { orgId: 'org_side', name: 'Side Project' }
])
export const adminCanceled = gateFixture({ canManageBilling: true, payable: false, contact: null })
