# DeepFit Recruiter

**Context-Aware Talent Scoring and Shortlisting Engine**

A full-stack web application implementing the DeepFit Recruiter pipeline from the design document.

## Architecture

```
deepfit-app/
├── main.py          ← FastAPI backend (serves API + static files)
├── ranker.py        ← Core ranking pipeline (BM25 + structural + behavioral)
├── requirements.txt
├── static/
│   ├── index.html
│   ├── css/
│   │   ├── app.css
│   │   └── components.css
│   └── js/
│       └── app.js
```

## Pipeline Stages

1. **Honeypot Detection** — Flags candidates with impossible profiles (job duration > elapsed time, experience discrepancy > 3y, multiple expert skills with 0 months usage)
2. **BM25 Recall** — Keyword overlap score between JD and candidate profile text
3. **Structural Fit** — Deterministic formula: skill overlap + experience match + title progression + industry relevance + education tier
4. **Behavioral Fit** — Redrob signals: recency decay + open-to-work + response rate + notice period + GitHub activity + location fit
5. **Signal Fusion** — `0.50 × semantic + 0.35 × structural + 0.15 × behavioral`
6. **Reasoning** — Candidate-grounded 1–2 sentence rationale

## Running

```bash
cd deepfit-app
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
```

Then open: http://localhost:8000

## Ranking CLI (for submission CSV)

**PowerShell** — use the full absolute path in quotes (brackets in the folder name confuse PowerShell's glob):
```powershell
python ranker.py --candidates "D:\DeepFit Recruiter\[PUB] India_runs_data_and_ai_challenge\India_runs_data_and_ai_challenge\candidates.jsonl" --out submission.csv
```

**CMD / bash**:
```bash
python ranker.py --candidates "../[PUB] India_runs_data_and_ai_challenge/India_runs_data_and_ai_challenge/candidates.jsonl" --out submission.csv
```

## Key Design Decisions

- **No GPU, no external APIs** — All scoring runs on CPU in <5 minutes per hackathon constraints
- **Honeypots auto-filtered** — Logical consistency checks catch impossible profiles before ranking
- **Explainability first** — Every ranked candidate ships with a `reasoning` field grounded in their actual profile data
- **Configurable weights** — Fusion weights are adjustable in the UI
- **Location penalty** — Overseas candidates not willing to relocate get a 50% score penalty (JD explicitly targets India)
