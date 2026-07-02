"""
DeepFit Recruiter — Core Ranking Engine
----------------------------------------
Stage 1: Honeypot detection & hard filters
Stage 2: Hybrid recall (BM25 keyword + structured scoring)
Stage 3: Signal fusion (semantic + structured + behavioral)
Stage 4: Reasoning generation
"""

import json
import math
import re
from datetime import datetime
from typing import Optional
from rank_bm25 import BM25Okapi

# ─────────────────────────────────────────────
# Constants & JD-specific configuration
# ─────────────────────────────────────────────

REF_DATE = datetime(2026, 7, 2)

# Keywords that strongly signal fit for this specific JD (Senior AI Engineer @ Redrob)
JD_CORE_SKILLS = {
    "embeddings", "retrieval", "ranking", "vector", "search", "semantic",
    "bm25", "faiss", "pinecone", "weaviate", "qdrant", "milvus", "elasticsearch",
    "opensearch", "sentence-transformers", "sentence_transformers", "bge", "e5",
    "ndcg", "mrr", "map", "recall", "precision", "evaluation", "benchmark",
    "fine-tuning", "fine_tuning", "lora", "qlora", "peft", "rag",
    "llm", "language model", "transformer", "bert", "gpt",
    "recommendation", "reranking", "rerank", "cross-encoder", "biencoder",
    "nlp", "information retrieval", "ir", "hybrid search",
    "python", "pytorch", "tensorflow", "huggingface", "hugging face",
    "a/b testing", "ab testing", "learning to rank", "xgboost",
    "feature engineering", "ml pipeline", "inference", "deployment",
    "kubernetes", "docker", "fastapi", "microservices",
}

JD_NICE_TO_HAVE = {
    "kafka", "distributed systems", "spark", "hadoop",
    "open source", "github", "research", "paper",
    "hr-tech", "recruiting", "marketplace", "product",
}

# Anti-keywords: these strongly penalize candidates
JD_ANTI_SKILLS = {
    "marketing", "accounting", "hr manager", "operations manager",
    "customer support", "graphic designer", "photoshop", "seo",
    "content writing", "sales", "mechanical engineering", "civil engineering",
    "chemical engineering", "solidworks", "ansys", "creo",
    "business analyst", "supply chain", "logistics", "procurement",
}

# Titles that match the role
GOOD_TITLES = {
    "ml engineer", "machine learning engineer", "ai engineer", "ai/ml",
    "nlp engineer", "search engineer", "ranking engineer", "data scientist",
    "senior data scientist", "applied scientist", "research engineer",
    "software engineer", "backend engineer", "full stack", "platform engineer",
    "ml platform", "ml infrastructure", "recommendation",
}

# Titles that are clear mismatches
BAD_TITLES = {
    "marketing", "accountant", "operations", "customer support",
    "graphic designer", "hr manager", "business analyst", "project manager",
    "mechanical engineer", "civil engineer", "chemical engineer",
    "frontend engineer", "ux designer", "ui designer", "sales",
}

# Companies that are pure consulting (a negative signal per the JD)
CONSULTING_COMPANIES = {
    "tcs", "infosys", "wipro", "accenture", "cognizant", "capgemini",
    "hcl", "tech mahindra", "ibm", "deloitte", "pwc", "kpmg",
    "ernst & young", "ey", "mindtree", "mphasis",
}

# India cities the JD considers in-scope
IN_SCOPE_LOCATIONS = {
    "pune", "noida", "hyderabad", "mumbai", "delhi", "ncr", "bangalore",
    "bengaluru", "gurugram", "gurgaon", "chennai", "india", "in"
}

# Education tier scores (0–1 scale)
EDU_TIER_SCORES = {
    "tier_1": 1.0,
    "tier_2": 0.8,
    "tier_3": 0.5,
    "tier_4": 0.2,
    "unknown": 0.3,
}

# Degree ranking
DEGREE_SCORES = {
    "ph.d": 1.0, "phd": 1.0, "m.tech": 0.85, "m.e.": 0.85, "m.s.": 0.85,
    "m.sc": 0.75, "msc": 0.75, "b.tech": 0.7, "b.e.": 0.7, "b.s.": 0.7,
    "b.sc": 0.6, "bsc": 0.6, "m.b.a": 0.5, "mba": 0.5,
}

