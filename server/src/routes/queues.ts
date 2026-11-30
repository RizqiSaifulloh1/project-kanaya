import { Router, Request, Response } from 'express'
import { supabase, isSupabaseConfigured } from '../supabase.js'
import { requireRoles } from './auth.js'

export const queuesRouter = Router()

export type QueueItem = {
  id: number
  ticket?: string | null
  name: string
  nik: string
  phone: string
  poly: string
  poly_code: string
  cat: 'JKN' | 'Umum'
  channel: 'Online' | 'Walk-In'
  priority: boolean
  status: 'Menunggu' | 'Dipanggil' | 'Selesai' | 'Dilewati'
  created_at?: string
  called_at?: string | null
  finished_at?: string | null
}

const POLY_MAP: Record<string, { code: string; name: string }> = {
  Umum: { code: 'A', name: 'Umum' },
  Gigi: { code: 'B', name: 'Gigi' },
  Anak: { code: 'C', name: 'Anak' },
}

function sanitizeText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
}

function validatePatientFields(
  name: string,
  nik: unknown,
  phone: unknown,
): string | null {
  if (name.length < 3) return 'Nama lengkap minimal 3 karakter.'
  if (name.length > 120) return 'Nama lengkap maksimal 120 karakter.'
  if (typeof nik !== 'string' || !/^\d{16}$/.test(nik)) {
    return 'NIK harus terdiri dari tepat 16 digit angka.'
  }
  if (typeof phone !== 'string' || !/^08\d{8,11}$/.test(phone)) {
    return 'Nomor HP/WhatsApp harus diawali 08 dan terdiri dari 10–13 digit angka.'
  }
  return null
}

function publicQueueItem(item: QueueItem) {
  return {
    id: item.id,
    ticket: item.ticket,
    poly: item.poly,
    poly_code: item.poly_code,
    cat: item.cat,
    channel: item.channel,
    priority: item.priority,
    status: item.status,
    created_at: item.created_at,
  }
}

function compareQueueOrder(a: QueueItem, b: QueueItem): number {
  const aTime = Date.parse(a.created_at ?? '') || a.id
  const bTime = Date.parse(b.created_at ?? '') || b.id
  return Number(b.priority) - Number(a.priority) || aTime - bTime
}

// Memory fallback starts empty; the first ticket for each poly is numbered 001.
let memoryStore: QueueItem[] = []

// Helper untuk generate nomor tiket berikutnya per poli
async function generateNextTicket(polyCode: string): Promise<string> {
  let highestNum = 0

  if (isSupabaseConfigured && supabase) {
    const { data } = await supabase
      .from('queues')
      .select('ticket')
      .eq('poly_code', polyCode)
      .not('ticket', 'is', null)

    if (data && data.length > 0) {
      data.forEach((row) => {
        if (row.ticket && row.ticket.startsWith(`${polyCode}-`)) {
          const num = parseInt(row.ticket.split('-')[1], 10)
          if (!isNaN(num) && num > highestNum) highestNum = num
        }
      })
    }
  } else {
    memoryStore.forEach((q) => {
      if (q.ticket && q.ticket.startsWith(`${polyCode}-`)) {
        const num = parseInt(q.ticket.split('-')[1], 10)
        if (!isNaN(num) && num > highestNum) highestNum = num
      }
    })
  }

  const nextNum = highestNum + 1
  return `${polyCode}-${String(nextNum).padStart(3, '0')}`
}

// 1. GET /api/queues - Ambil semua antrean
queuesRouter.get('/public', async (_req: Request, res: Response): Promise<void> => {
  try {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('queues')
        .select('id,ticket,poly,poly_code,cat,channel,priority,status,created_at')
        .order('id', { ascending: true })
      if (error) throw error
      res.json({ success: true, source: 'supabase', data })
      return
    }
    res.json({
      success: true,
      source: 'memory',
      data: memoryStore.map(publicQueueItem),
    })
  } catch (err: unknown) {
    console.error('🚨 [Supabase Error GET /queues/public]:', err)
    res.status(503).json({ success: false, message: 'Data antrean publik tidak tersedia.' })
  }
})

