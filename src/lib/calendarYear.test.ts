import { FOUNDING_YEAR, getCopyrightYears, getCurrentCalendarYear } from "./calendarYear";

test("current presentation year rolls over without changing the founding year", () => {
  expect(FOUNDING_YEAR).toBe(2026);
  expect(getCurrentCalendarYear(new Date(2026, 11, 31, 23, 59))).toBe(2026);
  expect(getCurrentCalendarYear(new Date(2027, 0, 1))).toBe(2027);
  expect(getCurrentCalendarYear(new Date(2028, 0, 1))).toBe(2028);
});

test("copyright retains the original year and extends automatically", () => {
  expect(getCopyrightYears(new Date(2026, 0, 1))).toBe("2026");
  expect(getCopyrightYears(new Date(2027, 0, 1))).toBe("2026–2027");
  expect(getCopyrightYears(new Date(2028, 0, 1))).toBe("2026–2028");
});
