package com.cloudpool.mobile

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.ComponentActivity
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors

class MainActivity : ComponentActivity() {
    private val api by lazy { CloudPoolApi(this) }
    private val executor = Executors.newSingleThreadExecutor()
    private lateinit var status: TextView
    private lateinit var email: EditText
    private lateinit var serverUrl: EditText
    private lateinit var anonKey: EditText
    private lateinit var saveConfigButton: Button
    private lateinit var signInButton: Button
    private lateinit var autoSyncButton: Button
    private lateinit var syncNowButton: Button
    private lateinit var signOutButton: Button

    private val mediaPermissionRequest =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.any { it }) enableAutoSync()
            else showMessage("Allow access to photos and videos so CloudPool can find new camera-roll items.")
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        buildUi()
        handleAuthCallback(intent?.data)
        updateUi()
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleAuthCallback(intent.data)
    }

    override fun onDestroy() {
        executor.shutdown()
        super.onDestroy()
    }

    private fun buildUi() {
        val padding = (20 * resources.displayMetrics.density).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(padding, padding, padding, padding)
        }
        fun text(value: String, size: Float, bold: Boolean = false) =
            TextView(this).apply {
                text = value
                textSize = size
                if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
                setPadding(0, padding / 3, 0, padding / 3)
            }
        fun button(label: String, action: () -> Unit) =
            Button(this).apply {
                text = label
                setOnClickListener { action() }
                root.addView(this, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            }

        root.addView(text("CloudPool Photo Sync", 24f, true))
        root.addView(
            text(
                "Back up new camera-roll photos to your pooled Google Drive accounts. " +
                    "CloudPool switches accounts when one is full and checks for duplicates first.",
                14f,
            ),
        )
        root.addView(text("Existing photos are skipped when you first enable sync. Google Photos' existing cloud library cannot be scanned by this app.", 13f))
        val config = AppConfig(this)
        serverUrl = EditText(this).apply {
            hint = "Supabase project URL (https://…supabase.co)"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine(true)
            setText(config.supabaseUrl)
        }
        anonKey = EditText(this).apply {
            hint = if (config.anonKey.isBlank()) "Supabase anon (public) key" else "Anon key saved — paste to replace"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            setSingleLine(true)
        }
        root.addView(text("Your CloudPool server", 14f, true))
        root.addView(serverUrl)
        root.addView(anonKey)
        saveConfigButton = button("Save server settings") { saveServerSettings() }
        email = EditText(this).apply {
            hint = "CloudPool sign-in email"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
            setSingleLine(true)
        }
        root.addView(email)
        signInButton = button("Email me a sign-in link") { sendSignInLink() }
        status = text("Checking configuration…", 13f)
        status.setTextColor(0xff475569.toInt())
        root.addView(status)
        autoSyncButton = button("Enable auto sync") { requestMediaPermissions() }
        syncNowButton = button("Sync now") { SyncScheduler.syncNow(this); showMessage("Sync queued. Keep Android's background data and battery permissions enabled.") }
        button("Choose start date…") { pickStartDate() }
        button("Pause auto sync") {
            getSharedPreferences(PhotoSyncWorker.PREFS, MODE_PRIVATE).edit().putBoolean(PhotoSyncWorker.KEY_ENABLED, false).apply()
            SyncScheduler.disable(this)
            showMessage("Auto sync paused.")
        }
        signOutButton = button("Sign out") {
            SyncScheduler.disable(this)
            api.signOut()
            updateUi()
            showMessage("Signed out. Auto sync is paused.")
        }
        root.addView(
            text(
                "This app replaces Google Photos auto backup for new items. Disable Google Photos backup to the accounts you are pooling, or it may store a second copy. Background runs are scheduled by Android and are not guaranteed at an exact time.",
                12f,
            ),
        )
        setContentView(root)
    }

    private fun updateUi() {
        val configured = AppConfig(this).isConfigured
        if (!configured) {
            showMessage("Enter your Supabase URL and anon (public) key above to get started.")
            signInButton.isEnabled = false
            email.isEnabled = false
            autoSyncButton.isEnabled = false
            syncNowButton.isEnabled = false
            signOutButton.isEnabled = false
            return
        }
        val signedIn = runCatching { api.isSignedIn() }.getOrDefault(false)
        signInButton.isEnabled = !signedIn
        email.isEnabled = !signedIn
        autoSyncButton.isEnabled = signedIn
        syncNowButton.isEnabled = signedIn
        signOutButton.isEnabled = signedIn
        val preferences = getSharedPreferences(PhotoSyncWorker.PREFS, MODE_PRIVATE)
        if (signedIn && preferences.getBoolean(PhotoSyncWorker.KEY_ENABLED, false)) {
            autoSyncButton.text = "Auto sync enabled"
            autoSyncButton.isEnabled = false
        } else {
            autoSyncButton.text = "Enable auto sync"
        }
        val lastError = preferences.getString(PhotoSyncWorker.KEY_LAST_ERROR, null)
        if (lastError != null) status.text = lastError
        else if (signedIn) status.text = "Signed in. Link Google Drive accounts in CloudPool first."
        else status.text = "Sign in with the same CloudPool email used in the web app."
    }

    private fun saveServerSettings() {
        val config = AppConfig(this)
        val url = serverUrl.text.toString()
        val key = anonKey.text.toString().ifBlank { config.anonKey }
        AppConfig.validate(url, key)?.let { showMessage(it); return }
        val changed = url.trim().trimEnd('/') != config.supabaseUrl || key.trim() != config.anonKey
        config.save(url, key)
        if (changed) {
            // A session from another project is useless here.
            SyncScheduler.disable(this)
            api.signOut()
        }
        anonKey.setText("")
        anonKey.hint = "Anon key saved — paste to replace"
        updateUi()
        showMessage("Server settings saved. Now sign in with your CloudPool email.")
    }

    private fun sendSignInLink() {
        val address = email.text.toString().trim()
        if (!android.util.Patterns.EMAIL_ADDRESS.matcher(address).matches()) {
            showMessage("Enter a valid email address.")
            return
        }
        signInButton.isEnabled = false
        executor.execute {
            val result = runCatching { api.beginEmailSignIn(address) }
            runOnUiThread {
                result.onSuccess {
                    showMessage("Sign-in link sent. Open it on this device to finish signing in.")
                }.onFailure { showMessage(it.message ?: "Could not send sign-in link.") }
                updateUi()
            }
        }
    }

    private fun handleAuthCallback(uri: android.net.Uri?) {
        if (uri?.scheme != "cloudpool" || uri.host != "auth" || uri.path != "/callback") return
        val code = uri.getQueryParameter("code")
        val error = uri.getQueryParameter("error_description")
        if (code.isNullOrBlank()) {
            showMessage(error ?: "Sign-in link is invalid or expired. Request a new one.")
            return
        }
        executor.execute {
            val result = runCatching { api.completeEmailSignIn(code) }
            runOnUiThread {
                result.onSuccess { showMessage("Signed in to CloudPool.") }
                    .onFailure { showMessage(it.message ?: "Could not complete sign-in.") }
                updateUi()
            }
        }
    }

    private fun requestMediaPermissions() {
        val permissions = buildList {
            if (Build.VERSION.SDK_INT >= 33) {
                add(Manifest.permission.READ_MEDIA_IMAGES)
                add(Manifest.permission.READ_MEDIA_VIDEO)
                if (Build.VERSION.SDK_INT >= 34) add(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
            } else {
                add(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
        }.filter { ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED }
        if (permissions.isEmpty()) enableAutoSync()
        else mediaPermissionRequest.launch(permissions.toTypedArray())
    }

    private fun pickStartDate() {
        val preferences = getSharedPreferences(PhotoSyncWorker.PREFS, MODE_PRIVATE)
        val current = java.util.Calendar.getInstance().apply {
            val saved = preferences.getLong(PhotoSyncWorker.KEY_BASELINE_SECONDS, 0)
            if (saved > 0) timeInMillis = saved * 1000
        }
        android.app.DatePickerDialog(
            this,
            { _, year, month, day ->
                val start = java.util.Calendar.getInstance().apply {
                    clear()
                    set(year, month, day, 0, 0, 0)
                }
                preferences.edit()
                    .putLong(PhotoSyncWorker.KEY_BASELINE_SECONDS, start.timeInMillis / 1000)
                    .apply()
                showMessage(
                    "Photos and videos taken from ${"%04d-%02d-%02d".format(year, month + 1, day)} onward will be backed up. " +
                        "Items CloudPool already has are skipped; anything already in Google Photos is not detected.",
                )
                if (preferences.getBoolean(PhotoSyncWorker.KEY_ENABLED, false)) SyncScheduler.syncNow(this)
            },
            current.get(java.util.Calendar.YEAR),
            current.get(java.util.Calendar.MONTH),
            current.get(java.util.Calendar.DAY_OF_MONTH),
        ).apply { datePicker.maxDate = System.currentTimeMillis() }.show()
    }

    private fun enableAutoSync() {
        val preferences = getSharedPreferences(PhotoSyncWorker.PREFS, MODE_PRIVATE)
        if (!preferences.contains(PhotoSyncWorker.KEY_BASELINE_SECONDS)) {
            preferences.edit()
                .putLong(PhotoSyncWorker.KEY_BASELINE_SECONDS, System.currentTimeMillis() / 1000)
                .apply()
        }
        preferences.edit().putBoolean(PhotoSyncWorker.KEY_ENABLED, true).remove(PhotoSyncWorker.KEY_LAST_ERROR).apply()
        SyncScheduler.enable(this)
        updateUi()
        showMessage("Auto sync enabled for new camera-roll items. Older photos are left untouched.")
    }

    private fun showMessage(message: String) {
        status.text = message
    }
}
