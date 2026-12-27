// LAB ONLY. Where the time to the first terminal goes, from marks inside the built app and daemon.
import * as fs from 'node:fs'
import { join } from 'node:path'
import * as L from './lib.mjs'
const { say, check, need, sleep, j, Orca, newProfile, stat, LAB, kill, RUNTIME } = L
const ARMS = ['node', 'bun', 'bun without the copy check']
const N = 12
const r = L.install(process.env.SETUP_FIX)
need(r.exit === 0, j(r))
say('installed', j(r), 'runtime bytes', fs.statSync(RUNTIME).size)
const out = {}
const add = (k, v) => (out[k] ??= []).push(Math.round(v))
const start = async (o, k) => {
  const marks = join(LAB, 'marks.jsonl')
  fs.rmSync(marks, { force: true })
  process.env.ORCA_LAB_MARKS = marks
  await o.open()
  await sleep(4000) // The window has settled, so the app's own start does not blur the terminal's.
  const asked = Date.now()
  const t = await o.create()
  const done = asked + t.promptMs
  const kind = o.daemon().kind
  need(k.startsWith(kind), `${k} ran on ${kind}`)
  const all = fs.readFileSync(marks, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).toSorted((a, b) => a.at - b.at)
  add(`${k} | total: asked to prompt`, t.promptMs)
  let last = asked
  for (const m of all) {
    if (m.at < asked - 50) {
      add(`${k} | before the terminal was asked for: ${m.name}, ms before`, asked - m.at)
      continue
    }
    add(`${k} | ${m.name}, step`, m.at - last)
    add(`${k} | ${m.name}, since asked`, m.at - asked)
    last = m.at
  }
  add(`${k} | prompt visible, step`, done - last)
  if (!out[`shown ${k}`]) {
    out[`shown ${k}`] = [1]
    say('SEQUENCE', k, j(all.map((m) => [m.name, Math.round(m.at - asked), m.pid]), 4000))
  }
  kill(o.daemon().pid, true)
  await o.quit()
  await sleep(1500)
}
for (let i = 0; i < N; i++) {
  for (const arm of i % 2 ? ARMS.toReversed() : ARMS) {
    const kind = arm === 'node' ? 'node' : 'bun'
    const o = new Orca(newProfile(kind))
    await check(`${arm} round ${i}`, async () => {
      delete process.env.ORCA_LAB_SKIP
      if (i < 6 && arm !== ARMS[2]) {
        await start(o, `${arm}, new profile`)
      } else {
        process.env.ORCA_LAB_MARKS = join(LAB, 'unused.jsonl')
        await o.open()
        await o.create()
        kill(o.daemon().pid, true)
        await o.quit()
      }
      if (arm === ARMS[2]) {
        process.env.ORCA_LAB_SKIP = 'copy'
      }
      await start(o, `${arm}, again`)
    })
    o.destroy()
    await sleep(1000)
  }
}
for (const [k, v] of Object.entries(out).toSorted()) {
  if (!k.startsWith('shown')) {
    say('NUM', k, j(stat(v)))
  }
}
say(`RESULT timing good=${L.tally.good} bad=${L.tally.bad}`)
process.exit(L.tally.bad ? 1 : 0)
