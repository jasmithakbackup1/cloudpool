import { supabase } from '@/services/supabase/client';

const BUCKET = 'cloudpool-thumbnails';

function objectPath(userId: string, fileId: string): string {
  return `${userId}/${fileId}.webp`;
}

export async function uploadThumbnail(userId: string, fileId: string, image: Blob): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(objectPath(userId, fileId), image, { contentType: 'image/webp', upsert: true });
  if (error) throw error;
}

export async function downloadThumbnail(userId: string, fileId: string): Promise<Blob | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.storage.from(BUCKET).download(objectPath(userId, fileId));
  if (error) {
    const statusCode = (error as { statusCode?: string }).statusCode;
    if (statusCode === '404' || /not found/i.test(error.message)) return null;
    throw error;
  }
  return data;
}

export async function removeThumbnail(userId: string, fileId: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.storage.from(BUCKET).remove([objectPath(userId, fileId)]);
  if (error) throw error;
}
