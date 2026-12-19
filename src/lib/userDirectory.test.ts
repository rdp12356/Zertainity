import { directoryRole, directoryStatusLabels, directoryDate, mayManageDirectoryUser } from "./userDirectory";
describe("user directory access and status",()=>{
  test("role priority is explicit and empty roles mean student",()=>{
    expect(directoryRole(["user","admin"])).toBe("admin");
    expect(directoryRole(["editor","owner"])).toBe("owner");
    expect(directoryRole([])).toBe("user");
  });
  test("owner and self accounts cannot be managed through the directory",()=>{
    expect(mayManageDirectoryUser("me",true,{id:"other",roles:["owner"]})).toBe(false);
    expect(mayManageDirectoryUser("me",true,{id:"me",roles:["admin"]})).toBe(false);
    expect(mayManageDirectoryUser(undefined,true,{id:"other",roles:[]})).toBe(false);
  });
  test("only owners can manage other administrators",()=>{
    expect(mayManageDirectoryUser("me",false,{id:"other",roles:["admin","user"]})).toBe(false);
    expect(mayManageDirectoryUser("me",true,{id:"other",roles:["admin"]})).toBe(true);
    expect(mayManageDirectoryUser("me",false,{id:"other",roles:[]})).toBe(true);
  });
  test("verification is distinguished from pending invites and missing sign-ins",()=>{
    expect(directoryStatusLabels.invited).not.toEqual(directoryStatusLabels.unverified);
    expect(directoryStatusLabels.active).toBe("Verified");
    expect(directoryDate(null)).toBe("Never");
  });
});
