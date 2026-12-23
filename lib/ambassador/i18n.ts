'use client'

// English + Khmer for the public ambassador page and the ambassador
// dashboard. Same approach as lib/shop-i18n.ts: a flat key → {en, km} map.
// The choice is remembered per device. Admin pages stay English.

import { useCallback, useSyncExternalStore } from 'react'

export type AmbLang = 'en' | 'km'

const T = {
  'lang.toggle': { en: 'ខ្មែរ', km: 'English' },

  // Public page
  'hero.kicker': { en: 'DONUTDASH AMBASSADORS', km: 'ឯកអគ្គរដ្ឋទូត DonutDash' },
  'hero.title': { en: 'Share the donuts you love. Get paid for it.', km: 'ចែករំលែកនំដូណាត់ដែលអ្នកស្រឡាញ់។ ទទួលបានប្រាក់ពីវា។' },
  'hero.body': {
    en: 'Invite friends, neighbors and local shops to DonutDash with your own link. You earn every time someone you bring in orders.',
    km: 'អញ្ជើញមិត្តភក្តិ អ្នកជិតខាង និងហាងក្នុងតំបន់ឱ្យមកប្រើ DonutDash ដោយប្រើតំណផ្ទាល់ខ្លួនរបស់អ្នក។ អ្នកទទួលបានប្រាក់រាល់ពេលដែលអ្នកដែលអ្នកណែនាំធ្វើការបញ្ជាទិញ។',
  },
  'hero.apply': { en: 'Apply now', km: 'ដាក់ពាក្យឥឡូវនេះ' },
  'hero.dashboard': { en: 'Open my dashboard', km: 'បើកផ្ទាំងគ្រប់គ្រងរបស់ខ្ញុំ' },

  'how.title': { en: 'How it works', km: 'របៀបដំណើរការ' },
  'how.1.title': { en: 'Apply', km: 'ដាក់ពាក្យ' },
  'how.1.body': { en: 'Tell us a little about you. We review every application.', km: 'ប្រាប់យើងបន្តិចអំពីខ្លួនអ្នក។ យើងពិនិត្យរាល់ពាក្យស្នើសុំ។' },
  'how.2.title': { en: 'Share your link', km: 'ចែករំលែកតំណរបស់អ្នក' },
  'how.2.body': { en: 'Get a personal link and QR code to post, text or print.', km: 'ទទួលបានតំណផ្ទាល់ខ្លួន និងកូដ QR ដើម្បីបង្ហោះ ផ្ញើសារ ឬបោះពុម្ព។' },
  'how.3.title': { en: 'Earn', km: 'រកប្រាក់' },
  'how.3.body': { en: 'Earnings appear in your dashboard and are paid out by DonutDash.', km: 'ប្រាក់ចំណូលបង្ហាញក្នុងផ្ទាំងគ្រប់គ្រងរបស់អ្នក ហើយ DonutDash ជាអ្នកបើកប្រាក់ជូន។' },

  'earn.title': { en: 'What you earn', km: 'អ្វីដែលអ្នករកបាន' },
  'earn.first_order': { en: 'New customer’s first order', km: 'ការបញ្ជាទិញលើកដំបូងរបស់អតិថិជនថ្មី' },
  'earn.repeat_order': { en: 'Each repeat order in their first {days} days', km: 'ការបញ្ជាទិញម្ដងទៀតនីមួយៗក្នុងរយៈពេល {days} ថ្ងៃដំបូង' },
  'earn.merchant_active': { en: 'A new shop goes live on DonutDash', km: 'ហាងថ្មីចាប់ផ្ដើមដំណើរការលើ DonutDash' },
  'earn.merchant_pos_paid': { en: 'A new shop starts paying for DonutDash POS', km: 'ហាងថ្មីចាប់ផ្ដើមបង់ប្រាក់សម្រាប់ប្រព័ន្ធ POS របស់ DonutDash' },
  'earn.min_order': { en: 'Orders of {amount} or more (before tips and fees).', km: 'ការបញ្ជាទិញចាប់ពី {amount} ឡើងទៅ (មិនរាប់ប្រាក់ធីប និងថ្លៃសេវា)។' },
  'earn.pending': { en: 'Earnings become available {days} days after the order, so refunds can settle.', km: 'ប្រាក់ចំណូលអាចដកបាន {days} ថ្ងៃក្រោយការបញ្ជាទិញ ដើម្បីឱ្យការសងប្រាក់វិញបានដោះស្រាយ។' },
  'earn.levels': { en: 'Levels', km: 'កម្រិត' },
  'earn.levels.body': { en: 'Your level is set by qualifying referrals each month.', km: 'កម្រិតរបស់អ្នកកំណត់ដោយចំនួនការណែនាំដែលមានលក្ខណៈគ្រប់គ្រាន់ក្នុងមួយខែ។' },
  'earn.referrals': { en: '{n}+ referrals / month', km: 'ការណែនាំ {n}+ ក្នុងមួយខែ' },
  'earn.bonus': { en: '{amount} bonus', km: 'ប្រាក់រង្វាន់ {amount}' },

  'apply.title': { en: 'Apply to be an ambassador', km: 'ដាក់ពាក្យធ្វើជាឯកអគ្គរដ្ឋទូត' },
  'apply.signin': { en: 'Sign in or create a free DonutDash account to apply.', km: 'ចូលគណនី ឬបង្កើតគណនី DonutDash ឥតគិតថ្លៃ ដើម្បីដាក់ពាក្យ។' },
  'apply.login': { en: 'Sign in', km: 'ចូលគណនី' },
  'apply.signup': { en: 'Create account', km: 'បង្កើតគណនី' },
  'apply.guest': { en: 'You are checking out as a guest. Create an account to apply.', km: 'អ្នកកំពុងប្រើជាភ្ញៀវ។ សូមបង្កើតគណនីដើម្បីដាក់ពាក្យ។' },
  'apply.name': { en: 'Full name', km: 'ឈ្មោះពេញ' },
  'apply.email': { en: 'Email', km: 'អ៊ីមែល' },
  'apply.phone': { en: 'Phone', km: 'លេខទូរសព្ទ' },
  'apply.city': { en: 'City', km: 'ទីក្រុង' },
  'apply.social': { en: 'Social media links (one per line)', km: 'តំណបណ្ដាញសង្គម (មួយបន្ទាត់ម្ដង)' },
  'apply.social.hint': { en: 'Instagram, TikTok, Facebook, YouTube… up to 5.', km: 'Instagram, TikTok, Facebook, YouTube… រហូតដល់ ៥។' },
  'apply.motivation': { en: 'How will you share DonutDash? (optional)', km: 'តើអ្នកនឹងចែករំលែក DonutDash ដោយរបៀបណា? (ស្រេចចិត្ត)' },
  'apply.submit': { en: 'Submit application', km: 'ដាក់ស្នើពាក្យ' },
  'apply.submitting': { en: 'Submitting…', km: 'កំពុងដាក់ស្នើ…' },

  'status.title': { en: 'Your application', km: 'ពាក្យស្នើសុំរបស់អ្នក' },
  'status.pending': { en: 'Thanks for applying! We are reviewing your application and will email you.', km: 'អរគុណសម្រាប់ការដាក់ពាក្យ! យើងកំពុងពិនិត្យពាក្យរបស់អ្នក ហើយនឹងផ្ញើអ៊ីមែលទៅអ្នក។' },
  'status.approved': { en: 'You are a DonutDash ambassador.', km: 'អ្នកគឺជាឯកអគ្គរដ្ឋទូត DonutDash។' },
  'status.rejected': { en: 'Your application was not approved this time.', km: 'ពាក្យស្នើសុំរបស់អ្នកមិនត្រូវបានអនុម័តលើកនេះទេ។' },
  'status.reapply': { en: 'Update and apply again', km: 'កែប្រែ ហើយដាក់ពាក្យម្ដងទៀត' },
  'status.suspended': { en: 'Your ambassador account is paused. Contact support with questions.', km: 'គណនីឯកអគ្គរដ្ឋទូតរបស់អ្នកត្រូវបានផ្អាក។ សូមទាក់ទងផ្នែកជំនួយប្រសិនបើមានសំណួរ។' },
  'status.label.pending': { en: 'Under review', km: 'កំពុងពិនិត្យ' },
  'status.label.approved': { en: 'Approved', km: 'បានអនុម័ត' },
  'status.label.rejected': { en: 'Not approved', km: 'មិនបានអនុម័ត' },
  'status.label.suspended': { en: 'Paused', km: 'បានផ្អាក' },

  // Dashboard
  'dash.title': { en: 'Ambassador dashboard', km: 'ផ្ទាំងគ្រប់គ្រងឯកអគ្គរដ្ឋទូត' },
  'dash.hello': { en: 'Hi, {name}', km: 'សួស្ដី {name}' },
  'dash.level': { en: 'Level', km: 'កម្រិត' },
  'dash.noLevel': { en: 'No level yet this month', km: 'មិនទាន់មានកម្រិតក្នុងខែនេះ' },
  'dash.toNext': { en: '{n} more referrals this month to reach {level}', km: 'ត្រូវការការណែនាំ {n} ទៀតក្នុងខែនេះ ដើម្បីឈានដល់ {level}' },
  'dash.thisMonth': { en: '{n} qualifying referrals this month', km: 'ការណែនាំដែលមានលក្ខណៈគ្រប់គ្រាន់ {n} ក្នុងខែនេះ' },
  'dash.clicks': { en: 'Link clicks', km: 'ចំនួនចុចតំណ' },
  'dash.visitors': { en: '{n} unique visitors', km: 'អ្នកទស្សនាផ្សេងៗគ្នា {n}' },
  'dash.customers': { en: 'New customers', km: 'អតិថិជនថ្មី' },
  'dash.merchants': { en: '{n} shops', km: 'ហាង {n}' },
  'dash.orders': { en: 'Completed orders', km: 'ការបញ្ជាទិញបានបញ្ចប់' },
  'dash.pending': { en: 'Pending', km: 'កំពុងរង់ចាំ' },
  'dash.pending.hint': { en: 'Waiting out the refund period', km: 'កំពុងរង់ចាំរយៈពេលសងប្រាក់វិញ' },
  'dash.available': { en: 'Available', km: 'អាចដកបាន' },
  'dash.available.hint': { en: 'Paid out by DonutDash', km: 'DonutDash នឹងបើកប្រាក់ជូន' },
  'dash.processing': { en: '{amount} being paid now', km: '{amount} កំពុងបើកប្រាក់' },
  'dash.paid': { en: 'Paid', km: 'បានបើក' },
  'dash.paid.hint': { en: 'All time', km: 'សរុបទាំងអស់' },

  'share.title': { en: 'Your referral link', km: 'តំណណែនាំរបស់អ្នក' },
  'share.code': { en: 'Code', km: 'លេខកូដ' },
  'share.copy': { en: 'Copy', km: 'ចម្លង' },
  'share.copied': { en: 'Copied!', km: 'បានចម្លង!' },
  'share.shopLink': { en: 'Link for shop owners', km: 'តំណសម្រាប់ម្ចាស់ហាង' },
  'share.message': { en: 'Get fresh donuts delivered with DonutDash! (I’m a DonutDash ambassador and earn a reward if you order.) Order with my link:', km: 'ទទួលនំដូណាត់ស្រស់ៗតាមរយៈ DonutDash! (ខ្ញុំជាឯកអគ្គរដ្ឋទូត DonutDash ហើយទទួលបានរង្វាន់ប្រសិនបើអ្នកបញ្ជាទិញ។) បញ្ជាទិញតាមតំណរបស់ខ្ញុំ៖' },
  'share.offer': { en: 'New customers get {offer} on their first order.', km: 'អតិថិជនថ្មីទទួលបាន {offer} លើការបញ្ជាទិញលើកដំបូង។' },
  'share.shopMessage': { en: 'Own a donut shop? List it on DonutDash for online orders and delivery. (I’m a DonutDash ambassador and earn a reward if you join.)', km: 'មានហាងនំដូណាត់មែនទេ? ដាក់ហាងរបស់អ្នកលើ DonutDash សម្រាប់ការបញ្ជាទិញតាមអនឡាញ និងការដឹកជញ្ជូន។ (ខ្ញុំជាឯកអគ្គរដ្ឋទូត DonutDash ហើយទទួលបានរង្វាន់ប្រសិនបើអ្នកចូលរួម។)' },
  'share.more': { en: 'Share…', km: 'ចែករំលែក…' },
  'qr.title': { en: 'QR code', km: 'កូដ QR' },
  'qr.download': { en: 'Download PNG', km: 'ទាញយក PNG' },
  'qr.hint': { en: 'Print it on flyers, table tents or your phone case.', km: 'បោះពុម្ពលើខិត្តប័ណ្ណ ស្លាកលើតុ ឬស្រោមទូរសព្ទរបស់អ្នក។' },

  'materials.title': { en: 'Marketing materials', km: 'សម្ភារៈផ្សព្វផ្សាយ' },
  'materials.captions': { en: 'Ready-to-post captions', km: 'ចំណងជើងរួចរាល់សម្រាប់បង្ហោះ' },
  'materials.caption1': { en: '#ad Craving donuts? 🍩 I order from local shops on DonutDash — try it with my link: {url} (I earn a reward if you order.) #DonutDashAmbassador', km: '#ad ចង់ញ៉ាំនំដូណាត់មែនទេ? 🍩 ខ្ញុំបញ្ជាទិញពីហាងក្នុងតំបន់តាម DonutDash — សាកល្បងតាមតំណរបស់ខ្ញុំ៖ {url} (ខ្ញុំទទួលបានរង្វាន់ប្រសិនបើអ្នកបញ្ជាទិញ។) #DonutDashAmbassador' },
  'materials.caption2': { en: '#ad Office breakfast sorted ☕🍩 Fresh donuts delivered by DonutDash: {url} (I’m a paid DonutDash ambassador.) #DonutDashAmbassador', km: '#ad អាហារពេលព្រឹកនៅការិយាល័យរួចរាល់ ☕🍩 នំដូណាត់ស្រស់ៗដឹកជូនដោយ DonutDash៖ {url} (ខ្ញុំជាឯកអគ្គរដ្ឋទូត DonutDash ដែលទទួលបានរង្វាន់។) #DonutDashAmbassador' },
  'disclose.title': { en: 'Always say you’re paid', km: 'ត្រូវប្រាប់ជានិច្ចថាអ្នកទទួលបានរង្វាន់' },
  'disclose.body': { en: 'When you post or message about DonutDash, say clearly that you earn a reward — for example “#ad”, “#DonutDashAmbassador” or “I earn a reward if you order”. Put it at the start, where people see it before they click. It’s the law (FTC endorsement rules) and part of your agreement.', km: 'នៅពេលអ្នកបង្ហោះ ឬផ្ញើសារអំពី DonutDash សូមប្រាប់ឱ្យច្បាស់ថាអ្នកទទួលបានរង្វាន់ — ឧទាហរណ៍ “#ad”, “#DonutDashAmbassador” ឬ “ខ្ញុំទទួលបានរង្វាន់ប្រសិនបើអ្នកបញ្ជាទិញ”។ ដាក់វានៅខាងដើម ដែលមនុស្សឃើញមុនពេលចុច។ នេះជាច្បាប់ (ច្បាប់ FTC) និងជាផ្នែកមួយនៃកិច្ចព្រមព្រៀងរបស់អ្នក។' },
  'agreement.label': { en: 'DonutDash Ambassador Agreement', km: 'កិច្ចព្រមព្រៀងឯកអគ្គរដ្ឋទូត DonutDash' },
  'agreement.update': { en: 'The ambassador agreement has been updated. Please read and accept it to keep receiving payouts.', km: 'កិច្ចព្រមព្រៀងឯកអគ្គរដ្ឋទូតត្រូវបានធ្វើបច្ចុប្បន្នភាព។ សូមអាន និងទទួលយក ដើម្បីបន្តទទួលការបើកប្រាក់។' },
  'agreement.accept': { en: 'Accept', km: 'ទទួលយក' },
  'w9.title': { en: 'Tax form (W-9)', km: 'ទម្រង់ពន្ធ (W-9)' },
  'w9.needed': { en: 'We need a W-9 before we can pay you. It is stored securely and only used for tax reporting (Form 1099-NEC).', km: 'យើងត្រូវការទម្រង់ W-9 មុនពេលយើងអាចបើកប្រាក់ជូនអ្នក។ វាត្រូវបានរក្សាទុកដោយសុវត្ថិភាព ហើយប្រើសម្រាប់តែការរាយការណ៍ពន្ធ (ទម្រង់ 1099-NEC) ប៉ុណ្ណោះ។' },
  'w9.onFile': { en: 'W-9 on file. Thank you!', km: 'មានទម្រង់ W-9 រួចហើយ។ សូមអរគុណ!' },
  'w9.update': { en: 'Update W-9', km: 'ធ្វើបច្ចុប្បន្នភាព W-9' },
  'w9.start': { en: 'Fill in W-9', km: 'បំពេញទម្រង់ W-9' },
  'w9.legalName': { en: 'Legal name (as on your tax return)', km: 'ឈ្មោះស្របច្បាប់ (ដូចក្នុងលិខិតប្រកាសពន្ធ)' },
  'w9.businessName': { en: 'Business name (optional)', km: 'ឈ្មោះអាជីវកម្ម (ស្រេចចិត្ត)' },
  'w9.classification': { en: 'Tax classification', km: 'ចំណាត់ថ្នាក់ពន្ធ' },
  'w9.address': { en: 'Street address', km: 'អាសយដ្ឋានផ្លូវ' },
  'w9.city': { en: 'City', km: 'ទីក្រុង' },
  'w9.state': { en: 'State', km: 'រដ្ឋ' },
  'w9.zip': { en: 'ZIP', km: 'លេខកូដតំបន់' },
  'w9.taxIdType': { en: 'Taxpayer ID type', km: 'ប្រភេទលេខសម្គាល់អ្នកជាប់ពន្ធ' },
  'w9.taxId': { en: 'SSN or EIN (9 digits)', km: 'SSN ឬ EIN (៩ ខ្ទង់)' },
  'w9.certify': { en: 'Under penalties of perjury, I certify the information above is correct and that I am a U.S. person.', km: 'ក្រោមទោសនៃការស្បថបំពាន ខ្ញុំបញ្ជាក់ថាព័ត៌មានខាងលើត្រឹមត្រូវ ហើយខ្ញុំជាជនជាតិសហរដ្ឋអាមេរិក។' },
  'w9.submit': { en: 'Submit W-9', km: 'ដាក់ស្នើ W-9' },
  'w9.saved': { en: 'W-9 saved.', km: 'បានរក្សាទុក W-9។' },
  'materials.none': { en: 'No campaign materials right now. Your link and QR code work any time.', km: 'មិនទាន់មានសម្ភារៈយុទ្ធនាការទេ។ តំណ និងកូដ QR របស់អ្នកអាចប្រើបានគ្រប់ពេល។' },
  'materials.campaignLink': { en: 'Campaign link', km: 'តំណយុទ្ធនាការ' },

  'ledger.title': { en: 'Earnings', km: 'ប្រាក់ចំណូល' },
  'ledger.empty': { en: 'No earnings yet. Share your link to get started!', km: 'មិនទាន់មានប្រាក់ចំណូលទេ។ ចែករំលែកតំណរបស់អ្នកដើម្បីចាប់ផ្ដើម!' },
  'ledger.date': { en: 'Date', km: 'កាលបរិច្ឆេទ' },
  'ledger.type': { en: 'Type', km: 'ប្រភេទ' },
  'ledger.amount': { en: 'Amount', km: 'ចំនួនទឹកប្រាក់' },
  'ledger.status': { en: 'Status', km: 'ស្ថានភាព' },
  'ledger.availableOn': { en: 'available {date}', km: 'អាចដកបាននៅ {date}' },
  'ledger.status.pending': { en: 'Pending', km: 'កំពុងរង់ចាំ' },
  'ledger.status.available': { en: 'Available', km: 'អាចដកបាន' },
  'ledger.status.processing': { en: 'Being paid', km: 'កំពុងបើកប្រាក់' },
  'ledger.status.paid': { en: 'Paid', km: 'បានបើក' },
  'ledger.status.reversed': { en: 'Reversed', km: 'បានលុបចោល' },
  'kind.first_order': { en: 'New customer', km: 'អតិថិជនថ្មី' },
  'kind.repeat_order': { en: 'Repeat order', km: 'ការបញ្ជាទិញម្ដងទៀត' },
  'kind.merchant_active': { en: 'New shop', km: 'ហាងថ្មី' },
  'kind.merchant_pos_paid': { en: 'POS shop', km: 'ហាងប្រើ POS' },
  'kind.level_bonus': { en: 'Level bonus', km: 'ប្រាក់រង្វាន់កម្រិត' },
  'kind.challenge_bonus': { en: 'Challenge bonus', km: 'ប្រាក់រង្វាន់បញ្ហាប្រឈម' },
  'kind.clawback': { en: 'Refund reversal', km: 'ការដកវិញដោយសារសងប្រាក់' },
  'kind.adjustment': { en: 'Adjustment', km: 'ការកែតម្រូវ' },

  'payouts.title': { en: 'Payouts', km: 'ការបើកប្រាក់' },
  'payouts.empty': { en: 'No payouts yet.', km: 'មិនទាន់មានការបើកប្រាក់ទេ។' },
  'payouts.how': { en: 'How should we pay you?', km: 'តើយើងគួរបើកប្រាក់ជូនអ្នកដោយរបៀបណា?' },
  'payouts.method': { en: 'Method', km: 'វិធីសាស្ត្រ' },
  'payouts.details': { en: 'PayPal email, Zelle phone/email, or mailing address', km: 'អ៊ីមែល PayPal, លេខទូរសព្ទ/អ៊ីមែល Zelle ឬអាសយដ្ឋានផ្ញើសំបុត្រ' },
  'payouts.save': { en: 'Save', km: 'រក្សាទុក' },
  'payouts.saved': { en: 'Saved', km: 'បានរក្សាទុក' },
  'payouts.status.approved': { en: 'Processing', km: 'កំពុងដំណើរការ' },
  'payouts.status.paid': { en: 'Paid', km: 'បានបើក' },

  'common.save': { en: 'Save', km: 'រក្សាទុក' },

  // Tabs
  'tab.overview': { en: 'Overview', km: 'ទិដ្ឋភាពទូទៅ' },
  'tab.share': { en: 'Share', km: 'ចែករំលែក' },
  'tab.referrals': { en: 'My referrals', km: 'អ្នកដែលខ្ញុំណែនាំ' },
  'tab.earnings': { en: 'Earnings', km: 'ប្រាក់ចំណូល' },
  'tab.settings': { en: 'Settings', km: 'ការកំណត់' },

  // Getting started
  'check.title': { en: 'Getting started', km: 'ចាប់ផ្ដើម' },
  'check.agreement': { en: 'Accept the ambassador agreement', km: 'ទទួលយកកិច្ចព្រមព្រៀងឯកអគ្គរដ្ឋទូត' },
  'check.w9': { en: 'Submit your W-9', km: 'ដាក់ស្នើទម្រង់ W-9' },
  'check.payout': { en: 'Choose how you get paid', km: 'ជ្រើសរើសវិធីទទួលប្រាក់' },
  'check.code': { en: 'Pick your own code (optional)', km: 'ជ្រើសរើសកូដផ្ទាល់ខ្លួន (ស្រេចចិត្ត)' },
  'check.share': { en: 'Share your link for the first time', km: 'ចែករំលែកតំណរបស់អ្នកជាលើកដំបូង' },
  'check.first': { en: 'Get your first new customer', km: 'ទទួលបានអតិថិជនថ្មីដំបូង' },
  'check.done': { en: 'All set — keep sharing!', km: 'រួចរាល់ — បន្តចែករំលែក!' },

  // Activity & news
  'news.title': { en: 'News from DonutDash', km: 'ព័ត៌មានពី DonutDash' },
  'activity.title': { en: 'Recent activity', km: 'សកម្មភាពថ្មីៗ' },
  'activity.none': { en: 'Nothing yet — share your link to get started.', km: 'មិនទាន់មានទេ — ចែករំលែកតំណរបស់អ្នកដើម្បីចាប់ផ្ដើម។' },

  // Performance
  'perf.title': { en: 'Last 12 weeks', km: '១២ សប្ដាហ៍ចុងក្រោយ' },
  'perf.clicks': { en: 'Clicks', km: 'ការចុច' },
  'perf.customers': { en: 'New customers', km: 'អតិថិជនថ្មី' },
  'perf.earned': { en: 'Earned', km: 'រកបាន' },
  'funnel.title': { en: 'From click to order', km: 'ពីការចុចដល់ការបញ្ជាទិញ' },
  'funnel.clicks': { en: 'Link clicks', km: 'ការចុចតំណ' },
  'funnel.visitors': { en: 'Unique visitors', km: 'អ្នកទស្សនាផ្សេងៗគ្នា' },
  'funnel.signedUp': { en: 'Signed up with your code', km: 'បានចុះឈ្មោះជាមួយកូដរបស់អ្នក' },
  'funnel.ordered': { en: 'Placed a first order', km: 'បានបញ្ជាទិញលើកដំបូង' },
  'channels.title': { en: 'Where your customers come from', km: 'អតិថិជនរបស់អ្នកមកពីណា' },
  'channels.channel': { en: 'Channel', km: 'បណ្ដាញ' },
  'channels.none': { en: 'Share with the buttons above and each platform shows up here.', km: 'ចែករំលែកដោយប្រើប៊ូតុងខាងលើ ហើយវេទិកានីមួយៗនឹងបង្ហាញនៅទីនេះ។' },

  // Challenges & leaderboard
  'chal.title': { en: 'Challenges & bonuses', km: 'បញ្ហាប្រឈម និងប្រាក់រង្វាន់' },
  'chal.reward': { en: '{amount} bonus', km: 'ប្រាក់រង្វាន់ {amount}' },
  'chal.ends': { en: 'Ends {date}', km: 'បញ្ចប់ {date}' },
  'chal.starts': { en: 'Starts {date}', km: 'ចាប់ផ្ដើម {date}' },
  'chal.lifetime': { en: 'Milestone', km: 'ចំណុចសំខាន់' },
  'chal.done': { en: 'Completed ✓', km: 'បានបញ្ចប់ ✓' },
  'chal.metric.first_orders': { en: 'new customers', km: 'អតិថិជនថ្មី' },
  'chal.metric.new_merchants': { en: 'new shops', km: 'ហាងថ្មី' },
  'chal.metric.completed_orders': { en: 'referred orders', km: 'ការបញ្ជាទិញដែលបានណែនាំ' },
  'board.title': { en: 'This month’s top ambassadors', km: 'ឯកអគ្គរដ្ឋទូតល្អបំផុតប្រចាំខែនេះ' },
  'board.you': { en: 'You', km: 'អ្នក' },
  'board.rank': { en: 'You are #{rank} this month.', km: 'អ្នកស្ថិតនៅលេខ #{rank} ក្នុងខែនេះ។' },
  'board.noRank': { en: 'Get your first new customer this month to join the ranking.', km: 'ទទួលបានអតិថិជនថ្មីដំបូងក្នុងខែនេះ ដើម្បីចូលរួមការចាត់ថ្នាក់។' },
  'board.empty': { en: 'No one has joined the leaderboard yet this month.', km: 'មិនទាន់មាននរណាម្នាក់ចូលរួមតារាងចំណាត់ថ្នាក់ក្នុងខែនេះទេ។' },
  'board.optIn': { en: 'Show me on the leaderboard (first name and initial only)', km: 'បង្ហាញខ្ញុំនៅលើតារាងចំណាត់ថ្នាក់ (តែនាមខ្លួន និងអក្សរដំបូងប៉ុណ្ណោះ)' },

  // Share extras
  'vanity.title': { en: 'Your own code', km: 'កូដផ្ទាល់ខ្លួនរបស់អ្នក' },
  'vanity.hint': { en: '4–20 letters or numbers, like MARIA or TYLERDONUTS. Your old code keeps working.', km: 'អក្សរ ឬលេខ ៤–២០ ដូចជា MARIA ឬ TYLERDONUTS។ កូដចាស់របស់អ្នកនៅតែដំណើរការ។' },
  'vanity.save': { en: 'Save code', km: 'រក្សាទុកកូដ' },
  'vanity.saved': { en: 'Your new code is {code}.', km: 'កូដថ្មីរបស់អ្នកគឺ {code}។' },
  'invite.title': { en: 'Personal note on your invite', km: 'កំណត់ចំណាំផ្ទាល់ខ្លួនលើការអញ្ជើញរបស់អ្នក' },
  'invite.hint': { en: 'Shown to people who open your link. No links, up to 200 characters.', km: 'បង្ហាញដល់អ្នកដែលបើកតំណរបស់អ្នក។ គ្មានតំណ រហូតដល់ ២០០ តួអក្សរ។' },
  'invite.placeholder': { en: 'The maple bars from Daylight Donuts are the best in town!', km: 'នំដូណាត់នៅហាងនេះឆ្ងាញ់បំផុតក្នុងទីក្រុង!' },
  'flyer.title': { en: 'Printable flyers', km: 'ខិត្តប័ណ្ណសម្រាប់បោះពុម្ព' },
  'flyer.hint': { en: 'Post them at work, school, church or community boards. Scans count as their own channel.', km: 'បិទវានៅកន្លែងធ្វើការ សាលា វត្ត ឬក្ដារព័ត៌មានសហគមន៍។ ការស្កែនរាប់ជាបណ្ដាញដាច់ដោយឡែក។' },
  'flyer.customers': { en: 'Customer flyer', km: 'ខិត្តប័ណ្ណសម្រាប់អតិថិជន' },
  'flyer.shops': { en: 'Shop owner flyer', km: 'ខិត្តប័ណ្ណសម្រាប់ម្ចាស់ហាង' },

  // Referrals
  'refs.customers': { en: 'Customers', km: 'អតិថិជន' },
  'refs.shops': { en: 'Shops', km: 'ហាង' },
  'refs.joined': { en: 'Joined', km: 'បានចូលរួម' },
  'refs.status': { en: 'Status', km: 'ស្ថានភាព' },
  'refs.orders': { en: 'Orders', km: 'ការបញ្ជាទិញ' },
  'refs.earned': { en: 'You earned', km: 'អ្នករកបាន' },
  'refs.waiting': { en: 'Waiting for first order', km: 'កំពុងរង់ចាំការបញ្ជាទិញលើកដំបូង' },
  'refs.ordered': { en: 'Ordered', km: 'បានបញ្ជាទិញ' },
  'refs.shopWaiting': { en: 'Waiting for first online order', km: 'កំពុងរង់ចាំការបញ្ជាទិញតាមអនឡាញលើកដំបូង' },
  'refs.shopActive': { en: 'Active', km: 'សកម្ម' },
  'refs.shopInactive': { en: 'Not active', km: 'មិនសកម្ម' },
  'refs.none': { en: 'No one yet. When someone signs up or orders with your code, they show up here.', km: 'មិនទាន់មានទេ។ នៅពេលនរណាម្នាក់ចុះឈ្មោះ ឬបញ្ជាទិញជាមួយកូដរបស់អ្នក ពួកគេនឹងបង្ហាញនៅទីនេះ។' },
  'refs.privacy': { en: 'For privacy we only show first names and initials.', km: 'ដើម្បីភាពឯកជន យើងបង្ហាញតែនាមខ្លួន និងអក្សរដំបូងប៉ុណ្ណោះ។' },

  // Payout request
  'payreq.title': { en: 'Get paid', km: 'ទទួលប្រាក់' },
  'payreq.ready': { en: '{amount} is ready to pay.', km: '{amount} រួចរាល់សម្រាប់ការទូទាត់។' },
  'payreq.min': { en: 'Payouts start at {amount}. You have {have} available.', km: 'ការទូទាត់ចាប់ផ្ដើមពី {amount}។ អ្នកមាន {have} អាចទូទាត់បាន។' },
  'payreq.button': { en: 'Request payout', km: 'ស្នើសុំការទូទាត់' },
  'payreq.requested': { en: 'Requested {date}. We’ll pay you soon.', km: 'បានស្នើសុំ {date}។ យើងនឹងទូទាត់ជូនអ្នកឆាប់ៗ។' },
  'payreq.missing': { en: 'Before we can pay you: {items}.', km: 'មុនពេលយើងអាចទូទាត់ជូនអ្នក៖ {items}។' },

  // Settings
  'set.notifications': { en: 'Notifications', km: 'ការជូនដំណឹង' },
  'set.email': { en: 'Email me about new commissions, bonuses and news', km: 'ផ្ញើអ៊ីមែលមកខ្ញុំអំពីកម្រៃជើងសារថ្មី ប្រាក់រង្វាន់ និងព័ត៌មាន' },
  'set.push': { en: 'Send push notifications to my devices', km: 'ផ្ញើការជូនដំណឹងទៅឧបករណ៍របស់ខ្ញុំ' },
  'set.emailNote': { en: 'We always email you about your application and payouts.', km: 'យើងតែងតែផ្ញើអ៊ីមែលអំពីពាក្យសុំ និងការទូទាត់របស់អ្នក។' },
  'set.saved': { en: 'Saved', km: 'បានរក្សាទុក' },
  'set.leave': { en: 'Leave the program', km: 'ចាកចេញពីកម្មវិធី' },
  'set.leaveHint': { en: 'Your link stops working. Money you have already earned is still paid.', km: 'តំណរបស់អ្នកនឹងឈប់ដំណើរការ។ ប្រាក់ដែលអ្នករកបានរួចនៅតែត្រូវបានទូទាត់។' },
  'set.leaveConfirm': { en: 'Yes, leave the program', km: 'បាទ/ចាស ចាកចេញពីកម្មវិធី' },

  // FAQ
  'faq.title': { en: 'Tips & questions', km: 'គន្លឹះ និងសំណួរ' },
  'faq.q1': { en: 'When do I get paid?', km: 'តើខ្ញុំទទួលប្រាក់នៅពេលណា?' },
  'faq.a1': { en: 'Each commission waits a short pending period (in case the order is refunded), then becomes available. Once you reach the minimum, request a payout or wait for our regular payout run.', km: 'កម្រៃជើងសារនីមួយៗរង់ចាំរយៈពេលខ្លីមួយ (ក្រែងការបញ្ជាទិញត្រូវបានសងប្រាក់វិញ) បន្ទាប់មកអាចទូទាត់បាន។ នៅពេលអ្នកឈានដល់ចំនួនអប្បបរមា សូមស្នើសុំការទូទាត់ ឬរង់ចាំការទូទាត់ធម្មតារបស់យើង។' },
  'faq.q2': { en: 'Who counts as a new customer?', km: 'តើនរណាត្រូវបានរាប់ជាអតិថិជនថ្មី?' },
  'faq.a2': { en: 'Someone who has never ordered on DonutDash before, uses your link or code, and completes an order above the minimum. Your own orders, people at your address or using your card don’t count.', km: 'អ្នកដែលមិនធ្លាប់បញ្ជាទិញលើ DonutDash ពីមុន ប្រើតំណ ឬកូដរបស់អ្នក ហើយបញ្ចប់ការបញ្ជាទិញលើសពីចំនួនអប្បបរមា។ ការបញ្ជាទិញរបស់អ្នកផ្ទាល់ អ្នកនៅអាសយដ្ឋានរបស់អ្នក ឬប្រើកាតរបស់អ្នកមិនរាប់ទេ។' },
  'faq.q3': { en: 'What works best?', km: 'តើអ្វីដែលមានប្រសិទ្ធភាពបំផុត?' },
  'faq.a3': { en: 'Personal recommendations: a photo of your order with your link, a flyer at work, telling a local shop owner about DonutDash. Always say you earn a reward.', km: 'ការណែនាំផ្ទាល់ខ្លួន៖ រូបថតនៃការបញ្ជាទិញរបស់អ្នកជាមួយតំណរបស់អ្នក ខិត្តប័ណ្ណនៅកន្លែងធ្វើការ ការប្រាប់ម្ចាស់ហាងក្នុងតំបន់អំពី DonutDash។ ត្រូវប្រាប់ជានិច្ចថាអ្នកទទួលបានរង្វាន់។' },
  'faq.q4': { en: 'Why is a commission “in review”?', km: 'ហេតុអ្វីបានជាកម្រៃជើងសារ «កំពុងពិនិត្យ»?' },
  'faq.a4': { en: 'Some orders are checked by our team before paying — for example if many arrive at once. Most are released within a few days.', km: 'ការបញ្ជាទិញខ្លះត្រូវបានពិនិត្យដោយក្រុមរបស់យើងមុនពេលទូទាត់ — ឧទាហរណ៍ ប្រសិនបើមានច្រើនមកដល់ក្នុងពេលតែមួយ។ ភាគច្រើនត្រូវបានដោះលែងក្នុងរយៈពេលពីរបីថ្ងៃ។' },
  'faq.contact': { en: 'Other questions? Call (430) 999-0168 or visit Help.', km: 'មានសំណួរផ្សេងទៀត? ហៅទូរសព្ទ (430) 999-0168 ឬចូលទៅកាន់ជំនួយ។' },

  // Notification feed lines
  'notif.application_received': { en: 'Application received', km: 'បានទទួលពាក្យសុំ' },
  'notif.approved': { en: 'You were approved 🎉', km: 'អ្នកត្រូវបានអនុម័ត 🎉' },
  'notif.rejected': { en: 'Application not approved', km: 'ពាក្យសុំមិនត្រូវបានអនុម័ត' },
  'notif.suspended': { en: 'Account paused', km: 'គណនីត្រូវបានផ្អាក' },
  'notif.commission': { en: 'You earned {amount}', km: 'អ្នករកបាន {amount}' },
  'notif.payout_paid': { en: 'Payout sent: {amount}', km: 'បានផ្ញើការទូទាត់៖ {amount}' },
  'notif.level_up': { en: 'Reached {level}', km: 'ឈានដល់ {level}' },
  'notif.challenge_completed': { en: 'Challenge bonus: {amount}', km: 'ប្រាក់រង្វាន់បញ្ហាប្រឈម៖ {amount}' },
  'notif.held': { en: '{amount} commission in review', km: 'កម្រៃជើងសារ {amount} កំពុងពិនិត្យ' },
  'notif.announcement': { en: '{title}', km: '{title}' },
  'ledger.inReview': { en: 'In review', km: 'កំពុងពិនិត្យ' },

  // Shared states
  'state.loading': { en: 'Loading…', km: 'កំពុងផ្ទុក…' },
  'state.error': { en: 'Something went wrong. Please try again.', km: 'មានបញ្ហាកើតឡើង។ សូមព្យាយាមម្ដងទៀត។' },
  'state.retry': { en: 'Try again', km: 'ព្យាយាមម្ដងទៀត' },
  'state.signin': { en: 'Please sign in to see your dashboard.', km: 'សូមចូលគណនីដើម្បីមើលផ្ទាំងគ្រប់គ្រងរបស់អ្នក។' },
  'state.notAmbassador': { en: 'You are not an ambassador yet.', km: 'អ្នកមិនទាន់ជាឯកអគ្គរដ្ឋទូតនៅឡើយទេ។' },
  'state.learnMore': { en: 'Learn about the program', km: 'ស្វែងយល់អំពីកម្មវិធី' },
} as const

export type AmbKey = keyof typeof T

export function translate(lang: AmbLang, key: AmbKey, vars?: Record<string, string | number>): string {
  let s: string = T[key]?.[lang] ?? T[key]?.en ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  return s
}

const STORAGE_KEY = 'dd_amb_lang'
const CHANGE_EVENT = 'dd-amb-lang'

function readLang(): AmbLang {
  try { return localStorage.getItem(STORAGE_KEY) === 'km' ? 'km' : 'en' } catch { return 'en' }
}
function subscribe(cb: () => void) {
  window.addEventListener('storage', cb)
  window.addEventListener(CHANGE_EVENT, cb)
  return () => { window.removeEventListener('storage', cb); window.removeEventListener(CHANGE_EVENT, cb) }
}

export function useAmbLang() {
  // Server render and first paint are English; the stored choice applies on hydration.
  const lang = useSyncExternalStore(subscribe, readLang, () => 'en' as AmbLang)
  const setLang = useCallback((l: AmbLang) => {
    try { localStorage.setItem(STORAGE_KEY, l) } catch { /* storage blocked */ }
    window.dispatchEvent(new Event(CHANGE_EVENT))
  }, [])
  const t = useCallback((key: AmbKey, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang])
  return { lang, setLang, t }
}
