// Crossfire game engine. Pure logic, no DOM, so it runs in the browser and in Node tests.
import { CONFIG, PLAYER_ORDER } from './config.js';

const N = CONFIG.boardSize;
export const ARMIES = CONFIG.armyOrder;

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
export const pieceName = (t) => ({ P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' })[t];
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const snap = (p) => ({ id: p.id, side: p.side, type: p.type, x: p.x, y: p.y });
const playerConfig = (id) => CONFIG.players.find((p) => p.id === id);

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
  grid.ep = pieces.filter((p) => p.ep); // pawns that just double-stepped and can be taken en passant
  return grid;
}

// Are a and b on the same team? All colored pieces are one team.
export function friendly(a, b) {
  if (isColored(a.side)) return isColored(b.side);
  return a.side === b.side;
}

// Army pawns march sideways across the board; colored pawns march up it.
export function pawnDir(p) {
  return isArmy(p.side) ? { dx: CONFIG.armies[p.side].dir, dy: 0 } : { dx: 0, dy: 1 };
}

// A pawn that moves two squares can be taken en passant on the square it skipped, until its
// own side moves again (so every hostile pawn gets exactly one chance).
function markDoubleStep(p, fromX, fromY, round) {
  delete p.ep;
  if (p.type === 'P' && Math.abs(p.x - fromX) + Math.abs(p.y - fromY) === 2) p.ep = { x: (p.x + fromX) / 2, y: (p.y + fromY) / 2, round };
}
// A colored pawn's en passant window from an earlier round has passed by the time the armies
// move (its player will have moved or passed). Used when looking ahead to the enemy turn.
function liveEpOnly(pieces, round) { for (const q of pieces) if (q.ep && isColored(q.side) && q.ep.round < round) delete q.ep; }
const clearEp = (pieces, side) => { for (const q of pieces) if (q.side === side) delete q.ep; };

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
      const { dx, dy } = pawnDir(p);
      // Diagonally forward: step forward, then one square either side.
      const sides = dx ? [{ x: p.x + dx, y: p.y + 1 }, { x: p.x + dx, y: p.y - 1 }]
        : [{ x: p.x + 1, y: p.y + dy }, { x: p.x - 1, y: p.y + dy }];
      return sides.filter((s) => inBounds(s.x, s.y));
    }
  }
  return [];
}

