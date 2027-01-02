// The desktop child window may send the commands its screens use and nothing else.
const fs = require('fs')
const path = require('path')
const CHILD_METHODS = require('../desktop/src/main/child-methods')

const UI = path.join(__dirname, '../src/ui')

// Every file the child's screens are made of, starting at main.jsx.
function childFiles (file = path.join(UI, 'main.jsx'), seen = new Set()) {
  if (seen.has(file)) return seen
  seen.add(file)
  for (const [, rel] of fs.readFileSync(file, 'utf8').matchAll(/from '(\.[^']+\.jsx?)'/g)) {
    if (!rel.endsWith('ParentApp.jsx')) childFiles(path.resolve(path.dirname(file), rel), seen)
  }
  return seen
}

test('the list is what the child screens send', () => {
  const sent = new Set(['acceptInvite', 'child-invite:generate']) // sent as callBare(method, ...)
  for (const file of childFiles()) {
    for (const [, method] of fs.readFileSync(file, 'utf8').matchAll(/callBare\(\s*'([^']+)'/g)) sent.add(method)
  }
  expect([...CHILD_METHODS].sort()).toEqual([...sent].sort())
})

test('it has nothing that switches the device or sets a PIN or rules', () => {
  for (const method of ['setMode', 'identity:setMode', 'pin:set', 'policy:update', 'child:unpair', 'parent:remove', 'pin:grant']) {
    expect(CHILD_METHODS.has(method)).toBe(false)
  }
})
