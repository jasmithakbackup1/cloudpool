import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

function readKey(name) {
  const value = process.env[name];
  if (!value || !/^[0-9a-f]{64}$/i.test(value)) {
    throw new Error(`${name} must be set to exactly 64 hexadecimal characters.`);
  }
  return Buffer.from(value, 'hex');
}

function decryptToken(row, key) {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(row.encryption_iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(row.encryption_tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(row.encrypted_refresh_token, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

function encryptToken(plaintext, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    encrypted_refresh_token: encrypted.toString('base64'),
    encryption_iv: iv.toString('base64'),
    encryption_tag: cipher.getAuthTag().toString('base64'),
  };
}

async function main() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  }
  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  const oldKey = readKey('TOKEN_ENCRYPTION_KEY');
  const newKey = readKey('TOKEN_ENCRYPTION_KEY_V2');
  let migrated = 0;

  while (true) {
    const { data: rows, error } = await supabase
      .from('google_account_tokens')
      .select('connected_account_id, encrypted_refresh_token, encryption_iv, encryption_tag')
      .eq('key_version', 1)
      .limit(100);
    if (error) throw new Error(`Could not read token rows: ${error.message}`);
    if (!rows || rows.length === 0) break;

    for (const row of rows) {
      const plaintext = decryptToken(row, oldKey);
      const encrypted = encryptToken(plaintext, newKey);
      const { data: updated, error: updateError } = await supabase
        .from('google_account_tokens')
        .update({ ...encrypted, key_version: 2, updated_at: new Date().toISOString() })
        .eq('connected_account_id', row.connected_account_id)
        .eq('key_version', 1)
        .select('connected_account_id');
      if (updateError) {
        throw new Error(`Could not rotate one token row: ${updateError.message}`);
      }
      migrated += updated?.length || 0;
    }
  }

  const { count, error: verifyError } = await supabase
    .from('google_account_tokens')
    .select('connected_account_id', { count: 'exact', head: true })
    .eq('key_version', 1);
  if (verifyError) throw new Error(`Could not verify key rotation: ${verifyError.message}`);
  if (count !== 0) throw new Error(`${count} token rows still use key version 1; keep the old key configured.`);
  console.log(`Rotated ${migrated} Google refresh-token row(s) to key version 2.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Token key rotation failed.');
  process.exitCode = 1;
});
