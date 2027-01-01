// The packaged app has only the copy scripts/prepack.js makes in vendor/. A checkout
// without that copy, as the tests may run in, reads the repo's src/.
const fs = require('fs')
const path = require('path')

const vendored = path.join(__dirname, '..', 'vendor', 'src', 'i18n.js')

module.exports = require(fs.existsSync(vendored) ? vendored : '../../src/i18n')