# ─────────────────────────────────────────────
# Honeypot Detection
# ─────────────────────────────────────────────

def is_honeypot(c: dict) -> tuple[bool, str]:
    """Return (is_honeypot, reason)"""
    
    # 1. Check if any job has duration_months >> elapsed calendar time
    for idx, job in enumerate(c.get("career_history", [])):
        s_str = job.get("start_date")
        e_str = job.get("end_date")
        duration = job.get("duration_months", 0)
        if s_str:
            try:
                s_dt = datetime.strptime(s_str, "%Y-%m-%d")
                e_dt = datetime.strptime(e_str, "%Y-%m-%d") if e_str else REF_DATE
                diff_months = (e_dt - s_dt).days / 30.4375
                if duration > diff_months + 2:
                    return True, f"Job {idx} claims {duration} months but only {diff_months:.0f} elapsed"
            except:
                pass

    # 2. Check years_of_experience vs actual work history span
    total_exp = c["profile"].get("years_of_experience", 0)
    intervals = []
    for job in c.get("career_history", []):
        s_str = job.get("start_date")
        e_str = job.get("end_date")
        if s_str:
            try:
                s_dt = datetime.strptime(s_str, "%Y-%m-%d")
                e_dt = datetime.strptime(e_str, "%Y-%m-%d") if e_str else REF_DATE
                intervals.append((s_dt, e_dt))
            except:
                pass
    if intervals:
        intervals.sort(key=lambda x: x[0])
        merged = [intervals[0]]
        for cur in intervals[1:]:
            prev = merged[-1]
            if cur[0] <= prev[1]:
                merged[-1] = (prev[0], max(prev[1], cur[1]))
            else:
                merged.append(cur)
        union_years = sum((s[1]-s[0]).days / 365.25 for s in merged)
        if total_exp - union_years > 3.0:
            return True, f"Claims {total_exp}y experience but work history only spans {union_years:.1f}y"
        if union_years - total_exp > 3.0:
            return True, f"Work history spans {union_years:.1f}y but claims only {total_exp}y experience"

    # 3. Multiple expert/advanced skills with zero or near-zero duration
    zero_dur_advanced = sum(
        1 for s in c.get("skills", [])
        if s.get("proficiency") in ("advanced", "expert") and s.get("duration_months", -1) <= 3
    )
    if zero_dur_advanced >= 3:
        return True, f"{zero_dur_advanced} advanced/expert skills with ≤3 months experience"

    return False, ""


# ─────────────────────────────────────────────
# Text Feature Extraction
# ─────────────────────────────────────────────

def tokenize(text: str) -> list[str]:
    """Simple whitespace + punctuation tokenizer, lowercase."""
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    return tokens


def build_candidate_text(c: dict) -> str:
    """Combine all textual fields of a candidate into a single document."""
    parts = []
    p = c.get("profile", {})
    parts.append(p.get("headline", ""))
    parts.append(p.get("summary", ""))
    parts.append(p.get("current_title", ""))
    parts.append(p.get("current_company", ""))
    parts.append(p.get("current_industry", ""))
    
    for job in c.get("career_history", []):
        parts.append(job.get("title", ""))
        parts.append(job.get("company", ""))
        parts.append(job.get("description", ""))
        parts.append(job.get("industry", ""))
    
    for edu in c.get("education", []):
        parts.append(edu.get("degree", ""))
        parts.append(edu.get("field_of_study", ""))
        parts.append(edu.get("institution", ""))
    
    for skill in c.get("skills", []):
        # Weight advanced/expert skills more
        weight = 3 if skill.get("proficiency") in ("advanced", "expert") else 1
        parts.extend([skill.get("name", "")] * weight)
    
    for cert in c.get("certifications", []):
        parts.append(cert.get("name", ""))
    
    for k, v in c.get("redrob_signals", {}).get("skill_assessment_scores", {}).items():
        parts.append(k)
    
    return " ".join(parts)


# ─────────────────────────────────────────────
# Structured Fit Scoring
# ─────────────────────────────────────────────

