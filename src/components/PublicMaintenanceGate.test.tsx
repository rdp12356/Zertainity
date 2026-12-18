import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { PublicMaintenanceGate } from "./PublicMaintenanceGate";
import { readMaintenanceStatus } from "@/lib/maintenance";
import { isMaintenanceExemptHost } from "@/lib/maintenancePolicy";

jest.mock("@/lib/maintenance",()=>({maintenanceQueryKey:["site-maintenance-status"],readMaintenanceStatus:jest.fn()}));
jest.mock("@/lib/maintenancePolicy",()=>({...jest.requireActual("@/lib/maintenancePolicy"),isMaintenanceExemptHost:jest.fn()}));
const read=readMaintenanceStatus as jest.MockedFunction<typeof readMaintenanceStatus>;
const exempt=isMaintenanceExemptHost as jest.MockedFunction<typeof isMaintenanceExemptHost>;
const off={id:1,enabled:false,revision:0,updated_at:"2026-12-18T07:00:00Z"} as const;
const on={...off,enabled:true,revision:1};
let client:QueryClient;
let container:HTMLDivElement;
let root:Root;
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean };

async function mount(){
  client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  container=document.createElement("div");
  document.body.appendChild(container);
  root=createRoot(container);
  await act(async()=>{root.render(<HelmetProvider><QueryClientProvider client={client}><PublicMaintenanceGate><div>Public app content</div></PublicMaintenanceGate></QueryClientProvider></HelmetProvider>);});
}
async function expectText(text:string){
  for(let i=0;i<40;i++){
    if(container.textContent?.includes(text))return;
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  }
  expect(container.textContent).toContain(text);
}
beforeEach(()=>{globals.IS_REACT_ACT_ENVIRONMENT=true;read.mockReset();exempt.mockReturnValue(false);});
afterEach(async()=>{if(root)await act(async()=>root.unmount());client?.clear();container?.remove();globals.IS_REACT_ACT_ENVIRONMENT=false;});
test("normal state renders public app",async()=>{read.mockResolvedValue(off);await mount();await expectText("Public app content");});
test("maintenance hides application and retry restores it",async()=>{
  read.mockResolvedValue(on);await mount();await expectText("We'll be back soon");
  expect(container.textContent).not.toContain("Public app content");
  read.mockResolvedValue({...off,revision:2});
  const button=Array.from(container.querySelectorAll("button")).find(node=>node.textContent?.includes("Check again"));
  expect(button).toBeDefined();
  await act(async()=>{button?.click();});
  await expectText("Public app content");
});
test("lookup failure never falsely shows app",async()=>{read.mockRejectedValue(new Error("unavailable"));await mount();await expectText("Zertainity is temporarily unavailable");expect(container.textContent).not.toContain("Public app content");});
test("Studio exempt from public status lookup",async()=>{exempt.mockReturnValue(true);await mount();await expectText("Public app content");expect(read).not.toHaveBeenCalled();});
