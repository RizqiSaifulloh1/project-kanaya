import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js"
import type { Entry, QueueStatus } from "../types/queue"
import type { AuthRole, AuthSession } from "../types/auth"

const API_BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:5000/api"
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || ""
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || ""

const STORAGE_KEY = "nayaka_queue_local_v1"
const LEGACY_STORAGE_KEY = "klinik_sehat_queue_local"
const SESSION_STORAGE_KEY = "nayaka_session_token"
const SESSION_REFRESH_TOKEN_KEY = "nayaka_refresh_token"
const SESSION_EXPIRED_EVENT = "nayaka:session-expired"

if (typeof window !== "undefined") {
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch (error) {
    console.warn("Gagal menghapus cache antrean lama:", error)
  }
}
let authToken =
  typeof window === "undefined"
    ? ""
    : window.sessionStorage.getItem(SESSION_STORAGE_KEY) ?? ""
let refreshToken =
  typeof window === "undefined"
    ? ""
    : window.sessionStorage.getItem(SESSION_REFRESH_TOKEN_KEY) ?? ""

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isAuthRole(value: unknown): value is AuthRole {
  return (
    value === "pasien" ||
    value === "staf" ||
    value === "dokter" ||
    value === "admin"
  )
}

function parseAuthSession(payload: unknown): AuthSession | null {
  if (!isRecord(payload) || !isRecord(payload.data)) return null

  const { user } = payload.data
  if (
    typeof payload.data.sessionToken !== "string" ||
    !isRecord(user) ||
    typeof user.id !== "string" ||
    typeof user.identifier !== "string" ||
    typeof user.name !== "string" ||
    !isAuthRole(user.role) ||
    (user.poly !== undefined && typeof user.poly !== "string")
  ) {
    return null
  }

  return {
    sessionToken: payload.data.sessionToken,
    ...(typeof payload.data.refreshToken === "string"
      ? { refreshToken: payload.data.refreshToken }
      : {}),
    user: {
      id: user.id,
      identifier: user.identifier,
      name: user.name,
      role: user.role,
      ...(typeof user.poly === "string" ? { poly: user.poly } : {}),
    },
  }
}

function storeSession(session: AuthSession): void {
  authToken = session.sessionToken
  refreshToken = session.refreshToken ?? ""
  window.sessionStorage.setItem(SESSION_STORAGE_KEY, authToken)
  if (refreshToken) {
    window.sessionStorage.setItem(SESSION_REFRESH_TOKEN_KEY, refreshToken)
  } else {
    window.sessionStorage.removeItem(SESSION_REFRESH_TOKEN_KEY)
  }
}

function clearStoredSession(): void {
  authToken = ""
  refreshToken = ""
  window.sessionStorage.removeItem(SESSION_STORAGE_KEY)
  window.sessionStorage.removeItem(SESSION_REFRESH_TOKEN_KEY)
}

function authHeaders(headers?: HeadersInit): Headers {
  const result = new Headers(headers)
  if (!result.has("Content-Type")) {
    result.set("Content-Type", "application/json")
  }
  if (authToken) result.set("Authorization", `Bearer ${authToken}`)
  if (refreshToken) result.set("X-Refresh-Token", refreshToken)
  return result
}

async function authenticatedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const response = await fetch(input, {
    ...init,
    headers: authHeaders(init.headers),
  })
  const rotatedToken = response.headers.get("X-Auth-Token")
  const rotatedRefreshToken = response.headers.get("X-Auth-Refresh-Token")
  if (rotatedToken) {
    authToken = rotatedToken
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, authToken)
  }
  if (rotatedRefreshToken) {
    refreshToken = rotatedRefreshToken
    window.sessionStorage.setItem(SESSION_REFRESH_TOKEN_KEY, refreshToken)
  }
  return response
}

function expireSession(): void {
  if (!authToken) return
  clearStoredSession()
  window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
}

async function responseError(response: Response, fallback: string): Promise<Error> {
  if (response.status === 401) expireSession()
  try {
    const payload: unknown = await response.json()
    if (isRecord(payload)) {
      if (typeof payload.message === "string") return new Error(payload.message)
      if (typeof payload.error === "string") return new Error(payload.error)
    }
  } catch {
    // Keep an endpoint-specific error when the response is not JSON.
  }
  return new Error(fallback)
}

function normalizeEntry(entry: Entry & { created_at?: string }): Entry {
  const timestamp =
    typeof entry.timestamp === "number"
      ? entry.timestamp
      : entry.created_at
        ? Date.parse(entry.created_at)
        : undefined
  return {
    ...entry,
    name: typeof entry.name === "string" ? entry.name : "",
    nik: typeof entry.nik === "string" ? entry.nik : "",
    phone: typeof entry.phone === "string" ? entry.phone : "",
    ...(timestamp !== undefined && Number.isFinite(timestamp) ? { timestamp } : {}),
  }
}

