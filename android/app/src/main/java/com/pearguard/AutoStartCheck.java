package com.pearguard;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.SystemClock;
import android.provider.Settings;

/**
 * Notices when the phone did not start PearGuard after a restart or an update of the
 * app. Some phone makers hold back these signals until the owner allows them.
 * BootReceiverModule notes each signal, and a restart or an update without one was
 * held back. Used for the hint on the parent's dashboard.
 */
class AutoStartCheck {

    private static final String SEEN = "auto_start_seen";
    private static final String MISSING = "auto_start_missing";
    private static final String MISSING_SINCE = "auto_start_missing_since";
    /** The signal comes only after the first unlock and can take a moment. */
    private static final long WAIT_MS = 3 * 60_000L;

    private AutoStartCheck() {}

    /** The phone started PearGuard, or the parent has seen the hint. */
    static void markSeen(Context context) {
        prefs(context).edit().putString(SEEN, current(context)).apply();
    }

    static boolean wasHeldBack(Context context) {
        SharedPreferences prefs = prefs(context);
        String current = current(context);
        String seen = prefs.getString(SEEN, null);
        if (seen == null) {
            markSeen(context); // first time, nothing to compare
            return false;
        }
        if (current.equals(seen)) return false;
        if (!current.equals(prefs.getString(MISSING, null))) {
            prefs.edit().putString(MISSING, current)
                .putLong(MISSING_SINCE, SystemClock.elapsedRealtime()).apply();
            return false;
        }
        return SystemClock.elapsedRealtime() - prefs.getLong(MISSING_SINCE, 0) > WAIT_MS;
    }

    /** Changes with every restart of the phone and every update of the app. */
    private static String current(Context context) {
        int boot = Settings.Global.getInt(context.getContentResolver(), Settings.Global.BOOT_COUNT, -1);
        long updated = 0;
        try {
            updated = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).lastUpdateTime;
        } catch (PackageManager.NameNotFoundException ignored) {
        }
        return boot + "/" + updated;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("PearGuardPrefs", Context.MODE_PRIVATE);
    }
}
