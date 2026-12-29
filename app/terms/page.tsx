import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Terms of Service", description: "Terms for using the Aevia MVP beta.", alternates: { canonical: "/terms" } };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="29 December 2026">
      <p>These terms govern your use of Aevia, an AI-assisted planning product currently offered as an MVP beta. By creating an account or using Aevia, you agree to these terms and the Privacy Policy.</p>
      <LegalSection title="The beta service">
        <p>Aevia helps you capture tasks, understand capacity, schedule work and recover when plans change. Features may be added, changed or removed during the beta. The service may occasionally be unavailable or produce incorrect suggestions.</p>
        <p>Aevia is a planning aid, not a guarantee that work will be completed and not a substitute for professional, medical, legal or financial advice. Review AI suggestions and calendar changes before relying on them.</p>
      </LegalSection>
      <LegalSection title="Your account">
        <p>You must be 18 or over. You are responsible for accurate account information, keeping your password secure, and activity under your account. Tell Aevia promptly if you believe your account has been compromised.</p>
      </LegalSection>
      <LegalSection title="Acceptable use">
        <p>Do not misuse Aevia, attempt to access another person’s data, interfere with the service, upload unlawful content, or use automated access in a way that harms the service or other users. Aevia may suspend accounts that create a security, legal or operational risk.</p>
      </LegalSection>
      <LegalSection title="Your content">
        <p>You retain ownership of the tasks, events and other content you add. You give Aevia permission to store, process and display that content only as needed to operate and improve the service, including sending relevant context to AI and calendar providers when you use those features.</p>
      </LegalSection>
      <LegalSection title="Third-party services">
        <p>Google Calendar, Supabase, Groq and hosting providers are separate services with their own terms. Aevia is not responsible for outages or changes in those services, but will make reasonable efforts to handle failures gracefully.</p>
      </LegalSection>
      <LegalSection title="Fees">
        <p>Aevia is free during the beta; no card is required. Planned pricing: Plus €84/year (€7/month billed yearly) or €9/month; Student first semester free, then €24/semester (€4/month), verified by university email re-checked yearly, maximum four years, and never auto-charged after the free semester — you actively choose to continue or move to Free. No charge happens until checkout shows total price including VAT, billing period, renewal and cancellation terms and you confirm. You may cancel in settings; cancellation stops future renewal. At checkout you expressly request immediate start and acknowledge the withdrawal terms: consumers may withdraw within 14 days of payment in Settings (Plan &amp; billing → Withdraw within 14 days) or by emailing hello@aeviaplan.com; withdrawal cancels the plan immediately and refunds the unused part, with proportionate payment for days already supplied. Deleting your account cancels any active subscription first.</p>
      </LegalSection>
      <LegalSection title="Liability">
        <p>To the extent permitted by law, Aevia is provided “as is” during the beta and is not liable for indirect or consequential losses, missed deadlines, or decisions made from AI suggestions. Nothing in these terms limits liability that cannot legally be limited.</p>
      </LegalSection>
      <LegalSection title="Ending use">
        <p>You may stop using Aevia at any time and request account deletion through the contact route published on aeviaplan.com. Aevia may discontinue the beta or an account for material breach of these terms.</p>
      </LegalSection>
      <LegalSection title="Accessibility">
        <p>Aevia aims to be perceivable, operable, understandable and robust, following WCAG 2.2 AA as the working standard. Current status, known limitations and the feedback route are described on the Accessibility page. If a barrier prevents you using Aevia, contact us through aeviaplan.com and we will try to provide an alternative while fixing the issue.</p>
      </LegalSection>
      <LegalSection title="Changes">
        <p>These terms may be updated as the product develops. The date above will change when they do. Continuing to use Aevia after an update means you accept the revised terms.</p>
      </LegalSection>
    </LegalPage>
  );
}
