import { spawn } from "node:child_process"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const serverRoot = resolve(root, "server")
const services = [
  {
    name: "Frontend",
    args: [resolve(root, "node_modules", "vite", "bin", "vite.js")],
    cwd: root,
  },
  {
    name: "Backend",
    args: [
      resolve(serverRoot, "node_modules", "tsx", "dist", "cli.mjs"),
      "watch",
      "src/index.ts",
    ],
    cwd: serverRoot,
  },
]

const children = []
let shuttingDown = false

function stop(signal = "SIGTERM") {
  if (shuttingDown) return
  shuttingDown = true
  for (const child of children) child.kill(signal)
}

for (const service of services) {
  const child = spawn(process.execPath, service.args, {
    cwd: service.cwd,
    stdio: "inherit",
  })
  children.push(child)

  child.on("error", (error) => {
    console.error(`Gagal menjalankan ${service.name}:`, error)
    process.exitCode = 1
    stop()
  })

  child.on("exit", (code, signal) => {
    if (shuttingDown) return
    console.error(
      `${service.name} berhenti${signal ? ` dengan sinyal ${signal}` : ` (kode ${code})`}.`,
    )
    process.exitCode = code ?? 1
    stop()
  })
}

process.on("SIGINT", () => stop("SIGINT"))
process.on("SIGTERM", () => stop())
