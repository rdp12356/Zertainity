/** Presentation years only. Academic sessions, evidence dates and founding dates stay historical. */
export const FOUNDING_YEAR = 2026;

export function getCurrentCalendarYear(date = new Date()): number {
  return date.getFullYear();
}

export function getCopyrightYears(date = new Date()): string {
  const year = Math.max(FOUNDING_YEAR, getCurrentCalendarYear(date));
  return year === FOUNDING_YEAR ? String(FOUNDING_YEAR) : `${FOUNDING_YEAR}–${year}`;
}
