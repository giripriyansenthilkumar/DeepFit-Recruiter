// =====================================================
// DeepFit Recruiter — Frontend Application Logic
// =====================================================

// ── State ──
const state = {
  jdText: '',
  useSample: true,
  results: null,
  filtered: [],
  activeFilter: 'all',
  activeTab: 'shortlist',
  searchQuery: '',
  weights: { semantic: 0.5, struct: 0.35, behav: 0.15 },
};

const DEFAULT_JD_URL = '/api/jd-default';
const RANK_URL = '/api/rank';
const CANDIDATE_URL = (id) => `/api/candidate/${id}`;
const STATS_URL = '/api/stats';

// ── Init ──
document.addEventListener('DOMContentLoaded', async () => {
  await loadDefaultJD();
  await loadPoolStats();
  
  // Apply 3D tilt to static buttons
  document.querySelectorAll('.btn-primary, .btn-demo').forEach(btn => {
    apply3DTilt(btn, 10, 1.05);
  });
});

// ── 3D Tilt Effect ──
function apply3DTilt(element, maxTilt = 6, scale = 1.02) {
  element.style.transition = 'transform 0.1s ease, box-shadow 0.1s ease';
  
  element.addEventListener('mousemove', (e) => {
    const rect = element.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    
    const rotateX = ((y - centerY) / centerY) * -maxTilt;
    const rotateY = ((x - centerX) / centerX) * maxTilt;
    
    const shadowX = ((x - centerX) / centerX) * -15;
    const shadowY = ((y - centerY) / centerY) * -15;

    element.style.transform = `perspective(1200px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) scale3d(${scale}, ${scale}, ${scale})`;
    element.style.boxShadow = `${shadowX}px ${shadowY}px 25px rgba(79, 142, 247, 0.2)`;
  });
  
  element.addEventListener('mouseleave', () => {
    element.style.transition = 'transform 0.4s ease, box-shadow 0.4s ease';
    element.style.transform = `perspective(1200px) rotateX(0) rotateY(0) scale3d(1, 1, 1)`;
    element.style.boxShadow = `none`;
    setTimeout(() => { element.style.transition = 'transform 0.1s ease, box-shadow 0.1s ease'; }, 400);
  });
}


async function loadDefaultJD() {
  try {
    const resp = await fetch(DEFAULT_JD_URL);
    const data = await resp.json();
    document.getElementById('jd-input').value = data.jd_text;
    state.jdText = data.jd_text;
  } catch (e) {
    console.warn('Could not load default JD:', e);
  }
}

async function loadPoolStats() {
  try {
    const resp = await fetch(STATS_URL);
    if (!resp.ok) return;
    const data = await resp.json();
    document.getElementById('stat-total').textContent = fmtNum(data.total_candidates);
  } catch (e) { /* ignore */ }
}

// ── Dataset toggle ──
let useSample = true;
function setDataset(mode) {
  useSample = (mode === 'sample');
  document.getElementById('btn-sample').classList.toggle('active', useSample);
  document.getElementById('btn-full').classList.toggle('active', !useSample);
}

// ── Weight slider ──
function updateWeight(key, val) {
  const v = parseFloat(val).toFixed(2);
  state.weights[key] = parseFloat(v);
  document.getElementById(`wv-${key === 'struct' ? 'struct' : key}`).textContent = v;

  const sum = state.weights.semantic + state.weights.struct + state.weights.behav;
  const note = document.getElementById('weight-sum-note');
  if (Math.abs(sum - 1.0) > 0.05) {
    note.textContent = `⚠ Weights sum to ${sum.toFixed(2)} (ideally 1.0)`;
    note.style.color = 'var(--accent-amber)';
  } else {
    note.textContent = '';
  }
}

