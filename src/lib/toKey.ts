// lib/toKey.ts
export function toKey(label: string) {
  if (!label) return ''
  return label
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[-_.’'`]/g, '')
}
