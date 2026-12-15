import { Chess } from 'chess.js';

/**
 * Thermal Chess — Dedicated Web Worker Engine
 * Fast 0x88 internal board with:
 *  - Iterative Deepening Alpha-Beta Pruning
 *  - Multi-PV Root Search (exact scores for top 5 legal moves for Dual-Brain LLM)
 *  - Quiescence Search (captures + promotions, MVV-LVA ordering, stand-pat)
 *  - Tapered Piece-Square Tables (PeSTO-inspired middlegame/endgame evaluation)
 *  - Zero Illegal Moves guarantee (root moves cross-checked with chess.js)
 */

const EMPTY = 0;
const PAWN = 1;
const KNIGHT = 2;
const BISHOP = 3;
const ROOK = 4;
const QUEEN = 5;
const KING = 6;

const PIECE_VALUES = [0, 100, 320, 335, 500, 900, 20000];
const MATE_SCORE = 30000;
const INF = 100000;

// Castling flags
const WK = 1;
const WQ = 2;
const BK = 4;
const BQ = 8;

// Piece-Square Tables (White's perspective: index 0 = a8, index 63 = h1)
const PST_PAWN = [
   0,  0,  0,  0,  0,  0,  0,  0,
  50, 50, 50, 50, 50, 50, 50, 50,
  12, 12, 22, 32, 32, 22, 12, 12,
   6,  6, 12, 28, 28, 12,  6,  6,
   0,  0,  4, 24, 24,  4,  0,  0,
   5, -4, -8,  2,  2, -8, -4,  5,
   5, 10, 10,-22,-22, 10, 10,  5,
   0,  0,  0,  0,  0,  0,  0,  0,
];

const PST_KNIGHT = [
 -50,-40,-30,-30,-30,-30,-40,-50,
 -40,-20,  0,  2,  2,  0,-20,-40,
 -30,  2, 12, 16, 16, 12,  2,-30,
 -30,  6, 16, 22, 22, 16,  6,-30,
 -30,  2, 16, 22, 22, 16,  2,-30,
 -30,  6, 12, 16, 16, 12,  6,-30,
 -40,-20,  0,  6,  6,  0,-20,-40,
 -50,-40,-30,-30,-30,-30,-40,-50,
];

const PST_BISHOP = [
 -20,-10,-10,-10,-10,-10,-10,-20,
 -10,  0,  0,  0,  0,  0,  0,-10,
 -10,  2,  8, 12, 12,  8,  2,-10,
 -10,  6,  8, 12, 12,  8,  6,-10,
 -10,  0, 12, 12, 12, 12,  0,-10,
 -10, 10, 10, 12, 12, 10, 10,-10,
 -10,  6,  0,  0,  0,  0,  6,-10,
 -20,-10,-10,-10,-10,-10,-10,-20,
];

const PST_ROOK = [
   0,  0,  0,  2,  2,  0,  0,  0,
   6, 12, 12, 12, 12, 12, 12,  6,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
   0,  0,  2,  8,  8,  2,  0,  0,
];

const PST_QUEEN = [
 -20,-10,-10, -5, -5,-10,-10,-20,
 -10,  0,  0,  0,  0,  0,  0,-10,
 -10,  0,  6,  6,  6,  6,  0,-10,
  -5,  0,  6,  8,  8,  6,  0, -5,
   0,  0,  6,  8,  8,  6,  0, -5,
 -10,  5,  6,  6,  6,  6,  0,-10,
 -10,  0,  5,  0,  0,  0,  0,-10,
 -20,-10,-10, -5, -5,-10,-10,-20,
];

const PST_KING_MG = [
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -20,-30,-30,-40,-40,-30,-30,-20,
 -10,-20,-20,-20,-20,-20,-20,-10,
  20, 22,  0,  0,  0,  0, 22, 20,
  22, 32, 12,  0,  0, 12, 32, 22,
];

const PST_KING_EG = [
 -50,-40,-30,-20,-20,-30,-40,-50,
 -30,-20,-10,  0,  0,-10,-20,-30,
 -30,-10, 20, 30, 30, 20,-10,-30,
 -30,-10, 30, 40, 40, 30,-10,-30,
 -30,-10, 30, 40, 40, 30,-10,-30,
 -30,-10, 20, 30, 30, 20,-10,-30,
 -30,-30,  0,  0,  0,  0,-30,-30,
 -50,-30,-30,-30,-30,-30,-30,-50,
];

