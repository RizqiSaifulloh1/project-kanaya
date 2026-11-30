import { useState, useEffect, useCallback } from "react"
import type { Role, Entry, Cat } from "./types/queue"
import type { AuthRole, AuthSession } from "./types/auth"
import { initialSeed } from "./types/queue"
import { api } from "./services/api"
import { Shell } from "./components/ui/Shell"
import { Landing } from "./views/Landing"
import { AuthModal } from "./views/AuthModal"
import type { AuthMode } from "./views/AuthModal"
import { PublicMonitor } from "./views/PublicMonitor"
import { PatientView } from "./views/PatientView"
import { StaffView } from "./views/StaffView"
import { SystemMonitor } from "./views/SystemMonitor"
import { DoctorView } from "./views/DoctorView"

const roleMap: Record<AuthRole, Role> = {
  pasien: "patient",
  staf: "staff",
  dokter: "doctor",
}

const dashboardPaths: Record<AuthRole, string> = {
  pasien: "/dashboard-pasien",
  staf: "/dashboard-loket",
  dokter: "/dashboard-dokter",
}

const pathRoles: Record<string, AuthRole> = {
  "/dashboard-pasien": "pasien",
  "/dashboard-loket": "staf",
  "/dashboard-dokter": "dokter",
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
  const [queue, setQueue] = useState<Entry[]>(initialSeed)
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
      void loadQueues()
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)
    return () =>
      window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)
  }, [loadQueues, navigate])

  useEffect(() => {
    let active = true
    void api.restoreSession().then((session) => {
      if (!active) return
      if (session) setAuthSession(session)
      setAuthReady(true)
      void loadQueues()
    })
    return () => {
      active = false
    }
  }, [loadQueues])

  useEffect(() => {
    if (authSession) void loadQueues()
  }, [authSession, loadQueues])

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
    checkHealth()
    loadQueues()

    // Polling berkala jika belum ada realtime
    const interval = setInterval(() => {
      checkHealth()
      loadQueues()
    }, 3000)

    // Supabase Realtime subscription
    const unsubscribe = api.subscribeRealtime(() => {
      loadQueues()
    })

    return () => {
      clearInterval(interval)
      unsubscribe()
    }
  }, [checkHealth, loadQueues])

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
    return <PublicMonitor queue={queue} backendOnline={backendOnline} />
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
          <AuthModal
            key={authMode}
            initialMode={authMode}
            onLogin={handleLogin}
            onClose={handleCloseAuth}
          />
        )}
      </>
    )
  }

  const roleLabelMap: Record<Role, string> = {
    patient: "Pasien",
    staff: "Petugas Loket",
    doctor: "Dokter",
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
    </Shell>
  )
}
