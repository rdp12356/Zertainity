import { act } from "react";
import "@testing-library/jest-dom";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import Auth from "./Auth";
import { supabase } from "@/integrations/supabase/client";
import { authProviderFlags } from "@/lib/authProviderFlags";

jest.mock("./Auth.css", () => ({}));
jest.mock("@/components/SEO", () => ({ SEO: () => null }));
jest.mock("@/hooks/use-toast", () => {
  const toast = jest.fn();
  return { useToast: () => ({ toast }) };
});
jest.mock("@/lib/authProviderFlags", () => ({ authProviderFlags: { microsoft: true, apple: false, pilotMethods: false, captchaRequired: false, captchaSiteKey: undefined } }));
jest.mock("react-router-dom", () => {
  const { TextEncoder, TextDecoder } = jest.requireActual<typeof import("node:util")>("node:util");
  Object.assign(globalThis, { TextEncoder, TextDecoder });
  return jest.requireActual("react-router-dom");
});
jest.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: {
    onAuthStateChange: jest.fn(), getSession: jest.fn(), signInWithOAuth: jest.fn(),
    signInWithPassword: jest.fn(), signUp: jest.fn(), resetPasswordForEmail: jest.fn(),
    signInWithOtp: jest.fn(), resend: jest.fn(),
  } },
}));

const auth = supabase.auth as unknown as Record<string, jest.Mock>;
let root: Root;
let node: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.clearAllMocks();
  authProviderFlags.microsoft = true;
  authProviderFlags.apple = false;
  authProviderFlags.pilotMethods = false;
  authProviderFlags.captchaRequired = false;
  authProviderFlags.captchaSiteKey = undefined;
  auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: jest.fn() } } });
  auth.getSession.mockResolvedValue({ data: { session: null } });
  for (const method of ["signInWithOAuth", "signInWithPassword", "signUp", "resetPasswordForEmail", "signInWithOtp", "resend"]) {
    auth[method].mockResolvedValue({ error: null });
  }
  node = document.createElement("div");
  document.body.appendChild(node);
  root = createRoot(node);
});
afterEach(() => { act(() => root.unmount()); node.remove(); Reflect.deleteProperty(window, "turnstile"); });
async function mount() { await act(async () => { root.render(<MemoryRouter><Auth /></MemoryRouter>); }); }
async function click(selector: string) { await act(async () => { node.querySelector<HTMLButtonElement>(selector)!.click(); }); }
function button(text: string) { return [...node.querySelectorAll("button")].find(element => element.textContent?.includes(text))!; }
async function clickText(text: string) { await act(async () => { button(text).click(); }); }
function fill(selector: string, value: string) {
  const input = node.querySelector<HTMLInputElement>(selector)!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function submit() { await act(async () => { node.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); }

test("shows the exact tagline and gated providers", async () => {
  await mount();
  expect(node.textContent).toContain("Your future, beyond guesswork");
  expect(node.querySelector("h1")).toHaveTextContent("Welcome back");
  expect(node.querySelector("#auth-google-btn")).not.toBeNull();
  expect(node.querySelector("#auth-github-btn")).toHaveAccessibleName("GitHub login");
  expect(node.querySelector("#auth-microsoft-btn")).toHaveAccessibleName("Microsoft login");
  expect(node.querySelector("#auth-apple-btn")).toBeNull();
  await click("#auth-microsoft-btn");
  expect(auth.signInWithOAuth).toHaveBeenCalledWith({ provider: "azure", options: { redirectTo: window.location.origin + "/auth", scopes: "email" } });
});
test("disabled providers remain hidden", async () => {
  authProviderFlags.microsoft = false;
  await mount();
  expect(node.querySelector("#auth-microsoft-btn")).toBeNull();
  expect(node.querySelector("#auth-apple-btn")).toBeNull();
});
test("email login, accessible password toggle, and reset flow", async () => {
  await mount();
  fill("#auth-email", "student@example.com");
  fill("#auth-password", "MyLongPassword2026!");
  await click("#auth-toggle-password");
  expect(node.querySelector("#auth-password")).toHaveAttribute("type", "text");
  expect(node.querySelector("#auth-toggle-password")).toHaveAccessibleName("Hide password");
  await submit();
  expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: "student@example.com", password: "MyLongPassword2026!" });
  await clickText("Forgot password?");
  expect(node.querySelector("h1")).toHaveTextContent("Reset your password");
  expect(node.querySelector("#reset-email")).toHaveValue("student@example.com");
  await submit();
  expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("student@example.com", { redirectTo: window.location.origin + "/reset-password" });
});
test("signup maintains minimum password length and passwordless signup is explicit", async () => {
  await mount();
  await click("#auth-tab-signup");
  expect(node.querySelector("#auth-tab-signup")).toHaveAttribute("aria-pressed", "true");
  expect(node.querySelector("#auth-password")).toHaveAttribute("minlength", "12");
  fill("#full-name", "Test Student");
  fill("#auth-email", "student@example.com");
  fill("#auth-password", "short");
  await submit();
  expect(auth.signUp).not.toHaveBeenCalled();
  await clickText("Create account with email code or link");
  expect(node.querySelector("#code-email")).toHaveValue("student@example.com");
  await clickText("Back to sign up");
  expect(node.querySelector("h1")).toHaveTextContent("Create your account");
  await clickText("Create account with email code or link");
  await submit();
  expect(auth.signInWithOtp).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ shouldCreateUser: true }) }));
});
test("passwordless login cannot create a new account", async () => {
  await mount();
  fill("#auth-email", "student@example.com");
  await clickText("Sign in with an email code or link");
  await submit();
  expect(auth.signInWithOtp).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ shouldCreateUser: false }) }));
});

