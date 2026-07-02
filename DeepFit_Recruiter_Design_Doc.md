# DeepFit Recruiter
### Context-Aware Talent Scoring and Shortlisting Engine

> A Proof of Concept for a next-generation predictive ranking engine that moves talent acquisition beyond keyword filters toward deep contextual understanding of jobs, candidates, and behavior.

---

## 1. Problem Statement

Recruiters today sit on top of "oceans of profiles" but are still largely served by first-generation ATS technology: tokenized keyword matching against a job description. This approach is fast but structurally blind in three ways:

1. **Vocabulary mismatch** — a candidate who "led a cross-functional team of 12 engineers through a nine-month launch" is functionally a project manager, but a keyword filter looking for the literal phrase "project management" will drop them. Semantic screening is specifically built to close this gap by matching meaning rather than tokens.
2. **No behavioral signal** — traditional filters look only at the static resume: what a candidate *claims*. They ignore what a candidate *does* — application recency, responsiveness, engagement patterns, career trajectory velocity — all of which are established predictors of intent and drop-off risk in modern talent-engagement research.
3. **No explainability or governance** — as AI increasingly acts as a "gatekeeper" in hiring pipelines, black-box scores are both a poor recruiting experience and, increasingly, a legal liability (see §8).

**DeepFit Recruiter** is designed as a PoC answer to all three: a multi-stage, explainable ranking pipeline that fuses semantic job-candidate fit, structured career metadata, and behavioral/activity signals into a single transparent, auditable shortlist.

---

## 2. Research Landscape — What "State of the Art" Looks Like in 2026

A scan of current industry and academic practice surfaced a consistent architectural consensus, which DeepFit Recruiter adopts and adapts:

- **Two-layer screening has become standard.** A classic ATS/parsing layer (structured field extraction, hard-filter knockouts like work authorization or minimum years) sits underneath a newer LLM/embedding layer that reads resumes semantically and produces a fit narrative, not just a score. DeepFit Recruiter mirrors this by separating hard-constraint filtering from soft, learned ranking.
- **Bi-encoder retrieval + cross-encoder reranking is the dominant two-stage IR pattern.** Bi-encoders (dual encoders) embed the job description and each candidate profile independently into fixed vectors and compare them via cosine similarity — this is cheap and scales to hundreds of thousands of candidates but cannot model fine-grained interactions between query and document tokens (e.g., it may miss that "$500/night" contradicts "cheap"). Cross-encoders jointly encode the (job, candidate) pair through full self-attention, which is far more discriminative but computationally expensive — so it is only run on the top-K survivors of the first stage. This cascade (cheap recall → expensive precision) is exactly the shape of DeepFit Recruiter's core ranking stage.
- **Semantic relevance ≠ the whole picture.** Even the most advanced 2026 systems (e.g., Eightfold, Beamery, Phenom, SeekOut) still weight structured signals — recency, title progression, verified credentials, skill-graph proximity — alongside embedding similarity, and explicitly flag that keyword coverage still matters as a complementary signal, not a replacement for semantic scoring. This motivates DeepFit Recruiter's **hybrid retrieval** (BM25/keyword + dense embedding) rather than embeddings alone.
- **Behavioral/activity signal engines already exist as a distinct discipline** in adjacent CRM/marketing-style "engagement scoring" systems (e.g., 0–100 engagement scores predicting drop-off risk from dozens of interaction data points). DeepFit Recruiter borrows this pattern and applies it to the *candidate-quality* side, not just candidate *engagement*: signals like application recency, activity frequency, response latency, and role-seeking velocity become a distinct signal channel in the final score, fused rather than concatenated into the text embedding.
- **Explainability is now a procurement requirement, not a nice-to-have.** Vendors are increasingly expected to show *why* a candidate ranked where they did, tied to explicit criteria rather than an opaque score. DeepFit Recruiter treats an explanation string as a first-class output field, not an afterthought.

