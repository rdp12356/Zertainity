import { LegalPage, type LegalSection } from "@/components/LegalPage";

const LAST_UPDATED_ISO = "2026-11-29";
const LAST_UPDATED_LABEL = "29 November 2026";

const SECTIONS: LegalSection[] = [
    {
        id: "introduction",
        num: "01",
        title: "Introduction & Scope",
        bullets: [
            { lead: "Who we are", text: "Zertainity — a data-driven career-guidance platform for students in India." },
            { lead: "What this covers", text: "www.zertainity.in plus any associated web pages, APIs, or services (the “Platform”)." },
            { lead: "Privacy principles", text: "Academic performance, ability assessments, and aspirations — this policy explains in plain language how data is handled with a focus on Indian privacy law (including the Digital Personal Data Protection Act, 2023) and applicable regional consent rules. This summary is informational and subject to periodic legal review." },
        ],
    },
    {
        id: "data-we-collect",
        num: "02",
        title: "Data We Collect",
        intro: "We follow strict data minimization — only what the Platform needs to function.",
        bullets: [
            { lead: "Account", text: "Name, email, and authentication credentials (managed securely by Supabase Auth)." },
            { lead: "Academic profile", text: "Education stage, board (CBSE/ICSE/State/IB), grade, subjects, marks, and optional achievements." },
            { lead: "Assessment data", text: "Quiz responses measuring reasoning, verbal ability, critical thinking, and RIASEC interests — used solely to compute your career recommendations." },
            { lead: "Usage data", text: "Careers explored, pages viewed, device/browser type, and visit timestamps when analytics consent is provided." },
            { lead: "Cookies & storage", text: "Essential session storage for login/security; optional analytics and advertising cookies controlled through our Privacy & Cookie Preferences." },
        ],
        note: { lead: "Never collected", text: "No financial data, biometrics, medical records, caste/religion, or political beliefs. Please don't enter these in open text fields." },
    },
    {
        id: "why-we-process",
        num: "03",
        title: "Why We Process It",
        bullets: [
            { lead: "Personalized guidance", text: "Generate stream, career, and exam recommendations from your academic profile." },
            { lead: "Continuity", text: "Save progress and preferences so you can resume on any device." },
            { lead: "Security", text: "Detect anomalies, enforce rate limits, prevent abuse, and keep the Platform stable." },
            { lead: "Improvement", text: "Analyze aggregated traffic trends (with consent) to improve career and exam guides." },
            { lead: "Legal compliance", text: "Respond to lawful requests and enforce our Terms of Service." },
        ],
    },
    {
        id: "legal-basis",
        num: "04",
        title: "Legal Basis",
        bullets: [
            { lead: "Consent", text: "You choose whether to take assessments and separately choose whether to permit analytics or personalized advertising cookies." },
            { lead: "Contract", text: "Delivering the core features you registered for." },
            { lead: "Legitimate interests", text: "Security, abuse prevention, and service reliability — without overriding your rights." },
            { lead: "Legal obligation", text: "Where applicable law mandates retention or disclosure." },
        ],
    },
    {
        id: "third-parties",
        num: "05",
        title: "Third Parties, Cookies & Google AdSense",
        intro: "We never sell or rent your personal data. Services operate under clear data separation:",
        bullets: [
            { lead: "Supabase", text: "Database and authentication protected by Row Level Security (RLS) so users cannot read each other's records." },
            { lead: "Transactional email (Resend)", text: "Verification links, password resets, and account deletion confirmations only." },
            { lead: "Google AdSense & advertising cookies", text: "To keep public career guides free, Zertainity displays ads on approved informational pages via Google AdSense. Third-party vendors, including Google, use cookies (such as Google advertising / DoubleClick cookies) to serve ads based on a user's prior visits to this website or other websites." },
            { lead: "Personalized vs. non-personalized ads", text: "Google's use of advertising cookies enables it and its partners to serve ads based on your visits to Zertainity and other sites on the Internet. Where personalized advertising is declined or restricted (including by default before consent), Zertainity requests non-personalized ads from Google." },
            { lead: "Strict student assessment isolation", text: "Your academic marks, board scores, psychometric/RIASEC responses, and personal student profile data are NEVER transmitted to Google AdSense or any advertising vendor for ad targeting." },
            { lead: "Opt-out & regional consent controls", text: "You may opt out of personalized advertising at any time via Google Ads Settings (https://adssettings.google.com), the Digital Advertising Alliance opt-out page (https://optout.aboutads.info), your browser cookie settings, or the Privacy & Cookie Preferences link in our footer. Zertainity defaults to non-personalized advertising signals (ad_personalization: denied), and regions requiring a Google-certified IAB TCF v2.2 Consent Management Platform (such as the EEA, UK, and Switzerland) require enabling a certified CMP (e.g., Google Funding Choices) in Google AdSense before personalized ad cookies are used." },
            { lead: "Analytics", text: "Loaded only with consent on public pages — never used to profile individual student marks." },
        ],
    },
    {
        id: "security",
        num: "06",
        title: "Security",
        bullets: [
            { lead: "In transit", text: "TLS/HTTPS encryption on every connection." },
            { lead: "At rest", text: "Database-level encryption." },
            { lead: "Passwords", text: "Modern cryptographic hashing — never stored in plaintext." },
            { lead: "Isolation", text: "Row Level Security means the database itself blocks cross-user access." },
        ],
        note: { lead: "If something looks wrong", text: "Report suspected unauthorized access immediately to security@zertainity.in." },
    },
    {
        id: "retention",
        num: "07",
        title: "Retention & Deletion",
        bullets: [
            { lead: "While active", text: "Data is kept only while your account is active or as needed for the purposes above." },
            { lead: "On deletion", text: "Delete your account anytime from Settings (with fresh password or OAuth re-authentication) or by emailing privacy@zertainity.in — login credentials, profile, saved careers, shared links, and assessment history are erased." },
            { lead: "Audit minimization", text: "Minimal non-linkable operational audit records or statutory logs may be retained only as required for security and legal compliance." },
        ],
    },
    {
        id: "your-rights",
        num: "08",
        title: "Your Rights",
        bullets: [
            { lead: "Access", text: "Request or export a summary of the data we hold about you from Settings." },
            { lead: "Rectification", text: "Correct inaccurate or incomplete profile information." },
            { lead: "Erasure", text: "Permanently delete your account and personal records from Settings." },
            { lead: "Withdraw consent", text: "Change analytics or advertising preferences any time via the Privacy & Cookie Preferences footer control." },
            { lead: "Grievance redressal", text: "Contact our Grievance Officer at privacy@zertainity.in, or escalate to the relevant data protection authority." },
        ],
    },
    {
        id: "minors",
        num: "09",
        title: "Protection of Minors",
        bullets: [
            { lead: "Age", text: "The Platform is intended for students 13+; users under 18 should review choices with a parent, guardian, or educator." },
            { lead: "Under 13", text: "We do not knowingly collect personal data from children under 13. Parents or guardians may contact privacy@zertainity.in for prompt removal." },
            { lead: "Student ad protection", text: "We exclude all assessment workflows, results screens, and private dashboards from advertising scripts." },
        ],
    },
    {
        id: "transfers",
        num: "10",
        title: "Cross-Border Transfers",
        bullets: [
            { lead: "Where data lives", text: "Cloud infrastructure (Supabase, Vercel, Cloudflare) may process requests globally." },
            { lead: "Safeguards", text: "Encrypted transport and access controls apply regardless of processing region." },
        ],
    },
    {
        id: "changes",
        num: "11",
        title: "Changes to This Policy",
        bullets: [
            { lead: "Versioning", text: "The “Last Updated” date reflects the latest revision; material changes receive prominent on-Platform notice." },
        ],
    },
    {
        id: "contact",
        num: "12",
        title: "Contact & Grievance Officer",
        bullets: [
            { lead: "Email", text: "privacy@zertainity.in" },
            { lead: "Web form", text: "/contact" },
        ],
        note: { lead: "Grievance Contact", text: "The address above is our designated point of contact for privacy and data-protection requests." },
    },
];

export default function PrivacyPolicy() {
    return (
        <LegalPage
            title="Privacy Policy"
            blurb="Plain-language answers to what we collect, how Google AdSense cookies work, and the control you have."
            updatedLabel={LAST_UPDATED_LABEL}
            path="/privacy-policy"
            schemaType="PrivacyPolicy"
            description="Learn how Zertainity collects, uses, and protects your personal and academic data, how Google AdSense advertising cookies work, and how to opt out or delete your account."
            keywords="Zertainity privacy policy, Google AdSense cookies, student data privacy, opt out personalized ads, DPDP privacy policy"
            publishedTime="2026-05-01"
            modifiedTime={LAST_UPDATED_ISO}
            tldr={[
                "We never sell student data or pass marks/quiz answers to ad networks.",
                "Public guides use AdSense; non-personalized ads apply when ad personalization is off.",
                "Manage cookies anytime or opt out via Google Ads Settings / aboutads.info.",
                "Delete your account anytime from Settings — questions → privacy@zertainity.in.",
            ]}
            sections={SECTIONS}
        />
    );
}
