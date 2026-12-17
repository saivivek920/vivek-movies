package com.vivekmovies.app;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public class LocalStore {
    private static final String PREF = "vivek_native_prefs";
    private final SharedPreferences sp;

    public LocalStore(Context ctx) {
        sp = ctx.getApplicationContext().getSharedPreferences(PREF, Context.MODE_PRIVATE);
    }

    public boolean isOnboardingDone() {
        return sp.getBoolean("onboarding_done", false);
    }

    public void setOnboardingDone(boolean done) {
        sp.edit().putBoolean("onboarding_done", done).apply();
    }

    public String getPreferLang() {
        return sp.getString("prefer_lang", "");
    }

    public void setPreferLang(String lang) {
        sp.edit().putString("prefer_lang", lang == null ? "" : lang).apply();
    }

    public boolean isSubEnabled() {
        return sp.getBoolean("sub_enabled", false);
    }

    public void setSubEnabled(boolean on) {
        sp.edit().putBoolean("sub_enabled", on).apply();
    }

    public List<JSONObject> getMyList() {
        return readArray("my_list");
    }

    public boolean isInMyList(String slug) {
        for (JSONObject o : getMyList()) {
            if (slug.equals(o.optString("slug"))) return true;
        }
        return false;
    }

    public boolean toggleMyList(JSONObject item) {
        String slug = item.optString("slug");
        if (slug.isEmpty()) return false;
        JSONArray arr = rawArray("my_list");
        JSONArray out = new JSONArray();
        boolean removed = false;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && slug.equals(o.optString("slug"))) {
                removed = true;
            } else if (o != null) {
                out.put(o);
            }
        }
        if (!removed) {
            try {
                JSONObject copy = new JSONObject();
                copy.put("slug", slug);
                copy.put("cleanTitle", item.optString("cleanTitle", item.optString("title")));
                copy.put("title", item.optString("title"));
                copy.put("year", item.optString("year"));
                copy.put("image", item.optString("image"));
                copy.put("languages", item.optJSONArray("languages"));
                JSONArray prepended = new JSONArray();
                prepended.put(copy);
                for (int i = 0; i < out.length() && i < 79; i++) prepended.put(out.get(i));
                out = prepended;
            } catch (Exception ignored) {}
        }
        sp.edit().putString("my_list", out.toString()).apply();
        return !removed;
    }

    public List<JSONObject> getContinueWatching() {
        return readArray("continue_watching");
    }

    public void saveProgress(String slug, String ep, String cleanTitle, String image, int posSec, int durSec) {
        if (slug == null || slug.isEmpty() || posSec < 10) return;
        JSONArray arr = rawArray("continue_watching");
        JSONArray out = new JSONArray();
        try {
            if (durSec <= 60 || (posSec * 1f / durSec) < 0.94f) {
                JSONObject entry = new JSONObject();
                entry.put("slug", slug);
                entry.put("ep", ep == null ? "" : ep);
                entry.put("cleanTitle", cleanTitle == null ? slug : cleanTitle);
                entry.put("image", image == null ? "" : image);
                entry.put("posSec", posSec);
                entry.put("durSec", durSec);
                out.put(entry);
            }
            for (int i = 0; i < arr.length() && out.length() < 20; i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                boolean same = slug.equals(o.optString("slug")) && (ep == null ? "" : ep).equals(o.optString("ep"));
                if (!same) out.put(o);
            }
            sp.edit().putString("continue_watching", out.toString()).apply();
        } catch (Exception ignored) {}
    }

    public int getSavedProgressSec(String slug, String ep) {
        String wantEp = ep == null ? "" : ep;
        for (JSONObject o : getContinueWatching()) {
            if (slug.equals(o.optString("slug")) && wantEp.equals(o.optString("ep"))) {
                return o.optInt("posSec", 0);
            }
        }
        return 0;
    }

    public void recordDownload(String title, String quality, String size, String url) {
        JSONArray arr = rawArray("downloads_log");
        JSONArray out = new JSONArray();
        try {
            JSONObject obj = new JSONObject();
            obj.put("title", title);
            obj.put("quality", quality);
            obj.put("size", size);
            obj.put("url", url);
            obj.put("ts", System.currentTimeMillis());
            out.put(obj);
            for (int i = 0; i < arr.length() && i < 29; i++) out.put(arr.get(i));
            sp.edit().putString("downloads_log", out.toString()).apply();
        } catch (Exception ignored) {}
    }

    public List<JSONObject> getDownloads() {
        return readArray("downloads_log");
    }

    private JSONArray rawArray(String key) {
        try {
            return new JSONArray(sp.getString(key, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private List<JSONObject> readArray(String key) {
        List<JSONObject> list = new ArrayList<>();
        JSONArray arr = rawArray(key);
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null) list.add(o);
        }
        return list;
    }
}
