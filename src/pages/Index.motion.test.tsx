import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import "@testing-library/jest-dom";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import Index from "./Index";

jest.mock("@/components/SEO", () => ({ SEO: () => null }));
jest.mock("react-router-dom", () => {
  // JSDOM does not expose these Node globals on every supported test runner.
  const { TextEncoder, TextDecoder } = jest.requireActual<typeof import("node:util")>("node:util");
  Object.assign(globalThis, { TextEncoder, TextDecoder });
  return jest.requireActual("react-router-dom");
});

const savedObserver = Object.getOwnPropertyDescriptor(window, "IntersectionObserver");
const savedMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");

function setMotionPreference(reduce: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: jest.fn().mockReturnValue({ matches: reduce }),
  });
}
function restore(name: string, descriptor?: PropertyDescriptor) {
  if (descriptor) Object.defineProperty(window, name, descriptor);
  else Reflect.deleteProperty(window, name);
}

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  restore("IntersectionObserver", savedObserver);
  restore("matchMedia", savedMatchMedia);
});

async function showHome() {
  await act(async () => {
    root.render(<MemoryRouter><Routes><Route path="/" element={<Index />} /><Route path="/marks-entry" element={<MarksRoute />} /></Routes></MemoryRouter>);
  });
}

function MarksRoute() {
  const location = useLocation();
  return <p data-test-route="marks">{location.state?.educationLevel}</p>;
}

function heading() {
  return Array.from(container.querySelectorAll("h2")).find(node => /three steps to clarity/i.test(node.textContent ?? ""));
}

describe("homepage progressive motion", () => {
  it("keeps sections and crawlable calls to action available without IntersectionObserver", async () => {
    Reflect.deleteProperty(window, "IntersectionObserver");
    setMotionPreference(false);
    await showHome();
    expect(container.querySelector('h1')).toHaveTextContent('Your future, beyond guesswork');
    expect(heading()).toBeVisible();
    const reveal = heading()?.closest(".z-reveal");
    expect(reveal).not.toHaveClass("opacity-0");
    expect(container.querySelector('a[href="/careers"].z-hero-cta-secondary')).toBeVisible();
    expect(container.querySelector('a[href="/education-level"].z-hero-cta-primary')).toBeVisible();
  });

  it.each([
    ["z-path-card-stream", "after-10th"],
    ["z-path-card-degree", "after-12th"],
  ])("routes %s to the correct assessment stage", async (className, expectedStage) => {
    Reflect.deleteProperty(window, "IntersectionObserver");
    setMotionPreference(true);
    await showHome();
    const link = container.querySelector<HTMLAnchorElement>(`a.${className}`);
    expect(link).toHaveAttribute("href", "/marks-entry");
    expect(link).toBeVisible();
    await act(async () => { link?.click(); });
    expect(container.querySelector('[data-test-route="marks"]')).toHaveTextContent(expectedStage);
  });

  it("never creates scroll observers when reduced motion is requested", async () => {
    const observer = jest.fn();
    Object.defineProperty(window, "IntersectionObserver", { configurable: true, value: observer });
    setMotionPreference(true);
    await showHome();
    expect(observer).not.toHaveBeenCalled();
    expect(heading()).toBeVisible();
  });
});
