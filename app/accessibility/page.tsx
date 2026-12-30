import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/legal/LegalPage";
import { SELLER_ADDRESS_LINE, SELLER_REGISTRY_CODE } from "@/lib/seller-identity";

export const metadata: Metadata = {
  title: "Accessibility",
  description: "Aevia's accessibility commitment, current status, known limitations and feedback route.",
  alternates: { canonical: "/accessibility" },
};

export default function AccessibilityPage() {
  return (
    <LegalPage title="Accessibility" updated="30 December 2026">
      <p>
        Aevia should be usable by as many people as possible, including people who use a keyboard,
        screen reader, screen magnification, voice control, or reduced-motion settings. We aim to
        meet WCAG 2.2 AA and the functional accessibility principles used in Europe: perceivable,
        operable, understandable and robust.
      </p>

      <LegalSection title="What we do">
        <p>
          We work towards semantic page structure and headings, visible keyboard focus, labelled form
          fields, descriptive links and buttons, text alternatives for meaningful images, layouts that
          adapt to narrow screens and zoom, and respect for reduced-motion preferences. We do not yet
          meet all of these everywhere; the known gaps below are part of the current status, not fine
          print.
        </p>
      </LegalSection>

      <LegalSection title="Current status">
        <p>
          Aevia is an early-stage product and has not yet had a full independent accessibility audit.
          Core public pages and account flows are being checked against WCAG 2.2 AA, but we do not
          claim full conformance yet.
        </p>
      </LegalSection>

      <LegalSection title="Known limitations">
        <p>
          Some dense calendar and planning views may be difficult with a screen reader or at high zoom.
          In some create/edit dialogs, selected options are currently shown by colour without being
          announced to assistive technology, some dialogs do not yet manage keyboard focus or the
          Escape key consistently, and some form errors are not yet programmatically linked to their
          fields. Drag-and-drop or visual scheduling interactions may not yet have a complete keyboard
          alternative everywhere, and some text contrast is below AA. AI-generated suggestions and
          imported calendar content depend on the quality of the source material. We treat these as
          defects to fix, not as acceptable permanent barriers.
        </p>
      </LegalSection>

      <LegalSection title="Feedback and alternatives">
        <p>
          If any part of Aevia is inaccessible to you, email <a className="text-gold underline" href="mailto:accessibility@aeviaplan.com">accessibility@aeviaplan.com</a> and tell us the page, the assistive technology you use, and what you were
          trying to do. We will try to provide the information or complete the task another way while
          we fix the underlying issue.
        </p>
        <p>
          Aevia is operated by Aziz Abbasov, a sole proprietor (FIE) based in Tallinn, Estonia.
          Published address: {SELLER_ADDRESS_LINE}. FIE registry code: {SELLER_REGISTRY_CODE}. This
          statement will be updated as limitations are fixed and after a full accessibility audit.
        </p>
      </LegalSection>

      <LegalSection title="European accessibility requirements">
        <p>
          The European Accessibility Act has applied to covered consumer e-commerce services since
          28 June 2025, implemented in Estonia through the Products and Services Accessibility Act.
          Microenterprises providing services are exempt from some of those service requirements.
          Whether or not an exemption applies to Aevia, we aim to meet the underlying accessibility
          principles regardless.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
