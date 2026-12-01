/*
 * Irreductible — Gestor de Luchas (versión completa)
 * Versión: todas las mejoras solicitadas
 * - localStorage para persistencia
 - Botón "Siguiente Ronda" manual
 - Historial de rondos
 - Control de volumen de campanas
 * Vanilla JS, sin dependencias, TV-friendly.
 */

// ---------------------------------------------------------------------------
// Configuración localStorage
// ---------------------------------------------------------------------------
const STORAGE_KEY = 'irreductible-config';

function storageGet(key, defaultValue) {
  try {
    const val = localStorage.getItem(key);
    return val ? JSON.parse(val) : defaultValue;
  } catch (e) {
    return defaultValue;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    // Ignorar errores de storage en modos privados/incógnito
  }
}

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------
const state = {
  simulFights: 0,
  participants: 0,
  fightTime: 0,     // segundos
  restTime: 0,      // segundos
  competitors: [],  // [{ id, name, fights }]
  currentRound: 0,
  currentFights: [], // [{ a, b }] de la ronda que se pelea ahora
  schedule: [],     // cola de rondas futuras (para mostrar en descanso)
  timer: {
    running: false,
    secondsLeft: 0,
    duration: 0,
    endTime: 0,
    phase: 'fight', // fight | rest
    intervalId: null,
    onEnd: null,
    paused: false,
    pauseStart: 0,
    startBellPending: false,
    tenSecondWarningPlayed: false,
  },
  // Historial
  roundHistory: storageGet('irreductible-history', []), // [{round, date, fights}]
  // Volumen
  volume: storageGet('irreductible-volume', 0.8),
};

// ---------------------------------------------------------------------------
// Referencias del DOM
// ---------------------------------------------------------------------------
const $ = (sel) => document.querySelector(sel);
const appMenu = $('#app-menu');
const configMenu = $('#config');
const configForm = $('#config-form');
const appMenuPanel = $('#app-menu-panel');
const historySidebar = $('.history-sidebar');
const simulFightsInput = $('#simul-fights');
const participantsInput = $('#participants');
const fightTimeInput = $('#fight-time');
const restTimeInput = $('#rest-time');
const volumeSlider = $('#volume-slider');
const competitorsList = $('#competitors-list');
const addCompetitorBtn = $('#add-competitor');
const playBtn = $('#btn-play');
const pauseBtn = $('#btn-pause');
const restartRoundBtn = $('#btn-restart-round');
const nextRoundBtn = $('#btn-next-round');

const roundTitle = $('#round-title');
const phaseBadge = $('#phase-badge');
const timerDisplay = $('#timer-display');
const currentTimeDisplay = $('#current-time');
const currentDateDisplay = $('#current-date');
const timerBox = $('#timer-box');
const boutsTitle = $('#bouts-title');
const boutsGrid = $('#bouts-grid');
const statusText = $('#status-text');
const stopBtn = $('#stop');
const historyList = $('#history-list');

appMenuPanel.append(configMenu, historySidebar);

// ---------------------------------------------------------------------------
// Web Audio API — campanas (con control de volumen)
// ---------------------------------------------------------------------------
// Audio (campana desde archivo MP3)
// ---------------------------------------------------------------------------
const bellAudio = new Audio('campana.mp3');
bellAudio.preload = 'auto';
const tenSecondAudio = new Audio('clap-clap.mp3');
tenSecondAudio.preload = 'auto';

function playBell(type = 'start') {
  // Usar el mismo archivo para start y end, se puede distinguir por volumen si se quiere
  bellAudio.volume = state.volume;
  bellAudio.currentTime = 0;
  bellAudio.play().catch(() => {
    // Silenciar error si el navegador bloquea el audio sin interacción del usuario
  });
}

function playTenSecondWarning() {
  tenSecondAudio.volume = state.volume;
  tenSecondAudio.currentTime = 0;
  tenSecondAudio.play().catch(() => {
    // Silenciar error si el navegador bloquea el audio sin interacción del usuario
  });
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
function fmtTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateCurrentTime() {
  const now = new Date();
  currentTimeDisplay.textContent = now.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  currentTimeDisplay.dateTime = now.toISOString();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  currentDateDisplay.textContent = `${day}/${month}/${String(year).slice(-2)}`;
  currentDateDisplay.dateTime = `${year}-${month}-${day}`;
  setTimeout(updateCurrentTime, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()));
}