def score_skill_overlap(c: dict) -> float:
    """How many JD core skills appear in the candidate's profile (weighted by proficiency)."""
    skill_names = set()
    skill_weights = {}
    for s in c.get("skills", []):
        name = s.get("name", "").lower()
        proficiency = s.get("proficiency", "beginner")
        skill_names.add(name)
        w = {"beginner": 0.3, "intermediate": 0.6, "advanced": 0.85, "expert": 1.0}.get(proficiency, 0.5)
        # Duration modifier
        dur = s.get("duration_months", 0)
        dur_modifier = min(1.0, dur / 24.0)  # Saturates at 2 years
        skill_weights[name] = w * (0.4 + 0.6 * dur_modifier)
    
    # Also check career descriptions
    full_text = build_candidate_text(c).lower()
    
    score = 0.0
    matched = 0
    for kw in JD_CORE_SKILLS:
        # Check explicit skill list first
        if kw in skill_names:
            score += skill_weights.get(kw, 0.5)
            matched += 1
        elif kw.replace("-", "_") in skill_names or kw.replace("_", "-") in skill_names:
            score += 0.5
            matched += 1
        elif kw in full_text:
            score += 0.3
            matched += 1
    
    # Normalize by total core skills
    normalized = min(1.0, score / max(1, len(JD_CORE_SKILLS) * 0.3))
    
    # Anti-skill penalty
    anti_penalty = 0.0
    for kw in JD_ANTI_SKILLS:
        if kw in full_text:
            anti_penalty += 0.1
    anti_penalty = min(0.5, anti_penalty)
    
    return max(0.0, normalized - anti_penalty)


def score_experience_match(c: dict) -> float:
    """Score based on years of experience vs JD requirement (5-9 years, ideal: 6-8)."""
    exp = c["profile"].get("years_of_experience", 0)
    
    # JD: 5-9 years, ideal 6-8. Hard minimum ~4.
    if exp < 2:
        return 0.0
    elif exp < 4:
        return 0.2
    elif exp < 5:
        return 0.5
    elif 5 <= exp <= 9:
        # Peak at 6.5-7.5
        peak = 7.0
        dist = abs(exp - peak)
        return max(0.6, 1.0 - (dist * 0.08))
    elif exp <= 12:
        return 0.6  # Over-experienced is OK
    else:
        return 0.4  # Very senior — might want a different role


def score_title_progression(c: dict) -> float:
    """Score title-level alignment and career progression."""
    career = c.get("career_history", [])
    if not career:
        return 0.0

    current_title = c["profile"].get("current_title", "").lower()
    
    # Check if current title is in bad bucket
    for bad in BAD_TITLES:
        if bad in current_title:
            return 0.0

    # Check if current title is in good bucket
    good_score = 0.0
    for good in GOOD_TITLES:
        if good in current_title:
            good_score = 0.8
            break
    
    # Check all past titles
    all_titles = [job.get("title", "").lower() for job in career]
    relevant_past_count = sum(
        1 for t in all_titles if any(g in t for g in GOOD_TITLES)
    )
    irrelevant_past_count = sum(
        1 for t in all_titles if any(b in t for b in BAD_TITLES)
    )
    
    if relevant_past_count > 0:
        good_score = max(good_score, 0.5 + 0.1 * min(3, relevant_past_count))
    
    # Penalize if entirely consulting background
    companies = [job.get("company", "").lower() for job in career]
    consulting_count = sum(1 for co in companies if any(c_ in co for c_ in CONSULTING_COMPANIES))
    if consulting_count == len(career) and len(career) >= 2:
        good_score *= 0.4  # Harsh penalty for entirely consulting background
    elif consulting_count > 0:
        good_score *= (1.0 - 0.15 * consulting_count)
    
    # Penalize irrelevant past roles
    if irrelevant_past_count > 0:
        good_score *= max(0.3, 1.0 - 0.15 * irrelevant_past_count)
    
    return min(1.0, good_score)


