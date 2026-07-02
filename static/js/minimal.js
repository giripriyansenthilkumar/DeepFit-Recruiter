// ── State ──
const state = {
  useSample: true,
  results: null,
};

// ── Init ──
document.addEventListener('DOMContentLoaded', async () => {
  loadDefaultJD();
  loadPoolStats();

  // Attach inputs
  ['w-semantic', 'w-struct', 'w-behav'].forEach(id => {
    document.getElementById(id).addEventListener('input', (e) => {
      document.getElementById(id.replace('w-', 'wv-')).textContent = parseFloat(e.target.value).toFixed(2);
    });
  });
});

async function loadDefaultJD() {
  try {
    const resp = await fetch('/api/jd-default');
    const data = await resp.json();
    document.getElementById('jd-input').value = data.jd_text;
  } catch (e) { console.error('Failed to load JD'); }
}

async function loadPoolStats() {
  try {
    const resp = await fetch('/api/stats');
    if (!resp.ok) return;
    const data = await resp.json();
    // Default load doesn't populate the top stats until rank is run, but we could.
  } catch (e) {}
}

function setDataset(mode) {
  state.useSample = (mode === 'sample');
  document.getElementById('btn-sample').classList.toggle('active', state.useSample);
  document.getElementById('btn-full').classList.toggle('active', !state.useSample);
}

// ── Tab Switching ──
function switchTab(el) {
  const targetId = el.getAttribute('data-target');
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
  
  el.classList.add('active');
  document.getElementById(targetId).classList.add('active');
}

// ── Ranking ──
async function runRanking() {
  const jd = document.getElementById('jd-input').value.trim();
  if (!jd) return showToast('Please enter a job description.', 'error');

  const btn = document.getElementById('btn-rank');
  btn.disabled = true;
  btn.textContent = 'Ranking...';

  try {
    const resp = await fetch('/api/rank', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jd_text: jd, top_k: 50, use_sample: state.useSample })
    });
    if (!resp.ok) throw new Error('Ranking failed');
    const data = await resp.json();
    state.results = data;
    
    document.getElementById('hero-view').style.display = 'none';
    document.getElementById('results-view').style.display = 'block';
    document.getElementById('btn-export').disabled = false;
    
    // Update stats
    document.getElementById('stat-total').textContent = fmtNum(data.metadata.total_processed);
    document.getElementById('stat-hp').textContent = data.metadata.honeypots_filtered;
    document.getElementById('stat-time').textContent = data.elapsed_seconds + 's';
    document.getElementById('results-meta').textContent = `${data.shortlist.length} candidates found in ${data.elapsed_seconds}s`;

    renderShortlist(data.shortlist);
    renderInsights(data);
    
    showToast('Ranked successfully!', 'success');
    fireConfetti();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Rank Candidates';
  }
}

// ── Rendering using Templates ──
function renderShortlist(candidates) {
  const grid = document.getElementById('shortlist-grid');
  grid.innerHTML = '';
  
  const template = document.getElementById('candidate-card-template');

  candidates.forEach((c, idx) => {
    // Clone the template
    const clone = template.content.cloneNode(true);
    const card = clone.querySelector('.candidate-card');
    
    // Populate data
    const p = c.profile;
    const name = p.anonymized_name || c.candidate_id;
    clone.querySelector('.card-title').textContent = `#${c.rank} ${name}`;
    clone.querySelector('.card-subtitle').textContent = `${p.current_title || 'Unknown'} at ${p.current_company || 'Unknown'}`;
    
    const scoreEl = clone.querySelector('.card-score');
    scoreEl.textContent = (c.final_score * 100).toFixed(1) + '%';
    if (c.final_score < 0.6) scoreEl.classList.add('low');
    
    clone.querySelector('.meta-location').textContent = `📍 ${p.location || 'Unknown'}`;
    clone.querySelector('.meta-notice').textContent = `⚡ Notice: ${c.redrob_signals?.notice_period_days || '?'}d`;
    
    clone.querySelector('.card-reasoning').textContent = c.reasoning;
    
    // Skills
    const skillsContainer = clone.querySelector('.skill-tags');
    (c.matched_skills || []).slice(0, 4).forEach(skill => {
      const span = document.createElement('span');
      span.className = 'skill-tag';
      span.textContent = skill;
      skillsContainer.appendChild(span);
    });

    // Interactions
    card.onclick = () => openCandidateModal(c);
    apply3DTilt(card, 6, 1.02);

    grid.appendChild(clone);
  });
}

