export interface LegalDocumentTypeDef {
  value: LegalDocumentCategoryValue;
  label: string;
  shortCode: string;
  group:
    | 'Commercial & Services'
    | 'Confidentiality & IP'
    | 'Technology & SaaS'
    | 'Employment & HR'
    | 'Corporate & M&A'
    | 'Privacy & Compliance'
    | 'Finance & Banking'
    | 'Real Estate & Property'
    | 'Disputes & Regulatory'
    | 'Personal, Government & General';
  keywords: string[];
}

export const LEGAL_DOCUMENT_TYPE_VALUES = [
  // Commercial & Services
  'MSA',
  'Statement_Of_Work',
  'SLA',
  'Vendor_Procurement',
  'Purchase_Order',
  'Supply_Agreement',
  'Manufacturing_Agreement',
  'Distribution_Agreement',
  'Reseller_Agreement',
  'Affiliate_Marketing_Agreement',
  'Agency_Agreement',
  'Franchise_Agreement',
  'Consulting_Agreement',
  'Maintenance_Support_Agreement',
  'Logistics_Shipping_Agreement',
  'Partnership',
  'Joint_Venture',
  'Teaming_Agreement',
  // Confidentiality & IP
  'NDA',
  'Mutual_NDA',
  'Confidentiality_NonUse',
  'IP_License_Agreement',
  'Patent_License_Agreement',
  'Trademark_License_Agreement',
  'IP_Assignment',
  'Work_For_Hire',
  'Coexistence_Agreement',
  // Technology & SaaS
  'SaaS_Subscription',
  'Software_License_EULA',
  'Enterprise_Software_Agreement',
  'API_Developer_Agreement',
  'Cloud_Hosting_Agreement',
  'Open_Source_License_Review',
  'Escrow_Source_Code',
  'AI_Data_Usage_Addendum',
  // Employment & HR
  'Employment',
  'Executive_Employment',
  'Offer_Letter',
  'Independent_Contractor',
  'Severance_Separation_Agreement',
  'Non_Compete_Non_Solicitation',
  'Equity_Option_Grant',
  'Employee_Handbook_Policy',
  // Corporate & M&A
  'Term_Sheet',
  'LOI_MOU',
  'Shareholders_Agreement',
  'Operating_Agreement_LLC',
  'Articles_Of_Incorporation',
  'Corporate_Bylaws',
  'Board_Resolution',
  'Merger_Acquisition',
  'Asset_Purchase_Agreement',
  'Stock_Purchase_Agreement',
  'Subscription_Investment_Agreement',
  // Privacy & Compliance
  'DPA',
  'GDPR_SCC',
  'BAA_HIPAA',
  'Privacy_Policy_Notice',
  'Terms_Of_Service',
  'Acceptable_Use_Policy',
  'Cookie_Consent_Policy',
  'InfoSec_Vendor_Addendum',
  // Finance & Banking
  'Loan_Credit_Agreement',
  'Promissory_Note',
  'SAFE_Convertible_Note',
  'Security_Collateral_Agreement',
  'Guarantee_Indemnity',
  'Escrow_Financial_Agreement',
  'Factoring_Receivables',
  'Insurance_Policy',
  // Real Estate & Property
  'Lease',
  'Commercial_Lease',
  'Residential_Lease',
  'Sublease_Agreement',
  'Real_Estate_Purchase_Sale',
  'Construction_EPC_Contract',
  'Property_Management_Agreement',
  'Deed_Easement_Title',
  // Disputes & Regulatory
  'Settlement_Release_Agreement',
  'Arbitration_Mediation_Agreement',
  'Cease_And_Desist_Notice',
  'Demand_Legal_Notice',
  'Court_Pleading_Filing',
  'Subpoena_Discovery_Response',
  'Regulatory_Consent_Order',
  // Personal, Government & General
  'Power_Of_Attorney',
  'Affidavit_Sworn_Declaration',
  'Will_Trust_Estate',
  'Prenuptial_Family_Agreement',
  'Government_Procurement_FAR',
  'Grant_Funding_Agreement',
  'Amendment_Addendum',
  'Assignment_Novation',
  'Termination_Notice_Agreement',
  'Other',
] as const;

