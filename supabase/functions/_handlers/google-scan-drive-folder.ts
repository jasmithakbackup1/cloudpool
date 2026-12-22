import {
  corsHeaders,
  createServiceSupabase,
  errorResponse,
  json,
  mintGoogleAccessToken,
  parseBody,
  requireAuthenticatedUser,
  type ApiRequestEvent,
} from './_shared.ts';

interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  trashed?: boolean;
  parents?: string[];
}

async function getDriveFolderPath(accessToken: string, parentId?: string): Promise<string> {
  const folders: string[] = [];
  let currentId = parentId;
  for (let depth = 0; currentId && depth < 12; depth += 1) {
    const response = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(currentId)}?fields=name,mimeType,parents`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!response.ok) throw new Error(`Could not read Drive parent folder (${response.status})`);
    const folder = (await response.json()) as { name?: string; mimeType?: string; parents?: string[] };
    if (folder.mimeType !== 'application/vnd.google-apps.folder') break;
    if (folder.name) folders.unshift(folder.name);
    currentId = folder.parents?.[0];
  }
  return `/${folders.join('/')}`;
}

export async function handler(event: ApiRequestEvent) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: corsHeaders(), body: '' };
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  try {
    const supabase = createServiceSupabase();
    const user = await requireAuthenticatedUser(event, supabase);
    const body = parseBody<{ accountId: string; afterId: string }>(event);
    const pageSize = 40;
    let query = supabase
      .from('uploaded_files')
      .select('id, connected_account_id, google_file_id, filename, virtual_path, drive_parent_id, encrypted')
      .eq('user_id', user.id)
      .eq('upload_status', 'completed')
      .eq('storage_target', 'google_drive')
      .not('google_file_id', 'is', null)
      .order('id', { ascending: true })
      .limit(pageSize);
    if (body.afterId && body.afterId.length <= 64) query = query.gt('id', body.afterId);
    if (body.accountId) query = query.eq('connected_account_id', body.accountId);

    const { data: files, error } = await query;
    if (error) return json(500, { error: 'Could not load CloudPool file catalog' });

    const tokenByAccount = new Map<string, Promise<string>>();
    const changes: Array<{ fileId: string; filename: string; type: 'deleted' | 'moved' | 'renamed'; virtualPath?: string }> = [];
    const errors: Array<{ fileId: string; message: string }> = [];

    const inspectFile = async (file: NonNullable<typeof files>[number]) => {
      if (!file.connected_account_id || !file.google_file_id) return;
      try {
        let tokenPromise = tokenByAccount.get(file.connected_account_id);
        if (!tokenPromise) {
          tokenPromise = mintGoogleAccessToken(supabase, user.id, file.connected_account_id);
          tokenByAccount.set(file.connected_account_id, tokenPromise);
        }
        const accessToken = await tokenPromise;
        const response = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.google_file_id)}?fields=id,name,mimeType,trashed,parents`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );

        if (response.status === 404) {
          const { error: deleteError } = await supabase
            .from('uploaded_files')
            .update({ upload_status: 'deleted' })
            .eq('id', file.id)
            .eq('user_id', user.id);
          if (deleteError) throw new Error('Could not update deleted-file metadata');
          changes.push({ fileId: file.id, filename: file.filename, type: 'deleted' });
          return;
        }
        if (!response.ok) throw new Error(`Drive returned ${response.status}`);

        const remote = (await response.json()) as DriveFile;
        if (remote.trashed) {
          const { error: deleteError } = await supabase
            .from('uploaded_files')
            .update({ upload_status: 'deleted' })
            .eq('id', file.id)
            .eq('user_id', user.id);
          if (deleteError) throw new Error('Could not update trashed-file metadata');
          changes.push({ fileId: file.id, filename: file.filename, type: 'deleted' });
          return;
        }

        const updates: Record<string, string | null> = {};
        const parentId = remote.parents?.[0] || null;
        let moved = false;
        let newPath: string | undefined;
        if (file.drive_parent_id && parentId && file.drive_parent_id !== parentId) {
          moved = true;
          newPath = await getDriveFolderPath(accessToken, parentId);
          updates.virtual_path = newPath;
        }
        if (!file.encrypted && remote.name && remote.name !== file.filename) {
          updates.filename = remote.name;
        }
        if (parentId !== file.drive_parent_id) updates.drive_parent_id = parentId;
        if (Object.keys(updates).length > 0) {
          const { error: updateError } = await supabase
            .from('uploaded_files')
            .update(updates)
            .eq('id', file.id)
            .eq('user_id', user.id);
          if (updateError) throw new Error('Could not update CloudPool metadata');
        }
        if (moved) {
          changes.push({ fileId: file.id, filename: remote.name || file.filename, type: 'moved', virtualPath: newPath });
        } else if (updates.filename) {
          changes.push({ fileId: file.id, filename: remote.name, type: 'renamed' });
        }
      } catch (fileError) {
        errors.push({
          fileId: file.id,
          message: fileError instanceof Error ? fileError.message : 'Drive check failed',
        });
      }
    };

    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < (files || []).length) {
        const index = nextIndex;
        nextIndex += 1;
        await inspectFile((files || [])[index]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, (files || []).length) }, worker));

    return json(200, {
      scanned: files?.length || 0,
      hasMore: (files?.length || 0) === pageSize,
      nextCursor: files?.length === pageSize ? files[files.length - 1].id : null,
      changes,
      errors,
    });
  } catch (err) {
    return errorResponse(err, 'Drive scan failed');
  }
}
