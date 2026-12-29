package com.pearguard;

import android.content.Context;
import android.content.SharedPreferences;

import com.facebook.react.bridge.ReactContext;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Alerts for the parent that protection was changed on this device. Each one is kept
 * here, with its own time, until the worklet has stored it: the app may be asleep or
 * not running when it happens.
 */
final class BypassAlertHelper {
    private BypassAlertHelper() {}

    private static final String PREFS_NAME = "PearGuardPrefs";
    private static final String KEY = "bypass_alerts";
    private static final int MAX_ENTRIES = 64;

    /** False before pairing and after supervision has ended: there is nobody to alert. */
    static boolean isSupervised(Context context) {
        return prefs(context).contains("pearguard_policy");
    }

    /** Keep an alert and, if the app is awake, tell it to fetch the list. */
    static synchronized void report(Context context, String reason) {
        if (!isSupervised(context)) return;
        JSONArray alerts = read(context);
        try {
            long at = System.currentTimeMillis();
            // The time is also the alert's name, so two must not share it.
            for (int i = 0; i < alerts.length(); i++) {
                if (alerts.getJSONObject(i).getLong("at") == at) { at++; i = -1; }
            }
            alerts.put(new JSONObject().put("reason", reason).put("at", at));
            while (alerts.length() > MAX_ENTRIES) alerts.remove(0);
        } catch (JSONException e) {
            return;
        }
        write(context, alerts);

        ReactContext reactContext = PearGuardReactHost.get();
        if (reactContext != null && reactContext.hasActiveReactInstance()) {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                .emit("onBypassDetected", reason);
        }
    }

    /** All kept alerts as JSON: [{ "reason": str, "at": long }]. */
    static synchronized String list(Context context) {
        return read(context).toString();
    }

    /** The worklet has stored this one. */
    static synchronized void remove(Context context, long at) {
        JSONArray alerts = read(context);
        for (int i = alerts.length() - 1; i >= 0; i--) {
            JSONObject alert = alerts.optJSONObject(i);
            if (alert != null && alert.optLong("at") == at) alerts.remove(i);
        }
        write(context, alerts);
    }

    private static JSONArray read(Context context) {
        try {
            return new JSONArray(prefs(context).getString(KEY, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private static void write(Context context, JSONArray alerts) {
        prefs(context).edit().putString(KEY, alerts.toString()).apply();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }
}
