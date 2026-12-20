import { parseMarksheet } from '../marksheetParser';
const subjects = ['English', 'Mathematics', 'Science', 'Social Studies', 'Hindi', 'Accountancy', 'Informatics Practices'];
describe('marksheet OCR parser', () => {
  test('reads explicit CBSE component totals, preserving zero', () => {
    expect(parseMarksheet('301 ENGLISH CORE 069 020 089 A1\n065 INFORMATICS PRACTICES 066 030 096 A1\nACCOUNTANCY 0', subjects).map(({subject, marks}) => [subject, marks])).toEqual([['English','89'],['Informatics Practices','96'],['Accountancy','0']]);
  });
  test('normalizes explicit denominator and refuses invalid totals', () => {
    expect(parseMarksheet('Mathematics 36/40\nScience 102\nHindi 60 10 75 A1\nRoll number 90001', subjects).map(r => r.marks)).toEqual(['90']);
  });
  test('ignores duplicate conflicting scores and grades on their own', () => {
    expect(parseMarksheet('English 85\nEnglish 89\nHindi A1\nScience 34 34', subjects)).toEqual([]);
  });
  test('does not treat subject codes as marks or conflate courses', () => {
    expect(parseMarksheet('301 English Core\nComputer Science 95\nSocial Science 80', subjects).map(r => r.subject)).toEqual(['Social Studies']);
  });
});
