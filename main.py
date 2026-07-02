"""
DeepFit Recruiter — FastAPI Backend
"""

import json
import os
import time
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

from ranker import rank_candidates, load_candidates, is_honeypot, score_structured_fit, score_behavioral_fit

# ─────────────────────────────────────────────
# App setup
# ─────────────────────────────────────────────

app = FastAPI(
    title="DeepFit Recruiter API",
    description="Context-aware talent scoring and shortlisting engine",
    version="1.0.0",
)

BASE_DIR = Path(__file__).parent
STATIC_DIR = BASE_DIR / "static"
DATA_DIR = BASE_DIR.parent / "[PUB] India_runs_data_and_ai_challenge" / "India_runs_data_and_ai_challenge"
CANDIDATES_PATH = DATA_DIR / "candidates.jsonl"
SAMPLE_PATH = DATA_DIR / "sample_candidates.json"

# Serve static files
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

# ─────────────────────────────────────────────
# Cache / State
# ─────────────────────────────────────────────

_candidates: Optional[list[dict]] = None
_last_result: Optional[dict] = None


def get_candidates() -> list[dict]:
    global _candidates
    if _candidates is None:
        print("Loading candidates...")
        if CANDIDATES_PATH.exists():
            _candidates = load_candidates(str(CANDIDATES_PATH))
        else:
            # Fall back to sample for demo
            with open(str(SAMPLE_PATH), "r", encoding="utf-8") as f:
                _candidates = json.load(f)
        print(f"Loaded {len(_candidates)} candidates.")
    return _candidates


# Default JD for the hackathon
DEFAULT_JD = """Senior AI Engineer — Founding Team
Company: Redrob AI (Series A AI-native talent intelligence platform)
Location: Pune/Noida, India (Hybrid)
Experience Required: 5–9 years

What you'd actually be doing:
Own the intelligence layer — ranking, retrieval, and matching systems.
Ship a v2 ranking system with embeddings, hybrid retrieval, and LLM-based re-ranking.
Set up evaluation infrastructure — offline benchmarks, online A/B testing, recruiter-feedback loops.

Things you absolutely need:
- Production experience with embeddings-based retrieval (sentence-transformers, BGE, E5, OpenAI embeddings)
- Production experience with vector databases or hybrid search (Pinecone, Weaviate, Qdrant, Milvus, Elasticsearch, FAISS)
- Strong Python, code quality matters
- Hands-on experience designing evaluation frameworks for ranking systems (NDCG, MRR, MAP)

Things we'd like:
- LLM fine-tuning experience (LoRA, QLoRA, PEFT)
- Learning-to-rank models (XGBoost or neural)
- Prior exposure to HR-tech, recruiting tech, or marketplace products
- Distributed systems or large-scale inference optimization
- Open-source contributions in AI/ML

What we do NOT want:
- Pure research backgrounds, no production
- "AI experience" is only recent LangChain tutorials
- Only consulting firms (TCS, Infosys, Wipro, Accenture, Cognizant, Capgemini)
- Only computer vision, speech, or robotics without NLP/IR exposure

Notice period: sub-30-day preferred.
Location: Pune, Noida, Hyderabad, Mumbai, Delhi NCR.
"""


# ─────────────────────────────────────────────
# API Models
# ─────────────────────────────────────────────

class RankRequest(BaseModel):
    jd_text: str = DEFAULT_JD
    top_k: int = 100
    use_sample: bool = False


class CandidateQuery(BaseModel):
    candidate_id: str


# ─────────────────────────────────────────────
# Routes
# ─────────────────────────────────────────────

@app.get("/")
async def serve_index():
    return FileResponse(str(STATIC_DIR / "index.html"))


@app.get("/api/health")
async def health():
    return {"status": "ok", "candidates_loaded": _candidates is not None}


@app.get("/api/dataset-info")
async def dataset_info():
    """Get info about the candidate dataset without loading all candidates."""
    sample_exists = SAMPLE_PATH.exists()
    full_exists = CANDIDATES_PATH.exists()
    return {
        "sample_available": sample_exists,
        "full_dataset_available": full_exists,
        "sample_path": str(SAMPLE_PATH) if sample_exists else None,
        "full_path": str(CANDIDATES_PATH) if full_exists else None,
        "estimated_total": 100000 if full_exists else 50,
    }


@app.post("/api/rank")
async def rank(req: RankRequest):
    """
    Core ranking endpoint.
    Accepts a job description and returns top-k ranked candidates.
    """
    global _last_result
    
    start = time.time()
    
    # Load candidates (with caching)
    if req.use_sample:
        with open(str(SAMPLE_PATH), "r", encoding="utf-8") as f:
            candidates = json.load(f)
    else:
        candidates = get_candidates()
    
    top_k = min(req.top_k, 100)
    
    shortlist, meta = rank_candidates(candidates, req.jd_text, top_k=top_k)
    
    elapsed = time.time() - start
    
    result = {
        "job_id": "JD-DEEPFIT-001",
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "elapsed_seconds": round(elapsed, 2),
        "metadata": meta,
        "shortlist": shortlist,
    }
    
    _last_result = result
    return result