const PST = [null, PST_PAWN, PST_KNIGHT, PST_BISHOP, PST_ROOK, PST_QUEEN, PST_KING_MG];

// Move offsets in 0x88 coordinates
const KNIGHT_OFFSETS = [-33, -31, -18, -14, 14, 18, 31, 33];
const BISHOP_OFFSETS = [-17, -15, 15, 17];
const ROOK_OFFSETS = [-16, -1, 1, 16];
const QUEEN_OFFSETS = [-17, -16, -15, -1, 1, 15, 16, 17];

// Castling rights mask update per square touched
const CASTLE_MASK = new Uint8Array(128).fill(15);
CASTLE_MASK[0x00] = ~BQ & 15; // a8
CASTLE_MASK[0x04] = ~(BK | BQ) & 15; // e8
CASTLE_MASK[0x07] = ~BK & 15; // h8
CASTLE_MASK[0x70] = ~WQ & 15; // a1
CASTLE_MASK[0x74] = ~(WK | WQ) & 15; // e1
CASTLE_MASK[0x77] = ~WK & 15; // h1

// Board state
const board = new Int8Array(128);
let side = 1; // 1 = White, -1 = Black
let castling = 0;
let epSquare = -1;
let wKingSq = 0x74;
let bKingSq = 0x04;
let nodes = 0;
let searchAborted = false;
let deadline = 0;

// Killer moves [ply][2]
const killers = Array.from({ length: 64 }, () => [0, 0]);

// Move encoding into a single 32-bit int:
// bits 0..6: from (0..127)
// bits 7..13: to (0..127)
// bits 14..16: promo piece (0 or 2..5)
// bit 17: en passant capture
// bit 18: castling
// bit 19: capture flag
function encodeMove(from, to, promo = 0, isEp = 0, isCastle = 0, isCap = 0) {
  return from | (to << 7) | (promo << 14) | (isEp << 17) | (isCastle << 18) | (isCap << 19);
}

function moveFrom(m) { return m & 0x7f; }
function moveTo(m) { return (m >> 7) & 0x7f; }
function movePromo(m) { return (m >> 14) & 0x7; }
function moveIsEp(m) { return (m >> 17) & 1; }
function moveIsCastle(m) { return (m >> 18) & 1; }
function moveIsCap(m) { return (m >> 19) & 1; }

function sqToAlg(sq) {
  const file = sq & 7;
  const rank = 8 - (sq >> 4);
  return String.fromCharCode(97 + file) + rank;
}

function algToSq(alg) {
  const file = alg.charCodeAt(0) - 97;
  const rank = 8 - parseInt(alg[1], 10);
  return (rank << 4) | file;
}

function promoCharToCode(ch) {
  if (!ch) return 0;
  switch (ch.toLowerCase()) {
    case 'q': return QUEEN;
    case 'r': return ROOK;
    case 'b': return BISHOP;
    case 'n': return KNIGHT;
    default: return 0;
  }
}

function promoCodeToChar(code) {
  switch (code) {
    case QUEEN: return 'q';
    case ROOK: return 'r';
    case BISHOP: return 'b';
    case KNIGHT: return 'n';
    default: return '';
  }
}

function loadFen(fen) {
  board.fill(EMPTY);
  const parts = fen.trim().split(/\s+/);
  const rows = parts[0].split('/');
  for (let r = 0; r < 8; r++) {
    let f = 0;
    for (const ch of rows[r]) {
      if (ch >= '1' && ch <= '8') {
        f += parseInt(ch, 10);
      } else {
        const isWhite = ch === ch.toUpperCase();
        const lower = ch.toLowerCase();
        let type = EMPTY;
        if (lower === 'p') type = PAWN;
        else if (lower === 'n') type = KNIGHT;
        else if (lower === 'b') type = BISHOP;
        else if (lower === 'r') type = ROOK;
        else if (lower === 'q') type = QUEEN;
        else if (lower === 'k') type = KING;
        const sq = (r << 4) | f;
        board[sq] = isWhite ? type : -type;
        if (type === KING) {
          if (isWhite) wKingSq = sq;
          else bKingSq = sq;
        }
        f++;
      }
    }
  }
  side = parts[1] === 'b' ? -1 : 1;
  castling = 0;
  const cStr = parts[2] || '-';
  if (cStr.includes('K')) castling |= WK;
  if (cStr.includes('Q')) castling |= WQ;
  if (cStr.includes('k')) castling |= BK;
  if (cStr.includes('q')) castling |= BQ;
  epSquare = parts[3] && parts[3] !== '-' ? algToSq(parts[3]) : -1;
}

