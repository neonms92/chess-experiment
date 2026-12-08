import { CONFIG, PLAYER_ORDER } from './config.js';
import {
  newGame, legalPlayerMoves, playerMove, passTurn, runEnemyTurn, previewEnemyMoves,
  currentPlayer, playerPiece, canPass, isDropping, defenseLinks, coloredThreats, isProtected, buildGrid, attackedSquares, isArmy, isColored,
  spawnRate, averageSpawnValue, cloneGame, sqName,
} from './engine.js';

const GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
const VS15 = '︎'; // ask for text (not emoji) presentation
const DUST_COLORS = {
  white: ['#fbf8ef', '#e2ddcf', '#cfc8b6'],
  black: ['#111', '#2b2b2b', '#444'],
  red: ['#d63a2f', '#a82a21', '#f0675d'],
  blue: ['#2f6fd6', '#1f4fa0', '#6b9bec'],
  yellow: ['#e8c21c', '#b8960f', '#f5da5c'],
  green: ['#2fa84f', '#1f7a38', '#64cf82'],
};
const SVGNS = 'http://www.w3.org/2000/svg';
const A = CONFIG.animation;

const $ = (id) => document.getElementById(id);
const boardEl = $('board');
const piecesEl = $('pieces');
const dustEl = $('dust');
const arrowsEl = $('arrows');
const fxEl = $('fx');

let game;
let undoStack = [];
let busy = false;
let enemyAnimating = false;
let lastEnemySquares = new Set();
const pieceEls = new Map(); // piece id -> element
const dustEls = new Map(); // dust seed -> <g>

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function seedFromUrl() {
  const s = new URLSearchParams(location.search).get('seed');
  return s !== null && s !== '' && !isNaN(+s) ? (+s | 0) : undefined;
}

function start(seed) {
  game = newGame(seed);
  undoStack = [];
  busy = false;
  lastEnemySquares = new Set();
  for (const el of pieceEls.values()) el.remove();
  pieceEls.clear();
  for (const el of dustEls.values()) el.remove();
  dustEls.clear();
  $('seed').value = game.seed;
  const url = new URL(location.href);
  url.searchParams.set('seed', game.seed);
  history.replaceState(null, '', url);
  render();
}

// ---------- board squares (static) ----------
const squares = [];
for (let row = 0; row < 8; row++) {
  for (let x = 0; x < 8; x++) {
    const y = 7 - row;
    const el = document.createElement('div');
    el.className = 'sq ' + ((x + y) % 2 === 0 ? 'dark' : 'light');
    if (y === 0) el.insertAdjacentHTML('beforeend', `<span class="coord file">${'abcdefgh'[x]}</span>`);
    if (x === 0) el.insertAdjacentHTML('beforeend', `<span class="coord rank">${y + 1}</span>`);
    el.addEventListener('click', () => onSquare(x, y));
    squares.push(el);
    boardEl.appendChild(el);
  }
}
const sqEl = (x, y) => squares[(7 - y) * 8 + x];

// ---------- piece elements ----------
function place(el, x, y) {
  el.style.left = `${x * 12.5}%`;
  el.style.top = `${(7 - y) * 12.5}%`;
}

function setGlyph(el, p) {
  const cls = isColored(p.side) ? `colored ${p.side}` : p.side;
  el.innerHTML = `<span class="piece ${cls}" title="${p.side} ${p.type}">${GLYPH[p.type]}${VS15}</span>`;
  el.dataset.type = p.type;
  el.dataset.side = p.side;
}

function pieceEl(p) {
  let el = pieceEls.get(p.id);
  if (!el) {
    el = document.createElement('div');
    el.className = 'pc';
    piecesEl.appendChild(el);
    pieceEls.set(p.id, el);
    place(el, p.x, p.y);
  }
  if (el.dataset.type !== p.type || el.dataset.side !== p.side) setGlyph(el, p);
  return el;
}

function dropPiece(id) {
  const el = pieceEls.get(id);
  if (el) { el.remove(); pieceEls.delete(id); }
}

// ---------- dust ----------
function dustParticles(mark) {
  let s = mark.seed >>> 0;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const cx = mark.x + 0.5, cy = 7 - mark.y + 0.5;
  const colors = DUST_COLORS[mark.side] || DUST_COLORS.white;
  const out = [];
  for (let i = 0; i < A.dustParticles; i++) {
    const ang = rnd() * Math.PI * 2, r = 0.08 + rnd() * 0.4;
    out.push({
      x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r * 0.9,
      r: 0.018 + rnd() * 0.035, color: colors[Math.floor(rnd() * colors.length)], o: 0.55 + rnd() * 0.4,
      fx: cx, fy: cy,
    });
  }
  return out;
}

