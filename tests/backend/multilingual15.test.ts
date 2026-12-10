import bcrypt from 'bcryptjs';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createExpressApp } from '../../backend/src/app.ts';
import { db } from '../../backend/src/db/store.ts';
import { signAuthToken } from '../../backend/src/security/authMiddleware.ts';
import {
  buildLocalizedFallbackPrefix,
  buildLocalizedFollowUpSuggestions,
  buildLocalizedMissingEvidenceMessage,
  detectCrossLingualConcepts,
} from '../../backend/src/services/crossLingualConcepts.ts';
import {
  classifyClauseCategories16,
  detectLanguageDeterministicDetailed,
  runContextualLegalNlp,
} from '../../backend/src/services/legalNlpEngine.ts';
import { SUPPORTED_LANGUAGES } from '../../shared/languages.ts';
import { SupportedLanguageCode } from '../../shared/types.ts';

const SAMPLE_CONTRACTS_15: Record<SupportedLanguageCode, string> = {
  en: 'MASTER SERVICES AGREEMENT. Section 1. The Supplier shall pay USD 25,000 within 30 days and maintain confidentiality of proprietary information.',
  es: 'CONTRATO DE SERVICIOS. Cláusula 1. El proveedor deberá pagar EUR 10,000 en 30 días y mantener la confidencialidad del acuerdo entre las partes.',
  fr: 'CONTRAT DE PRESTATION DE SERVICES. Article 1. Le prestataire devra respecter la confidentialité et payer EUR 15,000 dans un délai de 30 jours.',
  de: 'DIENSTLEISTUNGSVERTRAG. Abschnitt 1. Der Auftragnehmer muss EUR 20,000 innerhalb von 30 Tagen zahlen und eine Haftungsbegrenzung vereinbaren.',
  ar: 'اتفاقية تقديم الخدمات. المادة 1. يجب على المورد الحفاظ على السرية وسداد مبلغ د.إ 50,000 خلال 30 يوم وتحديد سقف المسؤولية.',
  zh: '主服务协议。第1条 供应商必须在 30 天内支付 CNY 50,000，并严格遵守保密和责任上限条款。',
  ja: '業務委託基本契約書。第1条 受託者は 30 日以内に JPY 100,000 を支払い、秘密保持および責任制限条項を遵守しなければならない。',
  hi: 'मुख्य सेवा अनुबंध। धारा 1. प्रदाता को 30 दिन के भीतर INR 50,000 का भुगतान करना होगा और गोपनीयता तथा दायित्व सीमा का पालन करना होगा।',
  te: 'సేవా ఒప్పందం. సెక్షన్ 1. సరఫరాదారు 30 రోజులు లోపు INR 50,000 చెల్లించాలి మరియు గోప్యత అలాగే బాధ్యత పరిమితి నిబంధనలను పాటించాలి.',
  ta: 'சேவை ஒப்பந்தம். பிரிவு 1. சப்ளையர் 30 நாட்கள் உள்ளாக INR 40,000 செலுத்த வேண்டும் மற்றும் இரகசியத்தன்மை மற்றும் பொறுப்பு வரம்பை பின்பற்ற வேண்டும்.',
  kn: 'ಸೇವಾ ಒಪ್ಪಂದ. ವಿಭಾಗ 1. ಪೂರೈಕೆದಾರರು 30 ದಿನಗಳು ಒಳಗೆ INR 35,000 ಪಾವತಿಸಬೇಕು ಮತ್ತು ಗೌಪ್ಯತೆ ಹಾಗೂ ಹೊಣೆಗಾರಿಕೆ ಮಿತಿಯನ್ನು ಪಾಲಿಸಬೇಕು.',
  ml: 'സേവന കരാർ. വകുപ്പ് 1. വിതരണക്കാരൻ 30 ദിവസങ്ങൾക്കുള്ളിൽ INR 45,000 നൽകണം കൂടാതെ രഹസ്യസ്വഭാവവും ബാധ്യതാ പരിധിയും പാലിക്കണം.',
  bn: 'পরিষেবা চুক্তি। ধারা ১। সরবরাহকারীকে 30 দিন এর মধ্যে INR 25,000 পরিশোধ করতে হবে এবং গোপনীয়তা ও দায়ের সীমা মেনে চলতে হবে।',
  mr: 'मुख्य सेवा करार. कलम 1. पुरवठादाराने 30 दिवस मध्ये INR 30,000 भरणे आवश्यक आहे आणि गोपनीयता व दायित्व मर्यादा पाळली पाहिजे.',
  pa: 'ਸੇਵਾ ਇਕਰਾਰਨਾਮਾ। ਧਾਰਾ 1. ਸਪਲਾਇਰ ਨੂੰ 30 ਦਿਨ ਦੇ ਅੰਦਰ INR 30,000 ਦਾ ਭੁਗਤਾਨ ਕਰਨਾ ਲਾਜ਼ਮੀ ਹੈ ਅਤੇ ਗੁਪਤਤਾ ਅਤੇ ਦੇਣਦਾਰੀ ਸੀਮਾ ਦੀ ਪਾਲਣਾ ਕਰਨੀ ਹੋਵੇਗੀ।',
};

