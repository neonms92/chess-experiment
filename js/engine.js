// Crossfire game engine. Pure logic, no DOM, so it runs in the browser and in Node tests.
import { CONFIG, PLAYER_ORDER } from './config.js';

const N = CONFIG.boardSize;
export const ARMIES = ['white', 'black'];

// ---------- helpers ----------
export const isArmy = (side) => side === 'white' || side === 'black';
export const isColored = (side) => !isArmy(side);
export const opposite = (army) => (army === 'white' ? 'black' : 'white');
export const inBounds = (x, y) => x >= 0 && y >= 0 && x < N && y < N;
export const sqName = (x, y) => 'abcdefgh'[x] + (y + 1);
export function parseSq(s) {
  return { x: s.charCodeAt(0) - 97, y: parseInt(s.slice(1), 10) - 1 };
}
export const valueOf = (p) => CONFIG.values[p.type];

// Seeded RNG (mulberry32). State lives in the game object so undo/replay is deterministic.
export function nextRandom(game) {
  game.rng = (game.rng + 0x6d2b79f5) | 0;
  let t = game.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function buildGrid(pieces) {
  const grid = Array.from({ length: N }, () => Array(N).fill(null));
  for (const p of pieces) grid[p.x][p.y] = p;
  return grid;
}

// Are a and b on the same team? All colored pieces are one team.
export function friendly(a, b) {
  if (isColored(a.side)) return isColored(b.side);
  return a.side === b.side;
}

const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];

function slideTargets(p, grid, dirs, maxSteps) {
  const out = [];
  for (const [dx, dy] of dirs) {
    for (let i = 1; i <= maxSteps; i++) {
      const x = p.x + dx * i, y = p.y + dy * i;
      if (!inBounds(x, y)) break;
      out.push({ x, y });
      if (grid[x][y]) break;
    }
  }
  return out;
}

// Squares this piece attacks (could capture on), regardless of what is there.
export function attackedSquares(p, grid) {
  switch (p.type) {
    case 'N': return KNIGHT.map(([dx, dy]) => ({ x: p.x + dx, y: p.y + dy })).filter((s) => inBounds(s.x, s.y));
    case 'B': return slideTargets(p, grid, DIAG, N);
    case 'R': return slideTargets(p, grid, ORTHO, N);
    case 'Q': return slideTargets(p, grid, [...ORTHO, ...DIAG], N);
    case 'K': return slideTargets(p, grid, [...ORTHO, ...DIAG], 1);
    case 'P': {
      const dir = CONFIG.armies[p.side].dir;
      return [{ x: p.x + dir, y: p.y + 1 }, { x: p.x + dir, y: p.y - 1 }].filter((s) => inBounds(s.x, s.y));
    }
  }
  return [];
}

// Pseudo-legal moves: [{x, y, capture: piece|null}]. No check rules in Crossfire.
export function movesFor(p, grid) {
  const out = [];
  if (p.type === 'P') {
    const dir = CONFIG.armies[p.side].dir;
    const fx = p.x + dir;
    if (inBounds(fx, p.y) && !grid[fx][p.y]) out.push({ x: fx, y: p.y, capture: null });
    for (const s of attackedSquares(p, grid)) {
      const t = grid[s.x][s.y];
      if (t && !friendly(p, t)) out.push({ x: s.x, y: s.y, capture: t });
    }
    return out;
  }
  for (const s of attackedSquares(p, grid)) {
    const t = grid[s.x][s.y];
    if (!t) out.push({ x: s.x, y: s.y, capture: null });
    else if (!friendly(p, t)) out.push({ x: s.x, y: s.y, capture: t });
  }
  return out;
}

// A colored piece is "protected" if another colored piece attacks its square.
export function isProtected(target, grid, pieces) {
  for (const q of pieces) {
    if (q === target || !isColored(q.side)) continue;
    if (attackedSquares(q, grid).some((s) => s.x === target.x && s.y === target.y)) return true;
  }
  return false;
}

// ---------- game setup ----------
export function newGame(seed = (Math.random() * 2 ** 31) | 0) {
  const game = {
    seed, rng: seed, pieces: [], nextId: 1,
    round: 1, turnIdx: 0, over: false, awaitingEnemy: false, overReason: '',
    captures: { players: 0, points: 0 }, log: [], lastEnemyMoves: [], lastSpawns: [],
  };
  for (const pl of CONFIG.players) {
    const { x, y } = parseSq(pl.start);
    addPiece(game, pl.id, pl.type, x, y);
  }
  for (const army of ARMIES) {
    for (let i = 0; i < CONFIG.spawn.initialPawns; i++) spawnOne(game, army, 'P');
  }
  game.turnIdx = firstAliveFrom(game, 0);
  return game;
}

function addPiece(game, side, type, x, y) {
  const p = { id: game.nextId++, side, type, x, y };
  game.pieces.push(p);
  return p;
}

export const playerPiece = (game, id) => game.pieces.find((p) => p.side === id);
export const currentPlayer = (game) => PLAYER_ORDER[game.turnIdx];

