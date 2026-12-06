export const NAME_NUMBER_ERROR =
  'Nama tidak bisa diisi angka, silakan gunakan huruf saja.'

export const hasNameDigits = (value: string) => /\d/.test(value)

export const isValidName = (value: string) =>
  /^[\p{L}.,'\- ]*$/u.test(value)

export const sanitizeNameInput = (value: string) =>
  value.replace(/[^\p{L}.,'\- 0-9]/gu, '')
