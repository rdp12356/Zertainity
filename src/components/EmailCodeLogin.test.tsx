import { act } from "react";
import { createRoot } from "react-dom/client";
import { EmailCodeLogin } from "./EmailCodeLogin";
import { supabase } from "@/integrations/supabase/client";
jest.mock("@/lib/authProviderFlags", () => ({ authProviderFlags: { captchaRequired: false, captchaSiteKey: undefined } }));
jest.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { signInWithOtp: jest.fn(), verifyOtp: jest.fn() } },
}));
const auth = supabase.auth as unknown as { signInWithOtp: jest.Mock; verifyOtp: jest.Mock };
const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean };
env.IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => jest.resetAllMocks());
async function mount(allowSignup = false) {
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  await act(async () => { root.render(<EmailCodeLogin initialEmail="example@example.com" allowSignup={allowSignup} onBack={jest.fn()} />); });
  return { node, submit: async () => { await act(async () => { node.querySelector("form")!.dispatchEvent(new Event("submit", {bubbles:true,cancelable:true})); }); },
    close: () => { act(() => root.unmount()); node.remove(); } };
}
test("existing accounts only, cooldown, leading zero and invalid code handling", async () => {
  auth.signInWithOtp.mockResolvedValue({error:null});
  auth.verifyOtp.mockResolvedValue({error:{status:403},data:{session:null}});
  const ui = await mount();
  try {
    await ui.submit();
    expect(auth.signInWithOtp).toHaveBeenCalledWith(expect.objectContaining({options:expect.objectContaining({shouldCreateUser:false})}));
    expect(ui.node.textContent).toContain("Resend in");
    await ui.submit();
    expect(auth.verifyOtp).not.toHaveBeenCalled();
    const field = ui.node.querySelector("input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(field,"012345");
      field.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await ui.submit();
    expect(auth.verifyOtp).toHaveBeenCalledWith({type:"email",email:"example@example.com",token:"012345"});
    expect(ui.node.textContent).toContain("invalid or expired");
  } finally { ui.close(); }
});
test("rate limit does not advance to code verification", async () => {
  auth.signInWithOtp.mockResolvedValue({error:{status:429}});
  const ui = await mount();
  try {
    await ui.submit();
    expect(ui.node.textContent).toContain("Too many requests");
    expect(ui.node.querySelector("#login-code")).toBeNull();
    expect(ui.node.querySelector("button[type=submit]")!.hasAttribute("disabled")).toBe(true);
  } finally { ui.close(); }
});

test("explicit public passwordless signup can create an account; existing login cannot", async () => {
  auth.signInWithOtp.mockResolvedValue({error:null});
  const ui = await mount(true);
  try {
    await ui.submit();
    expect(auth.signInWithOtp).toHaveBeenCalledWith(expect.objectContaining({options:expect.objectContaining({shouldCreateUser:true})}));
    expect(ui.node.textContent).toContain("secure link");
  } finally { ui.close(); }
});
