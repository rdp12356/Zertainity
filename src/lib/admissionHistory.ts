// Published allocation scores: different examinations, years or rounds may
// have different scales; never compare these to a Class XII board average.
type AllocationRecord = {
  course: string;
  year: string;
  round: number;
  scores: Record<string, number>;
  source: string;
};
const roundOne = 'https://admission.uod.ac.in/userfiles/downloads/2025/19072025_CutOff_UG_Round_One.pdf#page=68';
export const ADMISSION_HISTORY: Record<string, AllocationRecord[]> = {
  'srcc-d': [
    { course: 'B.Com (Hons)', year: '2025–26', round: 1, scores: { UR: 917.4305733, OBC: 849.420209, SC: 792.4889146, ST: 747.5161822, EWS: 874.1215703, PwBD: 726.8842867 }, source: roundOne },
    { course: 'BA (Hons) Economics', year: '2025–26', round: 1, scores: { UR: 908.9028325, OBC: 802.255158, SC: 722.7448906, ST: 609.9305017, EWS: 824.3039519, PwBD: 610.2727581 }, source: roundOne },
    { course: 'B.Com (Hons)', year: '2025–26', round: 3, scores: { SC: 776.8558529, ST: 715.1288939 }, source: 'https://admission.uod.ac.in/2025/userfiles/downloads/13-08-2025-CutOff_UG_Round_Three.pdf#page=44' },
  ],
};