function dustGroup(mark, animate) {
  const g = document.createElementNS(SVGNS, 'g');
  for (const pt of dustParticles(mark)) {
    const c = document.createElementNS(SVGNS, 'circle');
    c.setAttribute('cx', pt.x); c.setAttribute('cy', pt.y); c.setAttribute('r', pt.r);
    c.setAttribute('fill', pt.color); c.setAttribute('opacity', pt.o);
    if (mark.side === 'white') { c.setAttribute('stroke', 'rgba(0,0,0,0.35)'); c.setAttribute('stroke-width', '0.006'); }
    g.appendChild(c);
    if (animate) {
      const dx = pt.fx - pt.x, dy = pt.fy - pt.y;
      c.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(1.6)`, opacity: 1 },
        { transform: 'translate(0px, 0px) scale(1)', opacity: pt.o },
      ], { duration: 450 + Math.random() * 250, easing: 'cubic-bezier(.2,.8,.3,1)' });
    }
  }
  dustEl.appendChild(g);
  dustEls.set(mark.seed, g);
}

function burst(captured) {
  dropPiece(captured.id);
  const mark = { x: captured.x, y: captured.y, side: captured.side, seed: captured.id * 7919 };
  if (!dustEls.has(mark.seed)) dustGroup(mark, true);
}

function syncDust() {
  const keep = new Set(game.dust.map((d) => d.seed));
  for (const [seed, g] of dustEls) if (!keep.has(seed)) { g.remove(); dustEls.delete(seed); }
  for (const d of game.dust) if (!dustEls.has(d.seed)) dustGroup(d, false);
}

// ---------- floating drop-in pawn ----------
let floaterEl = null;
function removeFloater() { if (floaterEl) { floaterEl.remove(); floaterEl = null; } }
function showFloater(side) {
  if (floaterEl && floaterEl.dataset.side === side) return;
  removeFloater();
  floaterEl = document.createElement('div');
  floaterEl.className = 'floater';
  floaterEl.dataset.side = side;
  floaterEl.innerHTML = `<span class="piece colored ${side}">${GLYPH.P}${VS15}</span>`;
  piecesEl.appendChild(floaterEl);
}

// ---------- animation ----------
function glide(el, from, to, ms, strobe) {
  const dx = (to.x - from.x) * 100, dy = -(to.y - from.y) * 100;
  place(el, from.x, from.y);
  el.style.zIndex = 5;
  const glyph = el.firstElementChild;
  const flash = strobe && glyph.animate(
    [{ opacity: 1, filter: 'brightness(1)' }, { opacity: 0.15, filter: 'brightness(2.5)' }, { opacity: 1, filter: 'brightness(1)' }],
    { duration: 90, iterations: Infinity });
  const anim = el.animate([{ transform: 'translate(0, 0)' }, { transform: `translate(${dx}%, ${dy}%)` }],
    { duration: ms, easing: 'ease-in-out' });
  return anim.finished.then(() => {
    if (flash) flash.cancel();
    place(el, to.x, to.y);
    el.style.zIndex = '';
  });
}

function popIn(el) {
  return el.animate([{ transform: 'scale(0.2)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
    { duration: 300, easing: 'ease-out' }).finished;
}

// Play engine events one at a time. Spawns that come together appear together.
async function playEvents(events, moveMs) {
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.t === 'move') {
      const el = pieceEls.get(e.id);
      if (!el) continue;
      const strobe = e.captured && isColored(e.captured.side);
      await glide(el, e.from, e.to, moveMs, strobe);
      if (e.captured) burst(e.captured);
    } else if (e.t === 'promote') {
      const el = pieceEls.get(e.id);
      if (el) { setGlyph(el, e); await popIn(el); }
    } else if (e.t === 'wipe') {
      for (const p of e.pieces) burst(p);
      await sleep(700);
    } else if (e.t === 'vanish') {
      dropPiece(e.id);
    } else if (e.t === 'drop') {
      const from = floaterEl && floaterEl.getBoundingClientRect();
      removeFloater();
      const el = pieceEl(e.piece);
      const to = el.getBoundingClientRect();
      const dx = from ? from.left - to.left : 0;
      await el.animate([
        { transform: `translate(${dx}px, -45%)`, offset: 0 },
        { transform: 'translate(0, -45%)', offset: 0.35 },
        { transform: 'translate(0, 6%)', offset: 0.8 },
        { transform: 'translate(0, 0)', offset: 1 },
      ], { duration: A.moveMs * 1.2, easing: 'ease-in' }).finished;
    } else if (e.t === 'spawn') {
      const group = [e];
      while (events[i + 1] && events[i + 1].t === 'spawn') group.push(events[++i]);
      await Promise.all(group.map((s) => popIn(pieceEl(s.piece))));
    }
  }
}

// ---------- input ----------
async function onSquare(x, y) {
  if (busy || game.over || game.awaitingEnemy) return;
  // A boxed-in player can tap their own piece to pass.
  const me = playerPiece(game, currentPlayer(game));
  if (me && me.x === x && me.y === y && !legalPlayerMoves(game).length && canPass(game)) {
    undoStack.push(cloneGame(game));
    passTurn(game);
    await afterPlayerAction();
    return;
  }
  if (!legalPlayerMoves(game).some((m) => m.x === x && m.y === y)) return;
  undoStack.push(cloneGame(game));
  playerMove(game, x, y);
  await afterPlayerAction();
}

async function afterPlayerAction() {
  busy = true;
  render({ piecesToo: false });
  await playEvents(game.events, A.moveMs);
  render();
  if (game.awaitingEnemy) {
    runEnemyTurn(game);
    undoStack = [];
    const moves = game.events.filter((e) => e.t === 'move').length;
    const per = Math.min(A.moveMs, moves ? A.enemyTurnMaxMs / moves : A.moveMs);
    enemyAnimating = true;
    render({ piecesToo: false, hideArrows: true });
    await playEvents(game.events, per);
    enemyAnimating = false;
    lastEnemySquares = new Set(game.events.filter((e) => e.t === 'move')
      .flatMap((e) => [e.from.x + ',' + e.from.y, e.to.x + ',' + e.to.y]));
  }
  busy = false;
  render();
}

async function undo() {
  if (busy || !undoStack.length) return;
  busy = true;
  const prev = undoStack.pop();
  const before = new Map(game.pieces.map((p) => [p.id, p]));
  const anims = [];
  for (const p of prev.pieces) {
    const cur = before.get(p.id);
    if (cur && (cur.x !== p.x || cur.y !== p.y)) anims.push(glide(pieceEl(cur), cur, p, A.moveMs, false));
    else if (cur && cur.type !== p.type) setGlyph(pieceEl(cur), p);
  }
  game = prev;
  syncDust();
  for (const p of prev.pieces) if (!before.has(p.id)) anims.push(popIn(pieceEl(p)));
  await Promise.all(anims);
  busy = false;
  render();
}

$('pass').addEventListener('click', async () => {
  if (busy || !canPass(game)) return;
  undoStack.push(cloneGame(game));
  passTurn(game);
  await afterPlayerAction();
});
$('undo').addEventListener('click', undo);
$('newgame').addEventListener('click', () => { if (!busy) start(); });
$('restart-seed').addEventListener('click', () => { if (!busy) start(+$('seed').value | 0); });
$('intent').addEventListener('change', () => render());
$('threats').addEventListener('change', () => render());
$('defense').addEventListener('change', () => render());

// ---------- render ----------
function render({ piecesToo = true, hideArrows = false } = {}) {
  const moves = legalPlayerMoves(game);
  const me = playerPiece(game, currentPlayer(game));
  const grid = buildGrid(game.pieces);
  const idle = !busy && !game.over && !game.awaitingEnemy;

  const threatened = new Set();
  if ($('threats').checked) {
    for (const p of game.pieces) if (isArmy(p.side)) for (const s of attackedSquares(p, grid)) threatened.add(s.x + ',' + s.y);
  }

  const threats = busy ? new Map() : coloredThreats(game);
  const threatAt = new Map([...threats.values()].map((t) => [t.piece.x + ',' + t.piece.y, t]));
  const losing = game.pieces.find((p) => CONFIG.losingPieces.includes(p.side));

  for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) {
    const el = sqEl(x, y);
    const th = threatAt.get(x + ',' + y);
    el.classList.toggle('check', !!(th && losing && th.piece.id === losing.id));
    const mv = idle && moves.find((m) => m.x === x && m.y === y);
    el.classList.toggle('target', !!mv);
    el.classList.toggle('capture', !!(mv && mv.capture));
    el.classList.toggle('active-piece', !!(idle && me && me.x === x && me.y === y));
    el.classList.toggle('threat', threatened.has(x + ',' + y));
    el.classList.toggle('lastmove', lastEnemySquares.has(x + ',' + y));
  }

  if (piecesToo) {
    const live = new Set(game.pieces.map((p) => p.id));
    for (const id of [...pieceEls.keys()]) if (!live.has(id)) dropPiece(id);
    for (const p of game.pieces) place(pieceEl(p), p.x, p.y);
    syncDust();
  }

  // Threat/defense effects only show for players who have already moved this round,
  // or for the current player when they're boxed in and can only pass.
  const showFx = (p) => {
    const idx = PLAYER_ORDER.indexOf(p.side);
    if (idx < game.turnIdx) return true;
    return idx === game.turnIdx && !moves.length && canPass(game);
  };

  // Panic lines for colored pieces that can be taken; a sweat drop for guarded ones under threat.
  fxEl.innerHTML = '';
  const links = idle ? defenseLinks(game) : [];
  if (idle) {
    // Threatened pieces that a guard keeps safe sweat; ones that can really be taken panic.
    // danger = some attacker would really take it (a pawn ignores guards, or nobody guards it).
    const guarded = new Set([...threats.values()].filter((th) => showFx(th.piece) && !th.danger).map((th) => th.piece));
    for (const th of threats.values()) {
      if (!showFx(th.piece)) continue;
      if (guarded.has(th.piece)) continue;
      const cx = th.piece.x + 0.5, cy = 7 - th.piece.y + 0.5;
      const g = document.createElementNS(SVGNS, 'g');
      g.setAttribute('class', 'panic');
      // Top fifth of a circle around the piece: 72 degrees centred straight up.
      for (let i = 0; i < 5; i++) {
        const ang = (-126 + i * 18) * Math.PI / 180;
        const line = document.createElementNS(SVGNS, 'line');
        line.setAttribute('x1', cx + Math.cos(ang) * 0.44); line.setAttribute('y1', cy + Math.sin(ang) * 0.44);
        line.setAttribute('x2', cx + Math.cos(ang) * 0.64); line.setAttribute('y2', cy + Math.sin(ang) * 0.64);
        line.style.animationDelay = `${(i % 2) * 0.12 + i * 0.03}s`;
        g.appendChild(line);
      }
      fxEl.appendChild(g);
    }
    for (const t of guarded) {
      const x = t.x + 0.8, y = 7 - t.y + 0.08, w = 0.13, h = 0.3;
      const g = document.createElementNS(SVGNS, 'g');
      g.setAttribute('class', 'sweat');
      g.innerHTML = `<path d="M${x},${y} C${x + w},${y + h * 0.55} ${x + w},${y + h} ${x},${y + h} C${x - w},${y + h} ${x - w},${y + h * 0.55} ${x},${y} Z" fill="#8fd3ff" stroke="#1f5f94" stroke-width="0.02"/>` +
        `<ellipse cx="${x - 0.035}" cy="${y + h * 0.68}" rx="0.022" ry="0.045" fill="#fff" opacity="0.9"/>`;
      fxEl.appendChild(g);
    }
  }

  arrowsEl.innerHTML = '';
  // Defense lines: from each defender to the threatened teammate it protects, in the defender's color.
  if (idle && $('defense').checked) {
    for (const { defender: d, target: t } of links.filter((l) => showFx(l.target))) {
      const x1 = d.x + 0.5, y1 = 7 - d.y + 0.5, x2 = t.x + 0.5, y2 = 7 - t.y + 0.5;
      const len = Math.hypot(x2 - x1, y2 - y1), k = 0.28 / len;
      const line = document.createElementNS(SVGNS, 'line');
      line.setAttribute('x1', x1 + (x2 - x1) * k); line.setAttribute('y1', y1 + (y2 - y1) * k);
      line.setAttribute('x2', x2 - (x2 - x1) * k); line.setAttribute('y2', y2 - (y2 - y1) * k);
      line.setAttribute('class', `defense ${d.side}`);
      arrowsEl.appendChild(line);
    }
  }

  // Enemy intent arrows: the moves white and then black would make if the board stayed as it is now.
  if ($('intent').checked && idle && !hideArrows) {
    for (const m of previewEnemyMoves(game)) {
      const x1 = m.from.x + 0.5, y1 = 7 - m.from.y + 0.5, x2 = m.to.x + 0.5, y2 = 7 - m.to.y + 0.5;
      const len = Math.hypot(x2 - x1, y2 - y1), k = (len - 0.3) / len;
      const line = document.createElementNS(SVGNS, 'line');
      line.setAttribute('x1', x1); line.setAttribute('y1', y1);
      line.setAttribute('x2', x1 + (x2 - x1) * k); line.setAttribute('y2', y1 + (y2 - y1) * k);
      line.setAttribute('class', `${m.side}${m.captured ? ' capture' : ''}`);
      line.setAttribute('marker-end', `url(#head-${m.side})`);
      arrowsEl.appendChild(line);
    }
  }

  const cur = currentPlayer(game);
  const dropping = idle && cur !== undefined && isDropping(game, cur);
  if (dropping) showFloater(cur); else if (!busy) removeFloater();
  const turnEl = $('turn');
  turnEl.className = 'turn ' + (game.over || game.awaitingEnemy || enemyAnimating || cur === undefined ? '' : cur);
  turnEl.textContent = enemyAnimating || game.awaitingEnemy ? 'White, then black, are moving…'
    : game.over ? 'Game over'
    : busy ? '…'
    : dropping && moves.length ? `${CONFIG.players.find((p) => p.id === cur).name}: tap a bottom-row square to drop your pawn in`
    : dropping ? `${CONFIG.players.find((p) => p.id === cur).name} can't drop in yet (bottom row is full): Pass`
    : !moves.length ? `${CONFIG.players.find((p) => p.id === cur).name} is boxed in: tap the piece or Pass`
    : `${CONFIG.players.find((p) => p.id === cur).name}'s turn`;

  const stats = Object.values(game.stats);
  $('round').textContent = game.round;
  $('survived').textContent = game.round - 1;
  $('captures').textContent = stats.reduce((a, s) => a + s.captures, 0);
  $('points').textContent = stats.reduce((a, s) => a + s.points, 0);
  $('playerstats').innerHTML = CONFIG.players.map((pl) => {
    const s = game.stats[pl.id];
    const piece = playerPiece(game, pl.id);
    const what = piece ? (piece.type === pl.type ? '' : ' (pawn)') : ' (dropping in)';
    const cls = [pl.id === cur && !game.over ? 'current' : '', piece ? '' : 'down'].join(' ');
    return `<tr class="${cls}"><td><span class="dot ${pl.id}"></span>${pl.name}${what}</td>` +
      `<td>${s.captures}</td><td>${s.points}</td><td>${s.defends}</td><td>${s.lost}</td></tr>`;
  }).join('');

  $('pass').disabled = busy || !canPass(game);
  $('pass').classList.toggle('attention', idle && !moves.length);
  $('pass').title = CONFIG.allowPass ? '' : 'Only available when your piece has no legal move';
  $('undo').disabled = busy || !undoStack.length;
  $('undo').textContent = undoStack.length ? `Undo (${undoStack.length})` : 'Undo';

  const enemies = game.pieces.filter((p) => isArmy(p.side)).length;
  $('spawninfo').textContent =
    `Enemies on board: ${enemies}. Next spawn: about ${spawnRate(game.round).toFixed(2)} per side, ` +
    `average value ${averageSpawnValue(game.round).toFixed(2)}.`;

  const banner = $('banner');
  banner.classList.toggle('hidden', !game.over || busy);
  if (game.over) {
    const team = stats.reduce((a, s) => a + s.captures, 0);
    banner.innerHTML = `<strong>Game over</strong>${game.overReason}<br>You survived ${game.round - 1} round${game.round === 2 ? '' : 's'} ` +
      `and captured ${team} pieces.<br><small>Seed ${game.seed}</small>`;
  }

  $('log').innerHTML = game.log.slice(-80).reverse().map((l) => `<li>${l}</li>`).join('');
}

start(seedFromUrl());

// Console/testing hook: crossfire.game to inspect, crossfire.load(state) to set up a position.
window.crossfire = {
  get game() { return game; },
  load(state) { start(game.seed); Object.assign(game, state); undoStack = []; render(); },
};