def score_industry_relevance(c: dict) -> float:
    """Score based on industry alignment."""
    good_industries = {"software", "technology", "saas", "fintech", "edtech", "e-commerce", 
                       "ecommerce", "ai", "ml", "data", "internet", "startup"}
    bad_industries = {"manufacturing", "paper products", "automotive", "construction", 
                      "logistics", "retail", "fmcg", "pharma"}
    
    career = c.get("career_history", [])
    if not career:
        return 0.3
    
    score = 0.0
    total = 0
    for job in career:
        ind = job.get("industry", "").lower()
        dur = job.get("duration_months", 1)
        total += dur
        if any(g in ind for g in good_industries):
            score += dur * 1.0
        elif any(b in ind for b in bad_industries):
            score += dur * 0.0
        else:
            score += dur * 0.5  # Neutral
    
    return score / total if total > 0 else 0.3


def score_education(c: dict) -> float:
    """Score education relevance."""
    edu = c.get("education", [])
    if not edu:
        return 0.3
    
    best_score = 0.0
    for e in edu:
        tier = e.get("tier", "unknown")
        degree = e.get("degree", "").lower()
        field = e.get("field_of_study", "").lower()
        
        tier_score = EDU_TIER_SCORES.get(tier, 0.3)
        
        # Degree level
        deg_score = 0.5
        for d, s in DEGREE_SCORES.items():
            if d in degree:
                deg_score = s
                break
        
        # Field relevance
        relevant_fields = {"computer science", "software", "machine learning", "ai", 
                          "data science", "information technology", "electronics", 
                          "electrical", "mathematics", "statistics"}
        field_score = 0.3
        if any(f in field for f in relevant_fields):
            field_score = 1.0
        
        combined = 0.4 * tier_score + 0.2 * deg_score + 0.4 * field_score
        best_score = max(best_score, combined)
    
    return best_score


def score_structured_fit(c: dict) -> tuple[float, dict]:
    """Compute structured fit as weighted combination."""
    skill_score = score_skill_overlap(c)
    exp_score = score_experience_match(c)
    title_score = score_title_progression(c)
    ind_score = score_industry_relevance(c)
    edu_score = score_education(c)
    
    # Weights
    w = {"skills": 0.35, "experience": 0.25, "title": 0.25, "industry": 0.10, "education": 0.05}
    
    final = (
        w["skills"] * skill_score +
        w["experience"] * exp_score +
        w["title"] * title_score +
        w["industry"] * ind_score +
        w["education"] * edu_score
    )
    
    breakdown = {
        "skill_overlap": round(skill_score, 3),
        "experience_match": round(exp_score, 3),
        "title_progression": round(title_score, 3),
        "industry_relevance": round(ind_score, 3),
        "education_fit": round(edu_score, 3),
    }
    
    return round(final, 4), breakdown


# ─────────────────────────────────────────────
# Behavioral Fit Scoring
# ─────────────────────────────────────────────

def recency_decay(date_str: str, half_life_days: float = 90.0) -> float:
    """Exponential decay based on last active date."""
    try:
        dt = datetime.strptime(date_str, "%Y-%m-%d")
        days_ago = (REF_DATE - dt).days
        if days_ago < 0:
            return 0.5  # Future date — suspicious
        return math.exp(-days_ago * math.log(2) / half_life_days)
    except:
        return 0.0


