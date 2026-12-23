package com.pearguard;

import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.os.PowerManager;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Shared guard for reconstructing "today" foreground time from raw UsageEvents.
 *
 * Every event-replay usage query (both the reporting path in UsageStatsModule
 * and the enforcement path in AppBlockerModule) ends the same way: for any
 * session it still considers "open" it adds `now - sessionStart`. That step is
 * only correct for the app that is *actually* on screen right now. Two failure
 * modes produced hours of phantom usage:
 *
 *   1. A never-closed session. Only one app can be foreground at a time, so if
 *      several packages are still in the open set, all but the most-recently
 *      resumed one never received their close event (some OEM streams drop the
 *      per-app PAUSE). Extending those stale sessions to `now` invented time.
 *
 *   2. Screen-off background audio. A media app (Spotify) resumes, then the
 *      screen turns off without a recognised SCREEN_NON_INTERACTIVE/PAUSE
 *      boundary. The session stays open and accrues the whole locked stretch,
 *      even though Android's own aggregate (getTotalTimeInForeground) correctly
 *      reports ~0 because screen-off audio is not foreground.
 *
 * The gate below lets an open session accrue live time only when the device is
 * interactive AND the package is the current foreground app. Everything else
 * stops at its last observed boundary instead of running to `now`.
 */
final class UsageSessionUtil {

    private UsageSessionUtil() {}

    /**
     * True when the screen is currently on/interactive. Fails open (true) if the
     * PowerManager can't be reached — the foreground-match check is the primary
     * protection, so a missing PowerManager can at worst let a single live
     * session through, never the multi-app inflation.
     */
    static boolean isScreenInteractive(Context ctx) {
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm == null) return true;
            return pm.isInteractive();
        } catch (Exception e) {
            return true;
        }
    }

    /**
     * Decide whether a still-open session for `pkg` may add `now - start`.
     *
     * @param screenInteractive result of {@link #isScreenInteractive} (hoisted so
     *                          callers query PowerManager once per scan)
     * @param pkg               the package whose open session is being closed out
     * @param currentForeground the package of the last foreground/resume event
     *                          seen in the scan, i.e. the app actually on top
     */
    static boolean shouldAccrueOpenSession(boolean screenInteractive, String pkg, String currentForeground) {
        if (!screenInteractive) return false;
        if (pkg == null || currentForeground == null) return false;
        return pkg.equals(currentForeground) || AppBlockerModule.getFloatingPackages().contains(pkg);
    }

    // A normal switch away also logs a pause and then a stop, up to about 10 s apart.
    static final long MIN_FLOATING_MS = 10_000;

    static final class Event {
        final String pkg;
        final String cls;
        final int type;
        final long time;
        final boolean floating; // added by addFloatingTime, not a real switch to the app

        Event(String pkg, String cls, int type, long time, boolean floating) {
            this.pkg = pkg;
            this.cls = cls;
            this.type = type;
            this.time = time;
            this.floating = floating;
        }
    }

    /** Usage events from start to now, with the time apps spent in a floating window added. */
    static List<Event> queryEvents(UsageStatsManager usm, long start, long now) {
        List<Event> list = new ArrayList<>();
        UsageEvents events = usm.queryEvents(start, now);
        if (events == null) return list;
        UsageEvents.Event e = new UsageEvents.Event();
        while (events.getNextEvent(e)) {
            list.add(new Event(e.getPackageName(), e.getClassName(), e.getEventType(), e.getTimeStamp(), false));
        }
        return addFloatingTime(list, AppBlockerModule.getFloatingPackages(), now);
    }

    /**
     * Android pauses an app when it goes into picture-in-picture and stops it only
     * when the floating window closes. Adds a resume and a pause around that gap, so
     * the counters see it as use. A gap that has not ended counts only while the
     * window is on screen now (floatingNow), so a missing stop cannot add idle hours.
     */
    static List<Event> addFloatingTime(List<Event> events, Set<String> floatingNow, long now) {
        List<Event> added = new ArrayList<>();
        Map<String, Event> paused = new HashMap<>();
        for (Event e : events) {
            if (e.type == UsageEvents.Event.ACTIVITY_RESUMED) {
                Event p = paused.remove(e.pkg);
                if (p != null) addGap(added, p, e.time);
            } else if (e.type == UsageEvents.Event.ACTIVITY_PAUSED) {
                paused.put(e.pkg, e);
            } else if (e.type == UsageEvents.Event.ACTIVITY_STOPPED) {
                Event p = paused.get(e.pkg);
                if (p != null && p.cls != null && p.cls.equals(e.cls)) {
                    paused.remove(e.pkg);
                    addGap(added, p, e.time);
                }
            } else if (e.type == UsageEvents.Event.SCREEN_NON_INTERACTIVE
                    || e.type == UsageEvents.Event.KEYGUARD_SHOWN
                    || e.type == UsageEvents.Event.DEVICE_SHUTDOWN) {
                for (Event p : paused.values()) addGap(added, p, e.time);
                paused.clear();
            }
        }
        for (Event p : paused.values()) {
            if (floatingNow.contains(p.pkg)) addGap(added, p, now);
        }
        if (added.isEmpty()) return events;
        List<Event> all = new ArrayList<>(events);
        all.addAll(added);
        Collections.sort(all, (a, b) -> Long.compare(a.time, b.time));
        return all;
    }

    private static void addGap(List<Event> out, Event paused, long end) {
        if (end - paused.time < MIN_FLOATING_MS) return;
        out.add(new Event(paused.pkg, paused.cls, UsageEvents.Event.ACTIVITY_RESUMED, paused.time, true));
        out.add(new Event(paused.pkg, paused.cls, UsageEvents.Event.ACTIVITY_PAUSED, end - 1, true)); // before a resume at end
    }

    /** Length of the time covered by { start, end } pairs, counting overlaps once. */
    static long unionMs(List<long[]> spans) {
        Collections.sort(spans, (a, b) -> Long.compare(a[0], b[0]));
        long total = 0;
        long coveredTo = Long.MIN_VALUE;
        for (long[] s : spans) {
            long from = Math.max(s[0], coveredTo);
            if (s[1] > from) {
                total += s[1] - from;
                coveredTo = s[1];
            }
        }
        return total;
    }
}
