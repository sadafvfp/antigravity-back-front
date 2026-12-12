/** Gregorian ↔ Jalali conversion (public-domain algorithm, jalaali-js compatible). */

export function toJalaali(gy: number, gm: number, gd: number): { jy: number; jm: number; jd: number } {
  const g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]
  let gy2 = gy - 1600
  const gm2 = gm - 1
  const gd2 = gd - 1
  let gDayNo =
    365 * gy2 +
    Math.floor((gy2 + 3) / 4) -
    Math.floor((gy2 + 99) / 100) +
    Math.floor((gy2 + 399) / 400)
  gDayNo += g_d_m[gm2] + gd2
  if (gm2 > 1 && ((gy2 % 4 === 0 && gy2 % 100 !== 0) || gy2 % 400 === 0)) {
    gDayNo += 1
  }
  let jDayNo = gDayNo - 79
  const jNp = Math.floor(jDayNo / 12053)
  jDayNo %= 12053
  let jy = 979 + 33 * jNp + 4 * Math.floor(jDayNo / 1461)
  jDayNo %= 1461
  if (jDayNo >= 366) {
    jy += Math.floor((jDayNo - 1) / 365)
    jDayNo = (jDayNo - 1) % 365
  }
  let jm: number
  let jd: number
  if (jDayNo < 186) {
    jm = 1 + Math.floor(jDayNo / 31)
    jd = 1 + (jDayNo % 31)
  } else {
    jm = 7 + Math.floor((jDayNo - 186) / 30)
    jd = 1 + ((jDayNo - 186) % 30)
  }
  return { jy, jm, jd }
}

export function toGregorian(jy: number, jm: number, jd: number): { gy: number; gm: number; gd: number } {
  const jy2 = jy - 979
  const jm2 = jm - 1
  const jd2 = jd - 1
  let jDayNo =
    365 * jy2 + Math.floor(jy2 / 33) * 8 + Math.floor(((jy2 % 33) + 3) / 4)
  for (let i = 0; i < jm2; i += 1) {
    jDayNo += i < 6 ? 31 : 30
  }
  jDayNo += jd2
  let gDayNo = jDayNo + 79
  let gy = 1600 + 400 * Math.floor(gDayNo / 146097)
  gDayNo %= 146097
  let leap = true
  if (gDayNo >= 36525) {
    gDayNo -= 1
    gy += 100 * Math.floor(gDayNo / 36524)
    gDayNo %= 36524
    if (gDayNo >= 365) {
      gDayNo += 1
    } else {
      leap = false
    }
  }
  gy += 4 * Math.floor(gDayNo / 1461)
  gDayNo %= 1461
  if (gDayNo >= 366) {
    leap = false
    gDayNo -= 1
    gy += Math.floor(gDayNo / 365)
    gDayNo %= 365
  }
  let gd = gDayNo + 1
  const sal_a = [
    0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
  ]
  let gm = 0
  for (gm = 1; gm <= 12 && gd > sal_a[gm]; gm += 1) {
    gd -= sal_a[gm]
  }
  return { gy, gm, gd }
}

/** Parses backend Persian datetime `YYYY/MM/DD HH:mm:ss` into a local Date. */
export function parsePersianDateTime(value: string | null | undefined): Date | null {
  if (value == null || value === '') {
    return null
  }
  const match = value.trim().match(/^(\d{4})\/(\d{2})\/(\d{2})\s(\d{2}):(\d{2}):(\d{2})$/)
  if (!match) {
    return null
  }
  const jy = Number(match[1])
  const jm = Number(match[2])
  const jd = Number(match[3])
  const h = Number(match[4])
  const min = Number(match[5])
  const sec = Number(match[6])
  const { gy, gm, gd } = toGregorian(jy, jm, jd)
  const date = new Date(gy, gm - 1, gd, h, min, sec)
  return Number.isNaN(date.getTime()) ? null : date
}

export function formatPersianDateTime(date: Date): string {
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date)
}

/** Jalali `YYYY/MM/DD HH:mm:ss` (date then time, no separator comma). */
export function formatPersianDateTimeApiStyle(date: Date): string {
  const { jy, jm, jd } = dateToJalaali(date)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${jy}/${pad(jm)}/${pad(jd)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function dateToJalaali(date: Date): { jy: number; jm: number; jd: number } {
  return toJalaali(date.getFullYear(), date.getMonth() + 1, date.getDate())
}

export function jalaaliToGregorianDate(
  jy: number,
  jm: number,
  jd: number,
  hour: number,
  minute: number,
): Date {
  const { gy, gm, gd } = toGregorian(jy, jm, jd)
  return new Date(gy, gm - 1, gd, hour, minute, 0, 0)
}

export function isLeapJalaaliYear(jy: number): boolean {
  return [1, 5, 9, 13, 17, 22, 26, 30].includes(((jy + 38) % 33))
}

export function jalaaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) {
    return 31
  }
  if (jm <= 11) {
    return 30
  }
  return isLeapJalaaliYear(jy) ? 30 : 29
}

/** `YYYY/MM/DD` Jalali date string for inputs. */
export function formatJalaaliDateInput(jy: number, jm: number, jd: number): string {
  return `${String(jy).padStart(4, '0')}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`
}

export function parseJalaaliDateInput(value: string): { jy: number; jm: number; jd: number } | null {
  const match = value.trim().match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/)
  if (!match) {
    return null
  }
  const jy = Number(match[1])
  const jm = Number(match[2])
  const jd = Number(match[3])
  if (jm < 1 || jm > 12 || jd < 1 || jd > jalaaliMonthLength(jy, jm)) {
    return null
  }
  return { jy, jm, jd }
}