def score_behavioral_fit(c: dict) -> tuple[float, dict]:
    """Score candidate behavioral / availability signals."""
    sig = c.get("redrob_signals", {})
    
    # Recency: when did they last log in?
    recency = recency_decay(sig.get("last_active_date", "2020-01-01"), half_life_days=90)
    
    # Open-to-work flag
    otw = 1.0 if sig.get("open_to_work_flag", False) else 0.3
    
    # Response rate
    response_rate = sig.get("recruiter_response_rate", 0.0)
    response_score = response_rate  # 0–1
    
    # Avg response time (lower is better; 24h = great, 168h = a week = poor)
    avg_hrs = sig.get("avg_response_time_hours", 100)
    if avg_hrs <= 0:
        responsiveness = 0.5
    else:
        responsiveness = max(0.0, 1.0 - (avg_hrs / 168.0))
    
    # Notice period (JD prefers <30 days)
    notice = sig.get("notice_period_days", 60)
    if notice == 0:
        notice_score = 1.0
    elif notice <= 30:
        notice_score = 0.9
    elif notice <= 60:
        notice_score = 0.65
    elif notice <= 90:
        notice_score = 0.4
    else:
        notice_score = 0.15
    
    # Interview completion rate
    icr = sig.get("interview_completion_rate", 0.5)
    
    # Offer acceptance rate (-1 = no history)
    oar = sig.get("offer_acceptance_rate", -1)
    offer_score = oar if oar >= 0 else 0.5
    
    # GitHub activity score (-1 = no GitHub, 0–100 = activity)
    gh = sig.get("github_activity_score", -1)
    if gh == -1:
        github_score = 0.2  # Penalize slightly for no GitHub (JD mentions "external validation")
    else:
        github_score = gh / 100.0
    
    # Profile completeness
    completeness = sig.get("profile_completeness_score", 50) / 100.0
    
    # Location fit (India preferred)
    location = c["profile"].get("location", "").lower()
    country = c["profile"].get("country", "").lower()
    willing_relocate = sig.get("willing_to_relocate", False)
    
    if country in ("india", "in"):
        location_score = 1.0 if any(l in location for l in IN_SCOPE_LOCATIONS) else 0.7
    elif willing_relocate:
        location_score = 0.4
    else:
        location_score = 0.1  # Overseas, not willing to relocate
    
    # Work mode fit (JD is Hybrid — penalize "remote only" candidates slightly)
    work_mode = sig.get("preferred_work_mode", "flexible")
    work_mode_score = {"hybrid": 1.0, "flexible": 0.9, "onsite": 0.8, "remote": 0.6}.get(work_mode, 0.7)
    
    # Verification boosts trust
    verified = (
        (0.5 if sig.get("verified_email", False) else 0) +
        (0.3 if sig.get("verified_phone", False) else 0) +
        (0.2 if sig.get("linkedin_connected", False) else 0)
    )
    
    # Weights
    behavioral = (
        0.25 * recency +
        0.15 * otw +
        0.12 * response_score +
        0.10 * responsiveness +
        0.10 * notice_score +
        0.08 * icr +
        0.05 * offer_score +
        0.08 * github_score +
        0.04 * completeness +
        0.02 * location_score +
        0.01 * work_mode_score
    )
    
    breakdown = {
        "recency": round(recency, 3),
        "open_to_work": round(otw, 3),
        "response_rate": round(response_score, 3),
        "responsiveness": round(responsiveness, 3),
        "notice_period": round(notice_score, 3),
        "interview_completion": round(icr, 3),
        "github_activity": round(github_score, 3),
        "location_fit": round(location_score, 3),
    }
    
    return round(behavioral, 4), breakdown


# ─────────────────────────────────────────────
# Reasoning Generation
# ─────────────────────────────────────────────

def generate_reasoning(c: dict, final_score: float, struct_breakdown: dict, 
                        behav_breakdown: dict, bm25_score: float, matched_skills: list[str]) -> str:
    """Generate a specific, candidate-grounded 1–2 sentence rationale."""
    p = c["profile"]
    sig = c.get("redrob_signals", {})
    
    name_id = c["candidate_id"]
    title = p.get("current_title", "Unknown")
    company = p.get("current_company", "Unknown")
    exp = p.get("years_of_experience", 0)
    location = p.get("location", "Unknown")
    notice = sig.get("notice_period_days", 60)
    last_active = sig.get("last_active_date", "unknown")
    
    # Build top matched skills sentence
    top_skills = matched_skills[:4] if matched_skills else []
    skills_str = ", ".join(top_skills) if top_skills else "some relevant skills"
    
    # Build concern/positive depending on score
    parts = []
    
    if final_score >= 0.7:
        intro = f"{title} with {exp:.1f}y experience at {company}"
        if top_skills:
            intro += f", demonstrating {skills_str}"
        parts.append(intro)
        
        # Behavioral notes
        recency = behav_breakdown.get("recency", 0)
        if recency > 0.7:
            parts.append("recently active and likely available")
        if notice <= 30:
            parts.append(f"notice period of {notice} days (preferred)")
        elif notice > 60:
            parts.append(f"notice period of {notice} days (a concern)")
        
    elif final_score >= 0.4:
        intro = f"{title} at {company} ({exp:.1f}y exp)"
        parts.append(intro)
        if top_skills:
            parts.append(f"has some relevant skills ({skills_str})")
        
        # Surface a gap
        if struct_breakdown.get("skill_overlap", 0) < 0.3:
            parts.append("but limited core ML/retrieval production experience")
        if struct_breakdown.get("title_progression", 0) < 0.3:
            parts.append("career trajectory shows limited alignment with Senior AI Engineering")
        if behav_breakdown.get("recency", 0) < 0.2:
            parts.append(f"last active {last_active} — availability uncertain")
        
    else:
        # Low score — explain why they're low
        intro = f"{title} at {company}"
        parts.append(intro)
        if struct_breakdown.get("title_progression", 0) < 0.2:
            parts.append("profile is primarily non-technical/non-AI")
        if struct_breakdown.get("skill_overlap", 0) < 0.2:
            parts.append("skills don't align with NLP/retrieval/ML requirements")
        if notice > 90:
            parts.append(f"long notice period ({notice} days) is a logistical barrier")
    
    # Combine
    reasoning = "; ".join(parts) + "."
    # Ensure it's ≤ 180 chars for CSV formatting
    if len(reasoning) > 180:
        reasoning = reasoning[:177] + "..."
    
    return reasoning


