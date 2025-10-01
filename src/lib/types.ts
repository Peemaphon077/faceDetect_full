// lib/types.ts
export type DetectPerson = {
  id: number
  full_name: string
  student_id: string
  nickname: string
  profile_image_url?: string | null
}

export type CheckinRow = {
  id: string
  person_id: number
  predicted_raw: string
  predicted_key: string
  confidence: number | null
  snapshot_url: string | null
  model_version: string | null
  checked_at: string
}
