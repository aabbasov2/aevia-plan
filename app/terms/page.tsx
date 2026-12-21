import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Terms of Service — Aevia", description: "Terms for using the Aevia MVP beta." };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="21 December 2026">
      <p>These terms govern your use of Aevia, an AI-assisted planning product currently offered as an MVP beta. By creating an account or using Aevia, you agree to these terms and the Privacy Policy.</p>
      <LegalSection title="The beta service">
        <p>Aevia helps you capture tasks, understand capacity, schedule work and recover when plans change. Features may be added, changed or removed during the beta. The service may occasionally be unavailable or produce incorrect suggestions.</p>
        <p>Aevia is a planning aid, not a guarantee that work will be completed and not a substitute for professional, medical, legal or financial advice. Review AI suggestions and calendar changes before relying on them.</p>
      </LegalSection>
      <LegalSection title="Your account">
        <p>You are responsible for accurate account information, keeping your password secure, and activity under your account. Tell Aevia promptly if you believe your account has been compromised.</p>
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
        <p>Aevia is free during the MVP beta unless a price is clearly shown before purchase. If paid plans are introduced, the price, billing period and cancellation terms will be presented before you are charged.</p>
      </LegalSection>
      <LegalSection title="Liability">
        <p>To the extent permitted by law, Aevia is provided “as is” during the beta and is not liable for indirect or consequential losses, missed deadlines, or decisions made from AI suggestions. Nothing in these terms limits liability that cannot legally be limited.</p>
      </LegalSection>
      <LegalSection title="Ending use">
        <p>You may stop using Aevia at any time and request account deletion through the contact route published on aeviaplan.com. Aevia may discontinue the beta or an account for material breach of these terms.</p>
      </LegalSection>
      <LegalSection title="Changes">
        <p>These terms may be updated as the product develops. The date above will change when they do. Continuing to use Aevia after an update means you accept the revised terms.</p>
      </LegalSection>
    </LegalPage>
  );
}