function requireTicket(entry: Entry, poly: string): Entry {
  const code = poly === "Gigi" ? "B" : poly === "Anak" ? "C" : "A"
  if (
    typeof entry.ticket !== "string" ||
    !new RegExp(`^${code}-\\d{3,}$`).test(entry.ticket)
  ) {
    throw new Error(`Server tidak mengembalikan nomor tiket yang valid untuk Poli ${poly}.`)
  }
  return entry
}

async function postAuth(
  endpoint: "login" | "register" | "verify-reset" | "reset-password",
  body: Record<string, string>,
): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error(
      "Tidak dapat terhubung ke server autentikasi. Coba lagi beberapa saat.",
    )
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new Error("Server autentikasi mengirim respons yang tidak valid.")
  }

  if (!response.ok) {
    const message =
      isRecord(payload) && typeof payload.message === "string"
        ? payload.message
        : "Autentikasi gagal. Silakan coba kembali."
    throw new Error(message)
  }

  return payload
}

let supabaseClientPromise: Promise<SupabaseClient | null> | null = null

function getSupabaseClient(): Promise<SupabaseClient | null> {
  if (
    !SUPABASE_URL ||
    !SUPABASE_ANON_KEY ||
    SUPABASE_URL.includes("your-project-id")
  ) {
    return Promise.resolve(null)
  }

  if (!supabaseClientPromise) {
    supabaseClientPromise = import("@supabase/supabase-js")
      .then(({ createClient }) => createClient(SUPABASE_URL, SUPABASE_ANON_KEY))
      .catch((error: unknown) => {
        console.error("Gagal inisialisasi Supabase di Frontend:", error)
        return null
      })
  }
  return supabaseClientPromise
}

// Local storage fallback helpers
function getLocalQueues(): Entry[] {
  try {
    const data = localStorage.getItem(STORAGE_KEY)
    if (data) {
      const queues: unknown = JSON.parse(data)
      if (Array.isArray(queues)) return queues as Entry[]
    }
  } catch (e) {
    console.warn("Gagal membaca localStorage:", e)
  }
  return []
}

function saveLocalQueues(queues: Entry[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(queues))
  } catch (e) {
    console.warn("Gagal menyimpan ke localStorage:", e)
  }
}