// ── Main ranking call ──
async function runRanking() {
  const jd = document.getElementById('jd-input').value.trim();
  if (!jd) {
    showToast('Please enter a job description first.', 'error');
    return;
  }

  // Show progress
  setLoading(true);
  document.getElementById('empty-state').style.display = 'none';
  document.getElementById('results-view').style.display = 'none';

  try {
    const startT = Date.now();
    const resp = await fetch(RANK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jd_text: jd,
        top_k: 100,
        use_sample: useSample,
      }),
    });

    if (!resp.ok) {
      const err = await resp.json();
      throw new Error(err.detail || 'Ranking failed');
    }

    const data = await resp.json();
    state.results = data;
    state.filtered = [...data.shortlist];

    // Update topbar
    document.getElementById('stat-total').textContent = fmtNum(data.metadata.total_processed);
    document.getElementById('stat-honeypots').textContent = data.metadata.honeypots_filtered;
    document.getElementById('stat-elapsed').textContent = `${data.elapsed_seconds}s`;

    // Render
    renderResults(data);

    document.getElementById('btn-export').disabled = false;
    showToast(`✅ Ranked ${fmtNum(data.metadata.candidates_ranked)} candidates in ${data.elapsed_seconds}s`, 'success');
    fireConfetti();
  } catch (e) {
    showToast(`Error: ${e.message}`, 'error');
    document.getElementById('empty-state').style.display = 'flex';
  } finally {
    setLoading(false);
  }
}

function setLoading(loading) {
  const btn = document.getElementById('btn-rank');
  const icon = document.getElementById('btn-rank-icon');
  const label = document.getElementById('btn-rank-label');
  const overlay = document.getElementById('ai-loading-overlay');

  btn.disabled = loading;
  if (loading) {
    icon.innerHTML = '<div class="spinner"></div>';
    label.textContent = 'Ranking…';
    if (overlay) {
      overlay.classList.add('visible');
      animateAIStages();
    }
  } else {
    icon.textContent = '🚀';
    label.textContent = 'Rank Candidates';
    if (overlay) {
      setTimeout(() => overlay.classList.remove('visible'), 300); // slight delay for smoothness
    }
  }
}

let stageInterval = null;
function animateAIStages() {
  if (stageInterval) clearInterval(stageInterval);
  const stages = document.querySelectorAll('.ai-stage');
  const bar = document.getElementById('ai-progress-bar');
  stages.forEach(s => { s.classList.remove('active', 'done'); });
  if (bar) bar.style.width = '0%';
  
  let current = 0;
  stageInterval = setInterval(() => {
    if (current > 0 && current <= stages.length) {
      stages[current - 1].classList.remove('active');
      stages[current - 1].classList.add('done');
    }
    if (current < stages.length) {
      stages[current].classList.add('active');
      if (bar) bar.style.width = `${(current + 1) * (100 / stages.length)}%`;
      current++;
    } else {
      clearInterval(stageInterval);
    }
  }, 350);
}

// ── Render results ──
function renderResults(data) {
  document.getElementById('results-view').style.display = 'block';

  const meta = data.metadata;
  const shortlist = data.shortlist;

  // Summary cards
  const topScore = shortlist.length > 0 ? shortlist[0].final_score : 0;
  const avgScore = shortlist.reduce((s, c) => s + c.final_score, 0) / Math.max(1, shortlist.length);
  const indiaCount = shortlist.filter(c => c.profile.country?.toLowerCase() === 'india').length;
  const activeCount = shortlist.filter(c => {
    const d = c.redrob_signals?.last_active_date;
    if (!d) return false;
    const days = (new Date('2026-07-02') - new Date(d)) / 86400000;
    return days <= 30;
  }).length;

  document.getElementById('summary-row').innerHTML = `
    <div class="summary-card">
      <div class="sc-icon">🏆</div>
      <div class="sc-value color-blue">${shortlist.length}</div>
      <div class="sc-label">Shortlisted</div>
    </div>
    <div class="summary-card">
      <div class="sc-icon">⭐</div>
      <div class="sc-value color-purple">${topScore.toFixed(3)}</div>
      <div class="sc-label">Top Score</div>
    </div>
    <div class="summary-card">
      <div class="sc-icon">📊</div>
      <div class="sc-value color-amber">${avgScore.toFixed(3)}</div>
      <div class="sc-label">Avg Score</div>
    </div>
    <div class="summary-card">
      <div class="sc-icon">🇮🇳</div>
      <div class="sc-value color-green">${indiaCount}</div>
      <div class="sc-label">India-based</div>
    </div>
    <div class="summary-card">
      <div class="sc-icon">🔥</div>
      <div class="sc-value color-green">${activeCount}</div>
      <div class="sc-label">Active ≤30d</div>
    </div>
    <div class="summary-card">
      <div class="sc-icon">🚨</div>
      <div class="sc-value color-red">${meta.honeypots_filtered}</div>
      <div class="sc-label">Honeypots Blocked</div>
    </div>
  `;

  // Honeypot banner
  if (meta.honeypots_filtered > 0) {
    const banner = document.getElementById('honeypot-banner');
    banner.style.display = 'flex';
    document.getElementById('honeypot-banner-text').textContent =
      `${meta.honeypots_filtered} honeypot candidates detected and filtered. Examples: ${(meta.honeypot_ids || []).slice(0, 3).join(', ')}`;
  }

  // Results meta
  document.getElementById('results-meta').innerHTML = `
    <div class="meta-tag"><span class="dot"></span>Live Results</div>
    <div class="meta-tag">🕐 ${data.elapsed_seconds}s ranking time</div>
    <div class="meta-tag">Pool: ${fmtNum(meta.total_processed)} candidates</div>
  `;

  // Render candidate lists
  renderCandidateList(shortlist, 'candidate-list-shortlist', true);
  renderCandidateList(shortlist, 'candidate-list-all', false);
  renderInsights(data);
}

