// Seeds an empty database with demo users, sample document categories/types and settings.
// The document list is ONLY a starting point: admins edit it from the admin panel afterwards.
const { one, run, tx, getSetting, setSetting } = require('./db');
const { hashPassword } = require('./auth');
const config = require('./config');

// Reusable OCR field definitions (keywords in Bangla and English). Copied into each document type's
// `extraction_fields` column, where admins can change them per type.
const F = {
  document_number: { key: 'document_number', label: 'Document / Deed no.', keywords: ['দলিল নং', 'দলিল নম্বর', 'Deed No', 'Deed Number', 'Document No', 'Dolil No'], in_report: true },
  sub_registry_office: { key: 'sub_registry_office', label: 'Sub-Registry office', keywords: ['সাব-রেজিস্ট্রি অফিস', 'সাব রেজিস্ট্রি অফিস', 'Sub-Registry Office', 'Sub Registry Office', 'Sub-Registrar Office'], in_report: true },
  registration_date: { key: 'registration_date', label: 'Registration date', keywords: ['রেজিস্ট্রির তারিখ', 'রেজিস্ট্রেশনের তারিখ', 'নিবন্ধনের তারিখ', 'Registration Date', 'Date of Registration'], in_report: true },
  owner_name: { key: 'owner_name', label: "Owner's name", keywords: ['গ্রহীতার নাম', 'গ্রহীতা', 'মালিকের নাম', 'বর্তমান মালিক', 'Owner Name', "Owner's Name", 'Owner', 'Purchaser', 'Grantee'], in_report: true },
  previous_owner_name: { key: 'previous_owner_name', label: "Previous owner's name", keywords: ['দাতার নাম', 'দাতা', 'পূর্ববর্তী মালিক', 'Previous Owner', 'Seller Name', 'Vendor', 'Grantor'], in_report: true },
  mouza: { key: 'mouza', label: 'Mouza', keywords: ['মৌজা', 'Mouza', 'Mauza'], in_report: true },
  jl_no: { key: 'jl_no', label: 'J.L. no.', keywords: ['জে.এল. নং', 'জেএল নং', 'জে এল নং', 'J.L. No', 'JL No'], in_report: true },
  khatian_no: { key: 'khatian_no', label: 'Khatian no.', keywords: ['খতিয়ান নং', 'খতিয়ান নম্বর', 'খতিয়ান', 'Khatian No', 'Khatian'], in_report: true },
  dag_no: { key: 'dag_no', label: 'Dag / Plot no.', keywords: ['দাগ নং', 'দাগ নম্বর', 'দাগ', 'Dag No', 'Plot No', 'Dag'], in_report: true },
  land_area: { key: 'land_area', label: 'Land area', keywords: ['জমির পরিমাণ', 'জমির পরিমান', 'পরিমাণ', 'Land Area', 'Area of Land', 'Quantity of Land'], in_report: true },
  address: { key: 'address', label: 'Address / location', keywords: ['ঠিকানা', 'Address', 'Location'], in_report: true },
  mutation_case_no: { key: 'mutation_case_no', label: 'Mutation case no.', keywords: ['নামজারি মোকদ্দমা নং', 'নামজারি কেস নং', 'নামজারি মামলা নং', 'Mutation Case No', 'Case No'], in_report: true },
  holding_no: { key: 'holding_no', label: 'Holding no.', keywords: ['হোল্ডিং নং', 'হোল্ডিং নম্বর', 'Holding No'], in_report: true },
  tax_year: { key: 'tax_year', label: 'Tax / fiscal year', keywords: ['অর্থ বছর', 'বাংলা সন', 'Fiscal Year', 'Tax Year'], in_report: true },
  receipt_no: { key: 'receipt_no', label: 'Receipt no.', keywords: ['রশিদ নং', 'দাখিলা নং', 'Receipt No'], in_report: true },
  plan_approval_no: { key: 'plan_approval_no', label: 'Plan approval / memo no.', keywords: ['অনুমোদন নং', 'স্মারক নং', 'Approval No', 'Memo No', 'Permit No'], in_report: true },
  approval_date: { key: 'approval_date', label: 'Approval date', keywords: ['অনুমোদনের তারিখ', 'Approval Date', 'Date of Approval'], in_report: true },
  approved_floors: { key: 'approved_floors', label: 'Approved floors', keywords: ['অনুমোদিত তলা', 'তলা সংখ্যা', 'Approved Floors', 'No. of Floors', 'Number of Storeys', 'Storey'], in_report: true },
  certificate_no: { key: 'certificate_no', label: 'Certificate no.', keywords: ['সনদ নং', 'সার্টিফিকেট নং', 'Certificate No'], in_report: true },
  search_period: { key: 'search_period', label: 'Search period', keywords: ['তল্লাশির সময়কাল', 'Search Period', 'Period'], in_report: true },
  bank_name: { key: 'bank_name', label: 'Bank', keywords: ['ব্যাংকের নাম', 'Bank Name', 'Bank'], in_report: true },
  loan_account: { key: 'loan_account', label: 'Loan account no.', keywords: ['ঋণ হিসাব নং', 'Loan Account No', 'Loan Account', 'Account No'], in_report: false },
  clearance_date: { key: 'clearance_date', label: 'Clearance date', keywords: ['পরিশোধের তারিখ', 'Clearance Date', 'Date of Clearance'], in_report: true },
};
const pick = (...keys) => keys.map((k) => ({ ...F[k], keywords: [...F[k].keywords] }));

