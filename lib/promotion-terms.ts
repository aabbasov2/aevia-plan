// LAUNCH30 promotion — single source for user-facing copy.
// Draft approved for local preparation 2026-12-30; do not advertise
// externally until Stripe live coupon config is dashboard-verified
// (30%, duration=once, Plus products only, first-time, max 100,
// expires 31 Jan 2027) and Aziz gives the push go under the QA hold.
export const LAUNCH30 = {
  code: "LAUNCH30",
  percentOff: 30,
  plusMonthlyEur: 9,
  plusMonthlyDiscountedEur: 6.3,
  plusYearlyEur: 84,
  plusYearlyDiscountedEur: 58.8,
  studentSemesterEur: 24,
  maxRedemptions: 100,
  endsAt: "31 January 2027 at 23:59 (Europe/Tallinn)",
  termsPath: "/terms#launch30",
  termsUrl: "https://aeviaplan.com/terms#launch30",
} as const;

export const LAUNCH30_SHORT_LINE =
  "LAUNCH30: 30% off your first Aevia Plus payment (€9/month or €84/year). " +
  "New Plus subscribers only, one use per customer, first 100 redemptions, " +
  "ends 31 January 2027 at 23:59 (Europe/Tallinn). Plus only — does not " +
  "apply to Student (€24/semester) or the student free month, and cannot " +
  "be combined with other offers. Renews at the standard price unless cancelled.";

export const LAUNCH30_FULL_TERMS: readonly string[] = [
  "Offer: 30% discount on the first payment of an Aevia Plus subscription (monthly €9 → €6.30, or yearly €84 → €58.80), using code LAUNCH30 at checkout.",
  "Eligibility: new Plus subscribers making their first Plus payment. One redemption per customer/account. Existing or returning Plus subscribers are not eligible.",
  "Exclusions: does not apply to the Student plan (€24/semester), the student 1-month-free offer, or any other plan or add-on. Cannot be combined or stacked with any other discount, promotion, or offer.",
  "Availability: limited to the first 100 redemptions and ends 31 January 2027 at 23:59 Europe/Tallinn, whichever comes first. The code must be entered at checkout before payment; discounts cannot be applied retroactively.",
  "Renewal: after the discounted first payment, Plus renews automatically at the then-standard price (€9/month or €84/year) unless cancelled before the renewal date. Cancellation stops future renewals; access continues until the end of the paid period.",
  "Refunds/withdrawal: statutory consumer withdrawal rights apply as set out in these Terms of Service; any refund is calculated on the amount actually paid (discounted price) — in full if you withdraw within the first 24 hours, thereafter proportionate to use where the law allows.",
  "No cash value: the code has no cash value, is non-transferable, and cannot be sold or exchanged.",
  "Abuse: Aevia may cancel redemptions obtained through fraud, multiple accounts created to evade the one-per-customer limit, or other abuse, and may end or amend the promotion early for legal or technical reasons. Amendments do not affect discounts already applied to a completed payment.",
  "Prices shown are the total amount you pay; Aevia is not currently VAT-registered, so no VAT is added. These Terms of Service and the Privacy Policy apply in addition to these promotion terms.",
];
