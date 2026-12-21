import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Privacy Policy — Aevia", description: "How Aevia handles account, planning, calendar and AI data." };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="21 December 2026">
      <p>This policy explains what Aevia collects, why it is used, and the choices you have. Aevia is currently an MVP beta, so the product may change; material changes to this policy will be reflected here with a new date.</p>
      <LegalSection title="Data you provide">
        <p>When you create an account, Aevia stores your name, email address and authentication records through Supabase. Passwords are handled by Supabase Auth and are not stored by Aevia in plain text.</p>
        <p>When you use Aevia, it stores the planning data you create or import: tasks, calendar events, commitments, thoughts, focus sessions, preferences and assistant messages.</p>
      </LegalSection>
      <LegalSection title="Calendar connections">
        <p>If you connect Google Calendar, Aevia requests permission to read and write calendar events. OAuth tokens are encrypted before storage and are used only to sync the calendar you connected. You can disconnect Google Calendar in account settings; disconnecting revokes access where possible and removes Aevia’s stored token record.</p>
        <p>Calendar screenshots or ICS files you import are processed to extract events for your plan.</p>
      </LegalSection>
      <LegalSection title="AI processing">
        <p>When you ask Aevia to interpret a task, plan or disruption, the relevant text and planning context are sent to Groq, our AI model provider, to generate a response. Do not include secrets or highly sensitive information in tasks or assistant messages.</p>
      </LegalSection>
      <LegalSection title="How data is used">
        <p>Aevia uses your data to operate your account, sync your plan across devices, provide calendar and AI features, secure the service, diagnose errors and improve the MVP. Aevia does not sell personal data.</p>
      </LegalSection>
      <LegalSection title="Service providers">
        <p>Aevia relies on Supabase for authentication and database hosting, Vercel or a comparable host for the web application, Groq for AI responses, and Google if you connect Google Calendar. These providers process data only as needed to provide their services.</p>
      </LegalSection>
      <LegalSection title="Retention and deletion">
        <p>Your planning data is kept while your account is active. You may request account and data deletion through the contact route published on aeviaplan.com. Some records may be retained where required for security, fraud prevention or legal compliance.</p>
      </LegalSection>
      <LegalSection title="Your rights">
        <p>Depending on where you live, you may have rights to access, correct, export, restrict or delete your personal data, and to object to certain processing. Contact Aevia through aeviaplan.com to exercise those rights.</p>
      </LegalSection>
      <LegalSection title="Security">
        <p>Aevia uses encrypted connections, row-level security in the database, and encrypted storage for Google Calendar tokens. No online service can guarantee absolute security, so use a unique password and keep your email account secure.</p>
      </LegalSection>
    </LegalPage>
  );
}
