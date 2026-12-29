import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Privacy Policy", description: "How Aevia handles account, planning, calendar, AI, cookie and technical data.", alternates: { canonical: "/privacy" } };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="29 December 2026">
      <p>This policy explains what personal data Aevia collects, why it is used, who receives it, how long it is kept, and the rights you have. Aevia is currently an MVP beta; material changes will be reflected here with a new date and, where appropriate, notice in the product or by email.</p>

      <LegalSection title="Who is responsible">
        <p>Aevia is currently operated by Aziz Abbasov, based in Tallinn, Estonia, who is the data controller. Privacy and data-rights requests can be sent to privacy@aeviaplan.com. A publishable postal address must still be added before public launch.</p>
      </LegalSection>

      <LegalSection title="Data you provide">
        <p>When you create an account, Aevia stores your name, email address and authentication records through Supabase. Passwords are handled by Supabase Auth and are not stored by Aevia in plain text.</p>
        <p>When you use Aevia, it stores the planning data you create or import: tasks, calendar events, commitments, thoughts, focus sessions, preferences, assistant messages and related metadata.</p>
      </LegalSection>

      <LegalSection title="Data collected automatically">
        <p>When you use Aevia, technical data may be processed to operate and secure the service, such as IP address, browser and device information, timestamps, error logs and security events. Aevia does not sell personal data and does not use advertising trackers. Optional privacy-friendly analytics (Plausible) loads only after you accept the consent banner; rejecting is equally easy and you can withdraw in one tap in Settings (Privacy & your data) or by contacting privacy@aeviaplan.com. Raw analytics events are kept no longer than 13 months, then aggregated or deleted. Analytics events are allowlisted product milestones (for example first plan applied, active minutes per session) without task content, stored first-party and in Plausible (EU) only after consent. Separately, Aevia records per-account AI usage (call counts, token counts and estimated cost, never prompt content) to enforce plan allowances and control costs under legitimate interests; this ledger is deleted with your account and included in your data export.</p>
      </LegalSection>

      <LegalSection title="Why data is used and legal bases">
        <p>Account and planning data are processed to provide the service you requested (GDPR Article 6(1)(b), contract). Security, abuse prevention, diagnostics and service improvement rely on legitimate interests (Article 6(1)(f)), balanced against your rights. Optional calendar connections and any optional cookies or analytics rely on your consent where required (Article 6(1)(a)); you can withdraw consent without affecting earlier lawful processing. Some records may be kept to meet legal obligations (Article 6(1)(c)).</p>
      </LegalSection>

      <LegalSection title="Calendar connections">
        <p>If you connect Google Calendar, Aevia requests permission to read and write events on your primary Google calendar only (the calendar you own) and receives your Google account email for the connection. OAuth tokens are encrypted before storage and used only to sync that primary calendar. You can disconnect Google Calendar in account settings; disconnecting revokes access at Google and removes Aevia’s stored token record. Disconnecting also removes synced Google event copies from your Aevia workspace; items created only in Aevia stay.</p>
        <p>Calendar screenshots or ICS files you import are processed to extract events for your plan. Review extracted events before applying them; screenshots are sent to the AI provider for extraction and are not stored by Aevia after processing. Google Calendar data is used only to provide sync you requested (Limited Use); when you use AI planning features (AI chat or disruption replan), event titles, start times, durations and kinds — including titles of events synced from Google Calendar, up to 80 events in chat and 100 in replan — are sent to Groq, our AI provider, as planning context. Event descriptions, attendees and locations are not sent.</p>
      </LegalSection>

      <LegalSection title="AI processing">
        <p>When you ask Aevia to interpret a task, plan or disruption, the relevant text and planning context are sent to Groq, our AI model provider, to generate a response. AI suggestions are planning aids and should be reviewed before you rely on them. Do not include secrets or highly sensitive information in tasks or assistant messages.</p>
      </LegalSection>

      <LegalSection title="Service providers and transfers">
        <p>Aevia relies on Supabase for authentication and database hosting, Vercel or a comparable host for the web application, Groq for AI responses, and Google if you connect Google Calendar. These providers process data only as needed to provide their services. Some providers may process data outside the EEA; where that happens, transfers must rely on an adequacy decision or appropriate safeguards such as standard contractual clauses, which must be confirmed in provider agreements before public launch.</p>
      </LegalSection>

      <LegalSection title="Cookies and local storage">
        <p>Aevia uses strictly necessary cookies and local storage for sign-in, security, account-scoped planning state and interface preferences such as sidebar visibility. These do not require consent where they are essential to provide the service you requested. If analytics, advertising or other non-essential cookies are added, they must not be set before consent, and consent must be as easy to withdraw as to give.</p>
      </LegalSection>

      <LegalSection title="Retention and deletion">
        <p>Your planning data is kept while your account is active. You can delete your account and data in Settings (Privacy & your data), which removes workspace data, any Google connection and your sign-in identity, or contact privacy@aeviaplan.com. Backups rotate within 30 days and security logs are kept up to 90 days, then deleted. Billing records, if paid plans launch, are kept as tax law requires. Some records may be retained where required for security, fraud prevention or legal compliance.</p>
      </LegalSection>

      <LegalSection title="Your rights">
        <p>Under the GDPR you may have rights to access, rectify, erase, restrict or port your personal data, object to certain processing, and withdraw consent where processing relies on consent. Contact Aevia using the privacy contact above to exercise those rights. You also have the right to complain to a supervisory authority; in Estonia that is the Data Protection Inspectorate (Andmekaitse Inspektsioon).</p>
      </LegalSection>

      <LegalSection title="Children">
        <p>Aevia is for people aged 18 or over. Do not create an account if you are under 18.</p>
      </LegalSection>

      <LegalSection title="Security">
        <p>Aevia uses encrypted connections, row-level security in the database, and encrypted storage for Google Calendar tokens. No online service can guarantee absolute security, so use a unique password and keep your email account secure.</p>
      </LegalSection>
    </LegalPage>
  );
}
