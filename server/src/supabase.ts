import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import dotenv from 'dotenv'

dotenv.config()

const supabaseUrl = process.env.SUPABASE_URL || ''
const legacyKey = process.env.SUPABASE_KEY || ''
const configuredAnonKey = process.env.SUPABASE_ANON_KEY || ''
const configuredServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const isUsableKey = (key: string) => Boolean(key && !key.includes('your-supabase'))
const supabaseAnonKey = isUsableKey(configuredAnonKey) ? configuredAnonKey : ''
const supabaseServiceRoleKey = isUsableKey(configuredServiceRoleKey)
  ? configuredServiceRoleKey
  : ''
const supabaseDatabaseKey =
  supabaseServiceRoleKey || (isUsableKey(legacyKey) ? legacyKey : '')

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    !supabaseUrl.includes('your-project-id') &&
    (supabaseDatabaseKey || supabaseAnonKey)
)

export const isSupabaseAuthConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    supabaseServiceRoleKey &&
    !supabaseUrl.includes('your-project-id') &&
    !supabaseAnonKey.includes('your-supabase') &&
    !supabaseServiceRoleKey.includes('your-supabase')
)

export let supabase: SupabaseClient | null = null

if (isSupabaseConfigured && supabaseDatabaseKey) {
  try {
    supabase = createClient(supabaseUrl, supabaseDatabaseKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    })
    console.log('✅ [Supabase] Terkoneksi dengan proyek Supabase:', supabaseUrl)
  } catch (err) {
    console.error('❌ [Supabase] Gagal menginisialisasi client Supabase:', err)
  }
} else if (isSupabaseConfigured) {
  console.warn(
    '⚠️  [Supabase] SUPABASE_SERVICE_ROLE_KEY belum diisi; operasi backend Supabase dinonaktifkan.'
  )
} else {
  console.warn(
    '⚠️  [Supabase] Kredensial belum diisi di server/.env.\n' +
      '   Server Express sementara menggunakan Memory Mode agar API tetap bisa diuji langsung.'
  )
}

export function createSupabaseAuthClient(): SupabaseClient {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('SUPABASE_URL dan SUPABASE_ANON_KEY wajib dikonfigurasi.')
  }

  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  })
}

