/** Arabic/Persian blocks and presentation forms used for RTL scripts. */
const PERSIAN_ARABIC_SCRIPT =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/

const PERSIAN_ARABIC_SCRIPT_GLOBAL =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g

export const NON_ENGLISH_INPUT_MESSAGE = 'لطفاً این فیلد را با حروف انگلیسی وارد کنید.'

export function containsPersianOrArabicScript(value: string): boolean {
  return PERSIAN_ARABIC_SCRIPT.test(value)
}

/** Removes Persian/Arabic characters; other password characters are kept. */
export function stripPersianOrArabicScript(value: string): string {
  return value.replace(PERSIAN_ARABIC_SCRIPT_GLOBAL, '')
}
