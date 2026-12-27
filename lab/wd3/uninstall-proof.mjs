// LAB ONLY. The built fix against published 1.4.324; see PASS-RULE-uninstall.txt.
import { spawn, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import { join } from 'node:path'
import * as L from './lib.mjs'
const { say, check, need, sleep, j, procs, alive, Orca, newProfile, APP, LAB, until, kill } = L
const FIX = process.env.SETUP_FIX,
  PUBLISHED = process.env.SETUP_NEW,
  ROOT = join(process.env.LOCALAPPDATA, 'Orca', 'daemon-host-profiles'),
  SHELLS = ['powershell.exe', 'cmd.exe', 'git-bash']
const uninstaller = () => join(APP, 'Uninstall Orca.exe')
const uninstall = () => {
  const t = Date.now()
  const r = spawnSync(uninstaller(), ['/S', `_?=${APP}`], { timeout: 240000 })
  return { exit: r.status ?? String(r.error), ms: Date.now() - t }
}
const wipe = () => {
  if (fs.existsSync(uninstaller())) {
    uninstall()
  }
  for (const p of procs().filter((x) => (x.exe ?? '').toLowerCase().startsWith(ROOT.toLowerCase()))) {
    kill(p.pid, true)
  }
  for (const d of [ROOT, APP]) {
    fs.rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 })
  }
}
const put = (setup, args) => {
  const r = L.install(setup, args)
  need(r.exit === 0 && !r.blocked && r.version, j(r))
  return r
}
const exes = () => (fs.existsSync(ROOT) ? fs.readdirSync(ROOT, { recursive: true }).filter((f) => /\.exe$/i.test(f)) : [])
/** Three shells, one of them running nested children. */
const fill = async (o, arm) => {
  await o.open()
  const ts = []
  for (const s of SHELLS) {
    ts.push(await o.create(s))
  }
  const busy = await o.create('cmd.exe')
  await busy.send('cmd /c "cmd /c ping -t 127.0.0.9"')
  await until('nested child', () => o.family().some((p) => /^ping/i.test(p.name)))
  const d = o.daemon()
  need(d.kind === arm, `daemon ${j(d)}`)
  const family = o.family().map((p) => [p.name, p.pid])
  need(family.length >= 10, `too few processes: ${j(family)}`)
  return { ts, d, family }
}
const left = (family) => family.filter(([, pid]) => alive(pid))
const cases = {
  async uninstall() {
    for (const arm of ['node', 'bun']) {
      for (const open of [false, true]) {
        for (let round = 0; round < 2; round++) {
          wipe()
          say('fix installed', j(put(FIX)))
          const o = new Orca(newProfile(arm))
          await check(`${arm} uninstall, app ${open ? 'open' : 'closed'}, round ${round}`, async () => {
            const { family } = await fill(o, arm)
            if (!open) {
              await o.quit()
            }
            need(left(family).length === family.length, 'terminals ended before the uninstall')
            const r = uninstall()
            const at = left(family)
            await sleep(3000)
            const still = left(family)
            need(r.exit === 0 && r.ms < 60000 && !still.length && !fs.existsSync(ROOT) && !fs.existsSync(join(APP, 'Orca.exe')), j({ ...r, still, exes: exes(), root: fs.existsSync(ROOT) }))
            return { ...r, ended: family.length, aliveAtReturn: at.length }
          })
          o.destroy()
          await sleep(1500)
        }
      }
    }
  },
  async control() {
    wipe()
    say('published installed', j(put(PUBLISHED)))
    const o = new Orca(newProfile('bun'))
    await check('control: 1.4.324 leaves its Bun daemon', async () => {
      const { family } = await fill(o, 'bun')
      await o.quit()
      uninstall()
      await sleep(3000)
      need(left(family).length > 0 && exes().length > 0, 'nothing left: this test cannot see the bug')
      return { left: left(family).map(([n]) => n), exes: exes().length }
    })
    o.destroy()
    await sleep(1500)
  },
  async update() {
    for (const [from, setup] of [
      ['the same build', FIX],
      ['published 1.4.324', PUBLISHED]
    ]) {
      for (const arm of ['node', 'bun']) {
        wipe()
        say('installed', j(put(setup)))
        const o = new Orca(newProfile(arm))
        await check(`${arm} update from ${from} keeps terminals`, async () => {
          const { ts, d } = await fill(o, arm)
          await o.quit()
          need(alive(d.pid), 'daemon ended with the app')
          const r = put(FIX, ['--updated', '/S'])
          need(alive(d.pid), 'the update ended the daemon')
          await o.open()
          for (const t of ts) {
            await o.find(t)
          }
          const now = o.daemon()
          const fresh = await o.create()
          return { ...r, before: [d.kind, d.version], after: [now.kind, now.version, now.pid === d.pid ? 'same process' : 'handed over'], fresh: fresh.promptMs }
        })
        say('log', j(o.log.split('\n').filter((l) => /\[daemon\]|handover/i.test(l)).slice(-6), 1500))
        o.destroy()
        await sleep(1500)
      }
    }
  },
  /** The installer is per-user only, so the second install is a copy with the per-machine registration. */
  async two() {
    const other = 'C:\\Program Files\\Orca',
      survived = {}
    for (const arm of ['node', 'bun']) {
      wipe()
      put(FIX)
      fs.rmSync(other, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 })
      fs.cpSync(APP, other, { recursive: true })
      const key = L.ps(
        `Get-ChildItem HKCU:\\Software | ? { $_.GetValue('InstallLocation') -eq '${APP}' } | % { $_.PSChildName }`
      )
      need(/^[0-9a-f-]{36}$/i.test(key), `registration: ${key}`)
      L.ps(`New-Item 'HKLM:\\Software\\${key}' -Force | Out-Null; Set-ItemProperty 'HKLM:\\Software\\${key}' InstallLocation '${other}'`)
      const mine = new Orca(newProfile(arm)),
        theirs = new Orca(newProfile(arm), join(other, 'Orca.exe'))
      await check(`${arm} two installs`, async () => {
        const a = await fill(mine, arm),
          b = await fill(theirs, arm)
        await mine.quit()
        const role = (n) => (/^orca-(runtime|terminal-daemon)/i.test(n) ? 'daemon' : n)
        const named = [
          ...a.family.map(([n, pid], i) => [`uninstalled: ${i ? role(n) : 'daemon'}`, pid]),
          ...L.tree(procs(), theirs.main).map((p, i) => [`other: ${i ? 'app child' : 'app'} ${p.name}`, p.pid]),
          ...b.family.map(([n, pid], i) => [`other: ${i ? role(n) : 'daemon'}`, pid])
        ]
        const appAlive = alive(theirs.main)
        need(named.every(([, pid]) => alive(pid)), 'something ended before the uninstall')
        const r = uninstall()
        await sleep(3000)
        const out = { ...r, mineLeft: left(a.family).length, otherAppAlive: [appAlive, alive(theirs.main)], otherLeft: `${left(b.family).length} of ${b.family.length}`, exesKept: exes().length }
        say('TWO', arm, j(out))
        const survivors = named.filter(([, pid]) => alive(pid)).map(([n]) => n).toSorted()
        survived[arm] = survivors
        say('SURVIVORS', arm, j(survivors, 4000), 'ENDED', j(named.filter(([, pid]) => !alive(pid)).map(([n]) => n).toSorted(), 4000))
        need(r.exit === 0 && out.mineLeft === 0 && out.exesKept > 0, j(out))
        if (alive(theirs.main)) {
          await theirs.quit()
        }
        await theirs.open()
        const t = await theirs.create()
        const d = theirs.daemon()
        need(d.kind === arm, j(d))
        return { otherOpensAgain: t.promptMs }
      })
      mine.destroy()
      theirs.destroy()
      await sleep(1500)
      L.ps(`Remove-Item 'HKLM:\\Software\\${key}' -Recurse -Force`)
      fs.rmSync(other, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 })
    }
    await check('two installs: the same processes survive on Node and Bun', () => {
      need(survived.node && survived.bun && j(survived.node) === j(survived.bun), j(survived, 5000))
      return survived.node.length
    })
  },
  async bystanders() {
    wipe()
    put(FIX)
    const places = [join(process.env.LOCALAPPDATA, 'Orca', 'daemon-host-profiles-old'), 'C:\\Users\\someone\\AppData\\Local\\Orca\\daemon-host-profiles\\0123\\bun-aot', 'C:\\elsewhere\\orca-runtime']
    const target = join(ROOT, 'feedfeedfeedfeed', '1.0.0', 'bun-aot')
    const start = (dir) => {
      fs.mkdirSync(dir, { recursive: true })
      const exe = join(dir, 'orca-runtime-0123456789abcdef.exe')
      fs.copyFileSync('C:\\Windows\\System32\\PING.EXE', exe)
      return spawn(exe, ['-t', '127.0.0.1'], { stdio: 'ignore', windowsHide: true }).pid
    }
    const keep = places.map(start),
      gone = start(target)
    await sleep(1500)
    await check('only processes under this user’s folder end', async () => {
      need([...keep, gone].every(alive), 'decoys did not start')
      const r = uninstall()
      await sleep(1000)
      need(r.exit === 0 && keep.every(alive) && !alive(gone), j({ ...r, keep: keep.map(alive), gone: alive(gone) }))
      return r
    })
    keep.forEach((pid) => kill(pid))
  }
}
setInterval(() => {}, 1000)
const names = process.argv.slice(2)
const w = await L.watcher(names.join('-'))
for (const n of names) {
  say(`##### ${n}`)
  await check(`${n} finished`, () => cases[n]())
}
await sleep(1500)
const shown = w.events()
await check('no visible window from Orca, the installer or a console', () => {
  const bad = shown.filter((e) => e.visible && e.w > 0 && e.h > 0 && /orca|ConsoleWindowClass|CASCADIA/i.test(`${e.class} ${e.chain}`))
  need(!bad.length, j(bad.slice(0, 6), 3000))
  return { shown: shown.length }
})
w.end()
say(`RESULT ${names.join('-')} good=${L.tally.good} bad=${L.tally.bad}`)
await sleep(1000)
process.exit(L.tally.bad ? 1 : 0)
