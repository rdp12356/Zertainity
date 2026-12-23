/** @jest-environment node */
import { readBoundedJson, globalAiLimit } from "../../../supabase/functions/_shared/request-safety";
test("limits AI attempts with conservative defaults and fails closed on invalid config", () => {
  expect([undefined,"","30","0","61","-1","bad","3.5"].map(globalAiLimit)).toEqual([60,60,30,0,0,0,0,0]);
});
test("bounded reader accepts JSON and rejects malformed and oversized data", async () => {
  expect(await readBoundedJson(new Request("https://example.test",{method:"POST",body:'{"ok":true}'}),100)).toEqual({ok:true});
  await expect(readBoundedJson(new Request("https://example.test",{method:"POST",body:"x".repeat(101)}),100)).rejects.toMatchObject({status:413});
  await expect(readBoundedJson(new Request("https://example.test",{method:"POST",body:"{broken"}),100)).rejects.toMatchObject({status:400});
  await expect(readBoundedJson(new Request("https://example.test",{method:"POST",body:"{}",headers:{"content-length":"101"}}),100)).rejects.toMatchObject({status:413});
});