function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

// ---------------------------------------------------------------------------
// Competidores
// ---------------------------------------------------------------------------
function buildCompetitors(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: i,
    name: String(i + 1),
    fights: 0,
  }));
}

function renderCompetitors() {
  competitorsList.innerHTML = '';
  state.competitors.forEach((c) => {
    const wrap = document.createElement('div');
    wrap.className = 'competitor-item';
    const label = document.createElement('label');
    label.textContent = `Competidor #${c.id + 1}`;
    label.style.fontSize = '0.85rem';
    label.style.color = 'var(--muted)';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = c.name;
    input.placeholder = `Competidor ${c.id + 1}`;
    input.addEventListener('input', (e) => {
      c.name = e.target.value.trim() || String(c.id + 1);
      // Guardar nombres en localStorage
      const names = state.competitors.map((c) => c.name);
      storageSet('irreductible-names', names);
    });
    wrap.appendChild(label);
    wrap.appendChild(input);
    competitorsList.appendChild(wrap);
  });
}

function setParticipantsCount(n) {
  const current = state.competitors.length;
  if (n === current) return;
  if (n > current) {
    state.competitors.push(...buildCompetitors(n).slice(current));
  } else {
    state.competitors.length = n;
  }
  renderCompetitors();
}

// ---------------------------------------------------------------------------
// Sorteo de una ronda (única, balanceada)
// ---------------------------------------------------------------------------
function drawOneRound() {
  const { simulFights, competitors } = state;
  const needed = simulFights * 2;

  // Ordenar por menos peleas, rompiendo empates al azar
  const ordered = [...competitors]
    .sort((a, b) => {
      if (a.fights !== b.fights) return a.fights - b.fights;
      return Math.random() - 0.5;
    })
    .slice(0, Math.min(needed, competitors.length));

  const fights = [];
  const pool = shuffle([...ordered]);
  for (let i = 0; i + 1 < pool.length; i += 2) {
    fights.push({ a: pool[i].id, b: pool[i + 1].id, scoreA: 0, scoreB: 0 });
  }

  // Incrementar contadores de quien peleó esta ronda
  const fought = new Set();
  fights.forEach((f) => {
    fought.add(f.a);
    fought.add(f.b);
  });
  competitors.forEach((c) => {
    if (fought.has(c.id)) c.fights += 1;
  });

  return fights;
}

// ---------------------------------------------------------------------------
// Agregar ronda al historial
// ---------------------------------------------------------------------------
function addRoundToHistory(roundNum, fights) {
  const entry = {
    round: roundNum,
    date: new Date().toLocaleString(),
    fights: fights.map(f => ({
      a: state.competitors.find(c => c.id === f.a)?.name || '?',
      b: state.competitors.find(c => c.id === f.b)?.name || '?',
      scoreA: f.scoreA ?? 0,
      scoreB: f.scoreB ?? 0,
    })),
  };
  // Mantener solo las últimas 10 rondas para no llenar storage
  state.roundHistory = [...state.roundHistory, entry].slice(-10);
  storageSet('irreductible-history', state.roundHistory);
  renderHistory();
}

// ---------------------------------------------------------------------------
// Temporizador (setInterval — confiable en TV)
// ---------------------------------------------------------------------------
function startTimer(duration, onEnd, paused = false) {
  if (state.timer.running) return;
  state.timer.running = true;
  state.timer.paused = paused;
  state.timer.duration = duration;
  state.timer.secondsLeft = duration;
  state.timer.endTime = performance.now() + duration * 1000;
  state.timer.pauseStart = paused ? performance.now() : 0;
  state.timer.onEnd = onEnd;
  state.timer.tenSecondWarningPlayed = false;
  updateTimerDisplay();
  updateControlButtons();
  tick();
}

