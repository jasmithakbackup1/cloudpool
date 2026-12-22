package com.cloudpool.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AccountSelectorTest {
    private val gib = 1024L * 1024 * 1024
    private val poolSettings = PoolSettings(reserveBytes = 500L * 1024 * 1024, maxUsageRatio = 0.98)

    private fun account(
        id: String,
        priority: Int,
        used: Long = 0,
        free: Long = 15 * gib - used,
        status: String = "connected",
        reserved: Long = 0,
        total: Long = 15 * gib,
    ) = PoolAccount(id, "$id@gmail.com", "Account $id", status, priority, total, used, free, reserved)

    @Test
    fun `uses first account if file and reserve fit`() {
        val result = selectMobileAccount(
            1 * gib,
            PoolSnapshot(listOf(account("A", 0), account("B", 1)), poolSettings),
        )
        assertEquals("A", result.account?.id)
        assertEquals(true, result.reason.contains("highest remaining priority"))
    }

    @Test
    fun `falls through from full or insufficient account to the next priority`() {
        val accounts = listOf(
            account("A", 0, used = 14_900L * 1024 * 1024),
            account("B", 1),
        )
        assertEquals("B", selectMobileAccount(300L * 1024 * 1024, PoolSnapshot(accounts, poolSettings)).account?.id)
    }

    @Test
    fun `90 percent full account remains eligible if incoming bytes fit`() {
        val nearlyFull = account("A", 0, used = 13L * gib + (gib / 2))
        assertEquals("A", selectMobileAccount(100L * 1024 * 1024, PoolSnapshot(listOf(nearlyFull), poolSettings)).account?.id)
    }

    @Test
    fun `accounts over threshold or already tried are skipped`() {
        val accounts = listOf(
            account("A", 0, used = 97L * gib, total = 100L * gib, free = 3L * gib),
            account("B", 1),
            account("C", 2, status = "expired"),
        )
        val result = selectMobileAccount(
            2L * gib,
            PoolSnapshot(accounts, poolSettings.copy(reserveBytes = 0)),
            excludedAccountIds = setOf("B"),
        )
        assertNull(result.account)
    }

    @Test
    fun `empty accounts returns no selection`() {
        assertNull(selectMobileAccount(100, PoolSnapshot(emptyList(), poolSettings)).account)
    }
}
