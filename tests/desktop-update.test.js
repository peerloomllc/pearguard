// An update is installed only when PeerLoom signed it and it is newer.
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { isNewer, verifyUpdate } = require('../desktop/src/main/update-verify')

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
const signingKey = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')

let dir
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-update-')) })
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

// What a release puts next to a file.
function release (name, { key = privateKey, body = 'the update', names = name } = {}) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, body)
  const sidecar = crypto.createHash('sha256').update(body).digest('hex') + '  ' + names + '\n'
  fs.writeFileSync(file + '.sha256', sidecar)
  fs.writeFileSync(file + '.sha256.sig', crypto.sign(null, Buffer.from(sidecar), key).toString('base64'))
  return file
}
const check = (file, installed = '1.0.35') => verifyUpdate(file, { installed, signingKey })

test('a signed newer file passes, for every kind of download', async () => {
  for (const ext of ['exe', 'AppImage', 'deb', 'rpm']) {
    await expect(check(release('pearguard-v1.0.36.' + ext))).resolves.toBe('1.0.36')
  }
})

test('a changed file is refused', async () => {
  const file = release('pearguard-v1.0.36.deb')
  fs.appendFileSync(file, 'x')
  await expect(check(file)).rejects.toThrow('does not match its signed checksum')
})

test('a changed checksum, a foreign signature and a missing one are refused', async () => {
  const file = release('pearguard-v1.0.36.deb')
  fs.writeFileSync(file, 'other')
  fs.writeFileSync(file + '.sha256', crypto.createHash('sha256').update('other').digest('hex') + '  pearguard-v1.0.36.deb\n')
  await expect(check(file)).rejects.toThrow('not signed by PeerLoom')
  const foreign = release('pearguard-v1.0.36.rpm', { key: crypto.generateKeyPairSync('ed25519').privateKey })
  await expect(check(foreign)).rejects.toThrow('not signed by PeerLoom')
  const missing = release('pearguard-v1.0.36.exe')
  fs.rmSync(missing + '.sha256.sig')
  await expect(check(missing)).rejects.toThrow()
})

test('a signed file under another name, an old one and another app are refused', async () => {
  await expect(check(release('pearguard-v1.0.36.deb', { names: 'pearguard-v1.0.30.deb' }))).rejects.toThrow('is not for')
  await expect(check(release('pearguard-v1.0.35.deb'))).rejects.toThrow('not newer')
  await expect(check(release('pearguard-v1.0.34.deb'))).rejects.toThrow('not newer')
  await expect(check(release('peartune-v1.0.36.deb'))).rejects.toThrow('not a PearGuard update')
})

test('our own key is the default', async () => {
  await expect(verifyUpdate(release('pearguard-v1.0.36.deb'), { installed: '1.0.35' })).rejects.toThrow('not signed by PeerLoom')
})

test('versions compare by number', () => {
  expect(isNewer('1.0.10', '1.0.9')).toBe(true)
  expect(isNewer('1.0.9', '1.0.10')).toBe(false)
  expect(isNewer('1.0.9', '1.0.9')).toBe(false)
  expect(isNewer('1.1.0', '1.0.99')).toBe(true)
  expect(isNewer('1.0.35', undefined)).toBe(true)
})