function isSquareAttacked(sq, bySide) {
  // Pawn attacks: if white attacks sq, white pawn sits at sq + 15 or sq + 17
  const pawnDir = bySide === 1 ? 16 : -16;
  const enemyPawn = bySide * PAWN;
  const p1 = sq + pawnDir - 1;
  if (!(p1 & 0x88) && board[p1] === enemyPawn) return true;
  const p2 = sq + pawnDir + 1;
  if (!(p2 & 0x88) && board[p2] === enemyPawn) return true;

  // Knight attacks
  const enemyKnight = bySide * KNIGHT;
  for (let i = 0; i < 8; i++) {
    const t = sq + KNIGHT_OFFSETS[i];
    if (!(t & 0x88) && board[t] === enemyKnight) return true;
  }

  // King attacks
  const enemyKing = bySide * KING;
  for (let i = 0; i < 8; i++) {
    const t = sq + QUEEN_OFFSETS[i];
    if (!(t & 0x88) && board[t] === enemyKing) return true;
  }

  // Diagonal sliders (Bishop / Queen)
  const enemyBishop = bySide * BISHOP;
  const enemyQueen = bySide * QUEEN;
  for (let i = 0; i < 4; i++) {
    const off = BISHOP_OFFSETS[i];
    let t = sq + off;
    while (!(t & 0x88)) {
      const p = board[t];
      if (p !== EMPTY) {
        if (p === enemyBishop || p === enemyQueen) return true;
        break;
      }
      t += off;
    }
  }

  // Orthogonal sliders (Rook / Queen)
  const enemyRook = bySide * ROOK;
  for (let i = 0; i < 4; i++) {
    const off = ROOK_OFFSETS[i];
    let t = sq + off;
    while (!(t & 0x88)) {
      const p = board[t];
      if (p !== EMPTY) {
        if (p === enemyRook || p === enemyQueen) return true;
        break;
      }
      t += off;
    }
  }

  return false;
}

