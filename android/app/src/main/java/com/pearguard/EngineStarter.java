package com.pearguard;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import com.facebook.react.ReactApplication;
import com.facebook.react.ReactHost;
import com.facebook.react.ReactInstanceEventListener;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactContext;
import com.facebook.react.jstasks.HeadlessJsTaskConfig;
import com.facebook.react.jstasks.HeadlessJsTaskContext;

/**
 * Starts the engine that connects to the other phone, without opening the app: after a restart
 * of the phone, or when Android ended the app and brings only the service back. Does nothing
 * when the engine runs already. The task is in index.js, the service keeps the process alive.
 */
class EngineStarter {

    // The task only has to last until the engine is ready, the engine keeps running after it.
    private static final long TIMEOUT_MS = 60_000;

    static void start(Context context) {
        ReactContext running = PearGuardReactHost.get();
        if (running != null && running.hasActiveReactInstance()) return;
        ReactHost host = ((ReactApplication) context.getApplicationContext()).getReactHost();
        new Handler(Looper.getMainLooper()).post(() -> {
            ReactContext current = host.getCurrentReactContext();
            if (current != null) {
                startTask(current);
                return;
            }
            host.addReactInstanceEventListener(new ReactInstanceEventListener() {
                @Override
                public void onReactContextInitialized(ReactContext reactContext) {
                    host.removeReactInstanceEventListener(this);
                    new Handler(Looper.getMainLooper()).post(() -> startTask(reactContext));
                }
            });
            host.start();
        });
    }

    private static void startTask(ReactContext reactContext) {
        try {
            HeadlessJsTaskContext.getInstance(reactContext).startTask(new HeadlessJsTaskConfig(
                    "PearGuardEngine", Arguments.createMap(), TIMEOUT_MS, true));
        } catch (Exception e) {
            Log.w("PearGuard", "engine start failed: " + e.getMessage());
        }
    }
}