function renderCandidateList(candidates, containerId, isShortlist) {
  const container = document.getElementById(containerId);
  const showCount = isShortlist ? Math.min(candidates.length, 50) : candidates.length;

  container.innerHTML = '';
  for (let i = 0; i < showCount; i++) {
    const c = candidates[i];
    const delay = Math.min(i * 25, 600);
    container.appendChild(buildCandidateCard(c, i, delay));
  }

  if (candidates.length > 50 && isShortlist) {
    const more = document.createElement('div');
    more.style.cssText = 'padding:16px 28px;text-align:center;color:var(--text-muted);font-size:0.82rem;';
    more.textContent = `Showing top 50 of ${candidates.length}. Use "All Ranked" tab to see all.`;
    container.appendChild(more);
  }
}

function buildCandidateCard(c, idx, delay) {
  const p = c.profile;
  const sig = c.redrob_signals || {};
  const score = c.final_score;
  const breakdown = c.score_breakdown || {};

  const rankNum = c.rank;
  const badgeClass = rankNum === 1 ? 'gold' : rankNum === 2 ? 'silver' : rankNum === 3 ? 'bronze' : 'normal';

  const initials = (p.anonymized_name || 'XX')
    .split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();

  const lastActive = sig.last_active_date || '';
  const daysAgo = lastActive
    ? Math.round((new Date('2026-07-02') - new Date(lastActive)) / 86400000)
    : 999;
  const activeClass = daysAgo <= 7 ? 'text-green' : daysAgo <= 30 ? 'text-amber' : 'text-red';

  const location = p.location || '';
  const country = p.country || '';
  const locationStr = [location, country].filter(Boolean).join(', ');

  const matchedSkills = (c.matched_skills || []).slice(0, 5);
  const scoreClass = score >= 0.6 ? '' : 'low';

  const card = document.createElement('div');
  card.className = `candidate-card stagger-child card-animate ${rankNum <= 10 ? 'top-pick' : ''}`;
  card.style.setProperty('--delay', `${delay}ms`);
  card.setAttribute('data-cid', c.candidate_id);
  card.setAttribute('data-country', country.toLowerCase());
  card.setAttribute('data-days', daysAgo);
  card.setAttribute('data-notice', sig.notice_period_days || 999);
  card.setAttribute('data-open', sig.open_to_work_flag ? '1' : '0');
  card.setAttribute('data-score', score);
  card.onclick = () => openCandidateModal(c);

  card.innerHTML = `
    <div class="card-top">
      <div class="rank-badge ${badgeClass}">#${rankNum}</div>
      <div class="card-avatar">${initials}</div>
      <div class="card-info">
        <div class="card-name">
          ${escHtml(p.anonymized_name || c.candidate_id)}
          ${sig.open_to_work_flag ? '<span title="Open to work" style="font-size:0.7em;">🟢</span>' : ''}
        </div>
        <div class="card-title">${escHtml(p.current_title || '')} · ${escHtml(p.current_company || '')} · ${p.years_of_experience || '?'}y exp</div>
        <div class="card-location">
          📍 ${escHtml(locationStr)} &nbsp;·&nbsp;
          <span class="${activeClass}">Active ${daysAgo <= 1 ? 'today' : daysAgo < 7 ? daysAgo + 'd ago' : daysAgo < 30 ? Math.round(daysAgo/7) + 'w ago' : Math.round(daysAgo/30) + 'mo ago'}</span>
          &nbsp;·&nbsp; Notice: ${sig.notice_period_days || '?'}d
        </div>
      </div>
      <div class="card-score">
        <div class="score-big ${scoreClass}">${score.toFixed(3)}</div>
        <div class="score-label">Final Score</div>
      </div>
    </div>

    <div class="score-bars">
      ${scoreBar('Semantic', breakdown.semantic_fit, 'semantic')}
      ${scoreBar('Structural', breakdown.structured_fit, 'structural')}
      ${scoreBar('Behavioral', breakdown.behavioral_fit, 'behavioral')}
    </div>

    ${matchedSkills.length ? `
    <div class="skill-tags">
      ${matchedSkills.map(s => `<span class="skill-tag">${escHtml(s)}</span>`).join('')}
    </div>` : ''}

    <div class="reasoning-text">${escHtml(c.reasoning || '')}</div>
  `;

  apply3DTilt(card, 5, 1.01);
  return card;
}