function generateMoves(capturesOnly = false) {
  const moves = [];
  const us = side;
  const them = -side;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = (r << 4) | f;
      const p = board[sq];
      if (p === EMPTY || (p > 0 ? 1 : -1) !== us) continue;
      const type = Math.abs(p);

      if (type === PAWN) {
        const dir = us === 1 ? -16 : 16;
        const startRank = us === 1 ? 6 : 1;
        const promoRank = us === 1 ? 0 : 7;

        // Forward pushes
        const oneStep = sq + dir;
        if (!(oneStep & 0x88) && board[oneStep] === EMPTY) {
          const toRank = oneStep >> 4;
          if (toRank === promoRank) {
            moves.push(encodeMove(sq, oneStep, QUEEN, 0, 0, 0));
            if (!capturesOnly) {
              moves.push(encodeMove(sq, oneStep, ROOK, 0, 0, 0));
              moves.push(encodeMove(sq, oneStep, BISHOP, 0, 0, 0));
              moves.push(encodeMove(sq, oneStep, KNIGHT, 0, 0, 0));
            }
          } else if (!capturesOnly) {
            moves.push(encodeMove(sq, oneStep, 0, 0, 0, 0));
            if (r === startRank) {
              const twoStep = oneStep + dir;
              if (board[twoStep] === EMPTY) {
                moves.push(encodeMove(sq, twoStep, 0, 0, 0, 0));
              }
            }
          }
        }

        // Captures (left & right)
        for (const dc of [-1, 1]) {
          const capSq = sq + dir + dc;
          if (capSq & 0x88) continue;
          const target = board[capSq];
          if (target !== EMPTY && (target > 0 ? 1 : -1) === them) {
            if ((capSq >> 4) === promoRank) {
              moves.push(encodeMove(sq, capSq, QUEEN, 0, 0, 1));
              if (!capturesOnly) {
                moves.push(encodeMove(sq, capSq, ROOK, 0, 0, 1));
                moves.push(encodeMove(sq, capSq, BISHOP, 0, 0, 1));
                moves.push(encodeMove(sq, capSq, KNIGHT, 0, 0, 1));
              }
            } else {
              moves.push(encodeMove(sq, capSq, 0, 0, 0, 1));
            }
          } else if (capSq === epSquare) {
            moves.push(encodeMove(sq, capSq, 0, 1, 0, 1));
          }
        }
      } else if (type === KNIGHT) {
        for (let i = 0; i < 8; i++) {
          const t = sq + KNIGHT_OFFSETS[i];
          if (t & 0x88) continue;
          const target = board[t];
          if (target === EMPTY) {
            if (!capturesOnly) moves.push(encodeMove(sq, t, 0, 0, 0, 0));
          } else if ((target > 0 ? 1 : -1) === them) {
            moves.push(encodeMove(sq, t, 0, 0, 0, 1));
          }
        }
      } else if (type === KING) {
        for (let i = 0; i < 8; i++) {
          const t = sq + QUEEN_OFFSETS[i];
          if (t & 0x88) continue;
          const target = board[t];
          if (target === EMPTY) {
            if (!capturesOnly) moves.push(encodeMove(sq, t, 0, 0, 0, 0));
          } else if ((target > 0 ? 1 : -1) === them) {
            moves.push(encodeMove(sq, t, 0, 0, 0, 1));
          }
        }

        // Castling
        if (!capturesOnly) {
          if (us === 1 && sq === 0x74) {
            if ((castling & WK) && board[0x75] === EMPTY && board[0x76] === EMPTY && board[0x77] === ROOK) {
              if (!isSquareAttacked(0x74, -1) && !isSquareAttacked(0x75, -1) && !isSquareAttacked(0x76, -1)) {
                moves.push(encodeMove(0x74, 0x76, 0, 0, 1, 0));
              }
            }
            if ((castling & WQ) && board[0x73] === EMPTY && board[0x72] === EMPTY && board[0x71] === EMPTY && board[0x70] === ROOK) {
              if (!isSquareAttacked(0x74, -1) && !isSquareAttacked(0x73, -1) && !isSquareAttacked(0x72, -1)) {
                moves.push(encodeMove(0x74, 0x72, 0, 0, 1, 0));
              }
            }
          } else if (us === -1 && sq === 0x04) {
            if ((castling & BK) && board[0x05] === EMPTY && board[0x06] === EMPTY && board[0x07] === -ROOK) {
              if (!isSquareAttacked(0x04, 1) && !isSquareAttacked(0x05, 1) && !isSquareAttacked(0x06, 1)) {
                moves.push(encodeMove(0x04, 0x06, 0, 0, 1, 0));
              }
            }
            if ((castling & BQ) && board[0x03] === EMPTY && board[0x02] === EMPTY && board[0x01] === EMPTY && board[0x00] === -ROOK) {
              if (!isSquareAttacked(0x04, 1) && !isSquareAttacked(0x03, 1) && !isSquareAttacked(0x02, 1)) {
                moves.push(encodeMove(0x04, 0x02, 0, 0, 1, 0));
              }
            }
          }
        }
      } else {
        // Sliders: Bishop, Rook, Queen
        const offsets = type === BISHOP ? BISHOP_OFFSETS : type === ROOK ? ROOK_OFFSETS : QUEEN_OFFSETS;
        for (let i = 0; i < offsets.length; i++) {
          const off = offsets[i];
          let t = sq + off;
          while (!(t & 0x88)) {
            const target = board[t];
            if (target === EMPTY) {
              if (!capturesOnly) moves.push(encodeMove(sq, t, 0, 0, 0, 0));
            } else {
              if ((target > 0 ? 1 : -1) === them) {
                moves.push(encodeMove(sq, t, 0, 0, 0, 1));
              }
              break;
            }
            t += off;
          }
        }
      }
    }
  }
  return moves;
}

// Undo state stack (pre-allocated for speed)
const undoCaptured = new Int8Array(128);
const undoCastling = new Uint8Array(128);
const undoEp = new Int16Array(128);
const undoWKing = new Uint8Array(128);
const undoBKing = new Uint8Array(128);
let plyPtr = 0;

