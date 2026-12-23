// The DonutDash Ambassador Agreement: what an ambassador accepts when they
// apply, and again whenever AGREEMENT_VERSION changes.
//
// DRAFT — written in plain language as a starting point. Have a lawyer
// review it before launch. Bump AGREEMENT_VERSION whenever the text changes
// in substance: every ambassador is then asked to accept the new version
// before their next payout (dd_amb_create_payout requires an acceptance).
//
// The English text governs. The Khmer page shows the English text with a
// note saying so, rather than an unreviewed translation of legal terms.

export const AGREEMENT_VERSION = '2026-12-22'

export interface AgreementSection { title: string; body: string }

export const AGREEMENT_SECTIONS: AgreementSection[] = [
  {
    title: '1. You are an independent contractor',
    body: 'Being a DonutDash ambassador does not make you an employee, partner or agent of DonutDash. You choose when, where and how you promote DonutDash, and you pay your own costs. You cannot sign contracts or make promises on DonutDash’s behalf.',
  },
  {
    title: '2. How you earn',
    body: 'You earn the commissions shown in your dashboard for genuine new customers and shops who join through your link or code and complete qualifying orders. Commissions wait for a pending period and are reversed if the order is cancelled or refunded. Rates may change; a change applies only to orders completed after it, never to commissions you have already earned.',
  },
  {
    title: '3. Taxes',
    body: 'You are responsible for your own taxes. Before DonutDash pays you, you must submit a completed W-9 with your legal name, address and taxpayer ID (SSN or EIN). DonutDash may report what it pays you to the IRS on Form 1099-NEC.',
  },
  {
    title: '4. Say that you are paid',
    body: 'Whenever you promote DonutDash — posts, videos, stories, messages, flyers — you must clearly say that you earn a reward, for example “#ad”, “#DonutDashAmbassador” or “I earn a reward if you order with my link”. Put it where people will see it before they click, not hidden in a list of hashtags. This is required by the U.S. Federal Trade Commission’s rules on endorsements.',
  },
  {
    title: '5. Be honest and respectful',
    body: 'Only say things about DonutDash, its shops and its prices that are true. Do not send spam, text people who did not agree to hear from you, buy ads on the DonutDash name, or pretend to be DonutDash or a shop. Follow the rules of every platform you post on.',
  },
  {
    title: '6. No self-referrals or fake activity',
    body: 'You may not earn from your own orders or shop, from accounts you control, from fake or paid-for orders, or from people you pay to sign up. DonutDash may withhold or reverse commissions connected to such activity, and may close your ambassador account.',
  },
  {
    title: '7. Payouts',
    body: 'DonutDash pays available commissions by the method you choose in your dashboard (Zelle, PayPal or check), on its own schedule. Keep your payout details current; DonutDash is not responsible for payments sent to details you provided.',
  },
  {
    title: '8. Ending the agreement',
    body: 'You can stop at any time. DonutDash can change, pause or end the program, or your participation, at any time. Commissions that are already available when your participation ends will still be paid, unless they are connected to a breach of this agreement.',
  },
]

/** One-line summary shown next to the acceptance checkbox. */
export const AGREEMENT_SUMMARY = {
  en: 'I accept the DonutDash Ambassador Agreement: I am an independent contractor, I will submit a W-9 before being paid, I will clearly disclose that I earn a reward whenever I promote DonutDash, and I will not self-refer or create fake activity.',
  km: 'ខ្ញុំទទួលយកកិច្ចព្រមព្រៀងឯកអគ្គរដ្ឋទូត DonutDash៖ ខ្ញុំជាអ្នកម៉ៅការឯករាជ្យ ខ្ញុំនឹងដាក់ទម្រង់ W-9 មុនពេលទទួលប្រាក់ ខ្ញុំនឹងបញ្ជាក់យ៉ាងច្បាស់ថាខ្ញុំទទួលបានរង្វាន់រាល់ពេលដែលខ្ញុំផ្សព្វផ្សាយ DonutDash ហើយខ្ញុំនឹងមិនណែនាំខ្លួនឯង ឬបង្កើតសកម្មភាពក្លែងក្លាយឡើយ។',
} as const

export const AGREEMENT_ENGLISH_GOVERNS_KM = 'កិច្ចព្រមព្រៀងនេះមានជាភាសាអង់គ្លេស ហើយកំណែភាសាអង់គ្លេសជាកំណែដែលមានសុពលភាព។'
