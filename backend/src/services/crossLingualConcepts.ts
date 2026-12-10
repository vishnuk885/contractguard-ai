import { SupportedLanguageCode } from '../../../shared/types.ts';
import { getLanguageDefinition } from '../../../shared/languages.ts';

export interface CrossLingualConcept {
  id: string;
  label: string;
  terms: string[];
}

export const CROSS_LINGUAL_CONCEPTS: CrossLingualConcept[] = [
  {
    id: 'CONFIDENTIALITY',
    label: 'Confidentiality & Non-Disclosure',
    terms: [
      'confidential', 'confidentiality', 'non-disclosure', 'nda', 'trade secret', 'proprietary', 'disclose',
      'confidencial', 'confidencialidad', 'secreto comercial', 'no divulgación',
      'confidentiel', 'confidentialité', 'non-divulgation', 'secret commercial',
      'vertraulich', 'vertraulichkeit', 'geheimhaltung', 'geschäftsgeheimnis',
      'السرية', 'سري', 'عدم الإفصاح', 'أسرار تجارية',
      '保密', '机密', '商业秘密', '不得披露',
      '秘密保持', '機密情報', '守秘義務', '営業秘密',
      'गोपनीयता', 'गोपनीय', 'व्यापारिक रहस्य', 'प्रकटीकरण',
      'గోప్యత', 'రహస్య సమాచారం', 'బహిర్గతం',
      'இரகசியத்தன்மை', 'ரகசியம்', 'வெளிப்படுத்தக்கூடாது',
      'ಗೌಪ್ಯತೆ', 'ರಹಸ್ಯ ಮಾಹಿತಿ', 'ಬಹಿರಂಗಪಡಿಸಬಾರದು',
      'രഹസ്യസ്വഭാവം', 'രഹസ്യ വിവരം', 'വെളിപ്പെടുത്തരുത്',
      'গোপনীয়তা', 'গোপন তথ্য', 'প্রকাশ করা যাবে না',
      'गोपनीयता', 'गोपनीय माहिती', 'व्यापार गुपिते',
      'ਗੁਪਤਤਾ', 'ਗੁਪਤ ਜਾਣਕਾਰੀ', 'ਪ੍ਰਗਟ ਨਾ ਕਰਨਾ',
    ],
  },
  {
    id: 'TERMINATION',
    label: 'Term & Termination',
    terms: [
      'terminate', 'termination', 'expire', 'expiration', 'notice period', 'for cause', 'for convenience', 'breach', 'cure period',
      'rescisión', 'terminación', 'resolución', 'preaviso', 'incumplimiento',
      'résiliation', 'résilier', 'préavis', 'expiration', 'manquement',
      'kündigung', 'kündigen', 'kündigungsfrist', 'beendigung', 'vertragsbruch',
      'الإنهاء', 'إنهاء العقد', 'فسخ', 'فترة الإشعار', 'إخلال',
      '终止', '解除', '到期', '通知期', '违约',
      '解除', '終了', '契約期間', '事前通知', '契約違反',
      'समाप्ति', 'रद्द करना', 'नोटिस अवधि', 'उल्लंघन',
      'రద్దు', 'ముగింపు', 'నోటీసు వ్యవధి', 'ఉల్లంఘన',
      'முடிவு', 'ரத்து செய்தல்', 'அறிவிப்பு காலம்', 'மீறல்',
      'ಮುಕ್ತಾಯ', 'ರದ್ದತಿ', 'ಸೂಚನಾ ಅವಧಿ', 'ಉಲ್ಲಂಘನೆ',
      'അവസാനിപ്പിക്കൽ', 'റദ്ദാക്കൽ', 'നോട്ടീസ് കാലയളവ്',
      'সমাপ্তি', 'বাতিল', 'নোটিশ সময়কাল', 'লঙ্ঘন',
      'समाप्ती', 'करार रद्द', 'सूचना कालावधी', 'उल्लंघन',
      'ਸਮਾਪਤੀ', 'ਰੱਦ ਕਰਨਾ', 'ਨੋਟਿਸ ਮਿਆਦ', 'ਉਲੰਘਣਾ',
    ],
  },
  {
    id: 'LIABILITY_CAP',
    label: 'Limitation of Liability',
    terms: [
      'liability', 'liability cap', 'limitation of liability', 'aggregate liability', 'shall not exceed', 'consequential damages', 'unlimited liability', 'damages',
      'responsabilidad', 'límite de responsabilidad', 'daños consecuentes', 'ilimitada',
      'responsabilité', 'plafond de responsabilité', 'dommages indirects', 'illimitée',
      'haftung', 'haftungsbegrenzung', 'haftungsobergrenze', 'folgeschäden', 'unbeschränkte haftung',
      'المسؤولية', 'سقف المسؤولية', 'تحديد المسؤولية', 'الأضرار التبعية',
      '责任', '责任上限', '赔偿限额', '间接损失', '无限责任',
      '責任', '責任制限', '賠償上限', '損害賠償', '間接損害',
      'दायित्व', 'दायित्व सीमा', 'असीमित दायित्व', 'क्षति',
      'బాధ్యత', 'బాధ్యత పరిమితి', 'అపరిమిత బాధ్యత', 'నష్టాలు',
      'பொறுப்பு', 'பொறுப்பு வரம்பு', 'இழப்பீட்டு வரம்பு',
      'ಹೊಣೆಗಾರಿಕೆ', 'ಹೊಣೆಗಾರಿಕೆ ಮಿತಿ', 'ನಷ್ಟಗಳು',
      'ബാധ്യത', 'ബാധ്യതാ പരിധി', 'നഷ്ടപരിഹാര പരിധി',
      'দায়বদ্ধতা', 'দায়ের সীমা', 'ক্ষতিপূরণ সীমা',
      'दायित्व', 'दायित्व मर्यादा', 'अमर्यादित दायित्व',
      'ਜ਼ਿੰਮੇਵਾਰੀ', 'ਦੇਣਦਾਰੀ ਸੀਮਾ', 'ਅਸੀਮਤ ਦੇਣਦਾਰੀ',
    ],
  },
  {
    id: 'INDEMNIFICATION',
    label: 'Indemnification',
    terms: [
      'indemnify', 'indemnification', 'hold harmless', 'defend against', 'third-party claims',
      'indemnizar', 'indemnización', 'mantener indemne', 'reclamos de terceros',
      'indemniser', 'indemnisation', 'garantir contre', 'réclamations de tiers',
      'schadloshaltung', 'freistellen', 'freistellung', 'ansprüche dritter',
      'التعويض', 'تعويض', 'إبراء الذمة', 'مطالبات الطرف الثالث',
      '赔偿', '补偿', '免受损害', '第三方索赔',
      '補償', '免責', '損害補償', '第三者請求',
      'क्षतिपूर्ति', 'हर्जाना', 'तृतीय-पक्ष दावे',
      'నష్టపరిహారం', 'మూడవ పక్షం క్లెయిమ్‌లు',
      'இழப்பீடு', 'மூன்றாம் தரப்பு கோரிக்கைகள்',
      'ನಷ್ಟಪರಿಹಾರ', 'ಮೂರನೇ ವ್ಯಕ್ತಿಯ ಹಕ್ಕುಗಳು',
      'നഷ്ടപരിഹാരം', 'മൂന്നാം കക്ഷി അവകാശവാദങ്ങൾ',
      'ক্ষতিপূরণ', 'তৃতীয় পক্ষের দাবি',
      'नुकसानभरपाई', 'तिऱ्हाईत पक्षाचे दावे',
      'ਹਰਜਾਨਾ', 'ਮੁਆਵਜ਼ਾ', 'ਤੀਜੀ ਧਿਰ ਦੇ ਦਾਅਵੇ',
    ],
  },
  {
    id: 'PAYMENT_FEES',
    label: 'Payment & Late Fees',
    terms: [
      'payment', 'invoice', 'fees', 'late fee', 'late payment', 'interest', 'penalty', 'salary', 'rent', 'compensation', 'net 30', 'currency',
      'pago', 'factura', 'tarifas', 'interés moratorio', 'retraso en el pago', 'penalización',
      'paiement', 'facture', 'honoraires', 'pénalité de retard', 'intérêts de retard',
      'zahlung', 'rechnung', 'gebühren', 'verzugszinsen', 'verspätete zahlung', 'vergütung',
      'الدفع', 'السداد', 'الفاتورة', 'غرامة التأخير', 'الرسوم', 'الأجرة',
      '付款', '发票', '费用', '滞纳金', '逾期付款', '违约金',
      '支払', '請求書', '報酬', '遅延損害金', '支払期限',
      'भुगतान', 'चालान', 'शुल्क', 'विलंब शुल्क', 'ब्याज', 'जुर्माना', 'वेतन',
      'చెల్లింపు', 'ఇన్వాయిస్', 'రుసుము', 'ఆలస్య రుసుము', 'వడ్డీ', 'అద్దె', 'జీతం',
      'கட்டணம்', 'விலைப்பட்டியல்', 'தாமதக் கட்டணம்', 'வட்டி', 'சம்பளம்',
      'ಪಾವತಿ', 'ಇನ್‌ವಾಯ್ಸ್', 'ಶುಲ್ಕ', 'ವಿಳಂಬ ಶುಲ್ಕ', 'ಬಡ್ಡಿ', 'ಸಂಬಳ',
      'പേയ്‌മെന്റ്', 'ഇൻവോയ്‌സ്', 'ഫീസ്', 'വൈകിയുള്ള ഫീസ്', 'പലിശ',
      'পেমেন্ট', 'চালান', 'ফি', 'বিলম্ব ফি', 'সুদ', 'বেতন',
      'पेमेंट', 'देयक', 'शुल्क', 'विलंब शुल्क', 'व्याज', 'दंड',
      'ਭੁਗਤਾਨ', 'ਇਨਵੌਇਸ', 'ਫ਼ੀਸ', 'ਦੇਰੀ ਫ਼ੀਸ', 'ਵਿਆਜ', 'ਤਨਖ਼ਾਹ',
    ],
  },
  {
    id: 'INTELLECTUAL_PROPERTY',
    label: 'Intellectual Property',
    terms: [
      'intellectual property', 'copyright', 'patent', 'trademark', 'source code', 'work made for hire', 'background ip', 'foreground ip', 'license', 'ownership',
      'propiedad intelectual', 'derechos de autor', 'patente', 'licencia', 'código fuente',
      'propriété intellectuelle', 'droit d’auteur', 'brevet', 'licence', 'code source',
      'geistiges eigentum', 'urheberrecht', 'lizenz', 'quellcode', 'nutzungsrechte',
      'الملكية الفكرية', 'حقوق النشر', 'براءة اختراع', 'الترخيص', 'ملكية',
      '知识产权', '版权', '专利', '商标', '源代码', '许可',
      '知的財産', '著作権', '特許', '商標', 'ライセンス',
      'बौद्धिक संपदा', 'कॉपीराइट', 'पेटेंट', 'लाइसेंस', 'स्वामित्व',
      'మేధో సంపత్తి', 'కాపీరైట్', 'పేటెంట్', 'లైసెన్స్', 'యాజమాన్యం',
      'அறிவுசார் சொத்து', 'பதிப்புரிமை', 'உரிமம்', 'உரிமை',
      'ಬೌದ್ಧಿಕ ಆಸ್ತಿ', 'ಹಕ್ಕುಸ್ವಾಮ್ಯ', 'ಪರವಾನಗಿ', 'ಮಾಲೀಕತ್ವ',
      'ബൗദ്ധിക സ്വത്ത്', 'പകർപ്പവകാശം', 'ലൈസൻസ്', 'ഉടമസ്ഥാവകാശം',
      'মেধাস্বত্ব', 'কপিরাইট', 'লাইসেন্স', 'মালিকানা',
      'बौद्धिक संपदा', 'कॉपीराइट', 'परवाना', 'मालकी',
      'ਬੌਧिक ਜਾਇਦਾਦ', 'ਬੌਧਿਕ ਜਾਇਦਾਦ', 'ਕਾਪੀਰਾਈਟ', 'ਲਾਇਸੰਸ', 'ਮਾਲਕੀ',
    ],
  },
  {
    id: 'DATA_PRIVACY',
    label: 'Data Protection & Privacy',
    terms: [
      'personal data', 'data protection', 'privacy', 'gdpr', 'ccpa', 'dpdp', 'subprocessor', 'data breach', 'security incident', 'pii',
      'datos personales', 'protección de datos', 'privacidad', 'brecha de seguridad',
      'données personnelles', 'protection des données', 'confidentialité', 'violation de données',
      'personenbezogene daten', 'datenschutz', 'dsgvo', 'datensicherheit', 'datenpanne',
      'البيانات الشخصية', 'حماية البيانات', 'الخصوصية', 'خرق البيانات',
      '个人数据', '数据保护', '隐私', '数据泄露',
      '個人情報', 'データ保護', 'プライバシー', '情報漏洩',
      'व्यक्तिगत डेटा', 'डेटा सुरक्षा', 'गोपनीयता', 'डेटा उल्लंघन',
      'వ్యక్తిగత డేటా', 'డేటా రక్షణ', 'డేటా ఉల్లంఘన',
      'தனிப்பட்ட தரவு', 'தரவு பாதுகாப்பு', 'தனியுரிமை', 'தரவு மீறல்',
      'ವೈಯಕ್ತಿಕ ಡೇಟಾ', 'ಡೇಟಾ ರಕ್ಷಣೆ', 'ಡೇಟಾ ಉಲ್ಲಂಘನೆ',
      'വ്യക്തിഗത ഡാറ്റ', 'ഡാറ്റ സംരക്ഷണം', 'ഡാറ്റാ ലംഘനം',
      'ব্যক্তিগত ডেটা', 'ডেটা সুরক্ষা', 'ডেটা লঙ্ঘন',
      'वैयक्तिक डेटा', 'डेटा संरक्षण', 'डेटा भंग',
      'ਨਿੱਜੀ ਡੇਟਾ', 'ਡੇਟਾ ਸੁਰੱਖਿਆ', 'ਡੇਟਾ ਉਲੰਘਣਾ',
    ],
  },
  {
    id: 'GOVERNING_LAW',
    label: 'Governing Law & Jurisdiction',
    terms: [
      'governing law', 'jurisdiction', 'courts of', 'venue', 'applicable law',
      'ley aplicable', 'jurisdicción', 'tribunales',
      'droit applicable', 'loi applicable', 'juridiction', 'tribunaux',
      'anwendbares recht', 'gerichtsstand', 'rechtsprechung', 'gerichtsbarkeit',
      'القانون الواجب التطبيق', 'الاختصاص القضائي', 'المحاكم',
      '适用法律', '管辖权', '法院',
      '準拠法', '管轄裁判所', '専属的合意管轄',
      'शासी कानून', 'न्यायाधिकार', 'न्यायालय',
      'వర్తించే చట్టం', 'న్యాయ పరిధి', 'న్యాయస్థానాలు',
      'ஆளும் சட்டம்', 'அதிகார வரம்பு', 'நீதிமன்றங்கள்',
      'ಆಡಳಿತ ಕಾನೂನು', 'ನ್ಯಾಯವ್ಯಾಪ್ತಿ', 'ನ್ಯಾಯಾಲಯಗಳು',
      'ഭരണനിയമം', 'അധികാരപരിധി', 'കോടതികൾ',
      'প্রযোজ্য আইন', 'বিচারিক এখতিয়ার', 'আদালত',
      'लागू कायदा', 'न्यायिक अधिकारक्षेत्र', 'न्यायालये',
      'ਲਾਗੂ ਕਾਨੂੰਨ', 'ਅਧਿਕਾਰ ਖੇਤਰ', 'ਅਦਾਲਤਾਂ',
    ],
  },
  {
    id: 'DISPUTE_ARBITRATION',
    label: 'Dispute Resolution & Arbitration',
    terms: [
      'arbitration', 'arbitrator', 'mediation', 'dispute resolution', 'jury trial', 'siac', 'icc', 'aaa',
      'arbitraje', 'mediación', 'resolución de disputas',
      'arbitrage', 'médiation', 'règlement des différends',
      'schiedsverfahren', 'schiedsgericht', 'streitbeilegung',
      'التحكيم', 'الوساطة', 'تسوية المنازعات',
      '仲裁', '调解', '争议解决',
      '仲裁', '調停', '紛争解決',
      'मध्यस्थता', 'विवाद समाधान', 'पंचनिर्णय',
      'మధ్యవర్తిత్వం', 'వివాద పరిష్కారం',
      'நடுவர் மன்றம்', 'தகராறு தீர்வு',
      'ಮಧ್ಯಸ್ಥಿಕೆ', 'ವಿವಾದ ಪರಿಹಾರ',
      'ആർബിട്രേഷൻ', 'തർക്ക പരിഹാരം',
      'সালিশি', 'বিরোধ নিষ্পত্তি',
      'लवाद', 'वाद निवारण',
      'ਸਾਲਸੀ', 'ਵਿਵਾਦ ਨਿਪਟਾਰਾ',
    ],
  },
  {
    id: 'FORCE_MAJEURE',
    label: 'Force Majeure',
    terms: [
      'force majeure', 'act of god', 'beyond control', 'natural disaster', 'pandemic',
      'fuerza mayor', 'caso fortuito',
      'force majeure', 'cas fortuit', 'événement imprévisible',
      'höhere gewalt', 'naturkatastrophe',
      'القوة القاهرة', 'الظروف الطارئة',
      '不可抗力', '自然灾害',
      '不可抗力', '天災',
      'अप्रत्याशित घटना', 'दैवी आपदा',
      'ఫోర్స్ మేజర్', 'ప్రకృతి వైపరీత్యం',
      'எதிர்பாராத நிகழ்வு', 'இயற்கை பேரிடர்',
      'ಫೋರ್ಸ್ ಮಜೂರ್', 'ಪ್ರಕೃತಿ ವಿಕೋಪ',
      'അപ്രതീക്ഷിത സാഹചര്യം', 'പ്രകൃതിദുരന്തം',
      'অপ্রত্যাশিত ঘটনা', 'প্রাকৃতিক দুর্যোগ',
      'अपरिहार्य घटना', 'नैसर्गिक आपत्ती',
      'ਅਣਕਿਆਸੀ ਘਟਨਾ', 'ਕੁਦਰਤੀ ਆਫ਼ਤ',
    ],
  },
  {
    id: 'RENEWAL',
    label: 'Renewal & Auto-Renewal',
    terms: [
      'renew', 'renewal', 'auto-renew', 'automatically renew', 'opt-out', 'successive term',
      'renovación', 'renovación automática', 'prórroga',
      'renouvellement', 'reconduction tacite', 'renouvellement automatique',
      'verlängerung', 'automatische verlängerung', 'erneuerung',
      'التجديد', 'التجديد التلقائي', 'تمديد',
      '续约', '自动续期', '自动续约',
      '更新', '自動更新', '延長',
      'नवीनीकरण', 'स्वचालित नवीनीकरण',
      'పునరుద్ధరణ', 'స్వయంచాలక పునరుద్ధరణ',
      'புதுப்பிப்பு', 'தானியங்கி புதுப்பிப்பு',
      'ನವೀಕರಣ', 'ಸ್ವಯಂಚಾಲಿತ ನವೀಕರಣ',
      'പുതുക്കൽ', 'സ്വയമേവ പുതുക്കൽ',
      'নবায়ন', 'স্বয়ংক্রিয় নবায়ন',
      'नूतनीकरण', 'स्वयंचलित नूतनीकरण',
      'ਨਵੀਨੀਕਰਨ', 'ਸਵੈ-ਨਵੀਨੀਕਰਨ',
    ],
  },
  {
    id: 'WARRANTY_AUDIT',
    label: 'Warranties & Audit Rights',
    terms: [
      'warranty', 'warranties', 'represents and warrants', 'audit', 'inspection', 'sla', 'uptime', 'service credit',
      'garantía', 'auditoría', 'inspección', 'nivel de servicio',
      'garantie', 'audit', 'inspection', 'niveau de service',
      'gewährleistung', 'garantie', 'prüfung', 'auditrechte',
      'الضمان', 'التدقيق', 'التفتيش', 'مستوى الخدمة',
      '保证', '担保', '审计', '检查', '服务等级',
      '保証', '監査', '検査', 'サービスレベル',
      'वारंटी', 'गारंटी', 'ऑडिट', 'निरीक्षण',
      'వారంటీ', 'ఆడిట్', 'తనిఖీ',
      'உத்தரவாதம்', 'தணிக்கை', 'ஆய்வு',
      'ವಾರಂಟಿ', 'ಆಡಿಟ್', 'ತಪಾಸಣೆ',
      'വാറന്റി', 'ഓഡിറ്റ്', 'പരിശോധന',
      'ওয়ারেন্টি', 'নিরীক্ষা', 'পরিদর্শন',
      'हमी', 'लेखापरीक्षण', 'तपासणी',
      'ਵਾਰੰਟੀ', 'ਆਡਿਟ', 'ਜਾਂਚ',
    ],
  },
];

