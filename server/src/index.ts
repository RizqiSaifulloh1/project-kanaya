import express from "express"
import cors from "cors"
import dotenv from "dotenv"
import { authRouter, logDemoAccounts } from "./routes/auth.js"
import { queuesRouter } from "./routes/queues.js"
import {
  isSupabaseAuthConfigured,
  isSupabaseConfigured,
  supabase,
} from "./supabase.js"

dotenv.config()

const app = express()
const PORT = process.env.PORT || 5000

// Middlewares
app.use(
  cors({
    origin(origin, callback) {
      const allowedOrigins = (process.env.CLIENT_ORIGINS ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
      const isLocalDevelopmentOrigin =
        origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
      if (!origin || allowedOrigins.includes(origin) || isLocalDevelopmentOrigin) {
        callback(null, true)
      } else {
        callback(new Error("Origin tidak diizinkan oleh kebijakan CORS."))
      }
    },
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Refresh-Token"],
    exposedHeaders: ["X-Auth-Token", "X-Auth-Refresh-Token"],
  }),
)

app.use(express.json({ limit: "32kb" }))
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("X-Frame-Options", "DENY")
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin")
  res.setHeader("Cache-Control", "no-store")
  next()
})

// Health check endpoint
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    message: "Klinik Sehat Express API is running",
    supabaseConnected: Boolean(supabase),
    supabaseAuthConfigured: isSupabaseAuthConfigured,
    timestamp: new Date().toISOString(),
  })
})

// Mount Routes
app.use("/api", authRouter)
app.use("/api/queues", queuesRouter)

// Global Error Handler
app.use(
  (
    err: Error & { status?: number },
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    const status = err.status === 413 ? 413 : 500
    if (status === 500) console.error("[Server Error]:", err.stack)
    res.status(status).json({
      success: false,
      message: status === 413 ? "Ukuran request melebihi batas 32 KB." : "Internal Server Error",
    })
  },
)

app.listen(PORT, () => {
  console.log(`🚀 [Klinik Sehat API] Server aktif di http://localhost:${PORT}`)
  console.log(`📡 [Health Check] http://localhost:${PORT}/api/health`)
  console.log(
    `📋 [Mode Database] ${
      supabase
        ? "Supabase (PostgreSQL)"
        : isSupabaseConfigured
          ? "Konfigurasi Supabase belum lengkap"
          : "In-Memory Development Mode"
    }`,
  )
  logDemoAccounts()
})
