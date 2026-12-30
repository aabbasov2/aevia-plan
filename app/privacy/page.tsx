import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/legal/LegalPage";
import { SELLER_ADDRESS_LINE, SELLER_REGISTRY_CODE } from "@/lib/seller-identity";

export const metadata: Metadata = { title: "Privacy Policy", description: "How Aevia handles account, planning, calendar, AI, payment, cookie and technical data.", alternates: { canonical: "/privacy" } };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="30 December 2026">
      <p>This policy explains what personal data Aevia collects, why it is used, who receives it, how long it is kept, and the rights you have. Material changes will be reflected here with a new date and, where appropriate, notice in the product or by email.</p>

      <LegalSection title="Who is responsible">
        <p>Aevia is operated by Aziz Abbasov, a sole proprietor (FIE) based in Tallinn, Estonia, who is the data controller and the seller of any paid plan. Published address: {SELLER_ADDRESS_LINE}. FIE registry code: {SELLER_REGISTRY_CODE}. Privacy and data-rights requests can be sent to <a className="text-gold underline" href="mailto:privacy@aeviaplan.com">privacy@aeviaplan.com</a>; general questions to <a className="text-gold underline" href="mailto:hello@aeviaplan.com">hello@aeviaplan.com</a>.</p>
      </LegalSection>

      <LegalSection title="Data you provide">
        <p>When you create an account, Aevia stores your name, email address and authentication records through Supabase. Passwords are handled by Supabase Auth and are not stored by Aevia in plain text. If you sign in with Google, Aevia receives your Google account email and basic profile information from Google.</p>
        <p>When you use Aevia, it stores the planning data you create or import: tasks (including notes), calendar events, commitments, thoughts, focus sessions, preferences, assistant messages and related metadata.</p>
        <p>If you verify student status, Aevia stores the university email address you provide, its institution domain, your verification status and the relevant dates (verified, free-month end, expiry). A one-time code is sent to that address; only a protected hash of the code is stored, not the code itself. To enforce one free month per verified student and prevent abuse, Aevia keeps a claim record containing your university email in normalised plain-text form (lowercase, plus-tag removed — it is not hashed), the free-month end date and the claim date. This record is kept indefinitely, including after account deletion, because the offer is one free month per inbox ever; deleting it would let the same inbox claim repeatedly. It is used only to enforce that limit, is not used for marketing, and your account link is detached from it when your verification record is deleted. Student-code send records (account, normalised email, send time) are kept for up to 30 days for fraud prevention and are deleted when you delete your account. If you email proof of enrolment for manual student review, it is read only to decide that review and deleted once the decision is made.</p>
        <p>If you pay for a plan, payment is taken by Stripe. Stripe collects your card details and the billing details it needs to take payment; Aevia does not receive or store your full card number. Aevia is not VAT-registered and does not collect tax IDs. Aevia stores your plan, billing status, current period dates and a Stripe customer reference so it can provide the plan you paid for.</p>
      </LegalSection>

      <LegalSection title="Data collected automatically">
        <p>When you use Aevia, technical data may be processed to operate and secure the service, such as IP address, browser and device information, timestamps, error logs and security events. Rate-limit and AI-quota counters are kept briefly, keyed by your account ID or, for signed-out abuse prevention, your IP address.</p>
        <p>Aevia does not sell personal data and does not use advertising trackers or third-party analytics. Optional product analytics are first-party only: allowlisted product milestones (for example first plan applied, active minutes per session), without task content, stored in Aevia&apos;s own database (Supabase) and only after you accept the consent banner. Rejecting is equally easy, and you can withdraw consent in Settings (Privacy &amp; your data) or by contacting <a className="text-gold underline" href="mailto:privacy@aeviaplan.com">privacy@aeviaplan.com</a>. Raw analytics events are kept for no longer than 13 months and then deleted; aggregates that no longer identify you may be kept longer.</p>
        <p>Separately, Aevia records per-account AI usage (daily call counts, token counts and estimated cost, never prompt content) to enforce plan allowances and control costs. This ledger is deleted with your account.</p>
      </LegalSection>

      <LegalSection title="Why data is used and legal bases">
        <p>Account, planning, student-verification and payment data are processed to provide the service and any paid plan you requested (GDPR Article 6(1)(b), contract). Security, abuse prevention, diagnostics, AI-usage accounting and service improvement rely on legitimate interests (Article 6(1)(f)), balanced against your rights. Optional calendar connections and optional analytics rely on your consent where required (Article 6(1)(a)); you can withdraw consent without affecting earlier lawful processing. Billing and tax records are kept to meet legal obligations (Article 6(1)(c)).</p>
      </LegalSection>

      <LegalSection title="Calendar connections">
        <p>If you connect Google Calendar, Aevia requests permission to read and write events on your primary Google calendar only (the calendar you own) and receives your Google account email for the connection. OAuth tokens are encrypted before storage and used only to sync that primary calendar. You can disconnect Google Calendar in account settings; disconnecting revokes access at Google and removes Aevia&apos;s stored token record. Disconnecting also removes synced Google event copies from your Aevia workspace; items created only in Aevia stay.</p>
        <p>Calendar screenshots or ICS files you import are processed to extract events for your plan. Review extracted events before applying them; screenshots are sent to the AI provider for extraction and are not stored by Aevia after processing. Google Calendar data is used only to provide the sync you requested (Limited Use), except that when you use AI planning features, event titles and timing are sent to the AI provider as described below.</p>
      </LegalSection>

      <LegalSection title="AI processing">
        <p>When you use an AI feature, the relevant text and planning context are sent to OpenAI, our AI model provider, to generate a response. Depending on the feature, that can include task titles and task notes, assistant messages, your stated working hours and preferences, and event titles, start times, durations and kinds — including titles of events synced from Google Calendar (up to 80 events in AI chat and 100 in disruption replan). Event descriptions, attendees and locations are not sent. Calendar screenshots you import are sent to OpenAI for extraction.</p>
        <p>Under the OpenAI API terms, data sent through the API is not used to train OpenAI models. OpenAI may keep prompts and responses in abuse-monitoring logs for up to 30 days; Aevia does not store your AI prompts after processing.</p>
        <p>AI suggestions are planning aids and should be reviewed before you rely on them. Do not include secrets or highly sensitive information in tasks, notes or assistant messages.</p>
      </LegalSection>

      <LegalSection title="Service providers and transfers">
        <p>Aevia relies on the following providers, each processing data only as needed to provide its service:</p>
        <ul className="list-disc space-y-2 pl-5">
          <li>Supabase — authentication, database hosting, first-party analytics events and the AI-usage ledger.</li>
          <li>Vercel — web application hosting, including IP addresses and technical logs.</li>
          <li>OpenAI — AI responses, receiving the planning context described above.</li>
          <li>Stripe — payments, receiving your email, billing details, card details and plan information.</li>
          <li>Cloudflare Turnstile — bot protection on the sign-up and password-reset forms; Cloudflare receives your IP address and browser signals needed to run the security check. This is a security-essential check and runs before any analytics consent choice.</li>
          <li>Resend — transactional email, receiving your account email and name for the welcome email and your university email for student verification codes.</li>
          <li>Upstash — short-lived rate-limit and quota counters keyed by account ID or IP address.</li>
          <li>Google — only if you sign in with Google or connect Google Calendar.</li>
        </ul>
        <p>Some providers may process data outside the EEA. Where that happens, transfers rely on an adequacy decision or appropriate safeguards such as standard contractual clauses.</p>
      </LegalSection>

      <LegalSection title="Cookies and local storage">
        <p>Aevia uses strictly necessary cookies and local storage for sign-in, security, account-scoped planning state, interface preferences and remembering your analytics choice. These do not require consent where they are essential to provide the service you requested. Optional analytics storage is used only after you accept the consent banner, and consent is as easy to withdraw (Settings → Privacy &amp; your data) as to give. Analytics consent expires after 12 months, or sooner if this policy materially changes, and is then asked again. The Cloudflare Turnstile security check on sign-up and password-reset forms may set strictly necessary security cookies/storage. Aevia sets no advertising cookies.</p>
      </LegalSection>

      <LegalSection title="Retention, export and deletion">
        <p>Your planning data is kept while your account is active. Raw analytics events and AI-usage counters are kept for no longer than 13 months. Rate-limit counters expire with their short windows. Payment and tax records are retained by Stripe under its own legal obligations, including after account deletion, and invoices/receipts remain available from Stripe. Aevia&apos;s own billing linkage (plan, status, Stripe references) is deleted with your account.</p>
        <p>You can export your data in Settings (Privacy &amp; your data). The export covers your account (including your recorded Terms/18+ acceptance), planning data, student-verification record, free-month claim record, student-code send records, AI-usage ledger, analytics events and plan/billing status including Stripe references; passwords, Google OAuth tokens and other credentials are never included. If any category cannot be included in an export file, the file says so, and you can request the missing data at <a className="text-gold underline" href="mailto:privacy@aeviaplan.com">privacy@aeviaplan.com</a>.</p>
        <p>You can delete your account in Settings (Privacy &amp; your data) or by contacting <a className="text-gold underline" href="mailto:privacy@aeviaplan.com">privacy@aeviaplan.com</a>. Deletion cancels any active Plus subscription first, then removes your workspace data, analytics events, AI-usage ledger, student-verification record, any Google connection and your sign-in identity. Deleted data may remain in encrypted backups until they rotate in the normal backup cycle, the free-month claim record is retained indefinitely as described above, and Stripe retains payment/tax records as described above. Data stored locally in your browser may remain on your device until you clear site data for aeviaplan.com.</p>
      </LegalSection>

      <LegalSection title="Your rights">
        <p>Under the GDPR you may have rights to access, rectify, erase, restrict or port your personal data, object to certain processing, and withdraw consent where processing relies on consent. Contact Aevia using the privacy contact above to exercise those rights; Aevia will respond within the time the GDPR allows. You also have the right to complain to a supervisory authority; in Estonia that is the Data Protection Inspectorate (Andmekaitse Inspektsioon).</p>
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