/**
 * Finds all matched canonical legal concept IDs & terms present in an arbitrary-script query or passage,
 * allowing English questions/searches to retrieve clauses written in any of the 15 supported languages (and vice-versa).
 */
export function detectCrossLingualConcepts(text: string): {
  conceptIds: string[];
  labels: string[];
  expandedTerms: string[];
} {
  const norm = (text || '').normalize('NFKC').toLowerCase();
  if (!norm) return { conceptIds: [], labels: [], expandedTerms: [] };

  const conceptIds: string[] = [];
  const labels: string[] = [];
  const expandedSet = new Set<string>();

  for (const concept of CROSS_LINGUAL_CONCEPTS) {
    const matched = concept.terms.some((term) => norm.includes(term.toLowerCase()));
    if (matched) {
      conceptIds.push(concept.id);
      labels.push(concept.label);
      for (const t of concept.terms) {
        expandedSet.add(t.toLowerCase());
      }
    }
  }

  return {
    conceptIds,
    labels,
    expandedTerms: Array.from(expandedSet),
  };
}

export function buildLocalizedMissingEvidenceMessage(lang: SupportedLanguageCode): string {
  const meta = getLanguageDefinition(lang);
  switch (meta.code) {
    case 'te':
      return 'మీ ప్రస్తుత ఒప్పంద పరిధిలో ఈ ప్రశ్నకు సరిపోయే ధృవీకరించబడిన ఆధారాలు (క్లాజులు) కనుగొనబడలేదు. దయచేసి సంబంధిత ఒప్పందాన్ని అప్‌లోడ్ చేయండి లేదా ఎంచుకోండి.';
    case 'hi':
      return 'आपके चयनित अनुबंध दायरे में इस प्रश्न के लिए कोई सत्यापित अनुबंध साक्ष्य (खंड) नहीं मिला। कृपया संबंधित अनुबंध अपलोड करें या चुनें।';
    case 'ar':
      return 'لم يتم العثور على أدلة أو بنود عقد موثقة لهذا الاستفسار ضمن نطاق العقود المحدد. يرجى رفع العقد ذي الصلة أو تحديده.';
    case 'es':
      return 'No se encontró evidencia contractual verificada para esta consulta dentro de los documentos seleccionados. Por favor, suba o seleccione el contrato correspondiente.';
    case 'fr':
      return 'Aucune preuve contractuelle vérifiée n’a été trouvée pour cette demande dans les documents sélectionnés. Veuillez importer ou sélectionner le contrat concerné.';
    case 'de':
      return 'Im ausgewählten Vertragsumfang wurden keine verifizierten Vertragsnachweise für diese Anfrage gefunden. Bitte laden Sie den entsprechenden Vertrag hoch oder wählen Sie ihn aus.';
    case 'zh':
      return '在所选合同范围内未找到与该问题匹配的经核实合同条款证据。请上传或选择包含相关条款的合同。';
    case 'ja':
      return '選択された契約範囲内で、この質問に一致する検証済みの契約根拠（条項）が見つかりませんでした。関連する契約書をアップロードまたは選択してください。';
    case 'ta':
      return 'தேர்ந்தெடுக்கப்பட்ட ஒப்பந்த வரம்பில் இந்தக் கேள்விக்குப் பொருந்தும் சரிபார்க்கப்பட்ட ஒப்பந்த ஆதாரம் எதுவும் கிடைக்கவில்லை. தொடர்புடைய ஒப்பந்தத்தைப் பதிவேற்றவும் அல்லது தேர்ந்தெடுக்கவும்.';
    case 'kn':
      return 'ಆಯ್ಕೆಮಾಡಿದ ಒಪ್ಪಂದ ವ್ಯಾಪ್ತಿಯಲ್ಲಿ ಈ ಪ್ರಶ್ನೆಗೆ ಹೊಂದಿಕೆಯಾಗುವ ಪರಿಶೀಲಿಸಿದ ಒಪ್ಪಂದ ಸಾಕ್ಷ್ಯ (ಷರತ್ತುಗಳು) ಕಂಡುಬಂದಿಲ್ಲ. ದಯವಿಟ್ಟು ಸಂಬಂಧಿತ ಒಪ್ಪಂದವನ್ನು ಅಪ್‌ಲೋಡ್ ಮಾಡಿ ಅಥವಾ ಆಯ್ಕೆಮಾಡಿ.';
    case 'ml':
      return 'തിരഞ്ഞെടുത്ത കരാർ പരിധിയിൽ ഈ ചോദ്യത്തിന് അനുയോജ്യമായ സാധൂകരിച്ച കരാർ തെളിവുകൾ കണ്ടെത്താനായില്ല. ദയവായി ബന്ധപ്പെട്ട കരാർ അപ്‌ലോഡ് ചെയ്യുകയോ തിരഞ്ഞെടുക്കുകയോ ചെയ്യുക.';
    case 'bn':
      return 'নির্বাচিত চুক্তির পরিসরে এই প্রশ্নের জন্য কোনো যাচাইকৃত চুক্তি প্রমাণ (ধারা) পাওয়া যায়নি। অনুগ্রহ করে সংশ্লিষ্ট চুক্তিটি আপলোড বা নির্বাচন করুন।';
    case 'mr':
      return 'निवडलेल्या करार मर्यादेत या प्रश्नासाठी कोणताही पडताळलेला करार पुरावा (कलम) आढळला नाही. कृपया संबंधित करार अपलोड करा किंवा निवडा.';
    case 'pa':
      return 'ਚੁਣੇ ਗਏ ਇਕਰਾਰਨਾਮੇ ਦੇ ਦਾਇਰੇ ਵਿੱਚ ਇਸ ਸਵਾਲ ਲਈ ਕੋਈ ਤਸਦੀਕਸ਼ੁਦਾ ਇਕਰਾਰਨਾਮਾ ਸਬੂਤ (ਧਾਰਾ) ਨਹੀਂ ਮਿਲਿਆ। ਕਿਰਪਾ ਕਰਕੇ ਸੰਬੰਧਿਤ ਇਕਰਾਰਨਾਮਾ ਅੱਪਲੋਡ ਕਰੋ ਜਾਂ ਚੁਣੋ।';
    default:
      return 'No verified contract evidence was found for this question in your selected contract scope. Please upload or select a contract containing the relevant clauses before asking.';
  }
}

