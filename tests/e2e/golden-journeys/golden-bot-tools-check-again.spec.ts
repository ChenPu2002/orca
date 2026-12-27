// Evidence for PR #75510: Check again on one bot keeps another bot's saved tools and check.
import { expect, type ElectronApplication, type Locator } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from '../desktop/renderer-probes/store'

type HostStub = { log: string[]; held: string[]; waiting: { key: string; go: () => void }[] }
declare global {
  var __checkAgainHost: HostStub | undefined
}

const seededBot = (id: string, name: string) => ({
  id,
  name,
  hostId: 'local',
  folder: id,
  folderWorkspaceId: `fw-${id}`,
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: false, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  google: false,
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1
})

/** Answers the bot list, tool lists and tool checks from main; every other call stays real. */
async function seedHost(app: ElectronApplication): Promise<void> {
  await app.evaluate(
    ({ ipcMain }, bots) => {
      type Params = { botId?: string; scope?: string }
      type Call = { method: string; subscriptionId: string; params?: Params }
      type Handler = (event: Electron.IpcMainInvokeEvent, args: Call) => unknown
      const host: HostStub = { log: [], held: [], waiting: [] }
      globalThis.__checkAgainHost = host
      const answer = async (key: string, result: unknown): Promise<unknown> => {
        host.log.push(key)
        if (host.held.includes(key)) {
          await new Promise<void>((go) => host.waiting.push({ key, go }))
        }
        return { id: 'seeded', ok: true, result, _meta: { runtimeId: 'seeded' } }
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Electron stores ipcMain.handle callbacks in _invokeHandlers.
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })
        ._invokeHandlers
      const call = handlers.get('runtime:call')!
      const subscribe = handlers.get('runtime:subscribe')!
      ipcMain.removeHandler('runtime:call')
      ipcMain.handle('runtime:call', (event, args: Call) => {
        if (args.method === 'bots.list') {
          return answer('bots.list', { bots })
        }
        if (args.method === 'bots.tools.list') {
          const own = [{ name: 'seeded-notes', detail: 'https://notes.example/mcp', remote: true }]
          const tools = { agent: 'claude', own, inherited: [], hostMcpServers: true }
          return answer(`${args.params?.botId}:list`, tools)
        }
        return call(event, args)
      })
      ipcMain.removeHandler('runtime:subscribe')
      ipcMain.handle('runtime:subscribe', (event, args: Call) => {
        if (args.method !== 'bots.tools.problems') {
          return subscribe(event, args)
        }
        const problems = { 'seeded-notes': { kind: 'failed', detail: 'Seeded failure' } }
        const channel = `runtime:subscription:${args.subscriptionId}`
        void answer(`${args.params?.botId}:${args.params?.scope}`, { problems }).then((response) =>
          event.sender.send(channel, response)
        )
        return { subscribed: true }
      })
    },
    [seededBot('atlas', 'Atlas'), seededBot('beacon', 'Beacon')]
  )
}

const readLog = (app: ElectronApplication, bot: string): Promise<string[]> =>
  app.evaluate((_, id) => globalThis.__checkAgainHost!.log.filter((key) => key.startsWith(id)), bot)

/** Holds the answers to exactly these requests, and lets any others waiting go. */
const holdOnly = (app: ElectronApplication, held: string[]): Promise<void> =>
  app.evaluate((_, keys) => {
    const host = globalThis.__checkAgainHost!
    const ready = host.waiting.filter(({ key }) => !keys.includes(key))
    host.held = keys
    host.waiting = host.waiting.filter(({ key }) => keys.includes(key))
    ready.forEach(({ go }) => go())
  }, held)