test("verification retry uses the original Supabase flow and gives neutral feedback", async () => {
  await mount();
  fill("#auth-email", "student@example.com");
  await clickText("Resend verification email");
  expect(node.querySelector("h1")).toHaveTextContent("Verify your email");
  expect(node.querySelector("#verify-email-address")).toHaveValue("student@example.com");
  auth.resend.mockResolvedValueOnce({ error: { status: 400, code: "user_not_found" } });
  await submit();
  expect(auth.resend).toHaveBeenCalledWith({ type: "signup", email: "student@example.com", options: { emailRedirectTo: window.location.origin + "/" } });
  expect(node.querySelector('[role="status"]')).toHaveTextContent("If verification is needed");
  expect(node.querySelector('button[type="submit"]')).toBeDisabled();
  await submit();
  expect(auth.resend).toHaveBeenCalledTimes(1);
  expect(auth.signUp).not.toHaveBeenCalled();
  expect(auth.signInWithOtp).not.toHaveBeenCalled();
});

test("pilot methods are status only, not external login links", async () => {
  authProviderFlags.pilotMethods = true;
  await mount();
  const summary = [...node.querySelectorAll("summary")].find(el => el.textContent?.includes("Staging authentication roadmap"));
  expect(summary).toBeDefined();
  const details = summary!.closest("details")!;
  expect(details).toHaveTextContent("Firebase student accounts");
  expect(details).toHaveTextContent("School or institution SSO (WorkOS)");
  expect(details.querySelectorAll("button, a")).toHaveLength(0);
});

function enableCaptcha() {
  authProviderFlags.captchaRequired = true;
  authProviderFlags.captchaSiteKey = "synthetic_test_site_key";
  let callbacks: {callback: (token: string) => void; "expired-callback": () => void};
  Object.defineProperty(window, "turnstile", { configurable: true, value: {
    render: jest.fn((_container, options) => { callbacks = options; return "synthetic-widget"; }),
    remove: jest.fn(),
  } });
  return {
    solve: async () => { await act(async () => callbacks.callback("synthetic-challenge-token")); },
    expire: async () => { await act(async () => callbacks["expired-callback"]()); },
  };
}
test("staging password login requires a fresh challenge and passes it to Supabase", async () => {
  const widget = enableCaptcha();
  await mount();
  fill("#auth-email", "student@example.com");
  fill("#auth-password", "MyLongPassword2026!");
  expect(node.querySelector('button[type="submit"]')).toBeDisabled();
  await submit();
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
  await widget.solve();
  expect(node.querySelector('button[type="submit"]')).toBeEnabled();
  await submit();
  expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: "student@example.com", password: "MyLongPassword2026!", options: { captchaToken: "synthetic-challenge-token" } });
  await submit();
  expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
});
test("staging recovery and OTP send require distinct security challenges", async () => {
  const widget = enableCaptcha();
  await mount();
  fill("#auth-email", "student@example.com");
  await widget.solve();
  await clickText("Forgot password?");
  await submit();
  expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  await widget.solve();
  await widget.expire();
  await submit();
  expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  await widget.solve();
  await submit();
  expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("student@example.com", { redirectTo: window.location.origin + "/reset-password", captchaToken: "synthetic-challenge-token" });
});
test("staging OTP send blocks without challenge", async () => {
  const widget = enableCaptcha();
  await mount();
  fill("#auth-email", "student@example.com");
  await clickText("Sign in with an email code or link");
  await submit();
  expect(auth.signInWithOtp).not.toHaveBeenCalled();
  await widget.solve();
  await submit();
  expect(auth.signInWithOtp).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ captchaToken: "synthetic-challenge-token", shouldCreateUser: false }) }));
});
test("required CAPTCHA with missing site key fails closed", async () => {
  authProviderFlags.captchaRequired = true;
  await mount();
  expect(node.querySelector('[role="alert"]')).toHaveTextContent("Security verification is temporarily unavailable");
  fill("#auth-email", "student@example.com");
  fill("#auth-password", "MyLongPassword2026!");
  await submit();
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
});

test("staging signup and verification resend forward fresh challenges", async () => {
  const widget = enableCaptcha();
  await mount();
  await click("#auth-tab-signup");
  fill("#full-name", "Synthetic Student");
  fill("#auth-email", "student@example.com");
  fill("#auth-password", "MyLongPassword2026!");
  await submit();
  expect(auth.signUp).not.toHaveBeenCalled();
  await widget.solve();
  await submit();
  expect(auth.signUp).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ captchaToken: "synthetic-challenge-token" }) }));
  await click("#auth-tab-login");
  await clickText("Resend verification email");
  await submit();
  expect(auth.resend).not.toHaveBeenCalled();
  await widget.solve();
  await submit();
  expect(auth.resend).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ captchaToken: "synthetic-challenge-token" }) }));
});
