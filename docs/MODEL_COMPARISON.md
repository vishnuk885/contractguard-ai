# Model Registry & Comparison (`server/ai/registry/ModelRegistry.ts`)

| Provider | Model ID | Context Window | Privacy | Pricing Known |
| :--- | :--- | ---: | :--- | :--- |
| Google Gemini | `gemini-4-hydrogen` | 1,000,000 | Cloud API | Yes ($0.15 / $0.60 per 1M) |
| Google Gemini | `gemini-3.1-flash-lite` | 1,000,000 | Cloud API | Yes ($0.075 / $0.30 per 1M) |
| Groq | `llama-3.3-70b-versatile` | 128,000 | Cloud API | Yes ($0.59 / $0.79 per 1M) |
| OpenRouter | Configured `OPENROUTER_MODEL` | 128,000 | Cloud API | Unknown (depends on routed model) |
| Ollama | Configured `OLLAMA_MODEL` | 128,000 | Self-Hosted Local | $0 (local compute) |

Cross-provider comparison is executed live via `POST /api/models/compare`.