function renderInsights(data) {
  const container = document.getElementById('insights-container');
  const shortlist = data.shortlist;
  
  const totalExp = shortlist.reduce((s, c) => s + (c.profile.years_of_experience || 0), 0);
  const avgExp = (totalExp / Math.max(1, shortlist.length)).toFixed(1);
  
  container.innerHTML = `
    <div style="background:var(--bg-surface); padding:24px; border:1px solid var(--border); border-radius:var(--radius-lg);">
      <h3 style="color:var(--text-primary); margin-bottom:16px;">Top Pool Insights</h3>
      <p>Average Experience: <span style="color:var(--text-primary); font-family:var(--font-mono);">${avgExp} years</span></p>
      <p>Honeypots Blocked: <span style="color:var(--color-red); font-family:var(--font-mono);">${data.metadata.honeypots_filtered}</span></p>
      <p>Candidates Processed: <span style="color:var(--text-primary); font-family:var(--font-mono);">${data.metadata.total_processed}</span></p>
      <div style="margin-top: 16px; font-size:0.8rem;">More complex charts can be rendered here using the minimal layout.</div>
    </div>
  `;
}

// ── Modals ──
function openCandidateModal(c) {
  document.getElementById('modal-title').textContent = c.profile.anonymized_name || c.candidate_id;
  document.getElementById('modal-body').innerHTML = `
    <div style="display:flex; gap: 24px; border-bottom: 1px solid var(--border); padding-bottom: 24px;">
      <div>
        <div style="font-size:0.75rem; color:var(--text-muted); text-transform:uppercase;">Final Score</div>
        <div style="font-size:2rem; font-family:var(--font-mono); color:var(--text-primary);">${(c.final_score * 100).toFixed(1)}%</div>
      </div>
      <div>
        <div style="font-size:0.75rem; color:var(--text-muted); text-transform:uppercase;">Semantic</div>
        <div style="font-size:1.2rem; font-family:var(--font-mono);">${(c.score_breakdown.semantic_fit * 100).toFixed(1)}%</div>
      </div>
      <div>
        <div style="font-size:0.75rem; color:var(--text-muted); text-transform:uppercase;">Structural</div>
        <div style="font-size:1.2rem; font-family:var(--font-mono);">${(c.score_breakdown.structured_fit * 100).toFixed(1)}%</div>
      </div>
    </div>
    
    <div>
      <h3 style="margin-bottom:12px; color:var(--text-primary); display: flex; justify-content: space-between; align-items: center;">
        Reasoning & Evaluation
        <button class="btn-primary" style="width:auto; padding:6px 16px; font-size:0.8rem;" onclick="evaluateCandidateAI('${c.candidate_id}')" id="btn-eval-${c.candidate_id}">
          ✨ Deep Evaluate
        </button>
      </h3>
      <p style="color:var(--text-secondary); line-height:1.6; margin-bottom: 16px;">${c.reasoning}</p>
      
      <div id="ai-eval-${c.candidate_id}" style="display:none; padding: 16px; background: var(--bg-hover); border-radius: var(--radius-sm); border: 1px solid var(--border-hover); font-size: 0.85rem; color: var(--text-primary); line-height: 1.6; white-space: pre-wrap;">
      </div>
    </div>
  `;
  document.getElementById('modal-overlay').classList.add('visible');
}

