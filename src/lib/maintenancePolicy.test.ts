import { isMaintenanceExemptHost, parseMaintenanceStatus, publicSiteState } from "./maintenancePolicy";
const off = { id: 1, enabled: false, revision: 0, updated_at: "2026-12-18T07:00:00Z" } as const;
const on = { ...off, enabled: true, revision: 1 };
test("only official Studio host is exempt",()=> {
  expect(isMaintenanceExemptHost("admin.zertainity.in")).toBe(true);
  for(const host of ["zertainity.in","www.zertainity.in","zertainity.pages.dev","admin.zertainity.in.example.org","localhost"]) expect(isMaintenanceExemptHost(host)).toBe(false);
});
test("all public status states including unavailable fail closed",()=>{
  expect(publicSiteState(undefined,true,false)).toBe("checking");
  expect(publicSiteState(undefined,false,true)).toBe("unavailable");
  expect(publicSiteState(off,false,true)).toBe("unavailable");
  expect(publicSiteState(off,false,false)).toBe("online");
  expect(publicSiteState(on,false,false)).toBe("maintenance");
  expect(publicSiteState(on,false,true)).toBe("maintenance");
});
test("malformed status is rejected",()=>{
  expect(parseMaintenanceStatus(off)).toEqual(off);
  for(const invalid of [null,{}, {...off,enabled:"false"}, {...off,revision:-1},{...off,id:2},{...off,updated_at:"invalid"}]) expect(()=>parseMaintenanceStatus(invalid)).toThrow();
});
