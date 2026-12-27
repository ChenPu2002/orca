import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Loader2, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { CopyTextButton } from '@/components/clipboard/CopyTextButton'
import { openCloudConsole } from '@/lib/open-cloud-console'
import { SUPPORT_MAILTO } from '@/lib/support-email'
import { Button } from '@/components/ui/button'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getOrcaTeamLock, type OrcaTeamLock } from '#shared/orca-profiles/orca-team-lock'

const FOCUS_CHECK_INTERVAL_MS = 10_000

function gateDescription(lock: OrcaTeamLock, t: ReturnType<typeof useTranslate>): string {
  if (!lock.canManageBilling) {
    if (lock.contact?.name) {
      return t(
        'orcaProfiles.trialEnded.askNamed',
        'To keep using Orca with your team, contact {{name}}, who looks after billing.',
        { name: lock.contact.name }
      )
    }
    return lock.contact
      ? t(
          'orcaProfiles.trialEnded.askContact',
          'To keep using Orca with your team, contact the person who looks after billing.'
        )
      : t(
          'orcaProfiles.trialEnded.askOwner',
          'To keep using Orca with your team, contact a team owner.'
        )
  }
  return lock.payable
    ? t('orcaProfiles.trialEnded.pay', 'Pay the invoice to turn Orca back on for your team.')
    : t(
        'orcaProfiles.trialEnded.canceled',
        'The plan was canceled. Contact Orca to start it again.'
      )
}

/** Covers the window while the active team's trial has ended unpaid. Signing out always leaves it. */
export function TrialEndedGate({
  contained = false
}: {
  contained?: boolean
} = {}): React.JSX.Element | null {
  const t = useTranslate()
  const auth = useAppStoreKey('orcaProfileAuthStatus')
  const [busy, setBusy] = useState<'check' | 'org' | 'signOut' | null>(null)
  const [stillEnded, setStillEnded] = useState(false)
  const lastCheck = useRef(0)
  const lock = getOrcaTeamLock(auth)

  // Someone back from paying in the browser gets in without pressing anything.
  useEffect(() => {
    const onFocus = (): void => {
      if (Date.now() - lastCheck.current > FOCUS_CHECK_INTERVAL_MS) {
        lastCheck.current = Date.now()
        void appStoreActions.refreshCurrentOrcaProfileAuth()
      }
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  if (!lock) {
    return null
  }

  const run = (kind: NonNullable<typeof busy>, action: () => Promise<unknown>): void => {
    setBusy(kind)
    setStillEnded(false)
    void action().finally(() => setBusy(null))
  }
  const checkAgain = (): void => {
    lastCheck.current = Date.now()
    run('check', async () => {
      const result = await appStoreActions.refreshCurrentOrcaProfileAuth()
      setStillEnded(
        result?.status === 'refreshed' && getOrcaTeamLock(result.auth)?.payable === true
      )
    })
  }
  const { contact } = lock
  const otherTeams = auth?.organizations?.filter((org) => org.orgId !== lock.orgId) ?? []

  return (
    <SecuritySurface>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="trial-ended-title"
        aria-describedby="trial-ended-description"
        data-testid="trial-ended-gate"
        className={`${contained ? 'absolute' : 'fixed'} inset-0 z-[120] flex flex-col bg-background text-foreground`}
      >
        <div className="h-[var(--app-header-height,36px)] w-full shrink-0 [-webkit-app-region:drag]" />
        <div className="flex min-h-0 flex-1 overflow-y-auto p-6 scrollbar-sleek">
          <div className="m-auto w-full max-w-sm space-y-6">
            <div className="space-y-2">
              <h1
                id="trial-ended-title"
                className="text-xl font-semibold tracking-tight wrap-anywhere"
              >
                {t('orcaProfiles.trialEnded.title', '{{team}}’s trial has ended', {
                  team: lock.orgName
                })}
              </h1>
              <p id="trial-ended-description" className="text-sm leading-6 text-muted-foreground">
                {gateDescription(lock, t)}
              </p>
            </div>

            {contact ? (
              <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted-foreground">
                    {t('orcaProfiles.trialEnded.billingContact', 'Billing contact')}
                  </p>
                  <p className="mt-0.5 truncate text-sm font-medium">
                    {contact.name ?? contact.email}
                  </p>
                  {contact.name ? (
                    <p className="truncate text-xs text-muted-foreground">{contact.email}</p>
                  ) : null}
                </div>
                <CopyTextButton
                  text={contact.email}
                  label={t('orcaProfiles.trialEnded.copyEmail', 'Copy email')}
                  size="icon-sm"
                />
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              {lock.canManageBilling && lock.payable ? (
                <Button type="button" onClick={() => void openCloudConsole(t, 'billing')}>
                  {t('orcaProfiles.trialEnded.openBilling', 'Open billing')}
                  <ExternalLink />
                </Button>
              ) : lock.canManageBilling ? (
                <Button asChild>
                  <a href={SUPPORT_MAILTO}>
                    <Mail />
                    {t('orcaProfiles.trialEnded.contactOrca', 'Contact Orca')}
                  </a>
                </Button>
              ) : contact ? (
                <Button
                  type="button"
                  onClick={() =>
                    void window.api.shell.openMailto?.(`mailto:${contact.email}`).catch(() => {
                      toast.error(
                        t(
                          'orcaProfiles.trialEnded.emailFailed',
                          'Couldn’t open your email app. Copy the address instead.'
                        )
                      )
                    })
                  }
                >
                  <Mail />
                  {t('orcaProfiles.trialEnded.sendEmail', 'Send an email')}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                disabled={busy !== null}
                onClick={checkAgain}
              >
                {busy === 'check' ? <Loader2 className="size-4 animate-spin" /> : null}
                {t('orcaProfiles.trialEnded.checkAgain', 'Check again')}
              </Button>
            </div>
            <p role="status" className="text-xs text-muted-foreground empty:hidden">
              {stillEnded
                ? t(
                    'orcaProfiles.trialEnded.stillEnded',
                    'Not paid yet. A payment can take a minute to show here.'
                  )
                : null}
            </p>

            <div className="space-y-3 border-t border-border pt-4">
              <p className="text-xs leading-5 text-muted-foreground">
                {t(
                  'orcaProfiles.trialEnded.signOutNote',
                  'Your projects are still on this computer. Sign out to use Orca without your team.'
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => run('signOut', () => appStoreActions.signOutCurrentOrcaProfile())}
                >
                  {t('orcaProfiles.trialEnded.signOut', 'Sign out')}
                </Button>
                {otherTeams.map((org) => (
                  <Button
                    key={org.orgId}
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="max-w-full"
                    disabled={busy !== null}
                    onClick={() =>
                      run('org', () => appStoreActions.selectOrcaProfileOrg(org.orgId))
                    }
                  >
                    <span className="truncate">
                      {t('orcaProfiles.trialEnded.switchTeam', 'Switch to {{team}}', {
                        team: org.name
                      })}
                    </span>
                  </Button>
                ))}
              </div>
              {auth?.cloud?.email ? (
                <p className="truncate text-xs text-muted-foreground">
                  {t('orcaProfiles.trialEnded.signedInAs', 'Signed in as {{email}}', {
                    email: auth.cloud.email
                  })}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </SecuritySurface>
  )
}