@app.get("/api/candidate/{candidate_id}")
async def get_candidate(candidate_id: str):
    """Fetch a single candidate profile by ID."""
    candidates = get_candidates()
    for c in candidates:
        if c["candidate_id"] == candidate_id:
            hp, reason = is_honeypot(c)
            struct_score, struct_breakdown = score_structured_fit(c)
            behav_score, behav_breakdown = score_behavioral_fit(c)
            return {
                **c,
                "is_honeypot": hp,
                "honeypot_reason": reason,
                "structured_fit": struct_score,
                "structured_breakdown": struct_breakdown,
                "behavioral_fit": behav_score,
                "behavioral_breakdown": behav_breakdown,
            }
    raise HTTPException(status_code=404, detail=f"Candidate {candidate_id} not found")


@app.get("/api/stats")
async def stats():
    """Pool-level summary statistics."""
    candidates = get_candidates()
    
    total = len(candidates)
    honeypots = sum(1 for c in candidates if is_honeypot(c)[0])
    india_based = sum(1 for c in candidates if c["profile"].get("country", "").lower() in ("india", "in"))
    open_to_work = sum(1 for c in candidates if c.get("redrob_signals", {}).get("open_to_work_flag", False))
    
    exp_buckets = {"<2y": 0, "2-5y": 0, "5-9y": 0, "9-15y": 0, "15y+": 0}
    for c in candidates:
        exp = c["profile"].get("years_of_experience", 0)
        if exp < 2: exp_buckets["<2y"] += 1
        elif exp < 5: exp_buckets["2-5y"] += 1
        elif exp < 9: exp_buckets["5-9y"] += 1
        elif exp < 15: exp_buckets["9-15y"] += 1
        else: exp_buckets["15y+"] += 1
    
    return {
        "total_candidates": total,
        "honeypots_detected": honeypots,
        "india_based": india_based,
        "open_to_work": open_to_work,
        "experience_distribution": exp_buckets,
    }


@app.get("/api/last-result")
async def last_result():
    if _last_result is None:
        raise HTTPException(status_code=404, detail="No ranking has been run yet.")
    return _last_result


@app.get("/api/jd-default")
async def get_default_jd():
    return {"jd_text": DEFAULT_JD}


class EnhanceRequest(BaseModel):
    jd_text: str

@app.post("/api/enhance-jd")
async def enhance_jd(req: EnhanceRequest):
    """Simulate an AI enhancing the Job Description"""
    import asyncio
    await asyncio.sleep(1.5)  # Simulate LLM delay
    
    text = req.jd_text
    
    # Simple rule-based enhancement for demo purposes
    if "Python" not in text:
        text += "\n- Strong Python programming skills."
    if "Vector" not in text and "vector" not in text:
        text += "\n- Experience with Vector Databases (Pinecone, Qdrant, Weaviate)."
    if "LLM" not in text and "llm" not in text:
        text += "\n- Familiarity with LLM integration and prompt engineering."
    
    return {"jd_text": text}


class EvaluateCandidateRequest(BaseModel):
    candidate_id: str
    jd_text: str

@app.post("/api/evaluate-candidate")
async def evaluate_candidate_llm(req: EvaluateCandidateRequest):
    import os
    import asyncio
    from ranker import build_candidate_text
    
    candidates = get_candidates()
    target = next((c for c in candidates if c["candidate_id"] == req.candidate_id), None)
            
    if not target:
        raise HTTPException(status_code=404, detail="Candidate not found")
        
    cand_text = build_candidate_text(target)
    
    prompt = f"""
You are an expert technical AI recruiter.

JOB DESCRIPTION:
{req.jd_text}

CANDIDATE RAG CONTEXT:
{cand_text}

TASK: Evaluate the candidate's fit for the Job Description. Give a concise analysis highlighting:
1. Key Strengths
2. Notable Gaps
3. Final Recommendation
Format cleanly with Markdown. Keep it strictly to 3 paragraphs max.
"""
    
    try:
        API_KEY = os.environ.get("GEMINI_API_KEY", "")
        if not API_KEY:
            # Fallback RAG Simulation
            await asyncio.sleep(2)
            skills = ", ".join([s.get("name", "") for s in target.get("skills", [])[:5]])
            exp = target.get("profile", {}).get("years_of_experience", "unknown")
            eval_text = f"**AI RAG Evaluation (Simulated)**\n\n**Strengths:** The candidate demonstrates {exp} years of experience and proficiency in {skills}. This provides a strong foundational alignment with the JD.\n\n**Notable Gaps:** While their core technical skills are apparent, specific deep-domain tools mentioned in the JD may require brief ramp-up time.\n\n**Recommendation:** Proceed with technical screening. The candidate has a high baseline semantic match."
            return {"evaluation": eval_text}
            
        import google.generativeai as genai
        genai.configure(api_key=API_KEY)
        model = genai.GenerativeModel('gemini-1.5-flash')
        response = model.generate_content(prompt)
        return {"evaluation": response.text}
    except Exception as e:
        return {"evaluation": f"Error during AI evaluation: {str(e)}"}
