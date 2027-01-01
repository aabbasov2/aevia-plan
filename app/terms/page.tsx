import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/legal/LegalPage";
import { LAUNCH30_FULL_TERMS, LAUNCH30_SHORT_LINE } from "@/lib/promotion-terms";
import { SELLER_ADDRESS_LINE, SELLER_REGISTRY_CODE } from "@/lib/seller-identity";

export const metadata: Metadata = { title: "Terms of Service", description: "Terms for using Aevia, including plans, pricing, cancellation and withdrawal.", alternates: { canonical: "/terms" } };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="30 December 2026">
      <p>These terms govern your use of Aevia, an AI-assisted planning product. By creating an account or using Aevia, you agree to these terms and the Privacy Policy.</p>
      <LegalSection title="Who you are contracting with">
        <p>Aevia is provided and sold by Aziz Abbasov, a sole proprietor (FIE) based in Tallinn, Estonia. Published address: {SELLER_ADDRESS_LINE}. FIE registry code: {SELLER_REGISTRY_CODE}. You can contact Aevia at <a className="text-gold underline" href="mailto:hello@aeviaplan.com">hello@aeviaplan.com</a>.</p>
      </LegalSection>
      <LegalSection title="The service">
        <p>Aevia helps you capture tasks, understand capacity, schedule work and recover when plans change. Aevia is an early-stage product: features may be added, changed or removed, and the service may occasionally be unavailable or produce incorrect suggestions. Material changes that reduce a paid plan you have already paid for will not apply to your current paid period, except for the overall AI fair-use budget pause disclosed under Plans and fees, which applies to every plan.</p>
        <p>Aevia is a planning aid, not a guarantee that work will be completed and not a substitute for professional, medical, legal or financial advice. Review AI suggestions and calendar changes before relying on them.</p>
      </LegalSection>
      <LegalSection title="Your account">
        <p>You must be 18 or over to create an account; by signing up you confirm that you are. You are responsible for accurate account information, keeping your password secure, and activity under your account. Tell Aevia promptly if you believe your account has been compromised.</p>
      </LegalSection>
      <LegalSection title="Acceptable use">
        <p>Do not misuse Aevia, attempt to access another person’s data, interfere with the service, upload unlawful content, or use automated access in a way that harms the service or other users. Aevia may suspend accounts that create a security, legal or operational risk.</p>
      </LegalSection>
      <LegalSection title="Your content">
        <p>You retain ownership of the tasks, events and other content you add. You give Aevia permission to store, process and display that content only as needed to operate and improve the service, including sending relevant context to AI and calendar providers when you use those features, as described in the Privacy Policy.</p>
      </LegalSection>
      <LegalSection title="Third-party services">
        <p>Supabase (accounts and data), Vercel (hosting), OpenAI (AI), Stripe (payments), Resend (transactional email), Upstash (rate-limit counters), Cloudflare Turnstile (bot protection on sign-up and password-reset forms) and Google (sign-in and Calendar, if you connect them) are separate services with their own terms. Aevia is not responsible for outages or changes in those services, but will make reasonable efforts to handle failures gracefully.</p>
      </LegalSection>
      <LegalSection title="Plans and fees">
        <p>Free costs €0 and needs no card. It includes 15 AI planning actions a month.</p>
        <p>Plus costs €9/month or €84/year (€7/month billed yearly) and includes 300 fair-use AI planning actions a month. There is no Plus trial: Plus is paid from day one. Plus is a subscription that renews automatically at the same interval until you cancel.</p>
        <p>Student includes 150 AI planning actions a month. After verification with a university email, Student first month free (once per verified student), then €24 per semester. A semester is 6 calendar months from payment. Each semester is a one-time payment: Student never auto-charges and never auto-renews. When a free month or paid semester ends, you actively choose to pay for another semester or you move to Free. Student status is verified by university email, re-checked yearly, for a maximum of four years. If your institution domain is not recognised automatically, contact hello@aeviaplan.com with proof of enrolment for manual review; enrolment documents you send are read only to decide that review and are deleted once the decision is made (see the Privacy Policy).</p>
        <p>AI allowances also have daily fair-use limits (Free 5, Student 20, Plus 30 actions a day), and syllabus and rota imports are not metered against the AI allowance within a fair-use import limit (25 imports a semester on Free, 75 on Student and 100 on Plus); imports past that limit count as 3 AI actions each. Allowances reset monthly as shown on the Membership page; unused actions do not roll over.</p>
        <p>AI also has an overall fair-use cost ceiling of €50 a month across all Aevia users (with a daily burst limit). If that ceiling is reached, AI features pause for everyone — including Free, Student and Plus users who still have allowance left — until it resets. Core planning (tasks, calendar, day plans) keeps working during a pause. This ceiling exists so AI costs cannot make the service unsustainable; it is disclosed here rather than sold as unlimited AI.</p>
        <p>Prices shown are the total amount you pay. Aevia is not currently VAT-registered, so no VAT is added to, or shown separately in, the price. No charge happens until checkout shows the total price, billing period, renewal terms and cancellation terms and you confirm payment. If paid checkout is not enabled, nothing can be charged.</p>
      </LegalSection>
      <LegalSection title="Cancellation">
        <p>Cancelling and withdrawing are different. To cancel Plus renewal, go to the Membership page and use Manage billing (the Stripe customer portal). Cancellation stops future renewal; access continues until the end of the period you already paid for, and the current period is not refunded outside the withdrawal right below or your statutory rights. Student needs no cancellation because it never auto-renews.</p>
      </LegalSection>
      <LegalSection title="14-day withdrawal">
        <p>At checkout you expressly request that your paid plan starts immediately and acknowledge these withdrawal terms. As a consumer you may withdraw from a paid plan within 14 days of payment, without giving a reason, using the Withdraw button on the Membership page or by emailing <a className="text-gold underline" href="mailto:hello@aeviaplan.com">hello@aeviaplan.com</a>.</p>
        <p>Withdrawal ends the paid plan immediately. If you withdraw within the first 24 hours after payment, Aevia refunds the full amount you actually paid. After the first 24 hours, Aevia refunds the unused part of the amount you actually paid, to your original payment method, with proportionate payment for the part already supplied: each started day counts as a day used, measured against the paid period. After the 14-day window, cancellation (above) is the route and does not refund the current period.</p>
      </LegalSection>
      <LegalSection title="LAUNCH30 promotion" id="launch30">
        <p>{LAUNCH30_SHORT_LINE}</p>
        <ol className="list-decimal space-y-2 pl-5">
          {LAUNCH30_FULL_TERMS.map((term) => <li key={term}>{term}</li>)}
        </ol>
      </LegalSection>
      <LegalSection title="Liability">
        <p>To the extent permitted by law, Aevia is not liable for indirect or consequential losses, missed deadlines, or decisions made from AI suggestions. Nothing in these terms limits liability that cannot legally be limited, or your statutory consumer rights.</p>
      </LegalSection>
      <LegalSection title="Ending use">
        <p>You may stop using Aevia at any time. You can delete your account in Settings (Privacy &amp; your data); deletion cancels any active Plus subscription first, as described in the Privacy Policy. Aevia may discontinue the service or an account for material breach of these terms; if Aevia discontinues a paid plan before your paid period ends for reasons other than your breach, the unused part will be refunded.</p>
      </LegalSection>
      <LegalSection title="Accessibility">
        <p>Aevia aims to be perceivable, operable, understandable and robust, following WCAG 2.2 AA as the working standard, without yet claiming full conformance. Current status, known limitations and the feedback route are described on the Accessibility page. If a barrier prevents you using Aevia, contact <a className="text-gold underline" href="mailto:accessibility@aeviaplan.com">accessibility@aeviaplan.com</a> and we will try to provide an alternative while fixing the issue.</p>
      </LegalSection>
      <LegalSection title="Changes and governing law">
        <p>These terms may be updated as the product develops. The date above will change when they do, and material changes will be notified in the product or by email before they take effect. Price changes apply only to future periods, with advance notice, so you can cancel before renewal. Continuing to use Aevia after an update takes effect means you accept the revised terms.</p>
        <p>These terms are governed by Estonian law. If you are a consumer, this does not deprive you of the protection of mandatory consumer law in your country of residence, or of your right to bring proceedings there.</p>
      </LegalSection>
    </LegalPage>
  );
}