async function createTestUser(email: string, role: 'STANDARD_USER' | 'ORG_ADMIN' = 'STANDARD_USER') {
  const passwordHash = await bcrypt.hash('StrongPass123!', 10);
  const user = await db.insert('users', {
    name: email.split('@')[0],
    email,
    passwordHash,
    role,
    organizationId: 'org-test',
    organizationName: 'Test Org',
    status: 'ACTIVE',
    themePreference: 'dark',
    uiLanguage: 'en',
    contractAnalysisLanguage: 'auto',
    assistantResponseLanguage: 'auto',
    notificationsEnabled: true,
    defaultRoutingPolicy: 'balanced',
    defaultAiMode: 'auto',
    monthlyBudgetUsd: 50,
  });
  return { user, token: signAuthToken(user) };
}

describe('15-Language Document Intelligence, Cross-Lingual RAG & Hardening', () => {
  const app = createExpressApp();

  beforeEach(() => {
    db.resetForTest();
  });

  it('detects all 15 supported contract languages with script, RTL direction, and contextual NLP extraction', () => {
    expect(SUPPORTED_LANGUAGES).toHaveLength(15);

    for (const def of SUPPORTED_LANGUAGES) {
      const text = SAMPLE_CONTRACTS_15[def.code];
      const detected = detectLanguageDeterministicDetailed(text);
      expect(detected.primaryLanguage, `Language detection mismatch for ${def.code}`).toBe(def.code);
      expect(detected.direction).toBe(def.code === 'ar' ? 'rtl' : 'ltr');

      const nlp = runContextualLegalNlp({
        text,
        title: `Contract-${def.code}.txt`,
        analysisLanguage: def.code,
      });
      expect(nlp.languageDetection.primaryLanguage).toBe(def.code);
      expect(nlp.clauses.length).toBeGreaterThanOrEqual(1);
      expect(nlp.entities.some((e) => e.entityType === 'MONETARY_AMOUNT' || e.entityType === 'DURATION')).toBe(
        true
      );
      expect(nlp.readability.languageCode).toBe(def.code);

      expect(buildLocalizedMissingEvidenceMessage(def.code).length).toBeGreaterThan(10);
      expect(buildLocalizedFallbackPrefix(def.code, 'Sample Contract').length).toBeGreaterThan(10);
      expect(buildLocalizedFollowUpSuggestions(true, def.code).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('detects mixed-language segments and matches cross-lingual legal concepts across scripts', () => {
    const bilingual = [
      'Section 1. Confidentiality\nEach party shall keep all proprietary data strictly confidential.',
      'Sección 2. Pago\nEl cliente deberá pagar EUR 12,000 en un plazo de 30 días tras la factura.',
    ].join('\n\n');

    const detected = detectLanguageDeterministicDetailed(bilingual);
    expect(detected.isMixedLanguage).toBe(true);
    expect(detected.segmentBreakdown.length).toBeGreaterThanOrEqual(2);

    expect(detectCrossLingualConcepts('Die Haftungsbegrenzung gilt für alle Schäden.').conceptIds).toContain(
      'LIABILITY_CAP'
    );
    expect(detectCrossLingualConcepts('يجب الحفاظ على السرية وعدم الإفصاح.').conceptIds).toContain(
      'CONFIDENTIALITY'
    );
    expect(detectCrossLingualConcepts('బాధ్యత పరిమితి వర్తిస్తుంది.').conceptIds).toContain('LIABILITY_CAP');

    const germanCats = classifyClauseCategories16('Die Haftungsbegrenzung beträgt maximal EUR 50,000.');
    expect(germanCats.some((c) => c.category === 'Limitation of Liability')).toBe(true);
  });

  it('exposes /api/health, /api/health/live, /api/health/ready and X-Request-Id header correlation', async () => {
    const customId = 'req-trace-abc-12345';
    const liveRes = await request(app).get('/api/health/live').set('X-Request-Id', customId);
    expect(liveRes.status).toBe(200);
    expect(liveRes.body.live).toBe(true);
    expect(liveRes.headers['x-request-id']).toBe(customId);

    const readyRes = await request(app).get('/api/health/ready');
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.ready).toBe(true);
    expect(typeof readyRes.headers['x-request-id']).toBe('string');
    expect(readyRes.headers['x-request-id'].length).toBeGreaterThan(10);

    const healthRes = await request(app).get('/api/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe('ok');
  });

  it('supports manual language override PATCH /api/contracts/:id/language and cross-language POST /api/contracts/:id/semantic-search with RBAC isolation', async () => {
    const owner = await createTestUser('owner15@contractguard.test', 'STANDARD_USER');
    const outsider = await createTestUser('outsider15@contractguard.test', 'STANDARD_USER');

    const uploadRes = await request(app)
      .post('/api/documents/text')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        title: 'German Vendor MSA',
        category: 'MSA',
        text: [
          '1. Vertraulichkeit\nDie Parteien behandeln alle Informationen vertraulich.',
          '2. Haftungsbegrenzung\nDie gesamte Haftungsbegrenzung darf EUR 50,000 nicht überschreiten.',
          '3. Kündigung\nDie Kündigungsfrist beträgt 30 Tage zum Monatsende.',
        ].join('\n\n'),
      });
    expect(uploadRes.status).toBe(201);
    const contractId = uploadRes.body.document.id;
    expect(uploadRes.body.document.primaryLanguage).toBe('de');

    // Cross-user isolation must reject outsider
    const outsiderLang = await request(app)
      .patch(`/api/contracts/${contractId}/language`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ primaryLanguage: 'en' });
    expect(outsiderLang.status).toBe(403);

    // Invalid language code must return 400
    const badLang = await request(app)
      .patch(`/api/contracts/${contractId}/language`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ primaryLanguage: 'zz-invalid' });
    expect(badLang.status).toBe(400);

    // Owner overrides language cleanly
    const overrideRes = await request(app)
      .patch(`/api/contracts/${contractId}/language`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ primaryLanguage: 'de' });
    expect(overrideRes.status).toBe(200);
    expect(overrideRes.body.contract.primaryLanguage).toBe('de');
    expect(overrideRes.body.nlpAnalysis).toBeTruthy();

    // English semantic search finds German Haftungsbegrenzung chunk
    const searchRes = await request(app)
      .post(`/api/contracts/${contractId}/semantic-search`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ query: 'limitation of liability', topK: 5 });
    expect(searchRes.status).toBe(200);
    expect(Array.isArray(searchRes.body.matches)).toBe(true);
    expect(searchRes.body.matches.length).toBeGreaterThanOrEqual(1);
    expect(searchRes.body.matches[0].quote).toContain('Haftungsbegrenzung');

    // Outsider cannot run semantic search on owner contract
    const outsiderSearch = await request(app)
      .post(`/api/contracts/${contractId}/semantic-search`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ query: 'liability' });
    expect(outsiderSearch.status).toBe(403);
  });
});