export const api = {
  async login(identifier: string, password: string): Promise<AuthSession> {
    const session = parseAuthSession(
      await postAuth("login", { identifier, password }),
    )
    if (!session) {
      throw new Error("Respons autentikasi tidak berisi data akun yang valid.")
    }
    storeSession(session)
    return session
  },

  async registerPatientAccount(
    name: string,
    identifier: string,
    whatsapp: string,
    password: string,
    birthDate: string,
  ): Promise<AuthSession> {
    const session = parseAuthSession(
      await postAuth("register", {
        name,
        identifier,
        whatsapp,
        password,
        birthDate,
      }),
    )
    if (!session) {
      throw new Error("Respons pendaftaran tidak berisi data akun yang valid.")
    }
    storeSession(session)
    return session
  },

  async createManagedAccount(account: {
    identifier: string
    authEmail: string
    name: string
    whatsapp: string
    password: string
    role: "staf" | "dokter"
    poly?: string
  }): Promise<void> {
    let response: Response
    try {
      response = await authenticatedFetch(`${API_BASE_URL}/accounts`, {
        method: "POST",
        body: JSON.stringify(account),
      })
    } catch {
      throw new Error("Tidak dapat terhubung ke server autentikasi. Coba lagi.")
    }

    if (!response.ok) {
      throw await responseError(response, "Gagal membuat akun.")
    }
    const payload: unknown = await response.json()
    if (!isRecord(payload) || payload.success !== true) {
      throw new Error("Server tidak mengonfirmasi pembuatan akun.")
    }
  },

  async restoreSession(): Promise<AuthSession | null> {
    if (!authToken) return null
    try {
      const response = await authenticatedFetch(`${API_BASE_URL}/session`)
      if (!response.ok) throw await responseError(response, "Sesi telah berakhir.")
      const session = parseAuthSession(await response.json())
      if (!session) throw new Error("Data sesi tidak valid.")
      storeSession(session)
      return session
    } catch {
      clearStoredSession()
      return null
    }
  },

  async logout(): Promise<void> {
    try {
      if (authToken) {
        await authenticatedFetch(`${API_BASE_URL}/logout`, {
          method: "POST",
        })
      }
    } catch (error) {
      console.warn("Logout server tidak terjangkau; token lokal tetap dihapus.", error)
    } finally {
      clearStoredSession()
    }
  },

  async verifyPasswordReset(
    identifier: string,
    whatsapp: string,
  ): Promise<string> {
    const payload = await postAuth("verify-reset", { identifier, whatsapp })
    if (
      isRecord(payload) &&
      isRecord(payload.data) &&
      typeof payload.data.challengeId === "string"
    ) {
      return payload.data.challengeId
    }
    throw new Error("Respons verifikasi reset tidak valid.")
  },

  async resetPassword(
    challengeId: string,
    newPassword: string,
  ): Promise<void> {
    const payload = await postAuth("reset-password", {
      challengeId,
      newPassword,
    })
    if (!isRecord(payload) || payload.success !== true) {
      throw new Error("Kata sandi gagal diperbarui.")
    }
  },

  /**
   * Cek status koneksi Express Backend & Supabase
   */
  async checkHealth(): Promise<{
    online: boolean
    supabaseConnected: boolean
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/health`, { method: "GET" })
      if (!res.ok) throw new Error("Bad response")
      const json = await res.json()
      return {
        online: true,
        supabaseConnected: Boolean(json.supabaseConnected),
      }
    } catch {
      return { online: false, supabaseConnected: false }
    }
  },

  /**
   * Ambil daftar semua antrean
   */
  async getQueues(): Promise<{
    data: Entry[]
    source: "express" | "local"
  }> {
    let response: Response
    try {
      response = await authenticatedFetch(
        `${API_BASE_URL}/queues${authToken ? "" : "/public"}`,
      )
    } catch {
      return { data: getLocalQueues(), source: "local" }
    }
    if (!response.ok) throw await responseError(response, "Gagal memuat antrean.")
    const json = await response.json()
    if (!json.success || !Array.isArray(json.data)) {
      throw new Error("Format data antrean dari server tidak valid.")
    }
    const queues = json.data.map((entry: Entry & { created_at?: string }) =>
      normalizeEntry(entry),
    )
    saveLocalQueues(queues)
    return { data: queues, source: "express" }
  },

  /**
   * Pendaftaran antrean baru (Online atau Walk-in)
   */
  async register(payload: {
    name: string
    nik: string
    phone: string
    poly: string
    cat: "JKN" | "Umum"
    priority: boolean
    channel: "Online" | "Walk-In"
  }): Promise<Entry> {
    let response: Response | null = null
    try {
      response = await authenticatedFetch(`${API_BASE_URL}/queues/register`, {
        method: "POST",
        body: JSON.stringify(payload),
      })
    } catch {
      // Use the local queue store only when the API cannot be reached.
    }
    if (response) {
      if (!response.ok) {
        throw await responseError(response, "Gagal mendaftarkan antrean.")
      }
      const json = await response.json()
      if (!json.success || !json.data) {
        throw new Error("Respons pendaftaran tidak valid.")
      }
      return requireTicket(normalizeEntry(json.data), payload.poly)
    }

    // Fallback logic lokal
    const local = getLocalQueues()
    const code =
      payload.poly === "Gigi" ? "B" : payload.poly === "Anak" ? "C" : "A"
    let highestNum = 0
    local.forEach((q) => {
      if (q.ticket && q.ticket.startsWith(`${code}-`)) {
        const num = parseInt(q.ticket.split("-")[1], 10)
        if (!isNaN(num) && num > highestNum) highestNum = num
      }
    })
    const nextTicket = `${code}-${String(highestNum + 1).padStart(3, "0")}`

    const newItem: Entry = {
      id: Date.now(),
      name: payload.name,
      nik: payload.nik,
      phone: payload.phone,
      poly: payload.poly,
      cat: payload.cat,
      priority: payload.priority,
      channel: payload.channel,
      ticket: nextTicket,
      status: "Menunggu",
      timestamp: Date.now(),
    }
    const updated = [...local, newItem]
    saveLocalQueues(updated)
    return newItem
  },

  /**
   * Panggil antrean berikutnya berdasarkan prioritas
   */
  async callNext(polyCode?: string): Promise<Entry | null> {
    let response: Response | null = null
    try {
      response = await authenticatedFetch(`${API_BASE_URL}/queues/call-next`, {
        method: "POST",
        body: JSON.stringify({ polyCode }),
      })
    } catch {
      // Backend offline; use the local queue store.
    }

    if (response) {
      if (response.status === 404) return null
      if (!response.ok) {
        throw await responseError(response, "Gagal memanggil antrean berikutnya.")
      }
      const json = await response.json()
      if (json.success && json.data) return normalizeEntry(json.data)
      throw new Error(json.message || "Gagal memanggil antrean berikutnya.")
    }

    // Local fallback
    const local = getLocalQueues()
    const active = local.filter((q) => q.ticket && q.status !== "Selesai")
    const waiting = active
      .filter(
        (q) =>
          q.status === "Menunggu" &&
          (!polyCode || q.ticket?.startsWith(polyCode)),
      )
      .sort(
        (a, b) =>
          Number(b.priority) - Number(a.priority) ||
          (a.timestamp ?? a.id) - (b.timestamp ?? b.id),
      )[0]

    if (!waiting) return null

    const updated = local.map((q) => {
      if (
        q.status === "Dipanggil" &&
        (!polyCode || q.ticket?.startsWith(`${polyCode}-`))
      ) {
        return { ...q, status: "Selesai" as const }
      }
      if (q.id === waiting.id) return { ...q, status: "Dipanggil" as const }
      return q
    })
    saveLocalQueues(updated)
    return { ...waiting, status: "Dipanggil" }
  },

  async updateQueueStatus(
    id: number,
    status: Extract<QueueStatus, "Selesai" | "Dilewati">,
  ): Promise<void> {
    let response: Response | null = null
    try {
      response = await authenticatedFetch(`${API_BASE_URL}/queues/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      })
    } catch {
      // Backend offline; use the local queue store.
    }

    if (response) {
      const json = await response.json()
      if (!response.ok || !json.success) {
        throw new Error(json.message || "Gagal memperbarui status antrean.")
      }
      return
    }

    const local = getLocalQueues()
    let found = false
    const updated = local.map((entry) => {
      if (entry.id !== id) return entry
      found = true
      return { ...entry, status }
    })
    if (!found) throw new Error("Antrean tidak ditemukan.")
    saveLocalQueues(updated)
  },

  /**
   * Validasi data pasien walk-in dan terbitkan tiket
   */
  async validateWalkIn(
    id: number,
    payload: Partial<Entry>,
  ): Promise<Entry> {
    let response: Response | null = null
    try {
      response = await authenticatedFetch(`${API_BASE_URL}/queues/${id}/validate`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      })
    } catch {
      // Use the local queue store only when the API cannot be reached.
    }
    if (response) {
      if (!response.ok) {
        throw await responseError(response, "Gagal memvalidasi data pasien.")
      }
      const json = await response.json()
      if (!json.success || !json.data) {
        throw new Error("Respons validasi pasien tidak valid.")
      }
      return requireTicket(normalizeEntry(json.data), payload.poly ?? "Umum")
    }

    const local = getLocalQueues()
    const poly = payload.poly || "Umum"
    const code = poly === "Gigi" ? "B" : poly === "Anak" ? "C" : "A"

    let highestNum = 0
    local.forEach((q) => {
      if (q.ticket && q.ticket.startsWith(`${code}-`)) {
        const num = parseInt(q.ticket.split("-")[1], 10)
        if (!isNaN(num) && num > highestNum) highestNum = num
      }
    })
    const ticket = `${code}-${String(highestNum + 1).padStart(3, "0")}`

    let updatedEntry: Entry | null = null
    const updated = local.map((q) => {
      if (q.id !== id) return q
      const validatedEntry = requireTicket(
        {
          ...q,
          ...payload,
          ticket,
        },
        poly,
      )
      updatedEntry = validatedEntry
      return validatedEntry
    })
    if (!updatedEntry) throw new Error("Data pasien walk-in tidak ditemukan.")
    saveLocalQueues(updated)
    return updatedEntry
  },

  /**
   * Reset fallback lokal ke antrean kosong.
   */
  resetLocal(): Entry[] {
    saveLocalQueues([])
    return []
  },

  async resetQueues(): Promise<Entry[]> {
    let response: Response
    try {
      response = await authenticatedFetch(`${API_BASE_URL}/queues/reset`, {
        method: "POST",
      })
    } catch {
      saveLocalQueues([])
      return []
    }
    if (!response.ok) {
      throw await responseError(response, "Gagal mereset antrean.")
    }
    const json = await response.json()
    if (!json.success) throw new Error("Server gagal mereset antrean.")
    saveLocalQueues([])
    return []
  },

  /**
   * Berlangganan Supabase Realtime jika Supabase frontend aktif
   */
  subscribeRealtime(
    onUpdate: () => void,
    onConnectionChange?: (connected: boolean) => void,
  ): () => void {
    if (
      !SUPABASE_URL ||
      !SUPABASE_ANON_KEY ||
      SUPABASE_URL.includes("your-project-id")
    ) {
      return () => {}
    }

    let active = true
    let client: SupabaseClient | null = null
    let channel: RealtimeChannel | null = null

    void getSupabaseClient().then((supabase) => {
      if (!active) return
      if (!supabase) {
        onConnectionChange?.(false)
        return
      }

      client = supabase
      try {
        channel = supabase
          .channel("public:queues")
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "queues" },
            () => {
              onUpdate()
            },
          )
          .subscribe((status) => {
            onConnectionChange?.(status === "SUBSCRIBED")
          })
      } catch (error) {
        console.warn("Realtime subscription error:", error)
        onConnectionChange?.(false)
      }
    })

    return () => {
      active = false
      if (channel && client) void client.removeChannel(channel)
    }
  },
}
