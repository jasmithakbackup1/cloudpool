package com.cloudpool.mobile

import android.content.ContentResolver
import android.net.Uri
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.TimeUnit

class DriveResumableUploader {
    private val client = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(2, TimeUnit.MINUTES)
        .callTimeout(3, TimeUnit.MINUTES)
        .build()

    fun upload(
        resolver: ContentResolver,
        uri: Uri,
        mimeType: String,
        size: Long,
        sessionUri: String,
        onOffset: (Long) -> Unit,
        shouldStop: () -> Boolean,
    ): String {
        val checkpoint = queryOffset(sessionUri, size)
        checkpoint.fileId?.let { return it }
        var offset = checkpoint.offset
        onOffset(offset)
        if (offset >= size) throw IOException("Drive did not return the completed file ID.")

        resolver.openInputStream(uri)?.use { input ->
            skipFully(input, offset)
            val chunkSize = 4 * 1024 * 1024
            while (offset < size) {
                if (shouldStop()) throw InterruptedIOException("Upload paused by Android.")
                val count = minOf(chunkSize.toLong(), size - offset).toInt()
                val bytes = readChunk(input, count)
                val end = offset + bytes.size
                val request = Request.Builder()
                    .url(sessionUri)
                    .header("Content-Range", "bytes $offset-${end - 1}/$size")
                    .put(bytes.toRequestBody(mimeType.toMediaType()))
                    .build()

                client.newCall(request).execute().use { response ->
                    if (response.code == 308) {
                        val range = response.header("Range")
                        offset = range?.substringAfterLast('-')?.toLongOrNull()?.plus(1) ?: end
                        if (offset < end) throw IOException("Drive accepted only part of an upload chunk; retry to resume safely.")
                        onOffset(offset)
                    } else if (response.isSuccessful) {
                        val json = JSONObject(response.body?.string().orEmpty())
                        val fileId = json.optString("id")
                        if (fileId.isBlank()) throw IOException("Drive completed the upload but returned no file ID.")
                        onOffset(size)
                        return fileId
                    } else {
                        val body = response.body?.string().orEmpty()
                        throw driveApiException(response.code, body)
                    }
                }
            }
        } ?: throw IOException("Could not read the selected photo from this device.")
        throw IOException("Drive upload ended before returning a file ID.")
    }

    private data class Checkpoint(val offset: Long, val fileId: String? = null)

    private fun queryOffset(sessionUri: String, size: Long): Checkpoint {
        val request = Request.Builder()
            .url(sessionUri)
            .header("Content-Range", "bytes */$size")
            .put(ByteArray(0).toRequestBody(null))
            .build()
        client.newCall(request).execute().use { response ->
            if (response.code == 308) {
                val offset = response.header("Range")
                    ?.substringAfterLast('-')
                    ?.toLongOrNull()
                    ?.plus(1) ?: 0L
                return Checkpoint(offset)
            }
            if (response.isSuccessful) {
                val fileId = JSONObject(response.body?.string().orEmpty()).optString("id")
                if (fileId.isNotBlank()) return Checkpoint(size, fileId)
                throw IOException("Drive reports a completed upload without a file ID.")
            }
            throw driveApiException(response.code, response.body?.string().orEmpty())
        }
    }

    private fun readChunk(input: InputStream, expected: Int): ByteArray {
        val bytes = ByteArray(expected)
        var offset = 0
        while (offset < expected) {
            val read = input.read(bytes, offset, expected - offset)
            if (read < 0) throw EOFException("The selected photo changed while uploading.")
            offset += read
        }
        return bytes
    }

    private fun skipFully(input: InputStream, bytes: Long) {
        var remaining = bytes
        while (remaining > 0) {
            val skipped = input.skip(remaining)
            if (skipped > 0) {
                remaining -= skipped
            } else if (input.read() < 0) {
                throw EOFException("Could not resume reading the selected photo.")
            } else {
                remaining -= 1
            }
        }
    }

    private fun driveApiException(status: Int, body: String): CloudPoolApi.ApiException {
        val reason = runCatching {
            JSONObject(body).getJSONObject("error").getJSONArray("errors").getJSONObject(0).optString("reason")
        }.getOrNull()
        val code = when {
            reason == "storageQuotaExceeded" || status == 507 -> "INSUFFICIENT_STORAGE"
            reason in setOf("userRateLimitExceeded", "rateLimitExceeded", "sharingRateLimitExceeded") || status == 429 -> "RATE_LIMITED"
            reason in setOf("dailyLimitExceeded", "quotaExceeded", "dailyLimitExceededUnreg") -> "API_QUOTA_EXCEEDED"
            status == 401 -> "GOOGLE_TOKEN_EXPIRED"
            else -> null
        }
        val message = when (code) {
            "INSUFFICIENT_STORAGE" -> "Google Drive storage quota exceeded."
            "RATE_LIMITED" -> "Google is rate limiting this account."
            "API_QUOTA_EXCEEDED" -> "Google API quota exceeded for this account."
            "GOOGLE_TOKEN_EXPIRED" -> "Google account authentication expired."
            else -> "Google Drive upload failed ($status)."
        }
        return CloudPoolApi.ApiException(message, code, status)
    }

    private class InterruptedIOException(message: String) : IOException(message)
}
