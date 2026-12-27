// LAB ONLY. See PASS-RULE-missing.txt.
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import { join } from 'node:path'
import * as L from './lib.mjs'
const { say, check, need, sleep, j, procs, tree, Orca, newProfile, stat, kill, until, APP, RUNTIME, LAB } = L
const N = 8,
  out = {},
  saved = join(LAB, 'runtime.saved')
const add = (k, v) => (out[k] ??= []).push(Math.round(v * 10) / 10)
const copyOf = (o, v) => join(o.ud, 'runtime', 'bun-aot', v, 'orca-runtime.exe')
const fromProfile = (o) => procs().filter((p) => (p.exe ?? '').toLowerCase().startsWith(join(o.ud, 'runtime').toLowerCase()))
const helpers = () => procs().filter((p) => /orca-runtime/i.test(p.name)).map((p) => [p.exe, (p.cmd ?? '').slice(-70)])
const cli = (o, args) => {
  const t = performance.now()
  const r = spawnSync(join(APP, 'resources', 'bin', 'orca.exe'), args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60000,
    env: { ...process.env, ORCA_USER_DATA_PATH: o.ud, ORCA_TELEMETRY_DISABLED: '1' }
  })
  return { ms: performance.now() - t, status: r.status, out: `${r.stdout}${r.stderr}`.trim().slice(0, 300) }
}
const measure = async (o, k) => {
  for (let i = 0; i < N; i++) {
    const t0 = Date.now()
    await o.open()
    add(`${k}: app window ms`, o.windowMs)
    const t = await o.create()
    add(`${k}: launch to first prompt ms`, Date.now() - t0)
    for (let c = 0; c < 3; c++) {
      const r = cli(o, ['terminal', 'list', '--json'])
      need(r.status === 0, `orca: ${j(r)}`)
      add(`${k}: orca command ms`, r.ms)
    }
    if (i < 4) {
      await sleep(30000)
      const all = tree(procs(), o.main).filter((p) => /orca/i.test(p.name))
      add(`${k}: app and helpers private MB`, all.reduce((s, p) => s + Number(p.priv), 0) / 1048576)
      add(`${k}: app and helpers processes`, all.length)
      if (i === 0) {
        say(k, 'runtime helpers', j(helpers(), 2500))
      }
    }
    await t.close()
    await o.quit()
  }
}
const put = (setup, version) => {
  const r = L.install(setup)
  need(r.exit === 0 && r.version === version, j(r))
  fs.copyFileSync(RUNTIME, saved)
}
const w = await L.watcher('missing')
await check('today: 1.4.324', async () => {
  put(process.env.SETUP_NEW, '1.4.324')
  const a = new Orca(newProfile('node'))
  await measure(a, '1.4.324 with its file')
  a.destroy()
  await sleep(1500)
  fs.rmSync(RUNTIME, { force: true, maxRetries: 8, retryDelay: 500 })
  const o = new Orca(newProfile('node'))
  await o.open()
  await until('downloaded copy', () => fs.existsSync(copyOf(o, '1.4.324')), 120000)
  await o.quit()
  await measure(o, '1.4.324 file missing, downloaded copy')
  o.destroy()
  await sleep(1500)
  fs.copyFileSync(saved, RUNTIME)
})
await check('fixed build', async () => {
  put(process.env.SETUP_FIX, '1.4.325')
  const a = new Orca(newProfile('node'))
  await check('with its file: helpers run on the bundled one', async () => {
    await a.open()
    await a.create()
    let seen
    await until('a helper on the bundled file', () => (seen = helpers()).some(([exe]) => exe?.toLowerCase() === RUNTIME.toLowerCase()), 60000)
    await a.quit()
    return seen
  })
  await measure(a, 'fixed with its file')
  a.destroy()
  await sleep(1500)
  fs.rmSync(RUNTIME, { force: true, maxRetries: 8, retryDelay: 500 })
  const o = new Orca(newProfile('node'))
  const old = copyOf(o, '1.4.325')
  fs.mkdirSync(join(old, '..'), { recursive: true })
  fs.writeFileSync(join(old, '..', '.cli-enabled'), '1\n')
  fs.copyFileSync(process.env.ASSET, old)
  await check('an old downloaded copy is not run and is deleted', async () => {
    await o.open()
    const t = await o.create()
    const ran = []
    const end = Date.now() + 100000
    let gone = null
    while (Date.now() < end) {
      ran.push(...fromProfile(o).map((p) => p.cmd))
      gone ??= fs.existsSync(old) ? null : Math.round((Date.now() - o.openedAt) / 1000)
      await sleep(2000)
    }
    need(!ran.length, `ran ${j(ran)}`)
    need(gone !== null && !fs.existsSync(old), 'the copy is still there or came back')
    const status = await o.page.evaluate(() => window.api.app.bunAotRuntime.getStatus())
    need(status.supported === false && status.state === 'unsupported', j(status))
    const install = await o.page.evaluate(() => window.api.app.bunAotRuntime.install())
    need(install.state === 'unsupported' && !fs.existsSync(old), j(install))
    await o.quit()
    await o.open()
    await o.find(t)
    await o.quit()
    return { goneAfterSeconds: gone, status }
  })
  await check('a copy put back is not run by the app or by orca', async () => {
    fs.mkdirSync(join(old, '..'), { recursive: true })
    fs.writeFileSync(join(old, '..', '.cli-enabled'), '1\n')
    // Writes a file if anything starts it.
    const proof = join(LAB, 'decoy-ran.txt')
    const src = `public class P { public static int Main() { System.IO.File.WriteAllText(@"${proof}", "ran"); return 7; } }`
    fs.writeFileSync(join(LAB, 'decoy.cs'), src)
    L.ps(`Add-Type -Path '${join(LAB, 'decoy.cs')}' -OutputAssembly '${old}' -OutputType ConsoleApplication`)
    need(spawnSync(old).status === 7 && fs.existsSync(proof), 'the decoy does not work')
    fs.rmSync(proof)
    const v = cli(o, ['--version'])
    await o.open()
    await o.create()
    const list = cli(o, ['terminal', 'list', '--json'])
    await sleep(5000)
    need(v.status === 0 && list.status === 0 && !fs.existsSync(proof), j({ v, list, ran: fs.existsSync(proof) }))
    await o.quit()
    return { version: v.out, list: list.status }
  })
  await measure(o, 'fixed, file missing, on Node')
  o.destroy()
})
for (const [k, v] of Object.entries(out).toSorted()) {
  say('NUM', k, j(stat(v)))
}
const bad = w.events().filter((e) => e.visible && /orca|ConsoleWindowClass|CASCADIA/i.test(`${e.class} ${e.chain}`))
await check('no visible window', () => need(!bad.length, j(bad.slice(0, 5), 3000)))
w.end()
say(`RESULT missing good=${L.tally.good} bad=${L.tally.bad}`)
await sleep(1000)
process.exit(L.tally.bad ? 1 : 0)
