// iOS sync tasks that wake the sleeping app (src/shell/bgSyncWake.js).
const { createBgSyncWake } = require('../src/shell/bgSyncWake')

function setup ({ ready = true, active = false } = {}) {
  const log = []
  const state = { ready, active }
  const wake = createBgSyncWake({ isReady: () => state.ready, isActive: () => state.active, resume: () => log.push('resume'), suspend: () => log.push('suspend'), sync: () => log.push('sync'), complete: (ok) => log.push('done ' + ok) })
  return { wake, log, state }
}

test('a sync task wakes the sleeping app, syncs and lets it sleep again', () => {
  const { wake, log } = setup()
  wake.onTask()
  expect(log.join()).toBe('resume,sync')
  wake.finish(true)
  wake.finish(true)
  expect(log.join()).toBe('resume,sync,suspend,done true')
})

test('goes back to sleep when nobody answers in time, once', () => {
  const { wake, log } = setup()
  wake.onTask()
  wake.onTask()
  wake.onLimit()
  wake.onLimit()
  expect(log.join()).toBe('resume,sync,suspend,done false')
  expect(wake.running()).toBe(false)
})

test('opened meanwhile: it stays awake', () => {
  const { wake, log, state } = setup()
  wake.onTask()
  state.active = true
  wake.finish(true)
  expect(log.join()).toBe('resume,sync,done true')
})

test('a cold start is left to checkPendingBGSync', () => {
  const { wake, log } = setup({ ready: false })
  wake.onTask()
  expect(log.join()).toBe('')
  expect(wake.running()).toBe(false)
})
