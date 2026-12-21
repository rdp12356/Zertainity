import { collegeProgrammes, filterProgrammes, historicalComparisons } from "./collegeExplorer";
const colleges = [{ id: "rajagiri-rcss", name: "Rajagiri", location: "Kochi, Kerala", courses: ["BCA (Hons)", "BA Psychology", "MBA"],
  programme_evidence: {"BCA (Hons)": {source_url:"https://rajagiri.edu",checked_on:"2026-12-20",admission_note:"Check eligibility."}} }];
const filters = { query:"", location:"", maxFee:"", verifiedOnly:false };
test("finder excludes postgraduate courses and unknown fees from a specific budget", () => {
  const programmes = collegeProgrammes(colleges);
  expect(programmes).toHaveLength(2);
  expect(filterProgrammes(programmes,{...filters, location:"kerala", maxFee:"45000"}).map(p=>p.course)).toEqual(["BCA (Hons)"]);
  expect(filterProgrammes(programmes,{...filters, maxFee:"30000"})).toHaveLength(0);
  expect(filterProgrammes(programmes,{...filters, verifiedOnly:true})).toHaveLength(1);
  expect(filterProgrammes(programmes,{...filters, query:"rajagiri psychology"})).toHaveLength(1);
});
test("historical benchmark is programme and category matched; missing records stay missing", () => {
  const scores = historicalComparisons("srcc-d","B.Com (Hons)","UR",950);
  expect(scores).toHaveLength(1);
  expect(scores[0].difference).toBeCloseTo(32.5694267);
  expect(historicalComparisons("srcc-d","B.Com (Hons)","invalid",950)).toEqual([]);
  expect(historicalComparisons("rajagiri-rcss","BCA (Hons)","UR",950)).toEqual([]);
  expect(historicalComparisons("srcc-d","B.Com (Hons)","UR",1001)).toEqual([]);
});
