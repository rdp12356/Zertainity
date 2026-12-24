import { act } from "react";
import { createRoot } from "react-dom/client";
import { CareerTrial } from "./CareerTrial";
import { getCareerTrial } from "@/data/careerTrials";

test("student can review and reset a practice activity without fit scoring", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  try {
    act(() => root.render(<CareerTrial trial={getCareerTrial("software-engineer")!} />));
    const checks = [...node.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(checks).toHaveLength(3);
    const reset = [...node.querySelectorAll("button")].find(button => button.textContent?.includes("Reset checklist"))!;
    expect(reset.disabled).toBe(true);
    checks.forEach(check => { act(() => check.click()); });
    expect(node.textContent).toContain("3 of 3 self-review checks complete.");
    expect(node.textContent).toContain("does not establish professional aptitude");
    act(() => reset.click());
    expect(node.textContent).toContain("0 of 3 self-review checks complete.");
    expect(checks.every(check => !check.checked)).toBe(true);
  } finally { act(() => root.unmount()); node.remove(); }
});
