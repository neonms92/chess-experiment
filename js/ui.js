import { CONFIG } from './config.js';
import {
  newGame, legalPlayerMoves, playerMove, passTurn, runEnemyTurn, planEnemyMoves,
  currentPlayer, playerPiece, canPass, buildGrid, attackedSquares, isArmy, isColored,
  spawnRate, averageSpawnValue, cloneGame, sqName,
} from './engine.js';

const GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
const VS15 = '︎'; // ask for text (not emoji) presentation

const $ = (id) => document.getElementById(id);
const boardEl = $('board');
const arrowsEl = $('arrows');

let game;
let undoStack = [];
let busy = false;

function seedFromUrl() {
  const s = new URLSearchParams(location.search).get('seed');
  return s !== null && s !== '' && !isNaN(+s) ? (+s | 0) : undefined;
}

function start(seed) {
  game = newGame(seed);
  undoStack = [];
  busy = false;
  $('seed').value = game.seed;
  const url = new URL(location.href);
  url.searchParams.set('seed', game.seed);
  history.replaceState(null, '', url);
  render();
}

// Build the 64 squares once.
const squares = [];
for (let row = 0; row < 8; row++) {
  for (let x = 0; x < 8; x++) {
    const y = 7 - row;
    const el = document.createElement('div');
    el.className = 'sq ' + ((x + y) % 2 === 0 ? 'dark' : 'light');
    el.dataset.x = x; el.dataset.y = y;
    el.addEventListener('click', () => onSquare(x, y));
    squares.push(el);
    boardEl.appendChild(el);
  }
}
const sqEl = (x, y) => squares[(7 - y) * 8 + x];

function onSquare(x, y) {
  if (busy || game.over || game.awaitingEnemy) return;
  if (!legalPlayerMoves(game).some((m) => m.x === x && m.y === y)) return;
  undoStack.push(cloneGame(game));
  playerMove(game, x, y);
  afterPlayerAction();
}

function afterPlayerAction() {
  render();
  if (game.awaitingEnemy) {
    busy = true;
    setTimeout(() => {
      runEnemyTurn(game);
      undoStack = [];
      busy = false;
      render();
    }, CONFIG.enemyStepDelay);
  }
}

$('pass').addEventListener('click', () => {
  if (busy || !canPass(game)) return;
  undoStack.push(cloneGame(game));
  passTurn(game);
  afterPlayerAction();
});
$('undo').addEventListener('click', () => {
  if (busy || !undoStack.length) return;
  game = undoStack.pop();
  render();
});
$('newgame').addEventListener('click', () => start());
$('restart-seed').addEventListener('click', () => start(+$('seed').value | 0));
$('intent').addEventListener('change', render);
$('threats').addEventListener('change', render);

function render() {
  const moves = legalPlayerMoves(game);
  const me = playerPiece(game, currentPlayer(game));
  const grid = buildGrid(game.pieces);

  const threatened = new Set();
  if ($('threats').checked) {
    for (const p of game.pieces) if (isArmy(p.side)) for (const s of attackedSquares(p, grid)) threatened.add(s.x + ',' + s.y);
  }
  const lastTo = new Set(game.lastEnemyMoves.flatMap((m) => [m.from.x + ',' + m.from.y, m.to.x + ',' + m.to.y]));

  for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) {
    const el = sqEl(x, y);
    const p = grid[x][y];
    const mv = moves.find((m) => m.x === x && m.y === y);
    el.classList.toggle('target', !!mv);
    el.classList.toggle('capture', !!(mv && mv.capture));
    el.classList.toggle('active-piece', !!(me && me.x === x && me.y === y && !game.over));
    el.classList.toggle('threat', threatened.has(x + ',' + y));
    el.classList.toggle('lastmove', !game.awaitingEnemy && lastTo.has(x + ',' + y));
    el.classList.toggle('spawned', !!(p && game.lastSpawns.includes(p.id)));
    let html = '';
    if (y === 0) html += `<span class="coord file">${'abcdefgh'[x]}</span>`;
    if (x === 0) html += `<span class="coord rank">${y + 1}</span>`;
    if (p) {
      const cls = isColored(p.side) ? `colored ${p.side}` : p.side;
      html += `<span class="piece ${cls}" title="${p.side} ${p.type} ${sqName(x, y)}">${GLYPH[p.type]}${VS15}</span>`;
    }
    el.innerHTML = html;
  }

  // Enemy intent arrows (what each enemy would do if the board stayed as it is now).
  arrowsEl.innerHTML = '';
  if ($('intent').checked && !game.over && !game.awaitingEnemy) {
    for (const m of planEnemyMoves(game)) {
      const x1 = m.piece.x + 0.5, y1 = 7 - m.piece.y + 0.5, x2 = m.x + 0.5, y2 = 7 - m.y + 0.5;
      const len = Math.hypot(x2 - x1, y2 - y1), k = (len - 0.3) / len;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', x1); line.setAttribute('y1', y1);
      line.setAttribute('x2', x1 + (x2 - x1) * k); line.setAttribute('y2', y1 + (y2 - y1) * k);
      line.setAttribute('class', `${m.piece.side}${m.capture ? ' capture' : ''}`);
      line.setAttribute('marker-end', `url(#head-${m.piece.side})`);
      arrowsEl.appendChild(line);
    }
  }

  const cur = currentPlayer(game);
  const turnEl = $('turn');
  turnEl.className = 'turn ' + (game.over || game.awaitingEnemy ? '' : cur);
  turnEl.textContent = game.over ? 'Game over'
    : game.awaitingEnemy ? 'White and black are moving…'
    : `${CONFIG.players.find((p) => p.id === cur).name}'s turn`;

  $('round').textContent = game.round;
  $('survived').textContent = game.round - 1;
  $('captures').textContent = game.captures.players;
  $('points').textContent = game.captures.points;
  $('pass').disabled = busy || !canPass(game);
  $('pass').title = CONFIG.allowPass ? '' : 'Only available when your piece has no legal move';
  $('undo').disabled = busy || !undoStack.length;

  const enemies = game.pieces.filter((p) => isArmy(p.side)).length;
  $('spawninfo').textContent =
    `Enemies on board: ${enemies}. Next spawn: about ${spawnRate(game.round).toFixed(2)} per side, ` +
    `average value ${averageSpawnValue(game.round).toFixed(2)}.`;

  const banner = $('banner');
  banner.classList.toggle('hidden', !game.over);
  if (game.over) {
    banner.innerHTML = `<strong>Game over</strong>${game.overReason}<br>You survived ${game.round - 1} round${game.round === 2 ? '' : 's'} ` +
      `and captured ${game.captures.players} pieces (${game.captures.points} points).<br><small>Seed ${game.seed}</small>`;
  }

  $('log').innerHTML = game.log.slice(-80).reverse().map((l) => `<li>${l}</li>`).join('');
}

start(seedFromUrl());
