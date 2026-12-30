// Alberto Bedeschi — Learning Lab & Micro-LMS Engine (Offline-First, Protetto e Estensibile)
(function () {
  'use strict';

  const STORAGE_KEYS = {
    courses: 'alberto_lms_courses_v2',
    progress: 'alberto_lms_progress',
    reflections: 'alberto_lms_reflections',
    xapi: 'alberto_lms_xapi_log',
    progressBackupV1: 'alberto_lms_progress_v1_backup',
    reflectionsBackupV1: 'alberto_lms_reflections_v1_backup',
    migrationMeta: 'alberto_lms_migration_meta'
  };

  const VALID_STEP_TYPES = ['text', 'video', 'audio', 'flashcard', 'game', 'reflection', 'quiz', 'completion'];
  const STEP_TYPE_LABELS = {
    text: 'Testo',
    video: 'Video',
    audio: 'Audio',
    flashcard: 'Flashcard',
    game: 'Scenario',
    reflection: 'Riflessione',
    quiz: 'Quiz',
    completion: 'Conclusione'
  };

  const BLOOM_LEVELS = ['Ricordare', 'Comprendere', 'Applicare', 'Analizzare', 'Valutare', 'Creare'];
  const DEFAULT_REFLECTION_MIN_CHARS = 10;

  // =========================================================
  // HELPERS: URL, SICUREZZA, STORAGE, FORMATTING
  // =========================================================
  function deepClone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function isSafeResourceUrl(url) {
    if (url === null || url === undefined) return true;
    const trimmed = String(url).trim().replace(/[\t\r\n]/g,'');
    if (!trimmed) return true;
    if (/^(javascript|vbscript|file):/i.test(trimmed)) return false;
    if (/^radura-media:\/\//i.test(trimmed)) {
      return /^radura-media:\/\/[A-Za-z0-9_-]{3,80}$/i.test(trimmed);
    }
    if (/^data:/i.test(trimmed)) {
      return /^data:image\/(png|jpeg|jpg|webp|gif);/i.test(trimmed);
    }
    return true;
  }

  function isMediaUri(url) {
    return /^radura-media:\/\/[A-Za-z0-9_-]{3,80}$/i.test(String(url || '').trim());
  }

  function extractMediaId(url) {
    const m = String(url || '').trim().match(/^radura-media:\/\/([A-Za-z0-9_-]{3,80})$/i);
    return m ? m[1] : null;
  }

  function formatFileSize(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '0 KB';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace('.', ',')} KB`;
    return `${(n / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
  }

  function convertPlainMarkupToHtml(raw) {
    const normalized = String(raw || '').replace(/\r\n/g, '\n');
    // Se il testo contiene già markup HTML (strutturato o inline), lo sanifichiamo direttamente.
    if (/<\s*(p|ul|ol|li|div|h[1-6]|blockquote|table|pre|br|strong|b|em|i|u|code|a|span|mark|small)\b/i.test(normalized)) {
      return normalized;
    }
    const inlineFmt = (line) => {
      return escapeHtml(line)
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
        .replace(/`([^`]+)`/g, '<code>$1</code>');
    };
    const blocks = normalized.split(/\n{2,}/);
    const out = [];
    blocks.forEach(block => {
      const trimmed = block.trim();
      if (!trimmed) return;
      const lines = trimmed.split('\n').map(l => l.trim()).filter(Boolean);
      if (lines.every(l => /^[-*]\s+/.test(l))) {
        out.push('<ul>' + lines.map(l => `<li>${inlineFmt(l.replace(/^[-*]\s+/, ''))}</li>`).join('') + '</ul>');
      } else if (lines.every(l => /^>\s?/.test(l))) {
        out.push(`<div class="callout-quote">${lines.map(l => inlineFmt(l.replace(/^>\s?/, ''))).join('<br>')}</div>`);
      } else {
        out.push(`<p>${lines.map(inlineFmt).join('<br>')}</p>`);
      }
    });
    return out.join('');
  }

  function lessonMarkup(value) {
    const template=document.createElement('template');
    template.innerHTML=convertPlainMarkupToHtml(String(value??''));
    for(const node of template.content.querySelectorAll('*')){
      if(!node.matches('p,br,hr,b,strong,i,em,u,small,mark,sup,sub,h2,h3,h4,h5,blockquote,code,pre,ol,ul,li,div,span,a,table,thead,tbody,tr,th,td')){
        node.replaceWith(document.createTextNode(node.textContent));
        continue;
      }
      const href=node.getAttribute('href');
      const target=node.getAttribute('target');
      const classes=[...node.classList].filter(c=>['callout-quote','objectives-list-step','objective-item','bloom-tag'].includes(c));
      for(const attr of [...node.attributes])node.removeAttribute(attr.name);
      if(classes.length)node.classList.add(...classes);
      if(node.matches('a') && href && isSafeResourceUrl(href)){
        node.setAttribute('href',href);
        if(target==='_blank'){node.target='_blank';node.rel='noopener'}
      }
    }
    return template.innerHTML;
  }

  function isExternalUrl(url) {
    return /^https?:\/\//i.test(String(url || '').trim());
  }

  function isValidCourseId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id);
  }

  function slugifyId(input) {
    const base = String(input || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    return base || ('modulo-' + Date.now());
  }

  function makeUniqueCourseId(desired, excludeIdx = -1) {
    let base = slugifyId(desired);
    const existing = new Set(courses.filter((_, i) => i !== excludeIdx).map(c => c.id));
    if (!existing.has(base)) return base;
    let n = 2;
    while (existing.has(`${base}-${n}`)) n++;
    return `${base}-${n}`;
  }

  function isValidStepId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);
  }

  function generateUniqueStepId(course, baseHint = 'attivita') {
    const existing = new Set(
      ((course && Array.isArray(course.steps)) ? course.steps : [])
        .map(s => s && s.id)
        .filter(Boolean)
    );
    const cleanBase = slugifyId(baseHint).slice(0, 36) || 'attivita';
    const rand = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID().slice(0, 6)
      : Math.random().toString(36).slice(2, 8);
    let candidate = `${cleanBase}-${rand}`;
    let n = 2;
    while (existing.has(candidate)) {
      candidate = `${cleanBase}-${rand}-${n}`;
      n++;
    }
    return candidate;
  }

  function ensureCourseStepIds(course, options = {}) {
    if (!course || !Array.isArray(course.steps)) return course;
    const forceNew = Boolean(options.forceNew);
    const seen = new Set();
    course.steps.forEach((step, idx) => {
      if (!step || typeof step !== 'object') return;
      const rawId = typeof step.id === 'string' ? step.id.trim() : '';
      if (!forceNew && isValidStepId(rawId) && !seen.has(rawId)) {
        step.id = rawId;
        seen.add(rawId);
      } else {
        const hint = `${course.id ? course.id.slice(0, 12) : 'corso'}-s${idx + 1}`;
        let nextId = slugifyId(hint);
        if (forceNew || seen.has(nextId)) {
          nextId = generateUniqueStepId({ steps: Array.from(seen, id => ({ id })) }, hint);
        }
        step.id = nextId;
        seen.add(nextId);
      }
    });
    return course;
  }

  function getStepById(course, stepId) {
    if (!course || !Array.isArray(course.steps) || !stepId) return { step: null, index: -1 };
    const index = course.steps.findIndex(s => s && s.id === stepId);
    return { step: index >= 0 ? course.steps[index] : null, index };
  }

  function getStepRefKey(courseId, step) {
    const sid = step && step.id ? step.id : 'step';
    return `${courseId}::${sid}`;
  }

  function getLegacyStepKey(courseId, idx) {
    return `${courseId}_step_${idx}`;
  }

  function formatSeconds(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '';
    const total = Math.round(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function isQuotaError(err) {
    if (!err) return false;
    return (
      err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 ||
      err.code === 1014 ||
      /quota/i.test(String(err.message || ''))
    );
  }

  // La demo autore usa soltanto il catalogo distribuito e i file della sessione.
  function storageRead(key) {
    if (authorDemoMode) return { ok: true, value: null };
    try {
      const value = localStorage.getItem(key);
      return { ok: true, value, error: null, unavailable: false };
    } catch (err) {
      return { ok: false, value: null, error: err, unavailable: true };
    }
  }

  function storageWrite(key, value) {
    if (authorDemoMode) return { ok: true, skipped: true };
    try {
      localStorage.setItem(key, value);
      return { ok: true, error: null, quotaExceeded: false, unavailable: false };
    } catch (err) {
      const quota = isQuotaError(err);
      return { ok: false, error: err, quotaExceeded: quota, unavailable: !quota };
    }
  }

  function storageRemove(key) {
    if (authorDemoMode) return { ok: true, skipped: true };
    try {
      localStorage.removeItem(key);
      return { ok: true, error: null };
    } catch (err) {
      return { ok: false, error: err };
    }
  }

  // Video URL to Embed Formatter (YouTube, Vimeo, direct MP4/WebM/MOV/Ogg)
  function formatVideoEmbed(url) {
    if (!url || typeof url !== 'string' || !url.trim()) return null;
    const trimmed = url.trim();
    if (!isSafeResourceUrl(trimmed)) return null;

    const ytMatch = trimmed.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i);
    if (ytMatch && ytMatch[1]) {
      return `https://www.youtube.com/embed/${ytMatch[1]}`;
    }

    const vimeoMatch = trimmed.match(/vimeo\.com\/(?:channels\/(?:\w+\/)?|groups\/([^\/]*)\/videos\/|album\/(\d+)\/video\/|)(\d+)/i);
    if (vimeoMatch && vimeoMatch[3]) {
      return `https://player.vimeo.com/video/${vimeoMatch[3]}`;
    }

    return trimmed;
  }

  function isDirectVideoFile(url) {
    const clean = String(url || '').split('?')[0].split('#')[0].toLowerCase();
    return clean.endsWith('.mp4') || clean.endsWith('.webm') || clean.endsWith('.mov') || clean.endsWith('.ogg') || clean.endsWith('.m4v');
  }

  function showToast(msg, type = 'success', duration = 3600) {
    if (window.ui && window.ui.toast) {
      window.ui.toast(msg, type, duration);
    } else {
      console.log(`[LMS ${type}] ${msg}`);
    }
  }

  function isReducedMotionActive() {
    if (document.documentElement.classList.contains('quiet')) return true;
    try {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  }

  function sanitizeCourseUrlParam(courseId) {
    try {
      const url = new URL(location.href);
      if (courseId && (currentMode!=='editor'||authorOpen)) url.searchParams.set('course', courseId);
      history.replaceState(null, '', url);
    } catch {}
  }

  // Default Courses Database (sincronizzato da genera.py con portfolio_topografico/courses.json)
  const defaultCourses = [
  {
    "id": "corso-clark-mayer",
    "title": "Scienza dell'Apprendimento Digitale & Principi di Clark & Mayer",
    "category": "Instructional Design & E-Learning",
    "badge": "Modulo 1 · Mobile-First Microlearning",
    "badgeImage": "moduli-formativi/corso-clark-mayer/badge_certified_id.png",
    "infographicUrl": "moduli-formativi/corso-clark-mayer/scienza_apprendimento_digitale.png",
    "objectives": [
      {
        "bloom": "Comprendere",
        "text": "Distinguere l'architettura cognitiva della memoria (di lavoro vs a lungo termine) e prevenire l'essential overload."
      },
      {
        "bloom": "Applicare",
        "text": "Applicare il Principio di Segmentazione progettando unità di microlearning autonome a ritmo controllato dal discente."
      },
      {
        "bloom": "Valutare",
        "text": "Valutare l'efficacia di un corso e-learning tramite il Principio di Coerenza, eliminando elementi grafici e sonori estranei."
      }
    ],
    "steps": [
      {
        "id": "cm-01-obiettivi",
        "type": "text",
        "title": "1. Obiettivi Formativi & Tassonomia di Bloom",
        "badge": "Fase Iniziale · Quadro delle Competenze",
        "text": "<p>Benvenuto nel modulo di <strong>Mobile-First Microlearning</strong> dedicato all'evidence-based instructional design (Clark & Mayer). Prima di iniziare la visione delle pillole video, ecco i traguardi didattici categorizzati secondo la <strong>Tassonomia di Bloom</strong>:</p><div class='objectives-list-step'><div class='objective-item'><span class='bloom-tag'>Comprendere</span><span>Distinguere l'architettura cognitiva della memoria (di lavoro vs a lungo termine) e prevenire il sovraccarico essenziale (<em>essential overload</em>).</span></div><div class='objective-item'><span class='bloom-tag'>Applicare</span><span>Applicare il Principio di Segmentazione progettando unità didattiche autonome (<em>chunking</em>) fruite a ritmo controllato dal discente.</span></div><div class='objective-item'><span class='bloom-tag'>Valutare</span><span>Valutare storyboards e materiali digitali applicando il Principio di Coerenza, eliminando grafica decorativa e stimoli estranei.</span></div></div><div class='callout-quote'>🎯 <strong>Architettura del percorso:</strong> Ogni argomento è strutturato in una sequenza rigorosa: video pillola verticale, approfondimento teorico, flashcard di active retrieval, quiz situazionale e riflessione metacognitiva.</div>"
      },
      {
        "id": "cm-02-video-carico-cognitivo",
        "type": "video",
        "title": "2. Video 1: Il Carico Cognitivo & La Memoria",
        "badge": "Pillola 1 · Mobile-First (9:16)",
        "videoTitle": "Architettura Cognitiva: Memoria di Lavoro vs Lungo Termine",
        "videoDuration": "00:45",
        "videoUrl": "moduli-formativi/corso-clark-mayer/video1_carico_cognitivo.mp4",
        "isVertical": true
      },
      {
        "id": "cm-03-quadro-carico-cognitivo",
        "type": "text",
        "title": "3. Quadro Didattico: Carico Cognitivo & Memoria",
        "badge": "Fase 1 · Approfondimento Concettuale",
        "text": "<p>L'architettura cognitiva dell'apprendimento (<strong>Clark & Mayer</strong>) individua due strutture mentali cardine per la formazione digitale:</p><ul><li><strong>Memoria di Lavoro:</strong> ha una capacità strettamente limitata (può gestire solo pochissimi elementi simultanei) ed è volatile ed effimera nel tempo.</li><li><strong>Memoria a Lungo Termine:</strong> è l'archivio permanente che immagazzina schemi mentali e competenze consolidate.</li></ul><div class='callout-quote'>⚠️ <strong>Essential Overload:</strong> Quando un corso digitale inonda la memoria di lavoro con un flusso ininterrotto di nozioni prima che abbia avuto il tempo di organizzarle, si verifica un blocco cognitivo immediato che annulla la ritenzione.</div>"
      },
      {
        "id": "cm-04-flashcard-memoria",
        "type": "flashcard",
        "title": "4. Flashcard: Memoria di Lavoro vs Lungo Termine",
        "badge": "Fase 1 · Consolidamento Rapido",
        "frontText": "🧠 Perché un corso e-learning denso di nozioni continue provoca 'Essential Overload'?",
        "backText": "Perché la memoria di lavoro ha una capacità ridotta ed è effimera. Senza pause e attivatori per trasferire i dati nella memoria a lungo termine, le informazioni non vengono assimilate e decadono rapidamente.",
        "tip": "Clicca sulla card (o premi Spazio) per ruotarla e verificare la tua comprensione."
      },
      {
        "id": "cm-05-quiz-architettura",
        "type": "quiz",
        "title": "5. Quiz di Verifica: Architettura Cognitiva",
        "badge": "Fase 1 · Verifica Formativa",
        "question": "Secondo Clark e Mayer, quale strategia didattica previene il sovraccarico essenziale (essential overload)?",
        "options": [
          {
            "text": "Condensare tutti i concetti chiave in un'unica lezione intensiva da 30 minuti, così il discente ottiene una visione completa senza interruzioni.",
            "correct": false,
            "feedback": "❌ Non corretto: un flusso continuo da 30 minuti supera la capacità della memoria di lavoro, provocando sovraccarico e calo di attenzione."
          },
          {
            "text": "Strutturare il contenuto in nuclei graduali, permettendo alla memoria di lavoro di elaborare e integrare ogni concetto prima di proseguire.",
            "correct": true,
            "feedback": "✅ <strong>Esatto!</strong> Rispettare i limiti della memoria di lavoro favorisce l'organizzazione degli schemi e il passaggio alla memoria a lungo termine."
          },
          {
            "text": "Mantenere una densità elevata di nozioni ma aggiungere musica ritmata ed effetti visivi per sostenere la motivazione durante l'ascolto.",
            "correct": false,
            "feedback": "❌ Non corretto: stimoli non pertinenti aumentano il carico cognitivo estraneo e peggiorano la comprensione."
          }
        ]
      },
      {
        "id": "cm-06-riflessione-carico",
        "type": "reflection",
        "title": "6. Riflessione Metacognitiva: Il Tuo Carico Cognitivo",
        "badge": "Fase 1 · Diario Metacognitivo",
        "prompt": "✍️ <strong>Spazio di Auto-Valutazione:</strong> Pensa a un corso o a un manuale tecnico che hai studiato recentemente. In quale momento hai avvertito saturazione cognitiva e cosa avrebbe potuto fare il formatore per evitarla?",
        "placeholder": "Annota qui la tua riflessione personale (viene salvata in automatico nel tuo browser)..."
      },
      {
        "id": "cm-07-video-segmentazione",
        "type": "video",
        "title": "7. Video 2: Il Principio di Segmentazione (Microlearning)",
        "badge": "Pillola 2 · Mobile-First (9:16)",
        "videoTitle": "Segmenting Principle: Scomposizione in Unità Autonome",
        "videoDuration": "00:48",
        "videoUrl": "moduli-formativi/corso-clark-mayer/video2_segmentazione.mp4",
        "isVertical": true
      },
      {
        "id": "cm-08-quadro-segmentazione",
        "type": "text",
        "title": "8. Quadro Didattico: Il Principio di Segmentazione",
        "badge": "Fase 2 · Approfondimento Concettuale",
        "text": "<p><strong>Il Principio di Segmentazione (Segmenting Principle):</strong> Clark e Mayer dimostrano che le persone apprendono meglio quando una materia complessa è suddivisa in <em>brevi unità didattiche autonome (chunking)</em> fruite al ritmo controllato dal discente (<em>learner-paced</em>).</p><div class='callout-quote'>⏱️ <strong>Il potere del Microlearning:</strong> Permettere allo studente di decidere quando passare al blocco successivo offre il tempo indispensabile per elaborare ciascun concetto prima di accogliere nuove nozioni.</div>"
      },
      {
        "id": "cm-09-flashcard-segmentazione",
        "type": "flashcard",
        "title": "9. Flashcard: Segmentazione & Chunking",
        "badge": "Fase 2 · Consolidamento Rapido",
        "frontText": "🧩 In che modo la segmentazione (chunking) rende il microlearning efficace e memorabile?",
        "backText": "Scomponendo compiti complessi in unità indipendenti a ritmo autonomo, il discente non subisce un flusso passivo: ha il tempo di riflettere e consolidare ogni singolo schema prima di procedere.",
        "tip": "Gira la flashcard per verificare il principio pedagogico del chunking."
      },
      {
        "id": "cm-10-quiz-segmentazione",
        "type": "quiz",
        "title": "10. Quiz di Progettazione: Applicare la Segmentazione",
        "badge": "Fase 2 · Verifica Formativa",
        "question": "Un'azienda ti commissiona un corso su una procedura complessa. Come applichi il Principio di Segmentazione?",
        "options": [
          {
            "text": "Mostri l'intera procedura in un'unica video-lezione continua da 40 minuti.",
            "correct": false,
            "feedback": "❌ Non corretto: viola il principio di segmentazione e sovraccarica il discente."
          },
          {
            "text": "Scomponi il percorso in micro-pillole da 1-2 minuti focalizzate su singoli task, con navigazione controllata dal discente.",
            "correct": true,
            "feedback": "✅ <strong>Risposta Corretta!</strong> La scomposizione modulare a ritmo autonomo azzera il sovraccarico e massimizza la memorizzazione operativa."
          },
          {
            "text": "Invii un unico documento PDF da 80 pagine invitando i colleghi a leggerlo autonomamente.",
            "correct": false,
            "feedback": "❌ Non corretto: manca la mediazione didattica e la gradualità interattiva."
          }
        ]
      },
      {
        "id": "cm-11-riflessione-chunking",
        "type": "reflection",
        "title": "11. Riflessione Metacognitiva: Scomporre la Complessità",
        "badge": "Fase 2 · Diario Metacognitivo",
        "prompt": "✍️ <strong>Laboratorio di Chunking:</strong> Individua una competenza complessa che insegni o usi nel tuo lavoro. Come la suddivideresti in 3 micro-moduli da 1 minuto ciascuno?",
        "placeholder": "Descrivi i tuoi 3 micro-chunk e la loro logica sequenziale..."
      },
      {
        "id": "cm-12-video-coerenza",
        "type": "video",
        "title": "12. Video 3: Il Principio di Coerenza (Eliminare il Superfluo)",
        "badge": "Pillola 3 · Mobile-First (9:16)",
        "videoTitle": "Coherence Principle: Eliminare Stimoli Estranei e Grafica Inutile",
        "videoDuration": "00:46",
        "videoUrl": "moduli-formativi/corso-clark-mayer/video3_coerenza.mp4",
        "isVertical": true
      },
      {
        "id": "cm-13-quadro-coerenza",
        "type": "text",
        "title": "13. Quadro Didattico: Il Principio di Coerenza",
        "badge": "Fase 3 · Approfondimento Concettuale",
        "text": "<p><strong>Il Principio di Coerenza (Coherence Principle):</strong> Clark e Mayer spiegano perché nei corsi e-learning è fondamentale eliminare grafica puramente decorativa, testi ridondanti e musiche di sottofondo inutili.</p><div class='callout-quote'>✂️ <strong>Eliminare gli stimoli estranei:</strong> Gli elementi visivi o sonori non pertinenti generano <em>carico cognitivo estraneo</em>, affaticando la mente dello studente e riducendo drasticamente la capacità di comprendere i contenuti centrali.</div>"
      },
      {
        "id": "cm-14-flashcard-coerenza",
        "type": "flashcard",
        "title": "14. Flashcard: Il Principio di Coerenza",
        "badge": "Fase 3 · Consolidamento Rapido",
        "frontText": "✂️ Perché nei corsi digitali è fondamentale eliminare grafica puramente decorativa e musica di sottofondo inutile?",
        "backText": "Perché generano 'carico cognitivo estraneo'. Il cervello dello studente è costretto a spendere energia mentale per ignorare gli stimoli irrilevanti, riducendo la capacità di comprendere e memorizzare i contenuti centrali.",
        "tip": "Gira la flashcard per analizzare il ruolo del carico cognitivo estraneo."
      },
      {
        "id": "cm-15-quiz-coerenza",
        "type": "quiz",
        "title": "15. Quiz di Revisione Didattica: Applicare la Coerenza",
        "badge": "Fase 3 · Verifica Formativa",
        "question": "Durante la revisione dello storyboard di un corso digitale, noti schermate cariche di illustrazioni decorative, testo ridondante e musica di sottofondo continua. Come intervieni?",
        "options": [
          {
            "text": "Mantieni tutto invariato perché gli stimoli visivi e sonori rendono la lezione più accattivante.",
            "correct": false,
            "feedback": "❌ Non corretto: gli stimoli decorativi causano l'effetto 'seductive details' e riducono l'apprendimento."
          },
          {
            "text": "Elimini le illustrazioni decorative, rimuovi la musica di sottofondo e ripulisci il testo per focalizzare l'attenzione sui contenuti centrali.",
            "correct": true,
            "feedback": "✅ <strong>Esatto!</strong> Il Principio di Coerenza impone di eliminare qualsiasi elemento che non supporti direttamente l'obiettivo pedagogico."
          },
          {
            "text": "Aggiungi ulteriori effetti sonori per ogni interazione dell'utente.",
            "correct": false,
            "feedback": "❌ Non corretto: aumenta ulteriormente il rumore cognitivo estraneo."
          }
        ]
      },
      {
        "id": "cm-16-riflessione-coerenza",
        "type": "reflection",
        "title": "16. Riflessione Metacognitiva: Caccia al Carico Estraneo",
        "badge": "Fase 3 · Diario Metacognitivo",
        "prompt": "✍️ <strong>Audit di Coerenza:</strong> Pensa a un materiale e-learning, slide o video in cui hai notato elementi decorativi o ridondanti. Quale elemento avresti tagliato e perché?",
        "placeholder": "Condividi la tua analisi critica..."
      },
      {
        "id": "cm-17-completamento",
        "type": "completion",
        "title": "17. Completamento & Certificazione",
        "badge": "Traguardo Finale · Competenze Validate",
        "badgeImage": "moduli-formativi/corso-clark-mayer/badge_certified_id.png",
        "text": "<p>Hai completato con successo l'intero percorso didattico sequenziale, dimostrando padronanza dell'architettura della memoria, del Principio di Segmentazione e del Principio di Coerenza secondo l'evidence-based design di <strong>Clark & Mayer</strong>.</p>"
      }
    ]
  },
  {
    "id": "corso-dinosauri-learning-object",
    "title": "Dai Fossili alle Piume · Dinosauri ed Evoluzione",
    "category": "Didattica Primaria & Learning Object (BES)",
    "badge": "Modulo 2 · Progetto K-12 & Illustrazioni Originali",
    "badgeImage": "moduli-formativi/corso-dinosauri-learning-object/badge_giovane_paleontologo.png",
    "infographicUrl": "moduli-formativi/corso-dinosauri-learning-object/copertina_dai_fossili_alle_piume.jpg",
    "objectives": [
      {
        "bloom": "Comprendere",
        "text": "Distinguere le tre ere geologiche del Mesozoico (Triassico, Giurassico, Cretacico) e l'importanza dei fossili per ricostruire la vita del passato."
      },
      {
        "bloom": "Analizzare",
        "text": "Comprendere la funzione biologica originaria delle piume nei dinosauri (termoregolazione e protezione) prima dello sviluppo del volo."
      },
      {
        "bloom": "Valutare",
        "text": "Riconoscere l'Archaeopteryx come anello di congiunzione anatomico tra dinosauri e uccelli moderni (ossa cave, sterno carenato, ali)."
      }
    ],
    "steps": [
      {
        "id": "dino-01-scheda",
        "type": "text",
        "title": "1. Inquadramento Pedagogico & Scheda del Learning Object",
        "badge": "Fase 1 · Progettazione & Target",
        "text": "<p>Benvenuto nel Learning Object <strong>Dai Fossili alle Piume</strong>, un percorso multimediale animato progettato per avvicinare i bambini alla paleontologia e alla teoria dell'evoluzione biologica.</p><div class='objectives-list-step'><div class='objective-item'><span class='bloom-tag'>Target & BES</span><span>Progettato per la <strong>scuola primaria (6–9 anni)</strong>, percorsi informali e allievi con <strong>Bisogni Educativi Speciali (BES)</strong>, grazie a video brevi, linguaggio chiaro ed empatia visiva.</span></div><div class='objective-item'><span class='bloom-tag'>Co-Design Artistico</span><span><strong>Progettazione didattica, storyboard e montaggio audio-video:</strong> Alberto Bedeschi (esame universitario UNIMORE, Prof. Poletti, 2021).<br><strong>Illustrazioni e sfondi originali disegnati a mano con Procreate:</strong> Zoe Pinzuti.</span></div><div class='objective-item'><span class='bloom-tag'>LMS Multi-Piattaforma</span><span>Progettato per <strong>Moodle</strong> (ambiente completo con forum cooperativi) e per <strong>TalentLMS</strong> (ambiente lineare, immediato e accessibile da casa).</span></div></div><div class='callout-quote'>🦖 <strong>Approccio Didattico:</strong> Struttura lineare conforme agli indici di Brenda Laurel (frequenza e variabilità calibrate per l'età), arricchita da verifiche formative gamificate e attestato finale.</div>"
      },
      {
        "id": "dino-02-cap1-video",
        "type": "video",
        "title": "2. Capitolo 1: Chi siamo noi dinosauri?",
        "badge": "Capitolo 1 · Video Animato (16:9)",
        "videoTitle": "Capitolo 1: Chi siamo noi dinosauri? (Le origini e i fossili)",
        "videoDuration": "01:28",
        "videoUrl": "moduli-formativi/corso-dinosauri-learning-object/capitolo1_chi_siamo_noi_dinosauri.mp4",
        "isVertical": false
      },
      {
        "id": "dino-03-flashcard-fossili",
        "type": "flashcard",
        "title": "3. Flashcard: Come conosciamo i Dinosauri?",
        "badge": "Fase 2 · Consolidamento Concettuale",
        "frontText": "🦴 Come facciamo a sapere che aspetto avevano i dinosauri se nessun essere umano li ha mai visti vivi?",
        "backText": "Attraverso i reperti fossili! Nel corso di milioni di anni, resti di ossa, uova, impronte, foglie e perfino escrementi si sono trasformati in roccia solida, conservando indizi preziosi per gli scienziati paleontologi.",
        "tip": "Clicca sulla card per girarla e scoprire come si formano i fossili."
      },
      {
        "id": "dino-04-quiz-fossili",
        "type": "quiz",
        "title": "4. Quiz: Alla Scoperta dei Fossili",
        "badge": "Verifica Capitolo 1",
        "question": "Quali elementi del passato possono trasformarsi in fossili dopo milioni di anni?",
        "options": [
          {
            "text": "Solo oggetti di plastica e metalli moderni.",
            "correct": false,
            "feedback": "❌ No: la plastica e i metalli moderni non esistevano all'epoca dei dinosauri!"
          },
          {
            "text": "Ossa, uova, impronte e foglie ricoperte da strati di fango e roccia.",
            "correct": true,
            "feedback": "🎉 <strong>Bravissimo!</strong> I fossili sono proprio resti di esseri viventi trasformati in pietra nel corso del tempo."
          },
          {
            "text": "Solo l'acqua del mare e le nuvole nel cielo.",
            "correct": false,
            "feedback": "❌ No: l'acqua e le nuvole evaporano e cambiano forma continuamente."
          }
        ]
      },
      {
        "id": "dino-05-cap2-video",
        "type": "video",
        "title": "5. Capitolo 2: Che fine abbiamo fatto?",
        "badge": "Capitolo 2 · Video Animato (16:9)",
        "videoTitle": "Capitolo 2: L'Era Mesozoica e la Grande Estinzione",
        "videoDuration": "01:26",
        "videoUrl": "moduli-formativi/corso-dinosauri-learning-object/capitolo2_che_fine_abbiamo_fatto.mp4",
        "isVertical": false
      },
      {
        "id": "dino-06-flashcard-ere",
        "type": "flashcard",
        "title": "6. Flashcard: Le Tre Ere del Mesozoico",
        "badge": "Fase 3 · Consolidamento Temporale",
        "frontText": "⏳ Quali sono i tre grandi periodi dell'Era Mesozoica in cui vissero i dinosauri?",
        "backText": "Triassico (comparsa dei primi dinosauri), Giurassico (il periodo d'oro in cui dominarono la Terra) e Cretacico (il terzo periodo, conclusosi 65 milioni di anni fa con l'impatto del meteorite).",
        "tip": "Gira la card per memorizzare le tre epoche geologiche."
      },
      {
        "id": "dino-07-quiz-estinzione",
        "type": "quiz",
        "title": "7. Quiz: Il Mistero dell'Estinzione",
        "badge": "Verifica Capitolo 2",
        "question": "Cosa accadde circa 65 milioni di anni fa sulla Terra?",
        "options": [
          {
            "text": "Un gigantesco meteorite e grandi cambiamenti climatici causarono l'estinzione di molte specie, ma alcuni sopravvissuti iniziarono a evolversi.",
            "correct": true,
            "feedback": "🎉 <strong>Esatto!</strong> L'impatto e i cambiamenti del clima spazzarono via molte specie, ma i sopravvissuti intrapresero un lungo cammino evolutivo."
          },
          {
            "text": "Tutti i dinosauri si trasformarono all'improvviso in un solo giorno in grandi uccelli marini.",
            "correct": false,
            "feedback": "❌ Non esattamente: l'evoluzione avviene molto lentamente nel corso di milioni di anni, non in un solo giorno."
          },
          {
            "text": "Il clima rimase identico per milioni di anni e nessuna specie di dinosauro si estinse davvero.",
            "correct": false,
            "feedback": "❌ No: le prove nei fossili mostrano grandi sconvolgimenti ambientali e la scomparsa di moltissime specie."
          }
        ]
      },
      {
        "id": "dino-08-cap3-video",
        "type": "video",
        "title": "8. Capitolo 3: Dinosauri Piumati",
        "badge": "Capitolo 3 · Video Animato (16:9)",
        "videoTitle": "Capitolo 3: I Dromeosauri e il Segreto delle Piume",
        "videoDuration": "01:26",
        "videoUrl": "moduli-formativi/corso-dinosauri-learning-object/capitolo3_dinosauri_piumati.mp4",
        "isVertical": false
      },
      {
        "id": "dino-09-cap3-5-video",
        "type": "video",
        "title": "9. Capitolo 3.5: Focus Archaeopteryx",
        "badge": "Capitolo 3.5 · Video Animato (16:9)",
        "videoTitle": "Capitolo 3.5: L'Antica Penna e il Fossile di Berlino",
        "videoDuration": "01:26",
        "videoUrl": "moduli-formativi/corso-dinosauri-learning-object/capitolo3_5_archaeopteryx.mp4",
        "isVertical": false
      },
      {
        "id": "dino-10-flashcard-piume",
        "type": "flashcard",
        "title": "10. Flashcard: A cosa servivano le Piume?",
        "badge": "Fase 4 · Principio Evolutivo",
        "frontText": "🪶 A cosa servivano le prime piume comparse sui piccoli dinosauri milioni di anni fa?",
        "backText": "Non per volare! I dinosauri erano animali a sangue caldo: le prime piume servivano come un 'cappotto termico' per trattenere il calore corporeo e per farsi notare dai propri simili con colori vivaci.",
        "tip": "Gira la card per verificare la vera funzione biologica originaria."
      },
      {
        "id": "dino-11-quiz-archaeopteryx",
        "type": "quiz",
        "title": "11. Quiz: Le Abilità dell'Archaeopteryx",
        "badge": "Verifica Capitolo 3 & 3.5",
        "question": "Come si muoveva l'Archaeopteryx (l'antica penna) nel suo ambiente naturale?",
        "options": [
          {
            "text": "Nuotava velocissimo negli abissi marini come uno squalo.",
            "correct": false,
            "feedback": "❌ No: l'Archaeopteryx viveva sulla terraferma tra la vegetazione."
          },
          {
            "text": "Si arrampicava sugli alberi con i suoi lunghi artigli e planava grazie alle sue antiche ali piumate.",
            "correct": true,
            "feedback": "🎉 <strong>Corretto!</strong> Non volava ancora battendo le ali come gli uccelli moderni, ma era un provetto arrampicatore e planatore."
          },
          {
            "text": "Scavava gallerie sotto terra per nascondersi dalla luce.",
            "correct": false,
            "feedback": "❌ No: non era un animale sotterraneo."
          }
        ]
      },
      {
        "id": "dino-12-cap4-video",
        "type": "video",
        "title": "12. Capitolo 4: Dai dinosauri agli uccelli",
        "badge": "Capitolo 4 · Video Animato (16:9)",
        "videoTitle": "Capitolo 4: L'Evoluzione dei Polsi, delle Ossa Cave e del Volo",
        "videoDuration": "01:26",
        "videoUrl": "moduli-formativi/corso-dinosauri-learning-object/capitolo4_dai_dinosauri_agli_uccelli.mp4",
        "isVertical": false
      },
      {
        "id": "dino-13-flashcard-volo",
        "type": "flashcard",
        "title": "13. Flashcard: Il Segreto del Volo",
        "badge": "Fase 5 · Anatomia Comparata",
        "frontText": "🕊️ Quali trasformazioni fisiche permisero ai dinosauri sopravvissuti di diventare uccelli e conquistare il cielo?",
        "backText": "Le ossa sono diventate cave e leggerissime, i muscoli pettorali si sono potenziati grazie a uno sterno con carena, gli artigli hanno lasciato spazio alle ali e la lunga coda ossea si è accorciata.",
        "tip": "Gira la card per ripassare gli adattamenti al volo."
      },
      {
        "id": "dino-14-diario-esploratore",
        "type": "reflection",
        "title": "14. Diario dell'Esploratore: Uno Sguardo al Cielo",
        "badge": "Fase 6 · Attivazione Metacognitiva",
        "scenario": "🔭 <strong>Diario del Giovane Paleontologo:</strong><br>Hai mai guardato un passero, una rondine o un piccione pensando che sono i discendenti diretti dei dinosauri? Quale curiosità ti ha colpito di più in questo viaggio evolutivo? Raccontalo con parole tue!",
        "tip": "Scrivi una breve riflessione (almeno 15 caratteri) per condividere la tua scoperta scientifica e sbloccare l'attestato finale."
      },
      {
        "id": "dino-15-completamento",
        "type": "completion",
        "title": "15. Missione Paleontologica Completata!",
        "badge": "Fase 7 · Traguardo Finale",
        "badgeImage": "moduli-formativi/corso-dinosauri-learning-object/badge_giovane_paleontologo.png",
        "text": "<p>Congratulazioni! Hai completato l'intero Learning Object multimediale <strong>Dai Fossili alle Piume</strong>.</p><p>Hai scoperto come i dinosauri sono sopravvissuti, perché hanno sviluppato le prime piume e come l'Archaeopteryx rappresenti il ponte evolutivo verso gli uccelli che vediamo volare oggi intorno a noi.</p><div class='callout-quote'>🎓 <strong>Riconoscimento delle Competenze:</strong> Clicca sui pulsanti in basso per visualizzare e stampare l'<strong>Attestato di Giovane Paleontologo</strong> con il badge disegnato da Zoe Pinzuti!</div>"
      }
    ]
  },
  {
    "id": "corso-ai-prompting",
    "title": "Lavorare con l'AI: Prompting Efficace e Sicuro",
    "category": "Corporate AI Enablement & Game-Based Learning",
    "badge": "Modulo 3 · Game-Based Microlearning",
    "badgeImage": "assets/badge-ai.svg",
    "objectives": [
      {
        "bloom": "Applicare",
        "text": "Padroneggiare la 'Formula dei 4 Mattoni' (Contesto, Ruolo, Formato, Vincoli) per strutturare prompt efficaci in ambito aziendale."
      },
      {
        "bloom": "Valutare",
        "text": "Discriminare comportamenti sicuri (anonimizzazione preventiva, Grounding) da rischi critici (Shadow AI, violazioni GDPR, allucinazioni)."
      },
      {
        "bloom": "Creare",
        "text": "Progettare in autonomia un prompt lavorativo completo, verificandone l'efficacia tramite rubrica strutturata."
      }
    ],
    "steps": [
      {
        "id": "ai-01-intro-4-mattoni",
        "type": "text",
        "title": "1. Introduzione & Formula dei 4 Mattoni",
        "badge": "Livello 1 · Le 4 regole d'oro",
        "text": "<p>Devi preparare una presentazione per il tuo gruppo di lavoro. Come chiedi aiuto a un assistente IA senza condividere dati riservati?</p><p>Un prompt efficace si fonda sulla <strong>Formula dei 4 Mattoni</strong>:</p><ul><li><strong>1. Contesto:</strong> l'insieme delle informazioni di sfondo che spiegano la situazione e l'obiettivo.</li><li><strong>2. Ruolo:</strong> il punto di vista o la figura professionale che chiediamo all'AI di assumere.</li><li><strong>3. Formato:</strong> la struttura visiva in cui vogliamo ricevere l'output (es. elenco puntato, tabella).</li><li><strong>4. Vincoli:</strong> i limiti precisi da rispettare (lunghezza massima, tono di voce, uso esclusivo dei dati forniti).</li></ul><div class='callout-quote'>🎮 <strong>Vuoi provare la versione completa del gioco?</strong> Puoi giocarla anche nel <a href='moduli-formativi/corso-ai-prompting/gioco-interattivo.html' target='_blank'>Simulatore Interattivo</a> o leggere lo <a href='moduli-formativi/corso-ai-prompting/storyboard-ai-prompting.html'>Storyboard integrale</a>.</div>"
      },
      {
        "id": "ai-02-flashcard-4-mattoni",
        "type": "flashcard",
        "title": "2. Flashcard: I 4 Mattoni del Prompt",
        "badge": "Livello 1 · Richiamo Attivo",
        "frontText": "🧩 Qual è la differenza tra 'Formato' e 'Vincoli' nella costruzione di un prompt aziendale?",
        "backText": "Il FORMATO definisce la struttura visiva dell'output (es. 'Crea una tabella a 3 colonne' o 'Riassumi in 5 punti elenco'), mentre i VINCOLI stabiliscono i paletti da non superare (es. 'Massimo 120 parole, tono formale, usa solo i dati allegati').",
        "tip": "Gira la card per consolidare i due mattoni finali della formula."
      },
      {
        "id": "ai-03-quiz-4-mattoni",
        "type": "quiz",
        "title": "3. Verifica: Costruire la Sequenza Corretta",
        "badge": "Livello 1 · Verifica Formativa",
        "question": "Quale tra questi prompt applica in modo completo la Formula dei 4 Mattoni (Contesto + Ruolo + Formato + Vincoli)?",
        "options": [
          {
            "text": "Devo presentare i risultati trimestrali al team la prossima settimana. Prepara una scaletta in 3 punti che riassuma i temi principali dell'incontro.",
            "correct": false,
            "feedback": "❌ Quasi completo: contiene contesto e formato (scaletta in 3 punti), ma mancano il ruolo professionale e i vincoli di lunghezza e tono."
          },
          {
            "text": "Devo presentare i risultati del trimestre al mio team operativo. Agisci come specialista di comunicazione interna, scrivi una scaletta in 3 punti chiave e resta entro 150 parole con tono chiaro e concreto.",
            "correct": true,
            "feedback": "✅ <strong>Esatto!</strong> Integra in modo naturale tutti e quattro gli elementi: contesto operativo, ruolo, formato e vincoli misurabili."
          },
          {
            "text": "Agisci come specialista di comunicazione interna e scrivimi un testo motivante per il team aziendale, restando entro 150 parole senza usare gergo tecnico.",
            "correct": false,
            "feedback": "❌ Incompleto: definisce ruolo e vincoli, ma non precisa il contesto concreto (risultati trimestrali) né il formato richiesto."
          }
        ]
      },
      {
        "id": "ai-04-sicurezza-shadow-ai",
        "type": "text",
        "title": "4. Sicurezza dei Dati, Shadow AI & Allucinazioni",
        "badge": "Livello 2 · Quando condividere dati?",
        "text": "<p>In un esperimento di <a href=\"https://www.hbs.edu/ris/download.aspx?name=24-013.pdf#page=4\" target=\"_blank\" rel=\"noopener noreferrer\">Dell’Acqua et al. (2023, PDF)</a>, i consulenti hanno svolto un compito che il modello di IA utilizzato faticava a risolvere. Tra chi aveva accesso all’IA, la quota di soluzioni corrette è stata di <strong>19 punti percentuali inferiore</strong> rispetto al gruppo senza IA. Il risultato riguarda quel compito specifico. Quando una decisione dipende da un dato, confrontalo con la fonte.</p><ul><li><strong>Strumenti autorizzati.</strong> Prima di usare un documento di lavoro verifica quali dati puoi trattare e con quali strumenti.</li><li><strong>Dati personali.</strong> Sostituire il nome con una sigla non basta se è possibile riconoscere una persona da altri dettagli. Vedi la distinzione tra anonimizzazione e pseudonimizzazione del <a href=\"https://www.edpb.europa.eu/topics/ai-and-technology/anonymisation-pseudonymisation_en\" target=\"_blank\" rel=\"noopener noreferrer\">Comitato europeo per la protezione dei dati</a>.</li><li><strong>Verifica.</strong> Chiedi all’assistente di usare solo il testo fornito. Ricontrolla numeri e citazioni nell’originale e segnala eventuali informazioni mancanti.</li></ul>"
      },
      {
        "id": "ai-05-scenario-andrea",
        "type": "game",
        "title": "5. Scenario Decisionale: Il Caso di Andrea (Ufficio Acquisti)",
        "badge": "Livello 3 · Applicazione Situazionale",
        "scenario": "🎯 <strong>Scenario Aziendale:</strong> Andrea lavora nel team Acquisti e domani deve presentare un confronto tra le offerte economiche di tre nuovi fornitori strategici. Nei PDF originali compaiono nomi dei referenti, contatti diretti e clausole di riservatezza. Qual è il modo corretto di procedere?",
        "options": [
          {
            "text": "A) Caricare i tre PDF completi sul proprio account personale di un assistente AI esterno, per ottenere in pochi minuti un confronto rapido prima della riunione.",
            "correct": false,
            "feedback": "❌ <strong>Rischio Shadow AI:</strong> anche con un account personale o a pagamento, caricare dati riservati e contatti di terzi fuori dagli strumenti aziendali approvati espone informazioni sensibili."
          },
          {
            "text": "B) Verificare che l’assistente aziendale sia autorizzato per questi dati, usare solo i parametri necessari senza elementi identificativi e confrontare la tabella con le offerte originali.",
            "correct": true,
            "feedback": "<strong>Scelta corretta.</strong> Andrea controlla prima cosa può condividere, limita i dati e verifica il confronto sulle fonti."
          },
          {
            "text": "C) Usare l’assistente AI aziendale approvato senza inserire i PDF riservati, chiedendogli di stimare prezzi medi di mercato e condizioni tipiche per ciascun fornitore.",
            "correct": false,
            "feedback": "❌ <strong>Rischio allucinazioni:</strong> l’ambiente è sicuro, ma senza i dati reali l’AI produce stime generiche che non corrispondono alle offerte ricevute."
          }
        ]
      },
      {
        "id": "ai-06-laboratorio-prompt",
        "type": "reflection",
        "title": "6. Laboratorio Pratico: Scrivi il Tuo Prompt",
        "badge": "Livello 3 · Produzione Autonoma",
        "prompt": "✍️ <strong>Tocca a te!</strong> Devi inviare una mail al tuo team per invitarlo a un corso di aggiornamento di 2 ore previsto per venerdì, spiegando perché è utile. Scrivi qui sotto il prompt che daresti all’AI, poi controllalo con la rubrica di autovalutazione qui sotto:",
        "placeholder": "Scrivi qui il tuo prompt strutturato...",
        "rubric": [
          {
            "id": "contesto",
            "label": "Contesto esplicito",
            "hint": "Sono indicati destinatari (team), durata (2 ore), giorno (venerdì) e scopo della comunicazione?"
          },
          {
            "id": "ruolo",
            "label": "Ruolo definito",
            "hint": "È chiaro da quale prospettiva professionale l’AI deve scrivere (es. responsabile formazione o comunicazione interna)?"
          },
          {
            "id": "formato",
            "label": "Formato dell’output",
            "hint": "Hai chiesto una struttura precisa (es. oggetto + corpo mail breve con 3 punti chiave)?"
          },
          {
            "id": "vincoli",
            "label": "Vincoli e sicurezza",
            "hint": "Sono presenti limiti concreti (lunghezza, tono, assenza di dati personali reali o riferimenti inventati)?"
          }
        ],
        "workedExample": "<p><strong>Esempio completo (con commento):</strong></p><blockquote>«Devo invitare il mio team operativo a un corso di aggiornamento di 2 ore previsto per venerdì alle 10:00 sui nuovi flussi documentali. Agisci come specialista di comunicazione interna. Scrivi una bozza email con: 1 oggetto chiaro e corpo diviso in apertura, 3 benefici concreti e invito finale a confermare presenza. Resta entro 130 parole, usa un tono diretto e collaborativo, non inserire link, nomi reali o date non fornite.»</blockquote><ul><li><strong>Perché funziona:</strong> contiene tutti e 4 i mattoni senza ambiguità ed evita che l’AI inventi dettagli mancanti.</li><li><strong>Nota:</strong> questa scheda non usa una valutazione AI automatica — rivedi il tuo testo usando la rubrica qui sopra e modificalo finché non soddisfa tutti i criteri.</li></ul>"
      },
      {
        "id": "ai-07-completamento",
        "type": "completion",
        "title": "7. Percorso Completato!",
        "badge": "Traguardo Finale · AI Co-Pilot",
        "badgeImage": "assets/badge-ai.svg",
        "text": "<p>Complimenti! Hai completato il percorso <strong>Lavorare con l'AI: Prompting Efficace e Sicuro</strong>. Ricorda che l'Intelligenza Artificiale dà il meglio solo quando a guidarla c'è il tuo pensiero critico.</p>"
      }
    ]
  }
];

  let courses = [];
  let activeCourseIndex = 0;
  let currentStepIndex = 0;
  let currentMode = 'library';
  let currentEditingStepIndex = null;
  let modalTempOptions = [];
  let courseProgress = {};
  let lastExperiencedStepKey = null;
  let flashcardFlippedSteps = new Set();

  // Stato persistenza e sicurezza dati
  let catalogOrigin = 'default'; // 'default' | 'draft_saved' | 'unsaved_memory'
  let lastStorageFailure = null;
  let lastPersistedCoursesSnapshot = null;
  let previousCatalogSnapshot = null;
  let storageNoticeShownForProgress = false;
  let migrationConflicts = [];
  let migrationAlertDismissed = false;
  let memoryReflectionsFallback = {};
  let memoryProgressFallback = null;

  // Stato consultazione libera (solo in memoria, completamente separato dallo studio)
  let freeExploreMode = false;
  let savedLearnerContext = null;
  let demoQuizAnswers = {};
  let demoGameAnswers = {};
  let demoReflections = {};
  let demoRubricChecks = {};
  let demoFlippedSteps = new Set();

  // Stato anteprima autore e demo isolata
  let previewFromEditor = false;
  let savedEditorCourseIndex = 0;
  let authorDemoMode = false;
  let lastSavedTimeLabel = '';
  let selectedPreviewStepIndex = 0;
  let lastEditedStepId = null;
  let editorUndoStack = [];
  const EDITOR_UNDO_LIMIT = 25;
  let dragSourceStepIndex = null;
  let mobilePreviewOpen = false;

  // Archivio binario locale media (IndexedDB + fallback in memoria)
  const MEDIA_DB_NAME = 'RaduraMediaDB';
  const MEDIA_DB_VERSION = 1;
  const MEDIA_STORE_NAME = 'assets';
  let mediaDbPromise = null;
  let mediaDbAvailable = true;
  const mediaObjectUrlCache = new Map(); // id -> { url, meta }
  const mediaMemoryBlobs = new Map(); // fallback se IndexedDB è bloccato

  // Tracciamento focus per cassetto indice mobile
  let lastIndexTriggerEl = null;

  // =========================================================
  // ARCHIVIO MEDIA LOCALE (INDEXEDDB, ZERO BINARI IN LOCALSTORAGE)
  // =========================================================
  function openMediaDb() {
    if (authorDemoMode) return null;
    if (mediaDbPromise) return mediaDbPromise;
    mediaDbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') {
        mediaDbAvailable = false;
        resolve(null);
        return;
      }
      try {
        const req = indexedDB.open(MEDIA_DB_NAME, MEDIA_DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(MEDIA_STORE_NAME)) {
            db.createObjectStore(MEDIA_STORE_NAME, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => {
          mediaDbAvailable = true;
          resolve(req.result);
        };
        req.onerror = () => {
          mediaDbAvailable = false;
          resolve(null);
        };
        req.onblocked = () => {
          mediaDbAvailable = false;
          resolve(null);
        };
      } catch {
        mediaDbAvailable = false;
        resolve(null);
      }
    });
    return mediaDbPromise;
  }

  function inferMediaKind(mime, name = '') {
    const m = String(mime || '').toLowerCase();
    const n = String(name || '').toLowerCase();
    if (m.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/.test(n)) return 'image';
    if (m.startsWith('audio/') || /\.(mp3|m4a|ogg|wav|aac|flac)$/.test(n)) return 'audio';
    if (m.startsWith('video/') || /\.(mp4|webm|mov|ogv)$/.test(n)) return 'video';
    if (m.includes('vtt') || /\.vtt$/.test(n)) return 'captions';
    return 'attachment';
  }

  function cacheMediaRecord(record) {
    if (!record || !record.id || !record.blob) return null;
    const prev = mediaObjectUrlCache.get(record.id);
    if (prev && prev.url) {
      try { URL.revokeObjectURL(prev.url); } catch {}
    }
    const url = URL.createObjectURL(record.blob);
    const meta = {
      id: record.id,
      name: record.name || 'risorsa',
      mime: record.mime || record.blob.type || 'application/octet-stream',
      size: record.size || record.blob.size || 0,
      kind: record.kind || inferMediaKind(record.mime, record.name),
      updatedAt: record.updatedAt || new Date().toISOString(),
      inMemoryOnly: !mediaDbAvailable || Boolean(record.inMemoryOnly)
    };
    mediaObjectUrlCache.set(record.id, { url, meta });
    return { url, meta };
  }

  async function hydrateMediaStore() {
    const db = await openMediaDb();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE_NAME, 'readonly');
        const req = tx.objectStore(MEDIA_STORE_NAME).getAll();
        req.onsuccess = () => {
          const list = Array.isArray(req.result) ? req.result : [];
          list.forEach(rec => cacheMediaRecord(rec));
          resolve();
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async function putMediaAsset(blob, opts = {}) {
    const id = opts.id && /^[A-Za-z0-9_-]{3,80}$/.test(opts.id)
      ? opts.id
      : ('m_' + slugifyId((opts.name || 'media').replace(/\.[^.]+$/, '')).slice(0, 18) + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
    const record = {
      id,
      name: opts.name || 'risorsa',
      mime: opts.mime || blob.type || 'application/octet-stream',
      size: blob.size || 0,
      kind: opts.kind || inferMediaKind(opts.mime || blob.type, opts.name),
      blob,
      updatedAt: new Date().toISOString()
    };
    mediaMemoryBlobs.set(id, record);
    let persisted = false;
    if (!authorDemoMode) {
      const db = await openMediaDb();
      if (db) {
        persisted = await new Promise((resolve) => {
          try {
            const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
            tx.objectStore(MEDIA_STORE_NAME).put(record);
            tx.oncomplete = () => resolve(true);
            tx.onabort = tx.onerror = () => resolve(false);
          } catch {
            resolve(false);
          }
        });
      }
    }
    cacheMediaRecord({ ...record, inMemoryOnly: !persisted });
    return { id, uri: `radura-media://${id}`, meta: mediaObjectUrlCache.get(id)?.meta, persisted };
  }

  async function getMediaRecord(id) {
    if (!id) return null;
    if (mediaMemoryBlobs.has(id)) return mediaMemoryBlobs.get(id);
    const db = await openMediaDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE_NAME, 'readonly');
        const req = tx.objectStore(MEDIA_STORE_NAME).get(id);
        req.onsuccess = () => {
          if (req.result) {
            mediaMemoryBlobs.set(id, req.result);
            if (!mediaObjectUrlCache.has(id)) cacheMediaRecord(req.result);
          }
          resolve(req.result || null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function deleteMediaAsset(id) {
    mediaMemoryBlobs.delete(id);
    const prev = mediaObjectUrlCache.get(id);
    if (prev && prev.url) {
      try { URL.revokeObjectURL(prev.url); } catch {}
    }
    mediaObjectUrlCache.delete(id);
    if (authorDemoMode) return true;
    const db = await openMediaDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
        tx.objectStore(MEDIA_STORE_NAME).delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  function resolveMediaUrl(uriOrPath) {
    const raw = String(uriOrPath || '').trim();
    if (!raw) return '';
    const id = extractMediaId(raw);
    if (!id) return raw;
    const entry = mediaObjectUrlCache.get(id);
    return entry ? entry.url : '';
  }

  function getMediaMeta(uriOrPath) {
    const id = extractMediaId(uriOrPath);
    if (!id) return null;
    return mediaObjectUrlCache.get(id)?.meta || null;
  }

  function isMediaMissing(uriOrPath) {
    const id = extractMediaId(uriOrPath);
    if (!id) return false;
    return !mediaObjectUrlCache.has(id);
  }

  // =========================================================
  // VALIDAZIONE CATALOGO JSON
  // =========================================================
  function validateCatalogPayload(raw) {
    const errors = [];
    const warnings = [];
    let list = raw;

    if (!Array.isArray(raw)) {
      if (raw && typeof raw === 'object' && raw.id && raw.title && Array.isArray(raw.steps)) {
        list = [raw];
        warnings.push('Il file conteneva un singolo modulo: è stato letto come catalogo di 1 modulo.');
      } else {
        return {
          ok: false,
          courses: null,
          errors: ['Il file JSON deve contenere un elenco (array) di moduli formativi.'],
          warnings
        };
      }
    }

    if (list.length === 0) {
      return {
        ok: false,
        courses: null,
        errors: ['Il file JSON è vuoto: deve contenere almeno un modulo formativo.'],
        warnings
      };
    }

    const seenIds = new Set();
    const cleaned = [];

    list.forEach((course, ci) => {
      const label = `Modulo #${ci + 1}`;
      if (!course || typeof course !== 'object') {
        errors.push(`${label}: formato non valido (atteso un oggetto).`);
        return;
      }

      const id = String(course.id || '').trim();
      const title = String(course.title || '').trim();
      if (!id) {
        errors.push(`${label}: manca l'identificativo "id".`);
      } else if (!isValidCourseId(id)) {
        errors.push(`${label} ("${id}"): l'ID può contenere solo lettere, numeri, trattini (-) e underscore (_).`);
      } else if (seenIds.has(id)) {
        errors.push(`ID duplicato trovato nel file JSON: "${id}". Ogni modulo deve avere un ID univoco.`);
      } else {
        seenIds.add(id);
      }

      if (!title) {
        errors.push(`${label} ("${id || 'senza-id'}"): manca il titolo.`);
      }

      if (!Array.isArray(course.steps) || course.steps.length === 0) {
        errors.push(`${label} ("${title || id}"): deve contenere almeno un passaggio in "steps".`);
        return;
      }

      for (const field of ['badgeImage', 'infographicUrl']) {
        if (course[field] && !isSafeResourceUrl(course[field])) {
          errors.push(`${label} ("${title || id}"): URL non sicuro nel campo "${field}".`);
        } else if (course[field] && isExternalUrl(course[field])) {
          warnings.push(`${label}: la risorsa "${field}" usa un indirizzo esterno (richiede connessione).`);
        }
      }

      course.steps.forEach((step, si) => {
        const sLabel = `${label}, passo #${si + 1}`;
        if (!step || typeof step !== 'object') {
          errors.push(`${sLabel}: struttura non valida.`);
          return;
        }
        if (!VALID_STEP_TYPES.includes(step.type)) {
          errors.push(`${sLabel}: tipo "${step.type}" non riconosciuto (ammessi: ${VALID_STEP_TYPES.join(', ')}).`);
        }
        if (!String(step.title || '').trim()) {
          errors.push(`${sLabel}: manca il titolo del passaggio.`);
        }

        if (step.type === 'quiz' || step.type === 'game') {
          if (!Array.isArray(step.options) || step.options.length < 2) {
            errors.push(`${sLabel}: deve avere almeno 2 opzioni di risposta.`);
          } else {
            const emptyOpt = step.options.findIndex(o => !o || !String(o.text || '').trim());
            if (emptyOpt >= 0) {
              errors.push(`${sLabel}: l'opzione ${emptyOpt + 1} è vuota.`);
            }
            if (!step.options.some(o => Boolean(o && o.correct))) {
              errors.push(`${sLabel}: nessuna opzione è contrassegnata come corretta.`);
            }
          }
        }

        if (step.type === 'flashcard') {
          if (!String(step.frontText || '').trim() || !String(step.backText || '').trim()) {
            errors.push(`${sLabel}: fronte e retro della flashcard sono obbligatori.`);
          }
        }

        for (const urlField of ['videoUrl', 'audioUrl', 'imageUrl', 'badgeImage', 'infographicUrl']) {
          if (step[urlField]) {
            if (!isSafeResourceUrl(step[urlField])) {
              errors.push(`${sLabel}: indirizzo non consentito in "${urlField}".`);
            } else if (isExternalUrl(step[urlField])) {
              warnings.push(`${sLabel}: "${urlField}" punta a una risorsa esterna (${step[urlField]}).`);
            } else if (step[urlField].startsWith('moduli-formativi/') && (step.type === 'audio' || urlField === 'audioUrl' || urlField === 'imageUrl')) {
              warnings.push(`${sLabel}: verifica che il file locale "${step[urlField]}" sia presente nella cartella del sito.`);
            }
          }
        }

        if (Array.isArray(step.attachments)) {
          step.attachments.forEach((att, ai) => {
            if (!att || typeof att !== 'object' || !String(att.url || '').trim()) {
              errors.push(`${sLabel}: allegato #${ai + 1} privo di percorso o URL.`);
            } else if (!isSafeResourceUrl(att.url)) {
              errors.push(`${sLabel}: URL non consentito nell'allegato #${ai + 1}.`);
            }
          });
        }
      });

      const cleanedCourse = {...deepClone(course),id,title};
      ensureCourseStepIds(cleanedCourse);
      cleaned.push(cleanedCourse);
    });

    if (errors.length > 0) {
      return { ok: false, courses: null, errors, warnings };
    }

    // Deduplica avvisi ripetitivi mantenendo l'ordine
    const uniqueWarnings = Array.from(new Set(warnings));
    return { ok: true, courses: cleaned, errors: [], warnings: uniqueWarnings };
  }

  // =========================================================
  // PERSISTENZA CON STATO ESPLICITO (SCHEMA V2 BASATO SU STEP.ID)
  // =========================================================
  function loadProgress() {
    const res = storageRead(STORAGE_KEYS.progress);
    if (!res.ok) {
      courseProgress = memoryProgressFallback ? deepClone(memoryProgressFallback) : Object.create(null);
      return;
    }
    try {
      const parsed = JSON.parse(res.value || '{}');
      courseProgress = Object.assign(Object.create(null), (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {});
      // Migrazione retrocompatibile storica senza perdere sblocchi esistenti
      if (courseProgress['corso-benessere'] && !courseProgress['corso-clark-mayer']) {
        courseProgress['corso-clark-mayer'] = deepClone(courseProgress['corso-benessere']);
      }
    } catch {
      courseProgress = Object.create(null);
    }
  }

  function saveProgress() {
    if (freeExploreMode) {
      return { ok: true, skipped: true };
    }
    memoryProgressFallback = deepClone(courseProgress);
    const res = storageWrite(STORAGE_KEYS.progress, JSON.stringify(courseProgress));
    if (!res.ok && !storageNoticeShownForProgress) {
      el('storageWarning').hidden=false;
      storageNoticeShownForProgress = true;
      showToast('Impossibile salvare i progressi nel browser: archiviazione piena o non disponibile. I dati restano solo in memoria.', 'error', 5200);
    }
    return res;
  }

  function loadReflectionsMap() {
    const res = storageRead(STORAGE_KEYS.reflections);
    if (!res.ok) return { ...memoryReflectionsFallback };
    try {
      const parsed = JSON.parse(res.value || '{}');
      const map = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
      return { ...map, ...memoryReflectionsFallback };
    } catch {
      return { ...memoryReflectionsFallback };
    }
  }

  function getReflectionValue(refKey, legacyKey = null) {
    if (freeExploreMode) {
      return demoReflections[refKey] || (legacyKey ? demoReflections[legacyKey] : '') || '';
    }
    const map = loadReflectionsMap();
    if (typeof map[refKey] === 'string') return map[refKey];
    if (legacyKey && typeof map[legacyKey] === 'string') return map[legacyKey];
    return '';
  }

  function syncLegacyProgressProjection(course, prog) {
    if (!course || !Array.isArray(course.steps) || !prog) return;
    const firstId = course.steps[0]?.id;
    const unlockedSet = new Set(Array.isArray(prog.unlockedStepIds) ? prog.unlockedStepIds : (firstId ? [firstId] : []));
    if (firstId) unlockedSet.add(firstId);
    const completedSet = new Set(Array.isArray(prog.completedStepIds) ? prog.completedStepIds : []);
    prog.unlockedStepIds = Array.from(unlockedSet);
    prog.completedStepIds = Array.from(completedSet);
    prog.unlockedSteps = [];
    prog.completedSteps = [];
    course.steps.forEach((s, idx) => {
      if (unlockedSet.has(s.id)) prog.unlockedSteps.push(idx);
      if (completedSet.has(s.id)) prog.completedSteps.push(idx);
    });
    if (!prog.unlockedSteps.length) prog.unlockedSteps = [0];
    const lastResolved = getStepById(course, prog.lastStepId).index;
    prog.lastStepIndex = lastResolved >= 0 ? lastResolved : 0;
    if (lastResolved < 0 && firstId) prog.lastStepId = firstId;
    prog.schemaVersion = 2;
    if (!prog.quizChoicesByStepId || typeof prog.quizChoicesByStepId !== 'object') prog.quizChoicesByStepId = {};
    if (!prog.rubricChecksByStepId || typeof prog.rubricChecksByStepId !== 'object') prog.rubricChecksByStepId = {};
  }

  function migrateLegacyDataIfNeeded() {
    const conflicts = [];
    let progressChanged = false;
    let reflectionsChanged = false;
    const rawProgressRes = storageRead(STORAGE_KEYS.progress);
    const rawRefRes = storageRead(STORAGE_KEYS.reflections);
    const rawProgressStr = rawProgressRes.ok ? rawProgressRes.value : null;
    const rawRefStr = rawRefRes.ok ? rawRefRes.value : null;

    const needsProgressMigration = Object.entries(courseProgress).some(([, p]) => p && typeof p === 'object' && p.schemaVersion !== 2);
    const refMap = loadReflectionsMap();
    const legacyRefKeys = Object.keys(refMap).filter(k => /^(.*)_step_(\d+)$/.test(k));

    if (needsProgressMigration && rawProgressStr && !storageRead(STORAGE_KEYS.progressBackupV1).value) {
      storageWrite(STORAGE_KEYS.progressBackupV1, rawProgressStr);
    }
    if (legacyRefKeys.length > 0 && rawRefStr && !storageRead(STORAGE_KEYS.reflectionsBackupV1).value) {
      storageWrite(STORAGE_KEYS.reflectionsBackupV1, rawRefStr);
    }

    // 1. Migra progressi per ciascun corso presente nel catalogo
    for (const [cid, prog] of Object.entries(courseProgress)) {
      if (!prog || typeof prog !== 'object') continue;
      if (prog.schemaVersion === 2 && Array.isArray(prog.unlockedStepIds) && Array.isArray(prog.completedStepIds)) {
        continue;
      }
      const mappedId = cid === 'corso-benessere' ? 'corso-clark-mayer' : cid;
      const course = courses.find(c => c.id === mappedId);
      if (!course) {
        conflicts.push(`Progressi trovati per il modulo "${cid}" non più presente nel catalogo (conservati nel backup).`);
        continue;
      }
      const unlockedIds = new Set();
      const completedIds = new Set();
      if (course.steps[0]?.id) unlockedIds.add(course.steps[0].id);

      (Array.isArray(prog.unlockedSteps) ? prog.unlockedSteps : [0]).forEach(i => {
        if (Number.isInteger(i) && course.steps[i]) {
          unlockedIds.add(course.steps[i].id);
        } else if (Number.isInteger(i) && i >= course.steps.length) {
          conflicts.push(`Modulo "${course.title}": indice sblocco legacy #${i + 1} fuori intervallo.`);
        }
      });
      (Array.isArray(prog.completedSteps) ? prog.completedSteps : []).forEach(i => {
        if (Number.isInteger(i) && course.steps[i]) {
          completedIds.add(course.steps[i].id);
        } else if (Number.isInteger(i) && i >= course.steps.length) {
          conflicts.push(`Modulo "${course.title}": indice completamento legacy #${i + 1} fuori intervallo.`);
        }
      });

      const lastIdx = Number.isInteger(prog.lastStepIndex) ? prog.lastStepIndex : 0;
      const lastStep = course.steps[lastIdx] || course.steps[0];
      prog.schemaVersion = 2;
      prog.unlockedStepIds = Array.from(unlockedIds);
      prog.completedStepIds = Array.from(completedIds);
      prog.lastStepId = lastStep ? lastStep.id : null;
      prog.quizChoicesByStepId = (prog.quizChoicesByStepId && typeof prog.quizChoicesByStepId === 'object') ? prog.quizChoicesByStepId : {};
      prog.rubricChecksByStepId = (prog.rubricChecksByStepId && typeof prog.rubricChecksByStepId === 'object') ? prog.rubricChecksByStepId : {};
      syncLegacyProgressProjection(course, prog);
      progressChanged = true;
    }

    // 2. Migra riflessioni legacy (${courseId}_step_${idx} -> ${courseId}::${stepId})
    const nextRefMap = { ...refMap };
    for (const oldKey of legacyRefKeys) {
      const m = oldKey.match(/^(.*)_step_(\d+)$/);
      if (!m) continue;
      const rawCourseId = m[1];
      const idx = parseInt(m[2], 10);
      const val = refMap[oldKey];
      if (typeof val !== 'string' || !val.trim()) continue;
      const targetCourseId = rawCourseId === 'corso-benessere' ? 'corso-clark-mayer' : rawCourseId;
      const course = courses.find(c => c.id === targetCourseId);
      if (!course || !course.steps[idx]) {
        conflicts.push(`Riflessione legacy "${oldKey}": attività non più trovata (conservata nel backup).`);
        continue;
      }
      const step = course.steps[idx];
      if (step.type !== 'reflection') {
        conflicts.push(`Riflessione legacy "${oldKey}": l’attività #${idx + 1} ("${cleanTitle(step)}") non è di tipo riflessione (possibile riordino precedente alla migrazione). Chiave originale conservata.`);
        continue;
      }
      const newKey = getStepRefKey(course.id, step);
      if (!nextRefMap[newKey]) {
        nextRefMap[newKey] = val;
        delete nextRefMap[oldKey];
        reflectionsChanged = true;
      } else if (nextRefMap[newKey] === val) {
        delete nextRefMap[oldKey];
        reflectionsChanged = true;
      } else {
        conflicts.push(`Riflessione legacy "${oldKey}": esiste già una nota distinta su "${cleanTitle(step)}". Entrambe conservate.`);
      }
    }

    if (progressChanged) {
      saveProgress();
    }
    if (reflectionsChanged) {
      const writeRes = storageWrite(STORAGE_KEYS.reflections, JSON.stringify(nextRefMap));
      if (!writeRes.ok) {
        memoryReflectionsFallback = { ...nextRefMap };
      }
    }

    migrationConflicts = conflicts;
    if (progressChanged || reflectionsChanged || conflicts.length > 0) {
      storageWrite(STORAGE_KEYS.migrationMeta, JSON.stringify({
        migratedAt: new Date().toISOString(),
        schemaVersion: 2,
        progressMigrated: progressChanged,
        reflectionsMigrated: reflectionsChanged,
        conflicts
      }));
    }
    updateMigrationUI();
  }

  function updateMigrationUI() {
    const alertEl = document.getElementById('lmsMigrationAlert');
    const titleEl = document.getElementById('lmsMigrationAlertTitle');
    const textEl = document.getElementById('lmsMigrationAlertText');
    if (!alertEl) return;
    if (!migrationConflicts.length || migrationAlertDismissed) {
      alertEl.hidden = true;
      return;
    }
    alertEl.hidden = false;
    if (titleEl) {
      titleEl.textContent = migrationConflicts.length === 1
        ? 'Migrazione completata con 1 avviso da verificare'
        : `Migrazione completata con ${migrationConflicts.length} avvisi da verificare`;
    }
    if (textEl) {
      textEl.textContent = migrationConflicts.slice(0, 2).join(' · ')
        + (migrationConflicts.length > 2 ? ` (+${migrationConflicts.length - 2} altri nel backup)` : '')
        + ' I dati originali restano al sicuro nel backup locale.';
    }
  }

  window.dismissMigrationAlert = function () {
    migrationAlertDismissed = true;
    updateMigrationUI();
  };

  window.exportLegacyBackup = function () {
    const payload = {
      exportedAt: new Date().toISOString(),
      progressBackupV1: (() => { try { return JSON.parse(storageRead(STORAGE_KEYS.progressBackupV1).value || 'null'); } catch { return null; } })(),
      reflectionsBackupV1: (() => { try { return JSON.parse(storageRead(STORAGE_KEYS.reflectionsBackupV1).value || 'null'); } catch { return null; } })(),
      currentProgress: courseProgress,
      currentReflections: loadReflectionsMap(),
      conflicts: migrationConflicts
    };
    downloadTextFile(JSON.stringify(payload, null, 2), `radura_backup_legacy_${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
    showToast('Backup legacy scaricato in JSON.', 'success');
  };

  function getCourseProgress(courseId) {
    if (!Object.hasOwn(courseProgress,courseId)||!courseProgress[courseId] || typeof courseProgress[courseId] !== 'object') {
      if (courseId === 'corso-clark-mayer' && courseProgress['corso-benessere']) {
        courseProgress['corso-clark-mayer'] = deepClone(courseProgress['corso-benessere']);
      } else if (courseId === 'corso-benessere' && courseProgress['corso-clark-mayer']) {
        courseProgress['corso-benessere'] = deepClone(courseProgress['corso-clark-mayer']);
      } else {
        const course = courses.find(c => c.id === courseId);
        const firstId = course?.steps?.[0]?.id || null;
        courseProgress[courseId] = {
          schemaVersion: 2,
          unlockedStepIds: firstId ? [firstId] : [],
          completedStepIds: [],
          lastStepId: firstId,
          quizChoicesByStepId: {},
          rubricChecksByStepId: {},
          unlockedSteps: [0],
          completedSteps: [],
          lastStepIndex: 0
        };
      }
    }
    const p = courseProgress[courseId];
    const course = courses.find(c => c.id === courseId);
    if (!Array.isArray(p.unlockedStepIds)) p.unlockedStepIds = [];
    if (!Array.isArray(p.completedStepIds)) p.completedStepIds = [];
    if (!p.quizChoicesByStepId || typeof p.quizChoicesByStepId !== 'object') p.quizChoicesByStepId = {};
    if (!p.rubricChecksByStepId || typeof p.rubricChecksByStepId !== 'object') p.rubricChecksByStepId = {};
    if (!Array.isArray(p.unlockedSteps) || p.unlockedSteps.length === 0) p.unlockedSteps = [0];
    if (!Array.isArray(p.completedSteps)) p.completedSteps = [];
    if (course && p.schemaVersion !== 2) {
      // Migrazione on-the-fly sicura
      const firstId = course.steps[0]?.id;
      if (firstId && !p.unlockedStepIds.includes(firstId)) p.unlockedStepIds.push(firstId);
      p.unlockedSteps.forEach(i => { if (Number.isInteger(i) && course.steps[i] && !p.unlockedStepIds.includes(course.steps[i].id)) p.unlockedStepIds.push(course.steps[i].id); });
      p.completedSteps.forEach(i => { if (Number.isInteger(i) && course.steps[i] && !p.completedStepIds.includes(course.steps[i].id)) p.completedStepIds.push(course.steps[i].id); });
      if (!p.lastStepId) p.lastStepId = course.steps[p.lastStepIndex || 0]?.id || firstId;
      syncLegacyProgressProjection(course, p);
    } else if (course) {
      syncLegacyProgressProjection(course, p);
    }
    return p;
  }

  function getStepAccessState(course, prog) {
    const total = course.steps.length;
    if (freeExploreMode) {
      return {
        unlocked: new Set(course.steps.map((_, i) => i)),
        completed: new Set(),
        unlockedIds: new Set(course.steps.map(s => s.id)),
        completedIds: new Set()
      };
    }
    const unlockedIds = new Set(Array.isArray(prog.unlockedStepIds) ? prog.unlockedStepIds : []);
    const completedIds = new Set(Array.isArray(prog.completedStepIds) ? prog.completedStepIds : []);
    if (course.steps[0]?.id) unlockedIds.add(course.steps[0].id);

    const unlocked = new Set();
    const completed = new Set();
    course.steps.forEach((step, i) => {
      if (i === 0 || unlockedIds.has(step.id)) unlocked.add(i);
      if (completedIds.has(step.id)) completed.add(i);
    });
    if (unlocked.size === 0 && total > 0) unlocked.add(0);
    return { unlocked, completed, unlockedIds, completedIds };
  }

  function resolveResumeStepIndex(course, prog) {
    if (!course || !Array.isArray(course.steps) || !course.steps.length) return 0;
    if (prog && prog.lastStepId) {
      const idx = course.steps.findIndex(s => s.id === prog.lastStepId);
      if (idx >= 0) return idx;
    }
    const pos = prog?.lastStepIndex;
    return Number.isInteger(pos) && course.steps[pos] ? pos : 0;
  }

  function updateStorageUI() {
    const alertEl = document.getElementById('lmsStorageAlert');
    const alertTitle = document.getElementById('lmsStorageAlertTitle');
    const alertText = document.getElementById('lmsStorageAlertText');
    const restoreBtn = document.getElementById('btnRestoreSavedDraft');

    if (alertEl) {
      if (catalogOrigin === 'unsaved_memory') {
        alertEl.hidden = false;
        if (alertTitle) {
          alertTitle.textContent = lastStorageFailure && lastStorageFailure.quotaExceeded
            ? 'Spazio del browser esaurito · Modifiche solo in memoria'
            : 'Archiviazione non disponibile · Modifiche solo in memoria';
        }
        if (alertText) {
          alertText.textContent = lastStorageFailure && lastStorageFailure.quotaExceeded
            ? 'Il browser non ha salvato questa versione in locale perché la quota è piena. La versione precedente resta recuperabile: esporta subito il JSON se vuoi conservare il lavoro.'
            : 'Il browser ha impedito il salvataggio persistente. Ricaricando la pagina queste modifiche andranno perse: esporta subito il JSON o ripristina la versione precedente.';
        }
        if (restoreBtn) restoreBtn.hidden = !lastPersistedCoursesSnapshot;
      } else {
        alertEl.hidden = true;
      }
    }

    const originDot = document.getElementById('editorOriginDot');
    const originLabel = document.getElementById('editorOriginLabel');
    const originBar = document.getElementById('editorOriginBar');
    const demoBanner = document.getElementById('lmsAuthorDemoBanner');
    if (demoBanner) demoBanner.hidden = !(authorDemoMode && currentMode === 'editor');
    if (originBar && originLabel && originDot) {
      originBar.dataset.origin = authorDemoMode ? 'demo' : catalogOrigin;
      if (authorDemoMode) {
        originLabel.textContent = 'Demo · Bozze e progressi personali separati';
      } else if (authorOpen && courses[activeCourseIndex] && collectCourseMediaRefs(courses[activeCourseIndex]).some(r => getMediaMeta(r.uri)?.inMemoryOnly)) {
        originLabel.textContent = 'File temporanei. Esporta il pacchetto prima di uscire.';
      } else if (catalogOrigin === 'draft_saved') {
        originLabel.textContent = lastSavedTimeLabel
          ? `Bozza salvata in questo browser alle ${lastSavedTimeLabel}`
          : 'Bozza salvata in questo browser';
      } else if (catalogOrigin === 'unsaved_memory') {
        originLabel.textContent = 'Attenzione: modifiche solo in memoria temporanea (non salvate)';
      } else {
        originLabel.textContent = 'Catalogo originale · Modifiche solo in questo browser';
      }
    }

    const undoActionBtn = document.getElementById('btnEditorUndo');
    if (undoActionBtn) {
      undoActionBtn.disabled = editorUndoStack.length === 0;
      const top = editorUndoStack[editorUndoStack.length - 1];
      undoActionBtn.title = top ? `Annulla: ${top.label} (Ctrl+Z)` : 'Nessuna azione da annullare';
      const span = undoActionBtn.querySelector('span');
      if (span) span.textContent = top ? `Annulla (${editorUndoStack.length})` : 'Annulla';
    }

    const undoBtn = document.getElementById('btnUndoImport');
    if (undoBtn) {
      undoBtn.hidden = !previousCatalogSnapshot;
    }
  }

  function pushEditorUndo(label) {
    const course = courses[activeCourseIndex];
    const selStepId = course?.steps?.[selectedPreviewStepIndex]?.id || null;
    editorUndoStack.push({
      label: label || 'Ultima modifica',
      courses: deepClone(courses),
      activeCourseIndex,
      selectedStepId: selStepId
    });
    if (editorUndoStack.length > EDITOR_UNDO_LIMIT) editorUndoStack.shift();
    updateStorageUI();
  }

  window.undoEditorAction = function () {
    if (stepDirty || metaDirty || document.querySelector('dialog:modal')) return;
    if (!editorUndoStack.length) {
      showToast('Nessuna modifica da annullare.', 'info');
      return;
    }
    const snap = editorUndoStack.pop();
    courses = deepClone(snap.courses);
    courses.forEach(c => ensureCourseStepIds(c));
    activeCourseIndex = Math.max(0, Math.min(snap.activeCourseIndex, courses.length - 1));
    const course = courses[activeCourseIndex];
    if (snap.selectedStepId && course) {
      const idx = course.steps.findIndex(s => s.id === snap.selectedStepId);
      selectedPreviewStepIndex = idx >= 0 ? idx : 0;
    } else {
      selectedPreviewStepIndex = 0;
    }
    currentStepIndex = selectedPreviewStepIndex;
    metaDirty = false;
    stepDirty = false;
    if (el('stepEditModal').open) closeStepModal(true);
    const saved = saveCourses();
    renderCourseSelector();
    renderEditorUI();
    updateStorageUI();
    showToast(`Annullato: ${snap.label}${saved.ok || authorDemoMode ? '' : ' (solo in memoria)'}.`, 'info');
  };

  window.exitAuthorDemoMode = function () {
    const url = new URL(location.href);
    url.searchParams.delete('demo');
    url.searchParams.set('edit', '1');
    location.href = url.toString();
  };

  function saveCourses() {
    if (authorDemoMode) {
      lastSavedTimeLabel = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
      updateStorageUI();
      return { ok: true, demo: true, error: null };
    }
    const serialized = JSON.stringify(courses);
    const res = storageWrite(STORAGE_KEYS.courses, serialized);
    if (res.ok) {
      lastStorageFailure = null;
      catalogOrigin = 'draft_saved';
      lastSavedTimeLabel = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
      lastPersistedCoursesSnapshot = deepClone(courses);
    } else {
      lastStorageFailure = res;
      catalogOrigin = 'unsaved_memory';
      console.warn('Impossibile salvare i corsi in modo persistente:', res.error);
    }
    updateStorageUI();
    return res;
  }

  window.restoreLastSavedCourses = async function () {
    const ok = window.ui ? await window.ui.confirm({
      title: 'Ripristina versione precedente',
      message: 'Abbandonare le modifiche solo in memoria e ripristinare l’ultima versione salvata?',
      confirmText: 'Ripristina',
      danger: true
    }) : confirm('Abbandonare le modifiche in memoria e ripristinare la versione precedente?');
    if (!ok) return;
    if (!lastPersistedCoursesSnapshot) {
      courses = deepClone(defaultCourses);
      catalogOrigin = 'default';
    } else {
      courses = deepClone(lastPersistedCoursesSnapshot);
      const readRes = storageRead(STORAGE_KEYS.courses);
      catalogOrigin = (readRes.ok && readRes.value) ? 'draft_saved' : 'default';
    }
    lastStorageFailure = null;
    previousCatalogSnapshot = null;
    activeCourseIndex = Math.min(activeCourseIndex, courses.length - 1);
    currentStepIndex = 0;
    updateStorageUI();
    renderCourseSelector();
    renderPlayerUI();
    renderEditorUI();
    showToast('Versione precedente ripristinata.', 'info');
  };

  window.undoLastImport = async function () {
    if (!previousCatalogSnapshot) return;
    const ok = window.ui ? await window.ui.confirm({
      title: 'Annulla ultima importazione',
      message: 'Ripristinare il catalogo precedente all’importazione?',
      confirmText: 'Ripristina precedente',
      danger: false
    }) : confirm('Ripristinare il catalogo precedente all’importazione?');
    if (!ok) return;
    courses = deepClone(previousCatalogSnapshot);
    previousCatalogSnapshot = null;
    const saved = saveCourses();
    activeCourseIndex = 0;
    currentStepIndex = 0;
    renderCourseSelector();
    renderPlayerUI();
    renderEditorUI();
    if (saved.ok) {
      showToast('Ultima importazione annullata e bozza precedente salvata.', 'info');
    } else {
      showToast('Ultima importazione annullata solo in memoria (scrittura locale non riuscita).', 'error', 4800);
    }
  };

  function reportSaveOutcome(saved, successMessage, unsavedMessage) {
    if (saved.ok) {
      showToast(saved.demo ? 'Modifica temporanea. Esporta il pacchetto prima di uscire.' : successMessage, 'success');
    } else {
      const reason = saved.quotaExceeded ? 'spazio del browser esaurito' : 'archiviazione locale non disponibile';
      showToast(`${unsavedMessage} (${reason}). Esporta il JSON per non perdere il lavoro.`, 'error', 5600);
    }
  }

  // =========================================================
  // INIZIALIZZAZIONE
  // =========================================================
  async function initLmsData() {
    const params = new URLSearchParams(location.search);
    authorDemoMode = params.get('edit') === '1' && params.get('demo') === '1';

    for (const action of ['handleResetCourses', 'exportXApiLog']) {
      document.querySelector('[onclick="' + action + '()"]').hidden = authorDemoMode;
    }
    await hydrateMediaStore();
    loadProgress();

    // Prova a leggere eventuale bozza salvata nel browser con validazione
    let loadedFromDraft = false;
    if (!authorDemoMode) {
      const draftRes = storageRead(STORAGE_KEYS.courses);
      if (draftRes.ok && draftRes.value) {
        try {
          const draftParsed = JSON.parse(draftRes.value);
          const validation = validateCatalogPayload(draftParsed);
          if (validation.ok) {
            courses = validation.courses;
            catalogOrigin = 'draft_saved';
            loadedFromDraft = true;
          } else {
            console.warn('Bozza locale ignorata perché non valida:', validation.errors);
            showToast('Trovata una bozza locale non valida: è stato caricato il catalogo predefinito.', 'info', 4800);
          }
        } catch {
          console.warn('Bozza locale corrotta: caricamento catalogo predefinito.');
          showToast('Dati della bozza locale danneggiati: è stato caricato il catalogo predefinito.', 'info', 4800);
        }
      }
    }

    if (!loadedFromDraft && location.protocol !== 'file:') {
      try {
        const res = await fetch('courses.json');
        if (res.ok) {
          const data = await res.json();
          const validation = validateCatalogPayload(data);
          if (validation.ok) {
            courses = validation.courses;
            catalogOrigin = 'default';
          }
        }
      } catch {}
    }

    if (!courses.length) {
      courses = deepClone(defaultCourses);
      catalogOrigin = 'default';
    }
    courses.forEach(c => ensureCourseStepIds(c));
    migrateLegacyDataIfNeeded();

    lastPersistedCoursesSnapshot = deepClone(courses);
    finishInit();
  }

  // La biblioteca legge lo stato senza iniziare un corso.
  const el = id => document.getElementById(id);
  const covers = JSON.parse(el('covers').textContent);
  const brand = document.querySelector('.brand').textContent.trim();
  const compact = matchMedia('(max-width:1023px)');
  const cleanTitle = step => String(step.title).replace(/^\d+\.\s*/, '');
  const arrow = '<svg class="icon" aria-hidden="true"><use href="#i-arrow-right"/></svg>';
  const lastCourseKey = 'alberto_lms_last_course';
  function card(course) {
    const spec = Object.hasOwn(covers,course.id)?covers[course.id]:null;
    const original = spec && course.title === spec.original;
    return {
      name: original ? spec.name[0] : course.title,
      description: original ? spec.desc[0] : course.objectives?.[0]?.text || course.category || 'Corso breve',
      art: 'assets/' + (spec?.art || 'book') + '.svg'
    };
  }

  // Ordine editoriale separato dagli indici di bozze, selettori e modifiche.
  function displayCourses() {
    return courses.map((c,i) => ({c,i,featured: covers[c.id]?.featured === true}))
      .sort((a,b) => Number(b.featured) - Number(a.featured));
  }

  function libraryView(){
    const last = storageRead(lastCourseKey).value;
    let resume = '';
    el('volumes').innerHTML = displayCourses().map(({c})=>{
      const {name,description,art}=card(c);
      const pct=getCoursePct(c);
      const index=resolveResumeStepIndex(c,courseProgress[c.id]);
      const started=pct>0||index>0||courseProgress[c.id]?.visited===true||c.id===last;
      const href='lms.html?course='+encodeURIComponent(c.id);
      if(started && pct<100 && (!resume||last===c.id)){
        resume='<a class="continue" href="'+href+'"><span><strong>'+escapeHtml(name)+'</strong> · '+(index+1)+'/'+c.steps.length+'<br>'+escapeHtml(cleanTitle(c.steps[index]))+'</span><b>Riprendi '+arrow+'</b></a>';
      }
      const state=pct===100?'Completato':started?pct+'% completato':'Da iniziare';
      const action=pct===100?'Rivedi':started?'Riprendi':'Inizia corso';
      return `<a href="${href}" class="volume"><img src="${art}" alt="">
        <div><small>${c.steps.length} attività <span>${state}</span></small>
        <h2>${escapeHtml(name)}</h2><p>${escapeHtml(description)}</p>
        <b>${action} ${arrow}</b></div></a>`;
    }).join('');
    el('resume').innerHTML=resume;
    function layout(list){
      el('volumes').classList.toggle('lines',list);
      el('grid').setAttribute('aria-pressed',String(!list));
      el('lines').setAttribute('aria-pressed',String(list));
    }
    for(const id of ['lines','grid']) el(id).onclick=()=>{layout(id==='lines');storageWrite('ab-shelf',id)};
    layout(storageRead('ab-shelf').value==='lines');
  }

  function renderCourseSelector(){
    el('demoCourse').replaceChildren(...displayCourses().map(({c,i})=>new Option(card(c).name,String(i))));
    el('demoCourse').value=String(activeCourseIndex);
    el('modules').innerHTML=displayCourses().map(({c,i})=>{
      const {name,art}=card(c);
      return `<button class="module" onclick="editModule(${i})"><img src="${art}" alt="">
        <span><strong>${escapeHtml(name)}</strong><small>${c.steps.length} attività</small></span>
        <b>Modifica ${arrow}</b></button>`;
    }).join('');
  }

  function route(mode){
    currentMode=mode;
    el('courseObjectivesDrawer').hidden=true;
    el('btnHeaderObjectives').setAttribute('aria-expanded','false');
    document.body.dataset.view=mode;
    el('library').hidden=mode!=='library';
    el('lmsPlayerView').hidden=mode!=='player';
    el('lmsEditorView').hidden=mode!=='editor';
    for(const [cls,key] of [['.shelf','library'],['.author','editor']]){
      const link=document.querySelector(cls);
      if(key===mode) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    document.title=brand+' · '+(mode==='library'?'Biblioteca':mode==='editor'?'Studio autore':card(courses[activeCourseIndex]).name);
    updateStorageUI();
    updateFreeExploreUI();
    updatePreviewUI();
    closeSyllabusMobile();
    if(mode==='player') renderPlayerUI();
    else if(mode==='editor') renderEditorUI();
    else libraryView();
  }

  let authorOpen=false, backToStep=null, stepDirty=false, metaDirty=false;
  window.authorHome=async function(){
    if(metaDirty){
      const ok = window.ui ? await window.ui.confirm({
        title: 'Dettagli non salvati',
        message: 'Vuoi uscire dai dettagli del corso senza salvare le modifiche?',
        confirmText: 'Esci senza salvare',
        danger: false
      }) : confirm('Lasciare i dettagli senza salvarli?');
      if(!ok) return;
    }
    metaDirty=false;
    authorOpen=false;
    const url=new URL(location.href);
    url.searchParams.delete('course');
    history.replaceState(null,'',url);
    renderEditorUI();
    scrollTo(0,0);
    el('modules').children[activeCourseIndex]?.focus({preventScroll:true});
  };
  window.editModule=function(i){
    activeCourseIndex=i;
    selectedPreviewStepIndex=currentStepIndex=0;
    authorOpen=true;
    sanitizeCourseUrlParam(courses[i].id);
    renderEditorUI();
    scrollTo(0,0);
    document.querySelector('.back-list').focus({preventScroll:true});
  };
  function finishInit() {
    const params=new URLSearchParams(location.search);
    const id=params.get('course');
    let idx=courses.findIndex(c=>c.id===id);
    if(idx<0 && /^\d+$/.test(id) && courses[Number(id)]) idx=Number(id);
    activeCourseIndex=Math.max(0,idx);
    const edit=params.get('edit')==='1';
    authorOpen=edit && idx>=0;
    el('missing').hidden=idx>=0 || id===null;
    el('storageWarning').hidden=storageRead(STORAGE_KEYS.progress).ok;
    renderCourseSelector();
    if(edit){route('editor');const step=Number(params.get('activity'))-1;if(authorOpen&&courses[idx].steps[step]){selectedPreviewStepIndex=step;openStepModal(step);}}
    else if(idx<0) route('library');
    else {
      const course=courses[idx];
      const prog=getCourseProgress(course.id);
      currentStepIndex=resolveResumeStepIndex(course,prog);
      if(params.get('demo')==='1'){
        savedLearnerContext={courseIndex:idx,stepIndex:currentStepIndex};
        freeExploreMode=true;
        const target=Number(params.get('step'))-1;
        if(course.steps[target])currentStepIndex=target;
      }
      route('player');
    }

    compact.addEventListener('change',closeSyllabusMobile);
    addEventListener('pageshow',e=>{
      if(e.persisted && currentMode==='library')location.reload();
    });
    addEventListener('beforeunload',event=>{
      const volatile = !authorDemoMode && courses.some(c => collectCourseMediaRefs(c).some(r => getMediaMeta(r.uri)?.inMemoryOnly));
      if(stepDirty||metaDirty||volatile||catalogOrigin==='unsaved_memory'){
        event.preventDefault();
        event.returnValue=true;
      }
    });
    el('stepEditModal').oninput=()=>{stepDirty=true; updateLivePreviewFromModal();};
    document.addEventListener('keydown',e=>{
      const dialog=el('stepEditModal');
      if(e.key==='Escape'&&dialog.open&&!dialog.matches(':modal')&&!document.querySelector('dialog:modal')){
        closeStepModal();
      }
      if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&e.key.toLowerCase()==='z'&&currentMode==='editor'){
        const tag = document.activeElement?.tagName;
        if(tag!=='INPUT'&&tag!=='TEXTAREA'&&tag!=='SELECT'&&!document.activeElement?.isContentEditable){
          e.preventDefault();
          undoEditorAction();
        }
      }
    });
    // Una sola attività in scrittura. Non sostituire i campi non salvati.
    el('lmsEditorView').addEventListener('click',event=>{
      const button=event.target.closest('button');
      if(!button||button.closest('#stepEditModal'))return;
      if(stepDirty||(metaDirty&&!button.closest('.metadata'))){
        event.preventDefault();
        event.stopImmediatePropagation();
        showToast(stepDirty?'Salva o chiudi l’attività prima di proseguire.':'Salva i dettagli prima di proseguire.','info');
        if(stepDirty)el('m_title').focus();
        else {document.querySelector('.metadata').open=true;el('editCourseTitle').focus()}
      }
    },true);
    document.querySelector('.metadata').addEventListener('click',event=>{
      if(stepDirty&&event.target.closest('summary')){
        event.preventDefault();el('m_title').focus();showToast('Salva o chiudi l’attività prima di cambiare i dettagli.','info');
      }
    });
    el('stepEditModal').oncancel=e=>{e.preventDefault();closeStepModal()};
    document.querySelector('.metadata').oninput=()=>{metaDirty=true};
    document.addEventListener('keydown', e=>{
      const col=el('lmsSyllabusCol');
      if(!col.classList.contains('is-open'))return;
      if(e.key==='Escape')closeSyllabusMobile();
      if(e.key==='Tab'){
        const buttons=col.querySelectorAll('button');
        const edge=e.shiftKey?buttons[0]:buttons[buttons.length-1];
        if(document.activeElement===edge){
          e.preventDefault();
          (e.shiftKey?buttons[buttons.length-1]:buttons[0]).focus();
        }
      }
    });
  }

  document.addEventListener('DOMContentLoaded', initLmsData);

  // =========================================================
  // CONSULTAZIONE LIBERA (ESPLICITA, REVERSIBILE, ISOLATA)
  // =========================================================
  function updateFreeExploreUI() {
    const banner = document.getElementById('lmsFreeExploreBanner');
    const btn = document.getElementById('btnRecruiterUnlock');
    const label = document.getElementById('btnRecruiterUnlockLabel');
    if (banner) banner.hidden = !freeExploreMode||previewFromEditor;
    el('btnRecruiterUnlock').hidden=previewFromEditor||freeExploreMode;
    el('btnAnalytics').hidden=freeExploreMode;
    if (btn) {
      btn.setAttribute('aria-pressed', String(freeExploreMode));
      btn.classList.toggle('is-active', freeExploreMode);
    }
    if (label) {
      label.textContent = freeExploreMode ? 'Esci demo' : 'Esplora tutto';
    }
  }

  window.enterFreeExploreMode = function () {
    if (freeExploreMode) return;
    savedLearnerContext = {
      courseIndex: activeCourseIndex,
      stepIndex: currentStepIndex
    };
    demoQuizAnswers = {};
    demoGameAnswers = {};
    demoReflections = {};
    demoFlippedSteps = new Set();
    freeExploreMode = true;
    previewFromEditor = false;
    updateFreeExploreUI();
    updatePreviewUI();
    if (currentMode !== 'player') {
      setLmsMode('player');
    } else {
      renderCourseSelector();
      renderPlayerUI();
    }
    showToast('Consultazione libera attiva: i tuoi progressi reali non verranno modificati.', 'info', 4000);
  };

  window.exitFreeExploreMode = function () {
    if (!freeExploreMode) return;
    freeExploreMode = false;
    demoQuizAnswers = {};
    demoGameAnswers = {};
    demoReflections = {};
    demoFlippedSteps = new Set();

    if (savedLearnerContext) {
      activeCourseIndex = Math.max(0, Math.min(savedLearnerContext.courseIndex, courses.length - 1));
      const course = courses[activeCourseIndex];
      const prog = course ? getCourseProgress(course.id) : null;
      currentStepIndex = resolveResumeStepIndex(course, prog);
      const url=new URL(location.href);
      url.searchParams.delete('demo');
      url.searchParams.delete('step');
      url.searchParams.set('course',course.id);
      history.replaceState(null,'',url);
      savedLearnerContext = null;
    }

    updateFreeExploreUI();
    renderCourseSelector();
    renderPlayerUI();
    showToast('Consultazione libera terminata: ripristinato il tuo punto di studio.', 'success');
  };

  window.toggleFreeExploreMode = function () {
    if (freeExploreMode) exitFreeExploreMode();
    else enterFreeExploreMode();
  };

  // Alias di retrocompatibilità per eventuali riferimenti esterni
  window.unlockAllRecruiterMode = window.toggleFreeExploreMode;

  // =========================================================
  // ANTEPRIMA AUTORE
  // =========================================================
  function updatePreviewUI() {
    const bar = document.getElementById('lmsPreviewBar');
    if (bar) bar.hidden = !(previewFromEditor && currentMode === 'player');
  }

  window.previewActiveCourse = function(stepIdx=null){
    savedEditorCourseIndex=activeCourseIndex;
    const course = courses[activeCourseIndex];
    const requested = (stepIdx === null || stepIdx === undefined) ? selectedPreviewStepIndex : stepIdx;
    const safeIdx = Math.max(0, Math.min(Number(requested) || 0, Math.max(0, (course?.steps?.length || 1) - 1)));
    currentStepIndex=safeIdx;
    lastEditedStepId = course?.steps?.[safeIdx]?.id || lastEditedStepId;
    freeExploreMode=previewFromEditor=true;
    demoQuizAnswers={}; demoGameAnswers={}; demoReflections={}; demoFlippedSteps=new Set();
    route('player');
    window.scrollTo(0,0);
    el('lmsPreviewBar').querySelector('button').focus({preventScroll:true});
  };

  window.returnToEditorFromPreview = function(){
    previewFromEditor=freeExploreMode=false;
    activeCourseIndex=savedEditorCourseIndex;
    el('lmsStepContent').replaceChildren();
    route('editor');
    const course = courses[activeCourseIndex];
    if (lastEditedStepId && course) {
      const idx = course.steps.findIndex(s => s.id === lastEditedStepId);
      if (idx >= 0) selectedPreviewStepIndex = idx;
    }
    if(backToStep!==null && course?.steps?.[backToStep]) {
      selectedPreviewStepIndex = backToStep;
      openStepModal(backToStep);
    } else {
      renderEditorUI();
      el('editorStepsList')?.children[selectedPreviewStepIndex]?.querySelector('.step-row-title')?.focus();
    }
    backToStep=null;
  };

  // =========================================================
  // FLASHCARD & RIFLESSIONI
  // =========================================================
  window.adjustCurrentFlashcardHeight = function () {
    const contentArea = document.getElementById('lmsStepContent');
    if (!contentArea) return;
    const card = contentArea.querySelector('.flashcard-card');
    const front = contentArea.querySelector('.flashcard-front');
    const back = contentArea.querySelector('.flashcard-back');
    if (!card || !front || !back) return;

    if (isReducedMotionActive()) {
      card.style.minHeight = '0';
      card.style.height = 'auto';
      return;
    }

    const measureFace = (face) => {
      const clone = face.cloneNode(true);
      clone.style.position = 'fixed';
      clone.style.left = '-9999px';
      clone.style.top = '0';
      clone.style.width = (card.offsetWidth > 40 ? card.offsetWidth : 300) + 'px';
      clone.style.height = 'auto';
      clone.style.maxHeight = 'none';
      clone.style.minHeight = '0';
      clone.style.transform = 'none';
      clone.style.visibility = 'hidden';
      clone.style.overflow = 'visible';
      document.body.appendChild(clone);
      const h = clone.offsetHeight;
      document.body.removeChild(clone);
      return h;
    };

    const frontH = measureFace(front);
    const backH = measureFace(back);
    const maxH = Math.max(frontH, backH, 230);
    card.style.minHeight = (maxH + 14) + 'px';
    card.style.height = (maxH + 14) + 'px';
  };

  window.addEventListener('resize', () => {
    window.adjustCurrentFlashcardHeight();
  }, { passive: true });

  window.toggleFlashcardFlip = function (elem) {
    if (!elem) return;
    const flipped = elem.classList.toggle('is-flipped');
    elem.setAttribute('aria-pressed', String(flipped));
    window.adjustCurrentFlashcardHeight();

    const live = document.getElementById('flashcardLiveRegion');
    if (live) {
      live.textContent = flipped ? 'Retro della flashcard visibile.' : 'Fronte della flashcard visibile.';
    }

    const course = courses[activeCourseIndex];
    if (!course) return;
    const step = course.steps[currentStepIndex];
    const stepKey = getStepRefKey(course.id, step);
    if (freeExploreMode) {
      demoFlippedSteps.add(stepKey);
      return;
    }

    flashcardFlippedSteps.add(stepKey);
    recordXApiStatement('interacted', 'ha girato la flashcard per verifica attiva', course.steps[currentStepIndex]?.title || 'Flashcard');
    const btnNext = document.getElementById('btnNext');
    if (btnNext && btnNext.dataset.awaitingFlip === 'true') {
      btnNext.disabled = false;
      btnNext.dataset.awaitingFlip = 'false';
      btnNext.innerHTML = `<span>Continua al passaggio successivo</span><svg class="icon" aria-hidden="true"><use href="#i-arrow-right"></use></svg>`;
      const banner = document.getElementById('flashcardUnlockBanner');
      if (banner) {
        banner.className = 'unlock-banner ok';
        banner.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-check-circle"></use></svg><div><strong>Flashcard verificata.</strong> Ora puoi procedere al passaggio successivo.</div>`;
      }
    }
  };

  window.saveReflectionDraft = function (key, value) {
    const course = courses[activeCourseIndex];
    const step = course ? course.steps[currentStepIndex] : null;
    const minChars = Number(step && step.minChars) > 0 ? Number(step.minChars) : DEFAULT_REFLECTION_MIN_CHARS;
    const valTrimmed = (value || '').trim();
    const st = document.getElementById('reflectionStatus');
    const btnNext = document.getElementById('btnNext');
    const banner = document.getElementById('reflectionUnlockBanner');

    if (freeExploreMode) {
      demoReflections[key] = value;
      if (st) {
        st.textContent = `Nota temporanea di consultazione libera (${valTrimmed.length} caratteri · non salvata nello studio)`;
      }
      return;
    }

    const saved = loadReflectionsMap();
    saved[key] = value;
    memoryReflectionsFallback[key] = value;
    const writeRes = storageWrite(STORAGE_KEYS.reflections, JSON.stringify(saved));
    if (writeRes.ok) {
      delete memoryReflectionsFallback[key];
    }

    if (st) {
      if (!writeRes.ok) {
        st.textContent = 'Attenzione: impossibile salvare la riflessione nel browser (spazio pieno o archiviazione disattivata).';
      } else if (valTrimmed.length >= minChars) {
        st.textContent = `✓ Salvata localmente (${valTrimmed.length} caratteri)`;
      } else {
        st.textContent = `Scrivi ancora ${minChars - valTrimmed.length} caratteri per proseguire`;
      }
    }

    if (btnNext && btnNext.dataset.awaitingReflection === 'true') {
      const ready = valTrimmed.length >= minChars;
      if (ready) {
        btnNext.disabled = false;
        btnNext.dataset.awaitingReflection = 'false';
        btnNext.innerHTML = `<span>Continua al passaggio successivo</span><svg class="icon" aria-hidden="true"><use href="#i-arrow-right"></use></svg>`;
        if (banner) {
          banner.className = 'unlock-banner ok';
          banner.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-check-circle"></use></svg><div><strong>Riflessione pronta.</strong> Puoi procedere al passaggio successivo.</div>`;
        }
      }
    } else if (btnNext && step && step.type === 'reflection' && !isStepDoneAndNextUnlocked()) {
      const ready = valTrimmed.length >= minChars;
      btnNext.disabled = !ready;
      if (!ready) {
        btnNext.dataset.awaitingReflection = 'true';
        btnNext.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-edit"></use></svg><span>Scrivi una riflessione (${minChars} car.)</span>`;
      }
    }
  };

  function isStepDoneAndNextUnlocked() {
    const course = courses[activeCourseIndex];
    if (!course) return false;
    const prog = getCourseProgress(course.id);
    const { unlocked, completed } = getStepAccessState(course, prog);
    return completed.has(currentStepIndex) || unlocked.has(currentStepIndex + 1);
  }

  // =========================================================
  // OBIETTIVI DI BLOOM & INDICE MOBILE
  // =========================================================
  function renderObjectivesPanel(course) {
    const list = document.getElementById('courseObjectivesList');
    const toggleBtn = document.getElementById('btnHeaderObjectives');
    const drawer = document.getElementById('courseObjectivesDrawer');
    const objectives = (course && Array.isArray(course.objectives)) ? course.objectives : [];

    if (toggleBtn) {
      toggleBtn.hidden = objectives.length === 0;
    }
    if (!list) return;

    if (objectives.length === 0) {
      list.innerHTML = '';
      if (drawer) drawer.hidden = true;
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded',String(!compact.matches&&!document.body.classList.contains('fold')));
      return;
    }

    list.innerHTML = objectives.map(obj => `
      <div class="objective-item">
        <span class="bloom-tag">${escapeHtml(obj.bloom || 'Obiettivo')}</span>
        <span>${escapeHtml(obj.text || '')}</span>
      </div>
    `).join('');
  }

  window.toggleCourseObjectives = function () {
    const drawer = document.getElementById('courseObjectivesDrawer');
    const btn = document.getElementById('btnHeaderObjectives');
    if (!drawer) return;
    const opening = drawer.hidden;
    drawer.hidden = !opening;
    if (btn) btn.setAttribute('aria-expanded', String(opening));
  };

  window.toggleSyllabusMobile = function () {
    const col = document.getElementById('lmsSyllabusCol');
    if (!col) return;
    if(!compact.matches){
      document.body.classList.toggle('fold');
      el('btnOpenIndex').setAttribute('aria-expanded',String(!document.body.classList.contains('fold')));
      return;
    }
    if (col.classList.contains('is-open')) closeSyllabusMobile();
    else openSyllabusMobile();
  };

  window.openSyllabusMobile = function () {
    const col = document.getElementById('lmsSyllabusCol');
    const backdrop = document.getElementById('lmsSyllabusBackdrop');
    const toggleBtn = document.getElementById('btnOpenIndex');
    const closeBtn = document.getElementById('btnCloseIndex');
    if (!col) return;
    col.inert=false;
    lastIndexTriggerEl = document.activeElement;
    col.classList.add('is-open');
    if (backdrop) backdrop.hidden = false;
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'true');
    document.body.classList.add('lms-drawer-open');
    setTimeout(() => {
      const active = col.querySelector('.syllabus-item.is-active');
      if (active) active.focus({ preventScroll: false });
      else if (closeBtn) closeBtn.focus();
    }, 30);
  };

  window.closeSyllabusMobile = function () {
    const col = document.getElementById('lmsSyllabusCol');
    const backdrop = document.getElementById('lmsSyllabusBackdrop');
    const toggleBtn = document.getElementById('btnOpenIndex');
    if (!col) return;
    col.classList.remove('is-open');
    col.inert=compact.matches;
    if (backdrop) backdrop.hidden = true;
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded',String(!compact.matches&&!document.body.classList.contains('fold')));
    document.body.classList.remove('lms-drawer-open');
    if (lastIndexTriggerEl && typeof lastIndexTriggerEl.focus === 'function') {
      lastIndexTriggerEl.focus();
      lastIndexTriggerEl = null;
    }
  };

  // =========================================================
  // SIMULATED xAPI LOGGER (SOLO LOCALE, DISABILITATO IN DEMO)
  // =========================================================
  function recordXApiStatement(verbId, verbDisplay, objectName, resultData = null) {
    if (freeExploreMode) return;
    const readRes = storageRead(STORAGE_KEYS.xapi);
    let log = [];
    if (readRes.ok && readRes.value) {
      try {
        const parsed = JSON.parse(readRes.value);
        if (Array.isArray(parsed)) log = parsed;
      } catch {}
    }
    const course = courses[activeCourseIndex];
    const statement = {
      id: 'urn:uuid:' + (window.crypto && crypto.randomUUID ? crypto.randomUUID() : ('stmt-' + Date.now() + '-' + Math.floor(Math.random() * 10000))),
      timestamp: new Date().toISOString(),
      simulated: true,
      actor: {
        name: 'Discente locale (demo portfolio)',
        mbox: 'mailto:demo@example.invalid'
      },
      verb: {
        id: 'http://adlnet.gov/expapi/verbs/' + verbId,
        display: { 'it-IT': verbDisplay, 'en-US': verbId }
      },
      object: {
        id: `local://learning-lab/${course ? course.id : 'corso'}/${encodeURIComponent(objectName)}`,
        definition: {
          name: { 'it-IT': objectName },
          type: 'http://adlnet.gov/expapi/activities/microlearning-module'
        }
      }
    };
    if (resultData) statement.result = resultData;
    log.push(statement);
    if (log.length > 100) log.shift();
    storageWrite(STORAGE_KEYS.xapi, JSON.stringify(log));
  }

  window.exportXApiLog = function () {
    const readRes = storageRead(STORAGE_KEYS.xapi);
    let log = [];
    if (readRes.ok && readRes.value) {
      try { log = JSON.parse(readRes.value) || []; } catch {}
    }
    if (!Array.isArray(log) || log.length === 0) {
      showToast('Nessuna interazione registrata nel log xAPI simulato.', 'info');
      return;
    }
    downloadTextFile(
      JSON.stringify(log, null, 2),
      `xapi_simulato_${new Date().toISOString().slice(0, 10)}.json`,
      'application/json'
    );
    showToast(`Esportati ${log.length} statement xAPI simulati.`, 'success');
  };

  function downloadTextFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType + ';charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // =========================================================
  // AVANZAMENTO DEL CORSO
  // =========================================================
  function getCoursePct(course) {
    if (!course || !course.steps || !course.steps.length) return 0;
    const p = courseProgress[course.id];
    if (!p) return 0;
    if (Array.isArray(p.completedStepIds)) {
      const idSet = new Set(p.completedStepIds);
      const done = course.steps.filter(s => idSet.has(s.id)).length;
      return Math.min(100, Math.round((done / course.steps.length) * 100));
    }
    if (!Array.isArray(p.completedSteps)) return 0;
    const validDone = new Set(p.completedSteps.filter(i => Number.isInteger(i) && i >= 0 && i < course.steps.length));
    return Math.min(100, Math.round((validDone.size / course.steps.length) * 100));
  }

  window.setLmsMode = route;

  window.switchCourse = function (index) {
    let nextIdx = parseInt(index, 10);
    if (isNaN(nextIdx) || nextIdx < 0 || nextIdx >= courses.length) nextIdx = 0;
    activeCourseIndex = nextIdx;
    const course = courses[activeCourseIndex];
    if (!course) return;

    if(!freeExploreMode)sanitizeCourseUrlParam(course.id);

    if (freeExploreMode) {
      currentStepIndex = 0;
    } else {
      const prog = getCourseProgress(course.id);
      currentStepIndex = resolveResumeStepIndex(course, prog);
    }

    // Chiudi eventuale cassetto obiettivi o indice quando cambi corso
    const objDrawer = document.getElementById('courseObjectivesDrawer');
    const objBtn = document.getElementById('btnHeaderObjectives');
    if (objDrawer) objDrawer.hidden = true;
    if (objBtn) objBtn.setAttribute('aria-expanded', 'false');
    closeSyllabusMobile();

    el('demoCourse').value=String(activeCourseIndex);
    if (currentMode === 'player') renderPlayerUI();
    else renderEditorUI();
  };

  // =========================================================
  // METADATI COMPLETAMENTO & RISORSE FINALI PER CORSO
  // =========================================================
  function getCourseCompletionMeta(course) {
    const id = course ? course.id : '';
    if (id === 'corso-dinosauri-learning-object') {
      return {
        certUrl: 'attestato_giovane_paleontologo.html',
        certLabel: 'Diploma di Giovane Paleontologo (demo)',
        certModalText: "Riepilogo dimostrativo del Learning Object 'Dai Fossili alle Piume', con i capitoli animati e le verifiche paleontologiche.",
        infographicLabel: 'Copertina del Learning Object',
        cardsHTML: `
          <div class="completion-card">
            <h4>
              <svg class="icon" aria-hidden="true"><use href="#i-file-text"></use></svg>
              Scheda del Learning Object
            </h4>
            <p>Progettazione didattica, target 6–9 anni, illustrazioni di Zoe Pinzuti e struttura per Moodle e TalentLMS.</p>
            <div class="completion-card-links">
              <button type="button" class="btn btn-primary btn-sm" onclick="goToStep(0)">Rileggi scheda</button>
              <a href="moduli-formativi/corso-dinosauri-learning-object/scheda_learning_object_dinosauri.docx" download class="btn btn-secondary btn-sm">
                Scarica DOCX <svg class="icon" aria-hidden="true"><use href="#i-download"></use></svg>
              </a>
            </div>
          </div>
          <div class="completion-card">
            <h4>
              <svg class="icon" aria-hidden="true"><use href="#i-award"></use></svg>
              Attestato Giovane Paleontologo
            </h4>
            <p>Facsimile stampabile in formato A4 con il badge dell’Archaeopteryx (uso dimostrativo).</p>
            <a href="attestato_giovane_paleontologo.html" target="_blank" rel="noopener" class="btn btn-terra btn-sm">
              Apri attestato A4 <svg class="icon" aria-hidden="true"><use href="#i-external"></use></svg>
            </a>
          </div>
        `
      };
    }

    if (id === 'corso-ai-prompting') {
      const certUrl = 'attestato_completamento.html?course=corso-ai-prompting';
      return {
        certUrl,
        certLabel: 'Attestato dimostrativo · Lavorare con l’AI',
        certModalText: "Riepilogo dimostrativo del percorso 'Lavorare con l'AI: Prompting Efficace e Sicuro', con Formula dei 4 Mattoni, prevenzione Shadow AI e verifica delle fonti.",
        infographicLabel: 'Schema del modulo AI',
        cardsHTML: `
          <div class="completion-card">
            <h4>
              <svg class="icon" aria-hidden="true"><use href="#i-book"></use></svg>
              Storyboard e simulatore Gamindo
            </h4>
            <p>Leggi lo storyboard integrale (26 blocchi) oppure apri la versione Game-Based su Gamindo Builder.</p>
            <div class="completion-card-links">
              <a href="moduli-formativi/corso-ai-prompting/storyboard-ai-prompting.html" target="_blank" rel="noopener" class="btn btn-primary btn-sm">
                Storyboard (26 blocchi) <svg class="icon" aria-hidden="true"><use href="#i-external"></use></svg>
              </a>
              <a href="moduli-formativi/corso-ai-prompting/gioco-interattivo.html" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">
                Simulatore locale <svg class="icon" aria-hidden="true"><use href="#i-external"></use></svg>
              </a>
            </div>
          </div>
          <div class="completion-card">
            <h4>
              <svg class="icon" aria-hidden="true"><use href="#i-award"></use></svg>
              Attestato dimostrativo
            </h4>
            <p>Facsimile A4 personalizzato per il modulo sul prompting efficace e sicuro.</p>
            <a href="${certUrl}" target="_blank" rel="noopener" class="btn btn-terra btn-sm">
              Apri attestato A4 <svg class="icon" aria-hidden="true"><use href="#i-external"></use></svg>
            </a>
          </div>
        `
      };
    }

    if (id === 'corso-clark-mayer' || id === 'corso-benessere') {
      return {
        certUrl: 'attestato_completamento.html',
        certLabel: 'Attestato dimostrativo · Clark & Mayer',
        certModalText: "Riepilogo dimostrativo del percorso sul carico cognitivo, segmentazione e coerenza nella progettazione multimediale.",
        infographicLabel: 'Mappa concettuale: Scienza dell’Apprendimento Digitale',
        cardsHTML: `
          <div class="completion-card">
            <h4>
              <svg class="icon" aria-hidden="true"><use href="#i-file-text"></use></svg>
              Dispensa didattica riassuntiva
            </h4>
            <p>Sintesi operativa su memoria di lavoro, segmentazione e principio di coerenza con checklist.</p>
            <a href="dispensa_didattica_riassuntiva.html" target="_blank" rel="noopener" class="btn btn-primary btn-sm">
              Apri dispensa <svg class="icon" aria-hidden="true"><use href="#i-external"></use></svg>
            </a>
          </div>
          <div class="completion-card">
            <h4>
              <svg class="icon" aria-hidden="true"><use href="#i-award"></use></svg>
              Attestato dimostrativo
            </h4>
            <p>Facsimile A4 stampabile del modulo (non costituisce certificazione accreditata).</p>
            <a href="attestato_completamento.html" target="_blank" rel="noopener" class="btn btn-terra btn-sm">
              Apri attestato A4 <svg class="icon" aria-hidden="true"><use href="#i-external"></use></svg>
            </a>
          </div>
        `
      };
    }

    const safeCourseTitle = escapeHtml((course && course.title) || 'Modulo Didattico');
    const customTitleParam = encodeURIComponent((course && course.title) || 'Modulo formativo');
    const customCertUrl = `attestato_completamento.html?title=${customTitleParam}`;
    return {
      certUrl: customCertUrl,
      certLabel: 'Attestato dimostrativo',
      certModalText: `Riepilogo dimostrativo del modulo "${safeCourseTitle}" creato nell’editor locale.`,
      infographicLabel: 'Schema visivo del modulo',
      cardsHTML: `
        <div class="completion-card">
          <h4>
            <svg class="icon" aria-hidden="true"><use href="#i-file-text"></use></svg>
            Riepilogo del percorso
          </h4>
          <p>Rileggi dall’inizio i contenuti e le attività di questo modulo personalizzato.</p>
          <button type="button" class="btn btn-primary btn-sm" onclick="goToStep(0)">Torna all’inizio</button>
        </div>
        <div class="completion-card">
          <h4>
            <svg class="icon" aria-hidden="true"><use href="#i-award"></use></svg>
            Attestato dimostrativo
          </h4>
          <p>Facsimile A4 personalizzato con il titolo del modulo (uso dimostrativo).</p>
          <a href="${customCertUrl}" target="_blank" rel="noopener" class="btn btn-terra btn-sm">
            Apri attestato A4 <svg class="icon" aria-hidden="true"><use href="#i-external"></use></svg>
          </a>
        </div>
      `
    };
  }

  // =========================================================
  // RENDERING INDICE COMPLETO (TITOLI INTERI, MAI TRONCATI)
  // =========================================================
  function getStepIconName(type) {
    if (type === 'video') return 'video';
    if (type === 'audio') return 'headphones';
    if (type === 'flashcard') return 'layers';
    if (type === 'game') return 'target';
    if (type === 'reflection') return 'edit';
    if (type === 'quiz') return 'help';
    if (type === 'completion') return 'award';
    return 'file-text';
  }

  function renderSyllabus(course, unlocked, completed) {
    const navList = document.getElementById('lmsNavList');

    if (!navList || !course) return;

    navList.innerHTML = '';
    course.steps.forEach((step, idx) => {
      const isUnlocked = freeExploreMode || unlocked.has(idx);
      const isDone = !freeExploreMode && completed.has(idx);
      const isActive = idx === currentStepIndex;

      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `syllabus-item${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}${!isUnlocked ? ' is-locked' : ''}`;
      btn.setAttribute('aria-current', isActive ? 'step' : 'false');
      if (!isUnlocked) btn.setAttribute('aria-disabled', 'true');

      const iconName = getStepIconName(step.type);
      const typeLabel = STEP_TYPE_LABELS[step.type] || 'Passo';
      let stateIcon = '';
      if (!isUnlocked) {
        stateIcon = `<span class="syllabus-state is-state-locked" title="Bloccato"><svg class="icon" aria-hidden="true"><use href="#i-lock"></use></svg></span>`;
      } else if (isDone) {
        stateIcon = `<span class="syllabus-state is-state-done" title="Completato"><svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg></span>`;
      }

      btn.innerHTML = `
        <span class="syllabus-step-num">${idx + 1}</span>
        <span class="syllabus-item-body">
          <span class="syllabus-item-title">${escapeHtml(cleanTitle(step))}</span>
          <span class="syllabus-item-meta">
            <svg class="icon" aria-hidden="true"><use href="#i-${iconName}"></use></svg>
            <span>${escapeHtml(typeLabel)}</span>
          </span>
        </span>
        ${stateIcon}
      `;

      btn.onclick = () => {
        if (isUnlocked) {
          currentStepIndex = idx;
          closeSyllabusMobile();
          renderPlayerUI();
          scrollToLessonTop();
        } else {
          showToast('Passaggio bloccato. Completa prima il passaggio precedente oppure attiva "Esplora tutto".', 'info');
        }
      };

      li.appendChild(btn);
      navList.appendChild(li);
    });
  }

  function updateProgressUI(course, completed) {
    const totalSteps = course.steps.length;
    const progressPercent = totalSteps > 0 ? Math.min(100, Math.round((completed.size / totalSteps) * 100)) : 0;
    const fill = document.getElementById('lmsProgressFill');
    const text = document.getElementById('lmsProgressText');
    const frac = document.getElementById('lmsProgressFraction');
    const indexLabel = document.getElementById('btnOpenIndexLabel');

    if (fill) fill.style.width = (freeExploreMode ? 0 : progressPercent) + '%';
    if (text) text.textContent = freeExploreMode ? 'Demo' : `${progressPercent}%`;
    if (frac) frac.textContent = freeExploreMode ? `${currentStepIndex + 1}/${totalSteps}` : `${completed.size}/${totalSteps}`;
    if (indexLabel) indexLabel.textContent = 'Indice';
    el('demoCourse').value=String(activeCourseIndex);
  }

    // Helper: render optional image, audio, transcript, captions & attachments on any step
  function renderStepMediaExtras(step, keyPrefix) {
    let html = '';

    if (step.imageUrl && isSafeResourceUrl(step.imageUrl)) {
      const resolvedImg = resolveMediaUrl(step.imageUrl);
      const missing = isMediaMissing(step.imageUrl);
      const alt = step.imageAlt || step.title || 'Risorsa visiva';
      if (missing) {
        html += `
          <figure class="step-figure has-media-error">
            <div class="media-missing-note" role="status">
              Immagine locale mancante nell’archivio del browser (<code>${escapeHtml(step.imageUrl)}</code>). Caricala di nuovo o importa il pacchetto <code>.radura.zip</code>.
            </div>
            ${step.imageCaption ? `<figcaption>${escapeHtml(step.imageCaption)}</figcaption>` : ''}
          </figure>
        `;
      } else {
        html += `
          <figure class="step-figure">
            <img src="${escapeHtml(resolvedImg)}" alt="${escapeHtml(alt)}" loading="lazy" onerror="this.closest('figure').classList.add('has-media-error'); this.style.display='none';">
            <div class="media-missing-note" role="status">
              Risorsa visiva non trovata: <code>${escapeHtml(step.imageUrl)}</code>. Caricala dallo Studio autore oppure copia il file in <code>portfolio_topografico/moduli-formativi/</code>.
            </div>
            ${step.imageCaption ? `<figcaption>${escapeHtml(step.imageCaption)}</figcaption>` : ''}
          </figure>
        `;
      }
    }

    if (step.type !== 'audio' && step.audioUrl && isSafeResourceUrl(step.audioUrl)) {
      html += renderAudioPlayerBlock(step.audioUrl, `${keyPrefix}_audio`, step.audioLabel || 'Ascolta la narrazione di questa lezione', step.audioDuration, step.captionsUrl);
    }

    if (step.transcript) {
      html += `
        <details class="step-transcript"${isMediaMissing(step.audioUrl) || (step.type === 'audio' && !step.audioUrl) ? ' open' : ''}>
          <summary>Trascrizione testuale</summary>
          <div class="step-transcript-body">${lessonMarkup(step.transcript)}</div>
        </details>
      `;
    }

    if (Array.isArray(step.attachments) && step.attachments.length > 0) {
      const items = step.attachments
        .filter(att => att && att.url && isSafeResourceUrl(att.url))
        .map(att => {
          const external = isExternalUrl(att.url);
          const resolvedUrl = resolveMediaUrl(att.url);
          const missing = isMediaMissing(att.url);
          const meta = getMediaMeta(att.url);
          const lbl = att.label || meta?.name || att.url.split('/').pop() || 'Allegato';
          const sizeStr = meta?.size ? ` · ${formatFileSize(meta.size)}` : '';
          if (missing) {
            return `<li class="step-attachment-missing">Allegato mancante: <strong>${escapeHtml(lbl)}</strong> (<code>${escapeHtml(att.url)}</code>)</li>`;
          }
          const dlName = meta?.name ? escapeHtml(meta.name) : '';
          return `
            <li>
              <a href="${escapeHtml(resolvedUrl)}" ${external ? 'target="_blank" rel="noopener noreferrer"' : `download="${dlName}"`} class="step-attachment-link">
                <svg class="icon" aria-hidden="true"><use href="#i-paperclip"></use></svg>
                <span>${escapeHtml(lbl)}${sizeStr}</span>
                <svg class="icon" aria-hidden="true"><use href="#i-${external ? 'external' : 'download'}"></use></svg>
              </a>
            </li>`;
        }).join('');
      if (items) {
        html += `
          <div class="step-attachments">
            <h4>Materiali allegati</h4>
            <ul>${items}</ul>
          </div>
        `;
      }
    }

    return html;
  }

  function renderAudioPlayerBlock(audioUrl, audioId, label, declaredDuration, captionsUrl = '') {
    const isExt = isExternalUrl(audioUrl);
    const resolvedAudio = resolveMediaUrl(audioUrl);
    const missing = isMediaMissing(audioUrl);
    const resolvedCaptions = captionsUrl && isSafeResourceUrl(captionsUrl) ? resolveMediaUrl(captionsUrl) : '';
    const meta = getMediaMeta(audioUrl);
    if (missing) {
      return `
        <div class="audio-lesson-card has-media-error">
          <div class="media-missing-note" role="status">
            Audio locale non trovato in questo browser (<code>${escapeHtml(audioUrl)}</code>). Caricalo dallo Studio autore o importa il pacchetto <code>.radura.zip</code>.
          </div>
        </div>
      `;
    }
    const trackTag = resolvedCaptions
      ? `<track kind="captions" srclang="it" label="Sottotitoli (IT)" src="${escapeHtml(resolvedCaptions)}" default>`
      : '';
    return `
      <div class="audio-lesson-card">
        <div class="audio-lesson-head">
          <span class="audio-lesson-label">
            <svg class="icon" aria-hidden="true"><use href="#i-headphones"></use></svg>
            <strong>${escapeHtml(label || 'Lezione narrata')}</strong>
          </span>
          <span class="audio-duration-badge" id="${audioId}_dur">${declaredDuration ? escapeHtml(declaredDuration) : (meta?.size ? formatFileSize(meta.size) : (isExt ? 'Audio esterno' : ''))}</span>
        </div>
        <audio id="${audioId}" src="${escapeHtml(resolvedAudio)}" controls preload="metadata" class="audio-lesson-el">${trackTag}</audio>
        <div class="media-missing-note audio-error-note" id="${audioId}_err" hidden role="status">
          Audio non disponibile. Puoi proseguire con i materiali qui sotto.
        </div>
        <div class="audio-speed-row" role="group" aria-label="Velocità di riproduzione">
          <span>Velocità:</span>
          ${[0.85, 1, 1.25, 1.5].map(rate => `<button type="button" class="audio-speed-btn${rate === 1 ? ' is-active' : ''}" aria-pressed="${rate === 1}" data-audio-id="${audioId}" data-rate="${rate}">${String(rate).replace('.', ',')}×</button>`).join('')}
          ${resolvedCaptions ? '<span class="media-ext-pill">Sottotitoli VTT</span>' : ''}
          ${isExt ? '<span class="media-ext-pill">Risorsa esterna</span>' : ''}
        </div>
      </div>
    `;
  }

  function wireMediaListeners(container) {
    if (!container) return;
    container.querySelectorAll('audio.audio-lesson-el').forEach(audio => {
      const durEl = document.getElementById(audio.id + '_dur');
      const errEl = document.getElementById(audio.id + '_err');
      audio.addEventListener('loadedmetadata', () => {
        const formatted = formatSeconds(Math.floor(audio.duration) || audio.duration);
        if (durEl && formatted) durEl.textContent = formatted;
        if (errEl) errEl.hidden = true;
      });
      audio.addEventListener('error', () => {
        if (errEl) errEl.hidden = false;
        const transcript = container.querySelector('.step-transcript');
        if (transcript) transcript.open = true;
      });
    });

    container.querySelectorAll('.audio-speed-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const audio = document.getElementById(btn.dataset.audioId);
        if (!audio) return;
        const rate = parseFloat(btn.dataset.rate) || 1;
        audio.playbackRate = rate;
        btn.parentElement.querySelectorAll('.audio-speed-btn').forEach(b => {
          b.classList.toggle('is-active', b === btn);
          b.setAttribute('aria-pressed', String(b === btn));
        });
      });
    });

    container.querySelectorAll('video[data-duration-target]').forEach(video => {
      const target = document.getElementById(video.dataset.durationTarget);
      const errEl = document.getElementById(video.dataset.errorTarget);
      video.addEventListener('loadedmetadata', () => {
        const formatted = formatSeconds(video.duration);
        if (target && formatted) target.textContent = `Durata: ${formatted}`;
      });
      video.addEventListener('error', () => {
        if (errEl) errEl.hidden = false;
      });
    });
  }

  // =========================================================
  // 1. STUDENT PLAYER VIEW
  // =========================================================
  function renderPlayerUI() {
    const course = courses[activeCourseIndex];
    if (currentMode!=='player'||!course || !course.steps || course.steps.length === 0) return;

    currentStepIndex = Math.max(0, Math.min(currentStepIndex, course.steps.length - 1));
    const prog = getCourseProgress(course.id);
    const totalSteps = course.steps.length;
    const step = course.steps[currentStepIndex];

    if (!freeExploreMode && step) {
      prog.lastStepId = step.id;
      prog.lastStepIndex = currentStepIndex;
      prog.visited = true;
      storageWrite(lastCourseKey, course.id);
    }

    // Se è la schermata di conclusione in modalità studio e tutti i passaggi precedenti sono completi,
    // segna completata anche la conclusione PRIMA di calcolare percentuale e indice (fix 94% -> 100%).
    let { unlocked, completed, unlockedIds, completedIds } = getStepAccessState(course, prog);
    if (step.type === 'completion' && !freeExploreMode && !completed.has(currentStepIndex)) {
      const allOthersDone = course.steps.every((_, i) => i === currentStepIndex || completed.has(i));
      if (allOthersDone) {
        completed.add(currentStepIndex);
        completedIds.add(step.id);
        prog.completedStepIds = Array.from(completedIds);
        syncLegacyProgressProjection(course, prog);
        recordXApiStatement('completed', 'ha completato il modulo formativo', course.title, { completion: true });
      }
    }

    if (!freeExploreMode) {
      saveProgress();
    }

    // Header Info
    const summary=card(course);
    el('lessonArt').src=summary.art;
    el('lmsCourseTitleHeader').textContent=summary.name;
    document.title=brand+' · '+summary.name;

    renderObjectivesPanel(course);
    updateProgressUI(course, completed);
    renderSyllabus(course, unlocked, completed);

    const contentArea = document.getElementById('lmsStepContent');
    if (!contentArea || !step) return;

    const currentStepKey = getStepRefKey(course.id, step);
    const legacyStepKey = getLegacyStepKey(course.id, currentStepIndex);
    if (!freeExploreMode && lastExperiencedStepKey !== currentStepKey) {
      recordXApiStatement('experienced', 'ha aperto il passaggio', step.title);
      lastExperiencedStepKey = currentStepKey;
    }

    contentArea.classList.remove('is-entering');
    if (!isReducedMotionActive()) {
      void contentArea.offsetWidth;
      contentArea.classList.add('is-entering');
    }

    const isStepAlreadyDone = !freeExploreMode && completed.has(currentStepIndex);
    const nextIdx = currentStepIndex + 1;
    const isLastStep = currentStepIndex === totalSteps - 1;
    const nextStepObj = !isLastStep ? course.steps[nextIdx] : null;
    const nextIsCompletion = Boolean(nextStepObj && nextStepObj.type === 'completion');

    let stepHTML = '';
    if (step.type !== 'completion') {
      stepHTML = `
        <div class="step-meta-top">
          <span class="step-badge">${currentStepIndex+1} / ${totalSteps}　·　${escapeHtml(STEP_TYPE_LABELS[step.type] || 'Lezione')}</span>
          
        </div>
        <h3 class="step-title">${escapeHtml(cleanTitle(step))}</h3>
      `;
    }

    // ---- VIDEO ----
    if (step.type === 'video') {
      const embedUrl = formatVideoEmbed(step.videoUrl);
      const isVertical = Boolean(step.isVertical || step.format === 'vertical');
      const frameClass = isVertical ? 'video-frame video-vertical' : 'video-frame';
      const isExt = isExternalUrl(embedUrl);

      if (embedUrl) {
        const resolvedVideo = resolveMediaUrl(embedUrl);
        const videoMissing = isMediaMissing(embedUrl);
        const direct = isDirectVideoFile(embedUrl) || isMediaUri(embedUrl);
        const vidId = `step_video_${currentStepIndex}`;
        const durId = `step_video_dur_${currentStepIndex}`;
        const errId = `step_video_err_${currentStepIndex}`;
        const resolvedCap = step.captionsUrl && isSafeResourceUrl(step.captionsUrl) ? resolveMediaUrl(step.captionsUrl) : '';
        const trackTag = resolvedCap ? `<track kind="captions" srclang="it" label="Sottotitoli (IT)" src="${escapeHtml(resolvedCap)}" default>` : '';
        const mediaTag = videoMissing
          ? `<div class="media-missing-note" role="status">Video locale non trovato nell’archivio del browser (<code>${escapeHtml(step.videoUrl)}</code>).</div>`
          : (direct
            ? `<video id="${vidId}" src="${escapeHtml(resolvedVideo)}" controls playsinline preload="metadata" data-duration-target="${durId}" data-error-target="${errId}">${trackTag}</video>`
            : `<iframe src="${escapeHtml(embedUrl)}" title="${escapeHtml(step.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`);

        stepHTML += `
          <div class="${frameClass}">${mediaTag}</div>
          <div class="media-caption-bar">
            <span>${escapeHtml(step.videoTitle || step.title)}</span>
            <span id="${durId}">${step.videoDuration ? `Durata: ${escapeHtml(step.videoDuration)}` : (isExt ? 'Video esterno · richiede rete' : '')}</span>
          </div>
          <div class="media-missing-note" id="${errId}" hidden role="status">
            Video non disponibile al percorso <code>${escapeHtml(step.videoUrl)}</code>. Verifica la presenza del file in <code>portfolio_topografico/</code>.
          </div>
          ${step.text ? `<div class="content-panel">${lessonMarkup(step.text)}</div>` : ''}
          ${renderStepMediaExtras(step, `step_${currentStepIndex}`)}
        `;
      } else {
        stepHTML += `
          <div class="video-placeholder-card">
            <div class="video-placeholder-icon"><svg class="icon" aria-hidden="true"><use href="#i-video"></use></svg></div>
            <div>
              <strong>${escapeHtml(step.videoTitle || 'Video non ancora collegato')}</strong>
              <p>Aggiungi un link YouTube/Vimeo oppure un file <code>.mp4</code> locale dall’Editor per riprodurre questo contenuto.</p>
              ${step.videoDuration ? `<span class="video-placeholder-meta">Durata prevista: ${escapeHtml(step.videoDuration)}</span>` : ''}
            </div>
          </div>
          ${step.text ? `<div class="content-panel">${lessonMarkup(step.text)}</div>` : ''}
          ${renderStepMediaExtras(step, `step_${currentStepIndex}`)}
        `;
      }

      stepHTML += isStepAlreadyDone
        ? `<div class="unlock-banner ok"><svg class="icon" aria-hidden="true"><use href="#i-check-circle"></use></svg><div><strong>Passaggio completato.</strong> Puoi rivedere il video o proseguire.</div></div>`
        : (freeExploreMode ? '' : `<div class="unlock-banner"><svg class="icon" aria-hidden="true"><use href="#i-video"></use></svg><div>Quando hai terminato la visione, usa il pulsante in basso per proseguire.</div></div>`);
    }

    // ---- AUDIO (LEZIONE NARRATA) ----
    else if (step.type === 'audio') {
      if (step.audioUrl && isSafeResourceUrl(step.audioUrl)) {
        stepHTML += renderAudioPlayerBlock(step.audioUrl, `step_audio_${currentStepIndex}`, step.audioLabel || 'Audio della lezione', step.audioDuration, step.captionsUrl);
      } else {
        stepHTML += `
          <div class="video-placeholder-card">
            <div class="video-placeholder-icon"><svg class="icon" aria-hidden="true"><use href="#i-headphones"></use></svg></div>
            <div>
              <strong>Audio narrato non ancora collegato</strong>
              <p>Puoi continuare con i materiali disponibili. Chi crea la lezione può caricare il file dallo Studio autore.</p>
            </div>
          </div>
        `;
      }
      if (step.text) {
        stepHTML += `<div class="content-panel">${lessonMarkup(step.text)}</div>`;
      }
      stepHTML += renderStepMediaExtras(step, `step_${currentStepIndex}`);
      stepHTML += isStepAlreadyDone
        ? `<div class="unlock-banner ok"><svg class="icon" aria-hidden="true"><use href="#i-check-circle"></use></svg><div><strong>Passaggio completato.</strong> Puoi riascoltare la traccia o continuare.</div></div>`
        : (freeExploreMode ? '' : `<div class="unlock-banner"><svg class="icon" aria-hidden="true"><use href="#i-headphones"></use></svg><div>Dopo l’ascolto o la lettura, prosegui con il pulsante in basso.</div></div>`);
    }

    // ---- TEXT ----
    else if (step.type === 'text') {
      stepHTML += `<div class="content-panel">${lessonMarkup(step.text || '')}</div>`;
      if (course.id === 'corso-dinosauri-learning-object' && currentStepIndex === 0 && course.steps.length > 1) {
        stepHTML += `
          <div class="teacher-note-box">
            <p><strong>Nota per docenti e progettisti:</strong> questa prima scheda presenta il progetto e i crediti didattici. Il percorso pensato per i bambini (6–9 anni) inizia dal Capitolo 1.</p>
            <button type="button" class="btn btn-secondary btn-sm" onclick="nextStep()">Inizia dal Capitolo 1 <svg class="icon" aria-hidden="true"><use href="#i-arrow-right"></use></svg></button>
          </div>
        `;
      }
      stepHTML += renderStepMediaExtras(step, `step_${currentStepIndex}`);

    }

    // ---- FLASHCARD ----
    else if (step.type === 'flashcard') {
      const alreadyFlipped = freeExploreMode ? demoFlippedSteps.has(currentStepKey) : flashcardFlippedSteps.has(currentStepKey);
      stepHTML += `
        <div class="activity-box">
          <div class="activity-meta">
            <span>Flashcard di ripasso</span>
            <span>Richiamo attivo</span>
          </div>
          <div id="flashcardLiveRegion" class="sr-only" aria-live="polite"></div>
          <button type="button" class="flashcard-container${alreadyFlipped ? ' is-flipped' : ''}" onclick="toggleFlashcardFlip(this)" aria-pressed="${String(alreadyFlipped)}" aria-label="Gira la flashcard per vedere la risposta">
            <div class="flashcard-card">
              <div class="flashcard-face flashcard-front">
                <span class="flashcard-badge">Domanda / concetto</span>
                <div class="flashcard-text">${lessonMarkup(step.frontText || '')}</div>
                <div class="flashcard-hint"><svg class="icon" aria-hidden="true"><use href="#i-refresh"></use></svg> Tocca o premi Invio/Spazio per girare</div>
              </div>
              <div class="flashcard-face flashcard-back">
                <span class="flashcard-badge">Risposta e spiegazione</span>
                <div class="flashcard-text">${lessonMarkup(step.backText || '')}</div>
                <div class="flashcard-hint"><svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg> Premi di nuovo per tornare alla domanda</div>
              </div>
            </div>
          </button>
          ${step.tip ? `<p class="form-hint">Suggerimento: ${escapeHtml(step.tip)}</p>` : ''}
        </div>
        ${renderStepMediaExtras(step, `step_${currentStepIndex}`)}
      `;
      if (!freeExploreMode) {
        stepHTML += `<div class="unlock-banner ${(isStepAlreadyDone || alreadyFlipped) ? 'ok' : ''}" id="flashcardUnlockBanner">
          <svg class="icon" aria-hidden="true"><use href="#i-${(isStepAlreadyDone || alreadyFlipped) ? 'check-circle' : 'layers'}"></use></svg>
          <div>${(isStepAlreadyDone || alreadyFlipped) ? '<strong>Flashcard verificata.</strong> Puoi procedere o girarla di nuovo per ripassare.' : 'Gira la flashcard per controllare la risposta e abilitare il passaggio successivo.'}</div>
        </div>`;
      }
    }

    // ---- GAME (SCENARIO) ----
    else if (step.type === 'game') {
      const opts = step.options || [];
      const demoChoice = freeExploreMode ? demoGameAnswers[currentStepKey] : undefined;
      const showCorrect = isStepAlreadyDone && !freeExploreMode;
      const demoFeedback = (freeExploreMode && demoChoice !== undefined && opts[demoChoice]) ? opts[demoChoice] : null;

      stepHTML += `
        <div class="activity-box">

          <div class="activity-prompt">${lessonMarkup(step.scenario || '')}</div>
          <div class="option-list">
            ${opts.map((opt, i) => {
              const letter = String.fromCharCode(65 + i);
              let cls = '';
              if (showCorrect && opt.correct) cls = 'is-correct';
              else if (demoChoice === i) cls = opt.correct ? 'is-correct' : 'is-wrong';
              return `
                <button type="button" class="option-btn ${cls}" id="game_btn_${i}" onclick="checkGameOption(${i})">
                  <span class="option-key">${letter}</span>
                  <span>${escapeHtml(opt.text)}</span>
                </button>
              `;
            }).join('')}
          </div>
          <div class="feedback-box ${showCorrect ? 'ok' : (demoFeedback ? (demoFeedback.correct ? 'ok' : 'ko') : '')}" id="gameFeedback" role="status" style="display:${(showCorrect || demoFeedback) ? 'block' : 'none'};">
            ${demoFeedback ? lessonMarkup(demoFeedback.feedback) : (showCorrect ? '<strong>Scenario già superato.</strong> Puoi provare un’altra risposta o procedere.' : '')}
          </div>
        </div>
        ${renderStepMediaExtras(step, `step_${currentStepIndex}`)}
      `;
      if (!freeExploreMode) {
        stepHTML += `<div class="unlock-banner ${isStepAlreadyDone ? 'ok' : ''}" id="gameUnlockBanner">
          <svg class="icon" aria-hidden="true"><use href="#i-${isStepAlreadyDone ? 'check-circle' : 'lock'}"></use></svg>
          <div>${isStepAlreadyDone ? '<strong>Scenario completato.</strong> Il passaggio successivo è sbloccato.' : 'Seleziona la scelta corretta per sbloccare il passaggio successivo.'}</div>
        </div>`;
      }
    }

    // ---- REFLECTION (con supporto rubrica di autovalutazione ed esempio commentato) ----
    else if (step.type === 'reflection') {
      const refPrompt = step.prompt || step.scenario || 'Annota qui la tua riflessione personale:';
      const refPlaceholder = step.placeholder || step.tip || 'Scrivi qui la tua riflessione...';
      const minChars = Number(step.minChars) > 0 ? Number(step.minChars) : DEFAULT_REFLECTION_MIN_CHARS;
      const savedVal = getReflectionValue(currentStepKey, legacyStepKey);
      const hasEnough = savedVal.trim().length >= minChars;
      const rubricItems = Array.isArray(step.rubric) ? step.rubric.filter(r => r && r.label) : [];
      const checkedMap = (!freeExploreMode && step.id && prog.rubricChecksByStepId?.[step.id]) || demoRubricChecks[currentStepKey] || {};
      const checkedCount = rubricItems.filter((r, ri) => Boolean(checkedMap[r.id || `c${ri}`])).length;

      const rubricHTML = rubricItems.length ? `
        <div class="rubric-box" aria-label="Rubrica di autovalutazione">
          <div class="rubric-head">
            <strong>Autovalutazione guidata</strong>
            <span class="rubric-score" id="rubricScore">${checkedCount}/${rubricItems.length} criteri verificati</span>
          </div>
          <p class="form-hint">Controlla il tuo testo rispetto ai criteri qui sotto e rivedilo liberamente. Nessuna valutazione automatica AI.</p>
          <ul class="rubric-list">
            ${rubricItems.map((item, ri) => {
              const cid = escapeHtml(item.id || `c${ri}`);
              const isChecked = Boolean(checkedMap[item.id || `c${ri}`]);
              return `<li>
                <label class="rubric-item">
                  <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="toggleRubricCheck('${escapeHtml(currentStepKey)}', '${escapeHtml(step.id || '')}', '${cid}', this.checked, ${rubricItems.length})">
                  <span><strong>${escapeHtml(item.label)}</strong>${item.hint ? `<small>${escapeHtml(item.hint)}</small>` : ''}</span>
                </label>
              </li>`;
            }).join('')}
          </ul>
        </div>
      ` : '';

      const exampleHTML = step.workedExample ? `
        <details class="worked-example-box">
          <summary>Confronta con un esempio commentato</summary>
          <div class="worked-example-body">${lessonMarkup(step.workedExample)}</div>
        </details>
      ` : '';

      const safeRefKey = escapeHtml(currentStepKey);
      stepHTML += `
        <div class="activity-box">
          <div class="activity-meta">
            <span>${rubricItems.length ? 'Laboratorio pratico' : 'Riflessione guidata'}</span>
            <span>${freeExploreMode ? 'Prova temporanea' : 'Diario locale'}</span>
          </div>
          <div class="activity-prompt">${lessonMarkup(refPrompt)}</div>
          <div class="reflection-box">
            <label for="reflectionInput" class="form-label">${freeExploreMode ? 'Scrivi una prova (non verrà salvata nei tuoi progressi):' : 'Le tue annotazioni (salvate solo in questo browser, sempre modificabili):'}</label>
            <textarea class="form-input reflection-textarea" id="reflectionInput" placeholder="${escapeHtml(refPlaceholder)}" oninput="saveReflectionDraft('${safeRefKey}', this.value)">${escapeHtml(savedVal)}</textarea>
            <div class="reflection-actions">
              <span class="form-hint" id="reflectionStatus">${
                freeExploreMode
                  ? `Nota temporanea di consultazione libera (${savedVal.trim().length} caratteri · non salvata nello studio)`
                  : (hasEnough ? `✓ Salvata localmente (${savedVal.trim().length} caratteri)` : `Scrivi almeno ${minChars} caratteri (mancano ${Math.max(0, minChars - savedVal.trim().length)})`)
              }</span>
            </div>
          </div>
          ${rubricHTML}
          ${exampleHTML}
        </div>
        ${renderStepMediaExtras(step, `step_${currentStepIndex}`)}
      `;
      if (!freeExploreMode) {
        stepHTML += `<div class="unlock-banner ${(isStepAlreadyDone || hasEnough) ? 'ok' : ''}" id="reflectionUnlockBanner">
          <svg class="icon" aria-hidden="true"><use href="#i-${(isStepAlreadyDone || hasEnough) ? 'check-circle' : 'edit'}"></use></svg>
          <div>${(isStepAlreadyDone || hasEnough) ? '<strong>Riflessione salvata.</strong> Puoi procedere al passaggio successivo.' : `Scrivi almeno ${minChars} caratteri per proseguire.`}</div>
        </div>`;
      }
    }

    // ---- QUIZ ----
    else if (step.type === 'quiz') {
      const opts = step.options || [];
      const demoChoice = freeExploreMode ? demoQuizAnswers[currentStepKey] : undefined;
      const showCorrect = isStepAlreadyDone && !freeExploreMode;
      const demoFeedback = (freeExploreMode && demoChoice !== undefined && opts[demoChoice]) ? opts[demoChoice] : null;
      const doneText = nextIsCompletion
        ? '<strong>Verifica superata.</strong> Puoi aprire la schermata finale del modulo.'
        : '<strong>Verifica superata.</strong> Il passaggio successivo è sbloccato.';

      stepHTML += `
        <div class="activity-box">

          <div class="activity-prompt">${escapeHtml(step.question || '')}</div>
          <div class="option-list">
            ${opts.map((opt, i) => {
              const letter = String.fromCharCode(65 + i);
              let cls = '';
              if (showCorrect && opt.correct) cls = 'is-correct';
              else if (demoChoice === i) cls = opt.correct ? 'is-correct' : 'is-wrong';
              return `
                <button type="button" class="option-btn ${cls}" id="quiz_btn_${i}" onclick="checkQuizOption(${i})">
                  <span class="option-key">${letter}</span>
                  <span>${escapeHtml(opt.text)}</span>
                </button>
              `;
            }).join('')}
          </div>
          <div class="feedback-box ${showCorrect ? 'ok' : (demoFeedback ? (demoFeedback.correct ? 'ok' : 'ko') : '')}" id="quizFeedback" role="status" style="display:${(showCorrect || demoFeedback) ? 'block' : 'none'};">
            ${demoFeedback ? lessonMarkup(demoFeedback.feedback) : (showCorrect ? doneText : '')}
          </div>
        </div>
        ${renderStepMediaExtras(step, `step_${currentStepIndex}`)}
      `;
      if (!freeExploreMode) {
        stepHTML += `<div class="unlock-banner ${isStepAlreadyDone ? 'ok' : ''}" id="quizUnlockBanner">
          <svg class="icon" aria-hidden="true"><use href="#i-${isStepAlreadyDone ? 'check-circle' : 'lock'}"></use></svg>
          <div>${isStepAlreadyDone ? doneText : (nextIsCompletion ? 'Rispondi correttamente per sbloccare la schermata finale.' : 'Rispondi correttamente per sbloccare il passaggio successivo.')}</div>
        </div>`;
      }
    }

    // ---- COMPLETION ----
    else if (step.type === 'completion') {
      const badgeSrc = step.badgeImage || course.badgeImage;
      const badgeHeroHTML = badgeSrc && isSafeResourceUrl(badgeSrc)
        ? `<div class="completion-badge-showcase"><img src="${escapeHtml(badgeSrc)}" alt="Badge del modulo" class="completion-badge-img"></div>`
        : `<div class="completion-trophy"><svg class="icon" aria-hidden="true"><use href="#i-award"></use></svg></div>`;

      const completionMeta = getCourseCompletionMeta(course);
      const allComplete = !freeExploreMode && completed.size >= totalSteps;
      const statusBadge = freeExploreMode
        ? 'Anteprima conclusione · Consultazione libera'
        : (allComplete ? 'Modulo completato al 100% (locale)' : 'Conclusione · Alcuni passaggi ancora da completare');

      const infographicUrl = step.infographicUrl || course.infographicUrl;
      const infographicHTML = (infographicUrl && isSafeResourceUrl(infographicUrl)) ? `
        <div class="infographic-box">
          <p class="infographic-caption">
            <svg class="icon" aria-hidden="true"><use href="#i-layers"></use></svg>
            ${completionMeta.infographicLabel}
          </p>
          <a href="${escapeHtml(infographicUrl)}" target="_blank" rel="noopener" title="Apri immagine a dimensione intera">
            <img src="${escapeHtml(infographicUrl)}" alt="${escapeHtml(course.title)}">
          </a>
        </div>
      ` : '';

      stepHTML += `
        <div class="completion">
          ${badgeHeroHTML}
          <span class="badge ${allComplete ? 'badge-green' : 'badge-demo'}">${statusBadge}</span>
          <h3 class="completion-title">${escapeHtml(step.title || 'Conclusione del modulo')}</h3>
          <div class="completion-body">
            ${lessonMarkup(step.text || '<p>Hai raggiunto la conclusione di questo modulo formativo.</p>')}
          </div>
          ${freeExploreMode ? '<p class="completion-disclaimer">Stai visualizzando la conclusione in consultazione libera: nessun completamento è stato registrato.</p>' : '<p class="completion-disclaimer">Nota: gli attestati di questa demo sono facsimile dimostrativi generati nel browser, non certificazioni esterne accreditate.</p>'}
          ${infographicHTML}
          <div class="completion-actions">${completionMeta.cardsHTML}</div>
          ${renderStepMediaExtras(step, `step_${currentStepIndex}`)}
        </div>
      `;
    }

    contentArea.innerHTML = stepHTML;
    for(const list of contentArea.querySelectorAll('.content-panel ul')){
      if([...list.children].every(li=>/^\d+\./.test(li.textContent)))list.classList.add('numbered');
    }
    wireMediaListeners(contentArea);

    if (step.type === 'flashcard') {
      window.adjustCurrentFlashcardHeight();
      setTimeout(window.adjustCurrentFlashcardHeight, 80);
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(window.adjustCurrentFlashcardHeight);
      }
    }

    // Footer Controls
    const stepNumEl = document.getElementById('currentStepNum');
    const totalNumEl = document.getElementById('totalStepsNum');
    if (stepNumEl) stepNumEl.textContent = String(currentStepIndex + 1);
    if (totalNumEl) totalNumEl.textContent = String(totalSteps);

    const btnPrev = document.getElementById('btnPrev');
    if (btnPrev) btnPrev.disabled = (currentStepIndex === 0);

    const btnNext = document.getElementById('btnNext');
    if (!btnNext) return;
    btnNext.dataset.awaitingFlip = 'false';
    btnNext.dataset.awaitingReflection = 'false';

    if (freeExploreMode) {
      if (isLastStep) {
        btnNext.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-undo"></use></svg><span>Esci e torna allo studio</span>`;
        btnNext.disabled = false;
        btnNext.className = 'btn btn-secondary btn-sm';
        btnNext.onclick = previewFromEditor?returnToEditorFromPreview:exitFreeExploreMode;
        if(previewFromEditor)btnNext.textContent='Torna all’Editor';
      } else {
        btnNext.innerHTML = `<span>Passaggio successivo</span><svg class="icon" aria-hidden="true"><use href="#i-arrow-right"></use></svg>`;
        btnNext.disabled = false;
        btnNext.className = 'btn btn-primary btn-sm';
        btnNext.onclick = nextStep;
      }
      return;
    }

    const isGameOrQuiz = (step.type === 'game' || step.type === 'quiz');
    const isNextUnlocked = unlocked.has(nextIdx);
    const refMin = Number(step.minChars) > 0 ? Number(step.minChars) : DEFAULT_REFLECTION_MIN_CHARS;

    if (isLastStep) {
      btnNext.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-refresh"></use></svg><span>Ricomincia modulo</span>`;
      btnNext.disabled = false;
      btnNext.className = 'btn btn-secondary btn-sm';
      btnNext.onclick = handleRestartCourse;
    } else if (step.type === 'flashcard' && !isStepAlreadyDone && !isNextUnlocked && !flashcardFlippedSteps.has(currentStepKey)) {
      btnNext.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-refresh"></use></svg><span>Gira la flashcard per proseguire</span>`;
      btnNext.disabled = true;
      btnNext.dataset.awaitingFlip = 'true';
      btnNext.className = 'btn btn-primary btn-sm';
      btnNext.onclick = nextStep;
    } else if (step.type === 'reflection' && !isStepAlreadyDone && !isNextUnlocked && getReflectionValue(currentStepKey, legacyStepKey).trim().length < refMin) {
      btnNext.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-edit"></use></svg><span>Scrivi una riflessione (${refMin} car.)</span>`;
      btnNext.disabled = true;
      btnNext.dataset.awaitingReflection = 'true';
      btnNext.className = 'btn btn-primary btn-sm';
      btnNext.onclick = nextStep;
    } else if (isGameOrQuiz && !isStepAlreadyDone && !isNextUnlocked) {
      btnNext.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-lock"></use></svg><span>Completa la prova per proseguire</span>`;
      btnNext.disabled = true;
      btnNext.className = 'btn btn-primary btn-sm';
      btnNext.onclick = nextStep;
    } else {
      const label = nextIsCompletion ? 'Vai alla conclusione' : 'Completa e continua';
      btnNext.innerHTML = `<span>${isStepAlreadyDone ? (nextIsCompletion ? 'Vai alla conclusione' : 'Passaggio successivo') : label}</span><svg class="icon" aria-hidden="true"><use href="#i-arrow-right"></use></svg>`;
      btnNext.disabled = false;
      btnNext.className = 'btn btn-primary btn-sm';
      btnNext.onclick = nextStep;
    }
  }

  window.nextStep = function () {
    const course = courses[activeCourseIndex];
    if (!course) return;

    if (freeExploreMode) {
      if (currentStepIndex < course.steps.length - 1) {
        currentStepIndex++;
        renderPlayerUI();
        scrollToLessonTop();
      }
      return;
    }

    const prog = getCourseProgress(course.id);
    const { unlocked, completed, unlockedIds, completedIds } = getStepAccessState(course, prog);
    const curStep = course.steps[currentStepIndex];
    completed.add(currentStepIndex);
    if (curStep?.id) completedIds.add(curStep.id);
    prog.completedStepIds = Array.from(completedIds);

    if (currentStepIndex < course.steps.length - 1) {
      currentStepIndex++;
      unlocked.add(currentStepIndex);
      const nextStepObj = course.steps[currentStepIndex];
      if (nextStepObj?.id) {
        unlockedIds.add(nextStepObj.id);
        prog.lastStepId = nextStepObj.id;
      }
      prog.unlockedStepIds = Array.from(unlockedIds);
      prog.lastStepIndex = currentStepIndex;
    } else {
      currentStepIndex = 0;
      prog.lastStepId = course.steps[0]?.id || null;
      prog.lastStepIndex = 0;
    }
    syncLegacyProgressProjection(course, prog);
    saveProgress();
    renderPlayerUI();
    scrollToLessonTop();
  };

  window.prevStep = function () {
    if (currentStepIndex <= 0) return;
    currentStepIndex--;
    const course = courses[activeCourseIndex];
    if (course && !freeExploreMode) {
      const prog = getCourseProgress(course.id);
      prog.lastStepId = course.steps[currentStepIndex]?.id || null;
      prog.lastStepIndex = currentStepIndex;
      syncLegacyProgressProjection(course, prog);
      saveProgress();
    }
    renderPlayerUI();
    scrollToLessonTop();
  };

  window.goToStep = function (idx) {
    const course = courses[activeCourseIndex];
    if (!course || !course.steps) return;
    const targetIdx = Math.max(0, Math.min(Number(idx) || 0, course.steps.length - 1));
    currentStepIndex = targetIdx;
    if (!freeExploreMode) {
      const prog = getCourseProgress(course.id);
      prog.lastStepId = course.steps[currentStepIndex]?.id || null;
      prog.lastStepIndex = currentStepIndex;
      syncLegacyProgressProjection(course, prog);
      saveProgress();
    }
    renderPlayerUI();
    scrollToLessonTop();
  };

  function scrollToLessonTop() {
    const area=el('lmsStepContent');
    area.tabIndex=-1;
    area.focus({preventScroll:true});
    window.scrollTo(0,0);
  }

  async function handleRestartCourse() {
    const ok = window.ui ? await window.ui.confirm({
      title: 'Ricomincia questo modulo',
      message: 'Vuoi azzerare i progressi di questo modulo per ripeterlo dall’inizio? Le note nel diario restano conservate.',
      confirmText: 'Ricomincia modulo',
      danger: false
    }) : confirm('Vuoi ricominciare questo modulo da capo?');

    if (!ok) return;
    const course = courses[activeCourseIndex];
    const firstId = course.steps[0]?.id || null;
    courseProgress[course.id] = {
      schemaVersion: 2,
      unlockedStepIds: firstId ? [firstId] : [],
      completedStepIds: [],
      lastStepId: firstId,
      quizChoicesByStepId: {},
      rubricChecksByStepId: {},
      unlockedSteps: [0],
      completedSteps: [],
      lastStepIndex: 0
    };
    currentStepIndex = 0;
    flashcardFlippedSteps.forEach(k => { if (k.startsWith(course.id + '::') || k.startsWith(course.id + '_')) flashcardFlippedSteps.delete(k); });
    saveProgress();
    renderPlayerUI();
    showToast('Modulo riavviato.', 'info');
  }

  function handleInteractiveOptionCheck(type, optIdx) {
    const course = courses[activeCourseIndex];
    const step = course && course.steps[currentStepIndex];
    if (!step || !Array.isArray(step.options) || !step.options[optIdx]) return;

    const opt = step.options[optIdx];
    const isQuiz = type === 'quiz';
    const fb = document.getElementById(isQuiz ? 'quizFeedback' : 'gameFeedback');
    const banner = document.getElementById(isQuiz ? 'quizUnlockBanner' : 'gameUnlockBanner');
    const btnNext = document.getElementById('btnNext');
    const btnPrefix = isQuiz ? 'quiz_btn_' : 'game_btn_';
    const stepKey = getStepRefKey(course.id, step);

    step.options.forEach((_, i) => {
      const b = document.getElementById(btnPrefix + i);
      if (b) b.classList.remove('is-correct', 'is-wrong');
    });

    const clickedBtn = document.getElementById(btnPrefix + optIdx);
    if (fb) {
      fb.style.display = 'block';
      fb.className = `feedback-box ${opt.correct ? 'ok' : 'ko'}`;
      fb.innerHTML = lessonMarkup(opt.feedback) || (opt.correct ? 'Risposta corretta.' : 'Risposta non corretta. Riprova.');
    }
    if (clickedBtn) clickedBtn.classList.add(opt.correct ? 'is-correct' : 'is-wrong');

    if (freeExploreMode) {
      if (isQuiz) demoQuizAnswers[stepKey] = optIdx;
      else demoGameAnswers[stepKey] = optIdx;
      return;
    }

    if (opt.correct) {
      const prog = getCourseProgress(course.id);
      const { unlocked, completed, unlockedIds, completedIds } = getStepAccessState(course, prog);
      const nextIdx = currentStepIndex + 1;
      const nextObj = course.steps[nextIdx];
      const nextIsCompletion = Boolean(nextObj && nextObj.type === 'completion');

      if (nextIdx < course.steps.length) {
        unlocked.add(nextIdx);
        if (nextObj?.id) unlockedIds.add(nextObj.id);
      }
      completed.add(currentStepIndex);
      if (step.id) {
        completedIds.add(step.id);
        prog.quizChoicesByStepId[step.id] = optIdx;
      }

      prog.unlockedStepIds = Array.from(unlockedIds);
      prog.completedStepIds = Array.from(completedIds);
      syncLegacyProgressProjection(course, prog);
      saveProgress();
      recordXApiStatement('answered', 'ha risposto correttamente', step.title, { success: true });

      if (banner) {
        banner.className = 'unlock-banner ok';
        banner.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-check-circle"></use></svg><div>${nextIsCompletion ? '<strong>Verifica superata.</strong> Puoi aprire la schermata finale del modulo.' : '<strong>Verifica superata.</strong> Il passaggio successivo è sbloccato.'}</div>`;
      }

      if (btnNext) {
        btnNext.innerHTML = `<span>${nextIsCompletion ? 'Vai alla conclusione' : 'Passaggio successivo'}</span><svg class="icon" aria-hidden="true"><use href="#i-arrow-right"></use></svg>`;
        btnNext.disabled = false;
        btnNext.className = 'btn btn-primary btn-sm';
      }

      updateProgressUI(course, completed);
      renderSyllabus(course, unlocked, completed);
    } else {
      recordXApiStatement('answered', 'ha tentato la verifica (risposta da rivedere)', step.title, { success: false });
    }
  }

  window.checkGameOption = function (optIdx) {
    handleInteractiveOptionCheck('game', optIdx);
  };

  window.checkQuizOption = function (optIdx) {
    handleInteractiveOptionCheck('quiz', optIdx);
  };

  // =========================================================
  // 2. AUTHORING EDITOR VIEW
  // =========================================================
  function renderEditorObjectives(course) {
    const container = document.getElementById('editorObjectivesList');
    if (!container) return;
    const list = Array.isArray(course.objectives) ? course.objectives : [];
    if (list.length === 0) {
      container.innerHTML = '<p class="form-hint">Nessun obiettivo definito. Aggiungi almeno un traguardo formativo secondo la Tassonomia di Bloom.</p>';
      return;
    }
    container.innerHTML = list.map((obj, idx) => `
      <div class="editor-objective-row">
        <select class="form-input editor-bloom-select" data-obj-idx="${idx}" aria-label="Livello Bloom obiettivo ${idx + 1}">
          ${BLOOM_LEVELS.map(lv => `<option value="${lv}"${(obj.bloom || '') === lv ? ' selected' : ''}>${lv}</option>`).join('')}
        </select>
        <input type="text" class="form-input editor-obj-text" data-obj-idx="${idx}" value="${escapeHtml(obj.text || '')}" placeholder="Descrivi cosa saprà fare il partecipante..." aria-label="Testo obiettivo ${idx + 1}">
        <button type="button" class="btn btn-danger-ghost btn-xs" onclick="removeCourseObjective(${idx})" aria-label="Rimuovi obiettivo ${idx + 1}">
          <svg class="icon" aria-hidden="true"><use href="#i-trash"></use></svg>
        </button>
      </div>
    `).join('');
  }

  function readEditorObjectivesFromDOM() {
    const container = document.getElementById('editorObjectivesList');
    if (!container) return [];
    const rows = Array.from(container.querySelectorAll('.editor-objective-row'));
    return rows.map(row => ({
      bloom: row.querySelector('.editor-bloom-select')?.value || 'Comprendere',
      text: (row.querySelector('.editor-obj-text')?.value || '').trim()
    })).filter(o => o.text.length > 0);
  }

  window.addCourseObjective = function () {
    const course = courses[activeCourseIndex];
    if (!course) return;
    const current = readEditorObjectivesFromDOM();
    current.push({ bloom: 'Applicare', text: '' });
    metaDirty=true;
    renderEditorObjectives({...course,objectives:current});
  };

  window.removeCourseObjective = async function (idx) {
    const course = courses[activeCourseIndex];
    if (!course) return;
    const ok = window.ui ? await window.ui.confirm({
      title: 'Rimuovi obiettivo',
      message: 'Vuoi rimuovere questo obiettivo formativo?',
      confirmText: 'Rimuovi',
      danger: true
    }) : confirm('Rimuovere questo obiettivo?');
    if (!ok) return;
    const current = readEditorObjectivesFromDOM();
    current.splice(idx, 1);
    metaDirty=true;
    renderEditorObjectives({...course,objectives:current});
  };

  window.toggleRubricCheck = function (refKey, stepId, criterionId, checked, total) {
    if (freeExploreMode) {
      if (!demoRubricChecks[refKey]) demoRubricChecks[refKey] = {};
      demoRubricChecks[refKey][criterionId] = Boolean(checked);
      const count = Object.values(demoRubricChecks[refKey]).filter(Boolean).length;
      const scoreEl = document.getElementById('rubricScore');
      if (scoreEl) scoreEl.textContent = `${count}/${total} criteri verificati`;
      return;
    }
    const course = courses[activeCourseIndex];
    if (!course) return;
    const prog = getCourseProgress(course.id);
    if (!prog.rubricChecksByStepId || typeof prog.rubricChecksByStepId !== 'object') {
      prog.rubricChecksByStepId = {};
    }
    if (!prog.rubricChecksByStepId[stepId]) prog.rubricChecksByStepId[stepId] = {};
    prog.rubricChecksByStepId[stepId][criterionId] = Boolean(checked);
    const count = Object.values(prog.rubricChecksByStepId[stepId]).filter(Boolean).length;
    const scoreEl = document.getElementById('rubricScore');
    if (scoreEl) scoreEl.textContent = `${count}/${total} criteri verificati`;
    saveProgress();
  };

  // =========================================================
  // READINESS, ANTEPRIMA SINCRONIZZATA E LIBRERIA MEDIA
  // =========================================================
  function getStepReadiness(step) {
    const badges = [];
    let hasWarning = false;
    let hasLocalMedia = false;

    const checkMediaRef = (uri, labelMissing, labelLocal) => {
      if (!uri) return;
      if (isMediaUri(uri)) {
        if (isMediaMissing(uri)) {
          badges.push({ text: labelMissing, tone: 'danger', missing: true });
          hasWarning = true;
        } else {
          hasLocalMedia = true;
          badges.push({ text: labelLocal, tone: 'local' });
        }
      }
    };

    if (step.imageUrl) {
      checkMediaRef(step.imageUrl, 'Immagine mancante', 'Immagine locale');
      if (!String(step.imageAlt || '').trim()) {
        badges.push({ text: 'Alt mancante', tone: 'warn' });
        hasWarning = true;
      }
    }
    if (step.type === 'audio' || step.audioUrl) {
      if (!step.audioUrl) {
        badges.push({ text: 'Audio da collegare', tone: 'warn' });
        hasWarning = true;
      } else {
        checkMediaRef(step.audioUrl, 'Audio mancante', 'Audio locale');
        if (!isMediaUri(step.audioUrl)) badges.push({ text: 'Audio collegato', tone: 'link' });
        if (!String(step.transcript || '').trim()) {
          badges.push({ text: 'Senza trascrizione', tone: 'warn' });
        }
        if (step.captionsUrl) checkMediaRef(step.captionsUrl, 'Sottotitoli mancanti', 'VTT attivo');
      }
    }
    if (step.type === 'video') {
      if (!step.videoUrl) {
        badges.push({ text: 'Video da collegare', tone: 'warn' });
        hasWarning = true;
      } else {
        checkMediaRef(step.videoUrl, 'Video mancante', 'Video locale');
      }
    }
    if (step.type === 'quiz' || step.type === 'game') {
      const opts = Array.isArray(step.options) ? step.options : [];
      if (opts.length < 2 || opts.some(o => !String(o.text || '').trim()) || !opts.some(o => o.correct)) {
        badges.push({ text: 'Opzioni incomplete', tone: 'danger' });
        hasWarning = true;
      } else if (opts.some(o => !String(o.feedback || '').trim())) {
        badges.push({ text: 'Feedback parziale', tone: 'warn' });
      }
    }
    if (step.type === 'reflection' && Array.isArray(step.rubric) && step.rubric.length > 0) {
      badges.push({ text: `Rubrica (${step.rubric.length})`, tone: 'ok' });
    }
    if (Array.isArray(step.attachments) && step.attachments.length > 0) {
      const anyMissing = step.attachments.some(a => a && isMediaUri(a.url) && isMediaMissing(a.url));
      if (anyMissing) {
        badges.push({ text: 'Allegato mancante', tone: 'danger', missing: true });
        hasWarning = true;
      } else if (step.attachments.some(a => a && isMediaUri(a.url))) {
        hasLocalMedia = true;
        badges.push({ text: `${step.attachments.length} allegat${step.attachments.length === 1 ? 'o' : 'i'}`, tone: 'local' });
      }
    }

    if ((step.type === 'quiz' && step.question === 'Domanda di verifica sul contenuto appena ascoltato:') ||
        (Array.isArray(step.options) && step.options.some(o => o.text === 'Risposta corretta' || o.text === 'Alternativa plausibile da rivedere'))) {
      badges.push({ text: 'Rivedi il modello', tone: 'warn' });
    }
    if (!hasWarning && !badges.some(b => b.tone === 'warn' || b.tone === 'link')) {
      badges.unshift({ text: 'Pronta', tone: 'ok' });
    }
    const priority = b => Number(b.tone === 'danger' || b.tone === 'warn');
    badges.sort((a,b) => priority(b) - priority(a));
    return { badges, hasWarning, hasLocalMedia };
  }

  function buildStepPreviewHtml(course, step) {
    if (!step) return '<p class="form-hint">Seleziona un’attività per vederne l’anteprima.</p>';
    const typeLabel = STEP_TYPE_LABELS[step.type] || step.type;
    let body = `<div class="step-meta-top"><span class="step-badge">${escapeHtml(typeLabel)}${step.badge ? ` · ${escapeHtml(step.badge)}` : ''}</span></div>`;
    body += `<h4 class="preview-step-title">${escapeHtml(cleanTitle(step))}</h4>`;

    if (step.type === 'video') {
      const embed = formatVideoEmbed(step.videoUrl);
      if (embed && isMediaMissing(embed)) {
        body += `<div class="media-missing-note">Video locale mancante: <code>${escapeHtml(step.videoUrl)}</code></div>`;
      } else if (embed && (isDirectVideoFile(embed) || isMediaUri(embed))) {
        body += `<video src="${escapeHtml(resolveMediaUrl(embed))}" controls preload="metadata" style="width:100%;max-height:220px;border-radius:10px;background:#000;"></video>`;
      } else if (embed) {
        body += `<div class="video-placeholder-card"><div class="video-placeholder-icon"><svg class="icon"><use href="#i-video"></use></svg></div><div><strong>${escapeHtml(step.videoTitle || 'Video esterno')}</strong><p>${escapeHtml(step.videoUrl)}</p></div></div>`;
      } else {
        body += `<p class="form-hint">Nessun video ancora collegato.</p>`;
      }
      if (step.text) body += `<div class="content-panel">${lessonMarkup(step.text)}</div>`;
    } else if (step.type === 'audio') {
      if (step.audioUrl && isSafeResourceUrl(step.audioUrl)) {
        body += renderAudioPlayerBlock(step.audioUrl, 'editor_prev_audio', step.audioLabel || 'Audio della lezione', step.audioDuration, step.captionsUrl);
      } else {
        body += `<p class="form-hint">Nessun file audio ancora collegato.</p>`;
      }
      if (step.text) body += `<div class="content-panel">${lessonMarkup(step.text)}</div>`;
    } else if (step.type === 'flashcard') {
      body += `<div class="preview-flashcard"><div><small>Fronte</small>${lessonMarkup(step.frontText || '')}</div><div><small>Retro</small>${lessonMarkup(step.backText || '')}</div></div>`;
    } else if (step.type === 'quiz' || step.type === 'game') {
      body += `<div class="activity-prompt">${lessonMarkup(step.type === 'quiz' ? (step.question || '') : (step.scenario || ''))}</div>`;
      const opts = Array.isArray(step.options) ? step.options : [];
      body += `<ul class="preview-options">${opts.map((o, i) => `<li class="${o.correct ? 'is-ok' : ''}"><strong>${String.fromCharCode(65 + i)}.</strong> ${escapeHtml(o.text || '(vuota)')}${o.feedback ? `<small>${escapeHtml(o.feedback.replace(/<[^>]+>/g, ''))}</small>` : ''}</li>`).join('')}</ul>`;
    } else if (step.type === 'reflection') {
      body += `<div class="activity-prompt">${lessonMarkup(step.prompt || step.scenario || '')}</div>`;
      body += `<textarea class="form-input" disabled placeholder="${escapeHtml(step.placeholder || step.tip || 'Risposta dello studente...')}"></textarea>`;
      if (Array.isArray(step.rubric) && step.rubric.length) {
        body += `<div class="preview-rubric-note">Rubrica attiva: ${step.rubric.length} criteri di autovalutazione</div>`;
      }
      if (step.workedExample) {
        body += `<details class="worked-example-box"><summary>Esempio commentato</summary><div class="worked-example-body">${lessonMarkup(step.workedExample)}</div></details>`;
      }
    } else {
      body += `<div class="content-panel">${lessonMarkup(step.text || '')}</div>`;
    }

    body += renderStepMediaExtras(step, 'editor_prev');
    return body;
  }

  function renderEditorLivePreview(course, overrideStep = null) {
    const panel = document.getElementById('editorLivePreview');
    const titleEl = document.getElementById('editorPreviewTitle');
    const bodyEl = document.getElementById('editorPreviewBody');
    if (!panel || !bodyEl || !course) return;
    panel.classList.toggle('is-open', mobilePreviewOpen);
    const toggleBtn = document.getElementById('btnTogglePreviewOpen');
    if (toggleBtn) {
      toggleBtn.textContent = mobilePreviewOpen ? 'Nascondi anteprima' : 'Mostra anteprima';
      toggleBtn.setAttribute('aria-expanded', String(mobilePreviewOpen));
    }
    selectedPreviewStepIndex = Math.max(0, Math.min(selectedPreviewStepIndex, course.steps.length - 1));
    const step = overrideStep || course.steps[selectedPreviewStepIndex];
    if (titleEl) {
      titleEl.textContent = step
        ? `${overrideStep ? 'In modifica · ' : ''}${selectedPreviewStepIndex + 1}. ${cleanTitle(step)}`
        : 'Nessuna attività';
    }
    bodyEl.innerHTML = buildStepPreviewHtml(course, step);
    wireMediaListeners(bodyEl);
  }

  let previewOrigin = null;
  window.showActivityPreview = function (idx, button) {
    const compact = matchMedia('(max-width:1023px)').matches;
    if (compact) {
      previewOrigin = button;
      mobilePreviewOpen = true;
    }
    selectPreviewStep(idx);
    const panel = el('editorLivePreview');
    if (compact) {
      el('btnTogglePreviewOpen').focus({preventScroll:true});
      panel.scrollIntoView({block:'start'});
    } else if (el('stepEditModal').open) {
      panel.scrollIntoView({block:'start'});
    }
  };

  window.toggleMobileEditorPreview = function () {
    mobilePreviewOpen = !mobilePreviewOpen;
    const course = courses[activeCourseIndex];
    if (course) renderEditorLivePreview(course);
    if (!mobilePreviewOpen && previewOrigin?.isConnected) {
      previewOrigin.focus({preventScroll:true});
      previewOrigin.scrollIntoView({block:'center'});
      previewOrigin = null;
    }
  };

  window.selectPreviewStep = function (idx) {
    const course = courses[activeCourseIndex];
    if (!course || !course.steps[idx]) return;
    selectedPreviewStepIndex = idx;
    document.querySelectorAll('#editorStepsList .step-row').forEach((row, i) => {
      row.classList.toggle('is-selected', i === idx);
    });
    renderEditorLivePreview(course);
  };

  function collectStepDraftFromModal(baseStep) {
    const draft = deepClone(baseStep);
    const getVal = (id) => document.getElementById(id)?.value;
    if (getVal('m_title') !== undefined) draft.title = getVal('m_title').trim() || baseStep.title;
    if (getVal('m_badge') !== undefined) draft.badge = getVal('m_badge').trim();
    if (draft.type === 'text' || draft.type === 'completion') {
      if (getVal('m_text') !== undefined) draft.text = getVal('m_text');
      if (getVal('m_audioUrl') !== undefined) draft.audioUrl = getVal('m_audioUrl').trim();
    } else if (draft.type === 'audio') {
      if (getVal('m_audioUrl') !== undefined) draft.audioUrl = getVal('m_audioUrl').trim();
      if (getVal('m_audioLabel') !== undefined) draft.audioLabel = getVal('m_audioLabel').trim();
      if (getVal('m_audioDuration') !== undefined) draft.audioDuration = getVal('m_audioDuration').trim();
      if (getVal('m_captionsUrl') !== undefined) draft.captionsUrl = getVal('m_captionsUrl').trim();
      if (getVal('m_text') !== undefined) draft.text = getVal('m_text');
      if (getVal('m_transcript') !== undefined) draft.transcript = getVal('m_transcript');
    } else if (draft.type === 'video') {
      if (getVal('m_videoUrl') !== undefined) draft.videoUrl = getVal('m_videoUrl').trim();
      if (getVal('m_videoTitle') !== undefined) draft.videoTitle = getVal('m_videoTitle').trim();
      if (getVal('m_videoDuration') !== undefined) draft.videoDuration = getVal('m_videoDuration').trim();
      if (getVal('m_captionsUrl') !== undefined) draft.captionsUrl = getVal('m_captionsUrl').trim();
      if (getVal('m_text') !== undefined) draft.text = getVal('m_text');
    } else if (draft.type === 'flashcard') {
      if (getVal('m_frontText') !== undefined) draft.frontText = getVal('m_frontText');
      if (getVal('m_backText') !== undefined) draft.backText = getVal('m_backText');
      if (getVal('m_tip') !== undefined) draft.tip = getVal('m_tip');
    } else if (draft.type === 'quiz') {
      if (getVal('m_question') !== undefined) draft.question = getVal('m_question');
      draft.options = deepClone(modalTempOptions);
    } else if (draft.type === 'game') {
      if (getVal('m_scenario') !== undefined) draft.scenario = getVal('m_scenario');
      draft.options = deepClone(modalTempOptions);
    } else if (draft.type === 'reflection') {
      if (getVal('m_prompt') !== undefined) draft.prompt = getVal('m_prompt');
      if (getVal('m_placeholder') !== undefined) draft.placeholder = getVal('m_placeholder');
      if (getVal('m_workedExample') !== undefined) draft.workedExample = getVal('m_workedExample');
      if (getVal('m_rubric') !== undefined) draft.rubric = linesToRubric(getVal('m_rubric'));
    }
    if (getVal('m_imageUrl') !== undefined) {
      const iu = getVal('m_imageUrl').trim();
      if (iu) draft.imageUrl = iu; else delete draft.imageUrl;
    }
    if (getVal('m_imageAlt') !== undefined) draft.imageAlt = getVal('m_imageAlt').trim();
    if (getVal('m_imageCaption') !== undefined) draft.imageCaption = getVal('m_imageCaption').trim();
    if (getVal('m_attachments') !== undefined) draft.attachments = linesToAttachments(getVal('m_attachments'));
    return draft;
  }

  function updateLivePreviewFromModal() {
    if (currentEditingStepIndex === null) return;
    const course = courses[activeCourseIndex];
    const base = course?.steps?.[currentEditingStepIndex];
    if (!base) return;
    selectedPreviewStepIndex = currentEditingStepIndex;
    renderEditorLivePreview(course, collectStepDraftFromModal(base));
  }

  function collectCourseMediaRefs(course) {
    const refs = new Map(); // uri -> { uri, kind, usages: [{idx, title, field}] }
    const add = (uri, idx, title, field, kindHint = 'attachment') => {
      const clean = String(uri || '').trim();
      if (!clean) return;
      if (!refs.has(clean)) {
        const meta = getMediaMeta(clean);
        refs.set(clean, {
          uri: clean,
          kind: meta?.kind || kindHint,
          name: meta?.name || clean.split('/').pop() || clean,
          size: meta?.size || 0,
          isLocal: isMediaUri(clean),
          missing: isMediaMissing(clean),
          usages: []
        });
      }
      refs.get(clean).usages.push({ idx, title, field });
    };
    if (course.badgeImage) add(course.badgeImage, -1, 'Corso', 'badgeImage', 'image');
    if (course.infographicUrl) add(course.infographicUrl, -1, 'Corso', 'infographicUrl', 'image');
    (course.steps || []).forEach((s, idx) => {
      const t = cleanTitle(s);
      if (s.imageUrl) add(s.imageUrl, idx, t, 'imageUrl', 'image');
      if (s.audioUrl) add(s.audioUrl, idx, t, 'audioUrl', 'audio');
      if (s.videoUrl) add(s.videoUrl, idx, t, 'videoUrl', 'video');
      if (s.captionsUrl) add(s.captionsUrl, idx, t, 'captionsUrl', 'captions');
      if (s.infographicUrl) add(s.infographicUrl, idx, t, 'infographicUrl', 'image');
      if (Array.isArray(s.attachments)) {
        s.attachments.forEach((a, ai) => {
          if (a && a.url) add(a.url, idx, t, `attachment:${ai}`, 'attachment');
        });
      }
    });
    return Array.from(refs.values());
  }

  function findUnusedMediaIds() {
    const used = new Set();
    // Conserva i media necessari per annullare una modifica o un’importazione.
    const retain = list => list?.forEach(c => collectCourseMediaRefs(c).forEach(r => {
      if (r.isLocal) used.add(extractMediaId(r.uri));
    }));
    retain(courses);
    editorUndoStack.forEach(snapshot => retain(snapshot.courses));
    retain(previousCatalogSnapshot);
    retain(lastPersistedCoursesSnapshot);
    const unused = [];
    for (const id of mediaObjectUrlCache.keys()) {
      if (!used.has(id)) unused.push(id);
    }
    return unused;
  }

  function renderPackageReview(course, refs) {
    const notes = [];
    const files = refs.filter(r => r.isLocal && !r.missing);
    if (!Array.isArray(course.objectives) || !course.objectives.some(o => String(o?.text || '').trim())) notes.push('Aggiungi un obiettivo nei dettagli del corso.');
    else if (course.objectives.some(o => o?.text === 'Descrivere i concetti essenziali presentati nel modulo.')) notes.push('Personalizza l’obiettivo del modello.');
    course.steps.forEach((step, i) => {
      const flags = getStepReadiness(step).badges.filter(b => b.tone === 'warn' || (b.tone === 'danger' && !b.missing));
      if (flags.length) notes.push(`${i+1}. ${cleanTitle(step)} · ${flags.map(b => b.text).join(', ')}`);
    });
    const links = refs.filter(r => !r.isLocal);
    const warnings = notes.length + refs.filter(r => r.missing).length;
    for (const ref of refs) {
      if (ref.missing || !ref.isLocal) {
        const where = ref.usages.map(u => u.idx < 0 ? 'Corso' : '#' + (u.idx + 1)).join(', ');
        notes.push(`${where} · ${ref.name} · ${ref.missing ? 'File assente' : 'Solo collegamento'}.`);
      }
    }
    const count = files.length;
    const summary = warnings ? warnings + (warnings === 1 ? ' avviso' : ' avvisi')
      : links.length ? links.length + (links.length === 1 ? ' file collegato' : ' file collegati')
      : count + (count === 1 ? ' file incluso' : ' file inclusi');
    el('reviewSummary').textContent = 'Prima di esportare · ' + summary;
    el('reviewBody').innerHTML = (notes.length
      ? '<ul>' + notes.map(n => '<li>' + escapeHtml(n) + '</li>').join('') + '</ul>'
      : '') + (refs.length > count ? '<p>Solo i file caricati dal dispositivo viaggiano con il modulo.</p>' : '')
      + '<p>' + count + ' file nel pacchetto. Note e progressi restano nel browser. Puoi esportare anche una bozza.</p>';
    el('reviewSummary').parentElement.dataset.warnings = String(warnings > 0);
  }

  function renderEditorMediaLibrary(course) {
    const panel = document.getElementById('editorMediaPanel');
    const countEl = document.getElementById('editorMediaCount');
    if (!panel || !course) return;
    const refs = collectCourseMediaRefs(course);
    renderPackageReview(course, refs);
    const unusedIds = findUnusedMediaIds();
    if (countEl) countEl.textContent = String(refs.length);

    const storageNote = authorDemoMode || refs.some(r => getMediaMeta(r.uri)?.inMemoryOnly)
      ? '<p class="form-hint">I file temporanei si perdono alla ricarica. Esporta il pacchetto per conservarli.</p>'
      : mediaDbAvailable
      ? `<p class="form-hint">I file caricati dal dispositivo sono salvati in <strong>IndexedDB</strong> (fuori da <code>localStorage</code>) e inclusi automaticamente nell’esportazione <code>.radura.zip</code>.</p>`
      : `<p class="media-missing-note">IndexedDB non è disponibile in questo contesto: i file caricati restano solo in memoria finché non esporti il pacchetto <code>.radura.zip</code>.</p>`;

    const itemsHTML = refs.length === 0
      ? '<p class="form-hint">Nessuna risorsa multimediale collegata a questo modulo. Apri un’attività per caricare immagini, audio, sottotitoli VTT o allegati dal dispositivo.</p>'
      : `<div class="media-lib-grid">${refs.map((r, ri) => {
          const thumb = r.kind === 'image' && !r.missing
            ? `<img src="${escapeHtml(resolveMediaUrl(r.uri))}" alt="">`
            : `<span class="media-lib-icon"><svg class="icon" aria-hidden="true"><use href="#i-${r.kind === 'audio' ? 'headphones' : r.kind === 'video' ? 'video' : r.kind === 'captions' ? 'subtitles' : 'paperclip'}"></use></svg></span>`;
          const status = r.missing
            ? '<span class="readiness-pill is-danger">Mancante</span>'
            : (r.isLocal ? (getMediaMeta(r.uri)?.inMemoryOnly
              ? '<span class="readiness-pill is-warn">Solo in memoria</span>'
              : '<span class="readiness-pill is-local">In questo browser</span>') : '<span class="readiness-pill is-ok">Percorso / Esterno</span>');
          const sizeTxt = r.size ? formatFileSize(r.size) : '';
          const usesTxt = r.usages.map(u => u.idx >= 0 ? `#${u.idx + 1}` : 'Corso').join(', ');
          return `
            <div class="media-lib-card">
              <div class="media-lib-thumb">${thumb}</div>
              <div class="media-lib-info">
                <strong>${escapeHtml(r.name)}</strong>
                <div class="media-lib-meta">${status}${sizeTxt ? `<span>${sizeTxt}</span>` : ''}<span>Usata in: ${escapeHtml(usesTxt)}</span></div>
                <div class="media-lib-actions">
                  ${r.isLocal ? `<button type="button" class="btn btn-secondary btn-xs" onclick="triggerReplaceMedia('${escapeHtml(r.uri)}', '${escapeHtml(r.kind)}')">Sostituisci</button>` : ''}
                  ${['image', 'audio', 'video'].includes(r.kind) ? `<button type="button" class="btn btn-secondary btn-xs" onclick="reuseMediaInSelectedStep('${escapeHtml(r.uri)}', '${escapeHtml(r.kind)}')">Usa nell’attività #${selectedPreviewStepIndex + 1}</button>` : ''}
                </div>
              </div>
            </div>`;
        }).join('')}</div>`;

    const cleanupBtn = unusedIds.length > 0
      ? `<button type="button" class="btn btn-danger-ghost btn-xs" onclick="cleanupUnusedMedia()">Rimuovi ${unusedIds.length} risors${unusedIds.length === 1 ? 'a inutilizzata' : 'e inutilizzate'}</button>`
      : '';

    panel.innerHTML = `${storageNote}<div class="media-lib-toolbar"><span class="form-hint">${refs.length} risors${refs.length === 1 ? 'a' : 'e'} nel modulo</span>${cleanupBtn}</div>${itemsHTML}<input type="file" id="mediaReplaceInput" style="display:none" onchange="handleReplaceMediaFile(event)">`;
  }

  let pendingReplaceTargetUri = null;
  window.triggerReplaceMedia = function (uri, kind) {
    pendingReplaceTargetUri = uri;
    const inp = document.getElementById('mediaReplaceInput');
    if (!inp) return;
    inp.accept = kind === 'image' ? 'image/*' : kind === 'audio' ? 'audio/*' : kind === 'video' ? 'video/*' : '*/*';
    inp.click();
  };

  window.handleReplaceMediaFile = async function (event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !pendingReplaceTargetUri) return;
    if (!file.size) {
      showToast('File vuoto. La risorsa precedente è ancora collegata.', 'error');
      return;
    }
    const course = courses[activeCourseIndex];
    const id = extractMediaId(pendingReplaceTargetUri);
    pendingReplaceTargetUri = null;
    if (!id || !course) return;
    const stored = await putMediaAsset(file, { name: file.name, mime: file.type, kind: inferMediaKind(file.type, file.name) });
    if (courses[activeCourseIndex] !== course) return;
    pushEditorUndo('Sostituisci file');
    rewriteMediaUrisInCourse(course, new Map([[id, stored.id]]));
    const saved = saveCourses();
    renderEditorUI();
    reportSaveOutcome(saved, stored.persisted ? 'File sostituito in questo modulo.' : 'File temporaneo. Esporta il pacchetto.', 'File sostituito solo in memoria');
  };

  window.reuseMediaInSelectedStep = function (uri, kind) {
    const course = courses[activeCourseIndex];
    const step = course?.steps?.[selectedPreviewStepIndex];
    if (!step) return;
    pushEditorUndo(`Assegna risorsa a "${cleanTitle(step)}"`);
    if (kind === 'image') step.imageUrl = uri;
    else if (kind === 'audio') step.audioUrl = uri;
    else if (kind === 'video' && step.type === 'video') step.videoUrl = uri;
    else {
      showToast('Apri l’attività per assegnare questo tipo di risorsa.', 'info');
      return;
    }
    saveCourses();
    renderEditorUI();
    showToast(`Risorsa collegata all’attività #${selectedPreviewStepIndex + 1}.`, 'success');
  };

  window.cleanupUnusedMedia = async function () {
    const unused = findUnusedMediaIds();
    if (!unused.length) return;
    const ok = window.ui ? await window.ui.confirm({
      title: 'Pulisci risorse non usate',
      message: `Rimuovere ${unused.length} file locali da IndexedDB non più collegati ad alcun modulo?`,
      confirmText: 'Rimuovi',
      danger: true
    }) : confirm('Rimuovere i file non usati?');
    if (!ok) return;
    for (const id of unused) await deleteMediaAsset(id);
    renderEditorUI();
    showToast(`Rimosse ${unused.length} risorse inutilizzate.`, 'info');
  };

  function renderEditorUI() {
    const course = courses[activeCourseIndex];
    if (!course) return;

    el('workspace').hidden=!authorOpen;
    el('authorList').hidden=authorOpen;
    el('authorTitle').textContent=card(course).name;
    el('scormTarget').textContent='Esportazione SCORM del corso «'+card(course).name+'»';
    if(authorOpen)sanitizeCourseUrlParam(course.id);
    if(metaDirty)return;
    if(el('stepEditModal').open && !stepDirty)closeStepModal();
    const titleInput = document.getElementById('editCourseTitle');
    const idInput = document.getElementById('editCourseId');
    const badgeInput = document.getElementById('editCourseBadge');
    const catInput = document.getElementById('editCourseCategory');
    const badgeImgInput = document.getElementById('editCourseBadgeImage');
    const infoInput = document.getElementById('editCourseInfographic');
    const folderHint = document.getElementById('editorMediaFolderHint');

    if (titleInput) titleInput.value = course.title || '';
    if (idInput) idInput.value = course.id || '';
    if (badgeInput) badgeInput.value = course.badge || '';
    if (catInput) catInput.value = course.category || '';
    if (badgeImgInput) badgeImgInput.value = course.badgeImage || '';
    if (infoInput) infoInput.value = course.infographicUrl || '';
    if (folderHint) folderHint.textContent = course.id || 'id-corso';

    renderEditorObjectives(course);
    updateStorageUI();

    const summaryEl = document.getElementById('editorStepsSummary');
    if (summaryEl) {
      summaryEl.textContent = `${course.steps.length} ${course.steps.length === 1 ? 'attività' : 'attività'} · usa ↑/↓ per riordinare${compact.matches ? '' : ' o trascina la maniglia'}`;
    }

    const stepsList = document.getElementById('editorStepsList');
    if (!stepsList) return;
    stepsList.innerHTML = '';
    selectedPreviewStepIndex = Math.max(0, Math.min(selectedPreviewStepIndex, course.steps.length - 1));

    course.steps.forEach((step, idx) => {
      const li = document.createElement('li');
      li.className = `step-row${idx === selectedPreviewStepIndex ? ' is-selected' : ''}`;
      li.draggable = true;
      li.dataset.stepIdx = String(idx);
      li.dataset.stepId = step.id || '';

      const isFirst = idx === 0;
      const isLast = idx === course.steps.length - 1;
      const typeLabel = STEP_TYPE_LABELS[step.type] || step.type;
      const iconName = getStepIconName(step.type);
      const readiness = getStepReadiness(step);

      li.addEventListener('dragstart', (e) => {
        dragSourceStepIndex = idx;
        li.classList.add('is-dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(idx));
      });
      li.addEventListener('dragend', () => {
        dragSourceStepIndex = null;
        li.classList.remove('is-dragging');
        stepsList.querySelectorAll('.is-drop-target').forEach(n => n.classList.remove('is-drop-target'));
      });
      li.addEventListener('dragover', (e) => {
        if (dragSourceStepIndex === null || dragSourceStepIndex === idx) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        li.classList.add('is-drop-target');
      });
      li.addEventListener('dragleave', () => li.classList.remove('is-drop-target'));
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        li.classList.remove('is-drop-target');
        const fromIdx = dragSourceStepIndex !== null ? dragSourceStepIndex : parseInt(e.dataTransfer.getData('text/plain'), 10);
        dragSourceStepIndex = null;
        if (!Number.isInteger(fromIdx) || fromIdx === idx) return;
        reorderStepTo(fromIdx, idx);
      });

      li.innerHTML = `
        <span class="step-drag-handle" title="Trascina per riordinare" aria-hidden="true"><svg class="icon"><use href="#i-grip"></use></svg></span>
        <span class="step-row-num">${idx + 1}</span>
        <div class="step-row-main">
          <button type="button" class="step-row-title" onclick="selectPreviewStep(${idx}); openStepModal(${idx})">${escapeHtml(cleanTitle(step))}</button>
          <div class="step-row-type">
            <span class="step-type-pill"><svg class="icon" aria-hidden="true"><use href="#i-${iconName}"></use></svg>${escapeHtml(typeLabel)}</span>
            ${readiness.badges.slice(0, 3).map(b => `<span class="readiness-pill is-${b.tone}">${escapeHtml(b.text)}</span>`).join('')}
          </div>
        </div>
        <div class="step-row-actions">
          <button type="button" class="btn btn-secondary btn-xs" onclick="moveStep(${idx}, -1)" ${isFirst ? 'disabled' : ''} title="Sposta su" aria-label="Sposta su">
            <svg class="icon" aria-hidden="true"><use href="#i-arrow-up"></use></svg>
          </button>
          <button type="button" class="btn btn-secondary btn-xs" onclick="moveStep(${idx}, 1)" ${isLast ? 'disabled' : ''} title="Sposta giù" aria-label="Sposta giù">
            <svg class="icon" aria-hidden="true"><use href="#i-arrow-down"></use></svg>
          </button>
          <button type="button" class="btn btn-secondary btn-xs" onclick="showActivityPreview(${idx},this)" aria-controls="editorLivePreview" title="Mostra nell’anteprima" aria-label="Mostra anteprima attività">
            <svg class="icon" aria-hidden="true"><use href="#i-eye"></use></svg>
          </button>
          <button type="button" class="btn btn-secondary btn-xs" onclick="duplicateStep(${idx})" title="Duplica" aria-label="Duplica passaggio">
            <svg class="icon" aria-hidden="true"><use href="#i-copy"></use></svg>
          </button>
          <button type="button" class="btn btn-secondary btn-xs" onclick="openStepModal(${idx})" title="Modifica" aria-label="Modifica passaggio">
            <svg class="icon" aria-hidden="true"><use href="#i-edit"></use></svg>
          </button>
          <button type="button" class="btn btn-danger-ghost btn-xs" onclick="deleteStep(${idx})" title="Elimina" aria-label="Elimina passaggio">
            <svg class="icon" aria-hidden="true"><use href="#i-trash"></use></svg>
          </button>
        </div>
      `;
      stepsList.appendChild(li);
    });

    renderEditorLivePreview(course);
    renderEditorMediaLibrary(course);
  }

  window.reorderStepTo = function (fromIdx, toIdx) {
    const course = courses[activeCourseIndex];
    if (!course || !course.steps[fromIdx] || toIdx < 0 || toIdx >= course.steps.length || fromIdx === toIdx) return;
    if (stepDirty || metaDirty) {
      showToast('Salva le modifiche prima di riordinare.', 'info');
      return;
    }
    const movedTitle = cleanTitle(course.steps[fromIdx]);
    pushEditorUndo(`Sposta "${movedTitle}"`);
    const [moved] = course.steps.splice(fromIdx, 1);
    course.steps.splice(toIdx, 0, moved);
    selectedPreviewStepIndex = toIdx;
    lastEditedStepId = moved.id;
    const saved = saveCourses();
    renderEditorUI();
    const live = document.getElementById('editorDragLive');
    if (live) live.textContent = `Attività "${movedTitle}" spostata in posizione ${toIdx + 1}.`;
    el('editorStepsList').children[toIdx]?.querySelector('.step-row-title')?.focus();
    if (saved.ok || authorDemoMode) {
      showToast(`Ordine aggiornato (progressi e note restano legati agli ID).`, 'success', 4800, { label: 'Annulla', onClick: () => undoEditorAction() });
    } else {
      reportSaveOutcome(saved, '', 'Ordine cambiato solo in memoria');
    }
  };

  window.saveCourseMeta = function () {
    const course = courses[activeCourseIndex];
    if (!course) return;

    const newTitle = (document.getElementById('editCourseTitle')?.value || '').trim();
    const newId = (document.getElementById('editCourseId')?.value || '').trim();
    const newBadge = (document.getElementById('editCourseBadge')?.value || '').trim();
    const newCat = (document.getElementById('editCourseCategory')?.value || '').trim();
    const newBadgeImg = (document.getElementById('editCourseBadgeImage')?.value || '').trim();
    const newInfo = (document.getElementById('editCourseInfographic')?.value || '').trim();

    if (!newTitle) {
      showToast('Inserisci un titolo valido per il modulo.', 'error');
      return;
    }
    if (!isValidCourseId(newId)) {
      showToast('L’identificativo URL può contenere solo lettere, numeri, trattini (-) e underscore (_).', 'error');
      return;
    }
    const collision = courses.some((c, i) => i !== activeCourseIndex && c.id === newId);
    if (collision) {
      showToast(`Esiste già un altro modulo con ID "${newId}". Scegline uno diverso.`, 'error');
      return;
    }
    if (!isSafeResourceUrl(newBadgeImg) || !isSafeResourceUrl(newInfo)) {
      showToast('Uno dei percorsi immagine inseriti non è sicuro.', 'error');
      return;
    }

    pushEditorUndo('Modifica dettagli del modulo');
    metaDirty=false;
    const oldId = course.id;
    course.title = newTitle;
    course.id = newId;
    course.badge = newBadge || 'Modulo';
    course.category = newCat || 'Microlearning';
    if (newBadgeImg) course.badgeImage = newBadgeImg; else delete course.badgeImage;
    if (newInfo) course.infographicUrl = newInfo; else delete course.infographicUrl;
    course.objectives = readEditorObjectivesFromDOM();

    const saved = saveCourses();
    if (saved.ok && oldId !== newId && courseProgress[oldId] && !courseProgress[newId]) {
      // Mantieni anche lo storico dell'ID originale, raggiungibile ripristinando il catalogo.
      courseProgress[newId]=deepClone(courseProgress[oldId]);
      if(saveProgress().ok && storageRead(lastCourseKey).value===oldId)storageWrite(lastCourseKey,newId);
      const notes=loadReflectionsMap();
      for(const [key,value] of Object.entries(notes)){
        if(key.startsWith(oldId+'::'))notes[newId+key.slice(oldId.length)]??=value;
        if(key.startsWith(oldId+'_step_'))notes[newId+key.slice(oldId.length)]??=value;
      }
      if(!storageWrite(STORAGE_KEYS.reflections,JSON.stringify(notes)).ok)el('storageWarning').hidden=false;
    }
    sanitizeCourseUrlParam(course.id);
    renderCourseSelector();
    renderEditorUI();
    reportSaveOutcome(
      saved,
      'Dettagli salvati nella bozza locale.',
      'Dettagli aggiornati solo in memoria temporanea'
    );
  };

  window.moveStep = function (idx, direction) {
    const course = courses[activeCourseIndex];
    const newIdx = idx + direction;
    if (!course || newIdx < 0 || newIdx >= course.steps.length) return;
    reorderStepTo(idx, newIdx);
  };

  window.duplicateStep = function (idx) {
    const course = courses[activeCourseIndex];
    if (!course || !course.steps[idx]) return;
    pushEditorUndo(`Duplica "${cleanTitle(course.steps[idx])}"`);
    const copy = deepClone(course.steps[idx]);
    copy.id = generateUniqueStepId(course, copy.id || copy.title || 'copia');
    copy.title = `${copy.title} (copia)`;
    course.steps.splice(idx + 1, 0, copy);
    selectedPreviewStepIndex = idx + 1;
    lastEditedStepId = copy.id;
    const saved = saveCourses();
    renderEditorUI();
    if (saved.ok || authorDemoMode) {
      showToast('Passaggio duplicato con nuovo ID indipendente.', 'success', 4800, { label: 'Annulla', onClick: () => undoEditorAction() });
    } else {
      reportSaveOutcome(saved, '', 'Passaggio duplicato solo in memoria');
    }
  };

  window.deleteStep = async function (idx) {
    const course = courses[activeCourseIndex];
    if (!course || !course.steps[idx]) return;
    if (course.steps.length <= 2) {
      showToast('Un modulo deve mantenere almeno 2 passaggi.', 'error');
      return;
    }

    const stepName = course.steps[idx].title;
    pushEditorUndo(`Elimina "${cleanTitle(course.steps[idx])}"`);
    course.steps.splice(idx, 1);
    currentStepIndex = Math.max(0, Math.min(currentStepIndex, course.steps.length - 1));
    selectedPreviewStepIndex = Math.max(0, Math.min(idx, course.steps.length - 1));
    const saved = saveCourses();
    renderEditorUI();
    if (saved.ok || authorDemoMode) {
      showToast(`Attività "${stepName}" rimossa.`, 'info', 6000, { label: 'Annulla', onClick: () => undoEditorAction() });
    } else {
      reportSaveOutcome(saved, '', `Passaggio rimosso solo in memoria`);
    }
  };

  window.addNewStepDirectly = function (type) {
    const course = courses[activeCourseIndex];
    if (!course || !VALID_STEP_TYPES.includes(type)) return;
    pushEditorUndo('Aggiungi attività');
    const stepNum = course.steps.length + 1;

    const newStep = {
      id: generateUniqueStepId(course, type),
      type,
      title: `${stepNum}. Nuovo passaggio (${STEP_TYPE_LABELS[type]})`,
      badge: `Fase ${stepNum}`
    };

    if (type === 'text') {
      newStep.text = '<p>Scrivi qui i concetti principali della lezione.</p>';
    } else if (type === 'audio') {
      newStep.title = `${stepNum}. Lezione narrata`;
      newStep.badge = `Fase ${stepNum} · Audio`;
      newStep.audioUrl = '';
      newStep.audioLabel = 'Ascolta la spiegazione';
      newStep.text = '<p>Sintesi scritta dei punti affrontati nella registrazione vocale.</p>';
      newStep.transcript = '';
    } else if (type === 'video') {
      newStep.videoTitle = 'Pillola video';
      newStep.videoDuration = '';
      newStep.videoUrl = '';
      newStep.text = '';
    } else if (type === 'flashcard') {
      newStep.title = `${stepNum}. Flashcard di ripasso`;
      newStep.badge = `Fase ${stepNum} · Flashcard`;
      newStep.frontText = 'Domanda o concetto chiave da richiamare';
      newStep.backText = 'Spiegazione sintetica e risposta attesa';
      newStep.tip = 'Prova a rispondere prima di girare la scheda.';
    } else if (type === 'game') {
      newStep.scenario = '<strong>Scenario operativo:</strong> come procederesti in questa situazione?';
      newStep.options = [
        { text: 'Prima scelta (corretta)', correct: true, feedback: 'Scelta corretta: spiega qui perché funziona.' },
        { text: 'Seconda scelta (da rivedere)', correct: false, feedback: 'Non è la scelta più efficace: riprova.' }
      ];
    } else if (type === 'reflection') {
      newStep.title = `${stepNum}. Riflessione personale`;
      newStep.badge = `Fase ${stepNum} · Diario`;
      newStep.prompt = 'Quale aspetto applicheresti per primo nel tuo lavoro o studio?';
      newStep.placeholder = 'Scrivi una breve riflessione...';
    } else if (type === 'quiz') {
      newStep.question = 'Qual è il concetto chiave di questa sezione?';
      newStep.options = [
        { text: 'Risposta corretta', correct: true, feedback: 'Esatto! Ottimo lavoro.' },
        { text: 'Risposta errata', correct: false, feedback: 'Rivedi la spiegazione e riprova.' }
      ];
    } else if (type === 'completion') {
      newStep.title = 'Conclusione del modulo';
      newStep.badge = 'Riepilogo finale';
      newStep.text = '<p>Hai concluso questo percorso formativo.</p>';
    }

    const lastIdx = course.steps.length - 1;
    if (type !== 'completion' && course.steps.length > 0 && course.steps[lastIdx].type === 'completion') {
      course.steps.splice(lastIdx, 0, newStep);
    } else {
      course.steps.push(newStep);
    }

    const saved = saveCourses();
    renderEditorUI();
    document.querySelector('.newStep').open=false;
    if(saved.ok)openStepModal(course.steps.indexOf(newStep));
    reportSaveOutcome(saved, `Aggiunto passaggio "${STEP_TYPE_LABELS[type]}".`, `Aggiunto passaggio solo in memoria`);
  };

  window.handleCreateNewCourse = async function () {
    let result = null;
    if (window.ui && window.ui.dialog) {
      result = await window.ui.dialog({
        title: 'Crea nuovo modulo',
        confirmText: 'Crea modulo',
        bodyHTML: `
          <div class="form-group">
            <label class="form-label" for="newCourseTitle">Titolo del modulo</label>
            <input class="form-input" id="newCourseTitle" type="text" placeholder="Es. Introduzione ai metodi di studio digitali" required>
          </div>
          <div class="form-group">
            <label class="form-label" for="newCourseTemplate">Struttura iniziale</label>
            <select class="form-input" id="newCourseTemplate">
              <option value="didactic-unit">Unità didattica completa — Obiettivo + Attività + Scenario + Quiz + Conclusione (consigliato)</option>
              <option value="audio-quick">Modulo vocale rapido (Audio + Risorsa + Quiz + Conclusione)</option>
              <option value="minimal">Modulo vuoto essenziale (Testo + Conclusione)</option>
            </select>
            <span class="form-hint">Potrai aggiungere, riordinare, duplicare o modificare ogni attività subito dopo.</span>
          </div>
        `,
        onConfirm: (dlg) => {
          const t = (dlg.querySelector('#newCourseTitle')?.value || '').trim();
          const tpl = dlg.querySelector('#newCourseTemplate')?.value || 'didactic-unit';
          if (!t) return undefined;
          return { title: t, template: tpl };
        }
      });
    } else {
      const t = prompt('Titolo del nuovo modulo:');
      if (t && t.trim()) result = { title: t.trim(), template: 'didactic-unit' };
    }

    if (!result || !result.title) return;
    pushEditorUndo(`Crea modulo "${result.title}"`);
    selectedPreviewStepIndex = 0;
    const newId = makeUniqueCourseId(result.title);

    let steps;
    if (result.template === 'minimal') {
      steps = [
        { type: 'text', title: '1. Introduzione al tema', badge: 'Apertura', text: 'Presenta qui il tema e l’obiettivo osservabile del modulo.' },
        { type: 'completion', title: '2. Riepilogo finale', badge: 'Conclusione', text: 'Hai concluso questo percorso formativo.' }
      ];
    } else if (result.template === 'audio-quick') {
      steps = [
        { type: 'audio', title: '1. Introduzione narrata', badge: 'Audio · Voce', audioUrl: '', audioLabel: 'Ascolta l’introduzione', text: 'Inserisci una breve nota che introduce la registrazione e gli obiettivi.', transcript: '' },
        { type: 'text', title: '2. Schema o risorsa visiva', badge: 'Materiale', text: 'Completa con un riassunto essenziale, una immagine dal dispositivo o un allegato PDF.' },
        { type: 'quiz', title: '3. Verifica rapida', badge: 'Quiz', question: 'Domanda di verifica sul contenuto appena ascoltato:', options: [{ text: 'Risposta corretta', correct: true, feedback: 'Esatto! Spiega perché è la scelta corretta.' }, { text: 'Alternativa plausibile da rivedere', correct: false, feedback: 'Riascolta il passaggio e verifica questo aspetto.' }] },
        { type: 'completion', title: '4. Conclusione', badge: 'Riepilogo', text: 'Hai completato questo modulo narrato.' }
      ];
    } else {
      steps = [
        { type: 'text', title: '1. Obiettivo e contenuto principale', badge: 'Obiettivo', text: '**Obiettivo osservabile:** descrivi cosa saprà fare o distinguere lo studente al termine.\n\nSpiega i concetti chiave e aggiungi un’immagine o un audio dal dispositivo qui sotto.' },
        { type: 'game', title: '2. Attività pratica o scenario', badge: 'Applicazione', scenario: 'Presenta una situazione realistica in cui applicare il concetto appena visto.', options: [{ text: 'Prima scelta efficace', correct: true, feedback: 'Corretto: spiega perché risponde all’obiettivo.' }, { text: 'Seconda scelta plausibile ma incompleta', correct: false, feedback: 'Quasi: indica cosa manca o cosa andrebbe verificato.' }] },
        { type: 'quiz', title: '3. Verifica con feedback', badge: 'Verifica', question: 'Formula una domanda che verifichi esattamente l’obiettivo iniziale:', options: [{ text: 'Risposta corretta', correct: true, feedback: 'Esatto! Consolida il punto chiave.' }, { text: 'Distrattore credibile', correct: false, feedback: 'Spiega con chiarezza perché questa opzione non regge.' }, { text: 'Secondo distrattore credibile', correct: false, feedback: 'Aiuta lo studente a distinguere questo caso.' }] },
        { type: 'completion', title: '4. Sintesi finale', badge: 'Conclusione', text: 'Riepiloga il traguardo raggiunto e gli eventuali approfondimenti consigliati.' }
      ];
    }

    const newCourse = {
      id: newId,
      title: result.title,
      category: result.template === 'audio-quick' ? 'Lezione narrata' : 'Microlearning didattico',
      badge: `Modulo ${courses.length + 1} · Bozza`,
      objectives: [
        { bloom: 'Comprendere', text: 'Descrivere i concetti essenziali presentati nel modulo.' }
      ],
      steps
    };
    ensureCourseStepIds(newCourse, { forceNew: true });
    courses.push(newCourse);

    const saved = saveCourses();
    activeCourseIndex = courses.length - 1;
    currentStepIndex = 0;
    authorOpen=true;
    sanitizeCourseUrlParam(newId);
    renderCourseSelector();
    renderEditorUI();
    reportSaveOutcome(
      saved,
      `Modulo "${result.title}" creato nella bozza locale.`,
      `Modulo "${result.title}" creato solo in memoria`
    );
  };

  window.duplicateActiveCourse = function () {
    const course = courses[activeCourseIndex];
    if (!course) return;
    pushEditorUndo(`Duplica modulo "${course.title}"`);
    const copy = deepClone(course);
    copy.id = makeUniqueCourseId(course.id + '-copia');
    copy.title = `${course.title} (copia)`;
    copy.badge = `${course.badge || 'Modulo'} · Copia`;
    ensureCourseStepIds(copy, { forceNew: true });
    courses.push(copy);
    const saved = saveCourses();
    activeCourseIndex = courses.length - 1;
    currentStepIndex = 0;
    sanitizeCourseUrlParam(copy.id);
    renderCourseSelector();
    renderEditorUI();
    reportSaveOutcome(saved, 'Modulo duplicato nella bozza locale.', 'Modulo duplicato solo in memoria');
  };

  window.deleteActiveCourse = async function () {
    if (courses.length <= 1) {
      showToast('Il catalogo deve contenere almeno un modulo.', 'error');
      return;
    }
    const course = courses[activeCourseIndex];
    if (!course) return;
    const ok = window.ui ? await window.ui.confirm({
      title: 'Elimina modulo dalla bozza',
      message: authorDemoMode ? 'Rimuovere il modulo dalla demo temporanea?'
        : `Vuoi eliminare "${escapeHtml(course.title)}" dalla bozza locale? Il file originale <code>courses.json</code> non verrà toccato.`,
      confirmText: 'Elimina modulo',
      danger: true
    }) : confirm(`Eliminare "${course.title}"?`);

    if (!ok) return;
    const courseName = course.title;
    pushEditorUndo(`Elimina modulo "${courseName}"`);
    courses.splice(activeCourseIndex, 1);
    activeCourseIndex = Math.max(0, Math.min(activeCourseIndex, courses.length - 1));
    currentStepIndex = 0;
    selectedPreviewStepIndex = 0;
    const saved = saveCourses();
    sanitizeCourseUrlParam(courses[activeCourseIndex].id);
    renderCourseSelector();
    renderEditorUI();
    if (saved.ok || authorDemoMode) {
      showToast(`Modulo "${courseName}" rimosso dalla bozza.`, 'info', 6000, { label: 'Annulla', onClick: () => undoEditorAction() });
    } else {
      reportSaveOutcome(saved, '', 'Modulo rimosso solo in memoria');
    }
  };

  window.handleResetCourses = async function () {
    if (authorDemoMode) return;
    let choice = null;
    if (window.ui && window.ui.dialog) {
      choice = await window.ui.dialog({
        title: 'Ripristina catalogo originale',
        confirmText: 'Ripristina catalogo',
        danger: true,
        bodyHTML: `
          <p>Questa azione elimina la bozza locale dei moduli e ricarica i corsi distribuiti con il sito.</p>
          <label class="lms-checkbox-row">
            <input type="checkbox" id="chkAlsoResetProgress">
            <span>Azzera anche progressi e riflessioni di studio salvati in questo browser</span>
          </label>
        `,
        onConfirm: (dlg) => ({
          resetProgress: Boolean(dlg.querySelector('#chkAlsoResetProgress')?.checked)
        })
      });
    } else if (confirm('Ripristinare il catalogo predefinito?')) {
      choice = { resetProgress: false };
    }

    if (!choice) return;
    storageRemove(STORAGE_KEYS.courses);
    previousCatalogSnapshot = null;

    if (choice.resetProgress) {
      storageRemove(lastCourseKey);
      storageRemove(STORAGE_KEYS.progress);
      storageRemove(STORAGE_KEYS.reflections);
      courseProgress = {};
      flashcardFlippedSteps.clear();
    }

    courses = [];
    if (location.protocol !== 'file:') {
      try {
        const res = await fetch('courses.json');
        if (res.ok) {
          const remote = await res.json();
          const validation = validateCatalogPayload(remote);
          if (validation.ok) courses = validation.courses;
        }
      } catch {}
    }
    if (!courses.length) courses = deepClone(defaultCourses);

    catalogOrigin = 'default';
    lastStorageFailure = null;
    lastPersistedCoursesSnapshot = deepClone(courses);
    activeCourseIndex = 0;
    currentStepIndex = 0;
    sanitizeCourseUrlParam(courses[0].id);
    updateStorageUI();
    renderCourseSelector();
    renderPlayerUI();
    renderEditorUI();
    showToast(
      choice.resetProgress ? 'Catalogo e progressi di studio ripristinati.' : 'Catalogo ripristinato (progressi conservati).',
      'success'
    );
  };

  window.handleResetStudyProgress = async function () {
    const ok = window.ui ? await window.ui.confirm({
      title: 'Azzera solo i progressi di studio',
      message: 'Vuoi azzerare avanzamenti, completamenti e riflessioni locali? Le bozze create nell’editor resteranno intatte.',
      confirmText: 'Azzera progressi',
      danger: true
    }) : confirm('Azzerare i progressi di studio?');

    if (!ok) return;
    storageRemove(lastCourseKey);
    storageRemove(STORAGE_KEYS.progress);
    storageRemove(STORAGE_KEYS.reflections);
    courseProgress = {};
    flashcardFlippedSteps.clear();
    currentStepIndex = 0;
    renderCourseSelector();
    renderPlayerUI();
    closeAnalyticsModal();
    showToast('Progressi e riflessioni di studio azzerati.', 'info');
  };

  window.exportCoursesJSON = function () {
    downloadTextFile(JSON.stringify(courses, null, 2), 'courses.json', 'application/json');
    showToast('courses.json scaricato. Per aggiornare il sito: sostituisci il file ed esegui genera.py.', 'success', 4800);
  };

  window.triggerImportJSON = function () {
    const input = document.getElementById('lmsFileInput');
    if (input) input.click();
  };

  window.importCoursesFromFile = function (event) {
    const file = event.target.files && event.target.files[0];
    event.target.value='';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function (e) {
      try {
        let parsed;
        try {
          parsed = JSON.parse(e.target.result);
        } catch {
          throw new Error('Sintassi JSON non valida: controlla virgole, virgolette e parentesi.');
        }

        const validation = validateCatalogPayload(parsed);
        if (!validation.ok) {
          const preview = validation.errors.slice(0, 3).join(' · ');
          throw new Error(preview);
        }

        if (window.ui && window.ui.confirm) {
          window.ui.confirm({
            title: 'Importa catalogo JSON',
            message: `Vuoi sostituire il catalogo locale (${courses.length} moduli) con i ${validation.courses.length} moduli del file JSON? Potrai annullare questa azione.`,
            confirmText: 'Importa catalogo',
            danger: false
          }).then(ok => {
            if (!ok) return;
            applyImportedCatalog(validation, file.name);
          });
        } else {
          applyImportedCatalog(validation, file.name);
        }
      } catch (err) {
        showToast(`Importazione annullata: ${err.message || 'File JSON non conforme.'}`, 'error', 6000);
      }
      event.target.value = '';
    };
    reader.readAsText(file);
  };

  function applyImportedCatalog(validation, sourceName) {
    const snapshotBefore = deepClone(courses);
    pushEditorUndo(`Importa ${sourceName || 'catalogo JSON'}`);
    courses = validation.courses;
    courses.forEach(c => ensureCourseStepIds(c));
    activeCourseIndex = 0;
    currentStepIndex = 0;
    selectedPreviewStepIndex = 0;

    const saved = saveCourses();
    if (saved.ok || authorDemoMode) {
      previousCatalogSnapshot = snapshotBefore;
    } else {
      lastPersistedCoursesSnapshot = snapshotBefore;
      previousCatalogSnapshot = snapshotBefore;
    }

    updateStorageUI();
    renderCourseSelector();
    renderPlayerUI();
    renderEditorUI();

    if (saved.ok || authorDemoMode) {
      const warnNote = validation.warnings.length > 0 ? ` (${validation.warnings.length} avvisi sulle risorse)` : '';
      showToast(`Importati ${courses.length} moduli ${authorDemoMode ? 'nella demo temporanea' : 'nella bozza locale'}${warnNote}.`, 'success', 4800);
    } else {
      const reason = saved.quotaExceeded ? 'spazio del browser esaurito' : 'archiviazione non disponibile';
      showToast(`File valido caricato SOLO in memoria (${reason}). La versione precedente non è stata sovrascritta.`, 'error', 6200);
    }
  }

  // =========================================================
  // PACCHETTO MODULO PORTABILE (.radura.zip) CON MEDIA INDEXEDDB
  // =========================================================
  function safeZipFileSegment(name) {
    return String(name || 'file').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 64) || 'file';
  }

  async function parseZipArrayBuffer(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const dv = new DataView(arrayBuffer);
    // Trova End of Central Directory (signature 0x06054b50)
    let eocdOffset = -1;
    const minSearch = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minSearch; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) throw new Error('File ZIP non valido o danneggiato (indice centrale mancante).');

    const totalEntries = dv.getUint16(eocdOffset + 10, true);
    const cdOffset = dv.getUint32(eocdOffset + 16, true);
    const dec = new TextDecoder('utf-8');
    const entries = new Map();
    let ptr = cdOffset;

    for (let e = 0; e < totalEntries; e++) {
      if (ptr + 46 > bytes.length || dv.getUint32(ptr, true) !== 0x02014b50) {
        throw new Error('Struttura ZIP corrotta nella directory centrale.');
      }
      const method = dv.getUint16(ptr + 10, true);
      const compSize = dv.getUint32(ptr + 20, true);
      const nameLen = dv.getUint16(ptr + 28, true);
      const extraLen = dv.getUint16(ptr + 30, true);
      const commentLen = dv.getUint16(ptr + 32, true);
      const localOffset = dv.getUint32(ptr + 42, true);
      const fileName = dec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      if (fileName.endsWith('/')) continue;
      if (localOffset + 30 > bytes.length || dv.getUint32(localOffset, true) !== 0x04034b50) {
        throw new Error(`Header locale non valido per "${fileName}".`);
      }
      const lNameLen = dv.getUint16(localOffset + 26, true);
      const lExtraLen = dv.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const rawSlice = bytes.subarray(dataStart, dataStart + compSize);

      let contentBytes;
      if (method === 0) {
        contentBytes = rawSlice.slice();
      } else if (method === 8) {
        if (typeof DecompressionStream === 'undefined') {
          throw new Error('Questo browser non supporta la decompressione DEFLATE dei file ZIP.');
        }
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(rawSlice);
        writer.close();
        const buf = await new Response(ds.readable).arrayBuffer();
        contentBytes = new Uint8Array(buf);
      } else {
        throw new Error(`Metodo di compressione ZIP non supportato (${method}) per "${fileName}".`);
      }
      entries.set(fileName, contentBytes);
    }
    return entries;
  }

  window.exportPortableModulePackage = async function () {
    if (!courses[activeCourseIndex]) return;
    const course = deepClone(courses[activeCourseIndex]);
    ensureCourseStepIds(course);

    const mediaRefs = collectCourseMediaRefs(course);
    const mediaManifest = [];
    const zipFiles = [];
    const missingLocal = [];

    for (const ref of mediaRefs) {
      if (!ref.isLocal) continue;
      const id = extractMediaId(ref.uri);
      const rec = await getMediaRecord(id);
      if (!rec || !rec.blob) {
        missingLocal.push(ref.uri);
        continue;
      }
      const ab = await rec.blob.arrayBuffer();
      const zipPath = `media/${id}_${safeZipFileSegment(rec.name)}`;
      zipFiles.push({ name: zipPath, content: new Uint8Array(ab) });
      mediaManifest.push({
        id,
        file: zipPath,
        name: rec.name,
        mime: rec.mime || rec.blob.type || 'application/octet-stream',
        size: rec.size || rec.blob.size || ab.byteLength,
        kind: rec.kind || inferMediaKind(rec.mime, rec.name)
      });
    }

    const pkg = {
      format: 'radura-module-package',
      version: 1,
      exportedAt: new Date().toISOString(),
      generator: 'Radura LMS 2.0',
      course: deepClone(course),
      media: mediaManifest,
      missingLocalRefs: missingLocal
    };
    zipFiles.unshift({ name: 'radura-package.json', content: JSON.stringify(pkg, null, 2) });

    const blob = buildZipBlob(zipFiles);
    const slug = safeZipFileSegment(course.id || 'modulo');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.radura.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    const linked = mediaRefs.filter(r => !r.isLocal).length;
    const note = missingLocal.length
      ? ` Attenzione: ${missingLocal.length} risors${missingLocal.length === 1 ? 'a mancante non inclusa' : 'e mancanti non incluse'}.`
      : '';
    showToast(`Pacchetto esportato: ${slug}.radura.zip (${mediaManifest.length} file media inclusi).${note}${linked ? ' Percorsi e link esclusi dai file.' : ''}`, missingLocal.length || linked ? 'info' : 'success', 5400);
  };

  window.triggerImportPackage = function () {
    const inp = document.getElementById('lmsPackageInput');
    if (inp) inp.click();
  };

  function rewriteMediaUrisInCourse(course, idMap) {
    const swap = (val) => {
      const id = extractMediaId(val);
      return (id && idMap.has(id)) ? `radura-media://${idMap.get(id)}` : val;
    };
    if (course.badgeImage) course.badgeImage = swap(course.badgeImage);
    if (course.infographicUrl) course.infographicUrl = swap(course.infographicUrl);
    (course.steps || []).forEach(s => {
      if (s.imageUrl) s.imageUrl = swap(s.imageUrl);
      if (s.audioUrl) s.audioUrl = swap(s.audioUrl);
      if (s.videoUrl) s.videoUrl = swap(s.videoUrl);
      if (s.captionsUrl) s.captionsUrl = swap(s.captionsUrl);
      if (s.infographicUrl) s.infographicUrl = swap(s.infographicUrl);
      if (Array.isArray(s.attachments)) {
        s.attachments.forEach(a => { if (a && a.url) a.url = swap(a.url); });
      }
    });
  }

  window.importPortableModulePackage = async function (event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const ab = await file.arrayBuffer();
      const entries = await parseZipArrayBuffer(ab);
      const manifestBytes = entries.get('radura-package.json');
      if (!manifestBytes) {
        throw new Error('Pacchetto non riconosciuto: manca il file radura-package.json.');
      }
      let pkg;
      try {
        pkg = JSON.parse(new TextDecoder('utf-8').decode(manifestBytes));
      } catch {
        throw new Error('Il file radura-package.json è danneggiato.');
      }
      if (pkg.format !== 'radura-module-package' || !pkg.course) {
        throw new Error('Formato pacchetto non supportato (atteso radura-module-package).');
      }

      const validation = validateCatalogPayload([pkg.course]);
      if (!validation.ok) {
        throw new Error(validation.errors.slice(0, 3).join(' · '));
      }
      const importedCourse = validation.courses[0];
      const mediaList = Array.isArray(pkg.media) ? pkg.media : [];
      const declared = new Set(mediaList.map(m => m.id));
      if (declared.size !== mediaList.length) throw new Error('ID multimediale ripetuto nel pacchetto.');
      for (const m of mediaList) {
        if (!entries.has(m.file)) {
          throw new Error(`File multimediale dichiarato ma assente nel pacchetto: ${m.file}`);
        }
      }

      const existingIdx = courses.findIndex(c => c.id === importedCourse.id);
      let mode = 'add';
      if (existingIdx >= 0) {
        if (window.ui && window.ui.dialog) {
          const decision = await window.ui.dialog({
            title: 'ID modulo già presente',
            confirmText: 'Conferma scelta',
            bodyHTML: `
              <p>Nel catalogo esiste già un modulo con identificativo <code>${escapeHtml(importedCourse.id)}</code> (<strong>${escapeHtml(courses[existingIdx].title)}</strong>).</p>
              <p>Come vuoi importare <strong>${escapeHtml(importedCourse.title)}</strong>?</p>
              <div class="collision-choices">
                <label class="lms-checkbox-row"><input type="radio" name="pkgCollisionMode" value="copy" checked><span><strong>Importa come copia</strong> — assegna nuovo ID modulo e nuovi ID attività (non tocca l’esistente).</span></label>
                <label class="lms-checkbox-row"><input type="radio" name="pkgCollisionMode" value="replace"><span><strong>Sostituisci il modulo esistente</strong> — aggiorna il modulo attuale (recuperabile con Annulla).</span></label>
              </div>
            `,
            onConfirm: (dlg) => dlg.querySelector('input[name="pkgCollisionMode"]:checked')?.value || 'copy'
          });
          if (!decision) return;
          mode = decision;
        } else {
          mode = 'copy';
        }
      }

      pushEditorUndo(`Importa pacchetto "${importedCourse.title}"`);
      const idMap = new Map();
      let persistedCount = 0;

      for (const m of mediaList) {
        const bytes = entries.get(m.file);
        const blob = new Blob([bytes], { type: m.mime || 'application/octet-stream' });
        // Un ID del pacchetto può appartenere anche a un’altra bozza o a un'istantanea.
        const stored = await putMediaAsset(blob, {
          name: m.name,
          mime: m.mime,
          kind: m.kind
        });
        if (m.id) idMap.set(m.id, stored.id);
        if (stored.persisted) persistedCount++;
      }

      // Un riferimento mancante non deve agganciare per caso un file di un altro corso.
      for (const ref of collectCourseMediaRefs(importedCourse)) {
        const id = extractMediaId(ref.uri);
        if (id && !declared.has(id)) idMap.set(id, generateUniqueStepId(null, 'file-assente'));
      }
      rewriteMediaUrisInCourse(importedCourse, idMap);

      if (mode === 'copy') {
        importedCourse.id = makeUniqueCourseId(importedCourse.id + '-importato');
        importedCourse.title = `${importedCourse.title} (importato)`;
        ensureCourseStepIds(importedCourse, { forceNew: true });
        courses.push(importedCourse);
        activeCourseIndex = courses.length - 1;
      } else if (mode === 'replace' && existingIdx >= 0) {
        ensureCourseStepIds(importedCourse);
        courses[existingIdx] = importedCourse;
        activeCourseIndex = existingIdx;
      } else {
        ensureCourseStepIds(importedCourse);
        courses.push(importedCourse);
        activeCourseIndex = courses.length - 1;
      }

      selectedPreviewStepIndex = 0;
      currentStepIndex = 0;
      authorOpen = true;
      const saved = saveCourses();
      sanitizeCourseUrlParam(courses[activeCourseIndex].id);
      renderCourseSelector();
      renderPlayerUI();
      renderEditorUI();

      const storageWarn = (!authorDemoMode && mediaList.length > 0 && persistedCount < mediaList.length)
        ? ' (alcuni media solo in memoria: IndexedDB limitato)'
        : '';
      if (saved.ok || authorDemoMode) {
        showToast(`Pacchetto importato: "${importedCourse.title}" (${mediaList.length} media)${storageWarn}.`, 'success', 5600);
      } else {
        showToast(`Pacchetto caricato solo in memoria (${mediaList.length} media).`, 'error', 6200);
      }
    } catch (err) {
      showToast(`Importazione pacchetto annullata: ${err.message || 'Errore nella lettura ZIP.'}`, 'error', 6400);
    }
  };

  // =========================================================
  // ESPORTAZIONE SCORM 1.2 (SPERIMENTALE)
  // =========================================================
  function crc32Bytes(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i];
      for (let j = 0; j < 8; j++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function buildZipBlob(files) {
    const enc = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    files.forEach((f) => {
      const nameBytes = enc.encode(f.name);
      const dataBytes = typeof f.content === 'string' ? enc.encode(f.content) : f.content;
      const crc = crc32Bytes(dataBytes);
      const size = dataBytes.length;

      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(12, 0x5921, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      localHeader.set(nameBytes, 30);
      localParts.push(localHeader, dataBytes);

      const cdHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cdHeader.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(14, 0x5921, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      cdHeader.set(nameBytes, 46);
      centralParts.push(cdHeader);
      offset += localHeader.length + dataBytes.length;
    });

    const cdSize = centralParts.reduce((acc, p) => acc + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
  }

  function escapeXml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  window.exportScorm12Package = function () {
    const course = courses[activeCourseIndex];
    if (!course) return;
    const slug = (course.id || 'modulo-scorm').replace(/[^a-zA-Z0-9_-]/g, '_');

    const imsmanifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="MANIFEST_${escapeXml(slug)}" version="1.0"
  xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"
  xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">
  <metadata><schema>ADL SCORM</schema><schemaversion>1.2</schemaversion></metadata>
  <organizations default="ORG_${escapeXml(slug)}">
    <organization identifier="ORG_${escapeXml(slug)}">
      <title>${escapeXml(course.title)}</title>
      <item identifier="ITEM_${escapeXml(slug)}" identifierref="RES_${escapeXml(slug)}" isvisible="true">
        <title>${escapeXml(course.title)}</title>
      </item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="RES_${escapeXml(slug)}" type="webcontent" adlcp:scormtype="sco" href="index.html">
      <file href="index.html"/>
    </resource>
  </resources>
</manifest>`;

    const serializedCourse = JSON.stringify(course).replace(/<\//g, '<\\/');
    const scoHtml = `<!DOCTYPE html><html lang="it"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(course.title)} · Bozza SCORM 1.2</title><style>body{font-family:sans-serif;max-width:740px;margin:24px auto;padding:0 16px;line-height:1.6}button{padding:9px 14px;cursor:pointer}.opt{display:block;width:100%;text-align:left;margin:8px 0}</style></head><body><h1>${escapeHtml(course.title)}</h1><p><small>Esportazione sperimentale: i file audio/video locali non sono inclusi nel pacchetto.</small></p><hr><div id="c"></div><hr><button id="p">Precedente</button> <span id="n"></span> <button id="x">Continua</button><script>
const C=${serializedCourse};let i=0;const q=s=>document.getElementById(s);
function r(){const s=C.steps[i];q('n').textContent=(i+1)+' / '+C.steps.length;q('p').disabled=i===0;q('x').disabled=s.type==='quiz'||s.type==='game';let h='<h2>'+(s.title||'')+'</h2>';if(s.type==='text'||s.type==='completion')h+=s.text||'';else if(s.type==='audio')h+='<p>Audio: '+(s.audioUrl||'non collegato')+'</p>'+(s.text||'');else if(s.type==='video')h+='<p>Video: '+(s.videoUrl||'non collegato')+'</p>'+(s.text||'');else if(s.type==='flashcard')h+='<p><strong>'+s.frontText+'</strong></p><p>'+s.backText+'</p>';else if(s.type==='reflection')h+='<p>'+(s.prompt||s.scenario||'')+'</p>';else if(s.type==='quiz'||s.type==='game')h+='<p>'+(s.question||s.scenario||'')+'</p><div id="o"></div><p id="f"></p>';q('c').innerHTML=h;if(s.type==='quiz'||s.type==='game'){(s.options||[]).forEach(o=>{const b=document.createElement('button');b.className='opt';b.textContent=o.text;b.onclick=()=>{q('f').innerHTML=o.feedback||'';if(o.correct)q('x').disabled=false};q('o').appendChild(b)})}}
q('p').onclick=()=>{if(i>0){i--;r()}};q('x').onclick=()=>{if(i<C.steps.length-1){i++;r()}};r();
</script></body></html>`;

    const blob = buildZipBlob([
      { name: 'imsmanifest.xml', content: imsmanifest },
      { name: 'index.html', content: scoHtml }
    ]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SCORM12_sperimentale_${slug}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast('Esportata bozza SCORM 1.2 (senza file audio/video locali). Verifica su LMS esterno prima dell’uso.', 'info', 5200);
  };

  // =========================================================
  // 3. MODALE MODIFICA PASSAGGIO
  // =========================================================
  function attachmentsToLines(attachments) {
    if (!Array.isArray(attachments)) return '';
    return attachments.map(a => `${a.label || ''} | ${a.url || ''}`.trim()).join('\n');
  }

  function linesToAttachments(text) {
    return String(text || '')
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => {
        const parts = line.split('|');
        if (parts.length >= 2) {
          return { label: parts[0].trim(), url: parts.slice(1).join('|').trim() };
        }
        return { label: line.split('/').pop() || 'Allegato', url: line };
      });
  }

  function rubricToLines(rubric) {
    if (!Array.isArray(rubric)) return '';
    return rubric.map(r => r.hint ? `${r.label} | ${r.hint}` : r.label).join('\n');
  }

  function linesToRubric(text) {
    return String(text || '')
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
      .map((line, i) => {
        const parts = line.split('|');
        if (parts.length >= 2) {
          return { id: `c${i + 1}`, label: parts[0].trim(), hint: parts.slice(1).join('|').trim() };
        }
        return { id: `c${i + 1}`, label: line, hint: '' };
      });
  }

  function renderFormatToolbar(targetId) {
    return `
      <div class="fmt-toolbar" role="group" aria-label="Formattazione rapida">
        <button type="button" class="fmt-btn" onclick="applyFormatTool('${targetId}', 'bold')" title="Grassetto"><strong>G</strong></button>
        <button type="button" class="fmt-btn" onclick="applyFormatTool('${targetId}', 'italic')" title="Corsivo"><em>C</em></button>
        <button type="button" class="fmt-btn" onclick="applyFormatTool('${targetId}', 'list')" title="Elenco puntato">• Elenco</button>
        <button type="button" class="fmt-btn" onclick="applyFormatTool('${targetId}', 'quote')" title="Riquadro in evidenza">“Nota”</button>
      </div>
    `;
  }

  window.applyFormatTool = function (targetId, kind) {
    const ta = document.getElementById(targetId);
    if (!ta) return;
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? ta.value.length;
    const sel = ta.value.slice(start, end);
    let insert = '';
    if (kind === 'bold') insert = `**${sel || 'testo in grassetto'}**`;
    else if (kind === 'italic') insert = `*${sel || 'testo in corsivo'}*`;
    else if (kind === 'list') insert = (sel ? sel.split('\n').map(l => `- ${l}`).join('\n') : '- Primo punto\n- Secondo punto');
    else if (kind === 'quote') insert = `> ${sel || 'Nota in evidenza'}`;
    ta.setRangeText(insert, start, end, 'select');
    ta.focus();
    stepDirty = true;
    updateLivePreviewFromModal();
  };

  window.describeMediaStatus = function (uri) {
    const clean = String(uri || '').trim();
    if (!clean) return 'Nessun file collegato.';
    if (isMediaUri(clean)) {
      const meta = getMediaMeta(clean);
      if (!meta) return '⚠ Risorsa locale mancante in questo browser.';
      return `✓ ${meta.name} (${formatFileSize(meta.size)}${meta.inMemoryOnly ? ' · solo memoria' : ' · IndexedDB'})`;
    }
    return 'Solo collegamento. Il file resta fuori dal pacchetto.';
  };

  async function storePickedFile(picker, file, options) {
    // Impedisce di confermare l’attività mentre IndexedDB sta ancora scrivendo.
    const actions = picker.closest('.media-picker-row');
    const remove = actions?.querySelector('button');
    const focused = document.activeElement === picker;
    picker.disabled = true;
    if (remove) remove.disabled = true;
    try {
      return await putMediaAsset(file, options);
    } finally {
      picker.disabled = false;
      if (remove) remove.disabled = false;
      if (focused && picker.isConnected && document.activeElement === document.body) picker.focus();
    }
  }

  window.pickModalMediaFile = async function (event, targetInputId, kind) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.size) {
      showStepModalError('Il file è vuoto. Scegline un altro o salva la bozza senza file.');
      return;
    }
    const picker = event.target;
    if (kind === 'video' && file.size > 15 * 1024 * 1024) {
      showToast(`Video grande (${formatFileSize(file.size)}): assicurati di avere spazio nel browser o usa un link esterno.`, 'info', 5200);
    }
    const stored = await storePickedFile(picker, file, {
      name: file.name,
      mime: file.type || (kind === 'captions' ? 'text/vtt' : undefined),
      kind
    });
    if (!picker.isConnected) return;
    el('stepModalError').hidden = true;
    const inp = document.getElementById(targetInputId);
    if (inp) inp.value = stored.uri;
    const st = document.getElementById(targetInputId + '_status');
    if (st) st.textContent = describeMediaStatus(stored.uri);
    stepDirty = true;

    if (kind === 'audio') updateModalAudioPreview(stored.uri);
    if (kind === 'video') updateModalVideoPreview(stored.uri);
    if (kind === 'image') updateModalImagePreview(stored.uri);
    updateLivePreviewFromModal();
    showToast(`File caricato: ${file.name} (${formatFileSize(file.size)}).`, 'success');
  };

  window.clearModalMediaField = function (targetInputId, kind) {
    const inp = document.getElementById(targetInputId);
    if (inp) inp.value = '';
    const st = document.getElementById(targetInputId + '_status');
    if (st) st.textContent = 'Nessun file collegato.';
    stepDirty = true;
    if (kind === 'audio') updateModalAudioPreview('');
    if (kind === 'video') updateModalVideoPreview('');
    if (kind === 'image') updateModalImagePreview('');
    updateLivePreviewFromModal();
  };

  window.pickModalAttachmentFile = async function (event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const picker = event.target;
    const stored = await storePickedFile(picker, file, {
      name: file.name,
      mime: file.type,
      kind: 'attachment'
    });
    if (!picker.isConnected) return;
    el('stepModalError').hidden = true;
    const ta = document.getElementById('m_attachments');
    if (ta) {
      const label = file.name.replace(/\.[^.]+$/, '') || file.name;
      const line = `${label} | ${stored.uri}`;
      ta.value = ta.value.trim() ? `${ta.value.trim()}\n${line}` : line;
    }
    stepDirty = true;
    updateLivePreviewFromModal();
    showToast(`Allegato aggiunto: ${file.name} (${formatFileSize(file.size)}).`, 'success');
  };

  function watchPreview(node, inputId, label) {
    node.addEventListener('error', () => {
      if (!node.isConnected) return;
      const status = el(inputId + '_status');
      status.textContent = label + ' non disponibile. Controlla il percorso o carica un altro file.';
      status.classList.add('file-error');
    });
  }

  window.updateModalImagePreview = function (url) {
    el('m_imageUrl_status')?.classList.remove('file-error');
    const box = document.getElementById('modalImagePreview');
    if (!box) return;
    const resolved = resolveMediaUrl(url);
    if (resolved && isSafeResourceUrl(url) && !isMediaMissing(url)) {
      box.innerHTML = `<img src="${escapeHtml(resolved)}" alt="Anteprima immagine" style="max-width:100%;max-height:180px;border-radius:8px;margin-top:8px;display:block;">`;
      watchPreview(box.querySelector('img'), 'm_imageUrl', 'Immagine');
    } else if (isMediaMissing(url)) {
      box.innerHTML = `<p class="media-missing-note">File immagine mancante nell’archivio locale.</p>`;
    } else {
      box.innerHTML = '';
    }
  };

  window.openStepModal = function (idx) {
    currentEditingStepIndex = idx;
    selectedPreviewStepIndex = idx;
    const course = courses[activeCourseIndex];
    const step = course && course.steps[idx];
    const modal = document.getElementById('stepEditModal');
    const container = document.getElementById('stepEditFields');
    if (!modal || !container || !step) return;

    lastEditedStepId = step.id || lastEditedStepId;
    modalTempOptions = step.options ? deepClone(step.options) : [];
    const folder = `moduli-formativi/${course.id}/`;

    const buildFilePickerBlock = (inputId, label, kind, accept, currentVal, placeholder, previewId = '') => `
      <div class="media-picker-box">
        <label class="form-label" for="${inputId}">${escapeHtml(label)}</label>
        <div class="media-picker-row">
          <label class="btn btn-secondary btn-xs media-upload-btn">
            <svg class="icon" aria-hidden="true"><use href="#i-upload"></use></svg>Carica dal dispositivo
            <input type="file" accept="${accept}" aria-label="Carica dal dispositivo · ${escapeHtml(label)}" aria-describedby="${inputId}_status" onchange="pickModalMediaFile(event, '${inputId}', '${kind}')">
          </label>
          <button type="button" class="btn btn-danger-ghost btn-xs" onclick="clearModalMediaField('${inputId}', '${kind}')">Rimuovi</button>
        </div>
        <span class="form-hint media-status-line" role="status" id="${inputId}_status">${escapeHtml(describeMediaStatus(currentVal))}</span>
        ${previewId ? `<div id="${previewId}" class="video-preview"></div>` : ''}
        <details class="path-fallback">
          <summary>Oppure indica un percorso o link</summary>
          <input type="text" class="form-input" id="${inputId}" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(currentVal || '')}" oninput="${kind === 'audio' ? 'updateModalAudioPreview(this.value);' : kind === 'video' ? 'updateModalVideoPreview(this.value);' : kind === 'image' ? 'updateModalImagePreview(this.value);' : ''} document.getElementById('${inputId}_status').textContent=describeMediaStatus(this.value);">
        </details>
      </div>
    `;

    let fieldsHTML = `
      <div id="stepModalError" class="form-error-box" role="alert" hidden></div>
      <div class="form-group">
        <label class="form-label" for="m_title">Titolo del passaggio</label>
        <input type="text" class="form-input" id="m_title" value="${escapeHtml(step.title)}">
      </div>
      <div class="form-group">
        <label class="form-label" for="m_badge">Etichetta sintetica</label>
        <input type="text" class="form-input" id="m_badge" value="${escapeHtml(step.badge || '')}">
      </div>
    `;

    if (step.type === 'audio') {
      fieldsHTML += `
        <div class="form-box">
          ${buildFilePickerBlock('m_audioUrl', 'File audio della lezione (.mp3, .m4a, .ogg, .wav)', 'audio', 'audio/*', step.audioUrl || '', `${folder}lezione-01.mp3`, 'modalAudioPreview')}
          <div class="form-row-2">
            <div>
              <label class="form-label" for="m_audioLabel">Titolo player audio</label>
              <input type="text" class="form-input" id="m_audioLabel" value="${escapeHtml(step.audioLabel || 'Lezione narrata')}">
            </div>
            <div>
              <label class="form-label" for="m_audioDuration">Durata (opzionale)</label>
              <input type="text" class="form-input" id="m_audioDuration" placeholder="es. 03:20" value="${escapeHtml(step.audioDuration || '')}">
            </div>
          </div>
          ${buildFilePickerBlock('m_captionsUrl', 'Sottotitoli / didascalie WebVTT (.vtt, opzionale)', 'captions', '.vtt,text/vtt', step.captionsUrl || '', `${folder}sottotitoli.vtt`)}
        </div>
        <div class="form-group">
          <label class="form-label" for="m_text">Testo di accompagnamento</label>
          ${renderFormatToolbar('m_text')}
          <textarea class="form-input" id="m_text" style="min-height:110px;">${escapeHtml(step.text || '')}</textarea>
          <span class="form-hint">Scrivi testo normale (o usa i pulsanti sopra). Nessun HTML obbligatorio.</span>
        </div>
        <div class="form-group">
          <label class="form-label" for="m_transcript">Trascrizione testuale (consigliata per l’accessibilità)</label>
          ${renderFormatToolbar('m_transcript')}
          <textarea class="form-input" id="m_transcript" style="min-height:90px;">${escapeHtml(step.transcript || '')}</textarea>
        </div>
      `;
    } else if (step.type === 'video') {
      fieldsHTML += `
        <div class="form-box">
          ${buildFilePickerBlock('m_videoUrl', 'Video (.mp4 / .webm dal dispositivo oppure link YouTube/Vimeo)', 'video', 'video/*', step.videoUrl || '', `${folder}video.mp4 oppure https://youtu.be/...`, 'modalVideoPreview')}
          <div class="form-row-2">
            <div>
              <label class="form-label" for="m_videoTitle">Titolo video</label>
              <input type="text" class="form-input" id="m_videoTitle" value="${escapeHtml(step.videoTitle || '')}">
            </div>
            <div>
              <label class="form-label" for="m_videoDuration">Durata (opzionale)</label>
              <input type="text" class="form-input" id="m_videoDuration" placeholder="es. 01:20" value="${escapeHtml(step.videoDuration || '')}">
            </div>
          </div>
          ${buildFilePickerBlock('m_captionsUrl', 'Sottotitoli WebVTT (.vtt, opzionale)', 'captions', '.vtt,text/vtt', step.captionsUrl || '', `${folder}sottotitoli.vtt`)}
          <label class="lms-checkbox-row">
            <input type="checkbox" id="m_isVertical" ${step.isVertical ? 'checked' : ''}>
            <span>Formato verticale (9:16)</span>
          </label>
        </div>
        <div class="form-group">
          <label class="form-label" for="m_text">Testo di accompagnamento</label>
          ${renderFormatToolbar('m_text')}
          <textarea class="form-input" id="m_text">${escapeHtml(step.text || '')}</textarea>
        </div>
      `;
    } else if (step.type === 'flashcard') {
      fieldsHTML += `
        <div class="form-group">
          <label class="form-label" for="m_frontText">Fronte (domanda o concetto)</label>
          <textarea class="form-input" id="m_frontText">${escapeHtml(step.frontText || '')}</textarea>
        </div>
        <div class="form-group">
          <label class="form-label" for="m_backText">Retro (spiegazione)</label>
          ${renderFormatToolbar('m_backText')}
          <textarea class="form-input" id="m_backText">${escapeHtml(step.backText || '')}</textarea>
        </div>
        <div class="form-group">
          <label class="form-label" for="m_tip">Suggerimento (opzionale)</label>
          <input type="text" class="form-input" id="m_tip" value="${escapeHtml(step.tip || '')}">
        </div>
      `;
    } else if (step.type === 'text') {
      fieldsHTML += `
        <div class="form-group">
          <label class="form-label" for="m_text">Contenuto della lezione</label>
          ${renderFormatToolbar('m_text')}
          <textarea class="form-input" id="m_text" style="min-height:150px;">${escapeHtml(step.text || '')}</textarea>
          <span class="form-hint">Usa i pulsanti di formattazione o righe vuote tra i paragrafi. L’HTML esistente resta supportato.</span>
        </div>
        <div class="form-box">
          ${buildFilePickerBlock('m_audioUrl', 'Audio narrato opzionale per questa pagina', 'audio', 'audio/*', step.audioUrl || '', `${folder}spiegazione.mp3`, 'modalAudioPreview')}
          ${buildFilePickerBlock('m_captionsUrl', 'Sottotitoli audio (.vtt, opzionale)', 'captions', '.vtt,text/vtt', step.captionsUrl || '', `${folder}sottotitoli.vtt`)}
        </div>
      `;
    } else if (step.type === 'game') {
      fieldsHTML += `
        <div class="form-group">
          <label class="form-label" for="m_scenario">Testo dello scenario</label>
          ${renderFormatToolbar('m_scenario')}
          <textarea class="form-input" id="m_scenario">${escapeHtml(step.scenario || '')}</textarea>
        </div>
        <div class="form-box">
          <div class="modal-opt-head">
            <label class="form-label">Opzioni (scegli quella corretta)</label>
            <button type="button" class="btn btn-secondary btn-xs" onclick="addModalOption('game')">+ Opzione</button>
          </div>
          <div id="modalOptionsContainer">${renderModalOptionsList('game')}</div>
        </div>
      `;
    } else if (step.type === 'reflection') {
      fieldsHTML += `
        <div class="form-group">
          <label class="form-label" for="m_prompt">Domanda o traccia di riflessione / laboratorio</label>
          ${renderFormatToolbar('m_prompt')}
          <textarea class="form-input" id="m_prompt">${escapeHtml(step.prompt || step.scenario || '')}</textarea>
        </div>
        <div class="form-row-2">
          <div>
            <label class="form-label" for="m_placeholder">Testo segnaposto</label>
            <input type="text" class="form-input" id="m_placeholder" value="${escapeHtml(step.placeholder || step.tip || '')}">
          </div>
          <div>
            <label class="form-label" for="m_minChars">Caratteri minimi</label>
            <input type="number" min="1" max="200" class="form-input" id="m_minChars" value="${escapeHtml(step.minChars || DEFAULT_REFLECTION_MIN_CHARS)}">
          </div>
        </div>
        <div class="form-group">
          <label class="form-label" for="m_rubric">Rubrica di autovalutazione (opzionale — un criterio per riga: <code>Criterio | spiegazione</code>)</label>
          <textarea class="form-input" id="m_rubric" placeholder="Contesto | Indica situazione e destinatari&#10;Vincoli | Specifica lunghezza e tono">${escapeHtml(rubricToLines(step.rubric))}</textarea>
        </div>
        <div class="form-group">
          <label class="form-label" for="m_workedExample">Esempio commentato collassabile (opzionale)</label>
          ${renderFormatToolbar('m_workedExample')}
          <textarea class="form-input" id="m_workedExample">${escapeHtml(step.workedExample || '')}</textarea>
        </div>
      `;
    } else if (step.type === 'quiz') {
      fieldsHTML += `
        <div class="form-group">
          <label class="form-label" for="m_question">Domanda</label>
          <textarea class="form-input" id="m_question">${escapeHtml(step.question || '')}</textarea>
        </div>
        <div class="form-box">
          <div class="modal-opt-head">
            <label class="form-label">Risposte (scegli quella corretta)</label>
            <button type="button" class="btn btn-secondary btn-xs" onclick="addModalOption('quiz')">+ Opzione</button>
          </div>
          <div id="modalOptionsContainer">${renderModalOptionsList('quiz')}</div>
        </div>
      `;
    } else if (step.type === 'completion') {
      fieldsHTML += `
        <div class="form-group">
          <label class="form-label" for="m_text">Messaggio di conclusione</label>
          ${renderFormatToolbar('m_text')}
          <textarea class="form-input" id="m_text">${escapeHtml(step.text || '')}</textarea>
        </div>
        <div class="form-group">
          <label class="form-label" for="m_infographicUrl">Schema o immagine finale (opzionale)</label>
          <input type="text" class="form-input" id="m_infographicUrl" placeholder="${escapeHtml(folder)}schema.png" value="${escapeHtml(step.infographicUrl || '')}">
        </div>
      `;
    }

    // Risorsa visiva & allegati disponibili su tutti i tipi di passaggio
    fieldsHTML += `
      <details class="modal-extras" ${(step.imageUrl || step.attachments?.length) ? 'open' : ''}>
        <summary>${step.type === 'audio' ? 'Immagine, testo alternativo e allegati' : 'Immagine, trascrizione e materiali allegati'}</summary>
        <div class="modal-extras-body">
          ${buildFilePickerBlock('m_imageUrl', 'Immagine / infografica / slide', 'image', 'image/*', step.imageUrl || '', `${folder}slide-01.png`, 'modalImagePreview')}
          <div class="form-row-2">
            <div>
              <label class="form-label" for="m_imageAlt">Testo alternativo immagine (alt)</label>
              <input type="text" class="form-input" id="m_imageAlt" placeholder="Descrivi l’immagine per chi usa lettori di schermo" value="${escapeHtml(step.imageAlt || '')}">
            </div>
            <div>
              <label class="form-label" for="m_imageCaption">Didascalia (opzionale)</label>
              <input type="text" class="form-input" id="m_imageCaption" value="${escapeHtml(step.imageCaption || '')}">
            </div>
          </div>
          ${step.type !== 'audio' ? `
          <div class="form-group">
            <label class="form-label" for="m_transcript">Trascrizione testuale (opzionale)</label>
            <textarea class="form-input" id="m_transcript">${escapeHtml(step.transcript || '')}</textarea>
          </div>` : ''}
          <div class="form-group">
            <div class="modal-opt-head">
              <label class="form-label" for="m_attachments">Allegati scaricabili</label>
              <label class="btn btn-secondary btn-xs media-upload-btn">
                <svg class="icon" aria-hidden="true"><use href="#i-upload"></use></svg>Aggiungi file
                <input type="file" onchange="pickModalAttachmentFile(event)">
              </label>
            </div>
            <textarea class="form-input" id="m_attachments" placeholder="Dispensa PDF | ${escapeHtml(folder)}dispensa.pdf">${escapeHtml(attachmentsToLines(step.attachments))}</textarea>
          </div>
        </div>
      </details>
    `;

    container.innerHTML = fieldsHTML;
    stepDirty=false;
    container.scrollTop=0;
    el('stepModalTitle').textContent=(idx+1)+' · '+STEP_TYPE_LABELS[step.type];
    if(modal.open)modal.close();
    if(matchMedia('(min-width:1024px)').matches)modal.show();
    else modal.showModal();
    el('editorStepsList').querySelectorAll('li').forEach((row,i)=>{
      row.classList.toggle('editing',i===idx);
      row.classList.toggle('is-selected',i===idx);
    });
    container.scrollTop=0;
    if(!modal.matches(':modal')){
      const row=el('editorStepsList').children[idx];
      row.scrollIntoView({block:'nearest'});
      modal.scrollIntoView({block:'nearest'});
    }

    // Ricaricando si ritrova l’attività salvata, mai i campi scartati.
    const url = new URL(location.href);
    url.searchParams.set('activity', idx + 1);
    history.replaceState(null, '', url);
    if (step.type === 'video' && step.videoUrl) updateModalVideoPreview(step.videoUrl);
    if ((step.type === 'audio' || step.type === 'text') && step.audioUrl) updateModalAudioPreview(step.audioUrl);
    if (step.imageUrl) updateModalImagePreview(step.imageUrl);
    renderEditorLivePreview(course, step);
  };

  window.updateModalAudioPreview = function (url) {
    el('m_audioUrl_status')?.classList.remove('file-error');
    const elPrev = document.getElementById('modalAudioPreview');
    if (!elPrev) return;
    const resolved = resolveMediaUrl(url);
    if (resolved && isSafeResourceUrl(url) && !isMediaMissing(url)) {
      elPrev.innerHTML = `<audio src="${escapeHtml(resolved)}" controls preload="metadata" style="width:100%;margin-top:8px;"></audio>`;
      watchPreview(elPrev.querySelector('audio'), 'm_audioUrl', 'Audio');
    } else if (isMediaMissing(url)) {
      elPrev.innerHTML = `<p class="media-missing-note">File audio mancante nell’archivio locale.</p>`;
    } else {
      elPrev.innerHTML = '';
    }
  };

  window.updateModalVideoPreview = function (url) {
    const elPrev = document.getElementById('modalVideoPreview');
    if (!elPrev) return;
    const embed = formatVideoEmbed(url);
    if (embed && isMediaMissing(embed)) {
      elPrev.innerHTML = `<p class="media-missing-note">File video mancante nell’archivio locale.</p>`;
    } else if (embed) {
      const resolved = resolveMediaUrl(embed);
      const media = (isDirectVideoFile(embed) || isMediaUri(embed))
        ? `<video src="${escapeHtml(resolved)}" controls playsinline preload="metadata" style="width:100%;height:100%;object-fit:contain;background:#000;"></video>`
        : `<iframe src="${escapeHtml(embed)}" style="width:100%;height:100%;border:0;" allowfullscreen></iframe>`;
      elPrev.innerHTML = `<div class="modal-video-box">${media}</div>`;
    } else {
      elPrev.innerHTML = '';
    }
  };

  function renderModalOptionsList(type) {
    if (!modalTempOptions.length) return '<p class="form-hint">Nessuna opzione inserita.</p>';
    return modalTempOptions.map((opt, i) => `
      <div class="option-edit">
        <div class="option-edit-head">
          <label>
            <input type="radio" name="m_correct_opt" onchange="setModalCorrectOption(${i})" ${opt.correct ? 'checked' : ''}>
            <span>Opzione ${i + 1} (${opt.correct ? 'corretta' : 'errata'})</span>
          </label>
          ${modalTempOptions.length > 2 ? `<button type="button" class="btn btn-danger-ghost btn-xs" onclick="removeModalOption(${i}, '${type}')">Rimuovi</button>` : ''}
        </div>
        <textarea class="form-input" aria-label="Testo risposta ${i+1}" placeholder="Testo risposta" oninput="updateModalOptionField(${i}, 'text', this.value)">${escapeHtml(opt.text)}</textarea>
        <textarea class="form-input" aria-label="Feedback per lo studente ${i+1}" placeholder="Feedback per lo studente" oninput="updateModalOptionField(${i}, 'feedback', this.value)">${escapeHtml(opt.feedback || '')}</textarea>
      </div>
    `).join('');
  }

  window.updateModalOptionField = function (idx, field, value) {
    if (!modalTempOptions[idx]) return;
    modalTempOptions[idx][field] = value;
    stepDirty = true;
    updateLivePreviewFromModal();
  };

  window.setModalCorrectOption = function (idx) {
    modalTempOptions.forEach((opt, i) => { opt.correct = (i === idx); });
    const c = document.getElementById('modalOptionsContainer');
    if (c) c.querySelectorAll('.option-edit-head span').forEach((s, i) => {
      s.textContent = `Opzione ${i + 1} (${i === idx ? 'corretta' : 'errata'})`;
    });
  };

  window.addModalOption = function (type) {
    stepDirty=true;
    modalTempOptions.push({ text: '', correct: false, feedback: '' });
    const c = document.getElementById('modalOptionsContainer');
    if (c) c.innerHTML = renderModalOptionsList(type);
  };

  window.removeModalOption = async function (idx, type) {
    if (modalTempOptions.length <= 2) return;
    const ok = window.ui ? await window.ui.confirm({
      title: 'Rimuovi risposta',
      message: 'Vuoi rimuovere questa opzione di risposta e il suo feedback?',
      confirmText: 'Rimuovi',
      danger: true
    }) : confirm('Rimuovere questa risposta e il suo feedback?');
    if (!ok) return;
    stepDirty=true;
    const wasCorrect = modalTempOptions[idx].correct;
    modalTempOptions.splice(idx, 1);
    if (wasCorrect && modalTempOptions.length) modalTempOptions[0].correct = true;
    const c = document.getElementById('modalOptionsContainer');
    if (c) c.innerHTML = renderModalOptionsList(type);
    updateLivePreviewFromModal();
  };

  window.closeStepModal = async function (force = false) {
    const modal = document.getElementById('stepEditModal');
    if (!modal) return;
    if (!force && stepDirty) {
      const ok = window.ui ? await window.ui.confirm({
        title: 'Chiudi senza salvare',
        message: 'Ci sono modifiche non salvate su questa attività. Vuoi chiuderle senza salvare?',
        confirmText: 'Chiudi senza salvare',
        danger: false
      }) : confirm('Chiudere senza salvare le modifiche all’attività?');
      if (!ok) return;
    }
    stepDirty=false;
    modal.close();
    el('stepEditFields').replaceChildren();
    el('editorStepsList').children[currentEditingStepIndex]?.querySelector('.step-row-title')?.focus();
    document.querySelector('.step-row.editing')?.classList.remove('editing');
    const url=new URL(location.href);
    if(url.searchParams.has('activity')){
      url.searchParams.delete('activity');
      history.replaceState(null,'',url);
    }
    const course = courses[activeCourseIndex];
    if (course) renderEditorLivePreview(course);
  };

  window.saveAndPreview=function(){
    if(saveStepModal()){
      backToStep=currentEditingStepIndex;
      previewActiveCourse(backToStep);
    }
  };

  function showStepModalError(msg) {
    const box = document.getElementById('stepModalError');
    if (!box) { showToast(msg, 'error'); return; }
    box.textContent = msg;
    box.hidden = false;
    box.scrollIntoView({ block: 'nearest' });
  }

  window.saveStepModal = function () {
    if (el('stepEditFields').querySelector('input[type=file]:disabled')) {
      return showStepModalError('Caricamento in corso. Attendi prima di salvare.');
    }
    if (currentEditingStepIndex === null) return;
    const course = courses[activeCourseIndex];
    const step = course && deepClone(course.steps[currentEditingStepIndex]);
    if (!step) return;

    const title = (document.getElementById('m_title')?.value || '').trim();
    const badge = (document.getElementById('m_badge')?.value || '').trim();
    if (!title) return showStepModalError('Il titolo del passaggio è obbligatorio.');

    const imageUrl = (document.getElementById('m_imageUrl')?.value || '').trim();
    const attachmentsRaw = document.getElementById('m_attachments')?.value || '';
    const attachments = linesToAttachments(attachmentsRaw);

    if (!isSafeResourceUrl(imageUrl)) return showStepModalError('Il percorso immagine non è valido o usa uno schema non consentito.');
    if (attachments.some(a => !isSafeResourceUrl(a.url))) return showStepModalError('Uno degli allegati usa uno schema URL non consentito.');

    if(step.type==='quiz'&&!el('m_question').value.trim())return showStepModalError('Inserisci la domanda del quiz.');
    if (step.type === 'quiz' || step.type === 'game') {
      if (modalTempOptions.length < 2) return showStepModalError('Servono almeno 2 opzioni di risposta.');
      if (modalTempOptions.some(o => !String(o.text || '').trim())) return showStepModalError('Compila il testo di tutte le opzioni.');
      if (!modalTempOptions.some(o => Boolean(o.correct))) return showStepModalError('Seleziona quale opzione è corretta.');
    }

    if (step.type === 'flashcard') {
      const front = (document.getElementById('m_frontText')?.value || '').trim();
      const back = (document.getElementById('m_backText')?.value || '').trim();
      if (!front || !back) return showStepModalError('Compila sia il fronte sia il retro della flashcard.');
    }

    if (step.type === 'audio') {
      const aUrl = (document.getElementById('m_audioUrl')?.value || '').trim();
      if (!isSafeResourceUrl(aUrl)) return showStepModalError('Il percorso audio non è valido.');
      const capUrl = (document.getElementById('m_captionsUrl')?.value || '').trim();
      if (!isSafeResourceUrl(capUrl)) return showStepModalError('Il percorso sottotitoli VTT non è valido.');
      step.audioUrl = aUrl;
      step.audioLabel = (document.getElementById('m_audioLabel')?.value || '').trim() || 'Lezione narrata';
      step.audioDuration = (document.getElementById('m_audioDuration')?.value || '').trim();
      if (capUrl) step.captionsUrl = capUrl; else delete step.captionsUrl;
      step.text = document.getElementById('m_text')?.value || '';
      step.transcript = document.getElementById('m_transcript')?.value || '';
    } else if (step.type === 'video') {
      const vUrl = (document.getElementById('m_videoUrl')?.value || '').trim();
      if (!isSafeResourceUrl(vUrl)) return showStepModalError('Il link video non è valido.');
      const capUrl = (document.getElementById('m_captionsUrl')?.value || '').trim();
      if (!isSafeResourceUrl(capUrl)) return showStepModalError('Il percorso sottotitoli VTT non è valido.');
      step.videoUrl = vUrl;
      step.videoTitle = (document.getElementById('m_videoTitle')?.value || '').trim();
      step.videoDuration = (document.getElementById('m_videoDuration')?.value || '').trim();
      if (capUrl) step.captionsUrl = capUrl; else delete step.captionsUrl;
      step.isVertical = Boolean(document.getElementById('m_isVertical')?.checked);
      step.text = document.getElementById('m_text')?.value || '';
    } else if (step.type === 'flashcard') {
      step.frontText = (document.getElementById('m_frontText')?.value || '').trim();
      step.backText = (document.getElementById('m_backText')?.value || '').trim();
      step.tip = (document.getElementById('m_tip')?.value || '').trim();
    } else if (step.type === 'text') {
      step.text = document.getElementById('m_text')?.value || '';
      const aUrl = (document.getElementById('m_audioUrl')?.value || '').trim();
      if (!isSafeResourceUrl(aUrl)) return showStepModalError('Il percorso audio opzionale non è valido.');
      if (aUrl) step.audioUrl = aUrl; else delete step.audioUrl;
      const capUrl = (document.getElementById('m_captionsUrl')?.value || '').trim();
      if (!isSafeResourceUrl(capUrl)) return showStepModalError('Il percorso sottotitoli VTT non è valido.');
      if (capUrl) step.captionsUrl = capUrl; else delete step.captionsUrl;
    } else if (step.type === 'game') {
      step.scenario = document.getElementById('m_scenario')?.value || '';
      step.options = deepClone(modalTempOptions);
    } else if (step.type === 'reflection') {
      step.prompt = document.getElementById('m_prompt')?.value || '';
      delete step.scenario;
      step.placeholder = (document.getElementById('m_placeholder')?.value || '').trim();
      const mc = parseInt(document.getElementById('m_minChars')?.value || '', 10);
      step.minChars = (!isNaN(mc) && mc >= 1) ? mc : DEFAULT_REFLECTION_MIN_CHARS;
      const rubricLines = linesToRubric(document.getElementById('m_rubric')?.value || '');
      if (rubricLines.length) step.rubric = rubricLines; else delete step.rubric;
      const we = (document.getElementById('m_workedExample')?.value || '').trim();
      if (we) step.workedExample = we; else delete step.workedExample;
    } else if (step.type === 'quiz') {
      step.question = (document.getElementById('m_question')?.value || '').trim();
      step.options = deepClone(modalTempOptions);
    } else if (step.type === 'completion') {
      step.text = document.getElementById('m_text')?.value || '';
      const infoUrl = (document.getElementById('m_infographicUrl')?.value || '').trim();
      if (!isSafeResourceUrl(infoUrl)) return showStepModalError('Il percorso immagine finale non è valido.');
      if (infoUrl) step.infographicUrl = infoUrl; else delete step.infographicUrl;
    }

    if (step.type !== 'audio') {
      const tr = document.getElementById('m_transcript')?.value;
      if (tr !== undefined) {
        if (tr.trim()) step.transcript = tr; else delete step.transcript;
      }
    }

    step.title = title;
    step.badge = badge;
    if (imageUrl) {
      step.imageUrl = imageUrl;
      step.imageAlt = (document.getElementById('m_imageAlt')?.value || '').trim();
      step.imageCaption = (document.getElementById('m_imageCaption')?.value || '').trim();
    } else {
      delete step.imageUrl;
      delete step.imageAlt;
      delete step.imageCaption;
    }
    if (attachments.length) step.attachments = attachments;
    else delete step.attachments;

    pushEditorUndo(`Modifica "${cleanTitle(course.steps[currentEditingStepIndex])}"`);
    course.steps[currentEditingStepIndex]=step;
    lastEditedStepId = step.id || lastEditedStepId;
    selectedPreviewStepIndex = currentEditingStepIndex;
    const saved = saveCourses();
    stepDirty=false;
    closeStepModal(true);
    renderEditorUI();
    reportSaveOutcome(saved, 'Passaggio salvato nella bozza locale.', 'Passaggio aggiornato solo in memoria');
    if(saved.ok || authorDemoMode)el('editorStepsList').children[currentEditingStepIndex]?.querySelector('.step-row-title')?.focus();
    else el('lmsStorageAlert').querySelector('button').focus();
    return saved.ok || authorDemoMode;
  };

  // =========================================================
  // 4. ATTESTATO & MODALE PROGRESSI
  // =========================================================
  window.openCertModal = function () {
    const course = courses[activeCourseIndex];
    const modal = document.getElementById('certModal');
    const body = document.getElementById('certModalBody');
    if (!modal || !body || !course) return;

    const meta = getCourseCompletionMeta(course);
    const badgeImg = course.badgeImage || course.steps.find(s => s.badgeImage)?.badgeImage;
    const today = new Date().toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });

    body.innerHTML = `
      <div class="cert-preview-card">
        ${badgeImg && isSafeResourceUrl(badgeImg) ? `<img src="${escapeHtml(badgeImg)}" alt="Badge del modulo" class="cert-preview-badge">` : ''}
        <div class="cert-preview-label">${escapeHtml(meta.certLabel)}</div>
        <h3>${escapeHtml(course.title)}</h3>
        <p>${meta.certModalText}</p>
        <p class="form-hint">Facsimile dimostrativo del portfolio (${today}). Non costituisce certificazione accreditata.</p>
      </div>
    `;
    if (modal.showModal) modal.showModal();
    else modal.setAttribute('open', '');
  };

  window.closeCertModal = function () {
    const modal = document.getElementById('certModal');
    if (!modal) return;
    if (modal.close) modal.close();
    else modal.removeAttribute('open');
  };

  window.printCertificate = function () {
    const course = courses[activeCourseIndex];
    const meta = getCourseCompletionMeta(course);
    window.open(meta.certUrl, '_blank', 'noopener');
  };

  function resolveReflectionLabel(key) {
    if (key.includes('::')) {
      const sep = key.indexOf('::');
      const courseId = key.slice(0, sep);
      const stepId = key.slice(sep + 2);
      const course = courses.find(c => c.id === courseId);
      if (!course) return { courseTitle: courseId, stepTitle: stepId };
      const { step } = getStepById(course, stepId);
      return {
        courseTitle: course.title,
        stepTitle: step ? cleanTitle(step) : `Attività (${stepId})`
      };
    }
    const match = key.match(/^(.*)_step_(\d+)$/);
    if (!match) return { courseTitle: 'Modulo', stepTitle: key };
    const [, courseId, stepIdxStr] = match;
    const course = courses.find(c => c.id === courseId);
    const stepIdx = parseInt(stepIdxStr, 10);
    if (!course) return { courseTitle: courseId, stepTitle: `Passaggio ${stepIdx + 1}` };
    const step = course.steps[stepIdx];
    return {
      courseTitle: course.title,
      stepTitle: step ? cleanTitle(step) : `Passaggio ${stepIdx + 1}`
    };
  }

  window.openAnalyticsModal = function () {
    const modal = document.getElementById('analyticsModal');
    const body = document.getElementById('analyticsModalBody');
    if (!modal || !body) return;

    const savedReflections = loadReflectionsMap();
    const xapiRes = storageRead(STORAGE_KEYS.xapi);
    let xapiLog = [];
    if (xapiRes.ok && xapiRes.value) {
      try { xapiLog = JSON.parse(xapiRes.value) || []; } catch {}
    }

    let completedCoursesCount = 0;
    let totalCompletedSteps = 0;
    let totalStepsAll = 0;

    const perCourseHTML = displayCourses().map(({c,i:idx}) => {
      const p = courseProgress[c.id] || { completedStepIds: [], completedSteps: [] };
      let doneCount = 0;
      if (Array.isArray(p.completedStepIds)) {
        const idSet = new Set(p.completedStepIds);
        doneCount = c.steps.filter(s => idSet.has(s.id)).length;
      } else {
        doneCount = new Set((Array.isArray(p?.completedSteps)?p.completedSteps:[]).filter(i => Number.isInteger(i) && i >= 0 && i < c.steps.length)).size;
      }
      const pct = c.steps.length ? Math.min(100, Math.round((doneCount / c.steps.length) * 100)) : 0;
      if (doneCount >= c.steps.length && c.steps.length > 0) completedCoursesCount++;
      totalCompletedSteps += doneCount;
      totalStepsAll += c.steps.length;
      return `
        <div class="analytics-course-row">
          <div class="analytics-course-info">
            <strong>${escapeHtml(c.title)}</strong>
            <span>${doneCount}/${c.steps.length} passaggi (${pct}%)</span>
            <div class="analytics-mini-bar"><span style="width:${pct}%"></span></div>
          </div>
          <button type="button" class="btn btn-secondary btn-xs" onclick="closeAnalyticsModal(); switchCourse(${idx}); setLmsMode('player');">
            ${doneCount > 0 && pct < 100 ? 'Riprendi' : 'Apri'}
          </button>
        </div>
      `;
    }).join('');

    const reflectionEntries = Object.entries(savedReflections).filter(([, v]) => typeof v==='string' && v.trim().length > 0);

    body.innerHTML = `
      ${freeExploreMode ? '<p class="analytics-demo-note">Nota: sei in consultazione libera. I numeri qui sotto mostrano i tuoi <strong>progressi reali di studio</strong> salvati prima della visita dimostrativa.</p>' : ''}
      <div class="analytics-stats-grid">
        <div class="analytics-stat-card">
          <span class="analytics-stat-num">${completedCoursesCount}/${courses.length}</span>
          <span class="analytics-stat-label">Moduli conclusi</span>
        </div>
        <div class="analytics-stat-card">
          <span class="analytics-stat-num">${totalCompletedSteps}/${totalStepsAll}</span>
          <span class="analytics-stat-label">Passaggi completati</span>
        </div>
        <div class="analytics-stat-card">
          <span class="analytics-stat-num">${reflectionEntries.length}</span>
          <span class="analytics-stat-label">Riflessioni salvate</span>
        </div>
        <div class="analytics-stat-card">
          <span class="analytics-stat-num">${Array.isArray(xapiLog) ? xapiLog.length : 0}</span>
          <span class="analytics-stat-label">Eventi xAPI (simulati)</span>
        </div>
      </div>

      <div class="analytics-section-title">Avanzamento per modulo</div>
      <div class="analytics-courses-list">${perCourseHTML}</div>

      <div class="analytics-section-title">Diario delle riflessioni</div>
      ${reflectionEntries.length === 0
        ? '<p class="form-hint">Nessuna riflessione salvata finora.</p>'
        : reflectionEntries.map(([k, text]) => {
            const labels = resolveReflectionLabel(k);
            return `
              <div class="analytics-journal-item">
                <div class="analytics-journal-head">${escapeHtml(labels.courseTitle)} · ${escapeHtml(labels.stepTitle)}</div>
                <div>${escapeHtml(text)}</div>
              </div>
            `;
          }).join('')
      }

      <div class="analytics-section-title">Ultime interazioni (simulazione xAPI locale)</div>
      <p class="form-hint">Questi eventi sono salvati esclusivamente nel tuo browser per dimostrare la struttura xAPI. Nessun dato viene inviato a server esterni.</p>
      ${!Array.isArray(xapiLog) || xapiLog.length === 0
        ? '<p class="form-hint">Nessuna interazione registrata.</p>'
        : `<ul class="analytics-xapi-list">${xapiLog.slice(-6).reverse().map(stmt => `
            <li class="analytics-xapi-item">
              <span><strong>${escapeHtml(stmt.verb?.display?.['it-IT'] || '')}</strong> · ${escapeHtml(stmt.object?.definition?.name?.['it-IT'] || '')}</span>
              <span class="xapi-time">${new Date(stmt.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </li>
          `).join('')}</ul>`
      }
    `;

    if (modal.showModal) modal.showModal();
    else modal.setAttribute('open', '');
  };

  window.closeAnalyticsModal = function () {
    const modal = document.getElementById('analyticsModal');
    if (!modal) return;
    if (modal.close) modal.close();
    else modal.removeAttribute('open');
  };

})();