---

## 3. System Architecture

```
                         ┌────────────────────────────────────────────┐
                         │              JOB DESCRIPTION                │
                         │   (raw text: title, must-haves, nice-to-    │
                         │    haves, seniority, location, comp band)   │
                         └───────────────────┬──────────────────────┘
                                              │
                                   ┌──────────▼──────────┐
                                   │  JD UNDERSTANDING    │
                                   │  LLM-based parser:   │
                                   │  • hard constraints   │
                                   │  • soft competencies  │
                                   │  • implied skill graph│
                                   │  • seniority estimate │
                                   └──────────┬──────────┘
                                              │
   ┌───────────────────────────────────────────────────────────────────┐
   │                        CANDIDATE POOL (raw)                        │
   │   profile attributes │ career metadata │ activity/behavior logs    │
   └───────────────────────────────┬───────────────────────────────────┘
                                    │
                         ┌──────────▼──────────┐
                         │  FEATURE PIPELINE     │
                         │  • normalize titles    │
                         │  • parse tenure/gaps   │
                         │  • skill extraction    │
                         │  • behavioral features │
                         └──────────┬──────────┘
                                    │
              ┌─────────────────────┼─────────────────────┐
              │                     │                     │
     ┌────────▼────────┐  ┌─────────▼─────────┐  ┌─────────▼─────────┐
     │  HARD FILTERS     │  │  STAGE 1: RECALL    │  │  BEHAVIORAL SCORE  │
     │  (must-have gates: │  │  Hybrid retrieval:   │  │  recency, activity │
     │  auth, location,   │  │  BM25 + bi-encoder   │  │  frequency, resp.  │
     │  min. experience)  │  │  dense embeddings     │  │  latency, momentum │
     └────────┬────────┘  └─────────┬─────────┘  └─────────┬─────────┘
              │            top-K (e.g. 200)                │
              └─────────────────────┼─────────────────────┘
                                    │
                         ┌──────────▼──────────┐
                         │  STAGE 2: PRECISION    │
                         │  Cross-encoder reranker│
                         │  (JD, candidate) pairs │
                         │  jointly attended       │
                         └──────────┬──────────┘
                                    │
                         ┌──────────▼──────────┐
                         │  SIGNAL FUSION LAYER  │
                         │  weighted blend:       │
                         │  semantic + structured │
                         │  + behavioral          │
                         └──────────┬──────────┘
                                    │
                         ┌──────────▼──────────┐
                         │  EXPLAINABILITY LAYER │
                         │  LLM-generated fit     │
                         │  rationale + evidence  │
                         │  spans + missing-skill │
                         │  gaps                  │
                         └──────────┬──────────┘
                                    │
                         ┌──────────▼──────────┐
                         │   RANKED SHORTLIST    │
                         │   (predefined format)  │
                         └────────────────────┘
```

### Stage-by-stage rationale

| Stage | Purpose | Why not skip it |
|---|---|---|
| JD Understanding | Converts a messy, nuanced JD into structured hard constraints + soft competencies + an implied skill graph (e.g., "owns the roadmap" → implies stakeholder management, prioritization) | Without this, downstream stages have nothing but raw text to match against, forcing brittle string comparisons |
| Hard Filters | Deterministic gates (visa/auth, location/remote policy, licensure, minimum years) | Keeps the funnel legally and operationally sane before any learned model touches it — also required for LL144-style auditability |
| Stage 1 Recall (hybrid retrieval) | Cast a wide net cheaply across the whole candidate pool | Bi-encoders/BM25 scale to 100K+ candidates in milliseconds; cross-encoders do not |
| Stage 2 Precision (cross-encoder rerank) | Jointly attend over (JD, candidate) to catch nuanced fit/mismatch that vector similarity alone misses | This is where "hidden gems" — candidates using different vocabulary for the same competency — get promoted, and superficially keyword-matched but substantively weak candidates get demoted |
| Behavioral Score | Quantifies intent, momentum, and reliability from activity metadata | Two candidates with identical skills can have very different likelihood of engaging/accepting; this is the "signal integration" the brief explicitly asks for |
| Signal Fusion | Combines semantic fit, structured/career fit, and behavioral score into one calibrated final score | Prevents any single channel (e.g., embedding similarity) from silently dominating the ranking |
| Explainability | Generates a short rationale + cites which JD requirements were matched/missed | Required both for recruiter trust and for compliance with emerging AEDT transparency rules |

