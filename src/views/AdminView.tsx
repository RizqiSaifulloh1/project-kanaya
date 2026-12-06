import { useRef, useState } from "react"
import type { FormEvent } from "react"
import { Btn } from "../components/ui/Btn"
import { Card } from "../components/ui/Card"
import { Field } from "../components/ui/Field"
import { POLY } from "../types/queue"
import { api } from "../services/api"
import {
  hasNameDigits,
  isValidName,
  NAME_NUMBER_ERROR,
  sanitizeNameInput,
} from "../utils/name"

export function AdminView() {
  const [role, setRole] = useState<"staf" | "dokter">("staf")
  const [name, setName] = useState("")
  const [identifier, setIdentifier] = useState("")
  const [authEmail, setAuthEmail] = useState("")
  const [whatsapp, setWhatsapp] = useState("")
  const [password, setPassword] = useState("")
  const [poly, setPoly] = useState("Umum")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")
  const nameInputRef = useRef<HTMLInputElement>(null)

  const nameError = hasNameDigits(name)
    ? NAME_NUMBER_ERROR
    : name && !isValidName(name)
      ? "Nama hanya boleh berisi huruf, spasi, titik, koma, petik tunggal, atau tanda hubung."
      : ""

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError("")
    setSuccess("")

    if (nameError) {
      nameInputRef.current?.focus()
      return
    }

    setSaving(true)
    try {
      await api.createManagedAccount({
        identifier,
        authEmail: role === "staf" ? authEmail : identifier,
        name: name.trim(),
        whatsapp,
        password,
        role,
        ...(role === "dokter" ? { poly } : {}),
      })
      setSuccess(
        `Akun ${role === "staf" ? "petugas" : "dokter"} ${identifier} berhasil dibuat.`,
      )
      setName("")
      setIdentifier("")
      setAuthEmail("")
      setWhatsapp("")
      setPassword("")
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Terjadi kesalahan saat membuat akun.",
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div>
        <h2 className="text-xl font-bold text-ink">Kelola Akun Klinik</h2>
        <p className="mt-1 text-sm text-muted">
          Buat akun petugas loket atau dokter. Akun hanya dapat dibuat oleh admin.
        </p>
      </div>

      <Card className="mt-5 p-5 sm:p-7">
        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </div>
        )}
        {success && (
          <div
            role="status"
            className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
          >
            {success}
          </div>
        )}

        <form className="space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <label className="block text-sm font-medium text-ink">
            Jenis akun
            <select
              className="mt-1.5 h-11 w-full rounded-xl border border-line bg-white px-3.5 text-sm outline-none focus:border-primary"
              value={role}
              onChange={(event) => {
                setRole(event.target.value as "staf" | "dokter")
                setError("")
                setSuccess("")
              }}
            >
              <option value="staf">Petugas loket</option>
              <option value="dokter">Dokter</option>
            </select>
          </label>

          <Field
            label="Nama Lengkap"
            inputRef={nameInputRef}
            value={name}
            error={nameError}
            onChange={(event) => {
              setName(sanitizeNameInput(event.target.value))
              setError("")
              setSuccess("")
            }}
            placeholder="Nama sesuai identitas"
            autoComplete="name"
            required
          />

          <Field
            label={role === "staf" ? "ID Petugas" : "Email Dokter"}
            type={role === "staf" ? "text" : "email"}
            value={identifier}
            onChange={(event) => {
              setIdentifier(event.target.value)
              setError("")
              setSuccess("")
            }}
            placeholder={
              role === "staf" ? "Contoh: PETUGAS002" : "dokter@klinik.id"
            }
            autoComplete="username"
            required
          />

          {role === "staf" && (
            <Field
              label="Email Login Petugas"
              type="email"
              value={authEmail}
              onChange={(event) => {
                setAuthEmail(event.target.value)
                setError("")
                setSuccess("")
              }}
              placeholder="petugas@klinik.id"
              autoComplete="email"
              required
            />
          )}

          <Field
            label="Nomor WhatsApp"
            type="tel"
            inputMode="tel"
            value={whatsapp}
            onChange={(event) => {
              setWhatsapp(event.target.value)
              setError("")
              setSuccess("")
            }}
            placeholder="08xxxxxxxxxx"
            autoComplete="tel"
            required
          />

          {role === "dokter" && (
            <label className="block text-sm font-medium text-ink">
              Poli dokter
              <select
                className="mt-1.5 h-11 w-full rounded-xl border border-line bg-white px-3.5 text-sm outline-none focus:border-primary"
                value={poly}
                onChange={(event) => setPoly(event.target.value)}
              >
                {Object.keys(POLY).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <Field
            label="Kata Sandi Awal"
            type="password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value)
              setError("")
              setSuccess("")
            }}
            placeholder="Minimal 8 karakter"
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            required
          />

          <div className="flex justify-end pt-1">
            <Btn type="submit" disabled={saving || Boolean(nameError)}>
              {saving ? "Membuat akun..." : "Buat Akun"}
            </Btn>
          </div>
        </form>
      </Card>
    </div>
  )
}