export type LegalDocumentCategoryValue = (typeof LEGAL_DOCUMENT_TYPE_VALUES)[number];

export const LEGAL_DOCUMENT_TYPES: LegalDocumentTypeDef[] = [
  // Commercial & Services
  { value: 'MSA', label: 'Master Services Agreement (MSA)', shortCode: 'MSA', group: 'Commercial & Services', keywords: ['master service', 'services', 'b2b', 'framework', 'umbrella'] },
  { value: 'Statement_Of_Work', label: 'Statement of Work (SOW)', shortCode: 'SOW', group: 'Commercial & Services', keywords: ['sow', 'work order', 'deliverables', 'milestones', 'scope'] },
  { value: 'SLA', label: 'Service Level Agreement (SLA)', shortCode: 'SLA', group: 'Commercial & Services', keywords: ['uptime', 'availability', 'response time', 'credits', 'support'] },
  { value: 'Vendor_Procurement', label: 'Vendor & Procurement Agreement', shortCode: 'VENDOR', group: 'Commercial & Services', keywords: ['vendor', 'supplier', 'procurement', 'purchasing', 'b2b'] },
  { value: 'Purchase_Order', label: 'Purchase Order & Terms (PO)', shortCode: 'PO', group: 'Commercial & Services', keywords: ['po', 'order', 'invoice', 'goods', 'payment'] },
  { value: 'Supply_Agreement', label: 'Supply & Goods Agreement', shortCode: 'SUPPLY', group: 'Commercial & Services', keywords: ['supply chain', 'raw materials', 'inventory', 'delivery'] },
  { value: 'Manufacturing_Agreement', label: 'Manufacturing / OEM Agreement', shortCode: 'OEM', group: 'Commercial & Services', keywords: ['oem', 'contract manufacturing', 'production', 'quality'] },
  { value: 'Distribution_Agreement', label: 'Distribution Agreement', shortCode: 'DIST', group: 'Commercial & Services', keywords: ['distributor', 'territory', 'wholesale', 'channel'] },
  { value: 'Reseller_Agreement', label: 'Reseller / VAR Agreement', shortCode: 'RESELLER', group: 'Commercial & Services', keywords: ['reseller', 'var', 'channel partner', 'sales'] },
  { value: 'Affiliate_Marketing_Agreement', label: 'Affiliate & Referral Agreement', shortCode: 'AFFILIATE', group: 'Commercial & Services', keywords: ['commission', 'referral', 'marketing', 'influencer', 'sponsor'] },
  { value: 'Agency_Agreement', label: 'Commercial Agency Agreement', shortCode: 'AGENCY', group: 'Commercial & Services', keywords: ['agent', 'principal', 'representation', 'commission'] },
  { value: 'Franchise_Agreement', label: 'Franchise Agreement (FDD)', shortCode: 'FRANCHISE', group: 'Commercial & Services', keywords: ['franchisee', 'royalty', 'brand', 'territory'] },
  { value: 'Consulting_Agreement', label: 'Consulting & Advisory Agreement', shortCode: 'CONSULT', group: 'Commercial & Services', keywords: ['consultant', 'advisor', 'retainer', 'professional services'] },
  { value: 'Maintenance_Support_Agreement', label: 'Maintenance & Support Agreement', shortCode: 'MAINT', group: 'Commercial & Services', keywords: ['maintenance', 'preventive', 'repair', 'support'] },
  { value: 'Logistics_Shipping_Agreement', label: 'Logistics, Freight & Shipping Agreement', shortCode: 'FREIGHT', group: 'Commercial & Services', keywords: ['carrier', 'incoterms', 'freight', '3pl', 'warehouse'] },
  { value: 'Partnership', label: 'Partnership Agreement', shortCode: 'PARTNER', group: 'Commercial & Services', keywords: ['general partnership', 'lp', 'llp', 'profit share'] },
  { value: 'Joint_Venture', label: 'Joint Venture Agreement (JV)', shortCode: 'JV', group: 'Commercial & Services', keywords: ['jv', 'co-venture', 'collaboration', 'consortium'] },
  { value: 'Teaming_Agreement', label: 'Teaming / Subcontractor Agreement', shortCode: 'TEAMING', group: 'Commercial & Services', keywords: ['subcontract', 'bid', 'prime contractor', 'rfp'] },

  // Confidentiality & IP
  { value: 'NDA', label: 'Non-Disclosure Agreement (Unilateral NDA)', shortCode: 'NDA', group: 'Confidentiality & IP', keywords: ['confidentiality', 'secrecy', 'one-way', 'proprietary'] },
  { value: 'Mutual_NDA', label: 'Mutual Non-Disclosure Agreement (MNDA)', shortCode: 'MNDA', group: 'Confidentiality & IP', keywords: ['mutual nda', 'two-way', 'bilateral', 'confidential'] },
  { value: 'Confidentiality_NonUse', label: 'Confidentiality & Non-Use Agreement', shortCode: 'CONF', group: 'Confidentiality & IP', keywords: ['trade secret', 'non-use', 'piia', 'proprietary info'] },
  { value: 'IP_License_Agreement', label: 'Intellectual Property License Agreement', shortCode: 'IP-LIC', group: 'Confidentiality & IP', keywords: ['royalty', 'licensing', 'ip', 'copyright', 'grant'] },
  { value: 'Patent_License_Agreement', label: 'Patent License Agreement', shortCode: 'PATENT', group: 'Confidentiality & IP', keywords: ['patent', 'claims', 'frand', 'field of use'] },
  { value: 'Trademark_License_Agreement', label: 'Trademark & Brand License Agreement', shortCode: 'TM', group: 'Confidentiality & IP', keywords: ['brand', 'logo', 'trademark', 'merchandising'] },
  { value: 'IP_Assignment', label: 'Intellectual Property Assignment Deed', shortCode: 'IP-ASSN', group: 'Confidentiality & IP', keywords: ['transfer', 'assignment', 'ownership', 'invention'] },
  { value: 'Work_For_Hire', label: 'Work Made for Hire Agreement', shortCode: 'WFH', group: 'Confidentiality & IP', keywords: ['creative', 'author', 'copyright', 'commissioning'] },
  { value: 'Coexistence_Agreement', label: 'Trademark Coexistence Agreement', shortCode: 'COEXIST', group: 'Confidentiality & IP', keywords: ['trademark', 'confusion', 'concurrent use'] },

  // Technology & SaaS
  { value: 'SaaS_Subscription', label: 'SaaS Subscription Agreement', shortCode: 'SAAS', group: 'Technology & SaaS', keywords: ['cloud', 'subscription', 'software as a service', 'order form'] },
  { value: 'Software_License_EULA', label: 'Software License / EULA', shortCode: 'EULA', group: 'Technology & SaaS', keywords: ['end user', 'on-premise', 'seat license', 'perpetual'] },
  { value: 'Enterprise_Software_Agreement', label: 'Enterprise Software Agreement (ELA)', shortCode: 'ELA', group: 'Technology & SaaS', keywords: ['enterprise', 'deployment', 'seat', 'audit'] },
  { value: 'API_Developer_Agreement', label: 'API & Developer Platform Agreement', shortCode: 'API', group: 'Technology & SaaS', keywords: ['sdk', 'developer', 'rate limit', 'webhooks'] },
  { value: 'Cloud_Hosting_Agreement', label: 'Cloud Infrastructure & Hosting Agreement', shortCode: 'CLOUD', group: 'Technology & SaaS', keywords: ['iaas', 'paas', 'colocation', 'data center'] },
  { value: 'Open_Source_License_Review', label: 'Open-Source Software License (OSS)', shortCode: 'OSS', group: 'Technology & SaaS', keywords: ['mit', 'apache', 'gpl', 'copyleft', 'foss'] },
  { value: 'Escrow_Source_Code', label: 'Source Code Escrow Agreement', shortCode: 'ESCROW', group: 'Technology & SaaS', keywords: ['source code', 'release condition', 'continuity'] },
  { value: 'AI_Data_Usage_Addendum', label: 'AI Model & Training Data Addendum', shortCode: 'AI-ADD', group: 'Technology & SaaS', keywords: ['llm', 'training data', 'ai governance', 'model output'] },

  // Employment & HR
  { value: 'Employment', label: 'Employment Agreement', shortCode: 'EMP', group: 'Employment & HR', keywords: ['employee', 'salary', 'benefits', 'at-will', 'hr'] },
  { value: 'Executive_Employment', label: 'Executive Employment Agreement', shortCode: 'EXEC', group: 'Employment & HR', keywords: ['c-suite', 'ceo', 'bonus', 'change of control', 'golden parachute'] },
  { value: 'Offer_Letter', label: 'Employment Offer Letter', shortCode: 'OFFER', group: 'Employment & HR', keywords: ['hiring', 'compensation', 'start date', 'contingent'] },
  { value: 'Independent_Contractor', label: 'Independent Contractor Agreement (1099)', shortCode: '1099', group: 'Employment & HR', keywords: ['freelancer', 'contractor', 'misclassification', 'ic'] },
  { value: 'Severance_Separation_Agreement', label: 'Severance & Separation Release', shortCode: 'SEV', group: 'Employment & HR', keywords: ['termination', 'release of claims', 'garden leave', 'severance'] },
  { value: 'Non_Compete_Non_Solicitation', label: 'Non-Compete & Non-Solicitation Covenant', shortCode: 'NONCOMP', group: 'Employment & HR', keywords: ['restrictive covenant', 'non-solicit', 'garden leave'] },
  { value: 'Equity_Option_Grant', label: 'Equity / Stock Option / RSU Grant', shortCode: 'EQUITY', group: 'Employment & HR', keywords: ['vesting', 'cliff', 'iso', 'nso', 'rsu', 'cap table'] },
  { value: 'Employee_Handbook_Policy', label: 'Workplace Policy / Employee Handbook', shortCode: 'POLICY', group: 'Employment & HR', keywords: ['code of conduct', 'hr policy', 'remote work'] },

  // Corporate & M&A
  { value: 'Term_Sheet', label: 'Term Sheet (Investment / Deal)', shortCode: 'TERM', group: 'Corporate & M&A', keywords: ['valuation', 'liquidation preference', 'vc', 'seed', 'series'] },
  { value: 'LOI_MOU', label: 'Letter of Intent / MOU', shortCode: 'LOI/MOU', group: 'Corporate & M&A', keywords: ['memorandum of understanding', 'letter of intent', 'non-binding', 'exclusivity'] },
  { value: 'Shareholders_Agreement', label: 'Shareholders / Stockholders Agreement (SHA)', shortCode: 'SHA', group: 'Corporate & M&A', keywords: ['drag-along', 'tag-along', 'rofr', 'preemptive', 'voting'] },
  { value: 'Operating_Agreement_LLC', label: 'LLC Operating Agreement', shortCode: 'LLC', group: 'Corporate & M&A', keywords: ['member-managed', 'manager-managed', 'capital contribution', 'llc'] },
  { value: 'Articles_Of_Incorporation', label: 'Articles / Certificate of Incorporation', shortCode: 'COI', group: 'Corporate & M&A', keywords: ['charter', 'authorized shares', 'delaware', 'formation'] },
  { value: 'Corporate_Bylaws', label: 'Corporate Bylaws', shortCode: 'BYLAWS', group: 'Corporate & M&A', keywords: ['directors', 'quorum', 'officers', 'meetings', 'governance'] },
  { value: 'Board_Resolution', label: 'Board / Shareholder Resolution', shortCode: 'RES', group: 'Corporate & M&A', keywords: ['unanimous written consent', 'minutes', 'board approval'] },
  { value: 'Merger_Acquisition', label: 'Merger & Acquisition Agreement (M&A)', shortCode: 'M&A', group: 'Corporate & M&A', keywords: ['merger', 'acquisition', 'earn-out', 'reps and warranties', 'mac'] },
  { value: 'Asset_Purchase_Agreement', label: 'Asset Purchase Agreement (APA)', shortCode: 'APA', group: 'Corporate & M&A', keywords: ['apa', 'acquired assets', 'assumed liabilities', 'closing'] },
  { value: 'Stock_Purchase_Agreement', label: 'Stock / Share Purchase Agreement (SPA)', shortCode: 'SPA', group: 'Corporate & M&A', keywords: ['spa', 'shares', 'closing', 'indemnification basket'] },
  { value: 'Subscription_Investment_Agreement', label: 'Investor Subscription Agreement', shortCode: 'SUB', group: 'Corporate & M&A', keywords: ['accredited investor', 'private placement', 'ppm'] },

  // Privacy & Compliance
  { value: 'DPA', label: 'Data Processing Addendum (DPA)', shortCode: 'DPA', group: 'Privacy & Compliance', keywords: ['gdpr', 'ccpa', 'subprocessor', 'personal data', 'controller'] },
  { value: 'GDPR_SCC', label: 'EU Standard Contractual Clauses (SCCs)', shortCode: 'SCC', group: 'Privacy & Compliance', keywords: ['cross-border', 'international transfer', 'eea', 'uk idta'] },
  { value: 'BAA_HIPAA', label: 'HIPAA Business Associate Agreement (BAA)', shortCode: 'BAA', group: 'Privacy & Compliance', keywords: ['phi', 'hipaa', 'healthcare', 'medical privacy'] },
  { value: 'Privacy_Policy_Notice', label: 'Privacy Policy / Data Notice', shortCode: 'PRIVACY', group: 'Privacy & Compliance', keywords: ['gdpr', 'ccpa', 'cpra', 'data subject rights'] },
  { value: 'Terms_Of_Service', label: 'Terms of Service / Terms of Use', shortCode: 'TOS', group: 'Privacy & Compliance', keywords: ['website terms', 'clickwrap', 'platform rules'] },
  { value: 'Acceptable_Use_Policy', label: 'Acceptable Use Policy (AUP)', shortCode: 'AUP', group: 'Privacy & Compliance', keywords: ['prohibited use', 'abuse', 'security rules'] },
  { value: 'Cookie_Consent_Policy', label: 'Cookie & Tracking Policy', shortCode: 'COOKIE', group: 'Privacy & Compliance', keywords: ['eprivacy', 'analytics', 'consent banner'] },
  { value: 'InfoSec_Vendor_Addendum', label: 'Information Security Addendum (SOC2/ISO)', shortCode: 'INFOSEC', group: 'Privacy & Compliance', keywords: ['soc2', 'iso27001', 'encryption', 'breach notification'] },

  // Finance & Banking
  { value: 'Loan_Credit_Agreement', label: 'Loan / Credit Facility Agreement', shortCode: 'LOAN', group: 'Finance & Banking', keywords: ['revolving credit', 'interest rate', 'covenants', 'default', 'lender'] },
  { value: 'Promissory_Note', label: 'Promissory Note', shortCode: 'NOTE', group: 'Finance & Banking', keywords: ['iou', 'principal', 'maturity', 'repayment'] },
  { value: 'SAFE_Convertible_Note', label: 'SAFE / Convertible Note', shortCode: 'SAFE', group: 'Finance & Banking', keywords: ['yc safe', 'valuation cap', 'discount', 'seed financing'] },
  { value: 'Security_Collateral_Agreement', label: 'Security & Collateral Agreement (UCC)', shortCode: 'SEC', group: 'Finance & Banking', keywords: ['lien', 'pledge', 'ucc-1', 'collateral'] },
  { value: 'Guarantee_Indemnity', label: 'Guarantee & Indemnity Deed', shortCode: 'GUAR', group: 'Finance & Banking', keywords: ['surety', 'personal guarantee', 'parent guarantee'] },
  { value: 'Escrow_Financial_Agreement', label: 'Financial / M&A Escrow Agreement', shortCode: 'FIN-ESC', group: 'Finance & Banking', keywords: ['escrow agent', 'holdback', 'disbursement'] },
  { value: 'Factoring_Receivables', label: 'Invoice Factoring / Receivables Purchase', shortCode: 'FACTOR', group: 'Finance & Banking', keywords: ['accounts receivable', 'financing', 'recourse'] },
  { value: 'Insurance_Policy', label: 'Commercial Insurance Policy / Endorsement', shortCode: 'INS', group: 'Finance & Banking', keywords: ['cyber liability', 'e&o', 'd&o', 'coverage', 'exclusion'] },

  // Real Estate & Property
  { value: 'Lease', label: 'General Lease Agreement', shortCode: 'LEASE', group: 'Real Estate & Property', keywords: ['tenancy', 'rent', 'landlord', 'tenant', 'premises'] },
  { value: 'Commercial_Lease', label: 'Commercial / Office / Retail Lease (NNN)', shortCode: 'COM-LEASE', group: 'Real Estate & Property', keywords: ['triple net', 'cam', 'office lease', 'retail', 'ti allowance'] },
  { value: 'Residential_Lease', label: 'Residential Rental / Tenancy Agreement', shortCode: 'RES-LEASE', group: 'Real Estate & Property', keywords: ['apartment', 'security deposit', 'tenant', 'housing'] },
  { value: 'Sublease_Agreement', label: 'Sublease / License to Occupy', shortCode: 'SUBLEASE', group: 'Real Estate & Property', keywords: ['subtenant', 'master lease', 'consent'] },
  { value: 'Real_Estate_Purchase_Sale', label: 'Real Estate Purchase & Sale Agreement', shortCode: 'PSA-RE', group: 'Real Estate & Property', keywords: ['closing', 'earnest money', 'inspection', 'title contingency'] },
  { value: 'Construction_EPC_Contract', label: 'Construction / EPC Contract (AIA/FIDIC)', shortCode: 'EPC', group: 'Real Estate & Property', keywords: ['contractor', 'retainage', 'change order', 'mechanics lien'] },
  { value: 'Property_Management_Agreement', label: 'Property Management Agreement', shortCode: 'PROP-MGT', group: 'Real Estate & Property', keywords: ['building management', 'hoa', 'leasing agent'] },
  { value: 'Deed_Easement_Title', label: 'Deed, Easement or Right-of-Way', shortCode: 'DEED', group: 'Real Estate & Property', keywords: ['conveyance', 'encumbrance', 'covenant', 'easement'] },

  // Disputes & Regulatory
  { value: 'Settlement_Release_Agreement', label: 'Settlement & Mutual Release Agreement', shortCode: 'SETTLE', group: 'Disputes & Regulatory', keywords: ['compromise', 'waiver', 'dismissal', 'dispute resolution'] },
  { value: 'Arbitration_Mediation_Agreement', label: 'Arbitration / ADR Agreement', shortCode: 'ADR', group: 'Disputes & Regulatory', keywords: ['aaa', 'jams', 'icc', 'binding arbitration', 'class action waiver'] },
  { value: 'Cease_And_Desist_Notice', label: 'Cease & Desist / Infringement Notice', shortCode: 'C&D', group: 'Disputes & Regulatory', keywords: ['cease and desist', 'dmca', 'breach notice', 'ip infringement'] },
  { value: 'Demand_Legal_Notice', label: 'Legal Demand / Cure / Default Notice', shortCode: 'NOTICE', group: 'Disputes & Regulatory', keywords: ['cure period', 'notice of breach', 'demand letter'] },
  { value: 'Court_Pleading_Filing', label: 'Court Pleading, Motion or Brief', shortCode: 'PLEAD', group: 'Disputes & Regulatory', keywords: ['complaint', 'motion', 'litigation', 'petition', 'answer'] },
  { value: 'Subpoena_Discovery_Response', label: 'Subpoena / Legal Hold / Discovery', shortCode: 'SUBP', group: 'Disputes & Regulatory', keywords: ['preservation', 'ediscovery', 'deposition', 'production'] },
  { value: 'Regulatory_Consent_Order', label: 'Regulatory Order / Compliance Filing', shortCode: 'REG', group: 'Disputes & Regulatory', keywords: ['sec', 'ftc', 'finra', 'consent decree', 'enforcement'] },

  // Personal, Government & General
  { value: 'Power_Of_Attorney', label: 'Power of Attorney (POA / Durable)', shortCode: 'POA', group: 'Personal, Government & General', keywords: ['attorney-in-fact', 'proxy', 'medical poa', 'financial poa'] },
  { value: 'Affidavit_Sworn_Declaration', label: 'Affidavit / Sworn Declaration', shortCode: 'AFFIDAVIT', group: 'Personal, Government & General', keywords: ['notary', 'sworn statement', 'under penalty of perjury'] },
  { value: 'Will_Trust_Estate', label: 'Will, Living Trust or Estate Document', shortCode: 'ESTATE', group: 'Personal, Government & General', keywords: ['testament', 'beneficiary', 'trustee', 'probate', 'fiduciary'] },
  { value: 'Prenuptial_Family_Agreement', label: 'Prenuptial / Postnuptial / Family Agreement', shortCode: 'FAMILY', group: 'Personal, Government & General', keywords: ['prenup', 'marital assets', 'custody', 'separation'] },
  { value: 'Government_Procurement_FAR', label: 'Government Contract / FAR / RFP', shortCode: 'GOV', group: 'Personal, Government & General', keywords: ['far', 'dfars', 'public sector', 'tender', 'federal'] },
  { value: 'Grant_Funding_Agreement', label: 'Grant, Sponsorship or Research Funding', shortCode: 'GRANT', group: 'Personal, Government & General', keywords: ['nonprofit', 'sponsored research', 'university', 'stipend'] },
  { value: 'Amendment_Addendum', label: 'Contract Amendment / Addendum / Rider', shortCode: 'AMEND', group: 'Personal, Government & General', keywords: ['modification', 'side letter', 'rider', 'schedule update'] },
  { value: 'Assignment_Novation', label: 'Assignment & Novation Agreement', shortCode: 'NOVATION', group: 'Personal, Government & General', keywords: ['transfer contract', 'assumption', 'successor'] },
  { value: 'Termination_Notice_Agreement', label: 'Contract Termination Notice / Agreement', shortCode: 'TERM-NOT', group: 'Personal, Government & General', keywords: ['cancellation', 'non-renewal', 'wind-down'] },
  { value: 'Other', label: 'Other Legal / Contract Document', shortCode: 'OTHER', group: 'Personal, Government & General', keywords: ['miscellaneous', 'custom', 'unclassified', 'general legal'] },
];

export const LEGAL_DOCUMENT_TYPE_MAP = new Map<string, LegalDocumentTypeDef>(
  LEGAL_DOCUMENT_TYPES.map((item) => [item.value, item])
);

export function getLegalDocumentTypeLabel(value: string): string {
  return LEGAL_DOCUMENT_TYPE_MAP.get(value)?.label || value.replace(/_/g, ' ');
}

export function getLegalDocumentTypeShortCode(value: string): string {
  return LEGAL_DOCUMENT_TYPE_MAP.get(value)?.shortCode || value;
}