---

## 4. Data Model

### 4.1 Job Description (input)
```json
{
  "job_id": "JD-1042",
  "title": "Senior Backend Engineer",
  "raw_description": "...",
  "must_have_skills": ["Python", "distributed systems", "AWS"],
  "nice_to_have_skills": ["Kafka", "Kubernetes"],
  "min_experience_years": 5,
  "seniority": "Senior",
  "location": "Bengaluru, IN",
  "remote_policy": "Hybrid",
  "comp_band": [2200000, 3200000]
}
```

### 4.2 Candidate Profile (input) — three signal families
```json
{
  "candidate_id": "C-88231",
  "profile_attributes": {
    "current_title": "Backend Engineer II",
    "skills": ["Python", "Go", "AWS", "PostgreSQL"],
    "education": [{"degree": "B.Tech CSE", "institute": "...", "year": 2018}],
    "certifications": ["AWS Solutions Architect"],
    "location": "Bengaluru, IN"
  },
  "career_metadata": {
    "total_experience_years": 6.5,
    "work_history": [
      {"company": "...", "title": "...", "start": "2021-03", "end": null, "tenure_months": 40}
    ],
    "avg_tenure_months": 30,
    "title_progression_score": 0.72,
    "employment_gaps_months": 2
  },
  "activity_signals": {
    "last_active_date": "2026-06-28",
    "applications_last_90d": 3,
    "profile_updated_recently": true,
    "avg_response_latency_hours": 6.2,
    "open_to_work": true,
    "engagement_score": 0.81
  }
}
```

### 4.3 Ranked Output (predefined submission format)
```json
{
  "job_id": "JD-1042",
  "generated_at": "2026-07-02T10:00:00Z",
  "shortlist": [
    {
      "rank": 1,
      "candidate_id": "C-88231",
      "final_score": 0.912,
      "score_breakdown": {
        "semantic_fit": 0.88,
        "structured_fit": 0.94,
        "behavioral_fit": 0.85
      },
      "matched_requirements": ["Python", "AWS", "distributed systems (inferred from microservices migration project)"],
      "missing_requirements": ["Kafka"],
      "rationale": "Strong architectural alignment with the role's distributed-systems mandate; recent activity and high engagement score suggest high responsiveness."
    }
  ]
}
```
A CSV mirror (`candidate_id, job_id, rank, final_score, semantic_fit, structured_fit, behavioral_fit, rationale`) is generated alongside the JSON for direct ATS import.

---

## 5. Scoring Methodology

**Stage 1 — Recall.** Hybrid score per candidate:

```
recall_score = α · cosine(E_JD, E_candidate) + (1-α) · BM25(JD_terms, candidate_terms)
```
Top-K (e.g., K=200 or 10× the requested shortlist size) candidates advance.

**Stage 2 — Precision.** Cross-encoder produces a calibrated relevance probability:
```
semantic_fit = CrossEncoder([CLS] JD_text [SEP] candidate_text [SEP])
```

**Structured fit** — deterministic, auditable formula over career metadata:
```
structured_fit = w1·skill_overlap + w2·experience_match + w3·title_progression
                + w4·education_match + w5·recency_of_relevant_experience
```

**Behavioral fit** — normalized composite of activity signals:
```
behavioral_fit = v1·recency_decay(last_active_date)
               + v2·engagement_score
               + v3·responsiveness
               + v4·application_momentum
```

