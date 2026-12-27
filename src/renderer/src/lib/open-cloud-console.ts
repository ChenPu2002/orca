import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { OrcaCloudConsoleSection } from '#shared/orca-cloud-console'

export async function openCloudConsole(
  t: Translate,
  section: OrcaCloudConsoleSection,
  fallbackOrigin?: string
): Promise<void> {
  const openFallbackOrToast = (): void => {
    if (fallbackOrigin && openAppHttpLink(fallbackOrigin, { destination: 'system' }) !== 'none') {
      return
    }
    toast.error(t('settings.cloudConsole.openFailed', 'Couldn’t open the browser. Try again.'))
  }
  try {
    const result = await window.api.orcaProfiles.openCloudConsole({ section })
    if (result.status !== 'opened') {
      openFallbackOrToast()
    } else if (result.ticketError) {
      toast.warning(
        t('settings.cloudConsole.signInFailed', 'Couldn’t sign you in to the console'),
        {
          description: t(
            'settings.cloudConsole.signInFailedDetail',
            'Your browser opened it anyway. Sign in there to continue.'
          )
        }
      )
    }
  } catch {
    openFallbackOrToast()
  }
}
