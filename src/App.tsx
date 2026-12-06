import { lazy, Suspense, useState, useEffect, useCallback } from "react"
import type { Role, Entry, Cat } from "./types/queue"
import type { AuthRole, AuthSession } from "./types/auth"
import { api } from "./services/api"
import { Shell } from "./components/ui/Shell"
import { Landing } from "./views/Landing"
import type { AuthMode } from "./views/AuthModal"

const AuthModal = lazy(() =>
  import("./views/AuthModal").then((module) => ({ default: module.AuthModal })),
)
const PublicMonitor = lazy(() =>
  import("./views/PublicMonitor").then((module) => ({
    default: module.PublicMonitor,
  })),
)
const PatientView = lazy(() =>
  import("./views/PatientView").then((module) => ({
    default: module.PatientView,
  })),
)
const StaffView = lazy(() =>
  import("./views/StaffView").then((module) => ({ default: module.StaffView })),
)
const SystemMonitor = lazy(() =>
  import("./views/SystemMonitor").then((module) => ({
    default: module.SystemMonitor,
  })),
)
const DoctorView = lazy(() =>
  import("./views/DoctorView").then((module) => ({
    default: module.DoctorView,
  })),
)
const AdminView = lazy(() =>
  import("./views/AdminView").then((module) => ({
    default: module.AdminView,
  })),
)

function ViewLoading() {
  return (
    <div
      className="flex min-h-48 items-center justify-center text-sm text-slate-500"
      role="status"
    >
      Memuat tampilan...
    </div>
  )
}

const roleMap: Record<AuthRole, Role> = {
  pasien: "patient",
  staf: "staff",
  dokter: "doctor",
  admin: "admin",
}

const dashboardPaths: Record<AuthRole, string> = {
  pasien: "/dashboard-pasien",
  staf: "/dashboard-loket",
  dokter: "/dashboard-dokter",
  admin: "/dashboard-admin",
}

const pathRoles: Record<string, AuthRole> = {
  "/dashboard-pasien": "pasien",
  "/dashboard-loket": "staf",
  "/dashboard-dokter": "dokter",
  "/dashboard-admin": "admin",
}

const SESSION_EXPIRED_EVENT = "nayaka:session-expired"

const dashboardVisuals: Record<
  Role,
  { backgroundImage: string; welcomeTitle: string; welcomeDescription: string }
> = {
  patient: {
    backgroundImage: "/images/bg-pasien.jpg",
    welcomeTitle: "Selamat Datang di Layanan Pasien",
    welcomeDescription:
      "Ambil nomor antrean, pantau estimasi waktu tunggu, dan cek status panggilan poli Anda.",
  },
  staff: {
    backgroundImage: "/images/bg-staf.jpg",
    welcomeTitle: "Portal Operasional Loket Pendaftaran",
    welcomeDescription:
      "Kelola verifikasi kedatangan pasien, pendaftaran langsung, dan pengaturan antrean loket.",
  },
  doctor: {
    backgroundImage: "/images/bg-dokter.jpg",
    welcomeTitle: "Panel Pemeriksaan Dokter — 3 Poli Layanan",
    welcomeDescription:
      "Kelola pemanggilan pasien secara terpisah untuk Poli Umum, Poli Gigi, dan Poli Anak.",
  },
  admin: {
    backgroundImage: "/images/bg-staf.jpg",
    welcomeTitle: "Administrasi Akun Klinik",
    welcomeDescription:
      "Buat dan kelola akun petugas loket serta dokter yang berwenang menggunakan sistem.",
  },
  system: {
    backgroundImage: "/images/bg-dokter.jpg",
    welcomeTitle: "Panel Pemeriksaan Dokter — 3 Poli Layanan",
    welcomeDescription:
      "Kelola pemanggilan pasien secara terpisah untuk Poli Umum, Poli Gigi, dan Poli Anak.",
  },
}

