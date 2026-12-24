/** Original, low-stakes educational simulations. No professional advice or fit scoring. */
export interface CareerTrial {
  title: string;
  scenario: string;
  steps: readonly string[];
  rubric: readonly string[];
  skill: string;
  minutes: number;
}
const trials: Readonly<Record<string, CareerTrial>> = {
  "software-engineer": {
    "title": "Design a school event sign-up",
    "scenario": "A school club needs a simple sign-up process for 30 students. Design how it should work using paper or pseudocode.",
    "steps": [
      "List three required inputs and two invalid inputs.",
      "Sketch a sign-up flow with a full-capacity message.",
      "Write three test cases, including one failure."
    ],
    "rubric": [
      "I handled invalid input.",
      "I considered duplicate sign-ups or full capacity.",
      "My test cases include an edge case."
    ],
    "skill": "Logical thinking, testing and basic programming",
    "minutes": 15
  },
  "data-scientist": {
    "title": "Find a pattern in fictional study data",
    "scenario": "Five fictional students study for 1, 2, 3, 4 and 5 hours and score 45, 62, 55, 74 and 71. Use a notebook or spreadsheet.",
    "steps": [
      "Calculate the mean score.",
      "Draw a scatter plot and describe the trend.",
      "Identify one reason these five observations cannot establish causation."
    ],
    "rubric": [
      "My calculation is correct.",
      "My plot labels both axes.",
      "I distinguished a trend from proof of causation."
    ],
    "skill": "Descriptive statistics and data interpretation",
    "minutes": 15
  },
  "ai-ml-engineer": {
    "title": "Build a rule-based classifier",
    "scenario": "Imagine sorting fictional school messages into event, homework and other categories. No real messages or AI tools are needed.",
    "steps": [
      "Invent six short sample messages, two per category.",
      "Write simple keyword rules and manually classify the examples.",
      "Create two ambiguous messages and explain how your rules could fail."
    ],
    "rubric": [
      "I tested all categories.",
      "I included ambiguous examples.",
      "I described one limitation of the classifier."
    ],
    "skill": "Classification, evaluation and ambiguity",
    "minutes": 15
  },
  "cybersecurity-analyst": {
    "title": "Review a fictional security alert",
    "scenario": "A made-up school club receives a message asking members to send their passwords to an unfamiliar address. Work only with this fictional scenario.",
    "steps": [
      "Identify three warning signs in the request.",
      "Write a safe reporting and verification plan.",
      "Suggest two preventative steps for the club."
    ],
    "rubric": [
      "I avoided clicking or sending credentials.",
      "My plan has a reporting step.",
      "My prevention ideas protect users rather than target an attacker."
    ],
    "skill": "Security awareness and incident triage",
    "minutes": 15
  },
  "chartered-accountant-ca": {
    "title": "Reconcile a sample cashbook",
    "scenario": "A fictional club starts with ₹2,000, receives ₹1,200 in dues, spends ₹450 on printing and ₹300 on stationery. Its closing cash count is ₹2,400.",
    "steps": [
      "Calculate the expected closing balance.",
      "Compare the expected amount with the observed amount and identify the difference.",
      "List two records you would check before deciding the cause."
    ],
    "rubric": [
      "I calculated ₹2,450 expected closing cash.",
      "I identified the ₹50 shortage.",
      "I proposed verification before assigning blame."
    ],
    "skill": "Bookkeeping, reconciliation and professional skepticism",
    "minutes": 15
  },
  "financial-analyst": {
    "title": "Compare two fictional projects",
    "scenario": "Project A costs ₹10,000 and estimates ₹13,000 in total receipts. Project B costs ₹15,000 and estimates ₹18,500. Ignore timing and taxes for this exercise.",
    "steps": [
      "Calculate each project's estimated surplus.",
      "Calculate surplus as a percentage of cost.",
      "Explain why estimates alone are insufficient for choosing between projects."
    ],
    "rubric": [
      "I found both estimated surpluses.",
      "I compared percentages as well as rupee amounts.",
      "I identified at least one uncertainty."
    ],
    "skill": "Financial arithmetic and risk awareness",
    "minutes": 15
  },
  "mechanical-engineer": {
    "title": "Improve a paper bridge",
    "scenario": "Design a paper bridge spanning 15 cm between two stable books. Use only paper and lightweight objects; do not use valuable or heavy items.",
    "steps": [
      "Sketch two folding designs.",
      "Use the same number of light paper clips to compare both designs safely.",
      "Record what changed and suggest one improvement."
    ],
    "rubric": [
      "I kept the span and paper quantity consistent.",
      "I recorded observations.",
      "I explained a design trade-off."
    ],
    "skill": "Prototyping, fair testing and mechanics",
    "minutes": 20
  },
  "civil-engineer": {
    "title": "Plan an accessible walkway",
    "scenario": "Sketch a fictional school entrance connecting a gate, classroom and garden. The site is a rectangle 20 m by 10 m; this is a concept exercise, not a construction plan.",
    "steps": [
      "Draw a scaled site sketch.",
      "Identify obstacles and propose a clear accessible route.",
      "List assumptions and details a qualified engineer would need to check."
    ],
    "rubric": [
      "My route connects the destinations.",
      "I considered accessibility and drainage.",
      "I distinguished concept design from engineering approval."
    ],
    "skill": "Spatial planning and constraints",
    "minutes": 15
  },
  "doctor-mbbs": {
    "title": "Practise organising fictional health information",
    "scenario": "Use only fictional details: a student describes being tired after a busy week. The task is communication, not diagnosis or treatment.",
    "steps": [
      "Separate reported observations from assumptions.",
      "Write three respectful clarification questions.",
      "Explain why a clinician needs further information and appropriate evaluation."
    ],
    "rubric": [
      "I did not diagnose or recommend treatment.",
      "I distinguished facts from assumptions.",
      "My questions are respectful and relevant."
    ],
    "skill": "Listening, evidence organisation and uncertainty",
    "minutes": 15
  },
  "ui-ux-designer": {
    "title": "Redesign a library search screen",
    "scenario": "Imagine a student needs to find a book in a fictional school library catalogue using a phone.",
    "steps": [
      "Sketch a search screen and results list.",
      "Design an empty-result message with a useful next step.",
      "Check text contrast, clear labels and touch target spacing."
    ],
    "rubric": [
      "My design has a clear search action.",
      "I included an empty state.",
      "I considered accessibility."
    ],
    "skill": "Interface design and usability",
    "minutes": 15
  },
  "corporate-lawyer": {
    "title": "Review a fictional club agreement",
    "scenario": "A fictional school club agreement says a member must return borrowed books within seven days, but does not define extensions or lost books. This is academic practice, not legal advice.",
    "steps": [
      "Identify two ambiguous terms.",
      "Draft a clearer version of one clause.",
      "Explain how the clause could be understood differently by each party."
    ],
    "rubric": [
      "I identified ambiguities.",
      "My rewrite is clear and neutral.",
      "I considered both parties' perspectives."
    ],
    "skill": "Precise writing, interpretation and reasoning",
    "minutes": 15
  },
  "journalist-reporter": {
    "title": "Verify a fictional school news story",
    "scenario": "Two fictional students give conflicting accounts of when a school event starts. An undated poster lists 10 am.",
    "steps": [
      "List what is known and what is unverified.",
      "Identify two appropriate sources to consult.",
      "Write a two-sentence update that clearly marks uncertainty."
    ],
    "rubric": [
      "I separated fact from claim.",
      "I did not invent missing facts.",
      "I used neutral language."
    ],
    "skill": "Verification, interviewing and news writing",
    "minutes": 15
  },
  "school-teacher": {
    "title": "Teach a five-minute concept",
    "scenario": "Choose a school concept you already understand, such as percentages or a simple grammar rule.",
    "steps": [
      "Write a one-sentence learning objective.",
      "Create an example and a short practice question.",
      "Explain how you would check understanding and adapt if a learner is confused."
    ],
    "rubric": [
      "My objective is measurable.",
      "My example matches the objective.",
      "I included a check for understanding."
    ],
    "skill": "Lesson planning, communication and feedback",
    "minutes": 15
  },
  "architect": {
    "title": "Design a compact reading corner",
    "scenario": "A fictional school has a 3 m by 4 m room for a reading corner. Work with a sketch, not construction plans.",
    "steps": [
      "Draw a floor plan with desks, bookshelves and a doorway.",
      "Leave a clear movement route and identify a light source.",
      "Explain your trade-offs between space, comfort and accessibility."
    ],
    "rubric": [
      "My sketch shows dimensions.",
      "I considered movement and light.",
      "I explained one trade-off."
    ],
    "skill": "Spatial design, accessibility and communication",
    "minutes": 15
  }
};
export function getCareerTrial(slug: string | null | undefined): CareerTrial | undefined {
  return slug && Object.prototype.hasOwnProperty.call(trials, slug) ? trials[slug] : undefined;
}
export const CAREER_TRIAL_SLUGS = Object.keys(trials);