**Final fused score** (weights configurable per role/org, defaults below):
```
final_score = 0.5 · semantic_fit + 0.35 · structured_fit + 0.15 · behavioral_fit
```
Weights are exposed as a config file, not hardcoded — different roles (e.g., high-volume vs. executive search) reasonably want different emphasis on behavioral vs. semantic signal.

---

## 6. Recommended Technical Stack

| Component | Recommendation | Notes |
|---|---|---|
| JD/Resume parsing | LLM-based structured extraction (function calling / JSON mode) | Handles nuance far better than regex/rule-based parsers |
| Dense embeddings | Open MTEB-leaderboard bi-encoder (e.g., BGE / E5 / GTE family) or a hosted embedding API | Swappable behind an interface for benchmarking |
| Keyword recall | BM25 (Elasticsearch/OpenSearch or `rank_bm25` for PoC scale) | Cheap complementary signal to catch exact-term matches embeddings can miss |
| Vector store | FAISS (in-process, PoC-scale) or Qdrant/Weaviate (service-scale) | FAISS is sufficient and dependency-light for a hackathon PoC |
| Reranker | Cross-encoder (e.g., BGE-Reranker / MiniLM cross-encoder) via `sentence-transformers` | Only invoked on the Stage-1 shortlist, keeping latency bounded |
| Explainability | LLM call constrained to cite only fields present in the structured profile | Avoids hallucinated rationale; ties every claim to a data field |
| Orchestration | Python service (FastAPI) with a config-driven weight file | Keeps the scoring formula auditable and non-black-box |
| Storage | Any relational or document store for candidate/job records | Not the differentiator for this PoC — kept simple |

---

## 7. Explainability & Responsible-AI Guardrails

AI-driven hiring tools are increasingly classified as regulated "automated employment decision tools" (AEDTs). Design choices made accordingly:

- **No opaque single score.** Every ranked candidate ships with a `score_breakdown` and a plain-language `rationale` tied to explicit matched/missing requirements — this is the transparency posture regulators and enterprise buyers already expect from vendors in 2026.
- **Bias-audit-ready by construction.** Because structured_fit and behavioral_fit are deterministic formulas over explicit fields (not opaque embeddings), a downstream fairness audit can compute selection-rate ratios (e.g., the EEOC four-fifths rule referenced in NYC Local Law 144 guidance) by demographic group without needing to reverse-engineer a black box. Protected-class attributes are explicitly excluded from all model inputs.
- **Human-in-the-loop by design.** DeepFit Recruiter produces a ranked *shortlist for recruiter review*, not an autonomous accept/reject decision — consistent with how frontier vendors position "AI screens, your team decides."
- **Config-visible weighting.** Because the fusion weights (§5) live in a reviewable config rather than a trained black-box combiner, they can be included directly in bias-audit and EU AI Act technical-documentation packages.
- **Out of scope for this PoC, flagged for production:** a full annual third-party bias audit (NYC LL144), an EU AI Act conformity assessment, and Colorado SB 24-205/26-189-style deployer impact assessments — all real obligations once such a system moves from PoC to production hiring decisions.

---

## 8. Evaluation Plan

| Metric | What it measures | Applies to |
|---|---|---|
| nDCG@K | Ranking quality against a graded relevance ground truth | Overall shortlist quality |
| Precision@K / Recall@K | How many of the top-K are actually good fits / how many good fits were found | Shortlist reviewer workload vs. coverage tradeoff |
| MRR | How high the first strong match appears | Time-to-first-good-candidate |
| Selection-rate parity ratio | Selection rate for group A ÷ group B across the shortlist | Bias/fairness check (four-fifths rule) |
| Latency (p50/p95) | Stage 1 recall time, Stage 2 rerank time, end-to-end | Production readiness |

---

## 9. Suggested Repository Structure