function makeMove(m) {
  const from = moveFrom(m);
  const to = moveTo(m);
  const promo = movePromo(m);
  const isEp = moveIsEp(m);
  const isCastle = moveIsCastle(m);

  const piece = board[from];
  const captured = board[to];

  undoCaptured[plyPtr] = captured;
  undoCastling[plyPtr] = castling;
  undoEp[plyPtr] = epSquare;
  undoWKing[plyPtr] = wKingSq;
  undoBKing[plyPtr] = bKingSq;
  plyPtr++;

  board[from] = EMPTY;
  board[to] = promo ? side * promo : piece;

  // En passant capture removes the passed pawn
  if (isEp) {
    const capSq = side === 1 ? to + 16 : to - 16;
    board[capSq] = EMPTY;
  }

  // Castling rook shift
  if (isCastle) {
    if (to === 0x76) { board[0x77] = EMPTY; board[0x75] = ROOK; }
    else if (to === 0x72) { board[0x70] = EMPTY; board[0x73] = ROOK; }
    else if (to === 0x06) { board[0x07] = EMPTY; board[0x05] = -ROOK; }
    else if (to === 0x02) { board[0x00] = EMPTY; board[0x03] = -ROOK; }
  }

  // Update king position
  if (piece === KING) wKingSq = to;
  else if (piece === -KING) bKingSq = to;

  // Update en passant square
  epSquare = -1;
  if (piece === PAWN && from - to === 32) epSquare = from - 16;
  else if (piece === -PAWN && to - from === 32) epSquare = from + 16;

  // Update castling rights
  castling &= CASTLE_MASK[from] & CASTLE_MASK[to];

  const movedSide = side;
  side = -side;

  // Legality check: our king must not be left in check
  const ourKing = movedSide === 1 ? wKingSq : bKingSq;
  if (isSquareAttacked(ourKing, -movedSide)) {
    unmakeMove(m);
    return false;
  }
  return true;
}

function unmakeMove(m) {
  plyPtr--;
  side = -side;
  const from = moveFrom(m);
  const to = moveTo(m);
  const promo = movePromo(m);
  const isEp = moveIsEp(m);
  const isCastle = moveIsCastle(m);

  const piece = promo ? side * PAWN : board[to];
  board[from] = piece;
  board[to] = undoCaptured[plyPtr];

  if (isEp) {
    const capSq = side === 1 ? to + 16 : to - 16;
    board[capSq] = -side * PAWN;
  }

  if (isCastle) {
    if (to === 0x76) { board[0x75] = EMPTY; board[0x77] = ROOK; }
    else if (to === 0x72) { board[0x73] = EMPTY; board[0x70] = ROOK; }
    else if (to === 0x06) { board[0x05] = EMPTY; board[0x07] = -ROOK; }
    else if (to === 0x02) { board[0x03] = EMPTY; board[0x00] = -ROOK; }
  }

  castling = undoCastling[plyPtr];
  epSquare = undoEp[plyPtr];
  wKingSq = undoWKing[plyPtr];
  bKingSq = undoBKing[plyPtr];
}

// Evaluate from side-to-move's perspective (in centipawns)
function evaluate() {
  let score = 0;
  let wBishops = 0;
  let bBishops = 0;
  let nonPawnMaterial = 0;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = (r << 4) | f;
      const p = board[sq];
      if (p === EMPTY) continue;
      const type = Math.abs(p);
      const val = PIECE_VALUES[type];
      if (type > PAWN && type < KING) nonPawnMaterial += val;

      if (p > 0) {
        const idx = r * 8 + f;
        score += val + (type === KING ? 0 : PST[type][idx]);
        if (type === BISHOP) wBishops++;
      } else {
        const idx = (7 - r) * 8 + f;
        score -= val + (type === KING ? 0 : PST[type][idx]);
        if (type === BISHOP) bBishops++;
      }
    }
  }

  // Tapered King PST (endgame blend as non-pawn material drops below 2600)
  const endgameFactor = Math.max(0, Math.min(1, 1 - nonPawnMaterial / 3200));
  const wIdx = (wKingSq >> 4) * 8 + (wKingSq & 7);
  const bIdx = (7 - (bKingSq >> 4)) * 8 + (bKingSq & 7);
  score += Math.round(PST_KING_MG[wIdx] * (1 - endgameFactor) + PST_KING_EG[wIdx] * endgameFactor);
  score -= Math.round(PST_KING_MG[bIdx] * (1 - endgameFactor) + PST_KING_EG[bIdx] * endgameFactor);

  // Bishop pair bonus
  if (wBishops >= 2) score += 32;
  if (bBishops >= 2) score -= 32;

  return score * side;
}

