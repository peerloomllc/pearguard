package com.pearguard;

import android.content.Context;
import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The English text is the key. The other languages are the JSON files in the repo's
 * i18n folder, packed as assets (see build.gradle).
 */
final class I18n {
    private static Context app;
    private static String language = "";
    private static JSONObject texts = new JSONObject();

    /** Block reasons are read by the code in English and translated only for the screen. */
    private static final String[] REASONS = {
        "Device is locked by your parent.",
        "Screen time limit reached ({minutes} min/day).",
        "Not approved by your parent.",
        "Needs parent approval.",
        "Daily limit reached ({minutes} min/day).",
        "PearGuard cannot count time. Turn on Usage access for PearGuard in Settings to keep using this app.",
        "Blocked during \"{label}\".",
        "Blocked from {start} to {end}.",
        "Allowed only {start} to {end}.",
        "{category} limit reached ({minutes} min/day).",
        "The date or time was changed by hand. Turn on automatic date and time in Settings to keep using apps.",
    };

    static void init(Context context) {
        app = context.getApplicationContext();
    }

    private static synchronized JSONObject texts() {
        String wanted = Locale.getDefault().getLanguage();
        if (app == null || wanted.equals(language)) return texts;
        language = wanted;
        texts = new JSONObject();
        try (InputStream in = app.getAssets().open(wanted + ".json")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int n; (n = in.read(buffer)) != -1; ) out.write(buffer, 0, n);
            texts = new JSONObject(out.toString("UTF-8"));
        } catch (java.io.FileNotFoundException e) {
            // No translation for this language: English.
        } catch (Exception e) {
            Log.w("PearGuard", "Could not read " + wanted + ".json", e);
        }
        return texts;
    }

    /** t("{app} is blocked", "app", name) */
    static String t(String english, Object... pairs) {
        String found = texts().optString(english, english);
        for (int i = 0; i + 1 < pairs.length; i += 2) {
            found = found.replace("{" + pairs[i] + "}", String.valueOf(pairs[i + 1]));
        }
        return found;
    }

    static String reason(String english) {
        for (String template : REASONS) {
            StringBuilder pattern = new StringBuilder();
            java.util.List<String> names = new java.util.ArrayList<>();
            Matcher slot = Pattern.compile("\\{(\\w+)\\}").matcher(template);
            int end = 0;
            while (slot.find()) {
                pattern.append(Pattern.quote(template.substring(end, slot.start()))).append("(.*)");
                names.add(slot.group(1));
                end = slot.end();
            }
            pattern.append(Pattern.quote(template.substring(end)));
            Matcher m = Pattern.compile(pattern.toString(), Pattern.DOTALL).matcher(english);
            if (!m.matches()) continue;
            Object[] pairs = new Object[names.size() * 2];
            for (int i = 0; i < names.size(); i++) {
                pairs[i * 2] = names.get(i);
                // A category or the default schedule name has a translation of its own.
                pairs[i * 2 + 1] = t(m.group(i + 1));
            }
            return t(template, pairs);
        }
        return english;
    }
}