// Pseudo-legal moves: [{x, y, capture: piece|null}]. No check rules in Crossfire.
export function movesFor(p, grid) {
  const out = [];
  if (p.type === 'P') {
    const { dx, dy } = pawnDir(p);
    const fx = p.x + dx, fy = p.y + dy;
    if (inBounds(fx, fy) && !grid[fx][fy]) {
      out.push({ x: fx, y: fy, capture: null });
      // First move: up to two squares forward, if both are empty.
      const fx2 = fx + dx, fy2 = fy + dy;
      if (!p.moved && CONFIG.pawnDoubleStep && inBounds(fx2, fy2) && !grid[fx2][fy2]) out.push({ x: fx2, y: fy2, capture: null });
    }
    for (const s of attackedSquares(p, grid)) {
      const t = grid[s.x][s.y];
      if (t && !friendly(p, t)) out.push({ x: s.x, y: s.y, capture: t });
      else if (!t && grid.ep) {
        // En passant: take a pawn that just double-stepped past this square.
        const q = grid.ep.find((e) => e.ep.x === s.x && e.ep.y === s.y && !friendly(p, e));
        if (q) out.push({ x: s.x, y: s.y, capture: q, ep: true });
      }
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

// Colored pieces (other than target) that attack the target's square.
export function defendersOf(target, grid, pieces) {
  return pieces.filter((q) => q !== target && isColored(q.side)
    && attackedSquares(q, grid).some((s) => s.x === target.x && s.y === target.y));
}
export const isProtected = (target, grid, pieces) => defendersOf(target, grid, pieces).length > 0;

// ---------- game setup ----------
export function newGame(seed = (Math.random() * 2 ** 31) | 0) {
  const game = {
    seed, rng: seed, pieces: [], nextId: 1,
    round: 1, turnIdx: 0, swapUsed: false, over: false, awaitingEnemy: false, overReason: '',
    stats: Object.fromEntries(PLAYER_ORDER.map((id) => [id, { captures: 0, points: 0, defends: 0, lost: 0 }])),
    log: [], events: [], dust: [], pendingRespawn: [],
  };
  for (const pl of CONFIG.players) {
    const { x, y } = parseSq(pl.start);
    addPiece(game, pl.id, pl.type, x, y);
  }
  for (const army of ARMIES) {
    const placed = [];
    for (let i = 0; i < CONFIG.spawn.initialPawns; i++) { const p = spawnOne(game, army, 'P'); if (p) placed.push(p); }
    placed.sort((a, b) => a.y - b.y);
    log(game, `${army} pawns start on ${placed.map((p) => sqName(p.x, p.y)).join(', ')}`);
  }
  game.events = [];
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

// A player waiting to drop their respawn pawn back in.
export const isDropping = (game, id) => game.pendingRespawn.some((r) => r.side === id);
const hasTurn = (game, id) => !!playerPiece(game, id) || isDropping(game, id);

function firstAliveFrom(game, idx) {
  for (let i = idx; i < PLAYER_ORDER.length; i++) if (hasTurn(game, PLAYER_ORDER[i])) return i;
  return -1; // wrapped: enemy phase
}

function log(game, msg) { game.log.push(`R${game.round}: ${msg}`); }

// Take a piece off the board, leaving dust behind.
function removePiece(game, p) {
  game.pieces = game.pieces.filter((q) => q !== p);
  game.dust.push({ x: p.x, y: p.y, side: p.side, seed: p.id * 7919 });
  if (game.dust.length > CONFIG.animation.maxDustMarks) game.dust.shift();
  if (!isColored(p.side)) return;
  game.stats[p.side].lost++;
  if (CONFIG.losingPieces.includes(p.side)) {
    game.over = true;
    game.overReason = `${cap(p.side)}'s ${pieceName(p.type)} was captured.`;
  } else if (CONFIG.respawnAsPawn) {
    game.pendingRespawn.push({ side: p.side });
  } else if (!game.pieces.some((q) => isColored(q.side))) {
    game.over = true;
    game.overReason = 'Every colored piece was captured.';
  }
}

// ---------- player turn ----------
export function legalPlayerMoves(game) {
  if (game.over || game.awaitingEnemy) return [];
  const id = currentPlayer(game);
  // A captured player's turn: drop their pawn onto any empty square of the bottom row.
  if (isDropping(game, id)) {
    const out = [];
    for (let x = 0; x < N; x++) if (!game.pieces.some((q) => q.x === x && q.y === 0)) out.push({ x, y: 0, capture: null, drop: true });
    return out;
  }
  const p = playerPiece(game, id);
  if (!p) return [];
  const out = movesFor(p, buildGrid(game.pieces));
  const sw = CONFIG.kingRookSwap;
  if (sw && id === sw.king && !game.swapUsed) {
    const rook = playerPiece(game, sw.rook);
    if (rook && rook.type === 'R') out.push({ x: rook.x, y: rook.y, capture: null, swap: rook });
  }
  return out;
}

// Returns true if the move was made. After the last living player moves,
// game.awaitingEnemy is set and the caller runs runEnemyTurn.
export function playerMove(game, x, y) {
  const mv = legalPlayerMoves(game).find((m) => m.x === x && m.y === y);
  if (!mv) return false;
  game.events = [];
  clearEp(game.pieces, currentPlayer(game));
  if (mv.drop) {
    const side = currentPlayer(game);
    const pend = game.pendingRespawn.find((r) => r.side === side);
    game.pendingRespawn = game.pendingRespawn.filter((r) => r.side !== side);
    const np = addPiece(game, side, 'P', x, 0);
    // A queen power-up shared while waiting: drop in as a queen with the full count of turns.
    if (pend && pend.queenTurns) { np.baseType = 'P'; np.type = 'Q'; np.queenTurns = pend.queenTurns; }
    game.events.push({ t: 'drop', piece: snap(np) });
    log(game, `${cap(side)} drops back in as a ${pieceName(np.type)} on ${sqName(x, 0)}`);
    advanceTurn(game);
    return true;
  }
  const p = playerPiece(game, currentPlayer(game));
  if (!p) return false;
  if (mv.swap) {
    const r = mv.swap;
    game.events.push({ t: 'swap', moves: [
      { id: p.id, from: { x: p.x, y: p.y }, to: { x: r.x, y: r.y } },
      { id: r.id, from: { x: r.x, y: r.y }, to: { x: p.x, y: p.y } }] });
    [p.x, p.y, r.x, r.y] = [r.x, r.y, p.x, p.y];
    p.moved = r.moved = true;
    game.swapUsed = true;
    log(game, `${cap(p.side)} ${pieceName(p.type)} and ${r.side} ${pieceName(r.type)} trade places (once per game)`);
    advanceTurn(game);
    return true;
  }
  const hadPower = (p.queenTurns || 0) > 0;
  const tookQueen = !!(mv.capture && mv.capture.type === 'Q');
  const ev = { t: 'move', id: p.id, side: p.side, from: { x: p.x, y: p.y }, to: { x, y } };
  game.events.push(ev);
  const st = game.stats[p.side];
  if (mv.capture) {
    const c = mv.capture;
    ev.captured = snap(c);
    removePiece(game, c);
    st.captures++; st.points += valueOf(c);
    log(game, `${cap(p.side)} ${pieceName(p.type)} takes ${c.side} ${pieceName(c.type)} on ${sqName(x, y)}`);
    if (c.type === 'K' && isArmy(c.side) && CONFIG.kingCaptureWipesArmy) {
      const rest = game.pieces.filter((q) => q.side === c.side);
      for (const q of rest) { removePiece(game, q); st.captures++; st.points += valueOf(q); }
      game.events.push({ t: 'wipe', by: p.side, army: c.side, pieces: rest.map(snap) });
      log(game, `${cap(p.side)} topples the ${c.side} king: all ${rest.length} other ${c.side} pieces fall!`);
    }
  } else {
    log(game, `${cap(p.side)} ${pieceName(p.type)} to ${sqName(x, y)}`);
  }
  const fromX = p.x, fromY = p.y;
  p.x = x; p.y = y;
  p.moved = true;
  markDoubleStep(p, fromX, fromY, game.round);
  // A respawned colored pawn returns to its original piece on the top rank.
  if ((p.baseType || p.type) === 'P' && isColored(p.side) && p.y === N - 1) {
    const orig = playerConfig(p.side).type;
    if (p.baseType) p.baseType = orig; // still a queen for now; reverts to the original piece
    else {
      p.type = orig;
      game.events.push({ t: 'promote', id: p.id, side: p.side, type: p.type });
    }
    log(game, `${cap(p.side)} pawn becomes a ${pieceName(orig)} again`);
  }
  // Queen power-up: taking a queen makes you a queen for a few turns (red shares it with the team).
  const qp = CONFIG.queenPowerUp;
  if (qp && tookQueen) {
    const who = p.side === qp.sharer ? PLAYER_ORDER.filter((id) => id !== qp.sharer) : [p.side];
    for (const id of who) {
      const q = playerPiece(game, id);
      if (q) powerUp(game, q);
      else {
        // A teammate still waiting to drop in gets the power-up too, and drops in as a queen.
        const r = game.pendingRespawn.find((w) => w.side === id);
        if (r) { r.queenTurns = qp.turns; log(game, `${cap(id)} will drop in as a queen for ${qp.turns} turns`); }
      }
    }
  } else if (hadPower) tickPower(game, p);
  advanceTurn(game);
  return true;
}

function powerUp(game, p) {
  const turns = CONFIG.queenPowerUp.turns;
  if (!p.queenTurns) {
    p.baseType = p.type;
    p.type = 'Q';
    game.events.push({ t: 'promote', id: p.id, side: p.side, type: 'Q' });
  }
  p.queenTurns = turns;
  log(game, `${cap(p.side)} becomes a queen for ${turns} turns`);
}

// One of a powered-up player's turns has passed; revert after the last one.
function tickPower(game, p) {
  p.queenTurns--;
  if (p.queenTurns > 0) return;
  p.type = p.baseType;
  delete p.baseType;
  p.queenTurns = 0;
  game.events.push({ t: 'promote', id: p.id, side: p.side, type: p.type });
  log(game, `${cap(p.side)} is a ${pieceName(p.type)} again`);
}

export const canPass = (game) => !game.over && !game.awaitingEnemy && (CONFIG.allowPass || !legalPlayerMoves(game).length);

export function passTurn(game, force = false) {
  if (!force && !canPass(game)) return;
  if (game.over || game.awaitingEnemy) return;
  game.events = [];
  log(game, `${cap(currentPlayer(game))} passes`);
  clearEp(game.pieces, currentPlayer(game));
  const p = playerPiece(game, currentPlayer(game));
  if (p && p.queenTurns) tickPower(game, p);
  advanceTurn(game);
}

function advanceTurn(game) {
  const next = firstAliveFrom(game, game.turnIdx + 1);
  if (next !== -1) { game.turnIdx = next; return; }
  if (game.over) return;
  game.awaitingEnemy = true; // UI (or test) calls runEnemyTurn next, so the player's move can be shown first.
}

// White moves, then black, then pieces spawn and a new round begins.
export function runEnemyTurn(game) {
  if (!game.awaitingEnemy || game.over) return;
  game.awaitingEnemy = false;
  game.events = [];
  enemyPhase(game);
  if (game.over) return;
  spawnPhase(game);
  game.round++;
  game.turnIdx = firstAliveFrom(game, 0);
}

// ---------- enemy AI ----------
function captureScore(m) {
  return valueOf(m.capture) * 2 + (CONFIG.preferColoredOnTie && isColored(m.capture.side) ? 1 : 0);
}

// ---------- army king safety ----------
// Is (x, y) attacked by anything hostile to `army` (colored pieces or the other army)?
function attackedFor(army, pieces, x, y) {
  const grid = buildGrid(pieces);
  return pieces.some((q) => q.side !== army && attackedSquares(q, grid).some((s) => s.x === x && s.y === y));
}
// The board after `piece` makes move `m` (pieces are copied, not changed).
function afterMove(pieces, piece, m) {
  return pieces.filter((q) => q !== m.capture).map((q) => (q === piece ? { ...q, x: m.x, y: m.y } : q));
}
// Chebyshev distance from (x, y) to the nearest piece hostile to `army`.
function nearestHostile(army, pieces, x, y) {
  let d = 99;
  for (const q of pieces) if (q.side !== army) d = Math.min(d, Math.max(Math.abs(q.x - x), Math.abs(q.y - y)));
  return d;
}

// Every piece of one army picks a move from the same snapshot of the board.
// An army with a king protects it above all else:
//  - The king never steps onto an attacked square. With no safe move it stays put,
//    unless it is already in check.
//  - In check, the king picks the army's rescue: a piece (or the king) captures the
//    attacker, else the king steps to safety, else a piece blocks the line. That piece's
//    move is decided by the king.
//  - No piece of the army may make a move that leaves its king attacked.
export function planArmyMoves(game, army) {
  const grid = buildGrid(game.pieces);
  const colored = game.pieces.filter((p) => isColored(p.side));
  const plans = [], wishes = [];
  const king = game.pieces.find((p) => p.side === army && p.type === 'K');
  const dictated = new Map(); // piece -> { move, alts }
  let base = game.pieces;      // the board the rest of the army checks king safety against
  let safety = !!king;
  const safeOn = (pieces, piece, m) => {
    const after = afterMove(pieces, piece, m);
    const k = after.find((q) => q.id === king.id);
    return !k || !attackedFor(army, after, k.x, k.y);
  };

  if (king) {
    const inCheck = attackedFor(army, game.pieces, king.x, king.y);
    if (inCheck) {
      const rescues = [];
      for (const p of game.pieces) {
        if (p.side !== army) continue;
        for (const m of movesFor(p, grid)) if (safeOn(game.pieces, p, m)) rescues.push({ piece: p, m });
      }
      const kind = (r) => (r.m.capture ? 0 : r.piece === king ? 1 : 2); // capture, then step away, then block
      rescues.sort((a, b) => kind(a) - kind(b)
        || (a.m.capture && b.m.capture ? captureScore(b.m) - captureScore(a.m) : 0)
        || valueOf(a.piece) - valueOf(b.piece) || a.piece.id - b.piece.id);
      if (rescues.length) {
        const { piece, m } = rescues[0];
        const alts = piece === king ? rescues.filter((r) => r.piece === king && r.m !== m).map((r) => r.m) : [];
        dictated.set(piece, { move: m, alts });
        base = afterMove(game.pieces, piece, m);
        log(game, `${army} king is in check: ${piece === king ? 'it ' + (m.capture ? 'captures' : 'steps away') : pieceName(piece.type) + (m.capture ? ' captures the attacker' : ' blocks')}`);
      } else {
        safety = false; // nothing saves it: everyone acts normally
      }
    } else {
      const safe = movesFor(king, grid).filter((m) => safeOn(game.pieces, king, m));
      const caps = safe.filter((m) => m.capture).sort((a, b) => captureScore(b) - captureScore(a));
      const quiet = safe.filter((m) => !m.capture)
        .map((m, i) => ({ m, d: nearestHostile(army, afterMove(game.pieces, king, m), m.x, m.y), i }))
        .sort((a, b) => b.d - a.d || a.i - b.i).map((o) => o.m);
      const choice = caps[0] || quiet[0];
      if (choice) {
        dictated.set(king, { move: choice, alts: caps.length ? quiet : quiet.slice(1) });
        base = afterMove(game.pieces, king, choice);
      } // else every move walks into check: the king passes
    }
  }

  for (const p of game.pieces) {
    if (p.side !== army) continue;
    if (dictated.has(p)) {
      const { move, alts } = dictated.get(p);
      plans.push({ piece: p, ...move, alts });
      continue;
    }
    if (p === king && safety) continue; // the king only moves through its own decision above
    const ok = (m) => !safety || p === king || safeOn(base, p, m);
    const moves = movesFor(p, grid).filter(ok);
    const ignores = CONFIG.ignoresProtection.includes(p.type);

    // 1) Greedy capture: opposite army always; colored only if undefended (or this piece ignores that).
    const caps = [], blocked = [];
    for (const m of moves) {
      if (!m.capture) continue;
      if (isArmy(m.capture.side) || ignores || !isProtected(m.capture, grid, game.pieces)) caps.push(m);
      else blocked.push(m);
    }
    caps.sort((a, b) => captureScore(b) - captureScore(a) || a.capture.id - b.capture.id);
    // "Wishes": defended colored pieces this enemy would rather have taken than what it does instead.
    for (const m of blocked) {
      if (!caps.length || captureScore(m) > captureScore(caps[0])) {
        wishes.push({ attacker: p, target: m.capture, defenders: defendersOf(m.capture, grid, game.pieces) });
      }
    }
    // 2) Rank quiet moves. Pawns push as far forward as they can; other pieces close in
    //    on the nearest colored piece, drifting forward on ties. Every piece moves if it
    //    can: the ranked list is kept so a blocked or cancelled move falls back to the next.
    const quiet = moves.filter((m) => !m.capture);
    let ranked;
    if (p.type === 'P') {
      ranked = quiet.sort((a, b) => (Math.abs(b.x - p.x) + Math.abs(b.y - p.y)) - (Math.abs(a.x - p.x) + Math.abs(a.y - p.y)));
    } else {
      const dir = CONFIG.armies[p.side].dir;
      const score = (x, y) => (colored.length ? 10 * Math.min(...colored.map((c) => Math.max(Math.abs(c.x - x), Math.abs(c.y - y)))) : 0) - (x - p.x) * dir;
      ranked = quiet.map((m, i) => ({ m, s: score(m.x, m.y), i })).sort((a, b) => a.s - b.s || a.i - b.i).map((o) => o.m);
    }
    if (caps.length) { plans.push({ piece: p, ...caps[0], alts: ranked }); continue; }
    if (ranked.length) { plans.push({ piece: p, ...ranked[0], alts: ranked.slice(1) }); continue; }
    if (p.type === 'P') {
      // Blocked by a friendly piece: try anyway, so a column of pawns can advance together.
      const { dx, dy } = pawnDir(p);
      const fx = p.x + dx, fy = p.y + dy, ahead = inBounds(fx, fy) && grid[fx][fy];
      const m = { x: fx, y: fy, capture: null };
      if (ahead && ahead.side === p.side && ok(m)) plans.push({ piece: p, ...m, alts: [] });
    }
  }
  return { plans, wishes };
}

// Resolution of one army's simultaneous moves (deterministic):
//  1. Captures resolve first, most valuable target first; if several pieces
//     aim at the same target, the cheapest attacker gets it (then lowest id).
//     A capture is cancelled if the target is no longer on that square.
//  2. Quiet moves resolve in passes: any move whose destination is empty goes;
//     repeat until nothing changes. Leftovers (blocked / contested) stay put.
//     Contested empty squares go to the older piece (lower id).
//  3. Sliding pieces re-check that their path is still clear when they move.
function resolveArmy(game, plans) {
  const alive = (p) => game.pieces.includes(p);
  const occupant = (x, y) => game.pieces.find((q) => q.x === x && q.y === y);
  const pathClear = (p, x, y) => {
    if (p.type === 'N' || p.type === 'K') return true;
    if (p.type === 'P' && Math.abs(x - p.x) + Math.abs(y - p.y) < 2) return true;
    const dx = Math.sign(x - p.x), dy = Math.sign(y - p.y);
    for (let cx = p.x + dx, cy = p.y + dy; cx !== x || cy !== y; cx += dx, cy += dy) if (occupant(cx, cy)) return false;
    return true;
  };
  const go = (m, captured) => {
    const ev = { t: 'move', id: m.piece.id, side: m.piece.side, from: { x: m.piece.x, y: m.piece.y }, to: { x: m.x, y: m.y } };
    if (captured) ev.captured = snap(captured);
    game.events.push(ev);
    const fromX = m.piece.x, fromY = m.piece.y;
    m.piece.x = m.x; m.piece.y = m.y;
    m.piece.moved = true;
    markDoubleStep(m.piece, fromX, fromY, game.round);
  };

  const caps = plans.filter((m) => m.capture).sort((a, b) =>
    captureScore(b) - captureScore(a) || valueOf(a.piece) - valueOf(b.piece) || a.piece.id - b.piece.id);
  const fallback = []; // captures that fell through: these pieces still try a quiet move
  for (const m of caps) {
    if (game.over) return;
    if (!alive(m.piece)) continue;
    const gone = m.ep ? !m.capture.ep || occupant(m.x, m.y) : m.capture.x !== m.x || m.capture.y !== m.y;
    if (!alive(m.capture) || gone || !pathClear(m.piece, m.x, m.y)) {
      if (m.alts.length) fallback.push({ piece: m.piece, ...m.alts[0], capture: null, alts: m.alts.slice(1) });
      continue;
    }
    log(game, `${m.piece.side} ${pieceName(m.piece.type)} takes ${m.capture.side} ${pieceName(m.capture.type)} on ${sqName(m.x, m.y)}`);
    const c = m.capture;
    removePiece(game, c);
    go(m, c);
    if (c.type === 'K' && isArmy(c.side) && CONFIG.kingCaptureWipesArmy) {
      // An army whose king falls falls with it, whoever took the king. No player gets credit.
      const rest = game.pieces.filter((q) => q.side === c.side);
      for (const q of rest) removePiece(game, q);
      game.events.push({ t: 'wipe', by: m.piece.side, army: c.side, pieces: rest.map(snap) });
      log(game, `${m.piece.side} topples the ${c.side} king: all ${rest.length} other ${c.side} pieces fall!`);
    }
  }

  let pending = [...plans.filter((m) => !m.capture), ...fallback].sort((a, b) => a.piece.id - b.piece.id);
  const free = (m) => !occupant(m.x, m.y) && pathClear(m.piece, m.x, m.y);
  for (;;) {
    let progress = true;
    while (progress && pending.length) {
      progress = false;
      const rest = [];
      for (const m of pending) {
        if (!alive(m.piece)) continue;
        if (free(m)) { go(m, null); progress = true; } else rest.push(m);
      }
      pending = rest;
    }
    // Still stuck: fall back to each piece's next-best move that is open now.
    let moved = false;
    for (const m of pending) {
      const alt = m.alts.find((a) => free({ piece: m.piece, ...a }));
      if (alt) { go({ piece: m.piece, ...alt }, null); m.done = true; moved = true; }
    }
    pending = pending.filter((m) => !m.done);
    if (!moved) break;
  }

  // Promotion at the far edge.
  for (const p of [...game.pieces]) {
    if (p.type !== 'P' || !isArmy(p.side)) continue;
    const far = CONFIG.armies[p.side].dir > 0 ? N - 1 : 0;
    if (p.x !== far) continue;
    if (CONFIG.pawnPromotion === 'queen') {
      p.type = 'Q';
      game.events.push({ t: 'promote', id: p.id, side: p.side, type: 'Q' });
      log(game, `${p.side} pawn promotes to a queen on ${sqName(p.x, p.y)}`);
    } else if (CONFIG.pawnPromotion === 'remove') {
      game.pieces = game.pieces.filter((q) => q !== p);
      game.events.push({ t: 'vanish', id: p.id });
    }
  }
}

// Colored pieces under attack by any enemy. danger = an attacker would actually take it
// (the attacker ignores protection, or nobody defends the piece).
export function coloredThreats(game) {
  const grid = buildGrid(game.pieces);
  const out = new Map(); // piece id -> { piece, attackers, danger }
  for (const e of game.pieces) {
    if (!isArmy(e.side)) continue;
    for (const s of attackedSquares(e, grid)) {
      const t = grid[s.x][s.y];
      if (!t || !isColored(t.side)) continue;
      if (!out.has(t.id)) out.set(t.id, { piece: t, attackers: [], danger: false });
      const th = out.get(t.id);
      th.attackers.push(e);
      if (CONFIG.ignoresProtection.includes(e.type) || !isProtected(t, grid, game.pieces)) th.danger = true;
    }
    // En passant on a colored pawn that just double-stepped this round.
    if (e.type !== 'P') continue;
    for (const s of attackedSquares(e, grid)) {
      const t = game.pieces.find((q) => q.ep && isColored(q.side) && q.ep.round === game.round && q.ep.x === s.x && q.ep.y === s.y);
      if (!t || grid[s.x][s.y]) continue;
      if (!out.has(t.id)) out.set(t.id, { piece: t, attackers: [], danger: false });
      const th = out.get(t.id);
      th.attackers.push(e);
      th.danger = true;
    }
  }
  return out;
}

// Defense lines: a colored piece under threat from an enemy that respects protection
// (any non-pawn by default), and each colored piece defending it.
export function defenseLinks(game) {
  const grid = buildGrid(game.pieces);
  const threatened = new Set();
  for (const e of game.pieces) {
    if (!isArmy(e.side) || CONFIG.ignoresProtection.includes(e.type)) continue;
    for (const s of attackedSquares(e, grid)) {
      const t = grid[s.x][s.y];
      if (t && isColored(t.side)) threatened.add(t);
    }
  }
  const links = [];
  for (const t of threatened) for (const d of defendersOf(t, grid, game.pieces)) links.push({ defender: d, target: t });
  return links;
}

// Armies move one after another (white, then black). Each army moves simultaneously.
// Every time an enemy moves wishing it could have taken a defended colored piece,
// each defender of that piece earns a defense point.
export function enemyPhase(game, { preview = false } = {}) {
  for (const army of ARMIES) {
    if (game.over) return;
    clearEp(game.pieces, army);
    const { plans, wishes } = planArmyMoves(game, army);
    if (!preview) {
      for (const { attacker, target, defenders } of wishes) {
        for (const d of defenders) game.stats[d.side].defends++;
        log(game, `${defenders.map((d) => cap(d.side)).join(' & ')} kept ${army}'s ${pieceName(attacker.type)} off ${target.side} on ${sqName(target.x, target.y)}`);
      }
    }
    resolveArmy(game, plans);
  }
}

// What the enemies would do if the players stopped moving now. Used for the intent arrows.
// The intent arrows. Mostly a simulation of the enemy turn, but any enemy piece that
// could take a colored piece right now is shown taking it (its most valuable such
// target), whether or not it really will. So a surprise is always a pleasant one.
export function previewEnemyMoves(game) {
  const g = cloneGame(game);
  g.events = [];
  g.awaitingEnemy = false;
  liveEpOnly(g.pieces, game.round);
  const now = g.pieces.map((p) => ({ ...p }));
  enemyPhase(g, { preview: true });
  const moves = g.events.filter((e) => e.t === 'move');
  const grid = buildGrid(now);
  const threats = new Map();
  for (const p of now) {
    if (!isArmy(p.side)) continue;
    const ignores = CONFIG.ignoresProtection.includes(p.type);
    const best = movesFor(p, grid)
      .filter((m) => m.capture && isColored(m.capture.side) && (ignores || !isProtected(m.capture, grid, now)))
      .sort((a, b) => valueOf(b.capture) - valueOf(a.capture))[0];
    if (best) threats.set(p.id, { t: 'move', id: p.id, side: p.side, from: { x: p.x, y: p.y }, to: { x: best.x, y: best.y }, captured: snap(best.capture), threat: true });
  }
  return [...moves.filter((m) => !threats.has(m.id)), ...threats.values()];
}

// ---------- spawning ----------
export function spawnRate(round) {
  const s = CONFIG.spawn;
  return Math.min(s.rateMax, s.rateBase + s.rateGrowth * round);
}

export function spawnWeights(round, game = null, army = null) {
  const out = {};
  for (const [t, f] of Object.entries(CONFIG.spawn.weights)) out[t] = Math.max(0, f(round));
  if (game && army && out.K) {
    const kings = game.pieces.filter((p) => p.side === army && p.type === 'K').length;
    if (kings >= CONFIG.spawn.maxKingsPerArmy) out.K = 0;
  }
  return out;
}

export function averageSpawnValue(round) {
  const w = spawnWeights(round);
  delete w.K; // kings are rare one-offs; leave them out of the "average value" readout
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  return Object.entries(w).reduce((a, [t, v]) => a + (v / total) * CONFIG.values[t], 0);
}

function pickType(game, round, army) {
  const w = spawnWeights(round, game, army);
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
  const p = addPiece(game, army, type, fx, y);
  game.events.push({ t: 'spawn', piece: snap(p) });
  return p;
}

export function spawnPhase(game) {
  const rate = spawnRate(game.round);
  for (const army of ARMIES) {
    const count = Math.floor(rate) + (nextRandom(game) < rate % 1 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const p = spawnOne(game, army, pickType(game, game.round, army));
      if (p) log(game, `${army} ${pieceName(p.type)} enters on ${sqName(p.x, p.y)}`);
    }
    // The separate pawn roll: no weights and no cap.
    const pr = game.round * (CONFIG.spawn.pawnRatePerRound || 0);
    const pawns = Math.floor(pr) + (nextRandom(game) < pr % 1 ? 1 : 0);
    for (let i = 0; i < pawns; i++) {
      const p = spawnOne(game, army, 'P');
      if (p) log(game, `${army} pawn enters on ${sqName(p.x, p.y)}`);
    }
  }
}

export function cloneGame(g) { return JSON.parse(JSON.stringify(g)); }
