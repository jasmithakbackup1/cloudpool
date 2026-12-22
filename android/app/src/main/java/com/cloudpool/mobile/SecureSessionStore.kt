package com.cloudpool.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class AuthSession(
    val accessToken: String,
    val refreshToken: String,
    val expiresAtMillis: Long,
)

/** Encrypts the Supabase session with an Android Keystore AES-GCM key. */
class SecureSessionStore(context: Context) {
    private val preferences = context.getSharedPreferences("cloudpool_session", Context.MODE_PRIVATE)
    private val alias = "cloudpool-session-key-v1"

    fun load(): AuthSession? {
        val encrypted = preferences.getString("session", null) ?: return null
        val iv = preferences.getString("iv", null) ?: return null
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, decode(iv)))
        val json = String(cipher.doFinal(decode(encrypted)), Charsets.UTF_8)
        val values = org.json.JSONObject(json)
        return AuthSession(
            values.getString("access"),
            values.getString("refresh"),
            values.getLong("expiresAt"),
        )
    }

    fun save(session: AuthSession) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val payload = org.json.JSONObject()
            .put("access", session.accessToken)
            .put("refresh", session.refreshToken)
            .put("expiresAt", session.expiresAtMillis)
            .toString()
            .toByteArray(Charsets.UTF_8)
        preferences.edit()
            .putString("iv", encode(cipher.iv))
            .putString("session", encode(cipher.doFinal(payload)))
            .apply()
    }

    fun clear() {
        preferences.edit().clear().apply()
    }

    fun putTemporarySecret(name: String, value: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        preferences.edit()
            .putString("${name}_iv", encode(cipher.iv))
            .putString(name, encode(cipher.doFinal(value.toByteArray(Charsets.UTF_8))))
            .apply()
    }

    fun getTemporarySecret(name: String): String? {
        val encrypted = preferences.getString(name, null) ?: return null
        val iv = preferences.getString("${name}_iv", null) ?: return null
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, decode(iv)))
        return String(cipher.doFinal(decode(encrypted)), Charsets.UTF_8)
    }

    fun removeTemporarySecret(name: String) {
        preferences.edit().remove(name).remove("${name}_iv").apply()
    }

    private fun getOrCreateKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                alias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    private fun encode(value: ByteArray) = Base64.encodeToString(value, Base64.NO_WRAP)
    private fun decode(value: String) = Base64.decode(value, Base64.NO_WRAP)
}