function tick() {
  if (!state.timer.running) return;
  const now = performance.now();
  const remaining = state.timer.paused
    ? (state.timer.endTime - state.timer.pauseStart) / 1000
    : (state.timer.endTime - now) / 1000;
  if (
    !state.timer.paused &&
    state.timer.phase === 'fight' &&
    remaining <= 11 &&
    remaining > 0 &&
    !state.timer.tenSecondWarningPlayed
  ) {
    state.timer.tenSecondWarningPlayed = true;
    playTenSecondWarning();
  }
  if (remaining <= 0 && !state.timer.paused) {
    state.timer.secondsLeft = 0;
    updateTimerDisplay();
    state.timer.running = false;
    const cb = state.timer.onEnd;
    state.timer.onEnd = null;
    if (cb) cb();
    return;
  }
  state.timer.secondsLeft = Math.ceil(remaining);
  updateTimerDisplay();
  state.timer.intervalId = setTimeout(tick, 500);
}

function pauseTimer() {
  if (!state.timer.running || state.timer.paused) return;
  state.timer.paused = true;
  state.timer.pauseStart = performance.now();
}

function resumeTimer() {
  if (!state.timer.running || !state.timer.paused) return;
  const pausedFor = (performance.now() - state.timer.pauseStart) / 1000;
  state.timer.endTime += pausedFor * 1000;
  state.timer.paused = false;
  // restart tick to reflect current remaining
  if (state.timer.intervalId) {
    clearTimeout(state.timer.intervalId);
    state.timer.intervalId = null;
  }
  tick();
}

function stopTimer() {
  state.timer.running = false;
  state.timer.paused = false;
  if (state.timer.intervalId) {
    clearTimeout(state.timer.intervalId);
    state.timer.intervalId = null;
  }
  state.timer.onEnd = null;
}

function updateTimerDisplay() {
  timerDisplay.textContent = fmtTime(state.timer.secondsLeft);
  timerDisplay.className = 'timer-display ' + state.timer.phase;
  const bar = $('#timer-progress-fill');
  if (bar) {
    const total = state.timer.duration || 1;
    // Barra empieza vacía y se llena a medida que pasa el tiempo
    const pct = Math.max(0, Math.min(100, ((total - state.timer.secondsLeft) / total) * 100));
    bar.style.width = pct + '%';
  }
}

function updateControlButtons() {
  const idle = state.currentRound === 0;
  playBtn.disabled = state.timer.running && !state.timer.paused;
  playBtn.textContent = idle
    ? '▶ Iniciar'
    : state.timer.paused
      ? '▶ Reanudar'
      : '▶ En curso';
  pauseBtn.disabled = idle || !state.timer.running || state.timer.paused;
  restartRoundBtn.disabled = idle;
  nextRoundBtn.disabled = idle || state.timer.phase !== 'rest';
  stopBtn.disabled = idle;
}

// Habilitar el avance manual solo durante el descanso
function setNextRoundButton(visible) {
  nextRoundBtn.disabled = !visible;
}

// ---------------------------------------------------------------------------
// Flujo del torneo (automático + manual)
// ---------------------------------------------------------------------------
function beginFight({ paused = false } = {}) {
  if (!paused) playBell('start');
  state.timer.phase = 'fight';
  startTimer(state.fightTime, onFightEnds, paused);
  state.timer.startBellPending = paused;
  renderActive();
  statusText.textContent = paused
    ? 'Ronda pausada. Presioná Reanudar para comenzar.'
    : '¡Lucha en curso!';
}

function onFightEnds() {
  playBell('end');
  state.timer.phase = 'rest';
  updateTimerDisplay();
  renderActive();
  statusText.textContent = 'Descanso — se muestra la próxima ronda.';

  // Agregar ronda actual al historial
  addRoundToHistory(state.currentRound, state.currentFights);

  // Detener timer de descanso actual para permitir avance manual
  stopTimer();

  // Permitir avance manual durante el descanso y arrancar su contador
  setNextRoundButton(true);
  startTimer(state.restTime, onRestEndsAuto);
}

function onRestEndsAuto() {
  // Timer terminó solo → avanzar automáticamente
  advanceToNextRound();
  beginFight();
}

function onRestEndsManual() {
  // Usuario hizo clic en "Siguiente Ronda" → limpiar timer y avanzar
  stopTimer();
  advanceToNextRound();
  beginFight();
  setNextRoundButton(false);
}

