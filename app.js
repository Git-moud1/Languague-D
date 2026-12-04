/* MUSÉE 2046 — page logic. All museum content comes from site/data.js
   (window.MUSEE_DATA), generated and validated by the D program `musee`. */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const DATA = window.MUSEE_DATA;
  if (!DATA || !Array.isArray(DATA.pictures) || !Array.isArray(DATA.chapters)) {
    // data.js is missing: say so instead of leaving the loader hanging
    $('loadError').textContent = 'Contenu introuvable : lancez « dub run -- build » pour générer site/data.js.';
    $('loadError').style.display = 'block';
    return;
  }

  const BADGES = {
    none: null,
    archive: { text: 'ARCHIVE RÉELLE', border: '#fff', color: '#fff' },
    future: { text: 'SOUVENIR DU FUTUR', border: '#ffc65c', color: '#ffd88a' }
  };
  const CHAPTERS = DATA.chapters;
  const PICTURES = DATA.pictures;
  const FIRST_YEAR = DATA.firstYear, SPAN = DATA.lastYear - DATA.firstYear;
  const N = PICTURES.length;

  const EASE_OUT = 'cubic-bezier(.16,1,.3,1)';
  const EASE_INOUT = 'cubic-bezier(.77,0,.18,1)';

  const wrap = i => ((i % N) + N) % N;
  const yearOf = i => PICTURES[i].year || FIRST_YEAR;
  const indexOfPicture = num => PICTURES.findIndex(p => p.number === num);
  const pad = n => String(n).padStart(2, '0');
  const reflow = node => node.offsetWidth;

  const el = {};
  ['stage', 'nav', 'word', 'head', 'label', 'labelT', 'badge', 'l1', 'l2', 'panelWrap', 'panel', 'pYear', 'pName', 'pText',
    'cards', 'next', 'thumb', 'cTextWrap', 'cTitle', 'cLine', 'year', 'ruler', 'dotWrap', 'hint', 'hintDot', 'loader', 'fill', 'loadError']
    .forEach(k => { el[k] = $(k); });

  const state = { shown: 0, candidate: 0, candidateSince: 0, chapter: PICTURES[0].chapter, yearShown: FIRST_YEAR, inputSeen: false };
  const timers = {};
  let engine = null, dotAnim = null;

  // Initial texts: chapter and picture of the opening position
  setHeadline(CHAPTERS[PICTURES[0].chapter]);
  fillPanel(0);
  fillNextCard(0);
  el.year.textContent = FIRST_YEAR;
  buildRuler();
  sizePanelSlot();
  window.addEventListener('resize', () => {
    cancelAnimationFrame(timers.resize);
    timers.resize = requestAnimationFrame(sizePanelSlot);
  });
  if (document.fonts) document.fonts.ready.then(sizePanelSlot);

  try {
    engine = window.MuseeZoom.create(el.stage, {
      pics: PICTURES.map(p => ({ num: p.number, water: p.water ? { top: p.water.top, hw: p.water.halfWidth, widen: p.water.widen } : null })),
      base: 'images/',
      maxSize: 4096,
      start: 0.1,
      onProgress: f => { el.fill.style.transform = `scaleX(${f})`; },
      onReady: reveal,
      onInput: hideHint,
      onFrame: frame
    });
  } catch (err) {
    console.error('Musée 2046: engine failed to start', err);
    el.loadError.style.display = 'block';
    return;
  }

  // Navigation links fly to a given picture
  document.querySelectorAll('[data-go]').forEach(a => {
    a.addEventListener('click', e => {
      e.preventDefault();
      engine.fly(indexOfPicture(Number(a.dataset.go)));
    });
  });
  el.next.addEventListener('click', () => engine.push(1.0));

  function buildRuler() {
    const frag = document.createDocumentFragment();
    for (let y = FIRST_YEAR; y <= FIRST_YEAR + SPAN; y += 2) {
      const pos = ((y - FIRST_YEAR) / SPAN * 100) + '%';
      const isDecade = (y - FIRST_YEAR) % 10 === 0;
      const tick = document.createElement('div');
      tick.className = 'tick';
      tick.style.bottom = pos;
      tick.style.width = isDecade ? '12px' : '6px';
      frag.appendChild(tick);
      if (isDecade) {
        const label = document.createElement('div');
        label.className = 'tick-label';
        label.style.bottom = pos;
        label.textContent = y;
        frag.appendChild(label);
      }
    }
    el.ruler.insertBefore(frag, el.dotWrap);
  }

  // Reserve room for the tallest picture text at the current width. The headline
  // sits on top of this block, so without it every picture change would push the
  // headline up or down and the texts would collide while animating.
  function sizePanelSlot() {
    const saved = [el.pYear.style.display, el.pYear.textContent, el.pName.textContent, el.pText.textContent];
    el.panelWrap.style.minHeight = '0px';
    let tallest = 0;
    PICTURES.forEach((p, i) => {
      fillPanel(i);
      tallest = Math.max(tallest, el.panel.offsetHeight);
    });
    [el.pYear.style.display, el.pYear.textContent, el.pName.textContent, el.pText.textContent] = saved;
    el.panelWrap.style.minHeight = tallest + 'px';
  }

  function reveal() {
    setTimeout(() => { el.loader.style.opacity = '0'; el.loader.style.pointerEvents = 'none'; }, 250);
    setTimeout(() => {
      el.loader.style.display = 'none';
      [['nav', .15], ['word', .15], ['head', .3], ['panelWrap', .4], ['cards', .5], ['ruler', .6]].forEach(([k, delay]) => {
        const node = el[k];
        node.style.transition = `opacity 1.1s ${EASE_OUT} ${delay}s, transform 1.1s ${EASE_OUT} ${delay}s`;
        node.style.opacity = '1';
        node.style.transform = k === 'word' ? 'translate(-50%,0)' : 'translateY(0)';
      });
      if (!state.inputSeen) { el.hint.style.transitionDelay = '.9s'; el.hint.style.opacity = '1'; }
      if (el.hintDot.animate) {
        dotAnim = el.hintDot.animate(
          [{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(9px)', opacity: 0 }],
          { duration: 1600, iterations: Infinity, easing: 'cubic-bezier(.5,0,.5,1)' }
        );
      }
    }, 1250);
  }

  function hideHint() {
    if (state.inputSeen) return;
    state.inputSeen = true;
    el.hint.style.transitionDelay = '0s';
    el.hint.style.opacity = '0';
    setTimeout(() => { if (dotAnim) dotAnim.cancel(); }, 900);
  }

  function frame(e) {
    const now = performance.now(), T = e.T, k = Math.floor(T), f = T - k;
    // The picture on screen is round(T); switch the texts only once it has
    // stayed the same for 150 ms, so scrolling back and forth never flickers.
    const current = wrap(Math.round(T));
    if (current !== state.candidate) { state.candidate = current; state.candidateSince = now; }
    if (state.candidate !== state.shown && now - state.candidateSince >= 150) { state.shown = state.candidate; showPicture(state.shown); }

    const y0 = yearOf(wrap(k)), y1 = yearOf(wrap(k + 1)), s = f * f * (3 - 2 * f), y = y0 + (y1 - y0) * s;
    const yi = Math.round(y);
    if (yi !== state.yearShown) { state.yearShown = yi; el.year.textContent = yi; }
    el.dotWrap.style.transform = `translateY(${-((y - FIRST_YEAR) / SPAN) * 100}%)`;
  }

  function fillPanel(i) {
    const p = PICTURES[i];
    if (p.year) {
      el.pYear.style.display = 'block';
      el.pYear.textContent = p.year;
      el.pYear.style.color = CHAPTERS[p.chapter].accent;
      el.pName.textContent = p.invention;
      el.pText.textContent = p.explanation;
    } else {
      el.pYear.style.display = 'none';
      el.pName.textContent = DATA.welcome.name;
      el.pText.textContent = DATA.welcome.text;
    }
  }

  function fillNextCard(i) {
    const next = PICTURES[wrap(i + 1)];
    el.cTitle.textContent = next.year ? next.invention : next.name;
    el.cLine.textContent = next.year ? `Salle ${pad(next.chapter)} · ${next.year}` : CHAPTERS[next.chapter].label.replace(/^\d+ · /, '');
    el.thumb.onload = () => { el.thumb.style.opacity = '1'; };
    el.thumb.src = `images/${pad(next.number)}-512.webp`;
    if (el.thumb.complete) el.thumb.style.opacity = '1';
  }

  function showPicture(i) {
    // Panel: fade out (0.3 s), swap, fade back in while rising 6 px
    el.panel.style.transition = 'opacity .3s, transform .3s';
    el.panel.style.opacity = '0';
    clearTimeout(timers.panel);
    timers.panel = setTimeout(() => {
      fillPanel(i);
      el.panel.style.transition = 'none';
      el.panel.style.transform = 'translateY(6px)';
      reflow(el.panel);
      el.panel.style.transition = `opacity .45s ${EASE_OUT}, transform .45s ${EASE_OUT}`;
      el.panel.style.opacity = '1';
      el.panel.style.transform = 'translateY(0)';
    }, 300);

    el.cTextWrap.style.opacity = '0';
    el.thumb.style.opacity = '0';
    clearTimeout(timers.card);
    timers.card = setTimeout(() => { fillNextCard(i); el.cTextWrap.style.opacity = '1'; }, 180);

    const chapter = PICTURES[i].chapter;
    if (chapter !== state.chapter) { state.chapter = chapter; changeChapter(CHAPTERS[chapter]); }
  }

  function setHeadline(chapter) {
    el.l1.textContent = chapter.headline[0];
    el.l2.textContent = chapter.headline[1];
    el.labelT.textContent = chapter.label;
    const badge = BADGES[chapter.badge];
    el.badge.style.display = badge ? 'inline-block' : 'none';
    if (badge) {
      el.badge.textContent = badge.text;
      el.badge.style.borderColor = badge.border;
      el.badge.style.color = badge.color;
    }
  }

  function changeChapter(chapter) {
    const A = el.l1, B = el.l2;
    // Outgoing lines also fade, so old and new headlines are never visible together
    A.style.transition = `transform .8s ${EASE_INOUT}, opacity .5s`;
    B.style.transition = `transform .8s ${EASE_INOUT} 60ms, opacity .5s 60ms`;
    A.style.transform = B.style.transform = 'translateY(-110%)';
    A.style.opacity = B.style.opacity = '0';
    el.label.style.opacity = '0';
    clearTimeout(timers.heading);
    timers.heading = setTimeout(() => {
      setHeadline(chapter);
      A.style.transition = B.style.transition = 'none';
      A.style.transform = B.style.transform = 'translateY(110%)';
      reflow(A);
      A.style.transition = `transform .8s ${EASE_INOUT}`;
      B.style.transition = `transform .8s ${EASE_INOUT} 60ms`;
      A.style.transform = B.style.transform = 'translateY(0)';
      A.style.opacity = B.style.opacity = '1';
      el.label.style.opacity = '1';
    }, 820);
  }
})();