function firstAliveFrom(game, idx) {
  for (let i = idx; i < PLAYER_ORDER.length; i++) if (playerPiece(game, PLAYER_ORDER[i])) return i;
  return -1; // wrapped: enemy phase
}

function log(game, msg) { game.log.push(`R${game.round}: ${msg}`); }

function removePiece(game, p) {
  game.pieces = game.pieces.filter((q) => q !== p);
  if (isColored(p.side)) {
    if (CONFIG.losingPieces.includes(p.side)) {
      game.over = true;
      game.overReason = `${cap(p.side)}'s ${pieceName(p.type)} was captured.`;
    } else if (!game.pieces.some((q) => isColored(q.side))) {
      game.over = true;
      game.overReason = 'Every colored piece was captured.';
    }
  }
}

export const pieceName = (t) => ({ P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' })[t];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

// ---------- player turn ----------
export function legalPlayerMoves(game) {
  if (game.over || game.awaitingEnemy) return [];
  const p = playerPiece(game, currentPlayer(game));
  if (!p) return [];
  return movesFor(p, buildGrid(game.pieces));
}

// Returns true if the move was made. After the last living player moves, the
// enemy phase and spawning run automatically.
export function playerMove(game, x, y) {
  const p = playerPiece(game, currentPlayer(game));
  const mv = legalPlayerMoves(game).find((m) => m.x === x && m.y === y);
  if (!p || !mv) return false;
  if (mv.capture) {
    removePiece(game, mv.capture);
    game.captures.players++;
    game.captures.points += valueOf(mv.capture);
    log(game, `${cap(p.side)} ${pieceName(p.type)} takes ${mv.capture.side} ${pieceName(mv.capture.type)} on ${sqName(x, y)}`);
  } else {
    log(game, `${cap(p.side)} ${pieceName(p.type)} to ${sqName(x, y)}`);
  }
  p.x = x; p.y = y;
  advanceTurn(game);
  return true;
}

export const canPass = (game) => !game.over && !game.awaitingEnemy && (CONFIG.allowPass || !legalPlayerMoves(game).length);

export function passTurn(game, force = false) {
  if (!force && !canPass(game)) return;
  if (game.over || game.awaitingEnemy) return;
  log(game, `${cap(currentPlayer(game))} passes`);
  advanceTurn(game);
}

function advanceTurn(game) {
  const next = firstAliveFrom(game, game.turnIdx + 1);
  if (next !== -1) { game.turnIdx = next; return; }
  if (game.over) return;
  game.awaitingEnemy = true; // UI (or test) calls runEnemyTurn next, so the player's move can be shown first.
}

// White and black move simultaneously, then new pieces spawn and a new round begins.
export function runEnemyTurn(game) {
  if (!game.awaitingEnemy || game.over) return;
  game.awaitingEnemy = false;
  enemyPhase(game);
  if (game.over) return;
  spawnPhase(game);
  game.round++;
  game.turnIdx = firstAliveFrom(game, 0);
}

// ---------- enemy AI ----------
// Each enemy piece picks one move from the same snapshot of the board.
export function planEnemyMoves(game) {
  const grid = buildGrid(game.pieces);
  const colored = game.pieces.filter((p) => isColored(p.side));
  const plans = [];
  for (const p of game.pieces) {
    if (!isArmy(p.side)) continue;
    const moves = movesFor(p, grid);

    // 1) Greedy capture: opposite army always; colored only if unprotected.
    const caps = moves.filter((m) => m.capture && (isArmy(m.capture.side) || !isProtected(m.capture, grid, game.pieces)
      || (CONFIG.enemyTakesProtected === 'favorable' && valueOf(p) < valueOf(m.capture))));
    if (caps.length) {
      caps.sort((a, b) => captureScore(b) - captureScore(a) || a.capture.id - b.capture.id);
      plans.push({ piece: p, ...caps[0] });
      continue;
    }

    // 2) Otherwise advance. Pawns just push forward.
    const quiet = moves.filter((m) => !m.capture);
    if (p.type === 'P') {
      if (quiet.length) plans.push({ piece: p, ...quiet[0] });
      else {
        // Blocked by a friendly piece: try anyway, so a column of pawns can advance together.
        const fx = p.x + CONFIG.armies[p.side].dir, ahead = inBounds(fx, p.y) && grid[fx][p.y];
        if (ahead && ahead.side === p.side) plans.push({ piece: p, x: fx, y: p.y, capture: null });
      }
      continue;
    }
    // Other pieces close in on the nearest colored piece, drifting forward on ties.
    if (!colored.length || !quiet.length) continue;
    const dir = CONFIG.armies[p.side].dir;
    const score = (x, y) => 10 * Math.min(...colored.map((c) => Math.max(Math.abs(c.x - x), Math.abs(c.y - y)))) - (x - p.x) * dir;
    let best = null, bestScore = score(p.x, p.y);
    // Must strictly improve on standing still; first-found wins ties (deterministic move order).
    for (const m of quiet) {
      const s = score(m.x, m.y);
      if (s < bestScore) { best = m; bestScore = s; }
    }
    if (best) plans.push({ piece: p, ...best });
  }
  return plans;
}

function captureScore(m) {
  return valueOf(m.capture) * 2 + (CONFIG.preferColoredOnTie && isColored(m.capture.side) ? 1 : 0);
}

// Resolution of simultaneous moves (deterministic):
//  1. Captures resolve first, most valuable target first; if several pieces
//     aim at the same target, the cheapest attacker gets it (then lowest id).
//     A capture is cancelled if its mover was already taken, or the target is
//     no longer on that square.
//  2. Quiet moves resolve in passes: any move whose destination is empty goes;
//     repeat until nothing changes. Leftovers (blocked / contested) stay put.
//     Contested empty squares go to the older piece (lower id).
//  3. Sliding pieces re-check that their path is still clear when they move.
export function enemyPhase(game) {
  const plans = planEnemyMoves(game);
  const moved = [];
  const alive = (p) => game.pieces.includes(p);
  const occupant = (x, y) => game.pieces.find((q) => q.x === x && q.y === y);
  const pathClear = (p, x, y) => {
    if (p.type === 'N' || p.type === 'P' || p.type === 'K') return true;
    const dx = Math.sign(x - p.x), dy = Math.sign(y - p.y);
    for (let cx = p.x + dx, cy = p.y + dy; cx !== x || cy !== y; cx += dx, cy += dy) if (occupant(cx, cy)) return false;
    return true;
  };

  const caps = plans.filter((m) => m.capture).sort((a, b) =>
    captureScore(b) - captureScore(a) || valueOf(a.piece) - valueOf(b.piece) || a.piece.id - b.piece.id);
  for (const m of caps) {
    if (!alive(m.piece) || !alive(m.capture) || m.capture.x !== m.x || m.capture.y !== m.y) continue;
    if (!pathClear(m.piece, m.x, m.y)) continue;
    log(game, `${m.piece.side} ${pieceName(m.piece.type)} takes ${m.capture.side} ${pieceName(m.capture.type)} on ${sqName(m.x, m.y)}`);
    moved.push({ from: { x: m.piece.x, y: m.piece.y }, to: { x: m.x, y: m.y }, side: m.piece.side, capture: true });
    removePiece(game, m.capture);
    m.piece.x = m.x; m.piece.y = m.y;
  }

  let pending = plans.filter((m) => !m.capture).sort((a, b) => a.piece.id - b.piece.id);
  let progress = true;
  while (progress && pending.length) {
    progress = false;
    const rest = [];
    for (const m of pending) {
      if (!alive(m.piece)) continue;
      if (!occupant(m.x, m.y) && pathClear(m.piece, m.x, m.y)) {
        moved.push({ from: { x: m.piece.x, y: m.piece.y }, to: { x: m.x, y: m.y }, side: m.piece.side, capture: false });
        m.piece.x = m.x; m.piece.y = m.y;
        progress = true;
      } else rest.push(m);
    }
    pending = rest;
  }

  // Promotion at the far edge.
  for (const p of [...game.pieces]) {
    if (p.type !== 'P' || !isArmy(p.side)) continue;
    const far = CONFIG.armies[p.side].dir > 0 ? N - 1 : 0;
    if (p.x !== far) continue;
    if (CONFIG.pawnPromotion === 'queen') { p.type = 'Q'; log(game, `${p.side} pawn promotes on ${sqName(p.x, p.y)}`); }
    else if (CONFIG.pawnPromotion === 'remove') game.pieces = game.pieces.filter((q) => q !== p);
  }
  game.lastEnemyMoves = moved;
}

// ---------- spawning ----------
export function spawnRate(round) {
  const s = CONFIG.spawn;
  return Math.min(s.rateMax, s.rateBase + s.rateGrowth * round);
}

export function spawnWeights(round) {
  const out = {};
  for (const [t, f] of Object.entries(CONFIG.spawn.weights)) out[t] = Math.max(0, f(round));
  return out;
}

export function averageSpawnValue(round) {
  const w = spawnWeights(round);
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  return Object.entries(w).reduce((a, [t, v]) => a + (v / total) * CONFIG.values[t], 0);
}

function pickType(game, round) {
  const w = spawnWeights(round);
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  let r = nextRandom(game) * total;
  for (const [t, v] of Object.entries(w)) { if ((r -= v) < 0) return t; }
  return 'P';
}

function spawnOne(game, army, type) {
  const fx = CONFIG.armies[army].spawnFile;
  const free = [];
  for (let y = 0; y < N; y++) if (!game.pieces.some((p) => p.x === fx && p.y === y)) free.push(y);
  if (!free.length) return null;
  const y = free[Math.floor(nextRandom(game) * free.length)];
  return addPiece(game, army, type, fx, y);
}

export function spawnPhase(game) {
  const rate = spawnRate(game.round);
  game.lastSpawns = [];
  for (const army of ARMIES) {
    let count = Math.floor(rate) + (nextRandom(game) < rate % 1 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const p = spawnOne(game, army, pickType(game, game.round));
      if (p) { game.lastSpawns.push(p.id); log(game, `${army} ${pieceName(p.type)} enters on ${sqName(p.x, p.y)}`); }
    }
  }
}

export const cloneGame = (g) => JSON.parse(JSON.stringify(g));