function advanceToNextRound() {
  state.currentRound += 1;
  state.currentFights = state.schedule.shift();
  // Pre-cargar la siguiente ronda como vista previa del descanso
  state.schedule.push(drawOneRound());
  // Actualizar vista (mostrar parejas de la próxima ronda en descanso)
  renderActive();
}

// Iniciar el torneo
function startTournament() {
  if (!configForm.checkValidity()) {
    configForm.reportValidity();
    return;
  }
  if (state.competitors.length < 2) return;

  // Resetear contadores y empezar
  state.competitors.forEach((c) => (c.fights = 0));
  state.currentRound = 0;
  state.schedule = [];

  state.timer.running = false;
  state.timer.phase = 'fight';

  state.currentRound = 1;
  state.currentFights = drawOneRound();        // ronda 1
  state.schedule.push(drawOneRound());         // ronda 2 (vista previa)

  storageSet(STORAGE_KEY, {
    simulFights: state.simulFights,
    fightTime: state.fightTime,
    restTime: state.restTime,
    names: state.competitors.map(c => c.name),
  });
  configMenu.open = false;
  appMenu.open = false;
  beginFight();
}

function restartRound() {
  const wasPaused = state.timer.paused;
  stopTimer();
  state.currentFights = state.currentFights.map((fight) => ({
    ...fight,
    scoreA: 0,
    scoreB: 0,
  }));
  state.roundHistory = state.roundHistory.filter(
    (entry) => entry.round !== state.currentRound,
  );
  storageSet('irreductible-history', state.roundHistory);
  renderHistory();
  beginFight({ paused: wasPaused });
}

function stopTournament() {
  stopTimer();
  state.schedule = [];
  state.roundHistory = [];
  storageSet('irreductible-history', []);
  state.currentRound = 0;
  state.currentFights = [];
  state.timer.phase = 'fight';
  state.timer.duration = state.fightTime;
  state.timer.secondsLeft = state.fightTime;
  roundTitle.textContent = 'Listo para comenzar';
  phaseBadge.textContent = 'Listo';
  phaseBadge.className = 'phase-badge';
  boutsTitle.textContent = 'Luchas de esta ronda';
  boutsTitle.hidden = state.simulFights === 0;
  boutsGrid.innerHTML = '';
  statusText.textContent = 'Configurá los valores y comenzá el torneo.';
  configMenu.open = false;
  appMenu.open = false;
  updateTimerDisplay();
  updateControlButtons();
  renderHistory();
}

// ---------------------------------------------------------------------------
// Renderizado
// ---------------------------------------------------------------------------
function renderActive() {
  roundTitle.textContent = `Ronda ${state.currentRound}`;
  updateTimerDisplay();
  boutsTitle.hidden = state.simulFights === 0;

  // Clase de fase para color de barra de progreso
  timerBox.className = 'timer-box ' + state.timer.phase + '-phase';

  if (state.timer.phase === 'fight') {
    phaseBadge.textContent = 'Lucha';
    phaseBadge.className = 'phase-badge fight';
    boutsTitle.textContent = `Luchas — Ronda ${state.currentRound}`;
    renderBouts(state.currentFights);
    statusText.textContent = '¡Lucha en curso!';
    setNextRoundButton(false); // botón solo en descanso
  } else {
    phaseBadge.textContent = 'Descanso';
    phaseBadge.className = 'phase-badge rest';
    const nextFights = state.schedule[0] || [];
    boutsTitle.textContent = `Próxima Ronda — Ronda ${state.currentRound + 1}`;
    renderBouts(nextFights);
    statusText.textContent = 'Descanso — preparen la próxima ronda.';
    setNextRoundButton(true); // mostrar botón en descanso
  }
  updateControlButtons();
}

