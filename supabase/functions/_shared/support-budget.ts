export type SupportMessage = { role: "user" | "assistant"; content: string };
export const MAX_CONTEXT_CHARS = 4000;
export const MAX_CONTEXT_MESSAGES = 6;
export const MAX_OUTPUT_TOKENS = 384;
export function validateSupportMessages(value: unknown): value is SupportMessage[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 20 &&
    value.every(item => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string" && item.content.trim().length > 0 && item.content.length <= MAX_CONTEXT_CHARS) &&
    value[value.length - 1].role === "user";
}
export function compactSupportMessages(messages: SupportMessage[]): SupportMessage[] {
  const selected: SupportMessage[] = [];
  let remaining = MAX_CONTEXT_CHARS;
  for (let i = messages.length - 1; i >= 0 && selected.length < MAX_CONTEXT_MESSAGES; i--) {
    const message = messages[i];
    if (message.content.length > remaining) break;
    selected.unshift({ role: message.role, content: message.content });
    remaining -= message.content.length;
  }
  // Do not begin context with an orphaned assistant response.
  while (selected[0]?.role === "assistant") selected.shift();
  return selected;
}
export function localNavigationAnswer(message: string): string | undefined {
  const q = message.toLowerCase().trim().replace(/[?!.,]+$/g, "").replace(/\s+/g, " ");
  const rules: [RegExp, string][] = [
    [/^(hi|hello|hey|namaste)$/, "Hi! I can help you explore careers, exams, assessments and account settings. What would you like to know?"],
    [/^(how (do i|can i) (start|begin) (the |my )?(assessment|quiz)|start (assessment|quiz)|where is the quiz)$/, "Start at /education-level and follow the assessment steps. Find your recommendations on /results."],
    [/^(how (do i|can i) (reset|change) (my )?password|forgot (my )?password|password reset)$/, "Open /auth and choose Forgot Password. Follow the recovery email; never share your password or verification code."],
    [/^(where (can i|do i) (find|browse|see) careers|browse careers|career list)$/, "Browse the career catalogue at /careers and explore education roadmaps at /pathways."],
    [/^(where (can i|do i) (find|browse|see) exams|exam list|entrance exam list)$/, "Visit /exams for entrance exam information and official links."],
    [/^(contact support|support email|how (do i|can i) contact (support|zertainity))$/, "Visit /contact or email support@zertainity.in."],
    [/^(where are (my )?settings|account settings|profile settings)$/, "Open /settings to manage your account."],
  ];
  return rules.find(([pattern]) => pattern.test(q))?.[1];
}
