package com.cloudpool.mobile

import android.content.Context
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.TimeUnit

data class PoolAccount(
    val id: String,
    val email: String,
    val displayName: String,
    val status: String,
    val priority: Int,
    val totalBytes: Long,
    val usedBytes: Long,
    val availableBytes: Long,
    val reservedBytes: Long,
)

data class PoolSettings(
    val reserveBytes: Long = 500L * 1024 * 1024,
    val maxUsageRatio: Double = 0.98,
)

data class PoolSnapshot(val accounts: List<PoolAccount>, val settings: PoolSettings)

data class UploadSession(
    val sessionUri: String,
    val reservationId: String,
)

data class UploadReceipt(val fileId: String, val driveParentId: String?)

class CloudPoolApi(context: Context) {
    private val store = SecureSessionStore(context)
    private val jsonType = "application/json; charset=utf-8".toMediaType()
    private val client = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .callTimeout(90, TimeUnit.SECONDS)
        .build()

    private val supabaseBase: String
        get() = BuildConfig.SUPABASE_URL.trimEnd('/')
    private val apiBase: String
        get() = "$supabaseBase/functions/v1/cloudpool-api"

    fun beginEmailSignIn(email: String): String {
        requireConfigured()
        val verifierBytes = ByteArray(32).also(SecureRandom()::nextBytes)
        val verifier = Base64.getUrlEncoder().withoutPadding().encodeToString(verifierBytes)
        val challenge = Base64.getUrlEncoder().withoutPadding()
            .encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
        val redirect = "cloudpool://auth/callback"
        val url = "$supabaseBase/auth/v1/otp?redirect_to=${encode(redirect)}"
        execute(
            Request.Builder()
                .url(url)
                .header("apikey", BuildConfig.SUPABASE_ANON_KEY)
                .post(
                    JSONObject()
                        .put("email", email.trim())
                        .put("create_user", false)
                        .put("code_challenge", challenge)
                        .put("code_challenge_method", "s256")
                        .toString()
                        .toRequestBody(jsonType),
                )
                .build(),
            allowNoContent = true,
        )
        storeVerifier(verifier)
        return redirect
    }

    fun completeEmailSignIn(code: String) {
        val verifier = loadVerifier() ?: throw IOException("Sign-in request expired. Request a new link.")
        val response = execute(
            Request.Builder()
                .url("$supabaseBase/auth/v1/token?grant_type=pkce")
                .header("apikey", BuildConfig.SUPABASE_ANON_KEY)
                .post(
                    JSONObject().put("auth_code", code).put("code_verifier", verifier)
                        .toString().toRequestBody(jsonType),
                )
                .build(),
        )
        saveSession(response)
        clearVerifier()
    }

    fun signOut() = store.clear()

    fun accessToken(): String {
        val current = store.load() ?: throw IOException("Sign in to your CloudPool account first.")
        if (current.expiresAtMillis > System.currentTimeMillis() + 60_000) return current.accessToken
        val response = execute(
            Request.Builder()
                .url("$supabaseBase/auth/v1/token?grant_type=refresh_token")
                .header("apikey", BuildConfig.SUPABASE_ANON_KEY)
                .post(JSONObject().put("refresh_token", current.refreshToken).toString().toRequestBody(jsonType))
                .build(),
        )
        saveSession(response)
        return store.load()?.accessToken ?: throw IOException("Could not refresh CloudPool login.")
    }

    fun isSignedIn(): Boolean = store.load() != null

    fun syncQuota() {
        authenticated("google-sync-quota", JSONObject())
    }

    fun bootstrap(): PoolSnapshot {
        val response = authenticated("google-mobile-bootstrap", JSONObject())
        val accountArray = response.optJSONArray("accounts") ?: JSONArray()
        val accounts = (0 until accountArray.length()).map { index ->
            val row = accountArray.getJSONObject(index)
            PoolAccount(
                row.getString("id"),
                row.getString("email"),
                row.optString("displayName", row.getString("email")),
                row.optString("status", "connected"),
                row.optInt("priorityOrder", index),
                row.optLong("totalBytes"),
                row.optLong("usedBytes"),
                row.optLong("availableBytes"),
                row.optLong("reservedBytes"),
            )
        }
        val settings = response.optJSONObject("settings") ?: JSONObject()
        return PoolSnapshot(
            accounts.sortedBy { it.priority },
            PoolSettings(
                settings.optLong("reserveBufferBytes", 500L * 1024 * 1024),
                settings.optInt("maxUsagePercent", 98) / 100.0,
            ),
        )
    }