function scoreMove(m, ply, pvMove) {
  if (m === pvMove) return 2000000;
  let s = 0;
  if (moveIsCap(m)) {
    const victim = moveIsEp(m) ? PAWN : Math.abs(board[moveTo(m)]);
    const attacker = Math.abs(board[moveFrom(m)]);
    s += 1000000 + PIECE_VALUES[victim] * 10 - PIECE_VALUES[attacker];
  }
  const promo = movePromo(m);
  if (promo) s += 900000 + PIECE_VALUES[promo];
  if (m === killers[ply][0]) s += 800000;
  else if (m === killers[ply][1]) s += 700000;
  if (moveIsCastle(m)) s += 50000;
  return s;
}

function sortMoves(moves, ply, pvMove) {
  const scores = new Int32Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    scores[i] = scoreMove(moves[i], ply, pvMove);
  }
  // Insertion sort is faster than Array.sort for <= 45 chess moves
  for (let i = 1; i < moves.length; i++) {
    const m = moves[i];
    const sc = scores[i];
    let j = i - 1;
    while (j >= 0 && scores[j] < sc) {
      moves[j + 1] = moves[j];
      scores[j + 1] = scores[j];
      j--;
    }
    moves[j + 1] = m;
    scores[j + 1] = sc;
  }
}