function renderBouts(fights) {
  boutsGrid.innerHTML = '';
  if (!fights || fights.length === 0) {
    boutsGrid.innerHTML = '<p class="notes">No hay luchas en esta ronda.</p>';
    return;
  }
  fights.forEach((f, idx) => {
    const card = document.createElement('div');
    card.className = 'bout-card';
    const a = state.competitors.find((c) => c.id === f.a);
    const b = state.competitors.find((c) => c.id === f.b);
    const heading = document.createElement('h4');
    heading.textContent = `Lucha ${idx + 1}`;
    card.append(
      heading,
      createFighterDisplay(f, 'a', a),
      Object.assign(document.createElement('div'), { className: 'vs', textContent: 'vs' }),
      createFighterDisplay(f, 'b', b),
    );
    boutsGrid.appendChild(card);
  });
}

function createFighterDisplay(fight, side, competitor) {
  const fighter = document.createElement('div');
  fighter.className = 'bout-fighter';

  const name = document.createElement('div');
  name.className = 'competitor-name';
  name.textContent = competitor.name;

  const scoreKey = side === 'a' ? 'scoreA' : 'scoreB';
  const scoreLegend = document.createElement('span');
  scoreLegend.className = 'score-legend';
  scoreLegend.textContent = 'Puntos';

  const scoreControls = document.createElement('div');
  scoreControls.className = 'score-controls';

  const score = document.createElement('span');
  score.className = 'fighter-score';
  score.textContent = String(fight[scoreKey] ?? 0);
  score.setAttribute('aria-label', `Puntos de ${competitor.name}: ${score.textContent}`);

  const decrement = document.createElement('button');
  decrement.type = 'button';
  decrement.className = 'score-button';
  decrement.textContent = '−';
  decrement.setAttribute('aria-label', `Quitar un punto a ${competitor.name}`);
  decrement.disabled = Number(score.textContent) === 0;

  const increment = document.createElement('button');
  increment.type = 'button';
  increment.className = 'score-button';
  increment.textContent = '+';
  increment.setAttribute('aria-label', `Agregar un punto a ${competitor.name}`);

  const changeScore = (amount) => {
    const nextScore = Math.max(0, (fight[scoreKey] ?? 0) + amount);
    fight[scoreKey] = nextScore;
    score.textContent = String(nextScore);
    score.setAttribute('aria-label', `Puntos de ${competitor.name}: ${nextScore}`);
    decrement.disabled = nextScore === 0;
  };

  decrement.addEventListener('click', () => changeScore(-1));
  increment.addEventListener('click', () => changeScore(1));
  scoreControls.append(decrement, score, increment);
  fighter.append(name, scoreLegend, scoreControls);
  return fighter;
}

function renderHistory() {
  if (!historyList) return;
  if (!state.roundHistory || state.roundHistory.length === 0) {
    historyList.innerHTML = '<p class="notes">Aún no hay rondas jugadas.</p>';
    return;
  }
  // Mostrar la más reciente arriba
  const entries = [...state.roundHistory].reverse();
  historyList.innerHTML = entries.map((entry) => `
    <div class="history-entry">
      <strong>Ronda ${entry.round}</strong>
      <div class="history-date">${entry.date}</div>
      <div class="history-fights">
        ${entry.fights.map((f) => {
          const hasScores = Number.isFinite(f.scoreA) && Number.isFinite(f.scoreB);
          if (!hasScores) return `${escapeHtml(f.a)} vs ${escapeHtml(f.b)}`;
          return `${escapeHtml(f.a)} <strong class="history-score">${f.scoreA}</strong> vs ${escapeHtml(f.b)} <strong class="history-score">${f.scoreB}</strong>`;
        }).join('<br>')}
      </div>
    </div>
  `).join('');
}

// ---------------------------------------------------------------------------
// Wiring de eventos
// ---------------------------------------------------------------------------
document.querySelectorAll('.number-control').forEach((control) => {
  const input = control.querySelector('input[type="number"]');

  control.querySelectorAll('.number-step-button').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.direction === 'up') {
        input.stepUp();
      } else {
        input.stepDown();
      }

      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
});

simulFightsInput.addEventListener('input', () => {
  state.simulFights = Math.max(0, parseInt(simulFightsInput.value, 10) || 0);
  boutsTitle.hidden = state.simulFights === 0;
});

participantsInput.addEventListener('input', () => {
  const n = Math.max(1, parseInt(participantsInput.value, 10) || 1);
  state.participants = n;
  setParticipantsCount(n);
});

