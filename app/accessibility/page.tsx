import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Accessibility",
  description: "Aevia's accessibility commitment, current status, known limitations and feedback route.",
  alternates: { canonical: "/accessibility" },
};

export default function AccessibilityPage() {
  return (
    <LegalPage title="Accessibility" updated="27 December 2026">
      <p>
        Aevia should be usable by as many people as possible, including people who use a keyboard,
        screen reader, screen magnification, voice control, or reduced-motion settings. We aim to
        meet WCAG 2.2 AA and the functional accessibility principles used in Europe: perceivable,
        operable, understandable and robust.
      </p>

      <LegalSection title="What we do">
        <p>
          We use semantic page structure and headings, visible keyboard focus, labelled form fields,
          descriptive links and buttons, text alternatives for meaningful images, layouts that adapt
          to narrow screens and zoom, and respect for reduced-motion preferences. Colour is not the
          only way information is conveyed in core flows such as sign-in, sign-up and planning.
        </p>
      </LegalSection>

      <LegalSection title="Current status">
        <p>
          Aevia is an MVP beta and has not yet had a full independent accessibility audit. Core public
          pages and account flows are being checked against WCAG 2.2 AA, but we do not claim full
          conformance yet.
        </p>
      </LegalSection>

      <LegalSection title="Known limitations">
        <p>
          Some dense calendar and planning views may be difficult with a screen reader or at high zoom.
          Drag-and-drop or visual scheduling interactions may not yet have a complete keyboard
          alternative everywhere. AI-generated suggestions and imported calendar content depend on the
          quality of the source material. We treat these as defects to fix, not as acceptable permanent
          barriers.
        </p>
      </LegalSection>

      <LegalSection title="Feedback and alternatives">
        <p>
          If any part of Aevia is inaccessible to you, email accessibility@aeviaplan.com and tell us the page, the assistive technology you use, and what you were
          trying to do. We will try to provide the information or complete the task another way while
          we fix the underlying issue.
        </p>
        <p>
          Aevia is operated by Aziz Abbasov, based in Tallinn, Estonia. This statement will be updated
          after a full accessibility audit and before public launch.
        </p>
      </LegalSection>

      <LegalSection title="European accessibility requirements">
        <p>
          The European Accessibility Act has applied to covered consumer e-commerce services since
          28 June 2025, implemented in Estonia through the Products and Services Accessibility Act.
          Microenterprises providing services are exempt from those service requirements, but Aevia
          aims to meet the underlying accessibility principles regardless of exemption status.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
