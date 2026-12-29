import "../pages/Auth.css";
import "./staging.css";
import { testStagingMfa } from "./mfaSmoke";
import { isStagingAuthPage, isSyntheticAuthInput, testStagingSignIn } from "../../infra/multi-cloud-pilot/staging-auth-page";

const host = String(import.meta.env.VITE_AUTH_STAGING_HOST || "");
const key = String(import.meta.env.VITE_AUTH_STAGING_PUBLISHABLE_KEY || "");
const available = document.querySelector<HTMLElement>("#availability")!;
const form = document.querySelector<HTMLFormElement>("#stage-form")!;
const email = document.querySelector<HTMLInputElement>("#test-email")!;
const password = document.querySelector<HTMLInputElement>("#test-password")!;
const submit = document.querySelector<HTMLButtonElement>("#stage-submit")!;
const result = document.querySelector<HTMLElement>("#result")!;
const mfa = document.querySelector<HTMLInputElement>("#test-mfa")!;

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
    email.disabled = password.disabled = mfa.disabled = true;
    result.textContent = mfa.checked ? "Testing synthetic authenticator enrollment and cleanup…" : "Checking sign-in and account isolation…";
    try {
      if (mfa.checked) {
        const outcome = await testStagingMfa({ origin: window.location.origin, expectedHost: host, publishableKey: key, email: address, password: value });
        result.textContent = {
          passed: "Authenticator enrolled, verified at AAL2, removed and signed out. Delete the temporary test account.",
          denied: "MFA test denied: use a confirmed, unlinked synthetic account with no existing factors.",
          failed: "MFA smoke test did not pass. Check staging configuration.",
          "cleanup-required": "Cleanup not verified. Delete this temporary synthetic account in the staging console before retrying.",
        }[outcome];
        return;
      }
      const status = await testStagingSignIn({ origin: window.location.origin, expectedHost: host, publishableKey: key, email: address, password: value });
      result.textContent = {
        "signed-in-isolated": "Sign-in successful. No linked account access granted. Signed out.",
        denied: "Sign-in denied. Check the temporary staging account details.",
        unavailable: "Staging authentication unavailable. Please retry later.",
        "unexpected-status": "Account isolation check did not pass. Do not proceed.",
        "logout-unverified": "Session cleanup could not be verified. Contact the staging operator.",
      }[status];
    } finally {
      email.disabled = password.disabled = submit.disabled = mfa.disabled = false;
    }
  });
} else {
  available.textContent = "Staging authentication is disabled on this address.";
}