const CATEGORIES = [
  ['Sub-Registry', 'Deed registration office (সাব-রেজিস্ট্রি অফিস)'],
  ['AC Land', 'Assistant Commissioner (Land) office: mutation, DCR, land tax'],
  ['RAJUK', 'Capital development authority: building plan approval'],
  ['Bank / Registry', 'Encumbrance search at the registry'],
  ['Bank', 'Mortgage and loan clearance from the lending bank'],
];

const DOC_TYPES = [
  {
    name: 'Registered Deed', name_bn: 'রেজিস্ট্রিকৃত দলিল', category: 'Sub-Registry', required: 1,
    description: 'The sale deed registered at the Sub-Registry office that transferred the flat or land to the current owner.',
    instructions: 'Upload every page of the deed, including the stamp pages and the back of each page. A clear scan or photo in good light works best.',
    fields: pick('document_number', 'sub_registry_office', 'registration_date', 'previous_owner_name', 'owner_name', 'mouza', 'jl_no', 'khatian_no', 'dag_no', 'land_area', 'address'),
  },
  {
    name: 'Chain of Ownership', name_bn: 'বায়া দলিল (মালিকানার ধারাবাহিকতা)', category: 'Sub-Registry', required: 1,
    description: 'Earlier deeds (bia dolil) that show how ownership passed from each previous owner to the next.',
    instructions: 'Combine all earlier deeds into one PDF if you can, oldest first. At least the last 25 years of transfers are needed.',
    fields: pick('document_number', 'registration_date', 'previous_owner_name', 'owner_name', 'mouza', 'dag_no', 'land_area'),
  },
  {
    name: 'Mutation / Khatian', name_bn: 'নামজারি / খতিয়ান', category: 'AC Land', required: 1,
    description: 'The record of rights (khatian) and the mutation (namjari) order showing the land is recorded in the owner\'s name.',
    instructions: 'Upload the mutation order and the latest khatian copy (e.g. BS/RS/city survey). Both sides of each page.',
    fields: pick('mutation_case_no', 'khatian_no', 'owner_name', 'mouza', 'jl_no', 'dag_no', 'land_area'),
  },
  {
    name: 'DCR', name_bn: 'ডিসিআর (DCR)', category: 'AC Land', required: 1,
    description: 'Duplicate Carbon Receipt issued by the AC Land office after the mutation fee is paid.',
    instructions: 'Upload a photo or scan of the DCR slip. Make sure the case number and the date can be read.',
    fields: [
      { key: 'document_number', label: 'DCR no.', keywords: ['ডিসিআর নং', 'DCR No', 'DCR Number'], in_report: true },
      ...pick('mutation_case_no', 'owner_name', 'receipt_no'),
      { key: 'payment_date', label: 'Payment date', keywords: ['তারিখ', 'Date'], in_report: true },
    ],
  },
  {
    name: 'Land Development Tax / Khajna', name_bn: 'ভূমি উন্নয়ন কর / খাজনার রশিদ', category: 'AC Land', required: 1,
    description: 'The latest land development tax (khajna) receipt (dakhila) showing tax is paid up to date.',
    instructions: 'Upload the most recent receipt. If tax was paid online, the e-receipt PDF is fine.',
    fields: pick('receipt_no', 'holding_no', 'owner_name', 'mouza', 'khatian_no', 'tax_year', 'land_area'),
  },
  {
    name: 'RAJUK Approved Plan', name_bn: 'রাজউক অনুমোদিত নকশা', category: 'RAJUK', required: 1,
    description: 'The building plan approved by RAJUK (or the local development authority) for the building the flat is in.',
    instructions: 'Upload the approval letter and the approved floor plans. The approval number and number of approved floors must be visible.',
    fields: pick('plan_approval_no', 'approval_date', 'owner_name', 'approved_floors', 'address', 'land_area'),
  },
  {
    name: 'Non-Encumbrance Certificate (NEC)', name_bn: 'দায়মুক্ত সনদ (NEC)', category: 'Bank / Registry', required: 1,
    description: 'Search certificate showing whether the property has been mortgaged, sold or pledged in the searched period.',
    instructions: 'Upload the NEC from the Sub-Registry office. It should cover at least the last 12 years.',
    fields: pick('certificate_no', 'owner_name', 'mouza', 'khatian_no', 'dag_no', 'search_period'),
  },
  {
    name: 'Mortgage / Loan Clearance', name_bn: 'ঋণ পরিশোধের সনদ', category: 'Bank', required: 0,
    description: 'Only if the property was ever mortgaged: the bank\'s letter confirming the loan is fully repaid and the mortgage released.',
    instructions: 'Skip this if the property was never mortgaged. Otherwise upload the bank clearance letter and the release deed.',
    fields: pick('bank_name', 'loan_account', 'owner_name', 'clearance_date'),
  },
];