export function buildLocalizedOffTopicGuardMessage(
  lang: SupportedLanguageCode,
  contractLabel?: string | null
): string {
  const scopeNote = contractLabel ? ` (${contractLabel})` : '';
  switch (getLanguageDefinition(lang).code) {
    case 'te':
      return `నేను **ContractGuard AI Assistant** — మీ అప్‌లోడ్ చేసిన కాంట్రాక్టులు${scopeNote}, క్లాజులు, చట్టపరమైన రిస్క్‌లు, బాధ్యతలు మరియు చెల్లింపు నిబంధనలను విశ్లేషించడానికి మాత్రమే రూపొందించబడిన సహాయకుడిని. సాధారణ లేదా కాంట్రాక్ట్‌యేతర ప్రశ్నలకు నేను సమాధానం ఇవ్వలేను. దయచేసి మీ కాంట్రాక్ట్ రిస్క్‌లు, గడువులు, బాధ్యత పరిమితులు లేదా తప్పిపోయిన క్లాజుల గురించి అడగండి.`;
    case 'hi':
      return `मैं **ContractGuard AI Assistant** हूँ — केवल आपके अपलोड किए गए अनुबंधों${scopeNote}, खंडों, कानूनी जोखिमों, दायित्वों और भुगतान शर्तों का विश्लेषण करने के लिए समर्पित सहायक। मैं सामान्य या गैर-अनुबंध विषयों का उत्तर नहीं देता। कृपया अपने अनुबंध के जोखिमों, समय-सीमाओं, दायित्व सीमाओं या छूटे हुए खंडों के बारे में पूछें।`;
    case 'ar':
      return `أنا **مساعد ContractGuard AI** — مساعد متخصص حصريًا في تحليل العقود المرفوعة${scopeNote}، ومراجعة البنود، وتقييم المخاطر القانونية، والالتزامات، وشروط الدفع. لا أقدّم إجابات لموضوعات عامة خارج نطاق العقود. يرجى طرح سؤال حول بنود العقد أو المخاطر أو المواعيد النهائية أو الالتزامات.`;
    case 'es':
      return `Soy **ContractGuard AI Assistant**, un asistente especializado exclusivamente en análisis de contratos${scopeNote}, revisión de cláusulas, evaluación de riesgos legales, obligaciones y cumplimiento. No respondo preguntas de conocimiento general fuera del ámbito contractual. Por favor, pregunte sobre riesgos, plazos de pago, rescisión o cláusulas de sus contratos.`;
    case 'fr':
      return `Je suis **ContractGuard AI Assistant**, un assistant spécialisé exclusivement dans l'analyse de contrats${scopeNote}, l'examen des clauses, l'évaluation des risques juridiques et le suivi des obligations. Je ne réponds pas aux questions générales hors du domaine contractuel. Posez plutôt une question sur les risques, délais de paiement ou clauses de vos contrats.`;
    case 'de':
      return `Ich bin **ContractGuard AI Assistant**, ein ausschließlich auf Vertragsanalyse${scopeNote}, Klauselprüfung, rechtliche Risikobewertung und Vertragspflichten spezialisierter Assistent. Allgemeine oder vertragsfremde Fragen beantworte ich nicht. Bitte stellen Sie Fragen zu Risiken, Zahlungsfristen, Kündigung oder Klauseln Ihrer Verträge.`;
    case 'zh':
      return `我是 **ContractGuard AI Assistant**，专注于合同分析${scopeNote}、条款审查、法律风险评估、履约义务与合规核查，不提供与合同无关的通用问答。请针对您合同中的风险条款、付款期限、违约责任或缺失保护条款提问。`;
    case 'ja':
      return `私は **ContractGuard AI Assistant** です。アップロードされた契約書${scopeNote}の条項分析、法的リスク評価、義務・期限の確認に特化しており、契約分析に関係のない一般的な質問には回答しません。契約書のリスク、支払条件、解約通知、欠落条項についてご質問ください。`;
    case 'ta':
      return `நான் **ContractGuard AI Assistant** — உங்கள் ஒப்பந்தங்கள்${scopeNote}, பிரிவுகள், சட்ட அபாயங்கள் மற்றும் கடமைகளை ஆய்வு செய்ய மட்டுமே உருவாக்கப்பட்ட உதவியாளர். ஒப்பந்தங்களுக்கு அப்பாற்பட்ட பொதுக் கேள்விகளுக்கு நான் பதிலளிக்க மாட்டேன். உங்கள் ஒப்பந்தத்தின் அபாயங்கள், கட்டண விதிகள் அல்லது பிரிவுகள் பற்றி கேளுங்கள்.`;
    case 'kn':
      return `ನಾನು **ContractGuard AI Assistant** — ನಿಮ್ಮ ಒಪ್ಪಂದಗಳು${scopeNote}, ಷರತ್ತುಗಳು, ಕಾನೂನು ಅಪಾಯಗಳು ಮತ್ತು ಬಾಧ್ಯತೆಗಳನ್ನು ವಿಶ್ಲೇಷಿಸಲು ಮಾತ್ರ ಮೀಸಲಾಗಿರುವ ಸಹಾಯಕ. ಒಪ್ಪಂದಕ್ಕೆ ಸಂಬಂಧಿಸದ ಸಾಮಾನ್ಯ ಪ್ರಶ್ನೆಗಳಿಗೆ ನಾನು ಉತ್ತರಿಸುವುದಿಲ್ಲ. ದಯವಿಟ್ಟು ನಿಮ್ಮ ಒಪ್ಪಂದದ ಅಪಾಯಗಳು, ಪಾವತಿ ನಿಯಮಗಳು ಅಥವಾ ಷರತ್ತುಗಳ ಬಗ್ಗೆ ಕೇಳಿ.`;
    case 'ml':
      return `ഞാൻ **ContractGuard AI Assistant** ആണ് — നിങ്ങളുടെ കരാറുകൾ${scopeNote}, വ്യവസ്ഥകൾ, നിയമപരമായ അപകടസാധ്യതകൾ, ബാധ്യതകൾ എന്നിവ വിശകലനം ചെയ്യുന്നതിനായി മാത്രം തയ്യാറാക്കിയ അസിസ്റ്റന്റ്. കരാർ വിശകലനവുമായി ബന്ധമില്ലാത്ത പൊതുവായ ചോദ്യങ്ങൾക്ക് ഞാൻ മറുപടി നൽകില്ല. കരാറിലെ അപകടസാധ്യതകളെയോ വ്യവസ്ഥകളെയോ കുറിച്ച് ചോദിക്കുക.`;
    case 'bn':
      return `আমি **ContractGuard AI Assistant** — শুধুমাত্র আপনার আপলোড করা চুক্তি${scopeNote}, ধারা, আইনি ঝুঁকি এবং বাধ্যবাধকতা বিশ্লেষণের জন্য নিবেদিত সহকারী। চুক্তির বাইরের সাধারণ প্রশ্নের উত্তর আমি দিই না। অনুগ্রহ করে আপনার চুক্তির ঝুঁকি, পেমেন্টের শর্তাবলি বা ধারা সম্পর্কে জিজ্ঞাসা করুন।`;
    case 'mr':
      return `मी **ContractGuard AI Assistant** आहे — केवळ तुमच्या करारांचे${scopeNote}, कलमांचे, कायदेशीर जोखमींचे आणि जबाबदाऱ्यांचे विश्लेषण करण्यासाठी तयार केलेला सहाय्यक. मी करारांशी संबंधित नसलेल्या सामान्य प्रश्नांची उत्तरे देत नाही. कृपया तुमच्या करारातील जोखीम, पेमेंट अटी किंवा कलमांबद्दल विचारा.`;
    case 'pa':
      return `ਮੈਂ **ContractGuard AI Assistant** ਹਾਂ — ਸਿਰਫ਼ ਤੁਹਾਡੇ ਇਕਰਾਰਨਾਮਿਆਂ${scopeNote}, ਧਾਰਾਵਾਂ, ਕਾਨੂੰਨੀ ਜੋਖਮਾਂ ਅਤੇ ਜ਼ਿੰਮੇਵਾਰੀਆਂ ਦਾ ਵਿਸ਼ਲੇਸ਼ਣ ਕਰਨ ਲਈ ਸਮਰਪਿਤ ਸਹਾਇਕ। ਮੈਂ ਇਕਰਾਰਨਾਮੇ ਤੋਂ ਬਾਹਰ ਦੇ ਆਮ ਸਵਾਲਾਂ ਦੇ ਜਵਾਬ ਨਹੀਂ ਦਿੰਦਾ। ਕਿਰਪਾ ਕਰਕੇ ਆਪਣੇ ਇਕਰਾਰਨਾਮੇ ਦੇ ਜੋਖਮਾਂ, ਭੁਗਤਾਨ ਦੀਆਂ ਸ਼ਰਤਾਂ ਜਾਂ ਧਾਰਾਵਾਂ ਬਾਰੇ ਪੁੱਛੋ।`;
    default:
      return `I am **ContractGuard AI Assistant**, dedicated strictly to contract analysis${scopeNote}—reviewing clauses, identifying legal and financial risks, tracking obligations and deadlines, and verifying evidence across your agreements.\n\nI do not act as a general-purpose chatbot for non-contract topics. Please ask a question about your uploaded contract(s), such as:\n- *"What are the highest-severity risks and missing protections in this contract?"*\n- *"Summarize payment terms, renewal clauses, and termination notice periods."*\n- *"Check indemnification, liability caps, and data protection obligations."*`;
  }
}