# ─────────────────────────────────────────────
# Main Ranking Function
# ─────────────────────────────────────────────

def build_jd_query(jd_text: str) -> list[str]:
    """Extract important query terms from the job description."""
    tokens = tokenize(jd_text)
    
    # Add JD core skill tokens
    extra = []
    for kw in JD_CORE_SKILLS:
        extra.extend(tokenize(kw) * 3)  # Weight them higher
    
    return tokens + extra


def find_matched_skills(c: dict, jd_tokens: set) -> list[str]:
    """Return list of skill names that overlap with the JD."""
    matched = []
    for s in c.get("skills", []):
        name = s.get("name", "")
        name_lower = name.lower()
        # Direct token match or keyword match
        if any(t in name_lower for t in jd_tokens) or name_lower in JD_CORE_SKILLS:
            matched.append(name)
    return matched


def rank_candidates(candidates: list[dict], jd_text: str, top_k: int = 100) -> list[dict]:
    """Main ranking pipeline. Returns top_k candidates with scores and reasoning."""
    
    # ── STAGE 1: Honeypot detection ──
    filtered = []
    honeypots_found = []
    for c in candidates:
        hp, reason = is_honeypot(c)
        if hp:
            honeypots_found.append((c["candidate_id"], reason))
        else:
            filtered.append(c)
    
    # ── STAGE 2: Build BM25 index ──
    corpus_texts = [build_candidate_text(c) for c in filtered]
    tokenized_corpus = [tokenize(t) for t in corpus_texts]
    bm25 = BM25Okapi(tokenized_corpus)
    
    jd_query_tokens = build_jd_query(jd_text)
    bm25_scores = bm25.get_scores(jd_query_tokens)
    
    # Normalize BM25 scores to 0–1
    max_bm25 = max(bm25_scores) if max(bm25_scores) > 0 else 1.0
    bm25_norm = [s / max_bm25 for s in bm25_scores]
    
    # JD key tokens for skill matching
    jd_token_set = set(tokenize(jd_text))
    for kw in JD_CORE_SKILLS:
        jd_token_set.update(tokenize(kw))
    
    # ── STAGE 3: Score all candidates ──
    results = []
    for idx, (c, bm25_s) in enumerate(zip(filtered, bm25_norm)):
        struct_score, struct_breakdown = score_structured_fit(c)
        behav_score, behav_breakdown = score_behavioral_fit(c)
        
        # Semantic/recall score = BM25 (no GPU embeddings per compute constraints)
        semantic_score = bm25_s
        
        # Fusion weights (from design doc §5)
        final_score = (
            0.50 * semantic_score +
            0.35 * struct_score +
            0.15 * behav_score
        )
        
        # Location hard penalty
        country = c["profile"].get("country", "").lower()
        sig = c.get("redrob_signals", {})
        willing_relocate = sig.get("willing_to_relocate", False)
        if country not in ("india", "in") and not willing_relocate:
            final_score *= 0.5  # Overseas non-relocating — significantly penalized
        
        matched = find_matched_skills(c, jd_token_set)
        reasoning = generate_reasoning(
            c, final_score, struct_breakdown, behav_breakdown, bm25_s, matched
        )
        
        results.append({
            "candidate_id": c["candidate_id"],
            "final_score": round(final_score, 4),
            "score_breakdown": {
                "semantic_fit": round(semantic_score, 4),
                "structured_fit": round(struct_score, 4),
                "behavioral_fit": round(behav_score, 4),
            },
            "structured_breakdown": struct_breakdown,
            "behavioral_breakdown": behav_breakdown,
            "matched_skills": matched[:8],
            "reasoning": reasoning,
            "profile": c["profile"],
            "redrob_signals": c.get("redrob_signals", {}),
            "career_history": c.get("career_history", []),
            "education": c.get("education", []),
            "skills": c.get("skills", []),
            "certifications": c.get("certifications", []),
        })
    
    # ── STAGE 4: Sort and rank ──
    results.sort(key=lambda x: (-x["final_score"], x["candidate_id"]))
    
    for rank_idx, r in enumerate(results):
        r["rank"] = rank_idx + 1
    
    return results[:top_k], {
        "total_processed": len(candidates),
        "honeypots_filtered": len(honeypots_found),
        "honeypot_ids": [h[0] for h in honeypots_found[:10]],
        "candidates_ranked": len(filtered),
    }


