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
