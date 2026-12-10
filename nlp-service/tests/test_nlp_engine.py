from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_endpoint():
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert len(data["supportedLanguages"]) >= 15


def test_english_spelling_grammar_ner_and_contradiction():
    contract = """
    OFFICE EQUIPMENT SUPPLY AGREEMENT
    Agreement Date: 1 December 2026
    Buyer: Brightline Technologies Private Limited, Hyderabad, Telangana, India.
    Supplier: Metro Office Solutions, Bengaluru, Karnataka, India.

    1. PAYMENT TERMS
    The Buyer shall make payment within 15 days after receiving the products.
    This agreemnt covers standard office supplies. The Supplier agree to deliver on time.

    2. PAYMENT SCHEDULE
    All invoices are due for payment within 45 days of invoice submission, and liability shall remain unlimited liability.
    """
    res = client.post("/nlp/analyze", json={"text": contract, "title": "Supply Agreement"})
    assert res.status_code == 200
    data = res.json()
    assert data["engine"] == "python_fastapi_nlp"
    assert data["languageDetection"]["primaryLanguage"] == "en"
    assert any(s["token"].lower() == "agreemnt" and s["suggestion"] == "agreement" for s in data["spellingIssues"])
    # Defined / party proper nouns should NOT be falsely flagged as spelling errors
    assert not any(s["token"].lower() in ("brightline", "hyderabad", "bengaluru") for s in data["spellingIssues"])
    assert any(g["category"] == "SUBJECT_VERB_AGREEMENT" for g in data["grammarIssues"])
    assert any(e["entityType"] == "ORGANIZATION" for e in data["entities"])
    assert any(e["entityType"] == "DATE" for e in data["entities"])
    assert len(data["semantic"]["contradictions"]) >= 1


def test_multilingual_telugu_hindi_arabic_and_spanish():
    telugu = "అద్దె ఒప్పందం\n1. అద్దె చెల్లింపు: అద్దెదారు ప్రతి నెల 5వ తేదీలోపు రూ. 15,000 చెల్లించవలెను. భూస్వామి హక్కులు రక్షించబడతాయి."
    res_te = client.post("/nlp/analyze", json={"text": telugu})
    assert res_te.status_code == 200
    te_data = res_te.json()
    assert te_data["languageDetection"]["primaryLanguage"] == "te"
    assert te_data["languageDetection"]["direction"] == "ltr"
    assert "Structural" in te_data["readability"]["metricName"]
    assert len(te_data["limitations"]) >= 1

    arabic = "اتفاقية سرية\nالمادة 1: يلتزم الطرفان بالحفاظ على سرية المعلومات لمدة خمس سنوات."
    res_ar = client.post("/nlp/detect-language", json={"text": arabic})
    assert res_ar.status_code == 200
    assert res_ar.json()["primaryLanguage"] == "ar"
    assert res_ar.json()["direction"] == "rtl"

    hindi = "सेवा अनुबंध\nधारा 1: आपूर्तिकर्ता समय पर सेवाएं प्रदान करने के लिए सहमत है। भुगतान 30 दिन के भीतर किया जाएगा।"
    res_hi = client.post("/nlp/detect-language", json={"text": hindi})
    assert res_hi.status_code == 200
    assert res_hi.json()["primaryLanguage"] == "hi"
