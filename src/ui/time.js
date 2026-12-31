// Times follow the phone's own setting, 9:00 PM or 21:00. The shell sets window.__pear24h.
const parts = { hour: 'numeric', minute: '2-digit' };
const cycle = () => (window.__pear24h === undefined ? {} : { hourCycle: window.__pear24h ? 'h23' : 'h12' });

export const clock = (when) => new Date(when).toLocaleTimeString([], { ...parts, ...cycle() });

// '21:00' as rules store it.
export function clockOf(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  return isNaN(h) || isNaN(m) ? hhmm : clock(new Date(2000, 0, 1, h, m));
}

export const dayAndClock = (when) => new Date(when).toLocaleString([], { weekday: 'long', ...parts, ...cycle() });

export const dateAndClock = (when) => new Date(when).toLocaleString([], { day: 'numeric', month: 'numeric', year: 'numeric', ...parts, ...cycle() });
