// A link opened while the app runs must not make expo-router navigate: the
// join, coparent and +not-found routes all replace to / after a delay, and
// that remount reloads the WebView and drops any call the page was waiting
// on. The shell's own Linking listener handles warm links instead.
// Plain values only.

const fs = require('node:fs')
const path = require('node:path')
const { routeForSystemLink, isInviteLink } = require('../src/shell/systemLink')

const JOIN = 'pear://pearguard/join?t=abc'
const COPARENT = 'pear://pearguard/coparent?t=abc'

test('a warm link does not navigate', () => {
  expect(routeForSystemLink(JOIN, false)).toBe(null)
  expect(routeForSystemLink(COPARENT, false)).toBe(null)
  expect(routeForSystemLink('pear://pearguard/other', false)).toBe(null)
})

test('a cold link is left as it is', () => {
  expect(routeForSystemLink(JOIN, true)).toBe(JOIN)
  expect(routeForSystemLink(COPARENT, true)).toBe(COPARENT)
})

test('expo-router picks the rule up from app/+native-intent.tsx', () => {
  const file = path.join(__dirname, '../app/+native-intent.tsx')
  expect(fs.existsSync(file)).toBe(true)
  const src = fs.readFileSync(file, 'utf8')
  expect(/export function redirectSystemPath[^\n]*\n[^\n]*routeForSystemLink\(path, initial\)/.test(src)).toBe(true)
})

test('the shell listener takes every link kind in the intent filters', () => {
  const app = JSON.parse(fs.readFileSync(path.join(__dirname, '../app.json'), 'utf8'))
  const prefixes = app.expo.android.intentFilters
    .flatMap((f) => f.data)
    .map((d) => `${d.scheme}://${d.host}${d.pathPrefix}`)
  expect(prefixes.length > 0).toBe(true)
  for (const prefix of prefixes) {
    expect(isInviteLink(prefix + '?t=abc')).toBe(true)
  }
})

test('join and coparent links are invites, others are not', () => {
  expect(isInviteLink(JOIN)).toBe(true)
  expect(isInviteLink('pear://pearguard/join/abc')).toBe(true)
  expect(isInviteLink(COPARENT)).toBe(true)
  expect(isInviteLink('pear://pearguard/alerts?c=1')).toBe(false)
  expect(isInviteLink('pear://pearpetal/join?t=abc')).toBe(false)
  expect(isInviteLink('')).toBe(false)
  expect(isInviteLink(null)).toBe(false)
})

test('the module-level Linking listener routes links through isInviteLink', () => {
  const src = fs.readFileSync(path.join(__dirname, '../app/index.tsx'), 'utf8')
  const m = src.match(/\nLinking\.addEventListener\('url', \(\{ url \}\) => \{\n([^\n]*)\n/)
  expect(m !== null).toBe(true)
  expect(/if \(isInviteLink\(url\)\)/.test(m[1])).toBe(true)
})
