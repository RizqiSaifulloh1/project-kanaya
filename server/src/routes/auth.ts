import { Router, Request, Response } from "express"

import {
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto"
import type { NextFunction } from "express"

import {
  createSupabaseAuthClient,
  isSupabaseAuthConfigured,
  isSupabaseConfigured,
  supabase,
} from "../supabase.js"

type AccountRole = "pasien" | "staf" | "dokter" | "admin"

interface AuthAccount {
  id: string

  identifier: string
  whatsapp: string
  birthDate?: string
  name: string

  role: AccountRole
  poly?: string
}

interface Account extends AuthAccount {
  salt: Buffer
  passwordHash: Buffer
}

interface SupabaseAccountProfile extends AuthAccount {
  authEmail: string
}

function isAccountRole(value: unknown): value is AccountRole {
  return (
    value === "pasien" ||
    value === "staf" ||
    value === "dokter" ||
    value === "admin"
  )
}

const demoCredentials = [
  {
    id: "demo-admin",
    identifier: "admin@nayaka.test",
    whatsapp: "081355500000",
    password: "Admin123!",
    name: "Administrator Klinik",
    role: "admin",
  },
  {
    id: "demo-staff",

    identifier: "PETUGAS001",
    whatsapp: "081355500001",
    password: "Staf123!",

    name: "Petugas Klinik",

    role: "staf",
  },

  {
    id: "demo-doctor",

    identifier: "dokter@nayaka.test",
    whatsapp: "081355500002",
    password: "Dokter123!",

    name: "dr. Siti Rahma",

    role: "dokter",

    poly: "Umum",
  },
] as const

interface ResetChallenge {
  accountId: string
  expiresAt: number
}

const resetChallenges = new Map<string, ResetChallenge>()
const sessions = new Map<string, { accountId: string; expiresAt: number }>()
const failedAttempts = new Map<string, number[]>()
const RATE_LIMIT_WINDOW_MS = 60_000
const MAX_FAILED_ATTEMPTS = 5
const SESSION_TTL_MS = 8 * 60 * 60 * 1000

declare global {
  namespace Express {
    interface Request {
      authAccount?: AuthAccount
      authToken?: string
      authRefreshToken?: string
    }
  }
}

function rateLimitKey(req: Request, action: string, accountKey: string): string {
  return `${action}:${req.socket.remoteAddress ?? "unknown"}:${accountKey}`
}

function isRateLimited(key: string, now = Date.now()): boolean {
  for (const [storedKey, attempts] of failedAttempts) {
    const active = attempts.filter(
      (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS,
    )
    if (active.length === 0) failedAttempts.delete(storedKey)
    else failedAttempts.set(storedKey, active)
  }
  const activeAttempts = (failedAttempts.get(key) ?? []).filter(
    (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS,
  )
  failedAttempts.set(key, activeAttempts)
  return activeAttempts.length >= MAX_FAILED_ATTEMPTS
}

function recordFailedAttempt(key: string): void {
  const now = Date.now()
  const activeAttempts = (failedAttempts.get(key) ?? []).filter(
    (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS,
  )
  failedAttempts.set(key, [...activeAttempts, now])
}

function clearFailedAttempts(key: string): void {
  failedAttempts.delete(key)
}

function normalizeWhatsApp(value: string): string {
  const digits = value.replace(/\D/g, "")
  if (digits.startsWith("62")) return `0${digits.slice(2)}`
  if (digits.startsWith("8")) return `0${digits}`
  return digits
}

function sanitizeUserText(value: string): string {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
}

function createAccount(
  account: Omit<AuthAccount, "salt" | "passwordHash"> & { password: string },
): Account {
  const salt = randomBytes(16)

  return {
    id: account.id,

    identifier: account.identifier,

    whatsapp: account.whatsapp,

    birthDate: account.birthDate,

    name: account.name,

    role: account.role,

    poly: account.poly,

    salt,

    passwordHash: scryptSync(account.password, salt, 64),
  }
}

const accountProfileColumns =
  "auth_user_id, identifier, auth_email, whatsapp, name, role, poly"

function parseSupabaseAccountProfile(
  value: unknown,
): SupabaseAccountProfile | null {
  if (typeof value !== "object" || value === null) return null
  const profile = value as Record<string, unknown>
  if (
    typeof profile.auth_user_id !== "string" ||
    typeof profile.identifier !== "string" ||
    typeof profile.auth_email !== "string" ||
    typeof profile.whatsapp !== "string" ||
    typeof profile.name !== "string" ||
    !isAccountRole(profile.role) ||
    (profile.poly !== null && typeof profile.poly !== "string")
  ) {
    return null
  }

  return {
    id: profile.auth_user_id,
    identifier: profile.identifier,
    authEmail: profile.auth_email,
    whatsapp: profile.whatsapp,
    name: profile.name,
    role: profile.role,
    ...(typeof profile.poly === "string" ? { poly: profile.poly } : {}),
  }
}

async function findSupabaseProfileByIdentifier(
  identifier: string,
): Promise<SupabaseAccountProfile | null> {
  if (!supabase) return null
  const byIdentifier = await supabase
    .from("account_profiles")
    .select(accountProfileColumns)
    .eq("identifier", identifier)
    .maybeSingle()
  if (byIdentifier.error) throw byIdentifier.error
  if (byIdentifier.data) return parseSupabaseAccountProfile(byIdentifier.data)

  const byEmail = await supabase
    .from("account_profiles")
    .select(accountProfileColumns)
    .eq("auth_email", identifier)
    .maybeSingle()
  if (byEmail.error) throw byEmail.error
  return parseSupabaseAccountProfile(byEmail.data)
}

async function findSupabaseProfileByUserId(
  userId: string,
): Promise<SupabaseAccountProfile | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from("account_profiles")
    .select(accountProfileColumns)
    .eq("auth_user_id", userId)
    .maybeSingle()
  if (error) throw error
  return parseSupabaseAccountProfile(data)
}

const memoryAccounts: Account[] = isSupabaseConfigured
  ? []
  : demoCredentials
      .filter(
        (account) =>
          process.env.NODE_ENV !== "production" || account.role !== "admin",
      )
      .map((account) =>
        createAccount({
          ...account,

          identifier: account.identifier.toLowerCase(),
        }),
      )

export const authRouter = Router()

export function logDemoAccounts(): void {
  if (isSupabaseConfigured || process.env.NODE_ENV === "production") return

  console.log("🧪 [Auth] Akun demo Memory Mode (khusus pengembangan):")

  console.table(
    demoCredentials.map(({ identifier, whatsapp, password, role }) => ({
      identifier,

      whatsapp,

      password,

      role,
    })),
  )
}

function sendUnsupportedSupabaseAuth(res: Response): void {
  res.status(503).json({
    success: false,
    message:
      "SUPABASE_ANON_KEY dan SUPABASE_SERVICE_ROLE_KEY wajib dikonfigurasi untuk autentikasi Supabase.",
  })
}

function sendUnsupportedSupabasePatientRegistration(res: Response): void {
  res.status(503).json({
    success: false,
    message: "Pendaftaran akun pasien melalui Supabase belum dikonfigurasi.",
  })
}

function sendUnsupportedSupabasePasswordReset(res: Response): void {
  res.status(503).json({
    success: false,
    message:
      "Pemulihan kata sandi melalui formulir belum dikonfigurasi untuk Supabase. Hubungi admin klinik.",
  })
}

function sendSession(res: Response, account: Account, status = 200): void {
  const now = Date.now()
  for (const [sessionToken, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(sessionToken)
  }
  const token = randomBytes(32).toString("hex")
  sessions.set(token, {
    accountId: account.id,
    expiresAt: now + SESSION_TTL_MS,
  })
  res.status(status).json({
    success: true,

    data: {
      sessionToken: token,
      user: {
        id: account.id,

        identifier: account.identifier,

        name: account.name,

        role: account.role,

        ...(account.poly ? { poly: account.poly } : {}),
      },
    },
  })
}

function sendSupabaseSession(
  res: Response,
  profile: SupabaseAccountProfile,
  session: { access_token: string; refresh_token: string },
  status = 200,
): void {
  res.status(status).json({
    success: true,
    data: {
      sessionToken: session.access_token,
      refreshToken: session.refresh_token,
      user: {
        id: profile.id,
        identifier: profile.identifier,
        name: profile.name,
        role: profile.role,
        ...(profile.poly ? { poly: profile.poly } : {}),
      },
    },
  })
}

export function requireRoles(...roles: AccountRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void (async () => {
      const token = req.header("authorization")?.match(/^Bearer (\S+)$/)?.[1]
      if (!token || token.length > 8192) {
        res.status(401).json({
          success: false,
          message: "Silakan masuk untuk melanjutkan.",
        })
        return
      }

      const session = sessions.get(token)
      let account: AuthAccount | undefined
      if (session && session.expiresAt > Date.now()) {
        account = memoryAccounts.find((item) => item.id === session.accountId)
      } else if (session) {
        sessions.delete(token)
      }

      let authenticatedToken = token
      let authenticatedRefreshToken =
        req.header("x-refresh-token")?.slice(0, 4096) ?? ""

      if (!account && isSupabaseConfigured) {
        if (!isSupabaseAuthConfigured || !supabase) {
          sendUnsupportedSupabaseAuth(res)
          return
        }

        const { data: userData, error: userError } =
          await supabase.auth.getUser(token)
        let user = userError ? null : userData.user

        if (!user && authenticatedRefreshToken) {
          const { data, error } = await createSupabaseAuthClient().auth.refreshSession({
            refresh_token: authenticatedRefreshToken,
          })
          if (!error && data.session && data.user) {
            user = data.user
            authenticatedToken = data.session.access_token
            authenticatedRefreshToken = data.session.refresh_token
            res.setHeader("X-Auth-Token", authenticatedToken)
            res.setHeader("X-Auth-Refresh-Token", authenticatedRefreshToken)
          }
        }

        if (!user) {
          res.status(401).json({
            success: false,
            message: "Sesi tidak valid atau telah berakhir. Silakan masuk kembali.",
          })
          return
        }

        account = (await findSupabaseProfileByUserId(user.id)) ?? undefined
      }

      if (!account) {
        res.status(401).json({
          success: false,
          message: "Sesi tidak lagi berlaku.",
        })
        return
      }
      if (!roles.includes(account.role)) {
        res.status(403).json({
          success: false,
          message: "Peran Anda tidak diizinkan untuk tindakan ini.",
        })
        return
      }

      req.authAccount = account
      req.authToken = authenticatedToken
      req.authRefreshToken = authenticatedRefreshToken || undefined
      next()
    })().catch(next)
  }
}

authRouter.get("/session", requireRoles("pasien", "staf", "dokter", "admin"), (req, res) => {
  const account = req.authAccount
  if (!account) {
    res.status(401).json({ success: false, message: "Sesi tidak lagi berlaku." })
    return
  }
  res.json({
    success: true,
    data: {
      sessionToken: req.authToken,
      ...(req.authRefreshToken ? { refreshToken: req.authRefreshToken } : {}),
      user: {
        id: account.id,
        identifier: account.identifier,
        name: account.name,
        role: account.role,
        ...(account.poly ? { poly: account.poly } : {}),
      },
    },
  })
})

authRouter.post("/logout", requireRoles("pasien", "staf", "dokter", "admin"), (req, res) => {
  if (req.authToken && sessions.has(req.authToken)) {
    sessions.delete(req.authToken)
    res.json({ success: true })
    return
  }
  if (isSupabaseAuthConfigured && supabase && req.authAccount) {
    void supabase.auth.admin
      .signOut(req.authAccount.id, "local")
      .then(({ error }) => {
        if (error) {
          console.error("Gagal mencabut sesi Supabase:", error.message)
          res.status(500).json({
            success: false,
            message: "Sesi gagal dicabut dari Supabase.",
          })
          return
        }
        res.json({ success: true })
      })
      .catch((error: unknown) => {
        console.error("Gagal mencabut sesi Supabase:", error)
        res.status(500).json({
          success: false,
          message: "Sesi gagal dicabut dari Supabase.",
        })
      })
    return
  }
  res.json({ success: true })
})

authRouter.post(
  "/accounts",
  requireRoles("admin"),
  (req: Request, res: Response, next: NextFunction): void => {
    const role = req.body?.role
    const identifier =
      typeof req.body?.identifier === "string"
        ? req.body.identifier.trim().toLowerCase()
        : ""
    const authEmail =
      role === "dokter"
        ? identifier
        : typeof req.body?.authEmail === "string"
          ? req.body.authEmail.trim().toLowerCase()
          : ""
    const name =
      typeof req.body?.name === "string" ? sanitizeUserText(req.body.name) : ""
    const whatsapp =
      typeof req.body?.whatsapp === "string"
        ? normalizeWhatsApp(req.body.whatsapp)
        : ""
    const password =
      typeof req.body?.password === "string" ? req.body.password : ""
    const poly =
      typeof req.body?.poly === "string" ? req.body.poly.trim() : ""

    if (role !== "staf" && role !== "dokter") {
      res.status(400).json({
        success: false,
        message: "Role akun baru harus staf atau dokter.",
      })
      return
    }

    const validIdentifier =
      role === "staf"
        ? /^[a-z0-9._-]{3,30}$/.test(identifier)
        : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier)
    if (!validIdentifier) {
      res.status(400).json({
        success: false,
        message:
          role === "staf"
            ? "ID petugas harus 3–30 karakter dan hanya berisi huruf, angka, titik, garis bawah, atau tanda hubung."
            : "Email dokter tidak valid.",
      })
      return
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authEmail)) {
      res.status(400).json({
        success: false,
        message: "Email login akun tidak valid.",
      })
      return
    }

    if (/\d/.test(name)) {
      res.status(400).json({
        success: false,
        message: "Nama tidak bisa diisi angka, silakan gunakan huruf saja.",
      })
      return
    }

    if (!/^[\p{L}.,'\- ]+$/u.test(name)) {
      res.status(400).json({
        success: false,
        message:
          "Nama hanya boleh berisi huruf, spasi, titik, koma, petik tunggal, atau tanda hubung.",
      })
      return
    }

    if (name.length < 3 || name.length > 120) {
      res.status(400).json({
        success: false,
        message: "Nama harus terdiri dari 3–120 karakter.",
      })
      return
    }

    if (!/^08\d{8,11}$/.test(whatsapp)) {
      res.status(400).json({
        success: false,
        message: "Nomor WhatsApp harus berformat 08 dan terdiri dari 10–13 digit.",
      })
      return
    }

    if (password.length < 8 || password.length > 128) {
      res.status(400).json({
        success: false,
        message: "Kata sandi harus terdiri dari 8–128 karakter.",
      })
      return
    }

    if (role === "dokter" && !["Umum", "Gigi", "Anak"].includes(poly)) {
      res.status(400).json({
        success: false,
        message: "Poli dokter tidak valid.",
      })
      return
    }

    if (memoryAccounts.some((account) => account.identifier === identifier)) {
      res.status(409).json({
        success: false,
        message: "ID petugas atau email tersebut sudah terdaftar.",
      })
      return
    }

    if (isSupabaseConfigured) {
      if (!isSupabaseAuthConfigured || !supabase) {
        sendUnsupportedSupabaseAuth(res)
        return
      }

      void (async () => {
        const existingIdentifier =
          await findSupabaseProfileByIdentifier(identifier)
        const existingEmail = await findSupabaseProfileByIdentifier(authEmail)
        if (existingIdentifier || existingEmail) {
          res.status(409).json({
            success: false,
            message: "ID petugas atau email tersebut sudah terdaftar.",
          })
          return
        }

        const { data: authData, error: authError } =
          await supabase.auth.admin.createUser({
            email: authEmail,
            password,
            email_confirm: true,
            user_metadata: { name, whatsapp },
          })
        if (authError || !authData.user) {
          if (authError) {
            console.error(
              "Supabase menolak pembuatan akun Auth:",
              authError.message,
            )
          }
          res.status(400).json({
            success: false,
            message:
              "Supabase gagal membuat akun. Periksa email dan konfigurasi Auth.",
          })
          return
        }

        const { error: profileError } = await supabase
          .from("account_profiles")
          .insert({
            auth_user_id: authData.user.id,
            identifier,
            auth_email: authEmail,
            name,
            whatsapp,
            role,
            poly: role === "dokter" ? poly : null,
          })

        if (profileError) {
          const { error: cleanupError } =
            await supabase.auth.admin.deleteUser(authData.user.id)
          if (cleanupError) {
            console.error(
              "Gagal membersihkan user Auth setelah penyimpanan profil gagal:",
              cleanupError.message,
            )
            res.status(500).json({
              success: false,
              message:
                "Profil akun gagal disimpan dan akun Auth tidak dapat dibersihkan. Hubungi administrator Supabase.",
            })
            return
          }
          if (profileError.code === "23505") {
            res.status(409).json({
              success: false,
              message: "ID petugas atau email tersebut sudah terdaftar.",
            })
            return
          }
          console.error(
            "Gagal menyimpan profil akun Supabase:",
            profileError.message,
          )
          res.status(500).json({
            success: false,
            message: "Profil akun gagal disimpan ke Supabase.",
          })
          return
        }

        res.status(201).json({ success: true })
      })().catch(next)
      return
    }

    const account = createAccount({
      id: randomUUID(),
      identifier,
      whatsapp,
      password,
      name,
      role,
      ...(role === "dokter" ? { poly } : {}),
    })
    memoryAccounts.push(account)

    res.status(201).json({
      success: true,
      data: {
        id: account.id,
        identifier: account.identifier,
        name: account.name,
        role: account.role,
        ...(account.poly ? { poly: account.poly } : {}),
      },
    })
  },
)

async function loginWithSupabase(req: Request, res: Response): Promise<void> {
  if (!isSupabaseAuthConfigured || !supabase) {
    sendUnsupportedSupabaseAuth(res)
    return
  }

  const identifier =
    typeof req.body?.identifier === "string"
      ? req.body.identifier.trim().toLowerCase()
      : ""
  const password =
    typeof req.body?.password === "string" ? req.body.password : ""
  const attemptKey = rateLimitKey(req, "login", identifier || "unknown")

  if (isRateLimited(attemptKey)) {
    res.status(429).json({
      success: false,
      message: "Terlalu banyak percobaan gagal. Coba lagi dalam satu menit.",
    })
    return
  }
  if (!identifier || !password || identifier.length > 254 || password.length > 128) {
    res.status(400).json({
      success: false,
      message: "ID/email dan kata sandi wajib diisi dengan format yang valid.",
    })
    return
  }

  const profile = await findSupabaseProfileByIdentifier(identifier)
  if (!profile || profile.role === "pasien") {
    recordFailedAttempt(attemptKey)
    res.status(401).json({
      success: false,
      message: "Kredensial tidak ditemukan atau tidak sesuai.",
    })
    return
  }

  const { data, error } = await createSupabaseAuthClient().auth.signInWithPassword({
    email: profile.authEmail,
    password,
  })
  if (error || !data.session || data.user.id !== profile.id) {
    recordFailedAttempt(attemptKey)
    res.status(401).json({
      success: false,
      message: "Kredensial tidak ditemukan atau tidak sesuai.",
    })
    return
  }

  clearFailedAttempts(attemptKey)
  sendSupabaseSession(res, profile, {
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  })
}

authRouter.post("/login", (req: Request, res: Response, next: NextFunction): void => {
  if (isSupabaseConfigured) {
    void loginWithSupabase(req, res).catch(next)
    return
  }

  const identifier =
    typeof req.body?.identifier === "string"
      ? req.body.identifier.trim().toLowerCase()
      : ""
  const password =
    typeof req.body?.password === "string" ? req.body.password : ""
  const attemptKey = rateLimitKey(req, "login", identifier || "unknown")

  if (isRateLimited(attemptKey)) {
    res.status(429).json({
      success: false,
      message: "Terlalu banyak percobaan gagal. Coba lagi dalam satu menit.",
    })
    return
  }

  if (!identifier) {
    res
      .status(400)
      .json({
        success: false,
        message: "NIK, ID petugas, atau email wajib diisi.",
      })

    return
  }

  if (!password) {
    res.status(400).json({ success: false, message: "Kata sandi wajib diisi." })

    return
  }

  if (identifier.length > 254 || password.length > 128) {
    res
      .status(400)
      .json({
        success: false,
        message: "Input login melebihi batas yang diizinkan.",
      })

    return
  }

  const account = memoryAccounts.find((item) => item.identifier === identifier)

  if (!account || account.passwordHash.length !== 64) {
    recordFailedAttempt(attemptKey)
    res
      .status(401)
      .json({
        success: false,
        message: "Kredensial tidak ditemukan atau tidak sesuai.",
      })

    return
  }

  const passwordHash = scryptSync(password, account.salt, 64)

  if (!timingSafeEqual(passwordHash, account.passwordHash)) {
    recordFailedAttempt(attemptKey)
    res
      .status(401)
      .json({
        success: false,
        message: "Kredensial tidak ditemukan atau tidak sesuai.",
      })

    return
  }

  clearFailedAttempts(attemptKey)
  sendSession(res, account)
})

authRouter.post("/register", (req: Request, res: Response): void => {
  if (isSupabaseConfigured) {
    sendUnsupportedSupabasePatientRegistration(res)

    return
  }

  const name =
    typeof req.body?.name === "string" ? sanitizeUserText(req.body.name) : ""

  const identifier =
    typeof req.body?.identifier === "string"
      ? req.body.identifier.trim().toLowerCase()
      : ""

  const whatsapp =
    typeof req.body?.whatsapp === "string"
      ? normalizeWhatsApp(req.body.whatsapp)
      : ""

  const birthDate =
    typeof req.body?.birthDate === "string" ? req.body.birthDate : ""

  const password =
    typeof req.body?.password === "string" ? req.body.password : ""

  if (name.length < 3) {
    res
      .status(400)
      .json({ success: false, message: "Nama lengkap minimal 3 karakter." })

    return
  }

  if (!/^\d{16}$/.test(identifier)) {
    res
      .status(400)
      .json({
        success: false,
        message: "NIK harus terdiri dari 16 digit angka.",
      })

    return
  }

  if (!/^08\d{8,11}$/.test(whatsapp)) {
    res.status(400).json({
      success: false,
      message: "Nomor WhatsApp harus berformat 08 dan terdiri dari 10–13 digit.",
    })

    return
  }

  const parsedBirthDate = new Date(`${birthDate}T00:00:00.000Z`)
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(birthDate) ||
    Number.isNaN(parsedBirthDate.getTime()) ||
    parsedBirthDate.toISOString().slice(0, 10) !== birthDate ||
    birthDate > new Date().toISOString().slice(0, 10)
  ) {
    res.status(400).json({
      success: false,
      message: "Tanggal lahir wajib diisi dengan tanggal yang valid.",
    })

    return
  }

  if (password.length < 8 || password.length > 128) {
    res
      .status(400)
      .json({
        success: false,
        message: "Kata sandi harus terdiri dari 8–128 karakter.",
      })

    return
  }

  if (memoryAccounts.some((account) => account.identifier === identifier)) {
    res
      .status(409)
      .json({ success: false, message: "NIK tersebut sudah terdaftar." })

    return
  }

  const account = createAccount({
    id: randomUUID(),

    identifier,

    whatsapp,

    birthDate,

    password,

    name,

    role: "pasien",
  })

  memoryAccounts.push(account)

  sendSession(res, account, 201)
})

authRouter.post("/verify-reset", (req: Request, res: Response): void => {
  if (isSupabaseConfigured) {
    sendUnsupportedSupabasePasswordReset(res)

    return
  }

  const identifier =
    typeof req.body?.identifier === "string"
      ? req.body.identifier.trim().toLowerCase()
      : ""
  const whatsapp =
    typeof req.body?.whatsapp === "string"
      ? normalizeWhatsApp(req.body.whatsapp)
      : ""
  const attemptKey = rateLimitKey(req, "verify-reset", identifier || "unknown")

  if (isRateLimited(attemptKey)) {
    res.status(429).json({
      success: false,
      message: "Terlalu banyak percobaan gagal. Coba lagi dalam satu menit.",
    })
    return
  }

  if (
    !identifier ||
    !/^08\d{8,11}$/.test(whatsapp) ||
    identifier.length > 254
  ) {
    res.status(400).json({
      success: false,
      message: "Data identitas atau nomor WhatsApp tidak sesuai.",
    })

    return
  }

  const account = memoryAccounts.find(
    (item) =>
      item.identifier === identifier &&
      normalizeWhatsApp(item.whatsapp) === whatsapp,
  )

  if (!account) {
    recordFailedAttempt(attemptKey)
    res.status(400).json({
      success: false,
      message: "Data identitas atau nomor WhatsApp tidak sesuai.",
    })

    return
  }
  clearFailedAttempts(attemptKey)

  const now = Date.now()
  for (const [challengeId, challenge] of resetChallenges) {
    if (challenge.expiresAt <= now) resetChallenges.delete(challengeId)
  }

  const challengeId = randomUUID()
  resetChallenges.set(challengeId, {
    accountId: account.id,
    expiresAt: now + 10 * 60 * 1000,
  })

  res.json({
    success: true,
    data: { challengeId, expiresInSeconds: 600 },
  })
})

authRouter.post("/reset-password", (req: Request, res: Response): void => {
  if (isSupabaseConfigured) {
    sendUnsupportedSupabasePasswordReset(res)

    return
  }

  const challengeId =
    typeof req.body?.challengeId === "string" ? req.body.challengeId : ""
  const newPassword =
    typeof req.body?.newPassword === "string" ? req.body.newPassword : ""
  const attemptKey = rateLimitKey(
    req,
    "reset-password",
    challengeId || "unknown",
  )

  if (isRateLimited(attemptKey)) {
    res.status(429).json({
      success: false,
      message: "Terlalu banyak percobaan gagal. Coba lagi dalam satu menit.",
    })
    return
  }

  if (newPassword.length < 8 || newPassword.length > 128) {
    recordFailedAttempt(attemptKey)
    res.status(400).json({
      success: false,
      message: "Kata sandi baru harus terdiri dari 8–128 karakter.",
    })

    return
  }

  const challenge = resetChallenges.get(challengeId)
  if (!challenge || challenge.expiresAt <= Date.now()) {
    resetChallenges.delete(challengeId)
    recordFailedAttempt(attemptKey)
    res.status(400).json({
      success: false,
      message: "Sesi reset tidak valid atau telah kedaluwarsa. Mulai ulang proses reset.",
    })

    return
  }

  const accountIndex = memoryAccounts.findIndex(
    (account) => account.id === challenge.accountId,
  )
  const account = memoryAccounts[accountIndex]
  if (!account) {
    resetChallenges.delete(challengeId)
    recordFailedAttempt(attemptKey)
    res.status(400).json({
      success: false,
      message: "Akun tidak ditemukan. Mulai ulang proses reset.",
    })

    return
  }

  const salt = randomBytes(16)
  memoryAccounts[accountIndex] = {
    ...account,
    salt,
    passwordHash: scryptSync(newPassword, salt, 64),
  }
  resetChallenges.delete(challengeId)
  clearFailedAttempts(attemptKey)
  for (const [token, session] of sessions) {
    if (session.accountId === account.id) sessions.delete(token)
  }

  res.json({
    success: true,
    message: "Kata sandi berhasil diperbarui! Silakan masuk kembali.",
  })
})