function scoreBar(label, val, colorClass) {
  const v = parseFloat(val) || 0;
  const pct = Math.round(v * 100);
  return `
    <div class="score-bar-item">
      <div class="score-bar-label">${label}<span>${pct}%</span></div>
      <div class="score-bar-track">
        <div class="score-bar-fill ${colorClass}" style="width:${pct}%"></div>
      </div>
    </div>
  `;
}

// ── Insights pane ──
function renderInsights(data) {
  const shortlist = data.shortlist;
  if (!shortlist.length) return;

  // Experience distribution
  const expBuckets = { '2-4y': 0, '4-6y': 0, '6-8y': 0, '8-10y': 0, '10y+': 0 };
  shortlist.forEach(c => {
    const exp = c.profile.years_of_experience || 0;
    if (exp < 4) expBuckets['2-4y']++;
    else if (exp < 6) expBuckets['4-6y']++;
    else if (exp < 8) expBuckets['6-8y']++;
    else if (exp < 10) expBuckets['8-10y']++;
    else expBuckets['10y+']++;
  });

  // Top locations
  const locs = {};
  shortlist.forEach(c => {
    const loc = (c.profile.location || 'Unknown').split(',')[0].trim();
    locs[loc] = (locs[loc] || 0) + 1;
  });
  const topLocs = Object.entries(locs).sort((a, b) => b[1] - a[1]).slice(0, 6);

  // Work mode distribution
  const workModes = {};
  shortlist.forEach(c => {
    const wm = c.redrob_signals?.preferred_work_mode || 'unknown';
    workModes[wm] = (workModes[wm] || 0) + 1;
  });

  // Notice period distribution
  const noticeGroups = { '0-30d': 0, '31-60d': 0, '61-90d': 0, '90d+': 0 };
  shortlist.forEach(c => {
    const n = c.redrob_signals?.notice_period_days || 60;
    if (n <= 30) noticeGroups['0-30d']++;
    else if (n <= 60) noticeGroups['31-60d']++;
    else if (n <= 90) noticeGroups['61-90d']++;
    else noticeGroups['90d+']++;
  });

  const container = document.getElementById('insights-content');
  container.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px;padding:4px 0;">

      <div style="background:var(--bg-glass);border:1px solid var(--border);border-radius:var(--radius);padding:18px;">
        <div style="font-size:0.78rem;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);margin-bottom:14px;">
          Experience Distribution (Top 100)
        </div>
        ${Object.entries(expBuckets).map(([k, v]) => {
          const pct = Math.round(v / shortlist.length * 100);
          return `
            <div style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;font-size:0.78rem;margin-bottom:4px;">
                <span style="color:var(--text-secondary);">${k}</span>
                <span style="color:var(--accent-primary);font-family:var(--font-mono);">${v}</span>
              </div>
              <div style="height:6px;background:rgba(255,255,255,0.05);border-radius:3px;overflow:hidden;">
                <div style="height:100%;width:${pct}%;background:linear-gradient(90deg,var(--accent-primary),var(--accent-secondary));border-radius:3px;"></div>
              </div>
            </div>`;
        }).join('')}
      </div>

      <div style="background:var(--bg-glass);border:1px solid var(--border);border-radius:var(--radius);padding:18px;">
        <div style="font-size:0.78rem;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);margin-bottom:14px;">
          Top Candidate Locations
        </div>
        ${topLocs.map(([loc, cnt]) => {
          const pct = Math.round(cnt / shortlist.length * 100);
          return `
            <div style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;font-size:0.78rem;margin-bottom:4px;">
                <span style="color:var(--text-secondary);">${loc}</span>
                <span style="color:var(--accent-green);font-family:var(--font-mono);">${cnt}</span>
              </div>
              <div style="height:6px;background:rgba(255,255,255,0.05);border-radius:3px;overflow:hidden;">
                <div style="height:100%;width:${pct}%;background:linear-gradient(90deg,var(--accent-green),var(--accent-cyan));border-radius:3px;"></div>
              </div>
            </div>`;
        }).join('')}
      </div>

      <div style="background:var(--bg-glass);border:1px solid var(--border);border-radius:var(--radius);padding:18px;">
        <div style="font-size:0.78rem;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);margin-bottom:14px;">
          Notice Period Distribution
        </div>
        ${Object.entries(noticeGroups).map(([k, v]) => {
          const pct = Math.round(v / shortlist.length * 100);
          const color = k === '0-30d' ? 'var(--accent-green)' : k === '31-60d' ? 'var(--accent-amber)' : 'var(--accent-red)';
          return `
            <div style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;font-size:0.78rem;margin-bottom:4px;">
                <span style="color:var(--text-secondary);">${k}</span>
                <span style="color:${color};font-family:var(--font-mono);">${v}</span>
              </div>
              <div style="height:6px;background:rgba(255,255,255,0.05);border-radius:3px;overflow:hidden;">
                <div style="height:100%;width:${pct}%;background:${color};border-radius:3px;"></div>
              </div>
            </div>`;
        }).join('')}
      </div>

      <div style="background:var(--bg-glass);border:1px solid var(--border);border-radius:var(--radius);padding:18px;">
        <div style="font-size:0.78rem;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);margin-bottom:14px;">
          Work Mode Preference
        </div>
        ${Object.entries(workModes).map(([k, v]) => {
          const pct = Math.round(v / shortlist.length * 100);
          const icons = { hybrid: '🔄', flexible: '✨', onsite: '🏢', remote: '🏠', unknown: '❓' };
          return `
            <div style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;font-size:0.78rem;margin-bottom:4px;">
                <span style="color:var(--text-secondary);">${icons[k] || ''} ${k}</span>
                <span style="color:var(--accent-secondary);font-family:var(--font-mono);">${v}</span>
              </div>
              <div style="height:6px;background:rgba(255,255,255,0.05);border-radius:3px;overflow:hidden;">
                <div style="height:100%;width:${pct}%;background:linear-gradient(90deg,var(--accent-secondary),var(--accent-primary));border-radius:3px;"></div>
              </div>
            </div>`;
        }).join('')}
      </div>

    </div>

    <!-- Score distribution -->
    <div style="background:var(--bg-glass);border:1px solid var(--border);border-radius:var(--radius);padding:18px;margin-top:16px;">
      <div style="font-size:0.78rem;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);margin-bottom:14px;">
        Final Score Distribution (Top ${shortlist.length} Candidates)
      </div>
      <div style="display:flex;align-items:flex-end;gap:2px;height:60px;">
        ${buildScoreHistogram(shortlist)}
      </div>
      <div style="display:flex;justify-content:space-between;font-size:0.65rem;color:var(--text-muted);margin-top:6px;">
        <span>Low fit</span><span>High fit</span>
      </div>
    </div>
  `;
}

function buildScoreHistogram(candidates) {
  const buckets = new Array(20).fill(0);
  candidates.forEach(c => {
    const idx = Math.min(19, Math.floor(c.final_score * 20));
    buckets[idx]++;
  });
  const maxVal = Math.max(...buckets, 1);
  return buckets.map((v, i) => {
    const h = Math.round((v / maxVal) * 100);
    const hue = 200 + i * 5;
    return `<div style="flex:1;height:${h}%;background:hsl(${hue},70%,55%);border-radius:2px 2px 0 0;min-height:2px;opacity:${0.4 + i*0.03};" title="${v} candidates with score ~${(i/20).toFixed(2)}–${((i+1)/20).toFixed(2)}"></div>`;
  }).join('');
}

// ── Tab switching ──
function switchTab(tabId, el) {
  state.activeTab = tabId;
  document.querySelectorAll('.tab-item').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  document.querySelectorAll('.pane').forEach(p => p.classList.remove('active'));
  document.getElementById(`pane-${tabId}`).classList.add('active');
}

// ── Filtering ──
function applyFilter(filter, btn) {
  state.activeFilter = filter;
  document.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
  btn.classList.add('active');
  applyFilterAndSearch();
}

function searchCandidates(query) {
  state.searchQuery = query.toLowerCase();
  applyFilterAndSearch();
}

function applyFilterAndSearch() {
  if (!state.results) return;
  const all = state.results.shortlist;
  let filtered = all;

  switch (state.activeFilter) {
    case 'india':
      filtered = all.filter(c => c.profile.country?.toLowerCase() === 'india');
      break;
    case 'active':
      filtered = all.filter(c => {
        const d = c.redrob_signals?.last_active_date;
        if (!d) return false;
        return (new Date('2026-07-02') - new Date(d)) / 86400000 <= 30;
      });
      break;
    case 'open':
      filtered = all.filter(c => c.redrob_signals?.open_to_work_flag);
      break;
    case 'short-notice':
      filtered = all.filter(c => (c.redrob_signals?.notice_period_days || 999) <= 30);
      break;
    default:
      filtered = all;
  }

  if (state.searchQuery) {
    const q = state.searchQuery;
    filtered = filtered.filter(c => {
      const txt = [
        c.profile.anonymized_name,
        c.profile.current_title,
        c.profile.current_company,
        c.profile.location,
        ...(c.matched_skills || []),
        c.reasoning,
      ].join(' ').toLowerCase();
      return txt.includes(q);
    });
  }

  state.filtered = filtered;
  renderCandidateList(filtered, 'candidate-list-shortlist', true);
  renderCandidateList(filtered, 'candidate-list-all', false);
}

// ── Candidate Detail Modal ──
function openCandidateModal(c) {
  const p = c.profile;
  const sig = c.redrob_signals || {};
  const breakdown = c.score_breakdown || {};
  const structBD = c.structured_breakdown || {};
  const behavBD = c.behavioral_breakdown || {};

  document.getElementById('modal-name').innerHTML = `
    ${escHtml(p.anonymized_name || c.candidate_id)}
    ${sig.open_to_work_flag ? '<span style="font-size:0.7em;"> 🟢 Open to Work</span>' : ''}
  `;
  document.getElementById('modal-subtitle').textContent =
    `${p.current_title || ''} · ${p.current_company || ''} · ${p.location || ''}, ${p.country || ''}`;

  const ring = document.getElementById('modal-score-ring');
  const pct = Math.round((c.final_score || 0) * 100);
  ring.innerHTML = `
    <svg width="60" height="60" viewBox="0 0 60 60">
      <circle cx="30" cy="30" r="26" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="6" />
      <circle cx="30" cy="30" r="26" fill="none" stroke="var(--accent-primary)" stroke-width="6"
              stroke-dasharray="163.36" stroke-dashoffset="${163.36 - (163.36 * pct / 100)}"
              stroke-linecap="round" transform="rotate(-90 30 30)" 
              style="transition: stroke-dashoffset 1s ease-out;" />
      <text x="30" y="35" text-anchor="middle" fill="white" font-size="14" font-weight="bold">${pct}</text>
    </svg>
  `;

  const body = document.getElementById('modal-body');

  // Score breakdown
  const topSection = `
    <div class="detail-section">
      <div class="detail-section-title">Score Breakdown</div>
      <div class="breakdown-grid">
        <div class="breakdown-card amber">
          <div class="bc-label">Final Score</div>
          <div class="bc-value">${(c.final_score || 0).toFixed(3)}</div>
        </div>
        <div class="breakdown-card blue">
          <div class="bc-label">Semantic Fit</div>
          <div class="bc-value">${((breakdown.semantic_fit || 0) * 100).toFixed(1)}%</div>
        </div>
        <div class="breakdown-card purple">
          <div class="bc-label">Structural Fit</div>
          <div class="bc-value">${((breakdown.structured_fit || 0) * 100).toFixed(1)}%</div>
        </div>
        <div class="breakdown-card green">
          <div class="bc-label">Behavioral Fit</div>
          <div class="bc-value">${((breakdown.behavioral_fit || 0) * 100).toFixed(1)}%</div>
        </div>
      </div>
    </div>

    <div class="detail-section">
      <div class="detail-section-title">AI Reasoning</div>
      <div class="reasoning-text" style="font-size:0.85rem;">${escHtml(c.reasoning || 'N/A')}</div>
    </div>
  `;

  // Career history
  const careerSection = `
    <div class="detail-section">
      <div class="detail-section-title">Career History</div>
      <div class="timeline">
        ${(c.career_history || []).map(job => `
          <div class="timeline-item">
            <div class="timeline-dot ${job.is_current ? '' : 'past'}"></div>
            <div class="timeline-content">
              <div class="timeline-title">${escHtml(job.title || '')} ${job.is_current ? '<span style="font-size:0.65em;color:var(--accent-green);">● CURRENT</span>' : ''}</div>
              <div class="timeline-subtitle">${escHtml(job.company || '')} · ${job.duration_months || '?'} months · ${job.industry || ''}</div>
              <div class="timeline-desc">${escHtml(job.description || '')}</div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  // Skills
  const skills = c.skills || [];
  const skillsSection = skills.length ? `
    <div class="detail-section">
      <div class="detail-section-title">Skills</div>
      <div class="skill-tags">
        ${skills.map(s => {
          const isMatch = (c.matched_skills || []).includes(s.name);
          return `<span class="skill-tag ${isMatch ? '' : 'muted'}" title="${s.proficiency}, ${s.duration_months || 0} months">
            ${isMatch ? '' : ''}${escHtml(s.name)}
            <span style="font-size:0.6em;opacity:0.7;">${s.proficiency.slice(0,3).toUpperCase()}</span>
          </span>`;
        }).join('')}
      </div>
    </div>
  ` : '';

  // Behavioral signals
  const lastActive = sig.last_active_date || 'unknown';
  const daysAgo = lastActive !== 'unknown'
    ? Math.round((new Date('2026-07-02') - new Date(lastActive)) / 86400000)
    : 999;

  const signalSection = `
    <div class="detail-section">
      <div class="detail-section-title">Platform Signals (Redrob)</div>
      <div class="signal-grid">
        ${signalCard('Last Active', daysAgo <= 7 ? lastActive : lastActive, daysAgo <= 7 ? 'green' : daysAgo <= 30 ? '' : 'amber')}
        ${signalCard('Notice Period', `${sig.notice_period_days || '?'}d`, (sig.notice_period_days || 999) <= 30 ? 'green' : 'amber')}
        ${signalCard('Response Rate', `${((sig.recruiter_response_rate || 0)*100).toFixed(0)}%`, (sig.recruiter_response_rate || 0) >= 0.6 ? 'green' : 'amber')}
        ${signalCard('GitHub Score', sig.github_activity_score === -1 ? 'None' : `${sig.github_activity_score}`, sig.github_activity_score > 40 ? 'green' : '')}
        ${signalCard('Interview Rate', `${((sig.interview_completion_rate || 0)*100).toFixed(0)}%`, (sig.interview_completion_rate || 0) >= 0.7 ? 'green' : 'amber')}
        ${signalCard('Profile %', `${sig.profile_completeness_score || 0}%`, (sig.profile_completeness_score || 0) >= 70 ? 'green' : 'amber')}
        ${signalCard('Work Mode', sig.preferred_work_mode || '?', '')}
        ${signalCard('Salary (LPA)', sig.expected_salary_range_inr_lpa ? `₹${sig.expected_salary_range_inr_lpa.min}–${sig.expected_salary_range_inr_lpa.max}` : '?', '')}
        ${signalCard('Applications/30d', sig.applications_submitted_30d ?? '?', '')}
        ${signalCard('Profile Views', sig.profile_views_received_30d ?? '?', '')}
        ${signalCard('Verified Email', sig.verified_email ? '✓ Yes' : '✗ No', sig.verified_email ? 'green' : 'red')}
        ${signalCard('LinkedIn', sig.linkedin_connected ? '✓ Connected' : '✗ No', sig.linkedin_connected ? 'green' : '')}
      </div>
    </div>
  `;

  // Education
  const edu = c.education || [];
  const eduSection = edu.length ? `
    <div class="detail-section">
      <div class="detail-section-title">Education</div>
      ${edu.map(e => `
        <div style="padding:8px 0;border-bottom:1px solid var(--border);">
          <div style="font-size:0.88rem;font-weight:600;">${escHtml(e.degree || '')} in ${escHtml(e.field_of_study || '')}</div>
          <div style="font-size:0.78rem;color:var(--text-secondary);">
            ${escHtml(e.institution || '')} · ${e.start_year || '?'} – ${e.end_year || '?'}
            <span style="margin-left:8px;padding:2px 7px;border-radius:4px;background:rgba(79,142,247,0.1);font-size:0.65em;color:var(--accent-primary);">
              ${e.tier || 'unknown'}
            </span>
          </div>
        </div>
      `).join('')}
    </div>
  ` : '';

  body.innerHTML = topSection + careerSection + skillsSection + signalSection + eduSection;

  document.getElementById('modal-overlay').classList.add('visible');
}

function signalCard(label, value, colorClass) {
  return `
    <div class="signal-card ${colorClass}">
      <div class="sc-label">${label}</div>
      <div class="sc-value">${escHtml(String(value))}</div>
    </div>
  `;
}

function closeModal(event) {
  if (event && event.target !== document.getElementById('modal-overlay')) return;
  document.getElementById('modal-overlay').classList.remove('visible');
}

// ── Export CSV ──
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
  a.download = `deepfit_submission_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('✅ Submission CSV exported!', 'success');
}

// ── Clear results ──
function clearResults() {
  state.results = null;
  state.filtered = [];
  document.getElementById('results-view').style.display = 'none';
  document.getElementById('empty-state').style.display = 'flex';
  document.getElementById('btn-export').disabled = true;
  document.getElementById('stat-total').textContent = '—';
  document.getElementById('stat-honeypots').textContent = '—';
  document.getElementById('stat-elapsed').textContent = '—';
}

// ── GitHub link ──
function openGitHub() {
  showToast('GitHub repo link would open here.', 'info');
}

// ── Toast ──
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.classList.add('show'), 10);
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 400);
  }, 4000);
}

