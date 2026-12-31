import React from 'react';
import { createRoot } from 'react-dom/client';
import { injectFonts } from './fonts.js';
import App from './App.jsx';
import { installFixtures } from './screenshot-fixtures.js';

injectFonts();

// Pending IPC calls: id → { resolve, reject, timer }
const pending = {};
let nextId = 1;
// Reject a call whose reply never arrives (worklet died, RN dropped the response)
// so a spinner cannot hang forever. Matches the RN shell's own IPC timeout.
const CALL_TIMEOUT_MS = 30000;
// These wait for a person, who may take as long as they like.
const NO_TIMEOUT = new Set(['qr:scan', 'avatar:pickPhoto', 'file:pick', 'file:save']);

// Called by RN shell when bare responds to a request
window.__pearResponse = function (id, result, error) {
  const p = pending[id];
  if (!p) return;
  clearTimeout(p.timer);
  delete pending[id];
  if (error) p.reject(new Error(error));
  else p.resolve(result);
};

// Event listeners registered by components
const eventListeners = {};

// Navigation events that may fire before Dashboard has mounted. Buffer the last
// occurrence so it can be replayed the moment a handler registers.
const BUFFERED_EVENTS = new Set(['navigate:child:alerts', 'navigate:child:requests']);
const bufferedEvents = {};

// Highest event seq this WebView context has applied. Resets to 0 on a page
// reload — which is exactly what we want: the RN shell replays its recent-event
// buffer on every load, and a fresh context should re-apply the whole retained
// window. Within one context the guard drops any seq already applied, so replay
// is idempotent. Legacy/direct callers (navigation, block:occurred) omit seq and
// are always delivered.
let __lastEventSeq = 0;

// Called by RN shell to push bare→UI events
window.__pearEvent = function (eventName, data, seq) {
  if (typeof seq === 'number') {
    if (seq <= __lastEventSeq) return;
    __lastEventSeq = seq;
  }
  const handlers = eventListeners[eventName];
  if (handlers && handlers.length > 0) {
    handlers.forEach((fn) => fn(data));
  } else if (BUFFERED_EVENTS.has(eventName)) {
    // No handler registered yet — buffer so the next subscriber gets it
    bufferedEvents[eventName] = data;
  }
};

// Subscribe to a bare event; returns an unsubscribe function
window.onBareEvent = function (eventName, handler) {
  if (!eventListeners[eventName]) eventListeners[eventName] = [];
  eventListeners[eventName].push(handler);
  // Replay any buffered navigation event immediately (via microtask so the
  // component finishes mounting before the handler runs)
  if (BUFFERED_EVENTS.has(eventName) && bufferedEvents[eventName] !== undefined) {
    const data = bufferedEvents[eventName];
    delete bufferedEvents[eventName];
    Promise.resolve().then(() => handler(data));
  }
  return function () {
    eventListeners[eventName] = eventListeners[eventName].filter((h) => h !== handler);
  };
};

// Send a request to the bare worklet; returns a Promise
window.callBare = function (method, args) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = !NO_TIMEOUT.has(method) && setTimeout(function () {
      if (pending[id]) {
        delete pending[id];
        reject(new Error('callBare timed out: ' + method));
      }
    }, CALL_TIMEOUT_MS);
    pending[id] = { resolve, reject, timer };
    window.ReactNativeWebView.postMessage(JSON.stringify({ id, method, args: args || {} }));
  });
};

// Back handler stack — deepest view registers last, gets first crack.
// Each handler returns true if it consumed the back gesture.
const backHandlers = [];

window.__registerBackHandler = function (handler) {
  backHandlers.push(handler);
};

window.__unregisterBackHandler = function (handler) {
  const idx = backHandlers.indexOf(handler);
  if (idx !== -1) backHandlers.splice(idx, 1);
};

// Called by RN shell via injectJavaScript when Android back gesture fires.
// Walks the handler stack top-down (deepest first). Posts 'back:result'
// so RN knows whether the WebView consumed the gesture.
window.__pearBack = function () {
  for (let i = backHandlers.length - 1; i >= 0; i--) {
    if (backHandlers[i]()) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ method: 'back:result', args: { handled: true } }));
      return;
    }
  }
  window.ReactNativeWebView.postMessage(JSON.stringify({ method: 'back:result', args: { handled: false } }));
};

// Screenshot mode: if a scene was injected by the RN shell before this bundle
// ran, swap window.callBare / onBareEvent for canned fixtures before mounting.
const _screenshotScene = window.__PEARGUARD_SCREENSHOT_SCENE;
if (_screenshotScene) {
  installFixtures(_screenshotScene);
}

// Mount React app
const root = createRoot(document.getElementById('root'));
window.__pearRedraw = () => root.render(<App />);
window.__pearRedraw();