# ─────────────────────────────────────────────
# Data Loader
# ─────────────────────────────────────────────

_candidates_cache: Optional[list[dict]] = None

def load_candidates(path: str) -> list[dict]:
    """Load candidates from a JSON array file or a JSONL file."""
    global _candidates_cache
    if _candidates_cache is not None:
        return _candidates_cache
    
    candidates = []
    with open(path, "r", encoding="utf-8") as f:
        content = f.read(1)
        f.seek(0)
        if content.strip() == '[':
            # JSON array format (e.g. sample_candidates.json)
            candidates = json.load(f)
        else:
            # JSONL format (e.g. candidates.jsonl)
            for line in f:
                line = line.strip()
                if line:
                    candidates.append(json.loads(line))
    
    _candidates_cache = candidates
    return candidates


# ─────────────────────────────────────────────
# CLI for generating submission CSV
# ─────────────────────────────────────────────

if __name__ == "__main__":
    import csv
    import sys
    import argparse
    
    parser = argparse.ArgumentParser(description="DeepFit Ranker CLI")
    parser.add_argument("--candidates", required=True, help="Path to candidates.jsonl")
    parser.add_argument("--out", required=True, help="Output CSV path")
    parser.add_argument("--jd", default=None, help="Path to JD text file")
    args = parser.parse_args()
    
    JD_TEXT = """
    Senior AI Engineer Founding Team Redrob AI Series A AI-native talent intelligence platform
    Pune Noida India Hybrid 5-9 years experience
    Production experience with embeddings-based retrieval systems sentence-transformers BGE E5 OpenAI embeddings
    vector databases hybrid search infrastructure Pinecone Weaviate Qdrant Milvus OpenSearch Elasticsearch FAISS
    evaluation frameworks ranking NDCG MRR MAP offline-to-online correlation A/B test
    strong Python code quality machine learning NLP information retrieval
    fine-tuning LoRA QLoRA PEFT learning-to-rank recommendation systems
    hybrid retrieval dense embeddings BM25 cross-encoder reranking
    product companies not consulting not research shipped production systems
    """
    
    if args.jd:
        with open(args.jd, "r", encoding="utf-8") as f:
            JD_TEXT = f.read()
    
    print(f"Loading candidates from {args.candidates}...")
    cands = load_candidates(args.candidates)
    print(f"Loaded {len(cands)} candidates. Ranking...")
    
    shortlist, meta = rank_candidates(cands, JD_TEXT, top_k=100)
    print(f"Ranking complete. Filtered {meta['honeypots_filtered']} honeypots.")
    
    with open(args.out, "w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["candidate_id", "rank", "score", "reasoning"])
        for r in shortlist:
            writer.writerow([r["candidate_id"], r["rank"], r["final_score"], r["reasoning"]])
    
    print(f"Saved submission to {args.out}")
    print(f"Top 5 candidates:")
    for r in shortlist[:5]:
        p = r["profile"]
        print(f"  #{r['rank']} {r['candidate_id']} — {p.get('current_title')} at {p.get('current_company')}, "
              f"score={r['final_score']}, {p.get('years_of_experience')}y exp")
