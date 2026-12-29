package com.pearguard;

import android.app.admin.DeviceAdminReceiver;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.widget.Toast;

/**
 * Android's Device Admin for PearGuard. While it is on, Android does not uninstall the
 * app until someone switches it off, which is reported to the parent. The setup wizard
 * asks for it. It requests no policies: PearGuard uses nothing else of it.
 */
public class DeviceAdminModule extends DeviceAdminReceiver {

    private static final String PREFS_NAME = "PearGuardPrefs";
    // Set while PearGuard switches it off itself, which is not worth an alert.
    private static final String KEY_RELEASED = "device_admin_released";

    static ComponentName component(Context context) {
        return new ComponentName(context, DeviceAdminModule.class);
    }

    /** The screen on which Android asks to switch it on. */
    static Intent requestIntent(Context context) {
        return new Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
            .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, component(context))
            .putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                "PearGuard cannot be uninstalled until this is switched off. "
                    + "If that happens, your parent gets an alert.");
    }

    /** False where Android has no such screen, so nobody is asked for it. */
    static boolean isSupported(Context context) {
        PackageManager pm = context.getPackageManager();
        return pm.hasSystemFeature(PackageManager.FEATURE_DEVICE_ADMIN)
            && requestIntent(context).resolveActivity(pm) != null;
    }

    static boolean isActive(Context context) {
        DevicePolicyManager dpm = (DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE);
        return dpm != null && dpm.isAdminActive(component(context));
    }

    /** Supervision has ended: the family can uninstall PearGuard again. */
    static void release(Context context) {
        if (!isActive(context)) return;
        prefs(context).edit().putBoolean(KEY_RELEASED, true).apply();
        ((DevicePolicyManager) context.getSystemService(Context.DEVICE_POLICY_SERVICE))
            .removeActiveAdmin(component(context));
    }

    @Override
    public void onEnabled(Context context, Intent intent) {
        prefs(context).edit().remove(KEY_RELEASED).apply();
        Toast.makeText(context, "PearGuard is protected against uninstalling", Toast.LENGTH_SHORT).show();
    }

    @Override
    public CharSequence onDisableRequested(Context context, Intent intent) {
        // Shown by Android before it switches this off.
        return "PearGuard can then be uninstalled. Your parent gets an alert.";
    }

    @Override
    public void onDisabled(Context context, Intent intent) {
        if (prefs(context).getBoolean(KEY_RELEASED, false)) {
            prefs(context).edit().remove(KEY_RELEASED).apply();
            return;
        }
        BypassAlertHelper.report(context, "device_admin_disabled");
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }
}
