package com.cloudpool.mobile

data class AccountSelection(
    val account: PoolAccount?,
    val reason: String,
)

/** Fill-first selection using real free space, in-flight reservations, reserve and incoming size. */
fun selectMobileAccount(
    fileSize: Long,
    pool: PoolSnapshot,
    excludedAccountIds: Set<String> = emptySet(),
): AccountSelection {
    val candidate = pool.accounts
        .asSequence()
        .filter { it.id !in excludedAccountIds }
        .filter { it.status == "connected" && it.totalBytes > 0 }
        .filter {
            it.availableBytes - it.reservedBytes - fileSize >= pool.settings.reserveBytes
        }
        .filter {
            (it.usedBytes + it.reservedBytes + fileSize).toDouble() / it.totalBytes <=
                pool.settings.maxUsageRatio
        }
        .minByOrNull { it.priority }
    return if (candidate == null) {
        AccountSelection(null, "No linked Google account has enough available storage.")
    } else {
        AccountSelection(candidate, "${candidate.displayName} has enough storage and the highest remaining priority.")
    }
}