queuesRouter.get('/', requireRoles('pasien', 'staf', 'dokter'), async (req: Request, res: Response): Promise<void> => {
  try {
    const account = req.authAccount
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('queues')
        .select('*')
        .order('id', { ascending: true })

      if (error) throw error
      const visibleData = account?.role === 'pasien'
        ? (data ?? []).map((item) => {
            const queueItem = item as QueueItem
            return queueItem.nik === account.identifier
              ? queueItem
              : publicQueueItem(queueItem)
          })
        : data
      res.json({ success: true, source: 'supabase', data: visibleData })
      return
    }

    const visibleData = account?.role === 'pasien'
      ? memoryStore.map((item) =>
          item.nik === account.identifier ? item : publicQueueItem(item),
        )
      : memoryStore
    res.json({ success: true, source: 'memory', data: visibleData })
  } catch (err: unknown) {
    console.error('🚨 [Supabase Error GET /queues]:', err)
    res.status(503).json({ success: false, message: 'Data antrean tidak tersedia.' })
  }
})

// 2. POST /api/queues/register - Pendaftaran antrean baru (Online atau Walk-In)
queuesRouter.post('/register', requireRoles('pasien', 'staf'), async (req: Request, res: Response): Promise<void> => {
  try {
    const name = sanitizeText(req.body?.name)
    const { nik, phone, poly = 'Umum', cat = 'Umum', priority = false, channel = 'Online' } = req.body ?? {}
    const validationError = validatePatientFields(name, nik, phone)
    if (validationError) {
      res.status(400).json({ success: false, message: validationError })
      return
    }
    if (!POLY_MAP[poly]) {
      res.status(400).json({ success: false, message: 'Poli tujuan tidak valid.' })
      return
    }
    if (cat !== 'JKN' && cat !== 'Umum') {
      res.status(400).json({ success: false, message: 'Kategori pasien tidak valid.' })
      return
    }
    if (typeof priority !== 'boolean') {
      res.status(400).json({ success: false, message: 'Status prioritas tidak valid.' })
      return
    }
    const userRole = req.authAccount?.role
    if (
      (userRole === 'pasien' && channel !== 'Online') ||
      (userRole === 'staf' && channel !== 'Walk-In')
    ) {
      res.status(403).json({ success: false, message: 'Metode pendaftaran tidak diizinkan untuk peran Anda.' })
      return
    }
    if (userRole === 'pasien' && req.authAccount?.identifier !== nik) {
      res.status(403).json({ success: false, message: 'NIK antrean harus sesuai dengan akun pasien.' })
      return
    }

    const polyInfo = POLY_MAP[poly]

    const ticket = await generateNextTicket(polyInfo.code)

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('queues')
        .insert([
          {
            name,
            nik,
            phone,
            poly: polyInfo.name,
            poly_code: polyInfo.code,
            cat,
            channel,
            priority,
            ticket,
            status: 'Menunggu',
          },
        ])
        .select()
        .single()

      if (error) throw error
      res.status(201).json({ success: true, source: 'supabase', data })
      return
    }

    const newItem: QueueItem = {
      id: Date.now(),
      name,
      nik,
      phone,
      poly: polyInfo.name,
      poly_code: polyInfo.code,
      cat,
      channel,
      priority,
      ticket,
      status: 'Menunggu',
      created_at: new Date().toISOString(),
    }
    memoryStore.push(newItem)
    res.status(201).json({ success: true, source: 'memory', data: newItem })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal mendaftarkan antrean'
    res.status(500).json({ success: false, error: message })
  }
})

