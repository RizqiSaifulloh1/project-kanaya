export type AuthRole = "pasien" | "staf" | "dokter" | "admin"

export interface AuthSession {
  sessionToken: string
  refreshToken?: string
  user: {
    id: string

    identifier: string

    name: string

    role: AuthRole

    poly?: string
  }
}
