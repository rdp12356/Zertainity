import "../pages/Auth.css";
import "./staging.css";
import { testStagingMfa } from "./mfaSmoke";
import { testStagingSecurity } from "../../infra/multi-cloud-pilot/staging-auth-security";
import { isStagingAuthPage, isSyntheticAuthInput, testStagingSignIn } from "../../infra/multi-cloud-pilot/staging-auth-page";

const host = String(import.meta.env.VITE_AUTH_STAGING_HOST || "");
const key = String(import.meta.env.VITE_AUTH_STAGING_PUBLISHABLE_KEY || "");
const available = document.querySelector<HTMLElement>("#availability")!;
const form = document.querySelector<HTMLFormElement>("#stage-form")!;
const email = document.querySelector<HTMLInputElement>("#test-email")!;
const password = document.querySelector<HTMLInputElement>("#test-password")!;
const submit = document.querySelector<HTMLButtonElement>("#stage-submit")!;
const result = document.querySelector<HTMLElement>("#result")!;
const operation = document.querySelector<HTMLSelectElement>("#test-operation")!;
const confirm = document.querySelector<HTMLInputElement>("#test-confirm")!;
const destructiveNote = document.querySelector<HTMLElement>("#destructive-note")!;
function updateOperation() {
  destructiveNote.hidden = operation.value === "signin";
  confirm.checked = false;
  confirm.required = operation.value !== "signin";
}
operation.addEventListener("change", updateOperation);
updateOperation();

if (isStagingAuthPage(window.location.origin, host, key)) {
  available.textContent = "Ready for isolated Supabase security checks.";
  form.hidden = false;
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const address = email.value.trim();
    if (!isSyntheticAuthInput(address, password.value) || (operation.value !== 'signin' && !confirm.checked)) {
      result.textContent = "Use synthetic staging credentials and confirm any account-changing check.";
      password.value = "";
      return;
    }
    const value = password.value;
    const selected = operation.value;
    password.value = "";
    submit.disabled = true;
    email.disabled = password.disabled = operation.disabled = confirm.disabled = true;
    result.textContent = "Running isolated security check…";
    try {
      if (selected === 'mfa') {
        const outcome = await testStagingMfa({ origin: window.location.origin, expectedHost: host, publishableKey: key, email: address, password: value });
        result.textContent = {
          passed: "Authenticator enrolled, verified at AAL2, removed and signed out. Delete the temporary test account.",
          denied: "MFA test denied: use a confirmed, unlinked synthetic account with no existing factors.",
          failed: "MFA smoke test did not pass. Check staging configuration.",
          "cleanup-required": "Cleanup not verified. Delete this temporary synthetic account in the staging console before retrying.",
        }[outcome];
        return;
      }
      if (selected === 'password' || selected === 'sessions') {
        const outcome = await testStagingSecurity({origin:window.location.origin,expectedHost:host,publishableKey:key,email:address,password:value,confirmed:confirm.checked},selected);
        result.textContent = {
          passed: selected === 'password' ? 'Password changed, old password rejected, new password accepted, sessions signed out. Delete this fixture.' : 'Other refresh session rejected; current session refreshed successfully, then all fixture sessions signed out. Delete this fixture.',
          denied: 'Check denied: use a new confirmed, unlinked disposable email account.',
          failed: 'Check did not pass. Delete the fixture before retrying.',
          'cleanup-required': 'Mutation or cleanup could not be verified. Delete the temporary account in the staging console before retrying.',
        }[outcome];
        return;
      }
      if (selected !== 'signin') return;
      const status = await testStagingSignIn({ origin: window.location.origin, expectedHost: host, publishableKey: key, email: address, password: value });
      result.textContent = {
        "signed-in-isolated": "Sign-in successful. No linked account access granted. Signed out.",
        denied: "Sign-in denied. Check the temporary staging account details.",
        unavailable: "Staging authentication unavailable. Please retry later.",
        "unexpected-status": "Account isolation check did not pass. Do not proceed.",
        "logout-unverified": "Session cleanup could not be verified. Contact the staging operator.",
      }[status];
    } finally {
      email.disabled = password.disabled = submit.disabled = operation.disabled = confirm.disabled = false;
      confirm.checked = false;
    }
  });
} else {
  available.textContent = "Staging authentication is disabled on this address.";
}