// 3. POST /api/queues/call-next - Panggil antrean berikutnya berdasarkan prioritas
queuesRouter.post('/call-next', requireRoles('dokter', 'staf'), async (req: Request, res: Response): Promise<void> => {
  try {
    const { polyCode } = req.body // opsional: panggil per poli atau global
    if (polyCode !== undefined && !['A', 'B', 'C'].includes(polyCode)) {
      res.status(400).json({ success: false, message: 'Kode poli tidak valid.' })
      return
    }

    if (isSupabaseConfigured && supabase) {
      // 1. Ambil semua yang masih menunggu dan punya tiket
      let query = supabase
        .from('queues')
        .select('*')
        .eq('status', 'Menunggu')
        .not('ticket', 'is', null)

      if (polyCode) {
        query = query.eq('poly_code', polyCode)
      }

      const { data: waitingList, error } = await query

      if (error) throw error
      if (!waitingList || waitingList.length === 0) {
        res.status(404).json({ success: false, message: 'Tidak ada antrean yang menunggu' })
        return
      }

      // Prioritas didahulukan, lalu urutkan waktu pendaftaran.
      waitingList.sort((a, b) => compareQueueOrder(a as QueueItem, b as QueueItem))
      const nextQueue = waitingList[0]

      // Ubah yang sedang dipanggil sebelumnya menjadi Selesai
      let finishQuery = supabase
        .from('queues')
        .update({ status: 'Selesai', finished_at: new Date().toISOString() })
        .eq('status', 'Dipanggil')
      if (polyCode) finishQuery = finishQuery.eq('poly_code', polyCode)
      const { error: finishError } = await finishQuery
      if (finishError) throw finishError

      // Set target menjadi Dipanggil
      const { data: calledItem, error: updateError } = await supabase
        .from('queues')
        .update({ status: 'Dipanggil', called_at: new Date().toISOString() })
        .eq('id', nextQueue.id)
        .select()
        .single()

      if (updateError) throw updateError
      res.json({ success: true, data: calledItem })
      return
    }

    // Memory Mode
    const waiting = memoryStore
      .filter((q) => q.status === 'Menunggu' && q.ticket && (!polyCode || q.poly_code === polyCode))
      .sort(compareQueueOrder)[0]

    if (!waiting) {
      res.status(404).json({ success: false, message: 'Tidak ada antrean yang menunggu' })
      return
    }

    // Ubah status
    memoryStore = memoryStore.map((q) => {
      if (
        q.status === 'Dipanggil' &&
        (!polyCode || q.poly_code === polyCode)
      ) {
        return { ...q, status: 'Selesai', finished_at: new Date().toISOString() }
      }
      if (q.id === waiting.id) return { ...q, status: 'Dipanggil', called_at: new Date().toISOString() }
      return q
    })

    const called = memoryStore.find((q) => q.id === waiting.id)
    res.json({ success: true, data: called })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memanggil antrean berikutnya'
    res.status(500).json({ success: false, error: message })
  }
})

