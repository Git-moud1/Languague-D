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

  // [label, line1, line2, accent colour, badge kind: 0 none, 1 real archive, 2 future memory]
  const BADGE_KIND = { none: 0, archive: 1, future: 2 };
  const CHAPTERS = DATA.chapters.map(c => [c.label, c.headline[0], c.headline[1], c.accent, BADGE_KIND[c.badge]]);

  // [image number, room name, chapter, year, invention, text]
  const ROOMS = DATA.pictures.map(p => p.year
    ? [p.number, p.name, p.chapter, p.year, p.invention, p.explanation]
    : [p.number, p.name, p.chapter]);

  // Animated water areas per image (shader uniforms)
  const WATER = {};
  DATA.pictures.forEach(p => { if (p.water) WATER[p.number] = { top: p.water.top, hw: p.water.halfWidth, widen: p.water.widen }; });

  const FIRST_YEAR = DATA.firstYear, SPAN = DATA.lastYear - DATA.firstYear;
  const N = ROOMS.length;
  const WELCOME_NAME = DATA.welcome.name;
  const WELCOME_TEXT = DATA.welcome.text;
  const EASE_OUT = 'cubic-bezier(.16,1,.3,1)';
  const EASE_INOUT = 'cubic-bezier(.77,0,.18,1)';

  const wrap = i => ((i % N) + N) % N;
  const yearOf = i => ROOMS[i][3] || FIRST_YEAR;
  const indexOfImage = num => ROOMS.findIndex(r => r[0] === num);
  const pad = n => String(n).padStart(2, '0');
  const reflow = el => el.offsetWidth;
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const PANEL_TRAVEL = 160; // px the discovery text travels between two rooms

  const el = {};
  ['stage', 'nav', 'word', 'head', 'label', 'labelT', 'badge', 'l1', 'l2', 'panelWrap', 'panel', 'pYear', 'pName', 'pText',
    'cards', 'next', 'thumb', 'cTextWrap', 'cTitle', 'cLine', 'year', 'ruler', 'dotWrap', 'hint', 'hintDot', 'loader', 'fill', 'loadError']
    .forEach(k => { el[k] = $(k); });

  const state = { panelRoom: 0, shown: 0, candidate: 0, candidateSince: 0, chapter: 0, yearShown: FIRST_YEAR, inputSeen: false };
  const timers = {};
  let engine = null, dotAnim = null;

  // Initial texts: first chapter and first room
  setHeadline(CHAPTERS[0]);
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
      pics: ROOMS.map(r => ({ num: r[0], water: WATER[r[0]] })),
      base: 'images/',
      // 512, 1024 and 2048 renders are shipped (images/NN-SIZE.webp)
      maxSize: 2048,
      // Every image's centre is exactly the next room, including the last room,
      // which holds the first one: the zoom runs seamlessly around the whole loop.
      chained: true,
      seamAfter: -1,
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

  // Navigation links fly to a given room
  document.querySelectorAll('[data-go]').forEach(a => {
    a.addEventListener('click', e => {
      e.preventDefault();
      engine.fly(indexOfImage(Number(a.dataset.go)));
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

  // Reserve room for the tallest room text at the current width. The heading
  // sits on top of this block, so without it every room change would push the
  // heading up or down and the texts would collide while animating.
  function sizePanelSlot() {
    const saved = [el.pYear.style.display, el.pYear.textContent, el.pName.textContent, el.pText.textContent];
    el.panelWrap.style.minHeight = '0px';
    let tallest = 0;
    ROOMS.forEach(room => {
      el.pYear.style.display = room[3] ? 'block' : 'none';
      el.pYear.textContent = room[3] || '';
      el.pName.textContent = room[3] ? room[4] : WELCOME_NAME;
      el.pText.textContent = room[3] ? room[5] : WELCOME_TEXT;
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
    // Only switch the text once the camera has settled on a room for 150 ms
    const current = wrap(Math.round(T));
    if (current !== state.candidate) { state.candidate = current; state.candidateSince = now; }
    if (state.candidate !== state.shown && now - state.candidateSince >= 150) { state.shown = state.candidate; showRoom(state.shown); }

    // The discovery text follows the scroll: it rises from below into place as
    // a room arrives, then keeps rising and fades out as the visit moves on.
    if (current !== state.panelRoom) { state.panelRoom = current; fillPanel(current); }
    const d = T - Math.round(T);                      // -0.5 (arriving) .. 0 (in the room) .. 0.5 (leaving)
    const fade = 1 - smooth(0.12, 0.42, Math.abs(d));
    el.panel.style.opacity = fade.toFixed(3);
    el.panel.style.transform = `translateY(${(-d * PANEL_TRAVEL).toFixed(1)}px)`;

    const y0 = yearOf(wrap(k)), y1 = yearOf(wrap(k + 1)), s = f * f * (3 - 2 * f), y = y0 + (y1 - y0) * s;
    const yi = Math.round(y);
    if (yi !== state.yearShown) { state.yearShown = yi; el.year.textContent = yi; }
    el.dotWrap.style.transform = `translateY(${-((y - FIRST_YEAR) / SPAN) * 100}%)`;
  }

  function fillPanel(i) {
    const room = ROOMS[i], chapter = CHAPTERS[room[2]];
    if (room[3]) {
      el.pYear.style.display = 'block';
      el.pYear.textContent = room[3];
      el.pYear.style.color = chapter[3];
      el.pName.textContent = room[4];
      el.pText.textContent = room[5];
    } else {
      el.pYear.style.display = 'none';
      el.pName.textContent = WELCOME_NAME;
      el.pText.textContent = WELCOME_TEXT;
    }
  }

  function fillNextCard(i) {
    const next = ROOMS[wrap(i + 1)];
    el.cTitle.textContent = next[3] ? next[4] : next[1];
    el.cLine.textContent = next[3] ? `Salle ${pad(next[2])} · ${next[3]}` : CHAPTERS[next[2]][0].replace(/^\d+ · /, '');
    el.thumb.onload = () => { el.thumb.style.opacity = '1'; };
    el.thumb.src = `images/${pad(next[0])}-512.webp`;
    if (el.thumb.complete) el.thumb.style.opacity = '1';
  }

  function showRoom(i) {
    const room = ROOMS[i], chapter = CHAPTERS[room[2]];

    el.cTextWrap.style.opacity = '0';
    el.thumb.style.opacity = '0';
    clearTimeout(timers.card);
    timers.card = setTimeout(() => { fillNextCard(i); el.cTextWrap.style.opacity = '1'; }, 180);

    if (room[2] !== state.chapter) { state.chapter = room[2]; changeChapter(chapter); }
  }

  function setHeadline(chapter) {
    el.l1.textContent = chapter[1];
    el.l2.textContent = chapter[2];
    el.labelT.textContent = chapter[0];
    const badge = el.badge;
    if (chapter[4] === 0) {
      badge.style.display = 'none';
    } else if (chapter[4] === 1) {
      badge.style.display = 'inline-block'; badge.textContent = 'ARCHIVE RÉELLE';
      badge.style.borderColor = '#fff'; badge.style.color = '#fff';
    } else {
      badge.style.display = 'inline-block'; badge.textContent = 'SOUVENIR DU FUTUR';
      badge.style.borderColor = '#ffc65c'; badge.style.color = '#ffd88a';
    }
  }

  function changeChapter(chapter) {
    const A = el.l1, B = el.l2;
    // Outgoing lines also fade, so old and new titles are never visible together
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
