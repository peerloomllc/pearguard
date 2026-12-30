// The commands the child screens send. The window may send nothing else
// (tests/desktop-window.test.js compares this list with the screens).
module.exports = new Set([
  'acceptInvite', 'avatar:pickPhoto', 'child-invite:generate', 'child:homeData', 'children:list',
  'haptic:tap', 'identity:getMode', 'identity:getName', 'identity:setAvatar', 'identity:setName',
  'invite:check', 'leave:cancel', 'leave:request', 'leave:status', 'pref:get', 'pref:set',
  'qr:scan', 'requests:clear', 'requests:list', 'screentime:status', 'settings:getTheme',
  'settings:setTheme', 'share:text', 'time:request',
])
