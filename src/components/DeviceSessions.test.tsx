import { act } from "react";
import { createRoot } from "react-dom/client";
import { DeviceSessions } from "./DeviceSessions";
import { supabase } from "@/integrations/supabase/client";
jest.mock("@/integrations/supabase/client", () => ({supabase:{rpc:jest.fn(), auth:{signOut:jest.fn()}}}));
const rpc = supabase.rpc as unknown as jest.Mock;
const signOut = supabase.auth.signOut as jest.Mock;
const current = {browser:"Chrome",platform:"Android",signed_in:"2026-12-19T00:00:00Z",last_refresh:"2026-12-19T01:00:00Z",current_session:true};
const other = {...current,platform:"Windows",current_session:false};
const reply = (data:unknown) => ({abortSignal: async () => ({data,error:null})});
beforeEach(() => {
  (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  jest.resetAllMocks();
});
afterEach(()=>jest.restoreAllMocks());
async function openCard() {
  const node = document.createElement("div");
  const root = createRoot(node);
  await act(async()=>{root.render(<DeviceSessions />);});
  const button = Array.from(node.querySelectorAll("button")).find(b=>b.textContent?.includes("Sign out"))!;
  return {node,button,close:()=>act(()=>root.unmount())};
}
test("shows the current device and cancels without revoking",async()=>{
  rpc.mockReturnValue(reply([current,other]));
  jest.spyOn(window,"confirm").mockReturnValue(false);
  const ui = await openCard();
  expect(ui.node.textContent).toContain("Chrome on Android");
  expect(ui.node.textContent).toContain("This session");
  await act(async()=>ui.button.click());
  expect(signOut).not.toHaveBeenCalled();
  ui.close();
});
test("confirmed sign out preserves the current session and refreshes",async()=>{
  rpc.mockReturnValueOnce(reply([current,other])).mockReturnValue(reply([current]));
  signOut.mockResolvedValue({error:null});
  jest.spyOn(window,"confirm").mockReturnValue(true);
  const ui = await openCard();
  await act(async()=>ui.button.click());
  expect(signOut).toHaveBeenCalledWith({scope:"others"});
  expect(ui.node.textContent).toContain("No other sessions found");
  expect(ui.button.disabled).toBe(true);
  ui.close();
});
test("missing current session fails closed",async()=>{
  rpc.mockReturnValue(reply([other]));
  const ui = await openCard();
  expect(ui.node.textContent).toContain("Unable to confirm");
  expect(ui.button.disabled).toBe(true);
  ui.close();
});