fightTimeInput.addEventListener('input', () => {
  state.fightTime = Math.max(0.5, parseFloat(fightTimeInput.value) || 0.5) * 60;
});

restTimeInput.addEventListener('input', () => {
  state.restTime = Math.max(0.5, parseFloat(restTimeInput.value) || 0.5) * 60;
});

addCompetitorBtn.addEventListener('click', () => {
  const n = state.competitors.length + 1;
  state.participants = n;
  participantsInput.value = n;
  setParticipantsCount(n);
});

// Volumen
const volumeValue = $('#volume-value');
volumeSlider.addEventListener('input', (e) => {
  state.volume = parseFloat(e.target.value) || 0.5;
  storageSet('irreductible-volume', state.volume);
  if (volumeValue) volumeValue.textContent = state.volume.toFixed(1);
});

// Iniciar o reanudar
playBtn.addEventListener('click', () => {
  if (state.timer.running && state.timer.paused) {
    const shouldPlayStartBell = state.timer.startBellPending;
    state.timer.startBellPending = false;
    resumeTimer();
    if (shouldPlayStartBell) playBell('start');
    statusText.textContent = state.timer.phase === 'fight'
      ? '¡Lucha en curso!'
      : 'Descanso — preparen la próxima ronda.';
    updateControlButtons();
  } else if (state.currentRound === 0) {
    startTournament();
  }
});

// Stop
stopBtn.addEventListener('click', stopTournament);

// Reiniciar los puntajes y el tiempo de la ronda actual
restartRoundBtn.addEventListener('click', restartRound);

// Botón "Siguiente Ronda" durante el descanso
nextRoundBtn.addEventListener('click', onRestEndsManual);

// Pausar
pauseBtn.addEventListener('click', () => {
  if (state.timer.running && !state.timer.paused) {
    pauseTimer();
    statusText.textContent = state.timer.phase === 'fight'
      ? 'Ronda pausada. Presioná Reanudar para continuar.'
      : 'Descanso pausado.';
    updateControlButtons();
  }
});

// ---------------------------------------------------------------------------
// Inicialización
// ---------------------------------------------------------------------------
function init() {
  // Cargar valores por defecto o los guardados
  simulFightsInput.value = storageGet('irreductible-simulFights', 0);
  participantsInput.value = storageGet('irreductible-participants', 6);
  fightTimeInput.value = storageGet('irreductible-fightTime', 300) / 60;
  restTimeInput.value = storageGet('irreductible-restTime', 60) / 60;
  volumeSlider.value = storageGet('irreductible-volume', 0.8);

  // Aplicar valores cargados
  state.simulFights = Math.max(0, parseInt(simulFightsInput.value, 10) || 0);
  state.participants = parseInt(participantsInput.value, 10) || 6;
  const fightMinutes = Math.max(0.5, parseFloat(fightTimeInput.value) || 5);
  const restMinutes = Math.max(0.5, parseFloat(restTimeInput.value) || 1);
  fightTimeInput.value = fightMinutes;
  restTimeInput.value = restMinutes;
  state.fightTime = fightMinutes * 60;
  state.restTime = restMinutes * 60;
  state.volume = parseFloat(volumeSlider.value) || 0.8;
  const volumeValue = $('#volume-value');
  if (volumeValue) volumeValue.textContent = state.volume.toFixed(1);

  setParticipantsCount(state.participants);

  // Si vienen nombres guardados, ya los aplicé al empezar el torneo
  // Pero cargarlos ahora en los inputs de competidor
  const savedNames = storageGet('irreductible-names', []);
  if (savedNames.length === state.competitors.length) {
    state.competitors.forEach((c, i) => {
      c.name = savedNames[i] || String(c.id + 1);
    });
    renderCompetitors();
  }

  roundTitle.textContent = 'Listo para comenzar';
  phaseBadge.textContent = 'Listo';
  boutsGrid.innerHTML = '';
  boutsTitle.hidden = state.simulFights === 0;
  statusText.textContent = 'Configurá los valores y comenzá el torneo.';
  state.timer.duration = state.fightTime;
  state.timer.secondsLeft = state.fightTime;
  updateCurrentTime();
  updateTimerDisplay();
  updateControlButtons();
}

init();