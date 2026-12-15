import { Chess } from 'chess.js';

const SETTINGS_STORAGE_KEY = 'thermal_chess_ui_settings_v2';
const MATCH_STORAGE_KEY = 'thermal_chess_saved_match_v2';

export const DEFAULT_UI_SETTINGS = {
  showEvalBar: true,
  showHintBtn: false,
  showLegalHighlights: false,
  showCapturedPieces: false,
};

export function loadUiSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_UI_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_UI_SETTINGS,
      showEvalBar: parsed.showEvalBar !== undefined ? Boolean(parsed.showEvalBar) : true,
      showHintBtn: Boolean(parsed.showHintBtn),
      showLegalHighlights: Boolean(parsed.showLegalHighlights),
      showCapturedPieces: Boolean(parsed.showCapturedPieces),
    };
  } catch {
    return { ...DEFAULT_UI_SETTINGS };
  }
}

export function saveUiSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveActiveMatch(payload) {
  try {
    localStorage.setItem(MATCH_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSavedMatch() {
  try {
    const raw = localStorage.getItem(MATCH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.fen !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSavedMatch() {
  try {
    localStorage.removeItem(MATCH_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

const MATERIAL_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_ORDER = { q: 0, r: 1, b: 2, n: 3, p: 4 };
const WHITE_GLYPHS = { q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' };
const BLACK_GLYPHS = { q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const PIECE_NAMES = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};
const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5']);
const EXTENDED_CENTER = new Set(['c3', 'd3', 'e3', 'f3', 'c4', 'f4', 'c5', 'f5', 'c6', 'd6', 'e6', 'f6']);

/**
 * Compute captured pieces for both sides and current board material advantage (+N).
 */
export function computeCapturedAndMaterial(chess) {
  const byWhite = []; // black pieces captured by White
  const byBlack = []; // white pieces captured by Black

  const history = chess.history({ verbose: true });
  if (history.length > 0) {
    for (const mv of history) {
      if (mv.captured) {
        if (mv.color === 'w') byWhite.push(mv.captured);
        else byBlack.push(mv.captured);
      }
    }
  } else {
    // Fallback when loaded from raw FEN without move history
    const startCounts = { p: 8, n: 2, b: 2, r: 2, q: 1 };
    const wCounts = { p: 0, n: 0, b: 0, r: 0, q: 0 };
    const bCounts = { p: 0, n: 0, b: 0, r: 0, q: 0 };
    for (const row of chess.board()) {
      for (const cell of row) {
        if (!cell || cell.type === 'k') continue;
        if (cell.color === 'w') wCounts[cell.type]++;
        else bCounts[cell.type]++;
      }
    }
    for (const t of ['q', 'r', 'b', 'n', 'p']) {
      for (let i = 0; i < Math.max(0, startCounts[t] - bCounts[t]); i++) byWhite.push(t);
      for (let i = 0; i < Math.max(0, startCounts[t] - wCounts[t]); i++) byBlack.push(t);
    }
  }

  byWhite.sort((a, b) => PIECE_ORDER[a] - PIECE_ORDER[b]);
  byBlack.sort((a, b) => PIECE_ORDER[a] - PIECE_ORDER[b]);

  let whiteMaterial = 0;
  let blackMaterial = 0;
  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell) continue;
      const val = MATERIAL_VALUE[cell.type] || 0;
      if (cell.color === 'w') whiteMaterial += val;
      else blackMaterial += val;
    }
  }

  const diff = whiteMaterial - blackMaterial;
  return {
    capturedByWhite: byWhite.map((t) => BLACK_GLYPHS[t]).join(''),
    capturedByBlack: byBlack.map((t) => WHITE_GLYPHS[t]).join(''),
    leadWhite: diff > 0 ? diff : 0,
    leadBlack: diff < 0 ? -diff : 0,
  };
}

/**
 * Generate a brief one-line plain-English tactical explanation for an engine hint move.
 */
export function explainHintMove(chess, bestMove) {
  if (!bestMove) return 'No legal moves available.';

  const before = new Chess(chess.fen());
  const mover = before.get(bestMove.from);
  const side = before.turn();
  const opp = side === 'w' ? 'b' : 'w';
  const pieceName = mover ? PIECE_NAMES[mover.type] : 'piece';
  const wasAttacked = typeof before.isAttacked === 'function' ? before.isAttacked(bestMove.from, opp) : false;

  const after = new Chess(chess.fen());
  const applied = after.move({
    from: bestMove.from,
    to: bestMove.to,
    promotion: bestMove.promotion || undefined,
  });

  if (!applied) {
    return `Play ${bestMove.san} (${bestMove.from} → ${bestMove.to}) to strengthen your position.`;
  }

  const moveTag = `${applied.san} (${applied.from} → ${applied.to})`;

  if (after.isCheckmate()) {
    return `Play ${moveTag} to deliver checkmate immediately.`;
  }

  if (applied.flags.includes('k')) {
    return `Castle kingside (${applied.san}) to tuck your king to safety and activate your rook.`;
  }
  if (applied.flags.includes('q')) {
    return `Castle queenside (${applied.san}) to shelter your king and centralize your rook.`;
  }

  if (applied.promotion) {
    const promoName = PIECE_NAMES[applied.promotion] || 'queen';
    return `Promote your pawn to a ${promoName} with ${moveTag} for a decisive advantage.`;
  }

  if (applied.captured) {
    const victimName = PIECE_NAMES[applied.captured] || 'piece';
    if (after.inCheck()) {
      return `Capture the ${victimName} with check via ${moveTag} to seize the initiative.`;
    }
    const gain = (MATERIAL_VALUE[applied.captured] || 0) - (MATERIAL_VALUE[applied.piece] || 0);
    if (gain >= 1) {
      return `Win the ${victimName} on ${applied.to} with ${moveTag} to gain material.`;
    }
    return `Capture the ${victimName} on ${applied.to} with ${moveTag} to open lines and stay active.`;
  }

  if (after.inCheck()) {
    return `Play ${moveTag} to put the enemy king in check and keep the pressure on.`;
  }

  if (wasAttacked && applied.piece !== 'p') {
    return `Move your ${pieceName} with ${moveTag} to escape attack and stay active.`;
  }

  // Check if the moved piece now threatens valuable enemy pieces
  const threats = [];
  const board = after.board();
  const oppSideChess = new Chess(after.fen());
  // Inspect squares attacked by our moved piece using pseudo-legal moves from the new square
  const fenParts = after.fen().split(' ');
  fenParts[1] = side;
  fenParts[3] = '-';
  try {
    oppSideChess.load(fenParts.join(' '));
    const followUps = oppSideChess.moves({ square: applied.to, verbose: true });
    for (const fm of followUps) {
      if (fm.captured && fm.captured !== 'p') {
        threats.push(PIECE_NAMES[fm.captured]);
      }
    }
  } catch {
    // Ignore edge cases where flipped-turn FEN isn't legal (e.g. opponent king in check)
  }

  if (threats.length >= 2) {
    return `Play ${moveTag} to fork the opponent's ${threats[0]} and ${threats[1]}.`;
  }
  if (threats.length === 1) {
    return `Play ${moveTag} to attack the opponent's ${threats[0]} and gain tempo.`;
  }

  // Opening development & center control
  const homeRank = side === 'w' ? '1' : '8';
  if ((applied.piece === 'n' || applied.piece === 'b') && applied.from[1] === homeRank) {
    return `Develop your ${pieceName} with ${moveTag} to control key squares.`;
  }

  if (CENTER_SQUARES.has(applied.to)) {
    return `Play ${moveTag} to claim central space and strengthen board control.`;
  }

  if (applied.piece === 'r') {
    const fileIdx = applied.to.charCodeAt(0) - 97;
    let hasOwnPawn = false;
    for (let r = 0; r < 8; r++) {
      const cell = board[r][fileIdx];
      if (cell && cell.type === 'p' && cell.color === side) {
        hasOwnPawn = true;
        break;
      }
    }
    if (!hasOwnPawn) {
      return `Slide your rook with ${moveTag} to command an open file.`;
    }
  }

  if (EXTENDED_CENTER.has(applied.to)) {
    return `Play ${moveTag} to improve piece activity toward the center.`;
  }

  return `Play ${moveTag} to improve coordination and thermal board control.`;
}
