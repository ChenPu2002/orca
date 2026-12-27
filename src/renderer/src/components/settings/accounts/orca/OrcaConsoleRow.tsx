// Settings › Orca account › "Team & admin": opens the web console signed in with a single-use ticket.
import { useState } from 'react'
import { ExternalLink, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openCloudConsole } from '@/lib/open-cloud-console'

export function OrcaConsoleRow(): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  return (
    <div data-settings-row="" className="flex flex-wrap items-center gap-4 py-4">
      <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Users className="size-5" />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">
          {t('settings.cloudConsole.teamAdmin.title', 'Team & admin')}
        </p>
        <p className="text-xs leading-5 text-muted-foreground">
          {t('settings.cloudConsole.teamAdmin.description', 'Manage your team in your browser.')}
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-disabled={busy || undefined}
        onClick={
          busy
            ? undefined
            : () => {
                setBusy(true)
                void openCloudConsole(t, 'home').finally(() => setBusy(false))
              }
        }
      >
        {t('settings.cloudConsole.manageInBrowser', 'Manage in browser')}
        <ExternalLink />
      </Button>
    </div>
  )
}
