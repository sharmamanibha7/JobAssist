(function () {
  'use strict';

  if (typeof pdfjsLib !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  const $ = id => document.getElementById(id);

  function setFetchStatus(msg, isError) {
    const el = $('fetch-status');
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'hint status-inline' + (isError ? ' error' : msg ? ' success' : '');
  }

  function openJobLink() {
    const url = ($('job-link') || {}).value?.trim();
    if (url) window.open(url, '_blank', 'noopener');
  }

  function getTextFromNode(el) {
    if (!el) return '';
    return (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function extractJobDescriptionFromHtml(html, url) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const body = doc.body;
    if (!body) return { text: '', title: '' };

    const selectors = [
      '[data-job-description]',
      '[data-qa="job-description"]',
      '.job-description',
      '.job-description__content',
      '.job-detail',
      '.job-details',
      '.description',
      '.job-content',
      '[class*="jobDescription"]',
      '[class*="JobDescription"]',
      'article',
      'main',
      '[role="main"]',
      '.content__body',
      '.description__text',
      '.show-more-less-html__markup'
    ];

    let best = '';
    let bestLen = 0;
    for (const sel of selectors) {
      try {
        const nodes = doc.querySelectorAll(sel);
        for (const node of nodes) {
          const text = getTextFromNode(node);
          if (text.length > 200 && text.length > bestLen && /requirements|qualifications|experience|responsibilities/i.test(text)) {
            best = text;
            bestLen = text.length;
          }
        }
      } catch (_) {}
    }

    if (!best) {
      const main = doc.querySelector('main') || doc.querySelector('article') || body;
      const text = getTextFromNode(main);
      if (text.length > 150) best = text;
      else best = getTextFromNode(body);
    }

    let title = '';
    const titleSelectors = ['h1', '[data-qa="job-title"]', '.job-title', '.job-detail__title', 'title'];
    for (const sel of titleSelectors) {
      const el = doc.querySelector(sel);
      const t = el ? (el.getAttribute('content') || getTextFromNode(el)) : '';
      if (t && t.length > 2 && t.length < 150 && !/^https?:\/\//.test(t)) {
        title = t.replace(/\s*\|\s*.*$/, '').trim();
        break;
      }
    }
    if (!title) title = (doc.querySelector('title') && doc.querySelector('title').textContent) || '';

    return { text: best, title };
  }

  function fetchJobDescriptionFromUrl(url) {
    setFetchStatus('Fetching…');
    const proxyUrl = 'https://corsproxy.io/?' + encodeURIComponent(url);
    return fetch(proxyUrl, { mode: 'cors' })
      .then(r => {
        if (!r.ok) throw new Error('Could not load page: ' + r.status);
        return r.text();
      })
      .then(html => {
        const { text, title } = extractJobDescriptionFromHtml(html, url);
        if (!text || text.length < 100) throw new Error('Could not find job description on this page. Try pasting it manually.');
        const ta = $('jd-text');
        if (ta) ta.value = text;
        window._lastJobTitle = title;
        setFetchStatus('Job description extracted. You can edit the text below.');
      })
      .catch(err => {
        setFetchStatus(err.message || 'Fetch failed. Paste the job description manually.', true);
        throw err;
      });
  }

  function onFetchLink() {
    const url = ($('job-link') || {}).value?.trim();
    if (!url) { setFetchStatus('Enter a job link first.', true); return; }
    const btn = $('fetch-link');
    if (btn) { btn.disabled = true; }
    fetchJobDescriptionFromUrl(url)
      .finally(() => { if (btn) btn.disabled = false; });
  }

  function readResumeFile(file) {
    return new Promise((resolve, reject) => {
      const name = (file.name || '').toLowerCase();
      if (name.endsWith('.txt')) {
        const r = new FileReader();
        r.onload = () => resolve(r.result || '');
        r.onerror = () => reject(new Error('Could not read file'));
        r.readAsText(file, 'UTF-8');
        return;
      }
      if (name.endsWith('.pdf')) {
        const r = new FileReader();
        r.onload = () => {
          const typed = new Uint8Array(r.result);
          pdfjsLib.getDocument(typed).promise
            .then(pdf => {
              const pages = [];
              for (let i = 1; i <= pdf.numPages; i++) pages.push(pdf.getPage(i));
              return Promise.all(pages);
            })
            .then(pages => {
              return Promise.all(pages.map(p => p.getTextContent().then(tc => tc.items.map(it => it.str).join(' '))));
            })
            .then(texts => resolve(texts.join('\n')))
            .catch(reject);
        };
        r.readAsArrayBuffer(file);
        return;
      }
      reject(new Error('Use a .txt or .pdf file'));
    });
  }

  function normalize(s) {
    return (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function extractBulletPhrases(text) {
    const lines = text.split(/\n/).map(l => l.replace(/^[\s•\-*]\s*|\d+\.\s*/g, '').trim()).filter(Boolean);
    const phrases = [];
    for (const line of lines) {
      const parts = line.split(/[,;]|\s+and\s+|\s+or\s+/i).map(p => normalize(p)).filter(p => p.length > 2);
      phrases.push(...parts);
    }
    return [...new Set(phrases)];
  }

  function findSectionLines(fullText, sectionNames) {
    const lower = fullText.toLowerCase();
    const out = [];
    for (const name of sectionNames) {
      const idx = lower.indexOf(name);
      if (idx === -1) continue;
      const after = fullText.slice(idx + name.length);
      const nextSection = after.search(/\n\s*\n|[A-Za-z][a-z]*\s*(?:requirements|qualifications|preferred|skills|experience)/i);
      const block = nextSection === -1 ? after : after.slice(0, nextSection);
      out.push(block);
    }
    return out.join('\n');
  }

  function parseJD(jdText) {
    const normalized = normalize(jdText);
    const requiredSection = findSectionLines(jdText, [
      'requirements', 'required', 'must have', 'must have', 'qualifications', 'what you bring', 'what we need'
    ]);
    const preferredSection = findSectionLines(jdText, [
      'preferred', 'nice to have', 'bonus', 'pluses', 'would be great'
    ]);

    let required = extractBulletPhrases(requiredSection);
    let preferred = extractBulletPhrases(preferredSection);

    if (required.length === 0 && preferred.length === 0) {
      const bullets = jdText.split(/\n/).filter(l => /^[\s•\-*]\s*|\d+\./.test(l) || l.trim().length > 20);
      const allPhrases = extractBulletPhrases(bullets.join('\n'));
      const criticalWords = ['required', 'must', 'essential', 'need', 'experience with', 'proficient', 'knowledge of'];
      required = allPhrases.filter(p => criticalWords.some(w => p.includes(w))) || allPhrases.slice(0, Math.ceil(allPhrases.length / 2));
      preferred = allPhrases.filter(p => !required.includes(p));
    }

    const allPhrasesFromJD = extractBulletPhrases(jdText);
    const requiredSet = new Set(required.map(normalize));
    const preferredSet = new Set(preferred.map(normalize));
    for (const p of allPhrasesFromJD) {
      const n = normalize(p);
      if (n.length < 4) continue;
      if (!requiredSet.has(n) && !preferredSet.has(n)) {
        if (/required|must|essential|proficient|experience|ability/i.test(p)) requiredSet.add(n);
        else preferredSet.add(n);
      }
    }

    return {
      required: [...requiredSet].filter(Boolean),
      preferred: [...preferredSet].filter(Boolean),
      allPhrases: [...new Set(allPhrasesFromJD.map(normalize).filter(s => s.length > 3))]
    };
  }

  function phraseMatchesResume(phrase, resumeNorm) {
    if (!resumeNorm) return false;
    if (resumeNorm.includes(phrase)) return true;
    const words = phrase.split(/\s+/).filter(w => w.length > 1);
    const matchCount = words.filter(w => resumeNorm.includes(w)).length;
    return words.length <= 2 ? matchCount === words.length : matchCount >= Math.ceil(words.length * 0.6);
  }

  function analyze(jdText, resumeText) {
    const parsed = parseJD(jdText);
    const resumeNorm = normalize(resumeText);

    const matched_skills = [];
    const missing_critical = [];
    const missing_nice_to_have = [];

    for (const s of parsed.required) {
      if (phraseMatchesResume(s, resumeNorm)) matched_skills.push(s);
      else missing_critical.push(s);
    }
    for (const s of parsed.preferred) {
      if (parsed.required.includes(s)) continue;
      if (phraseMatchesResume(s, resumeNorm)) matched_skills.push(s);
      else missing_nice_to_have.push(s);
    }

    const keywords_to_add = [...missing_critical, ...missing_nice_to_have].slice(0, 20);

    const totalWeight = parsed.required.length * 2 + parsed.preferred.length;
    const matchedWeight = (parsed.required.length - missing_critical.length) * 2 + (parsed.preferred.length - missing_nice_to_have.length);
    const overall_fit_score = totalWeight > 0 ? Math.round((matchedWeight / totalWeight) * 100) : 0;

    return {
      matched_skills: [...new Set(matched_skills)],
      missing_critical,
      missing_nice_to_have,
      keywords_to_add,
      overall_fit_score
    };
  }

  function fitLabel(score) {
    if (score >= 75) return { label: 'Great match', class: 'great' };
    if (score >= 45) return { label: 'Good match', class: 'good' };
    return { label: 'Poor match', class: 'poor' };
  }

  function renderResults(data) {
    const section = $('results-section');
    if (!section) return;
    section.classList.remove('hidden');

    const badge = $('fit-badge');
    const scoreEl = $('fit-score');
    const { label, class: c } = fitLabel(data.overall_fit_score);
    if (badge) { badge.textContent = label; badge.className = 'fit-badge ' + c; }
    if (scoreEl) scoreEl.textContent = data.overall_fit_score + '% match';

    const list = (arr, id) => {
      const el = $(id);
      if (!el) return;
      el.innerHTML = '';
      const items = arr && arr.length ? arr : [];
      if (items.length === 0) {
        const li = document.createElement('li');
        li.textContent = '—';
        li.classList.add('empty');
        el.appendChild(li);
      } else {
        items.forEach(s => {
          const li = document.createElement('li');
          li.textContent = s;
          el.appendChild(li);
        });
      }
    };
    list((data.matched_skills || []).slice(0, 10), 'matched-skills');
    list((data.missing_critical || []).slice(0, 10), 'missing-critical');
    list((data.missing_nice_to_have || []).slice(0, 10), 'missing-nice');
    const kw = (data.keywords_to_add || []).slice(0, 15);
    list(kw, 'keywords-to-add');

    const qBlock = $('interview-questions');
    if (qBlock) { qBlock.classList.add('hidden'); qBlock.innerHTML = ''; }
  }

  function inferJobTitle(jdText) {
    const firstLines = (jdText || '').split(/\n/).map(l => l.trim()).filter(Boolean).slice(0, 5);
    for (const line of firstLines) {
      if (line.length > 10 && line.length < 120 && !/^https?:\/\//.test(line) && /[A-Z]/.test(line)) {
        const cleaned = line.replace(/\s*[-–|]\s*.*$/, '').trim();
        if (cleaned.length > 5) return cleaned;
      }
    }
    return window._lastJobTitle || 'this role';
  }

  function generateInterviewQuestions(jdText, data) {
    const role = inferJobTitle(jdText);
    const skills = [...(data.matched_skills || []), ...(data.missing_critical || []), ...(data.missing_nice_to_have || [])];
    const questions = [];

    questions.push('Tell me about yourself and why you’re interested in the ' + role + ' position.');
    questions.push('What drew you to this ' + role + ' role and our company?');
    questions.push('Describe a recent project or responsibility that’s most relevant to this ' + role + ' position.');
    questions.push('As a ' + role + ', how do you usually prioritize when you have multiple deadlines?');
    questions.push('Tell me about a time you had a disagreement with a colleague and how you resolved it.');
    questions.push('Where do you see yourself in 3–5 years, and how does this ' + role + ' fit in?');
    questions.push('What’s your strongest skill for this ' + role + ' and how have you applied it?');
    questions.push('What’s one area you’re working to improve, and how would that affect your work as a ' + role + '?');
    questions.push('Do you have any questions for us about the ' + role + ' or the team?');

    skills.slice(0, 12).forEach(s => {
      questions.push('For this ' + role + ' role, tell me about your experience with ' + s + '.');
      questions.push('How would you apply ' + s + ' in the day-to-day work of this position?');
    });

    return [...new Set(questions)].slice(0, 18);
  }

  function runAnalysis() {
    const jdText = ($('jd-text') || {}).value?.trim();
    const fileInput = $('resume-file');
    const file = fileInput?.files?.[0];

    if (!jdText) { alert('Enter a job link and click "Extract job description" first.'); return; }
    if (!file) { alert('Please upload your resume (PDF or TXT).'); return; }

    const btn = $('analyze-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Analyzing…'; }

    window._lastJD = jdText;
    readResumeFile(file)
      .then(resumeText => {
        window._lastAnalysis = analyze(jdText, resumeText);
        renderResults(window._lastAnalysis);
      })
      .catch(err => alert(err.message || 'Could not read resume.'))
      .finally(() => {
        if (btn) { btn.disabled = false; btn.textContent = 'Analyze fit'; }
      });
  }

  function onGenerateQuestions() {
    if (!window._lastAnalysis || !window._lastJD) return;
    const questions = generateInterviewQuestions(window._lastJD, window._lastAnalysis);
    const block = $('interview-questions');
    if (!block) return;
    block.classList.remove('hidden');
    block.innerHTML = '<ol>' + questions.map(q => '<li>' + escapeHtml(q) + '</li>').join('') + '</ol>';
  }

  function escapeHtml(s) {
    const div = document.createElement('div');
    div.textContent = s;
    return div.innerHTML;
  }

  $('fetch-link')?.addEventListener('click', onFetchLink);
  $('open-link')?.addEventListener('click', openJobLink);
  $('analyze-btn')?.addEventListener('click', runAnalysis);
  $('gen-questions-btn')?.addEventListener('click', onGenerateQuestions);

  $('resume-file')?.addEventListener('change', function () {
    const span = $('resume-name');
    if (span) span.textContent = this.files?.[0]?.name || 'No file chosen';
  });
})();