export default function App() {
  const [authSession, setAuthSession] = useState<AuthSession | null>(null)
  const role = authSession ? roleMap[authSession.user.role] : null
  const [path, setPath] = useState(window.location.pathname)
  const [authReady, setAuthReady] = useState(false)
  const [showLanding, setShowLanding] = useState(window.location.pathname === "/")
  const [tab, setTab] = useState<"main" | "display">("main")
  const [queue, setQueue] = useState<Entry[]>([])
  const [backendOnline, setBackendOnline] = useState<boolean>(false)
  const [supabaseConnected, setSupabaseConnected] = useState<boolean>(false)
  const [authMode, setAuthMode] = useState<AuthMode | null>(null)

  const navigate = useCallback((nextPath: string, replace = false) => {
    if (replace) window.history.replaceState(null, "", nextPath)
    else window.history.pushState(null, "", nextPath)
    setPath(nextPath)
  }, [])

  const handleLogin = useCallback((session: AuthSession) => {
    setAuthSession(session)
    setShowLanding(false)
    setAuthMode(null)
    setTab("main")
    const target = dashboardPaths[session.user.role]
    window.history.replaceState(null, "", target)
    setPath(target)
  }, [])

  const handleCloseAuth = useCallback(() => setAuthMode(null), [])

  // 1. Sinkronisasi data antrean dari API / Local
  const loadQueues = useCallback(async () => {
    try {
      const res = await api.getQueues()
      if (res && res.data) {
        setQueue(res.data)
      }
    } catch (e) {
      console.warn("Gagal memuat antrean:", e)
    }
  }, [])

  // 2. Cek status Backend Express & Supabase
  const checkHealth = useCallback(async () => {
    const status = await api.checkHealth()
    setBackendOnline(status.online)
    setSupabaseConnected(status.supabaseConnected)
  }, [])

  useEffect(() => {
    const handlePopState = () => {
      setPath(window.location.pathname)
      setShowLanding(window.location.pathname === "/")
    }
    window.addEventListener("popstate", handlePopState)
    return () => window.removeEventListener("popstate", handlePopState)
  }, [])

  useEffect(() => {
    const handleSessionExpired = () => {
      setAuthSession(null)
      setShowLanding(true)
      setAuthMode("login")
      navigate("/", true)
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)
    return () =>
      window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)
  }, [navigate])

  useEffect(() => {
    let active = true
    void api.restoreSession().then((session) => {
      if (!active) return
      if (session) setAuthSession(session)
      setAuthReady(true)
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!authReady) return
    const requiredRole = pathRoles[path]
    if (!requiredRole) return
    if (!authSession || authSession.user.role !== requiredRole) {
      navigate("/", true)
      setShowLanding(true)
      if (!authSession) setAuthMode("login")
      return
    }
    setShowLanding(false)
  }, [authReady, authSession, navigate, path])

  useEffect(() => {
    if (!authReady) return

    let active = true
    let realtimeConnected = false
    let queuePollInFlight = false
    let queuePollTimer: number | undefined
    let healthTimer: number | undefined

    const clearQueuePoll = () => {
      if (queuePollTimer === undefined) return
      window.clearTimeout(queuePollTimer)
      queuePollTimer = undefined
    }

    const scheduleQueuePoll = () => {
      if (
        !active ||
        realtimeConnected ||
        queuePollInFlight ||
        queuePollTimer !== undefined
      ) {
        return
      }
      queuePollTimer = window.setTimeout(() => {
        queuePollTimer = undefined
        void pollQueues()
      }, 3000)
    }

    const pollQueues = async (force = false) => {
      if (!active || (!force && realtimeConnected) || queuePollInFlight) return
      queuePollInFlight = true
      try {
        await loadQueues()
      } finally {
        queuePollInFlight = false
        scheduleQueuePoll()
      }
    }

    const pollHealth = async () => {
      await checkHealth()
      if (active) healthTimer = window.setTimeout(pollHealth, 15000)
    }

    const unsubscribe =
      role === "admin"
        ? () => {}
        : api.subscribeRealtime(
            () => {
              void loadQueues()
            },
            (connected) => {
              const wasConnected = realtimeConnected
              realtimeConnected = connected
              if (connected) {
                clearQueuePoll()
              } else if (wasConnected) {
                clearQueuePoll()
                void pollQueues()
              }
            },
          )

    if (role !== "admin") void pollQueues(true)
    void pollHealth()

    return () => {
      active = false
      clearQueuePoll()
      if (healthTimer !== undefined) window.clearTimeout(healthTimer)
      unsubscribe()
    }
  }, [authReady, authSession, checkHealth, loadQueues, role])

  // Pendaftaran antrean baru (Online atau Walk-in)
  const handleRegister = async (payload: {
    name: string
    nik: string
    phone: string
    poly: string
    cat: Cat
    priority: boolean
    channel: "Online" | "Walk-In"
  }): Promise<Entry> => {
    const newEntry = await api.register(payload)
    await loadQueues()
    return newEntry
  }

  // Panggil antrean berikutnya
  const handleCallNext = async (polyCode?: string): Promise<Entry | null> => {
    const called = await api.callNext(polyCode)
    await loadQueues()
    return called
  }

  const handleUpdateQueueStatus = async (
    id: number,
    status: "Selesai" | "Dilewati",
  ) => {
    await api.updateQueueStatus(id, status)
    await loadQueues()
  }

  // Validasi data walk-in
  const handleValidateWalkIn = async (id: number, data: Partial<Entry>) => {
    const updatedEntry = await api.validateWalkIn(id, data)
    await loadQueues()
    return updatedEntry
  }

  // Tambah walk-in baru langsung dari loket
  const handleAddNewWalkIn = async (data: {
    name: string
    nik: string
    phone: string
    poly: string
    cat: Cat
    priority: boolean
    channel: "Walk-In"
  }): Promise<Entry> => {
    const newEntry = await api.register(data)
    await loadQueues()
    return newEntry
  }

  const handleLogout = useCallback(async () => {
    try {
      await api.logout()
    } finally {
      setAuthSession(null)
      setShowLanding(true)
      setAuthMode(null)
      navigate("/", true)
    }
  }, [navigate])

  if (path === "/monitor") {
    return (
      <Suspense fallback={<ViewLoading />}>
        <PublicMonitor queue={queue} backendOnline={backendOnline} />
      </Suspense>
    )
  }

  if (!authReady || !role || showLanding) {
    return (
      <>
        <Landing
          queue={queue}
          backendOnline={backendOnline}
          onAuthRequested={setAuthMode}
          sessionRole={authSession?.user.role ?? null}
          onDashboardRequested={() => {
            if (!authSession) return
            navigate(dashboardPaths[authSession.user.role])
            setShowLanding(false)
          }}
          onLogout={() => void handleLogout()}
        />
        {authMode && (
          <Suspense fallback={null}>
            <AuthModal
              key={authMode}
              initialMode={authMode}
              onLogin={handleLogin}
              onClose={handleCloseAuth}
            />
          </Suspense>
        )}
      </>
    )
  }

  const roleLabelMap: Record<Role, string> = {
    patient: "Pasien",
    staff: "Petugas Loket",
    doctor: "Dokter",
    admin: "Admin",
    system: "Monitor Layar TV",
  }

  return (
    <Shell
      role={roleLabelMap[role]}
      {...dashboardVisuals[role]}
      backendOnline={backendOnline}
      supabaseConnected={supabaseConnected}
      onHome={() => {
        navigate("/")
        setShowLanding(true)
      }}
      onLogout={() => void handleLogout()}
      onRefresh={loadQueues}
    >
      <Suspense fallback={<ViewLoading />}>
        {role === "patient" && (
          <PatientView queue={queue} onRegister={handleRegister} />
        )}

        {role === "staff" && (
          <>
            <div className="mb-6 inline-flex p-1 bg-gray-100 rounded-xl gap-1">
              {([
                ["main", "Meja Loket Pendaftaran"],
                ["display", "Monitor TV Publik"],
              ] as const).map(([k, l]) => (
                <button
                  key={k}
                  onClick={() => setTab(k)}
                  className={`h-9 px-4 rounded-lg text-sm font-semibold transition ${
                    tab === k
                      ? "bg-white text-primary-dark shadow-sm"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>

            {tab === "main" ? (
              <StaffView
                queue={queue}
                onValidateWalkIn={handleValidateWalkIn}
                onAddNewWalkIn={handleAddNewWalkIn}
                onResetQueue={async () => {
                  const resetQueue = await api.resetQueues()
                  setQueue(resetQueue)
                }}
              />
            ) : (
              <SystemMonitor queue={queue} onCallNext={handleCallNext} />
            )}
          </>
        )}

        {role === "system" && (
          <SystemMonitor queue={queue} onCallNext={handleCallNext} />
        )}

        {role === "doctor" && (
          <DoctorView
            queue={queue}
            onCallNext={handleCallNext}
            onUpdateStatus={handleUpdateQueueStatus}
          />
        )}

        {role === "admin" && <AdminView />}
      </Suspense>
    </Shell>
  )
}
