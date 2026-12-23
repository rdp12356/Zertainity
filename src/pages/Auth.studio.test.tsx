/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://admin.zertainity.in/auth"}
 */
import { act } from "react";
import "@testing-library/jest-dom";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import Auth from "./Auth";
import { supabase } from "@/integrations/supabase/client";

jest.mock("./Auth.css", () => ({}));
jest.mock("@/components/SEO", () => ({ SEO: () => null }));
jest.mock("@/hooks/use-toast", () => {
  const toast = jest.fn();
  return { useToast: () => ({ toast }) };
});
jest.mock("@/lib/authProviderFlags", () => ({ authProviderFlags: { microsoft: true, apple: true } }));
jest.mock("react-router-dom", () => {
  const { TextEncoder, TextDecoder } = jest.requireActual<typeof import("node:util")>("node:util");
  Object.assign(globalThis, { TextEncoder, TextDecoder });
  return jest.requireActual("react-router-dom");
});
jest.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: {
    onAuthStateChange: jest.fn().mockReturnValue({ data: { subscription: { unsubscribe: jest.fn() } } }),
    getSession: jest.fn().mockResolvedValue({ data: { session: null } }),
    signInWithOtp: jest.fn().mockResolvedValue({ error: null }),
  } },
}));

test("Studio remains invitation-only and does not expose public providers", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  try {
    await act(async () => { root.render(<MemoryRouter><Auth /></MemoryRouter>); });
    expect(node.querySelector("h1")).toHaveTextContent("Welcome to Studio");
    expect(node.querySelector("#auth-tab-signup")).toBeNull();
    expect(node.querySelector("#auth-microsoft-btn")).toBeNull();
    expect(node.querySelector("#auth-apple-btn")).toBeNull();
    const email = node.querySelector<HTMLInputElement>("#auth-email")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(email, "person@example.com");
      email.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const codeButton = [...node.querySelectorAll("button")].find(button => button.textContent?.includes("Sign in with an email code or link"))!;
    await act(async () => { codeButton.click(); });
    await act(async () => { node.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(supabase.auth.signInWithOtp).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ shouldCreateUser: false }) }));
  } finally { act(() => root.unmount()); node.remove(); }
});
