package com.cloudpool.mobile

import android.content.Context

/**
 * The user's own Supabase project, entered in the app so one published APK works for everyone.
 * Only public values (project URL and anon key) are stored; they fall back to build-time values.
 */
class AppConfig(context: Context) {
    private val preferences = context.getSharedPreferences("cloudpool_config", Context.MODE_PRIVATE)

    val supabaseUrl: String
        get() = preferences.getString("supabase_url", null)?.takeIf { it.isNotBlank() }
            ?: BuildConfig.SUPABASE_URL

    val anonKey: String
        get() = preferences.getString("supabase_anon_key", null)?.takeIf { it.isNotBlank() }
            ?: BuildConfig.SUPABASE_ANON_KEY

    val isConfigured: Boolean
        get() = supabaseUrl.isNotBlank() && anonKey.isNotBlank()

    fun save(url: String, anonKey: String) {
        preferences.edit()
            .putString("supabase_url", url.trim().trimEnd('/'))
            .putString("supabase_anon_key", anonKey.trim())
            .apply()
    }

    companion object {
        /** Returns an error message, or null when the values look valid. */
        fun validate(url: String, anonKey: String): String? {
            val cleanUrl = url.trim()
            if (!cleanUrl.startsWith("https://") || cleanUrl.length < 12) {
                return "Enter your Supabase project URL, starting with https://"
            }
            if (anonKey.trim().length < 20) return "Enter your Supabase anon (public) key."
            if (looksLikeServiceRole(anonKey.trim())) {
                return "That looks like a service-role key. Never put it in the app; use the anon (public) key."
            }
            return null
        }

        private fun looksLikeServiceRole(key: String): Boolean {
            val payload = key.split('.').getOrNull(1) ?: return key.startsWith("sb_secret_")
            val json = runCatching {
                String(android.util.Base64.decode(payload, android.util.Base64.URL_SAFE), Charsets.UTF_8)
            }.getOrNull() ?: return false
            return json.contains("\"service_role\"")
        }
    }
}
