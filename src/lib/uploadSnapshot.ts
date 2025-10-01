// lib/uploadSnapshot.ts
import { supabase } from './supabaseClient'

export async function uploadSnapshot(blob: Blob): Promise<string> {
  const fileName = `${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage
    .from('checkin-snaps')            // สร้าง bucket ชื่อนี้ไว้ (public หรือ private ก็ได้)
    .upload(fileName, blob, { contentType: 'image/jpeg' })

  if (error) throw error

  // ถ้า bucket เป็น public:
  const { data } = supabase.storage.from('checkin-snaps').getPublicUrl(fileName)
  return data.publicUrl

  // ถ้า bucket เป็น private → ให้สร้าง signed URL ฝั่ง server แทน
}