test('@golden Check again on one bot keeps another bot’s saved tools', async ({
  electronApp: app,
  orcaPage: page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await waitForSessionReady(page)
  await seedHost(app)
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('orca:bots-changed', { detail: { hostId: 'local' } }))
  })
  const crumbs = page.getByRole('navigation', { name: 'Bot settings' })
  const root = page.locator('[data-bot-settings-root]')
  const screen = page.locator('[data-settings-screen]')
  const row = screen.getByRole('button', { name: 'Seeded notes', exact: true })
  const checkAgain = screen.getByRole('button', { name: 'Check again', exact: true })
  const loading = screen.getByText('Loading…')
  const mcpSwitch = screen.getByRole('switch', { name: 'Your MCP servers' })
  // Retried: the first open can come before the seeded bots reach the window.
  const openBot = (id: string, name: string): Promise<void> =>
    expect(async () => {
      await page.evaluate((sectionId) => {
        const state = window.__store!.getState()
        state.openSettingsTarget({ pane: 'bots', repoId: null, sectionId })
        state.openSettingsPage()
      }, id)
      await expect(crumbs.getByRole('button', { name, exact: true })).toBeVisible({ timeout: 3_000 })
      await expect(root).toBeVisible({ timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
  const openPage = (name: string) => root.locator(`[data-settings-page="${name}"]`).click()
  const backToRoot = () => crumbs.getByRole('button', { name: 'Settings', exact: true }).click()
  /** One new list with the rows kept, then one check, started only once the list arrives. */
  const retryAtlas = async (scope: string, kept: Locator, activate: () => Promise<void>) => {
    await expect(checkAgain).toBeVisible()
    const mark = (await readLog(app, 'atlas')).length
    const since = async () => (await readLog(app, 'atlas')).slice(mark)
    await holdOnly(app, ['atlas:list', `atlas:${scope}`])
    await activate()
    await expect.poll(since).toEqual(['atlas:list'])
    await expect(kept).toBeVisible()
    await expect(loading).toHaveCount(scope === 'all' ? 1 : 0)
    await expect(mcpSwitch).toHaveCount(0)
    expect(await since()).toEqual(['atlas:list'])
    await holdOnly(app, [`atlas:${scope}`])
    await expect.poll(since).toEqual(['atlas:list', `atlas:${scope}`])
    await expect(checkAgain).toBeHidden()
    await expect(mcpSwitch).toHaveCount(scope === 'all' ? 1 : 0)
    await holdOnly(app, [])
    await expect(checkAgain).toBeVisible()
    expect(await since()).toHaveLength(2)
  }
  let beaconBefore: string[] = []
  await test.step('1-2. Beacon is read and checked in Tools and Connectors', async () => {
    await openBot('beacon', 'Beacon')
    await expect(root.locator('[data-settings-page="tools"]')).toContainText('1')
    await openPage('tools')
    await expect(screen.getByText('Won’t start')).toBeVisible()
    await backToRoot()
    await openPage('connectors')
    await expect(screen.getByText('Check again')).toBeVisible()
    beaconBefore = await readLog(app, 'beacon')
    expect(beaconBefore).toEqual(['beacon:list', 'beacon:all', 'beacon:remote'])
  })
  await test.step('3-4. Atlas Tools: pointer, then keyboard', async () => {
    await openBot('atlas', 'Atlas')
    await openPage('tools')
    await row.click()
    await retryAtlas('all', row, () => checkAgain.click())
    await retryAtlas('all', row, async () => {
      await screen.getByRole('button', { name: 'Edit', exact: true }).focus()
      await page.keyboard.press('Shift+Tab')
      await expect(checkAgain).toBeFocused()
      await page.keyboard.press('Enter')
    })
  })
  await test.step('5. Atlas Connectors: pointer, then keyboard', async () => {
    await backToRoot()
    await openPage('connectors')
    await row.click()
    const heading = screen.getByRole('heading', { name: 'Seeded notes' })
    await retryAtlas('remote', heading, () => checkAgain.click())
    await retryAtlas('remote', heading, async () => {
      await screen.getByRole('button', { name: 'Connectors', exact: true }).focus()
      await page.keyboard.press('Tab')
      await expect(checkAgain).toBeFocused()
      await page.keyboard.press('Space')
    })
  })
  await test.step('6. Beacon shows its saved results with every new answer held', async () => {
    const soft = expect.configure({ soft: true, timeout: 5_000 })
    await holdOnly(app, ['beacon:list', 'beacon:all', 'beacon:remote'])
    await openBot('beacon', 'Beacon')
    await soft(root.locator('[data-settings-page="tools"]')).toContainText('1')
    for (const name of ['tools', 'connectors'] as const) {
      const result = name === 'tools' ? 'Won’t start' : 'Check again'
      await openPage(name)
      await soft(row, `${name} row`).toBeVisible()
      await soft(screen.getByText(result), `${name} saved check`).toBeVisible()
      await soft(loading, `${name} loading text`).toHaveCount(0)
      await soft(screen.locator('.animate-spin'), `${name} spinner`).toHaveCount(0)
      await backToRoot()
    }
    const beaconAfter = await readLog(app, 'beacon')
    console.log(`[check-again] before=${beaconBefore.join()} after=${beaconAfter.join()}`)
    soft(beaconAfter, 'Beacon host requests').toEqual(beaconBefore)
    await holdOnly(app, [])
  })
})