const DEMO_USERS = [
  ['Admin', 'admin@jomirdalal.test', 'admin', 'admin123'],
  ['Rahim Developer', 'seller@jomirdalal.test', 'seller', 'password123'],
  ['Advocate Nasrin Akter', 'advocate@jomirdalal.test', 'advocate', 'password123'],
  ['Ruma (Transcription)', 'transcriber@jomirdalal.test', 'transcriber', 'password123'],
  ['Karim Buyer', 'buyer@jomirdalal.test', 'buyer', 'password123'],
  ['Sumon Realtor', 'realtor@jomirdalal.test', 'realtor', 'password123'],
  ['Farhana Realtor', 'realtor2@jomirdalal.test', 'realtor', 'password123'],
];
// Demo realtors work Saturday to Thursday (Bangladesh weekend is Friday), in two blocks.
const DEMO_HOURS = [6, 0, 1, 2, 3, 4].flatMap((day) => [{ day, start: '10:00', end: '13:00' }, { day, start: '15:00', end: '18:00' }]);
const DEMO_BIOS = {
  'realtor@jomirdalal.test': 'Mirpur and Pallabi flats since 2016. I walk every buyer through the papers before the visit.',
  'realtor2@jomirdalal.test': 'Uttara and Bashundhara apartments. Bangla and English.',
};

// Development only (SEED_DEMO=1): creates any missing demo account, so older dev databases also get
// the roles added later (advocate, transcriber, a second realtor), and gives demo realtors their hours.
async function seedDemoUsers() {
  let created = 0;
  for (const [name, email, role, pw] of DEMO_USERS) {
    const r = await run(`INSERT INTO users(name, email, role, password_hash, phone) SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM users WHERE lower(email) = ?)`,
      name, email, role, hashPassword(pw), '01700000000', email);
    created += r.rowCount;
  }
  for (const [email, bio] of Object.entries(DEMO_BIOS)) {
    await run(`INSERT INTO realtor_profiles(user_id, bio, availability, slot_minutes)
               SELECT id, ?, ?, 60 FROM users WHERE lower(email) = ? AND role = 'realtor' ON CONFLICT (user_id) DO NOTHING`, bio, JSON.stringify(DEMO_HOURS), email);
  }
  if (created) console.log(`[seed] SEED_DEMO=1: ${created} demo account(s) created (see README for logins). Development only.`);
}

async function seed() {
  await tx(async () => {
    if (config.seedDemo) {
      await seedDemoUsers();
    } else if (!(await one('SELECT id FROM users LIMIT 1'))) {
      const admin = config.initialAdmin;
      if (admin.email && admin.password) {
        if (admin.password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');
        await run(`INSERT INTO users(name, email, role, password_hash) VALUES (?,?,'admin',?)`, admin.name, admin.email.toLowerCase(), hashPassword(admin.password));
        console.log(`[seed] first admin created: ${admin.email.toLowerCase()}. You can remove ADMIN_PASSWORD from the environment now.`);
      } else {
        console.warn('[seed] No users yet. Set ADMIN_EMAIL and ADMIN_PASSWORD to create the first admin, or SEED_DEMO=1 for demo accounts (development only).');
      }
    }
    if (!(await one('SELECT id FROM document_categories LIMIT 1'))) {
      for (const [i, [name, desc]] of CATEGORIES.entries()) {
        await run('INSERT INTO document_categories(name, description, display_order) VALUES (?,?,?)', name, desc, i + 1);
      }
    }
    if (!(await one('SELECT id FROM document_types LIMIT 1'))) {
      for (const [i, d] of DOC_TYPES.entries()) {
        const cat = await one('SELECT id FROM document_categories WHERE name = ?', d.category);
        await run(`INSERT INTO document_types(name, name_bn, description, instructions, category_id, is_required, display_order, extraction_fields)
                   VALUES (?,?,?,?,?,?,?,?)`, d.name, d.name_bn, d.description, d.instructions, cat && cat.id, !!d.required, (i + 1) * 10, JSON.stringify(d.fields));
      }
      console.log('[seed] default document types created');
    }
    if ((await getSetting('report_price')) === null) await setSetting('report_price', 1500);
    if ((await getSetting('paywall_enabled')) === null) await setSetting('paywall_enabled', '1');
  });
}

module.exports = { seed, FIELD_LIBRARY: F };
