import './styles/main.css';
import { Chess } from 'chess.js';
import { ChessScene } from './scene/chessScene.js';
import { EngineClient } from './engine/engineClient.js';
import { computeThermalField } from './engine/thermalField.js';
import { SoundEngine } from './audio/soundEngine.js';
import {
  chooseMoveWithLLM,
  loadLlmConfig,
  saveLlmConfig,
} from './ai/llmLayer.js';
import { MultiplayerClient } from './net/multiplayer.js';
import { HudController } from './ui/hud.js';
import {
  clearSavedMatch,
  computeCapturedAndMaterial,
  explainHintMove,
  loadSavedMatch,
  loadUiSettings,
  saveActiveMatch,
  saveUiSettings,
} from './engine/chessHelpers.js';

const ARENA_SPEED_MS = {
  slow: 1400,
  med: 600,
  fast: 120,
};

/**
 * Thermal Chess — Main Application Orchestrator
 * Connects Three.js 3D scene, GLSL Thermal Control Field, Web Worker chess engine,
 * optional Dual-Brain LLM layer, procedural Web Audio synth, and PeerJS multiplayer.
 */

class ThermalChessApp {
  constructor() {
    this.chess = new Chess();
    this.engine = new EngineClient();
    this.sound = new SoundEngine();
    this.llmConfig = loadLlmConfig();
    this.uiSettings = loadUiSettings();

    // Game State
    this.mode = 'solo'; // 'solo' | 'arena' | 'multi'
    this.engineDepth = 3;
    this.humanColor = 'w';
    this.selectedSquare = null;
    this.legalTargets = [];
    this.lastMove = null;
    this.hintMove = null;
    this.hintThinking = false;
    this.lastEvalCp = 0;
    this.aiThinking = false;
    this.gameToken = 0;
    this.llmAbort = null;

    // PWA Install Prompt
    this.deferredInstallPrompt = null;

    // AI vs AI Arena State
    this.arenaRunning = false;
    this.arenaTimer = null;
    this.arenaSpeed = 'med';
    this.arenaConfig = {
      whiteBrain: 'engine:3',
      whitePersona: 'Positional',
      blackBrain: 'engine:3',
      blackPersona: 'Aggressive',
    };

    // 1. Initialize HUD
    this.hud = new HudController({
      onModeChange: (mode) => this.setMode(mode),
      onChallengeFriend: () => this.startHostRoom(),
      onDisconnectRoom: () => this.leaveMultiplayer(),
      onFlipBoard: () => this.flipBoard(),
      onResetGame: () => this.resetGame(true, { clearStorage: true }),
      onToggleMute: () => {
        const muted = this.sound.toggleMute();
        this.hud.setMutedUI(muted);
        this.hud.showToast(muted ? 'Audio muted' : 'Audio enabled');
      },
      onDepthChange: (depth) => {
        this.engineDepth = depth;
        this.hud.showToast(`Engine depth set to ${depth}`);
      },
      onLlmConfigPatch: (patch) => {
        this.llmConfig = { ...this.llmConfig, ...patch };
        saveLlmConfig(this.llmConfig);
        this.hud.syncLlmConfigUI(this.llmConfig);
      },
      onApiKeyChange: (provider, key) => {
        this.llmConfig.apiKeys[provider] = key;
        saveLlmConfig(this.llmConfig);
      },
      onArenaConfigChange: (cfg) => {
        this.arenaConfig = cfg;
        this._refreshArenaLabel();
      },
      onArenaToggle: () => this.toggleArena(),
      onArenaStep: () => this.stepArenaOnce(),
      onArenaSpeedChange: (speed) => {
        if (ARENA_SPEED_MS[speed] !== undefined) {
          this.arenaSpeed = speed;
        }
      },
      onRequestHint: () => this.requestHint(),
      onSettingsChange: (patch) => this._updateUiSettings(patch),
      onInstallApp: () => this.handleInstallApp(),
      onThermalIntensityChange: (val) => this.scene.setThermalIntensity(val),
    });

    this.hud.setMutedUI(this.sound.muted);
    this.hud.setDepthUI(this.engineDepth);
    this.hud.setArenaSpeedUI(this.arenaSpeed);
    this.hud.syncLlmConfigUI(this.llmConfig);
    this.hud.syncSettingsUI(this.uiSettings);
    this._refreshArenaLabel();

    // 2. Initialize 3D Three.js Scene
    const container = document.getElementById('canvas-container');
    this.scene = new ChessScene(container, {
      onSquareClick: (sq) => this.handleSquareClick(sq),
    });

    // Unlock Web Audio on first user interaction
    window.addEventListener('pointerdown', () => this.sound.unlock(), { once: true });

    // Capture native PWA install prompt & register lightweight service worker
    this._setupPwaInstall();

    // 3. Initialize PeerJS Multiplayer
    this.multi = new MultiplayerClient({
      onStatus: (state, message) => {
        this.hud.setMultiplayerUI({
          statusText: message,
          connected: state === 'connected',
          active: state !== 'disconnected' && state !== 'error',
        });
        if (this.mode === 'multi') {
          this._updateTurnPill();
        }
      },
      onConnected: ({ myColor }) => {
        this.mode = 'multi';
        this.hud.setModeUI('multi');
        this.humanColor = myColor;
        this.resetGame(false);
        this.scene.setOrientation(myColor);
        this.hud.setBoardFlipped(myColor === 'b');
        this.hud.showToast(`Opponent joined! You play ${myColor === 'w' ? 'White' : 'Black'}.`);
      },
      onMove: (uci) => this._handleRemoteUciMove(uci),
      onReset: () => {
        this.resetGame(false, { clearStorage: true });
        this.hud.showToast('Opponent reset the board');
      },
      onDisconnected: () => {
        this.hud.showToast('Opponent disconnected');
      },
      onError: (msg) => {
        this.hud.showToast(`Multiplayer: ${msg}`);
      },
    });

    // 4. Auto-join ?room=ID if present; otherwise restore any auto-saved match
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam) {
      this.mode = 'multi';
      this.humanColor = 'b';
      this.hud.setModeUI('multi');
      this.scene.syncBoard(this.chess);
      this.scene.setOrientation('b', true);
      this.hud.setBoardFlipped(true);
      this._refreshCapturedPieces();
      this._refreshThermalAndHighlights();
      this._updateTurnPill();
      this.multi.joinRoom(roomParam);
      this.hud.showToast(`Joining room ${roomParam} as Black...`);
    } else if (!this._restoreSavedMatch()) {
      this.scene.syncBoard(this.chess);
      this._refreshCapturedPieces();
      this._refreshThermalAndHighlights();
      this._updateTurnPill();
    }
  }

  setMode(newMode) {
    if (newMode === this.mode) return;
    this._cancelPendingAI();
    this.arenaRunning = false;
    clearTimeout(this.arenaTimer);

    if (this.mode === 'multi' && newMode !== 'multi') {
      this.multi.disconnect();
      this.hud.setMultiplayerUI({
        statusText: 'Offline — click below to generate an invite link.',
        connected: false,
        active: false,
      });
    }

    this.mode = newMode;
    this.hud.setModeUI(newMode);

    if (newMode === 'solo') {
      this.humanColor = 'w';
      this.scene.setOrientation('w');
      this.hud.setBoardFlipped(false);
      this.resetGame(false, { clearStorage: true });
    } else if (newMode === 'arena') {
      this.resetGame(false, { clearStorage: true });
      this._refreshArenaLabel();
      this.hud.setArenaState({ running: false });
      this.hud.setCommentary({
        badge: 'AI ARENA READY',
        telemetry: 'Dual-Brain Autonomous Mode',
        text: 'Press Start Match or Step to watch two AI brains clash across the thermal field.',
      });
    } else if (newMode === 'multi') {
      this.hud.setDrawerOpen(true);
      this.hud.showToast('Click "Challenge Friend" to generate your room link');
    }
  }

  startHostRoom() {
    this._cancelPendingAI();
    this.arenaRunning = false;
    clearTimeout(this.arenaTimer);

    this.mode = 'multi';
    this.humanColor = 'w';
    this.hud.setModeUI('multi');
    this.resetGame(false);
    this.scene.setOrientation('w');
    this.hud.setBoardFlipped(false);

    const { inviteUrl } = this.multi.hostRoom();
    this.hud.setMultiplayerUI({
      statusText: 'Waiting for opponent to open invite link...',
      connected: false,
      inviteUrl,
      active: true,
    });

    navigator.clipboard?.writeText(inviteUrl).then(
      () => this.hud.showToast('Challenge link copied to clipboard!'),
      () => this.hud.showToast('Challenge link created — copy it in Settings'),
    );
  }

  leaveMultiplayer() {
    this.multi.disconnect();
    // Clean ?room= param from URL without reloading
    if (window.location.search.includes('room=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    this.hud.setMultiplayerUI({
      statusText: 'Disconnected from room.',
      connected: false,
      active: false,
    });
    this.setMode('solo');
  }

  flipBoard() {
    const orientation = this.scene.flipBoard();
    this.hud.setBoardFlipped(orientation === 'b');
  }

  resetGame(notifyPeer = false, { clearStorage = false } = {}) {
    this._cancelPendingAI();
    this.arenaRunning = false;
    clearTimeout(this.arenaTimer);

    if (clearStorage) {
      clearSavedMatch();
    }

    this.chess.reset();
    this.selectedSquare = null;
    this.legalTargets = [];
    this.lastMove = null;
    this.hintMove = null;
    this.lastEvalCp = 0;

    this.scene.syncBoard(this.chess);
    this.scene.setEvalBalance(0);
    this.hud.setEvaluation(0);
    this.hud.renderHistory([]);
    this._refreshCapturedPieces();
    this._refreshThermalAndHighlights();
    this._updateTurnPill();

    if (this.mode === 'arena') {
      this.hud.setArenaState({ running: false });
    }

    this.hud.setCommentary({
      badge: `ENGINE · D${this.engineDepth}`,
      telemetry: 'Position reset',
      text: 'Board calibrated. Thermal equilibrium restored.',
    });

    if (notifyPeer && this.mode === 'multi' && this.multi.connected) {
      this.multi.sendReset();
    }
  }

  _updateUiSettings(patch) {
    this.uiSettings = { ...this.uiSettings, ...patch };
    saveUiSettings(this.uiSettings);
    this.hud.syncSettingsUI(this.uiSettings);
    if (!this.uiSettings.showHintBtn && this.hintMove) {
      this.hintMove = null;
    }
    if (this.uiSettings.showCapturedPieces) {
      this._refreshCapturedPieces();
    }
    this._refreshThermalAndHighlights();
  }

  _refreshCapturedPieces() {
    const data = computeCapturedAndMaterial(this.chess);
    this.hud.renderCaptured(data);
  }

  _persistMatchState() {
    if (this.chess.history().length === 0) return;
    saveActiveMatch({
      mode: this.mode,
      pgn: this.chess.pgn(),
      fen: this.chess.fen(),
      history: this.chess.history(),
      lastMove: this.lastMove,
      lastEvalCp: this.lastEvalCp,
      humanColor: this.humanColor,
      engineDepth: this.engineDepth,
      savedAt: Date.now(),
    });
  }

  _restoreSavedMatch() {
    const saved = loadSavedMatch();
    if (!saved) return false;

    const restoredMode = saved.mode === 'arena' ? 'arena' : 'solo';
    const temp = new Chess();
    let loaded = false;
    if (saved.pgn) {
      try {
        temp.loadPgn(saved.pgn);
        loaded = true;
      } catch {
        loaded = false;
      }
    }
    if (!loaded && saved.fen) {
      try {
        temp.load(saved.fen);
        loaded = true;
      } catch {
        loaded = false;
      }
    }
    if (!loaded || temp.history().length === 0) {
      return false;
    }

    this.chess = temp;
    this.mode = restoredMode;
    this.humanColor = saved.humanColor === 'b' ? 'b' : 'w';
    if ([2, 3, 4].includes(saved.engineDepth)) {
      this.engineDepth = saved.engineDepth;
    }
    this.lastMove = saved.lastMove || null;
    this.lastEvalCp = typeof saved.lastEvalCp === 'number' ? saved.lastEvalCp : 0;

    this.hud.setModeUI(this.mode);
    this.hud.setDepthUI(this.engineDepth);
    this.hud.setEvaluation(this.lastEvalCp);
    this.hud.renderHistory(this.chess.history());
    this.scene.syncBoard(this.chess);
    this.scene.setOrientation(this.humanColor, true);
    this.hud.setBoardFlipped(this.humanColor === 'b');
    this.scene.setEvalBalance(Math.tanh(this.lastEvalCp / 550));
    this._refreshCapturedPieces();
    this._refreshThermalAndHighlights();
    this._updateTurnPill();

    if (this.mode === 'arena') {
      this._refreshArenaLabel();
      this.hud.setArenaState({ running: false });
    }

    const plyCount = this.chess.history().length;
    this.hud.setCommentary({
      badge: 'MATCH RESTORED',
      telemetry: `${plyCount} ${plyCount === 1 ? 'ply' : 'plies'} recovered`,
      text: 'Resumed your saved match automatically. Click Reset anytime to start fresh.',
    });
    this.hud.showToast(`Restored saved match (${plyCount} moves)`);

    // If phone slept during Solo AI's turn, resume AI reply automatically
    if (this.mode === 'solo' && !this.chess.isGameOver() && this.chess.turn() !== this.humanColor) {
      this._triggerSoloAiTurn();
    }

    return true;
  }

  async requestHint() {
    if (this.hintThinking || this.aiThinking || this.chess.isGameOver()) return;
    if (this.mode === 'multi') {
      this.hud.showToast('Hints are disabled in 2P Link matches');
      return;
    }
    if (this.mode === 'arena') {
      this.hud.showToast('Switch to Solo vs AI to request a hint');
      return;
    }
    if (this.chess.turn() !== this.humanColor) return;

    const token = this.gameToken;
    this.hintThinking = true;
    this.hud.setHintBusy(true);

    try {
      const result = await this.engine.search(this.chess.fen(), Math.min(3, this.engineDepth), 2400);
      if (token !== this.gameToken) return;

      if (!result || !result.bestMove) {
        this.hud.showToast('No hint available for this position');
        return;
      }

      const best = result.bestMove;
      this.hintMove = { from: best.from, to: best.to };
      this._refreshThermalAndHighlights();

      const explanation = explainHintMove(this.chess, best);
      this.hud.setCommentary({
        badge: 'TACTICAL HINT',
        telemetry: `${best.from} → ${best.to} · ${best.san}`,
        text: explanation,
        accent: 'cryo',
      });
    } catch (err) {
      if (err?.message !== 'ABORTED') {
        this.hud.showToast(`Hint failed: ${err?.message || err}`);
      }
    } finally {
      this.hintThinking = false;
      this.hud.setHintBusy(false);
    }
  }

  _setupPwaInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e;
    });

    window.addEventListener('appinstalled', () => {
      this.deferredInstallPrompt = null;
      this.hud.showInstallTooltip('');
      this.hud.showToast('Thermal Chess added to Home Screen!');
    });

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {
          // Ignore SW registration errors in restricted contexts
        });
      });
    }
  }

  async handleInstallApp() {
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

    if (isStandalone) {
      this.hud.showInstallTooltip('Thermal Chess is already installed on your Home Screen.');
      this.hud.showToast('Already running in standalone mode');
      return;
    }

    if (this.deferredInstallPrompt) {
      this.hud.showInstallTooltip('');
      const promptEvent = this.deferredInstallPrompt;
      this.deferredInstallPrompt = null;
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice.catch(() => ({ outcome: 'dismissed' }));
      if (choice?.outcome === 'accepted') {
        this.hud.showToast('Installing Thermal Chess...');
      }
      return;
    }

    const ua = navigator.userAgent || '';
    const isIos =
      /iPad|iPhone|iPod/i.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    if (isIos) {
      this.hud.showInstallTooltip(
        '<strong>1.</strong> Tap <strong>Share</strong> in Safari&apos;s toolbar &nbsp;→&nbsp; <strong>2.</strong> Tap <strong>Add to Home Screen</strong>.',
      );
    } else {
      this.hud.showInstallTooltip(
        'Open your browser menu and select <strong>Install app</strong> / <strong>Add to Home Screen</strong> (on iOS Safari: tap <strong>Share</strong> → <strong>Add to Home Screen</strong>).',
      );
    }
  }

  _cancelPendingAI() {
    this.gameToken++;
    this.aiThinking = false;
    this.hintThinking = false;
    this.hud.setHintBusy(false);
    if (this.llmAbort) {
      this.llmAbort.abort();
      this.llmAbort = null;
    }
    this.engine.abortAll();
  }

  _canHumanInteract() {
    if (this.chess.isGameOver() || this.aiThinking) return false;
    if (this.mode === 'arena') return false;
    if (this.mode === 'solo') return this.chess.turn() === this.humanColor;
    if (this.mode === 'multi') {
      return this.multi.connected && this.chess.turn() === this.humanColor;
    }
    return false;
  }

  async handleSquareClick(sq) {
    if (!this._canHumanInteract()) return;

    // 1. If a piece is already selected and clicked square is a legal destination -> move!
    if (this.selectedSquare) {
      const matchingMoves = this.legalTargets.filter((m) => m.to === sq);
      if (matchingMoves.length > 0) {
        let promotion = undefined;
        if (matchingMoves.some((m) => m.promotion)) {
          promotion = await this.hud.askPromotion();
        }
        const moveObj = this.chess.move({
          from: this.selectedSquare,
          to: sq,
          promotion,
        });
        if (moveObj) {
          this.selectedSquare = null;
          this.legalTargets = [];
          this._afterMoveApplied(moveObj, { source: 'human' });

          if (this.mode === 'multi' && this.multi.connected) {
            const uci = moveObj.from + moveObj.to + (moveObj.promotion || '');
            this.multi.sendMove(uci);
          } else if (this.mode === 'solo' && !this.chess.isGameOver()) {
            this._triggerSoloAiTurn();
          }
          return;
        }
      }
    }

    // 2. Clicking same square deselects
    if (this.selectedSquare === sq) {
      this.selectedSquare = null;
      this.legalTargets = [];
      this._refreshThermalAndHighlights();
      return;
    }

    // 3. Otherwise select a friendly piece of side-to-move
    const piece = this.chess.get(sq);
    if (piece && piece.color === this.chess.turn()) {
      this.selectedSquare = sq;
      this.legalTargets = this.chess.moves({ square: sq, verbose: true });
      this.sound.playSelect();
    } else {
      this.selectedSquare = null;
      this.legalTargets = [];
    }
    this._refreshThermalAndHighlights();
  }

  _handleRemoteUciMove(uci) {
    if (this.mode !== 'multi') return;
    if (this.chess.turn() === this.humanColor) return; // Ignore out-of-turn messages

    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4] : undefined;

    // Strict validation through chess.js on receiving client
    let moveObj = null;
    try {
      moveObj = this.chess.move({ from, to, promotion });
    } catch {
      moveObj = null;
    }

    if (!moveObj) {
      this.hud.showToast(`Rejected illegal remote move: ${uci}`);
      return;
    }

    this.selectedSquare = null;
    this.legalTargets = [];
    this._afterMoveApplied(moveObj, { source: 'remote' });
  }

  _afterMoveApplied(moveObj, { source, knownEvalCp = null }) {
    this.lastMove = { from: moveObj.from, to: moveObj.to };
    this.hintMove = null;
    this.scene.animateMove(moveObj, this.chess);

    // Tactile sound effects
    if (this.chess.isCheckmate()) {
      this.sound.playCapture();
      setTimeout(() => this.sound.playGameOver(true), 140);
    } else if (this.chess.isDraw()) {
      this.sound.playMove();
      setTimeout(() => this.sound.playGameOver(false), 140);
    } else if (this.chess.inCheck()) {
      if (moveObj.captured) this.sound.playCapture();
      else this.sound.playMove();
      setTimeout(() => this.sound.playCheck(), 90);
    } else if (moveObj.captured) {
      this.sound.playCapture();
    } else {
      this.sound.playMove();
    }

    this.hud.renderHistory(this.chess.history());
    this._refreshCapturedPieces();
    this._refreshThermalAndHighlights();
    this._updateTurnPill();

    // Update live eval bar & trigger eval-swing thermal shockwaves + synth distortion
    if (knownEvalCp !== null) {
      this._applyEvaluationUpdate(knownEvalCp);
    } else if (!this.chess.isGameOver()) {
      const token = this.gameToken;
      this.engine.evaluate(this.chess.fen()).then((cp) => {
        if (token !== this.gameToken) return;
        this._applyEvaluationUpdate(cp);
      }).catch(() => {});
    } else if (this.chess.isCheckmate()) {
      const winnerEval = this.chess.turn() === 'w' ? -30000 : 30000;
      this._applyEvaluationUpdate(winnerEval);
    }

    // Auto-save active match state after every move
    this._persistMatchState();

    if (source === 'human' && !this.chess.isGameOver() && this.mode === 'multi') {
      this.hud.setCommentary({
        badge: '2P LINK · SENT',
        telemetry: `UCI ${moveObj.from}${moveObj.to}${moveObj.promotion || ''}`,
        text: `Played ${moveObj.san}. Waiting for opponent...`,
      });
    } else if (source === 'remote') {
      this.hud.setCommentary({
        badge: '2P LINK · RECEIVED',
        telemetry: `UCI ${moveObj.from}${moveObj.to}${moveObj.promotion || ''}`,
        text: `Opponent played ${moveObj.san}. Your turn!`,
        accent: 'ember',
      });
    }
  }

  _applyEvaluationUpdate(newEvalCp) {
    const prev = this.lastEvalCp;
    this.lastEvalCp = newEvalCp;

    this.hud.setEvaluation(newEvalCp);
    const normalizedBalance = Math.tanh(newEvalCp / 550);
    this.scene.setEvalBalance(normalizedBalance);

    if (this.chess.history().length > 0) {
      this._persistMatchState();
    }

    // Detect major evaluation swings (>= 160cp shift) -> GLSL shockwave + Web Audio synth distortion
    const clampedPrev = Math.max(-1500, Math.min(1500, prev));
    const clampedNew = Math.max(-1500, Math.min(1500, newEvalCp));
    const delta = clampedNew - clampedPrev;

    if (Math.abs(delta) >= 160) {
      const mag = Math.min(1.0, Math.abs(delta) / 500);
      this.scene.triggerEvalSwing(mag, normalizedBalance);
      this.sound.playEvalSwing(delta);
    }
  }

  _refreshThermalAndHighlights() {
    const { pressure, contention } = computeThermalField(this.chess);
    this.scene.setThermalField(pressure, contention);

    let checkSquare = null;
    if (this.chess.inCheck()) {
      const turn = this.chess.turn();
      const board = this.chess.board();
      for (let r = 0; r < 8; r++) {
        for (let f = 0; f < 8; f++) {
          const cell = board[r][f];
          if (cell && cell.type === 'k' && cell.color === turn) {
            checkSquare = String.fromCharCode(97 + f) + (8 - r);
          }
        }
      }
    }

    this.scene.setSquareHighlights({
      selected: this.selectedSquare,
      legalMoves: this.legalTargets,
      lastMove: this.lastMove,
      checkSquare,
      showLegalHighlights: this.uiSettings.showLegalHighlights,
      hintMove: this.hintMove,
    });
  }

  _updateTurnPill() {
    const turn = this.chess.turn();
    const sideName = turn === 'w' ? 'White' : 'Black';

    if (this.chess.isCheckmate()) {
      const winner = turn === 'w' ? 'Black' : 'White';
      this.hud.setTurnStatus({ turn, label: `Checkmate — ${winner} Wins`, inCheck: true });
      return;
    }
    if (this.chess.isStalemate()) {
      this.hud.setTurnStatus({ turn, label: 'Draw — Stalemate' });
      return;
    }
    if (this.chess.isDraw()) {
      this.hud.setTurnStatus({ turn, label: 'Draw' });
      return;
    }

    if (this.aiThinking) {
      this.hud.setTurnStatus({ turn, label: `${sideName} AI Thinking...`, thinking: true });
      return;
    }

    if (this.mode === 'multi') {
      if (!this.multi.connected) {
        this.hud.setTurnStatus({ turn, label: 'Waiting for Opponent...' });
        return;
      }
      const yours = turn === this.humanColor ? 'Your Turn' : 'Opponent Turn';
      const label = this.chess.inCheck() ? `${yours} · CHECK` : `${yours} (${sideName})`;
      this.hud.setTurnStatus({ turn, label, inCheck: this.chess.inCheck() });
      return;
    }

    const label = this.chess.inCheck() ? `${sideName} in CHECK` : `${sideName} to Move`;
    this.hud.setTurnStatus({ turn, label, inCheck: this.chess.inCheck() });
  }

  /**
   * Execute an AI turn using Built-in Web Worker Engine + Optional Dual-Brain LLM Layer.
   */
  async _executeAiTurn({ depth, llmOverrideConfig = null }) {
    if (this.chess.isGameOver()) return false;
    const token = this.gameToken;
    const sideToMove = this.chess.turn();
    const activeLlm = llmOverrideConfig || this.llmConfig;
    const useLlm = activeLlm && activeLlm.provider !== 'off';

    this.aiThinking = true;
    this._updateTurnPill();

    try {
      const fen = this.chess.fen();
      const searchResult = await this.engine.search(fen, depth, depth >= 4 ? 5000 : 3200);
      if (token !== this.gameToken) return false;
      if (!searchResult || !searchResult.bestMove) {
        this.aiThinking = false;
        this._updateTurnPill();
        return false;
      }

      const telemetry = `d${searchResult.depth} · ${searchResult.nodes.toLocaleString()} nodes · ${searchResult.timeMs}ms`;
      let chosen = searchResult.bestMove;
      let commentary = null;
      let badge = `ENGINE · D${searchResult.depth}`;

      if (useLlm) {
        this.llmAbort = new AbortController();
        badge = `${activeLlm.provider.toUpperCase()} · ${activeLlm.persona.toUpperCase()}`;
        this.hud.setCommentary({
          badge,
          telemetry,
          text: 'Consulting LLM brain...',
          accent: sideToMove === 'w' ? 'cryo' : 'ember',
        });

        const llmRes = await chooseMoveWithLLM({
          fen,
          sideToMove,
          topMoves: searchResult.topMoves,
          config: activeLlm,
          signal: this.llmAbort.signal,
          onStream: (partial) => {
            if (token !== this.gameToken) return;
            this.hud.setCommentary({ text: partial });
          },
        });
        this.llmAbort = null;
        if (token !== this.gameToken) return false;

        if (llmRes.move) chosen = llmRes.move;
        commentary = llmRes.commentary;
      } else {
        const topList = searchResult.topMoves
          .slice(0, 3)
          .map((m) => m.san)
          .join(' / ');
        commentary = `Played ${chosen.san}. Top candidates: ${topList}.`;
      }

      // Strictly apply move through chess.js
      const moveObj = this.chess.move({
        from: chosen.from,
        to: chosen.to,
        promotion: chosen.promotion || undefined,
      });

      this.aiThinking = false;

      if (!moveObj) {
        this._updateTurnPill();
        return false;
      }

      this.hud.setCommentary({
        badge,
        telemetry,
        text: commentary || `Played ${moveObj.san}.`,
        accent: sideToMove === 'w' ? 'cryo' : 'ember',
      });

      this._afterMoveApplied(moveObj, { source: 'ai', knownEvalCp: chosen.evalCp });
      return true;
    } catch (err) {
      this.aiThinking = false;
      this._updateTurnPill();
      if (err?.message !== 'ABORTED') {
        this.hud.showToast(`AI error: ${err?.message || err}`);
      }
      return false;
    }
  }

  _triggerSoloAiTurn() {
    const token = this.gameToken;
    setTimeout(() => {
      if (token !== this.gameToken || this.mode !== 'solo' || this.chess.isGameOver()) return;
      this._executeAiTurn({ depth: this.engineDepth });
    }, 260);
  }

  // --- AI vs AI ARENA ---
  _parseBrainSpec(spec, persona) {
    if (spec.startsWith('engine:')) {
      const depth = parseInt(spec.split(':')[1], 10) || 3;
      return { depth, llmOverrideConfig: { provider: 'off', persona } };
    }
    return {
      depth: this.engineDepth,
      llmOverrideConfig: {
        ...this.llmConfig,
        provider: spec,
        persona,
      },
    };
  }

  _formatBrainShort(spec) {
    if (spec.startsWith('engine:')) return `Engine D${spec.split(':')[1]}`;
    return spec.toUpperCase();
  }

  _refreshArenaLabel() {
    const w = this._formatBrainShort(this.arenaConfig.whiteBrain);
    const b = this._formatBrainShort(this.arenaConfig.blackBrain);
    this.hud.setArenaState({
      running: this.arenaRunning,
      matchupText: `W: ${w} vs B: ${b}`,
    });
  }

  toggleArena() {
    if (this.mode !== 'arena') return;
    if (this.arenaRunning) {
      this.arenaRunning = false;
      clearTimeout(this.arenaTimer);
      this._cancelPendingAI();
      this.hud.setArenaState({ running: false });
      this._updateTurnPill();
      return;
    }
    if (this.chess.isGameOver()) {
      this.resetGame(false, { clearStorage: true });
    }
    this.arenaRunning = true;
    this.hud.setArenaState({ running: true });
    this._runArenaLoop();
  }

  async stepArenaOnce() {
    if (this.mode !== 'arena' || this.aiThinking || this.chess.isGameOver()) return false;
    const isWhite = this.chess.turn() === 'w';
    const spec = isWhite ? this.arenaConfig.whiteBrain : this.arenaConfig.blackBrain;
    const persona = isWhite ? this.arenaConfig.whitePersona : this.arenaConfig.blackPersona;
    return this._executeAiTurn(this._parseBrainSpec(spec, persona));
  }

  async _runArenaLoop() {
    if (!this.arenaRunning || this.mode !== 'arena' || this.chess.isGameOver()) {
      this.arenaRunning = false;
      this.hud.setArenaState({ running: false });
      return;
    }
    const token = this.gameToken;
    const ok = await this.stepArenaOnce();
    if (!ok || token !== this.gameToken || !this.arenaRunning || this.chess.isGameOver()) {
      this.arenaRunning = false;
      this.hud.setArenaState({ running: false });
      return;
    }
    const delayMs = ARENA_SPEED_MS[this.arenaSpeed] ?? ARENA_SPEED_MS.med;
    this.arenaTimer = setTimeout(() => this._runArenaLoop(), delayMs);
  }
}

new ThermalChessApp();