// ── Utils ──
function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(n) {
  return n >= 1000 ? (n / 1000).toFixed(0) + 'K' : String(n);
}

// Keyboard close modal
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    document.getElementById('modal-overlay').classList.remove('visible');
  }
});

// ── Confetti Animation ──
function fireConfetti() {
  const canvas = document.getElementById('confetti-canvas');
  if (!canvas) return;
  canvas.style.display = 'block';
  const ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;

  const particles = [];
  const colors = ['#4f8ef7', '#8b5cf6', '#10d98e', '#f59e0b', '#ec4899'];
  for (let i = 0; i < 150; i++) {
    particles.push({
      x: canvas.width / 2,
      y: canvas.height / 2 + 50,
      r: Math.random() * 6 + 2,
      dx: Math.random() * 20 - 10,
      dy: Math.random() * -20 - 5,
      color: colors[Math.floor(Math.random() * colors.length)],
      tilt: Math.floor(Math.random() * 10) - 10,
      tiltAngleInc: (Math.random() * 0.07) + 0.05,
      tiltAngle: 0
    });
  }

  let raf;
  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let active = false;
    particles.forEach(p => {
      p.tiltAngle += p.tiltAngleInc;
      p.y += (Math.cos(p.tiltAngle) + 1 + p.r / 2) / 2;
      p.x += Math.sin(p.tiltAngle) * 2;
      p.dy += 0.05; // gravity
      p.x += p.dx;
      p.y += p.dy;
      
      if (p.y <= canvas.height + 20) active = true;

      ctx.beginPath();
      ctx.lineWidth = p.r;
      ctx.strokeStyle = p.color;
      ctx.moveTo(p.x + p.tilt + p.r, p.y);
      ctx.lineTo(p.x + p.tilt, p.y + p.tilt + p.r);
      ctx.stroke();
    });
    if (active) {
      raf = requestAnimationFrame(render);
    } else {
      canvas.style.display = 'none';
      cancelAnimationFrame(raf);
    }
  }
  render();
}

// ── AI JD Enhancer ──
async function enhanceJD() {
  const jdInput = document.getElementById('jd-input');
  const btn = document.getElementById('btn-enhance-jd');
  const jdText = jdInput.value.trim();
  
  if (!jdText) {
    showToast('Paste a job description first to enhance it.', 'error');
    return;
  }
  
  btn.classList.add('loading');
  btn.textContent = '⏳ Thinking...';
  
  try {
    const resp = await fetch('/api/enhance-jd', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jd_text: jdText })
    });
    
    if (!resp.ok) throw new Error('Failed to enhance JD');
    
    const data = await resp.json();
    jdInput.value = data.jd_text;
    state.jdText = data.jd_text;
    
    // Auto-expand textarea if necessary
    jdInput.style.height = 'auto';
    jdInput.style.height = (jdInput.scrollHeight) + 'px';
    
    showToast('✨ JD successfully enhanced!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.classList.remove('loading');
    btn.innerHTML = '✨ Enhance';
  }
}