    fun claimFingerprint(sha256: String, fileSize: Long): Pair<String, String?> {
        val response = authenticated(
            "google-claim-upload",
            JSONObject().put("sha256", sha256).put("fileSize", fileSize),
        )
        return response.getString("outcome") to response.optString("claimToken").takeIf { it.isNotBlank() }
    }

    fun initUpload(accountId: String, name: String, mime: String, size: Long, folder: List<String>): UploadSession {
        val response = authenticated(
            "google-init-upload",
            JSONObject()
                .put("accountId", accountId)
                .put("filename", name)
                .put("mimeType", mime)
                .put("fileSize", size)
                .put("folderSegments", JSONArray(folder))
                .put("origin", apiBase)
                .put("encrypted", false),
        )
        return UploadSession(response.getString("sessionUri"), response.getString("reservationId"))
    }

    fun finalizeUpload(
        session: UploadSession,
        accountId: String,
        googleFileId: String,
        name: String,
        mime: String,
        size: Long,
        sha256: String,
        virtualPath: String,
        claimToken: String,
    ): UploadReceipt {
        val response = authenticated(
            "google-finalize-upload",
            JSONObject()
                .put("accountId", accountId)
                .put("reservationId", session.reservationId)
                .put("googleFileId", googleFileId)
                .put("filename", name)
                .put("virtualPath", virtualPath)
                .put("fileSize", size)
                .put("mimeType", mime)
                .put("category", if (mime.startsWith("video/")) "video" else "photo")
                .put("sha256", sha256)
                .put("claimToken", claimToken),
        )
        return UploadReceipt(response.getString("fileId"), response.optString("driveParentId").takeIf { it.isNotBlank() })
    }

    fun release(reservationId: String?, claimToken: String?) {
        val body = JSONObject()
        if (!reservationId.isNullOrBlank()) body.put("reservationId", reservationId)
        if (!claimToken.isNullOrBlank()) body.put("claimToken", claimToken)
        authenticated("google-release-upload", body)
    }

    fun parseErrorCode(error: IOException): String? =
        (error as? ApiException)?.code

    private fun authenticated(function: String, body: JSONObject): JSONObject {
        val request = Request.Builder()
            .url("$apiBase/$function")
            .header("Authorization", "Bearer ${accessToken()}")
            .header("apikey", BuildConfig.SUPABASE_ANON_KEY)
            .header("Content-Type", "application/json")
            .post(body.toString().toRequestBody(jsonType))
            .build()
        return execute(request)
    }

    private fun execute(request: Request, allowNoContent: Boolean = false): JSONObject {
        client.newCall(request).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val json = runCatching { JSONObject(text) }.getOrNull()
                throw ApiException(
                    json?.optString("error")?.takeIf { it.isNotBlank() } ?: "Request failed (${response.code}).",
                    json?.optString("code")?.takeIf { it.isNotBlank() },
                    response.code,
                )
            }
            if (text.isBlank()) {
                if (allowNoContent) return JSONObject()
                throw IOException("The CloudPool server returned an empty response.")
            }
            return JSONObject(text)
        }
    }

    private fun saveSession(response: JSONObject) {
        val expiresIn = response.optLong("expires_in", 3600)
        store.save(
            AuthSession(
                response.getString("access_token"),
                response.getString("refresh_token"),
                System.currentTimeMillis() + expiresIn * 1000,
            ),
        )
    }

    private fun requireConfigured() {
        if (supabaseBase.isBlank() || BuildConfig.SUPABASE_ANON_KEY.isBlank()) {
            throw IOException("Configure SUPABASE_URL and SUPABASE_ANON_KEY in android/local.properties first.")
        }
    }

    private fun encode(value: String) = URLEncoder.encode(value, Charsets.UTF_8.name())

    private fun storeVerifier(value: String) {
        store.putTemporarySecret("pkce_verifier", value)
    }

    private fun loadVerifier(): String? = store.getTemporarySecret("pkce_verifier")

    private fun clearVerifier() = store.removeTemporarySecret("pkce_verifier")

    private val appContext = context.applicationContext

    class ApiException(message: String, val code: String?, val status: Int) : IOException(message)
}