function quiescence(alpha, beta, qPly) {
  nodes++;
  if ((nodes & 4095) === 0 && performance.now() > deadline) {
    searchAborted = true;
    return 0;
  }

  const standPat = evaluate();
  if (standPat >= beta) return beta;
  if (standPat > alpha) alpha = standPat;
  if (qPly >= 6) return alpha;

  // Delta pruning for hopeless capture lines
  if (standPat + 1000 < alpha) return alpha;

  const captures = generateMoves(true);
  sortMoves(captures, 60, 0);

  for (let i = 0; i < captures.length; i++) {
    const m = captures[i];
    if (!makeMove(m)) continue;
    const score = -quiescence(-beta, -alpha, qPly + 1);
    unmakeMove(m);
    if (searchAborted) return 0;
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

function alphaBeta(depth, alpha, beta, ply) {
  nodes++;
  if ((nodes & 4095) === 0 && performance.now() > deadline) {
    searchAborted = true;
    return 0;
  }

  if (depth <= 0) {
    return quiescence(alpha, beta, 0);
  }

  const moves = generateMoves(false);
  sortMoves(moves, ply, 0);

  let legalCount = 0;
  let bestScore = -INF;

  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    if (!makeMove(m)) continue;
    legalCount++;

    const score = -alphaBeta(depth - 1, -beta, -alpha, ply + 1);
    unmakeMove(m);

    if (searchAborted) return 0;

    if (score > bestScore) {
      bestScore = score;
      if (score > alpha) {
        alpha = score;
        if (alpha >= beta) {
          if (!moveIsCap(m)) {
            killers[ply][1] = killers[ply][0];
            killers[ply][0] = m;
          }
          return beta;
        }
      }
    }
  }

  if (legalCount === 0) {
    const ourKing = side === 1 ? wKingSq : bKingSq;
    if (isSquareAttacked(ourKing, -side)) {
      return -MATE_SCORE + ply;
    }
    return 0; // Stalemate
  }

  return bestScore;
}

/**
 * Search root position with Iterative Deepening + Multi-PV Top 5 tracking.
 * Uses chess.js to strictly generate and label all legal root moves.
 */
function searchBestMoves(fen, targetDepth = 3, maxTimeMs = 4500) {
  const startTime = performance.now();
  const chess = new Chess(fen);
  const legalVerbose = chess.moves({ verbose: true });

  if (legalVerbose.length === 0) {
    const inCheck = chess.inCheck();
    const scoreWhite = inCheck ? (chess.turn() === 'w' ? -MATE_SCORE : MATE_SCORE) : 0;
    return {
      bestMove: null,
      evalCp: scoreWhite,
      topMoves: [],
      depth: 0,
      nodes: 1,
      timeMs: 0,
    };
  }

  loadFen(fen);
  for (let i = 0; i < killers.length; i++) {
    killers[i][0] = 0;
    killers[i][1] = 0;
  }

  // Map chess.js verbose moves into encoded 0x88 root candidates
  const rootCandidates = legalVerbose.map((mv) => {
    const from = algToSq(mv.from);
    const to = algToSq(mv.to);
    const promo = promoCharToCode(mv.promotion);
    const isEp = mv.flags.includes('e') ? 1 : 0;
    const isCastle = (mv.flags.includes('k') || mv.flags.includes('q')) ? 1 : 0;
    const isCap = (mv.flags.includes('c') || isEp) ? 1 : 0;
    return {
      uci: mv.from + mv.to + (mv.promotion || ''),
      san: mv.san,
      from: mv.from,
      to: mv.to,
      promotion: mv.promotion || '',
      encoded: encodeMove(from, to, promo, isEp, isCastle, isCap),
      score: 0,
    };
  });

  // Single legal move fast path (still evaluate depth 1 for accurate eval bar)
  const effectiveDepth = rootCandidates.length === 1 ? Math.min(2, targetDepth) : targetDepth;

  nodes = 0;
  searchAborted = false;
  deadline = startTime + maxTimeMs;

  let completedDepth = 0;
  let lastCompletedResults = null;

  for (let d = 1; d <= effectiveDepth; d++) {
    const depthScores = [];
    // Multi-PV window: keep exact scores for at least top 5 legal moves
    const topK = Math.min(5, rootCandidates.length);
    const topScores = [];

    for (let i = 0; i < rootCandidates.length; i++) {
      const cand = rootCandidates[i];
      if (!makeMove(cand.encoded)) continue;

      // Keep window wide enough so top 5 moves get exact scores
      let alpha = -INF;
      if (topScores.length >= topK) {
        alpha = topScores[topK - 1] - 1;
      }

      const score = -alphaBeta(d - 1, -INF, -alpha, 1);
      unmakeMove(cand.encoded);

      if (searchAborted) break;

      depthScores.push({ cand, score });
      // Maintain sorted topScores descending
      topScores.push(score);
      topScores.sort((a, b) => b - a);
      if (topScores.length > topK) topScores.length = topK;
    }

    if (searchAborted && lastCompletedResults) {
      break;
    }

    // Sort candidates by score descending for next iteration's move ordering
    depthScores.sort((a, b) => b.score - a.score);
    for (let i = 0; i < depthScores.length; i++) {
      rootCandidates[i] = depthScores[i].cand;
      rootCandidates[i].score = depthScores[i].score;
    }

    completedDepth = d;
    lastCompletedResults = rootCandidates.slice(0, 5).map((c) => ({
      uci: c.uci,
      san: c.san,
      from: c.from,
      to: c.to,
      promotion: c.promotion,
      // Convert score to White's perspective for HUD/eval consistency
      evalCp: c.score * side,
      sideScore: c.score,
    }));

    // Stop early if forced mate found
    if (Math.abs(rootCandidates[0].score) > MATE_SCORE - 100) {
      break;
    }
  }

  const topMoves = lastCompletedResults || rootCandidates.slice(0, 5).map((c) => ({
    uci: c.uci,
    san: c.san,
    from: c.from,
    to: c.to,
    promotion: c.promotion,
    evalCp: c.score * side,
    sideScore: c.score,
  }));

  return {
    bestMove: topMoves[0] || null,
    evalCp: topMoves[0] ? topMoves[0].evalCp : 0,
    topMoves,
    depth: completedDepth,
    nodes,
    timeMs: Math.round(performance.now() - startTime),
  };
}

function quickEvaluate(fen) {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) {
    return chess.turn() === 'w' ? -MATE_SCORE : MATE_SCORE;
  }
  if (chess.isDraw()) return 0;
  loadFen(fen);
  nodes = 0;
  searchAborted = false;
  deadline = performance.now() + 500;
  // 2-ply quick eval so eval bar reacts instantaneously to human tactical blunders/hanging pieces
  const scoreSide = alphaBeta(2, -INF, INF, 0);
  return scoreSide * side;
}

self.onmessage = (event) => {
  const { id, type, fen, depth, maxTimeMs } = event.data;
  try {
    if (type === 'search') {
      const result = searchBestMoves(fen, depth ?? 3, maxTimeMs ?? 4500);
      self.postMessage({ id, type: 'searchResult', result });
    } else if (type === 'eval') {
      const evalCp = quickEvaluate(fen);
      self.postMessage({ id, type: 'evalResult', evalCp });
    }
  } catch (err) {
    self.postMessage({ id, type: 'error', error: err?.message || String(err) });
  }
};