```
deepfit-recruiter/
├── README.md                     ← this document
├── config/
│   └── scoring_weights.yaml
├── src/
│   ├── ingestion/                ← JD + candidate parsing
│   ├── retrieval/                ← BM25 + bi-encoder recall
│   ├── reranking/                ← cross-encoder stage
│   ├── scoring/                  ← structured & behavioral fit formulas
│   ├── fusion/                   ← weighted final score
│   ├── explainability/           ← rationale generation
│   └── api/                      ← FastAPI service
├── data/
│   └── sample_challenge_dataset/
├── outputs/
│   └── ranked_shortlist.json     ← predefined-format submission output
├── notebooks/
│   └── evaluation.ipynb
├── tests/
└── requirements.txt
```

---

## 10. Roadmap Beyond the PoC

1. Learning-to-rank fine-tuning of the fusion weights on historical hire/no-hire outcomes (pairwise/listwise loss), replacing the hand-set defaults in §5.
2. Skill-graph / ontology layer to better infer adjacent/transferable skills (e.g., "Kafka" implied by "event-driven microservices at scale").
3. Active-learning loop: recruiter accept/reject feedback on shortlists feeds back into reranker fine-tuning.
4. Formal fairness audit pipeline (four-fifths ratio dashboard) wired into CI, ahead of any production deployment.
5. Multi-role batch ranking and portfolio-level diversity constraints for the shortlist.

---

## 11. Sources Consulted

- MiHCM, *Resume Screening in 2026: A Guide to AI-Powered Screening, ATS Integration, Bias Governance* — https://mihcm.com/resources/blog/resume-screening-in-2026-a-guide-to-ai-powered-screening-ats-integration-bias-governance/
- Pin, *7 Best AI Resume Screening Tools Compared for 2026* — https://www.pin.com/blog/ai-resume-screening-tools/
- HireVox, *AI Resume Screening: Complete Guide for Recruiters (2026)* — https://hirevox.ai/blog/ai-resume-screening-complete-guide-for-recruiters
- ATS Verification, *AI Resume Screening in 2026: How It Works & How to Pass* — https://atsverification.com/blog/ai-resume-screening-2026/
- Emergent Mind, *Cross-Encoder Rerankers* — https://www.emergentmind.com/topics/cross-encoder-rerankers
- Towards Data Science, *Advanced RAG Retrieval: Cross-Encoders & Reranking* — https://towardsdatascience.com/advanced-rag-retrieval-cross-encoders-reranking/
- Lince Mathew, *Cross-Encoder Reranking* — https://medium.com/@linz07m/cross-encoder-reranking-240f1aa94c95
- X0PA AI, *What is Candidate Engagement: Strategies for Successful Modern Recruitment* — https://x0pa.com/blog/candidate-engagement-strategies/
- Avionte, *AI Candidate Scoring* — https://www.avionte.com/glossary/ai-candidate-scoring/
- SeekOut, *Agentic AI Recruiting Platform* — https://www.seekout.com/
- Warden AI, *NYC Local Law 144 Compliance Guide 2026* — https://www.warden-ai.com/resources/hr-tech-compliance-nyc-local-law-144
- The Hire Hub, *AI Hiring Compliance 2026: Local Law 144 + EU AI Act Guide* — https://www.thehirehub.ai/blog/ai-hiring-compliance-in-2026-the-recruiter-s-guide-to-nyc-local-law-144-and-the-eu-ai-act
- DeepInspect, *NYC Local Law 144: What the Bias Audit Requires Three Years In* — https://www.deepinspect.ai/blog/nyc-local-law-144-ai-hiring-bias-audit
- ResuMatch, *AI-Powered Resume-Job Description Matching System* — https://www.researchgate.net/publication/398656883_ResuMatch_AI-Powered_Resume-Job_Description_Matching_System

*(This document summarizes and paraphrases publicly available material; no text is reproduced verbatim from any source.)*