export function buildLocalizedFallbackPrefix(
  lang: SupportedLanguageCode,
  contractLabel: string
): string {
  switch (lang) {
    case 'es':
      return `Cláusulas verificadas recuperadas de **${contractLabel}**:`;
    case 'fr':
      return `Clauses vérifiées extraites de **${contractLabel}** :`;
    case 'de':
      return `Verifizierte relevante Klauseln aus **${contractLabel}**:`;
    case 'ar':
      return `البنود الموثقة ذات الصلة المسترجعة من **${contractLabel}**:`;
    case 'zh':
      return `从 **${contractLabel}** 检索到的已核实相关条款：`;
    case 'ja':
      return `**${contractLabel}** から取得された検証済みの関連条項：`;
    case 'hi':
      return `**${contractLabel}** से प्राप्त सत्यापित प्रासंगिक अनुबंध खंड:`;
    case 'te':
      return `**${contractLabel}** నుండి సేకరించిన ధృవీకరించబడిన సంబంధిత నిబంధనలు:`;
    case 'ta':
      return `**${contractLabel}** இலிருந்து பெறப்பட்ட சரிபார்க்கப்பட்ட தொடர்புடைய பிரிவுகள்:`;
    case 'kn':
      return `**${contractLabel}** ನಿಂದ ಪಡೆದ ಪರಿಶೀಲಿಸಿದ ಸಂಬಂಧಿತ ಷರತ್ತುಗಳು:`;
    case 'ml':
      return `**${contractLabel}**-ൽ നിന്ന് ലഭിച്ച സാധൂകരിച്ച പ്രസക്തമായ വ്യവസ്ഥകൾ:`;
    case 'bn':
      return `**${contractLabel}** থেকে প্রাপ্ত যাচাইকৃত প্রাসঙ্গিক ধারা:`;
    case 'mr':
      return `**${contractLabel}** मधून मिळवलेली पडताळलेली संबंधित कलमे:`;
    case 'pa':
      return `**${contractLabel}** ਤੋਂ ਪ੍ਰਾਪਤ ਤਸਦੀਕਸ਼ੁਦਾ ਸੰਬੰਧਿਤ ਧਾਰਾਵਾਂ:`;
    default:
      return `Based on the verified retrieved clauses from **${contractLabel}**:`;
  }
}