// 4. PATCH /api/queues/:id/status - Lewati antrean atau selesaikan pemeriksaan
queuesRouter.patch('/:id/status', requireRoles('dokter', 'staf'), async (req: Request, res: Response): Promise<void> => {
  try {
    const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
    const id = Number.parseInt(rawId, 10)
    const status = req.body?.status

    if (
      !/^\d+$/.test(rawId) ||
      !Number.isInteger(id) ||
      id < 1 ||
      (status !== 'Selesai' && status !== 'Dilewati')
    ) {
      res.status(400).json({ success: false, message: 'Status antrean tidak valid.' })
      return
    }

    const expectedCurrentStatus = status === 'Selesai' ? 'Dipanggil' : 'Menunggu'
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('queues')
        .update({
          status,
          finished_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('status', expectedCurrentStatus)
        .select()
        .maybeSingle()

      if (error) throw error
      if (!data) {
        res.status(409).json({
          success: false,
          message: 'Status antrean sudah berubah atau tidak sesuai dengan tindakan.',
        })
        return
      }
      res.json({ success: true, data })
      return
    }

    const item = memoryStore.find((queueItem) => queueItem.id === id)
    if (!item) {
      res.status(404).json({ success: false, message: 'Antrean tidak ditemukan.' })
      return
    }

    if (item.status !== expectedCurrentStatus) {
      res.status(409).json({
        success: false,
        message: 'Status antrean sudah berubah atau tidak sesuai dengan tindakan.',
      })
      return
    }

    item.status = status
    item.finished_at = new Date().toISOString()
    res.json({ success: true, data: item })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memperbarui status antrean'
    res.status(500).json({ success: false, error: message })
  }
})

// 5. PATCH /api/queues/:id/validate - Validasi & terbitkan tiket walk-in oleh staf
queuesRouter.patch('/:id/validate', requireRoles('staf'), async (req: Request, res: Response): Promise<void> => {
  try {
    const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
    const id = Number.parseInt(rawId, 10)
    const name = sanitizeText(req.body?.name)
    const { nik, phone, poly, cat } = req.body ?? {}

    if (!/^\d+$/.test(rawId) || !Number.isInteger(id) || id < 1) {
      res.status(400).json({ success: false, message: 'ID antrean tidak valid.' })
      return
    }
    const validationError = validatePatientFields(name, nik, phone)
    if (validationError) {
      res.status(400).json({ success: false, message: validationError })
      return
    }
    if (!POLY_MAP[poly]) {
      res.status(400).json({ success: false, message: 'Poli tujuan tidak valid.' })
      return
    }
    if (cat !== 'JKN' && cat !== 'Umum') {
      res.status(400).json({ success: false, message: 'Kategori pasien tidak valid.' })
      return
    }

    const polyInfo = POLY_MAP[poly]
    const ticket = await generateNextTicket(polyInfo.code)

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('queues')
        .update({
          name,
          nik,
          phone,
          poly: polyInfo.name,
          poly_code: polyInfo.code,
          cat,
          ticket,
        })
        .eq('id', id)
        .select()
        .single()

      if (error) throw error
      res.json({ success: true, data })
      return
    }

    const item = memoryStore.find((q) => q.id === id)
    if (!item) {
      res.status(404).json({ success: false, message: 'Data pasien tidak ditemukan' })
      return
    }

    item.name = name ?? item.name
    item.nik = nik ?? item.nik
    item.phone = phone ?? item.phone
    item.poly = polyInfo.name
    item.poly_code = polyInfo.code
    item.cat = cat ?? item.cat
    item.ticket = ticket

    res.json({ success: true, data: item })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memvalidasi data pasien'
    res.status(500).json({ success: false, error: message })
  }
})

queuesRouter.post('/reset', requireRoles('staf'), async (_req: Request, res: Response): Promise<void> => {
  try {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('queues')
        .delete()
        .not('id', 'is', null)
      if (error) throw error
    } else {
      memoryStore = []
    }
    res.json({ success: true, data: [] })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal mereset antrean.'
    res.status(500).json({ success: false, message })
  }
})

// 6. DELETE /api/queues/:id - Hapus antrean
queuesRouter.delete('/:id', requireRoles('staf'), async (req: Request, res: Response): Promise<void> => {
  try {
    const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
    const id = parseInt(rawId, 10)
    if (!/^\d+$/.test(rawId) || !Number.isInteger(id) || id < 1) {
      res.status(400).json({ success: false, message: 'ID antrean tidak valid.' })
      return
    }

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('queues').delete().eq('id', id)
      if (error) throw error
      res.json({ success: true, message: `Antrean #${id} berhasil dihapus` })
      return
    }

    memoryStore = memoryStore.filter((q) => q.id !== id)
    res.json({ success: true, message: `Antrean #${id} berhasil dihapus` })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus antrean'
    res.status(500).json({ success: false, error: message })
  }
})