async function evaluateCandidateAI(candidateId) {
  const btn = document.getElementById(`btn-eval-${candidateId}`);
  const evalBox = document.getElementById(`ai-eval-${candidateId}`);
  const jdInput = document.getElementById('jd-input').value.trim();
  
  if (!jdInput) {
    showToast("Please enter a JD first", "error");
    return;
  }
  
  btn.disabled = true;
  btn.textContent = "⏳ Analyzing...";
  evalBox.style.display = "block";
  evalBox.innerHTML = '<div style="color:var(--text-muted);">Extracting RAG context and querying LLM...</div>';
  
  try {
    const resp = await fetch('/api/evaluate-candidate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidate_id: candidateId, jd_text: jdInput })
    });
    const data = await resp.json();
    // Use marked or simple replace for markdown
    let html = (data.evaluation || "").replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    evalBox.innerHTML = html;
  } catch (e) {
    evalBox.innerHTML = `<span style="color:var(--color-red)">Evaluation failed: ${e.message}</span>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "✨ Deep Evaluate";
  }
}

function closeModal(e) {
  if (e && e.target !== document.getElementById('modal-overlay')) return;
  document.getElementById('modal-overlay').classList.remove('visible');
}

// ── Utilities ──
async function enhanceJD() {
  const jdInput = document.getElementById('jd-input');
  const btn = document.getElementById('btn-enhance-jd');
  if (!jdInput.value.trim()) return showToast('Paste a JD first.', 'error');
  
  btn.textContent = '⏳...';
  try {
    const resp = await fetch('/api/enhance-jd', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jd_text: jdInput.value })
    });
    const data = await resp.json();
    jdInput.value = data.jd_text;
    showToast('Enhanced successfully!', 'success');
  } catch (e) {
    showToast('Failed to enhance.', 'error');
  } finally {
    btn.textContent = '✨ Enhance';
  }
}

function exportCSV() {
  if (!state.results) return;
  const shortlist = state.results.shortlist;
  const rows = [['candidate_id', 'rank', 'score', 'reasoning']];
  shortlist.forEach(c => {
    rows.push([c.candidate_id, c.rank, c.final_score, `"${(c.reasoning || '').replace(/"/g, '""')}"`]);
  });
  const csv = rows.map(r => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `submission_${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function fmtNum(n) { return n >= 1000 ? (n / 1000).toFixed(1) + 'K' : String(n); }

function showToast(msg, type = 'info') {
  const c = document.getElementById('toast-container');
  const t = document.createElement('div');
  t.className = 'toast show';
  t.textContent = msg;
  if (type === 'error') t.style.borderColor = 'var(--color-red)';
  c.appendChild(t);
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, 3000);
}

function apply3DTilt(element, maxTilt = 6, scale = 1.02) {
  element.addEventListener('mousemove', (e) => {
    const rect = element.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    const rotateX = ((y - centerY) / centerY) * -maxTilt;
    const rotateY = ((x - centerX) / centerX) * maxTilt;
    element.style.transform = `perspective(1000px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) scale3d(${scale}, ${scale}, ${scale})`;
  });
  element.addEventListener('mouseleave', () => {
    element.style.transform = `perspective(1000px) rotateX(0) rotateY(0) scale3d(1, 1, 1)`;
  });
}

function fireConfetti() {
  const canvas = document.getElementById('confetti-canvas');
  if (!canvas) return;
  canvas.style.display = 'block';
  const ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const p = [];
  for (let i = 0; i < 100; i++) {
    p.push({
      x: canvas.width / 2, y: canvas.height / 2, r: Math.random() * 4 + 2,
      dx: Math.random() * 16 - 8, dy: Math.random() * -16 - 5,
      c: ['#a87b51', '#c59c6d', '#6b8e23', '#d2691e', '#4682b4'][Math.floor(Math.random() * 5)],
      t: 0, ti: Math.random() * 0.1
    });
  }
  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let a = false;
    p.forEach(i => {
      i.t += i.ti; i.x += Math.sin(i.t) * 2 + i.dx; i.y += i.dy += 0.1;
      if (i.y < canvas.height + 20) a = true;
      ctx.beginPath(); ctx.fillStyle = i.c; ctx.arc(i.x, i.y, i.r, 0, 6.28); ctx.fill();
    });
    if (a) requestAnimationFrame(render); else canvas.style.display = 'none';
  }
  render();
}