export function buildLocalizedFollowUpSuggestions(
  hasEntities: boolean,
  lang: SupportedLanguageCode
): string[] {
  switch (lang) {
    case 'te':
      return [
        'ఈ ఒప్పందంలోని ముఖ్యమైన ప్రమాదాలు మరియు చెల్లింపు షరతులు ఏమిటి?',
        'తప్పిపోయిన క్లాజులు మరియు రద్దు నిబంధనలను వివరించండి.',
        'భాష మరియు వ్యాకరణ మెరుగుదల సూచనలు ఏవి?',
      ];
    case 'hi':
      return [
        'इस अनुबंध में मुख्य जोखिम और भुगतान की शर्तें क्या हैं?',
        'छूटे हुए खंड (Missing Clauses) और समाप्ति नियम समझाएं।',
        'इस दस्तावेज़ की मुख्य संस्थाएँ और तिथियाँ सूचीबद्ध करें।',
      ];
    case 'es':
      return [
        '¿Cuáles son los riesgos de mayor gravedad y las protecciones faltantes en este contrato?',
        'Resuma los plazos de pago, renovación y preaviso de rescisión.',
        'Explique cualquier frase ambigua o contradicción detectada.',
      ];
    case 'fr':
      return [
        'Quels sont les risques les plus élevés et les clauses manquantes dans ce contrat ?',
        'Résumez les délais de paiement, le renouvellement et le préavis de résiliation.',
        'Expliquez les ambiguïtés ou contradictions détectées.',
      ];
    case 'de':
      return [
        'Was sind die größten Risiken und fehlenden Schutzmechanismen in diesem Vertrag?',
        'Fassen Sie Zahlungsfristen, Verlängerungsbedingungen und Kündigungsfristen zusammen.',
        'Erklären Sie erkannte Mehrdeutigkeiten oder Widersprüche.',
      ];
    case 'ar':
      return [
        'ما هي أعلى المخاطر والبنود الوقائية المفقودة في هذا العقد؟',
        'لخّص مواعيد الدفع وشروط التجديد وفترات الإشعار بالإنهاء.',
        'اشرح أي عبارات غامضة أو تناقضات تم اكتشافها.',
      ];
    case 'zh':
      return [
        '该合同中最高风险点和缺失的保护条款有哪些？',
        '总结所有付款期限、自动续约及终止通知期。',
        '解释检测到的任何歧义表述或条款矛盾。',
      ];
    case 'ja':
      return [
        'この契約書における最重要リスクと欠落している保護条項は何ですか？',
        '支払期限、自動更新条件、および解約通知期間を要約してください。',
        '検出された曖昧な表現や矛盾点を説明してください。',
      ];
    case 'ta':
      return [
        'இந்த ஒப்பந்தத்தில் உள்ள மிக முக்கியமான அபாயங்கள் மற்றும் விடுபட்ட பாதுகாப்புகள் யாவை?',
        'கட்டணக் காலக்கெடு, புதுப்பித்தல் மற்றும் ரத்து அறிவிப்பு காலங்களைச் சுருக்கவும்.',
      ];
    case 'kn':
      return [
        'ಈ ಒಪ್ಪಂದದಲ್ಲಿರುವ ಅತಿ ದೊಡ್ಡ ಅಪಾಯಗಳು ಮತ್ತು ತಪ್ಪಿಹೋದ ರಕ್ಷಣೆಗಳು ಯಾವುವು?',
        'ಪಾವತಿ ಗಡುವುಗಳು, ನವೀಕರಣ ಮತ್ತು ಮುಕ್ತಾಯ ಸೂಚನಾ ಅವಧಿಗಳನ್ನು ಸಂಕ್ಷಿಪ್ತಗೊಳಿಸಿ.',
      ];
    case 'ml':
      return [
        'ഈ കരാറിലെ ഏറ്റവും ഉയർന്ന അപകടസാധ്യതകളും വിട്ടുപോയ സംരക്ഷണങ്ങളും എന്തെല്ലാം?',
        'പേയ്‌മെന്റ് സമയപരിധി, പുതുക്കൽ, അവസാനിപ്പിക്കൽ വ്യവസ്ഥകൾ സംഗ്രഹിക്കുക.',
      ];
    case 'bn':
      return [
        'এই চুক্তিতে সর্বোচ্চ ঝুঁকি এবং অনুপস্থিত সুরক্ষা ধারাগুলো কী কী?',
        'পেমেন্টের সময়সীমা, নবায়ন ও বাতিলের নোটিশ সময়কাল সংক্ষেপে বলুন।',
      ];
    case 'mr':
      return [
        'या करारातील सर्वाधिक गंभीर जोखीम आणि गहाळ संरक्षण कलमे कोणती आहेत?',
        'पेमेंट मुदती, नूतनीकरण अटी आणि करार समाप्ती सूचना कालावधीचा सारांश द्या.',
      ];
    case 'pa':
      return [
        'ਇਸ ਇਕਰਾਰਨਾਮੇ ਵਿੱਚ ਸਭ ਤੋਂ ਵੱਧ ਜੋਖਮ ਅਤੇ ਗੁੰਮ ਸੁਰੱਖਿਆ ਧਾਰਾਵਾਂ ਕੀ ਹਨ?',
        'ਭੁਗਤਾਨ ਦੀਆਂ ਮਿਆਦਾਂ, ਨਵੀਨੀਕਰਨ ਅਤੇ ਸਮਾਪਤੀ ਨੋਟਿਸ ਦੀਆਂ ਸ਼ਰਤਾਂ ਦਾ ਸਾਰ ਦਿਓ।',
      ];
    default: {
      const base = [
        'What are the highest-severity risks and missing protections in this contract?',
        'Summarize all payment deadlines, renewal terms, and termination notice periods.',
        'Explain any ambiguous phrases, contradictions, or drafting errors detected.',
      ];
      if (hasEntities) {
        base.push('List the extracted parties, dates, monetary values, and governing jurisdiction.');
      }
      return base.slice(0, 4);
    }
  }
}
