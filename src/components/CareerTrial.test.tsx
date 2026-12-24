import { fireEvent, render, screen } from "@testing-library/react";
import { CareerTrial } from "./CareerTrial";
import { getCareerTrial } from "@/data/careerTrials";

test("student can review and reset a practice activity without fit scoring", () => {
  render(<CareerTrial trial={getCareerTrial("software-engineer")!} />);
  const checks = screen.getAllByRole("checkbox");
  expect(checks).toHaveLength(3);
  const reset = screen.getByRole("button", { name: /reset checklist/i });
  expect((reset as HTMLButtonElement).disabled).toBe(true);
  checks.forEach(check => fireEvent.click(check));
  expect(screen.getByText("3 of 3 self-review checks complete.")).toBeTruthy();
  expect(screen.getByText(/does not establish professional aptitude/i)).toBeTruthy();
  fireEvent.click(reset);
  expect(screen.getByText("0 of 3 self-review checks complete.")).toBeTruthy();
  expect(checks.every(check => !(check as HTMLInputElement).checked)).toBe(true);
});
