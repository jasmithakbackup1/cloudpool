package com.cloudpool.mobile

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.provider.MediaStore
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import java.security.MessageDigest

class PhotoSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    private val api = CloudPoolApi(context)
    private val store = SyncStore(context)
    private val uploader = DriveResumableUploader()

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        if (!api.isSignedIn()) return@withContext Result.failure()
        val preferences = applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!preferences.getBoolean(KEY_ENABLED, false)) return@withContext Result.success()
        val baselineSeconds = preferences.getLong(KEY_BASELINE_SECONDS, 0)
        if (baselineSeconds <= 0) return@withContext Result.failure()

        try {
            setForeground(createForegroundInfo("Checking for new photos"))
            discoverMedia(baselineSeconds)
            if (store.pending().isEmpty()) return@withContext Result.success()

            api.syncQuota()
            val pool = api.bootstrap()
            if (pool.accounts.isEmpty()) throw PermanentSyncException("Connect a Google account in CloudPool before enabling auto sync.")

            val blockedForThisRun = mutableSetOf<String>()
            for (job in store.pending()) {
                if (isStopped) return@withContext Result.retry()
                setForeground(createForegroundInfo("Backing up ${job.name}"))
                process(job, pool, blockedForThisRun)
            }
            Result.success()
        } catch (error: PermanentSyncException) {
            preferences.edit().putString(KEY_LAST_ERROR, error.message).apply()
            Result.failure()
        } catch (error: SecurityException) {
            preferences.edit().putString(KEY_LAST_ERROR, "Allow photo and video access to continue auto sync.").apply()
            Result.failure()
        } catch (error: Exception) {
            preferences.edit().putString(KEY_LAST_ERROR, error.message ?: "Temporary sync issue; Android will retry.").apply()
            Result.retry()
        }
    }

    private fun discoverMedia(baselineSeconds: Long) {
        val resolver = applicationContext.contentResolver
        val collections = listOf(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI to "image/",
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI to "video/",
        )
        for ((collection, defaultMime) in collections) {
            val projection = arrayOf(
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DATE_ADDED,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.MIME_TYPE,
            )
            resolver.query(
                collection,
                projection,
                "${MediaStore.MediaColumns.DATE_ADDED} >= ?",
                arrayOf(baselineSeconds.toString()),
                "${MediaStore.MediaColumns.DATE_ADDED} ASC",
            )?.use { cursor ->
                val idColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
                val sizeColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
                val nameColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)
                val mimeColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE)
                while (cursor.moveToNext()) {
                    val id = cursor.getLong(idColumn)
                    val size = cursor.getLong(sizeColumn)
                    val name = cursor.getString(nameColumn)?.take(255) ?: "media-$id"
                    val mime = cursor.getString(mimeColumn)?.takeIf(String::isNotBlank) ?: defaultMime + "jpeg"
                    val uri = Uri.withAppendedPath(collection, id.toString())
                    val mediaId = "${collection.lastPathSegment}:$id"
                    store.ensure(DiscoveredMedia(mediaId, uri, name, mime, size))
                }
            } ?: throw IOException("Could not read the phone's media library.")
        }
    }

    private fun process(job: MediaJob, pool: PoolSnapshot, blockedForThisRun: MutableSet<String>) {
        val digest = job.sha256 ?: fingerprint(job.uri, job.size, job.mime).also { hash ->
            store.update(job.mediaId, ContentValues().apply { put("sha256", hash) })
        }
        val claim = if (job.claimToken.isNullOrBlank()) {
            val (outcome, token) = api.claimFingerprint(digest, job.size)
            when (outcome) {
                "duplicate" -> {
                    store.update(job.mediaId, ContentValues().apply {
                        put("status", "completed")
                        putNull("claim_token")
                    })
                    return
                }
                "busy" -> throw IOException("Another CloudPool device is already uploading ${job.name}. It will retry later.")
                "claimed" -> token ?: throw IOException("Could not protect this upload against duplicates.")
                else -> throw IOException("Unexpected duplicate-check result.")
            }
        } else {
            job.claimToken
        }
        store.update(job.mediaId, ContentValues().apply { put("claim_token", claim) })

        var activeSession = job.sessionUri
        var reservationId = job.reservationId
        var accountId = job.accountId
        var googleFileId = job.googleFileId
        val attempted = job.attemptedAccounts.toMutableSet().apply { addAll(blockedForThisRun) }
        var lastAccountFailure: String? = null

        while (googleFileId.isNullOrBlank()) {
            val account = if (!activeSession.isNullOrBlank() && !accountId.isNullOrBlank()) {
                pool.accounts.find { it.id == accountId }
            } else {
                selectMobileAccount(job.size, pool, attempted).account
            }
            if (account == null) {
                api.release(reservationId, claim)
                store.update(job.mediaId, ContentValues().apply {
                    putNull("claim_token")
                    putNull("reservation_id")
                    putNull("session_uri")
                    putNull("account_id")
                })
                throw PermanentSyncException(
                    lastAccountFailure ?: "No linked Google account has enough available storage for ${job.name}.",
                )
            }

            try {
                if (activeSession.isNullOrBlank()) {
                    val session = api.initUpload(
                        account.id,
                        job.name,
                        job.mime,
                        job.size,
                        listOf("CloudPool", "Photos"),
                    )
                    activeSession = session.sessionUri
                    reservationId = session.reservationId
                    accountId = account.id
                    store.update(job.mediaId, ContentValues().apply {
                        put("session_uri", activeSession)
                        put("reservation_id", reservationId)
                        put("account_id", accountId)
                        put("status", "uploading")
                    })
                }
                googleFileId = uploader.upload(
                    applicationContext.contentResolver,
                    job.uri,
                    job.mime,
                    job.size,
                    activeSession!!,
                    onOffset = { offset ->
                        store.update(job.mediaId, ContentValues().apply { put("uploaded_bytes", offset) })
                    },
                    shouldStop = { isStopped },
                )
                store.update(job.mediaId, ContentValues().apply { put("google_file_id", googleFileId) })
            } catch (error: CloudPoolApi.ApiException) {
                val code = error.code
                if (code !in ACCOUNT_FAILURE_CODES) {
                    if (error.status in 400..499) throw PermanentSyncException(error.message ?: "Google Drive rejected the upload.")
                    throw error
                }
                if (!reservationId.isNullOrBlank()) api.release(reservationId, null)
                attempted += account.id
                blockedForThisRun += account.id
                lastAccountFailure = "${account.email}: ${error.message}"
                activeSession = null
                reservationId = null
                accountId = null
                store.update(job.mediaId, ContentValues().apply {
                    put("attempted_accounts", attempted.joinToString("|"))
                    putNull("session_uri")
                    putNull("reservation_id")
                    putNull("account_id")
                    put("status", "pending")
                })
            }
        }

        val finalAccount = accountId ?: throw PermanentSyncException("The selected Google account was lost before finalizing.")
        val finalReservation = reservationId ?: throw PermanentSyncException("The storage reservation was lost before finalizing.")
        api.finalizeUpload(
            UploadSession(activeSession ?: "", finalReservation),
            finalAccount,
            googleFileId!!,
            job.name,
            job.mime,
            job.size,
            digest,
            "/CloudPool/Photos",
            claim,
        )
        store.update(job.mediaId, ContentValues().apply {
            put("status", "completed")
            putNull("session_uri")
            putNull("reservation_id")
            putNull("claim_token")
            putNull("last_error")
        })
    }

    private fun fingerprint(uri: Uri, size: Long, mime: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
        applicationContext.contentResolver.openInputStream(uri)?.use { input ->
            if (size <= FULL_HASH_LIMIT_BYTES) {
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    if (isStopped) throw IOException("Sync paused by Android.")
                    val count = input.read(buffer)
                    if (count < 0) break
                    digest.update(buffer, 0, count)
                }
            } else {
                val middleStart = maxOf(0L, size / 2 - SAMPLE_CHUNK_BYTES / 2)
                val tailStart = maxOf(0L, size - SAMPLE_CHUNK_BYTES)
                digest.update(input.readExactly(SAMPLE_CHUNK_BYTES))
                input.skipExactly(middleStart - SAMPLE_CHUNK_BYTES)
                digest.update(input.readExactly(SAMPLE_CHUNK_BYTES))
                input.skipExactly(tailStart - middleStart - SAMPLE_CHUNK_BYTES)
                digest.update(input.readExactly(SAMPLE_CHUNK_BYTES))
                digest.update("size:$size:type:$mime".toByteArray(Charsets.UTF_8))
            }
        } ?: throw IOException("Could not read ${uri.lastPathSegment ?: "photo"} for duplicate checking.")
        val hex = digest.digest().joinToString("") { "%02x".format(it) }
        return if (size > FULL_HASH_LIMIT_BYTES) "partial-$hex" else hex
    }

    private fun java.io.InputStream.readExactly(length: Int): ByteArray {
        val result = ByteArray(length)
        var offset = 0
        while (offset < result.size) {
            if (isStopped) throw IOException("Sync paused by Android.")
            val count = read(result, offset, result.size - offset)
            if (count < 0) throw IOException("Camera-roll item changed while checking duplicates.")
            offset += count
        }
        return result
    }

    private fun java.io.InputStream.skipExactly(length: Long) {
        var remaining = length
        while (remaining > 0) {
            if (isStopped) throw IOException("Sync paused by Android.")
            val skipped = skip(remaining)
            if (skipped > 0) {
                remaining -= skipped
            } else if (read() < 0) {
                throw IOException("Camera-roll item changed while checking duplicates.")
            } else {
                remaining--
            }
        }
    }

    private fun createForegroundInfo(message: String): ForegroundInfo =
        SyncNotifications.foregroundInfo(applicationContext, message)

    private class PermanentSyncException(message: String) : IOException(message)

    companion object {
        const val PREFS = "cloudpool_auto_sync"
        const val KEY_ENABLED = "enabled"
        const val KEY_BASELINE_SECONDS = "baseline_seconds"
        const val KEY_LAST_ERROR = "last_error"
        private const val FULL_HASH_LIMIT_BYTES = 128L * 1024 * 1024
        private const val SAMPLE_CHUNK_BYTES = 4 * 1024 * 1024
        val ACCOUNT_FAILURE_CODES = setOf(
            "INSUFFICIENT_STORAGE",
            "RATE_LIMITED",
            "API_QUOTA_EXCEEDED",
            "GOOGLE_TOKEN_EXPIRED",
        )
    }
}
