import { changeAccountPassword, validatePassword } from "./accountPassword";
const input = {current:"old-passphrase-123",next:"new-passphrase-456",confirmation:"new-passphrase-456"};
const account = {id:"synthetic-id",identities:[{provider:"email"}]};
const adapter = () => ({
  getUser: jest.fn().mockResolvedValue({data:{user:account},error:null}),
  updateUser: jest.fn().mockResolvedValue({error:null}),
});
test("rejects missing current password, too short, mismatch and same password", () => {
  for (const i of [{...input,current:""},{...input,next:"short",confirmation:"short"},{...input,confirmation:"wrong"},{...input,next:input.current,confirmation:input.current}])
    expect(validatePassword(i)).not.toBeNull();
});
test("submits only to the verified active account's native password API", async () => {
  const auth=adapter();
  expect(await changeAccountPassword(auth,account.id,input)).toEqual({ok:true});
  expect(auth.updateUser).toHaveBeenCalledWith({current_password:input.current,password:input.next});
});
test("rejects switched, anonymous, missing, and social-only identities before any change", async () => {
  for(const user of [null,{...account,id:"other"},{...account,is_anonymous:true},{...account,identities:[{provider:"google"}]}]){
    const auth=adapter();auth.getUser.mockResolvedValue({data:{user},error:null});
    expect((await changeAccountPassword(auth,account.id,input)).ok).toBe(false);
    expect(auth.updateUser).not.toHaveBeenCalled();
  }
});
test("reauthentication response is explicit; nonce goes only to updateUser", async () => {
  const auth=adapter();auth.updateUser.mockResolvedValueOnce({error:{code:"reauthentication_needed"}});
  expect(await changeAccountPassword(auth,account.id,input)).toEqual({ok:false,code:"reauthentication-needed"});
  expect(await changeAccountPassword(auth,account.id,{...input,nonce:"123456"})).toEqual({ok:true});
  expect(auth.updateUser).toHaveBeenLastCalledWith({current_password:input.current,password:input.next,nonce:"123456"});
});
test("API failures are not leaked or retried with another provider", async () => {
  const auth=adapter();auth.updateUser.mockRejectedValue(Error("synthetic secret"));
  expect(await changeAccountPassword(auth,account.id,input)).toEqual({ok:false,code:"failed"});
  expect(auth.updateUser).toHaveBeenCalledTimes(1);
});
