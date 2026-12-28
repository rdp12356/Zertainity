import "../pages/Auth.css";
import "./staging.css";
import { isStagingAuthPage, isSyntheticAuthInput, testStagingSignIn } from "../../infra/multi-cloud-pilot/staging-auth-page";

const host = String(import.meta.env.VITE_AUTH_STAGING_HOST || "");
const key = String(import.meta.env.VITE_AUTH_STAGING_PUBLISHABLE_KEY || "");
const available = document.querySelector<HTMLElement>("#availability")!;
const form = document.querySelector<HTMLFormElement>("#stage-form")!;
const email = document.querySelector<HTMLInputElement>("#test-email")!;
const password = document.querySelector<HTMLInputElement>("#test-password")!;
const submit = document.querySelector<HTMLButtonElement>("#stage-submit")!;
const result = document.querySelector<HTMLElement>("#result")!;

if (isStagingAuthPage(window.location.origin, host, key)) {
  available.textContent = "Ready for an isolated Supabase sign-in test.";
  form.hidden = false;
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const address = email.value.trim();
    if (!isSyntheticAuthInput(address, password.value)) {
      result.textContent = "Use the synthetic staging email format and a valid test password.";
      password.value = "";
      return;
    }
    const value = password.value;
    password.value = "";
    submit.disabled = true;
    email.disabled = password.disabled = true;
    result.textContent = "Checking sign-in and account isolation…";
    try {
      const status = await testStagingSignIn({ origin: window.location.origin, expectedHost: host, publishableKey: key, email: address, password: value });
      result.textContent = {
        "signed-in-isolated": "Sign-in successful. No linked account access granted. Signed out.",
        denied: "Sign-in denied. Check the temporary staging account details.",
        unavailable: "Staging authentication unavailable. Please retry later.",
        "unexpected-status": "Account isolation check did not pass. Do not proceed.",
        "logout-unverified": "Session cleanup could not be verified. Contact the staging operator.",
      }[status];
    } finally {
      email.disabled = password.disabled = submit.disabled = false;
    }
  });
} else {
  available.textContent = "Staging authentication is disabled on this address.";
}
