// Is this file a PearGuard update that PeerLoom signed, and newer than this version?
//
// Next to every desktop file a release carries `<name>.sha256` (its checksum) and
// `<name>.sha256.sig` (our Ed25519 signature over that checksum file). The key that signs
// is not in any repo or build. The public half is below. The signed text carries the file
// name, and with it the version.
//
// Its own file, with nothing but Node's modules, because two places run it: updater.js
// and, as root, build/updater-helper.sh. From a shell:
//
//   node update-verify.js <file>     exits 0 when <file> may be installed, 1 when not

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const SIGNING_KEY = 'MCowBQYDK2VwAyEA5zi+H7/urjWacBp9CSJCxa1urBXJbFLxtye771zJ+7Q='
const NAME = /^pearguard-v(\d+\.\d+\.\d+)\.(exe|AppImage|deb|rpm)$/

// 1.0.10 is newer than 1.0.9, and anything is newer than an unknown version.
function isNewer (a, b) {
  if (!b) return true
  const [x, y] = [a, b].map((v) => String(v).split('.').map(Number))
  const i = [0, 1, 2].find((n) => x[n] !== y[n])
  return i !== undefined && x[i] > y[i]
}

// The digest of `name` from its `<hex>  <filename>` sidecar, once the signature over that
// text is good (base64 Ed25519).
function signedDigest ({ name, sidecar, signature, signingKey = SIGNING_KEY }) {
  const key = crypto.createPublicKey({ key: Buffer.from(signingKey, 'base64'), format: 'der', type: 'spki' })
  if (!crypto.verify(null, Buffer.from(sidecar), key, Buffer.from(signature, 'base64'))) {
    throw new Error(`the checksum of ${name} is not signed by PeerLoom`)
  }
  const m = sidecar.match(/^([0-9a-f]{64})  (.+)\n?$/)
  if (!m || m[2] !== name) throw new Error(`the signed checksum is not for ${name}`)
  return m[1]
}

function sha256File (file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    fs.createReadStream(file).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex')))
  })
}

// Checks `file` against the two sidecars beside it. Throws when it must not be installed.
async function verifyUpdate (file, { installed, signingKey } = {}) {
  const name = path.basename(file)
  const version = (name.match(NAME) || [])[1]
  if (!version) throw new Error(`${name} is not a PearGuard update`)
  const expected = signedDigest({
    name,
    sidecar: fs.readFileSync(file + '.sha256', 'utf8'),
    signature: fs.readFileSync(file + '.sha256.sig', 'utf8'),
    signingKey,
  })
  if (await sha256File(file) !== expected) throw new Error(`${name} does not match its signed checksum`)
  if (!isNewer(version, installed)) throw new Error(`${version} is not newer than ${installed}`)
  return version
}

module.exports = { isNewer, signedDigest, verifyUpdate }

if (require.main === module) {
  verifyUpdate(process.argv[2] || '', { installed: require('../../package.json').version }).then(
    (version) => console.log(version),
    (e) => { console.error(e.message); process.exitCode = 1 }
  )
}
