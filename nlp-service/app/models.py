from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class AnalyzeRequest(BaseModel):
    text: str = Field(..., min_length=1)
    title: Optional[str] = "Contract Document"
    document_type: Optional[str] = "Other"
    analysis_language: Optional[str] = "auto"
    existing_entities: Optional[List[Dict[str, Any]]] = None


class DetectLanguageRequest(BaseModel):
    text: str = Field(..., min_length=1)


class ReadabilityRequest(BaseModel):
    text: str = Field(..., min_length=1)
    language_code: Optional[str] = "auto"


class EntitiesRequest(BaseModel):
    text: str = Field(..., min_length=1)
    language_code: Optional[str] = "auto"


class SegmentLanguageInfo(BaseModel):
    segmentIndex: int
    heading: str
    languageCode: str
    languageName: str
    script: str
    direction: str
    confidence: float
    excerpt: str


class LanguageDetectionResult(BaseModel):
    primaryLanguage: str
    primaryLanguageName: str
    script: str
    direction: str
    confidence: float
    isMixedLanguage: bool
    secondaryLanguages: List[Dict[str, Any]]
    segmentBreakdown: List[SegmentLanguageInfo]
    capabilitiesNote: Optional[str] = None
