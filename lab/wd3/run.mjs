// LAB ONLY. node run.mjs <case...>; SETUP_NEW / SETUP_OLD are the published installers.
import * as fs from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import * as L from './lib.mjs'
const { say, check, need, until, sleep, j, procs, tree, alive, kill, Orca, newProfile, setSwitch, stat, EXE, APP, RUNTIME, LAB } = L
const NEW = process.env.SETUP_NEW,
  OLD = process.env.SETUP_OLD,
  SHELLS = ['powershell.exe', 'cmd.exe', 'git-bash']
const ARMS = ['node', 'bun']
const FLOOD = join(LAB, 'flood.txt')
fs.writeFileSync(FLOOD, Array.from({ length: 105000 }, (_, i) => `${i} \x1b[3${i % 8}m${'abcdefghij'.repeat(8)}\x1b[0m`).join('\r\n'))
const flood = { 'powershell.exe': `cmd /c type ${FLOOD}`, 'cmd.exe': `type ${FLOOD}`, 'git-bash': `cat ${FLOOD.replaceAll('\\', '/')}` }
const daemonLines = (o) => o.log.split('\n').filter((l) => /\[daemon\]|bun|handover/i.test(l)).slice(-8).map((l) => l.trim().slice(0, 260))
const marker = (o) => {
  const d = join(o.ud, 'runtime', 'bun-aot-failures')
  return fs.existsSync(d) ? fs.readdirSync(d).map((f) => [f, fs.readFileSync(join(d, f), 'utf8').trim()]) : []
}
const ensureNew = () => {
  if (L.appVersion() !== '1.4.324') {
    const r = L.install(NEW)
    say('installed', j(r))
    need(r.exit === 0 && r.version === '1.4.324', j(r))
  }
}
const expectKind = (o, kind) => {
  const d = o.daemon()
  need(d.kind === kind, `daemon is ${j(d)}, expected ${kind}; ${j(daemonLines(o))}`)
  return d
}
const both = async (f) => {
  for (const arm of ARMS) {
    const o = new Orca(newProfile(arm))
    try {
      await f(arm, o)
    } catch (e) {
      await check(`${arm} case ran to its end`, () => {
        throw e
      })
      say('app log', j(daemonLines(o), 3000))
    } finally {
      o.destroy()
      await sleep(1500)
    }
  }
}
const size = {
  'powershell.exe': ['"S$($Host.UI.RawUI.WindowSize.Width)x$($Host.UI.RawUI.WindowSize.Height)"', /S101x33/],
  'cmd.exe': ['mode con', /Columns:\s+101/],
  'git-bash': ['stty size', /33 101/]
}
const cases = {
  async files() {
    ensureNew()
    const bin = join(APP, 'resources', 'bin', 'orca-terminal-host.exe')
    for (const [n, f] of Object.entries({ installer: NEW, app: EXE, runtime: RUNTIME, terminalHost: bin })) {
      await check(`${n} is signed`, () => {
        const r = { ...L.signature(f), sha256: L.sha(f), bytes: fs.statSync(f).size }
        need(r.status === 'Valid', j(r))
        return r
      })
    }
    process.env.ASSET && say('release-page runtime file', j({ ...L.signature(process.env.ASSET), sha256: L.sha(process.env.ASSET) }))
    await both(async (arm, o) => {
      await o.open()
      const t = await o.create()
      await check(`${arm} daemon runs on ${arm}`, () => expectKind(o, arm))
      const d = o.daemon()
      if (arm === 'bun') {
        await check('the daemon runs a signed copy of the installer file', () => {
          const r = { exe: d.exe, ...L.signature(d.exe), same: L.sha(d.exe) === L.sha(RUNTIME) }
          need(r.status === 'Valid' && r.same && !d.exe.toLowerCase().startsWith(APP.toLowerCase()), j(r))
          return r
        })
      }
      say(arm, 'tree', j(tree(procs(), d.pid).map((p) => [p.name, p.pid, p.ppid]), 900))
      say(arm, 'hosts', j(o.hosts().map((p) => [p.exe, p.ppid])))
      const f = join(o.ud, 'env.txt')
      await t.send(`cmd /c set > ${f}`)
      await until('env dump', () => fs.existsSync(f) && fs.statSync(f).size > 500)
      await sleep(500)
      const raw = fs.readFileSync(f)
      const lines = raw.toString(raw[0] === 0xff ? 'utf16le' : 'utf8').split(/\r?\n/)
      cases.env ??= {}
      cases.env[arm] = Object.fromEntries(lines.map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1)]))
      await o.quit()
    })
    await check('no extra variable reaches a shell on Bun', () => {
      const { node, bun } = cases.env
      const extra = Object.keys(bun).filter((k) => !(k in node)),
        lost = Object.keys(node).filter((k) => !(k in bun))
      const internal = Object.keys(bun).filter((k) => /^BUN_|ELECTRON_RUN|ORCA_APP_RES|ORCA_TERMINAL_HOST/i.test(k))
      need(extra.length === 0, j({ extra: extra.map((k) => [k, bun[k]]), lost, internal }))
      return { variables: Object.keys(bun).length, lost, internal }
    })
  },
  async shells() {
    ensureNew()
    await both(async (arm, o) => {
      await o.open()
      for (const shell of SHELLS) {
        const n = `${arm} ${shell}`
        const t = await check(`${n} opens and answers`, async () => o.create(shell).then((x) => Object.defineProperty(x, 'orca', { enumerable: false, value: o })))
        if (!t) {
          continue
        }
        await check(`${n} resize`, async () => {
          await o.rpc('terminal.resizeForClient', { terminal: t.handle, mode: 'mobile-fit', cols: 101, rows: 33, clientId: 'lab' })
          await sleep(700)
          await t.send(size[shell][0])
          await until('new size', async () => size[shell][1].test(await t.text()), 15000)
          await o.rpc('terminal.resizeForClient', { terminal: t.handle, mode: 'restore', clientId: 'lab' })
          return t.answers()
        })
        await check(`${n} Ctrl+C`, async () => {
          await t.send('ping -t 127.0.0.1')
          const child = await until('ping runs', () => o.family().find((p) => /^ping/i.test(p.name)))
          await sleep(1500)
          await t.send('\x03', false)
          await until('ping ended', () => !alive(child.pid), 10000)
          return t.answers()
        })
        await check(`${n} 10 MB of output`, async () => {
          const t0 = Date.now()
          await t.send(flood[shell])
          await sleep(300)
          await t.answers(120000)
          return { ms: Date.now() - t0 }
        })
        await check(`${n} close ends every child`, async () => {
          await t.send(shell === 'git-bash' ? 'cmd //c "cmd /c ping -t 127.0.0.3"' : 'cmd /c "cmd /c ping -t 127.0.0.3"')
          const kids = await until('nested children', () => {
            const all = procs(),
              p = all.find((x) => /^ping/i.test(x.name) && /127\.0\.0\.3/.test(x.cmd))
            const up = []
            for (let q = p; q && !/orca/i.test(q.name); q = all.find((x) => x.pid === q.ppid)) {
              up.push(q)
            }
            return up.length > 2 && up
          })
          await t.close()
          await until(`gone: ${j(kids.map((k) => k.name))}`, () => kids.every((k) => !alive(k.pid)), 20000).catch((e) => {
            throw new Error(`${e.message} left ${j(kids.filter((k) => alive(k.pid)).map((k) => [k.name, k.cmd]))}`)
          })
          return kids.map((k) => k.name)
        })
      }
      await check(`${arm} daemon is still on ${arm}`, () => expectKind(o, arm))
      const png = join(LAB, `${arm}-app.png`)
      await o.page.screenshot({ path: png, timeout: 15000 }).catch(() => {})
      await o.quit()
    })
  },
  async many() {
    ensureNew()
    await both(async (arm, o) => {
      await o.open()
      await o.create()
      const base = o.family().length
      const t0 = Date.now()
      const all = await check(`${arm} 24 terminals open`, async () => {
        const r = await Promise.all(Array.from({ length: 24 }, (_, i) => o.create(SHELLS[i % 3], 120000)))
        cases.list = r
        return { ms: Date.now() - t0, prompts: stat(r.map((t) => t.promptMs)) }
      })
      if (all) {
        const ts = cases.list
        await check(`${arm} all 24 answer at once`, async () => stat(await Promise.all(ts.map((t) => t.answers(60000)))))
        await check(`${arm} 24 stay the same after quit and reopen`, async () => {
          const before = o.daemon()
          const q = await o.quit()
          need(alive(before.pid), 'the daemon died with the app')
          await o.open()
          const same = []
          for (const t of ts) {
            same.push(await o.find(t))
          }
          cases.list = same
          need(o.daemon().pid === before.pid, 'another daemon')
          return { ...q, same: same.length }
        })
        await check(`${arm} all children end on close`, async () => {
          await Promise.all(cases.list.map((t) => t.close()))
          let left
          await until('tree back to its size', () => (left = o.family()).length <= base, 30000).catch((e) => {
            throw new Error(`${e.message} base ${base}, left ${j(left.map((p) => p.name))}`)
          })
          return { base, left: left.length }
        })
      }
      await o.quit()
    })
  },
  async update() {
    for (const arm of ARMS) {
      if (fs.existsSync(join(APP, 'Uninstall Orca.exe'))) {
        spawnSync(join(APP, 'Uninstall Orca.exe'), ['/S', `_?=${APP}`], { timeout: 180000 })
      }
      fs.rmSync(APP, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
      const o = new Orca(newProfile(arm))
      try {
        await check(`${arm} 1.4.323 installs`, () => {
          const r = L.install(OLD)
          need(r.exit === 0 && r.version === '1.4.323', j(r))
          return r
        })
        await o.open()
        let ts = []
        for (const s of SHELLS) {
          ts.push(await o.create(s))
        }
        const old = await check(`${arm} 1.4.323 runs its terminals on Node`, () => expectKind(o, 'node'))
        const survive = async (label, setup, wanted, version) => {
          const before = o.daemon()
          await o.quit()
          await check(`${arm} ${label}: installer is not blocked`, () => {
            const r = L.install(setup, ['--updated', '/S'])
            need(r.exit === 0 && r.version === version && !r.blocked, j(r))
            need(alive(before.pid), 'the installer ended the daemon')
            return r
          })
          o.log = ''
          await o.open()
          await check(`${arm} ${label}: the same shells answer`, async () => {
            const next = []
            for (const t of ts) {
              next.push(await o.find(t))
            }
            ts = next
            return next.length
          })
          const d = o.daemon()
          say(arm, label, 'daemon', j({ before: [before.pid, before.kind, before.version], after: [d.pid, d.kind, d.version, d.live] }), j(daemonLines(o)))
          await check(`${arm} ${label}: a new terminal works`, async () => (ts.push(await o.create()), true))
          await check(`${arm} ${label}: runs on ${wanted}`, () => {
            const x = o.daemon()
            need(x.kind === wanted, j(x))
            return [x.kind, x.version]
          })
        }
        need(old, 'no daemon to update')
        await survive('1.4.323 to 1.4.324', NEW, arm, '1.4.324')
        await survive('1.4.324 over itself', NEW, arm, '1.4.324')
        await survive('back to 1.4.323', OLD, 'node', '1.4.323')
        await o.quit()
      } catch (e) {
        await check(`${arm} update case ran to its end`, () => {
          throw e
        })
        say('app log', j(daemonLines(o), 3000))
      } finally {
        o.destroy()
        await sleep(2000)
      }
    }
  },
  async toggle() {
    ensureNew()
    for (const [from, to, end] of [
      ['bun', 'node', 'node'],
      ['bun', 'killed', 'node'],
      ['node', 'bun', 'bun']
    ]) {
      const o = new Orca(newProfile(from)),
        n = `${from} to ${to}`
      try {
        await o.open()
        const t = await o.create(),
          c = await o.create('cmd.exe')
        const before = expectKind(o, from)
        await o.quit()
        setSwitch(o.ud, to, 2_000_000)
        await o.open()
        await check(`${n}: open terminals survive the switch`, async () => {
          const a = await o.find(t),
            b = await o.find(c),
            fresh = await o.create()
          const d = o.daemon()
          say(n, 'daemon while terminals are open', j([before.pid, d.pid, d.kind]))
          for (const x of [a, b, fresh]) {
            await x.close()
          }
          return d.kind
        })
        for (const x of (await o.rpc('terminal.list', {})).terminals) {
          await o.rpc('terminal.close', { terminal: x.handle }).catch(() => {})
        }
        await sleep(3000)
        await o.quit()
        await sleep(20000)
        say(n, 'idle daemon 20 s after quit', alive(before.pid) ? 'still runs' : 'gone')
        await o.open()
        await o.create()
        say(n, 'daemon at the next start', j(o.daemon()))
        kill(o.daemon().pid, true)
        await o.quit()
        await o.open()
        await o.create()
        await check(`${n}: a fresh daemon follows the switch`, () => expectKind(o, end))
        await o.quit()
      } catch (e) {
        await check(`${n} ran to its end`, () => {
          throw e
        })
        say('app log', j(daemonLines(o), 3000))
      } finally {
        o.destroy()
      }
    }
  },
  async kill() {
    ensureNew()
    await both(async (arm, o) => {
      await o.open()
      await o.create()
      for (let i = 1; i <= 3; i++) {
        const t = await o.create(),
          d = o.daemon()
        kill(d.pid)
        const t0 = Date.now()
        await check(`${arm} hard kill ${i}: a new terminal works`, async () => {
          const fresh = await until('new terminal', () => o.create(undefined, 25000), 120000)
          const ms = Date.now() - t0,
            after = o.daemon()
          need(after.pid !== d.pid && fresh, 'same daemon')
          const old = await o.find(t, 8000).then(
            () => 'same shell still answers',
            () => 'shell lost'
          )
          return { ms, from: d.kind, now: after.kind, old }
        })
      }
      say(arm, 'marker', j(marker(o)), j(daemonLines(o), 2500))
      await o.quit()
    })
  },
  async broken() {
    ensureNew()
    const saved = join(LAB, 'runtime.saved'),
      made = join(LAB, 'made')
    fs.mkdirSync(made, { recursive: true })
    fs.copyFileSync(RUNTIME, saved)
    const build = (name, body) => {
      const out = join(made, `${name}.exe`)
      L.ps(`Add-Type -TypeDefinition 'public class P { public static int Main() { ${body} } }' -OutputAssembly '${out}' -OutputType ConsoleApplication`)
      return out
    }
    const bad = {
      missing: null,
      truncated: () => fs.writeFileSync(RUNTIME, fs.readFileSync(saved).subarray(0, 9_000_000)),
      'not a program': () => fs.writeFileSync(RUNTIME, 'not a program'),
      'exits at once': () => fs.copyFileSync(build('exits', 'return 3;'), RUNTIME),
      hangs: () => fs.copyFileSync(build('hangs', 'System.Threading.Thread.Sleep(600000); return 0;'), RUNTIME)
    }
    for (const [name, damage] of Object.entries(bad)) {
      const o = new Orca(newProfile('bun'))
      try {
        fs.rmSync(RUNTIME, { force: true })
        damage?.()
        await o.open()
        await check(`runtime ${name}: a terminal works on Node`, async () => {
          const t0 = Date.now()
          await o.create(undefined, 120000)
          return { promptMs: Date.now() - t0, sinceLaunchMs: Date.now() - o.openedAt, daemon: expectKind(o, 'node').kind }
        })
        say(name, 'marker', j(marker(o)), j(daemonLines(o), 2500))
        if (name === 'missing') {
          await sleep(90000)
          const f = join(o.ud, 'runtime', 'bun-aot', '1.4.324', 'orca-runtime.exe')
          say('missing: downloaded replacement', j(fs.existsSync(f) ? { ...L.signature(f), sha256: L.sha(f) } : 'none after 90 s'))
        }
        kill(o.daemon().pid, true)
        await o.quit()
        o.log = ''
        await o.open()
        await check(`runtime ${name}: the next start`, async () => {
          const t0 = Date.now()
          await o.create(undefined, 120000)
          const d = o.daemon()
          const r = { promptMs: Date.now() - t0, sinceLaunchMs: Date.now() - o.openedAt, kind: d.kind, exe: d.exe }
          need(d.kind === 'node', j({ ...r, signature: L.signature(d.exe) }))
          return r
        })
        await o.quit()
      } catch (e) {
        await check(`runtime ${name} ran to its end`, () => {
          throw e
        })
        say('app log', j(daemonLines(o), 3000))
      } finally {
        o.destroy()
        await sleep(1500)
        fs.copyFileSync(saved, RUNTIME)
      }
    }
    const o = new Orca(newProfile('bun'))
    try {
      await o.open()
      await o.create()
      const d = expectKind(o, 'bun')
      kill(d.pid, true)
      await o.quit()
      await until('copy is free', () => {
        const b = fs.readFileSync(d.exe)
        b.fill(0, 5_000_000, 5_100_000)
        fs.writeFileSync(d.exe, b)
        return true
      })
      await o.open()
      await check('a damaged copy is replaced, not run', async () => {
        await o.create()
        const x = expectKind(o, 'bun')
        need(L.sha(x.exe) === L.sha(RUNTIME), 'still damaged')
        return x.exe
      })
      await o.quit()
    } catch (e) {
      await check('damaged copy ran to its end', () => {
        throw e
      })
    } finally {
      o.destroy()
    }
  },
  async uninstall() {
    for (const arm of ARMS) {
      ensureNew()
      const o = new Orca(newProfile(arm))
      await o.open()
      await o.create()
      const d = o.daemon()
      const mine = o.family().map((p) => [p.name, p.pid])
      await o.quit()
      spawnSync(join(APP, 'Uninstall Orca.exe'), ['/S', `_?=${APP}`], { timeout: 180000 })
      await sleep(5000)
      const root = join(process.env.LOCALAPPDATA, 'Orca', 'daemon-host-profiles')
      const left = fs.existsSync(root) ? fs.readdirSync(root, { recursive: true }).filter((f) => /\.exe$/i.test(f)) : []
      await check(`${arm} uninstall leaves no daemon and no copy behind`, () => {
        const still = mine.filter(([, pid]) => alive(pid))
        need(!still.length && !left.length, j({ still, left }))
        return { ended: mine.length }
      })
      o.destroy()
      await sleep(1500)
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
      fs.rmSync(APP, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
    }
  },
  async start() {
    ensureNew()
    const N = Number(process.env.STARTS ?? 8),
      out = {}
    const add = (k, v) => (out[k] ??= []).push(v)
    const once = async (o, k) => {
      await o.open()
      const t = await o.create()
      const d = o.daemon()
      need(d.kind === k.split(' ')[0], j(d))
      add(`${k}: daemon start to ready ms`, d.readyMs)
      add(`${k}: app launch to first prompt ms`, Date.now() - o.openedAt)
      add(`${k}: open a terminal ms`, t.promptMs)
      add(`${k}: open a second terminal ms`, (await o.create()).promptMs)
      kill(d.pid, true)
      await o.quit()
      o.destroy()
      await sleep(1500)
    }
    for (let i = 0; i < N; i++) {
      for (const arm of i % 2 ? ARMS.toReversed() : ARMS) {
        const o = new Orca(newProfile(arm))
        await check(`${arm} round ${i}`, async () => {
          await once(o, `${arm} new profile`)
          await once(o, `${arm} again`)
        })
        o.destroy()
        if (i === 0) {
          say('very first on this machine', arm, j(out, 3000))
        }
      }
    }
    for (const [k, v] of Object.entries(out).toSorted()) {
      say('NUM', k, j(stat(v)), j(v))
    }
  },
  async typing() {
    ensureNew()
    const N = Number(process.env.KEYS ?? 300),
      out = {}
    for (let round = 0; round < 2; round++) {
      for (const arm of round ? ARMS.toReversed() : ARMS) {
        const o = new Orca(newProfile(arm))
        try {
          await o.open()
          for (const shell of ['cmd.exe', 'powershell.exe']) {
            for (const busy of [false, true]) {
              const t = await o.create(shell)
              expectKind(o, arm)
              let noisy
              if (busy) {
                noisy = await o.create('cmd.exe')
                await noisy.send(`for /l %i in (1,1,1000) do @type ${FLOOD}`)
                await sleep(1500)
              }
              let got = 0
              const s = o.stream('terminal.subscribe', { terminal: t.handle, client: { id: 'lab', type: 'desktop' } }, (x) => {
                if (x.result?.type === 'data' && x.result.chunk.includes('q')) {
                  got = performance.now()
                }
              })
              s.done.catch(() => {})
              await sleep(1200)
              const key = `${arm} ${shell}${busy ? ' beside a flood' : ''}: key to echo ms`
              let lost = 0
              for (let i = 0; i < N / 2; i++) {
                got = 0
                const t0 = performance.now()
                await t.send('q', false)
                await until('echo', () => got, 3000, 1).then(
                  () => (out[key] ??= []).push(Math.round((got - t0) * 10) / 10),
                  () => lost++
                )
                await sleep(15)
                if (i % 50 === 49) {
                  await t.send('\x1b', false)
                  await sleep(150)
                }
              }
              if (lost) {
                say('LOST', key, lost)
              }
              s.stop()
              if (noisy) {
                await noisy.close()
              }
              await t.close()
            }
          }
          await o.quit()
        } catch (e) {
          await check(`${arm} typing`, () => {
            throw e
          })
        } finally {
          o.destroy()
          await sleep(1500)
        }
      }
    }
    for (const [k, v] of Object.entries(out).toSorted()) {
      say('NUM', k, j(stat(v)))
    }
    await check('typing was measured', () => need(Object.keys(out).length === 8, j(Object.keys(out))))
  },
  async memory() {
    ensureNew()
    const out = {}
    const MB = (n) => Math.round((n / 1048576) * 10) / 10
    for (let round = 0; round < 3; round++) {
      for (const arm of round % 2 ? ARMS.toReversed() : ARMS) {
        const o = new Orca(newProfile(arm))
        try {
          await o.open()
          const take = (when) => {
            const all = procs(),
              d = expectKind(o, arm),
              own = o.family(all),
              me = own[0]
            const shells = own.filter((p) => /^(powershell|cmd|bash)/i.test(p.name))
            const rest = own.filter((p) => p !== me && !shells.includes(p))
            const add = (k, v) => (out[`${arm} ${when}: ${k}`] ??= []).push(v)
            add('daemon private MB', MB(me.priv))
            add('daemon working set MB', MB(me.ws))
            add('daemon and its helpers private MB', MB([me, ...rest].reduce((s, p) => s + Number(p.priv), 0)))
            add('daemon and its helpers working set MB', MB([me, ...rest].reduce((s, p) => s + Number(p.ws), 0)))
            say(arm, when, rest.map((p) => p.name).join(' '))
          }
          await o.create()
          await sleep(45000)
          take('1 idle terminal')
          const ts = await Promise.all(Array.from({ length: 10 }, (_, i) => o.create(SHELLS[i % 3], 90000)))
          await sleep(20000)
          take('11 idle terminals')
          for (let i = 0; i < 3; i++) {
            await Promise.all(ts.map((t) => t.send(flood[t.shell])))
            await sleep(500)
            await Promise.all(ts.map((t) => t.answers(180000)))
          }
          await sleep(60000)
          take('after 300 MB of output')
          await o.quit()
        } catch (e) {
          await check(`${arm} memory round ${round}`, () => {
            throw e
          })
        } finally {
          o.destroy()
          await sleep(1500)
        }
      }
    }
    for (const [k, v] of Object.entries(out).toSorted()) {
      say('NUM', k, j(stat(v)), j(v))
    }
    await check('memory was measured', () => need(Object.keys(out).length === 24, String(Object.keys(out).length)))
  },
  async freeze() {
    ensureNew()
    const N = Number(process.env.FLOODS ?? 100),
      r = { node: { runs: 0, frozen: 0, ms: [] }, bun: { runs: 0, frozen: 0, ms: [] } }
    for (let round = 0; round < 4; round++) {
      for (const arm of round % 2 ? ARMS.toReversed() : ARMS) {
        const o = new Orca(newProfile(arm))
        try {
          await o.open()
          let ts = await Promise.all(SHELLS.map((s) => o.create(s)))
          for (let i = 0; i < N / 4; i++) {
            const k = i % 3,
              t = ts[k],
              t0 = Date.now()
            await t.send(flood[t.shell])
            // The end of the output itself is not the test: first wait until it stops growing.
            let last = '',
              same = 0
            while (same < 4 && Date.now() - t0 < 120000) {
              const now = await t.text()
              same = now === last ? same + 1 : 0
              last = now
              await sleep(250)
            }
            r[arm].runs++
            const ok = await t.answers(30000).catch(() => null)
            if (ok === null) {
              r[arm].frozen++
              const later = await t.answers(60000).catch(() => 'never')
              say('FROZEN', arm, t.shell, `run ${i}`, 'later:', later, j(last.slice(-200)))
              ts[k] = await o.create(t.shell)
            } else {
              r[arm].ms.push(ok)
            }
          }
          expectKind(o, arm)
          await o.quit()
        } catch (e) {
          await check(`${arm} freeze round ${round}`, () => {
            throw e
          })
        } finally {
          o.destroy()
          await sleep(1500)
        }
      }
    }
    for (const arm of ARMS) {
      say('FREEZE', arm, j({ runs: r[arm].runs, frozen: r[arm].frozen, answerMs: stat(r[arm].ms) }))
    }
  },
  async wsl() {
    ensureNew()
    await both(async (arm, o) => {
      await o.open()
      const t = await check(`${arm} wsl.exe shell opens and answers`, async () => {
        cases.w = await o.create('wsl.exe', 120000)
        return cases.w.promptMs
      })
      if (t) {
        await check(`${arm} wsl.exe Ctrl+C`, async () => {
          await cases.w.send('sleep 300')
          await sleep(1500)
          await cases.w.send('\x03', false)
          return cases.w.answers(10000)
        })
        await check(`${arm} wsl.exe same shell after quit and reopen`, async () => {
          await o.quit()
          await o.open()
          cases.w = await o.find(cases.w)
          return expectKind(o, arm).kind
        })
      }
      await o.quit()
    })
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
const ours = shown.filter((e) => e.visible && e.w > 0 && e.h > 0 && /orca-runtime|orca-terminal-host|daemon/i.test(e.chain))
const other = shown.filter((e) => !ours.includes(e))
say('WINDOWS all', shown.length, j(Object.entries(Object.groupBy(other, (e) => `${e.class}|${e.chain.replace(/:\d+/g, '')}|${e.visible}|${e.x < -9000}`)).map(([k, v]) => [k, v.length]), 5000))
const consoles = shown.filter((e) => /ConsoleWindowClass|CASCADIA/.test(e.class))
await check('no window from a daemon or its children', () => {
  need(ours.length === 0, j(ours.slice(0, 8), 3500))
  return { shown: shown.length }
})
await check('no console window at all', () => need(consoles.length === 0, j(consoles.slice(0, 8), 3500)))
w.end()
say(`RESULT ${names.join('-')} good=${L.tally.good} bad=${L.tally.bad}`)
await sleep(1000)
process.exit(L.tally.bad ? 1 : 0)
