import { hasNameDigits, isValidName, NAME_NUMBER_ERROR } from "../utils/name"

export type Role = "patient" | "staff" | "doctor" | "admin" | "system"
export type Cat = "JKN" | "Umum"
export type Channel = "Online" | "Walk-In"
export type QueueStatus = "Menunggu" | "Dipanggil" | "Selesai" | "Dilewati"

export type Entry = {
  id: number
  name: string
  nik: string
  phone: string
  poly: string
  cat: Cat
  priority: boolean
  channel: Channel
  ticket?: string
  status: QueueStatus
  timestamp?: number
}

export type PolyInfo = {
  code: string
  desc: string
  doctor?: string
  room?: string
}

export const POLY: Record<string, PolyInfo> = {
  Umum: {
    code: "A",
    desc: "Pemeriksaan umum",
    doctor: "dr. Siti Rahma, Sp.PD",
    room: "R. 101",
  },
  Gigi: {
    code: "B",
    desc: "Dental & mulut",
    doctor: "drg. Hendra Pratama",
    room: "R. 102",
  },
  Anak: {
    code: "C",
    desc: "Pediatric",
    doctor: "dr. Linda Marlina, Sp.A",
    room: "R. 103",
  },
}

export const validate = (
  e: Pick<Entry, "name" | "nik" | "phone">,
): Record<string, string> => {
  const f: Record<string, string> = {}
  const name = (e.name || "").trim()
  const nik = (e.nik || "").trim()
  const phone = (e.phone || "").trim()

  if (hasNameDigits(name)) {
    f.name = NAME_NUMBER_ERROR
  } else if (!isValidName(name)) {
    f.name = "Nama hanya boleh berisi huruf, spasi, titik, koma, petik tunggal, atau tanda hubung"
  } else if (!name) {
    f.name = "Nama lengkap wajib diisi"
  } else if (name.length < 3) {
    f.name = `Nama masih terlalu pendek (${name.length}/3 karakter)`
  } else if (name.length > 120) {
    f.name = "Nama lengkap maksimal 120 karakter"
  }

  if (!nik) {
    f.nik = "NIK wajib diisi"
  } else if (!/^\d+$/.test(nik)) {
    f.nik = "NIK hanya boleh berisi angka"
  } else if (nik.length < 16) {
    f.nik = `NIK kurang ${16 - nik.length} digit (saat ini ${nik.length}/16 digit)`
  } else if (nik.length > 16) {
    f.nik = `NIK kelebihan ${nik.length - 16} digit (maksimal 16 digit)`
  }

  if (!phone) {
    f.phone = "Nomor WhatsApp / HP wajib diisi"
  } else if (!/^\d+$/.test(phone)) {
    f.phone = "Nomor WhatsApp / HP hanya boleh berisi angka"
  } else if (!phone.startsWith("08")) {
    f.phone = "Nomor WhatsApp / HP harus diawali dengan 08"
  } else if (phone.length < 10) {
    f.phone = `Nomor HP terlalu pendek, kurang ${10 - phone.length} digit (minimal 10 digit)`
  } else if (phone.length > 13) {
    f.phone = `Nomor HP terlalu panjang, maksimal 13 digit (saat ini ${phone.length} digit)`
  }
  return f
}
