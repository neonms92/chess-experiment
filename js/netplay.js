// The authoritative game ("table") and the messages it produces. No DOM, no network.
//
// Solo play and hosting both run every action through a Table. A guest never changes its own
// game: it sends the action to the host, the host's Table checks it against the real game and
// the sender's colors, and every screen (host's included) plays back the message it returns.
// So all screens see the same states, in the same order, with the same animations.

import { PLAYER_ORDER } from './config.js';
import {
  legalPlayerMoves, playerMove, passTurn, runEnemyTurn, canPass, currentPlayer, cloneGame, playerPiece,
} from './engine.js';

export const COLORS = PLAYER_ORDER;

export class Table {
  constructor(game) {
    this.game = game;
    this.undo = []; // [{ state, color, at }]: the game before each player action this round;
                    // at = where that player's piece ended up if it moved (null for a pass)
    this.v = 0;     // bumped by every change, so a request made against an old position is refused
  }

  info() {
    const top = this.undo[this.undo.length - 1];
    return { undo: this.undo.length, undoColor: top ? top.color : null, undoAt: top ? top.at : null, v: this.v };
  }

  /** The current position, for a player who just joined. */
  sync() { return { t: 'sync', state: cloneGame(this.game), ...this.info() }; }

  /** Start over from a new game (new game, restart with seed). */
  reset(game) {
    this.game = game;
    this.undo = [];
    this.v++;
    return { t: 'reset', state: cloneGame(game), ...this.info() };
  }

  /**
   * action: { t: 'move', x, y } | { t: 'pass' } | { t: 'undo' }, optionally with v (the version the
   * sender saw). colors: the colors the sender may play, or null for any.
   * Returns { error } or the message every screen should play.
   */
  apply(action, colors = null) {
    const may = (c) => !colors || colors.has(c);
    if (!action || typeof action !== 'object') return { error: 'bad request' };
    if (action.v !== undefined && action.v !== this.v) return { error: 'the board changed first' };
    const g = this.game;

    if (action.t === 'undo') {
      const top = this.undo[this.undo.length - 1];
      if (!top) return { error: 'nothing to undo' };
      if (!may(top.color)) return { error: `you can't undo ${top.color}'s move` };
      this.undo.pop();
      this.game = top.state;
      this.v++;
      return { t: 'undo', state: cloneGame(top.state), ...this.info() };
    }

    if (g.over) return { error: 'the game is over' };
    if (g.awaitingEnemy) return { error: 'the enemies are moving' };
    const color = currentPlayer(g);
    if (!may(color)) return { error: `you don't have ${color}` };
    if (action.t === 'move') {
      const x = action.x, y = action.y;
      if (!legalPlayerMoves(g).some((m) => m.x === x && m.y === y)) return { error: 'not a legal move' };
    } else if (action.t === 'pass') {
      if (!canPass(g)) return { error: 'passing is only allowed with no legal move' };
    } else {
      return { error: 'bad request' };
    }

    const before = cloneGame(g);
    if (action.t === 'move') playerMove(g, action.x, action.y); else passTurn(g);
    const frames = [{ state: cloneGame(g) }];
    if (g.awaitingEnemy) {
      runEnemyTurn(g);
      frames.push({ state: cloneGame(g), enemy: true });
      this.undo = []; // undo only reaches back to the last enemy turn
    } else {
      const was = playerPiece(before, color), now = playerPiece(g, color);
      const at = now && (!was || was.x !== now.x || was.y !== now.y) ? { x: now.x, y: now.y } : null;
      this.undo.push({ state: before, color, at });
    }
    this.v++;
    return { t: 'play', color, frames, ...this.info() };
  }
}

/** A short room code that is easy to read aloud (no 0/O, 1/I). */
export function randomRoom(len = 5, rnd = Math.random) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < len; i++) s += abc[Math.floor(rnd() * abc.length)];
  return s;
}

/** Roster sent to everyone: [{ id, name, host, colors: [...] }]. */
export function rosterMessage(players) {
  return { t: 'roster', players: players.map((p) => ({ id: p.id, name: p.name, host: !!p.host, colors: [...p.colors] })) };
}
