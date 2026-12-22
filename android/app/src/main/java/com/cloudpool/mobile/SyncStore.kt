package com.cloudpool.mobile

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.net.Uri

data class MediaJob(
    val mediaId: String,
    val uri: Uri,
    val name: String,
    val mime: String,
    val size: Long,
    val sha256: String?,
    val status: String,
    val sessionUri: String?,
    val reservationId: String?,
    val claimToken: String?,
    val accountId: String?,
    val googleFileId: String?,
    val attemptedAccounts: Set<String>,
)

class SyncStore(context: Context) : SQLiteOpenHelper(context, "cloudpool-sync.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE media_jobs (
              media_id TEXT PRIMARY KEY,
              uri TEXT NOT NULL,
              name TEXT NOT NULL,
              mime TEXT NOT NULL,
              size INTEGER NOT NULL,
              sha256 TEXT,
              status TEXT NOT NULL DEFAULT 'pending',
              session_uri TEXT,
              reservation_id TEXT,
              claim_token TEXT,
              account_id TEXT,
              google_file_id TEXT,
              uploaded_bytes INTEGER NOT NULL DEFAULT 0,
              attempted_accounts TEXT NOT NULL DEFAULT '',
              last_error TEXT,
              updated_at INTEGER NOT NULL
            )
            """.trimIndent(),
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    @Synchronized
    fun get(mediaId: String): MediaJob? =
        readableDatabase.query("media_jobs", null, "media_id=?", arrayOf(mediaId), null, null, null)
            .use { cursor ->
                if (!cursor.moveToFirst()) return null
                cursor.toMediaJob()
            }

    @Synchronized
    fun ensure(media: DiscoveredMedia) {
        val values = ContentValues().apply {
            put("media_id", media.mediaId)
            put("uri", media.uri.toString())
            put("name", media.name)
            put("mime", media.mime)
            put("size", media.size)
            put("updated_at", System.currentTimeMillis())
        }
        writableDatabase.insertWithOnConflict("media_jobs", null, values, SQLiteDatabase.CONFLICT_IGNORE)
    }

    @Synchronized
    fun update(mediaId: String, patch: ContentValues) {
        patch.put("updated_at", System.currentTimeMillis())
        writableDatabase.update("media_jobs", patch, "media_id=?", arrayOf(mediaId))
    }

    @Synchronized
    fun pending(): List<MediaJob> =
        readableDatabase.query(
            "media_jobs", null, "status != ?", arrayOf("completed"), null, null, "updated_at ASC",
        ).use { cursor ->
            buildList {
                while (cursor.moveToNext()) add(cursor.toMediaJob())
            }
        }

    private fun android.database.Cursor.toMediaJob() = MediaJob(
        mediaId = getString(getColumnIndexOrThrow("media_id")),
        uri = Uri.parse(getString(getColumnIndexOrThrow("uri"))),
        name = getString(getColumnIndexOrThrow("name")),
        mime = getString(getColumnIndexOrThrow("mime")),
        size = getLong(getColumnIndexOrThrow("size")),
        sha256 = stringOrNull("sha256"),
        status = getString(getColumnIndexOrThrow("status")),
        sessionUri = stringOrNull("session_uri"),
        reservationId = stringOrNull("reservation_id"),
        claimToken = stringOrNull("claim_token"),
        accountId = stringOrNull("account_id"),
        googleFileId = stringOrNull("google_file_id"),
        attemptedAccounts = getString(getColumnIndexOrThrow("attempted_accounts"))
            .split('|').filter(String::isNotBlank).toSet(),
    )

    private fun android.database.Cursor.stringOrNull(column: String): String? {
        val index = getColumnIndexOrThrow(column)
        return if (isNull(index)) null else getString(index)
    }
}

data class DiscoveredMedia(
    val mediaId: String,
    val uri: Uri,
    val name: String,
    val mime: String,
    val size: Long,
)
