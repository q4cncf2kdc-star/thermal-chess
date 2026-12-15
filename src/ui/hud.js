/**
 * HUD Controller
 * Manages DOM bindings for the obsidian glass overlay:
 *  - Live centipawn evaluation bar
 *  - Turn/status indicator
 *  - Move history panel
 *  - Live streaming commentary & engine telemetry feed
 *  - Collapsible Dual-Brain settings drawer
 *  - Pawn promotion modal & toast alerts
 */

export class HudController {
  constructor(callbacks) {
    this.cb = callbacks;
    this.toastTimer = null;

    this.el = {
      modeBtns: document.querySelectorAll('.mode-btn'),
      turnPill: document.getElementById('turn-pill'),
      turnSwatch: document.getElementById('turn-swatch'),
      turnText: document.getElementById('turn-text'),
      btnHint: document.getElementById('btn-hint'),

      btnChallenge: document.getElementById('btn-challenge'),
      btnFlip: document.getElementById('btn-flip'),
      btnReset: document.getElementById('btn-reset'),
      btnMute: document.getElementById('btn-mute'),
      iconSoundOn: document.getElementById('icon-sound-on'),
      iconSoundOff: document.getElementById('icon-sound-off'),
      btnHistory: document.getElementById('btn-history'),
      btnSettings: document.getElementById('btn-settings'),
      btnCloseSettings: document.getElementById('btn-close-settings'),

      evalBarWrap: document.getElementById('eval-bar-wrap'),
      evalBarWhite: document.getElementById('eval-bar-white'),
      evalScore: document.getElementById('eval-score'),

      capturedBar: document.getElementById('captured-bar'),
      capturedByWhite: document.getElementById('captured-by-white'),
      capturedByBlack: document.getElementById('captured-by-black'),
      leadWhite: document.getElementById('lead-white'),
      leadBlack: document.getElementById('lead-black'),

      historyPanel: document.getElementById('history-panel'),
      moveList: document.getElementById('move-list'),
      moveCount: document.getElementById('move-count'),

      commentaryBadge: document.getElementById('commentary-badge'),
      telemetryText: document.getElementById('telemetry-text'),
      commentaryText: document.getElementById('commentary-text'),

      arenaBar: document.getElementById('arena-bar'),
      arenaMatchup: document.getElementById('arena-matchup'),
      btnArenaToggle: document.getElementById('btn-arena-toggle'),
      btnArenaStep: document.getElementById('btn-arena-step'),
      arenaSpeedBtns: document.querySelectorAll('#arena-speed .speed-btn'),

      drawer: document.getElementById('settings-drawer'),
      depthBtns: document.querySelectorAll('#depth-selector .seg-btn'),
      llmProvider: document.getElementById('llm-provider'),
      llmOptionsWrap: document.getElementById('llm-options-wrap'),
      personaBtns: document.querySelectorAll('#persona-selector .seg-btn'),
      llmLocalFields: document.getElementById('llm-local-fields'),
      llmLocalUrl: document.getElementById('llm-local-url'),
      llmLocalModel: document.getElementById('llm-local-model'),
      llmCloudFields: document.getElementById('llm-cloud-fields'),
      llmCloudModel: document.getElementById('llm-cloud-model'),
      llmApiKey: document.getElementById('llm-api-key'),
      btnClearKey: document.getElementById('btn-clear-key'),

      arenaWhiteBrain: document.getElementById('arena-white-brain'),
      arenaWhitePersona: document.getElementById('arena-white-persona'),
      arenaBlackBrain: document.getElementById('arena-black-brain'),
      arenaBlackPersona: document.getElementById('arena-black-persona'),
      btnLaunchArena: document.getElementById('btn-launch-arena'),

      multiStatus: document.getElementById('multi-status'),
      btnHostRoom: document.getElementById('btn-host-room'),
      btnDisconnectRoom: document.getElementById('btn-disconnect-room'),
      inviteLinkWrap: document.getElementById('invite-link-wrap'),
      inviteLinkInput: document.getElementById('invite-link-input'),
      btnCopyLink: document.getElementById('btn-copy-link'),

      thermalIntensity: document.getElementById('thermal-intensity'),
      thermalIntensityVal: document.getElementById('thermal-intensity-val'),

      toggleEvalBar: document.getElementById('toggle-eval-bar'),
      toggleHintBtn: document.getElementById('toggle-hint-btn'),
      toggleLegalHighlights: document.getElementById('toggle-legal-highlights'),
      toggleCapturedPieces: document.getElementById('toggle-captured-pieces'),

      btnInstallApp: document.getElementById('btn-install-app'),
      installTooltip: document.getElementById('install-tooltip'),
      installTooltipText: document.getElementById('install-tooltip-text'),

      promoModal: document.getElementById('promo-modal'),
      promoBtns: document.querySelectorAll('.promo-btn'),
      toast: document.getElementById('toast'),
    };

    // Collapse move history by default on small mobile screens for cleaner viewport
    if (window.innerWidth < 768) {
      this.el.historyPanel.classList.add('collapsed');
    }

    this._bindEvents();
  }

  _bindEvents() {
    this.el.modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onModeChange(btn.dataset.mode);
      });
    });

    this.el.btnChallenge.addEventListener('click', () => this.cb.onChallengeFriend());
    this.el.btnFlip.addEventListener('click', () => this.cb.onFlipBoard());
    this.el.btnReset.addEventListener('click', () => this.cb.onResetGame());
    this.el.btnMute.addEventListener('click', () => this.cb.onToggleMute());

    this.el.btnHistory.addEventListener('click', () => {
      const collapsed = this.el.historyPanel.classList.toggle('collapsed');
      this.el.btnHistory.classList.toggle('active-toggle', !collapsed);
    });

    this.el.btnSettings.addEventListener('click', () => this.toggleDrawer());
    this.el.btnCloseSettings.addEventListener('click', () => this.setDrawerOpen(false));

    // Depth selector
    this.el.depthBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const depth = parseInt(btn.dataset.depth, 10);
        this.setDepthUI(depth);
        this.cb.onDepthChange(depth);
      });
    });

    // LLM provider / persona / fields
    this.el.llmProvider.addEventListener('change', () => {
      this.cb.onLlmConfigPatch({ provider: this.el.llmProvider.value });
    });

    this.el.personaBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onLlmConfigPatch({ persona: btn.dataset.persona });
      });
    });

    this.el.llmLocalUrl.addEventListener('change', () => {
      const p = this.el.llmProvider.value;
      if (p === 'ollama') this.cb.onLlmConfigPatch({ ollamaUrl: this.el.llmLocalUrl.value.trim() });
      else if (p === 'lmstudio') this.cb.onLlmConfigPatch({ lmstudioUrl: this.el.llmLocalUrl.value.trim() });
    });

    this.el.llmLocalModel.addEventListener('change', () => {
      const p = this.el.llmProvider.value;
      if (p === 'ollama') this.cb.onLlmConfigPatch({ ollamaModel: this.el.llmLocalModel.value.trim() });
      else if (p === 'lmstudio') this.cb.onLlmConfigPatch({ lmstudioModel: this.el.llmLocalModel.value.trim() });
    });

    this.el.llmCloudModel.addEventListener('change', () => {
      const p = this.el.llmProvider.value;
      if (p === 'gemini') this.cb.onLlmConfigPatch({ geminiModel: this.el.llmCloudModel.value.trim() });
      else if (p === 'openai') this.cb.onLlmConfigPatch({ openaiModel: this.el.llmCloudModel.value.trim() });
      else if (p === 'anthropic') this.cb.onLlmConfigPatch({ anthropicModel: this.el.llmCloudModel.value.trim() });
    });

    this.el.llmApiKey.addEventListener('change', () => {
      const p = this.el.llmProvider.value;
      if (['gemini', 'openai', 'anthropic'].includes(p)) {
        this.cb.onApiKeyChange(p, this.el.llmApiKey.value.trim());
      }
    });

    this.el.btnClearKey.addEventListener('click', () => {
      const p = this.el.llmProvider.value;
      this.el.llmApiKey.value = '';
      if (['gemini', 'openai', 'anthropic'].includes(p)) {
        this.cb.onApiKeyChange(p, '');
        this.showToast('API key cleared from localStorage');
      }
    });

    // Arena controls
    const emitArenaChange = () => {
      this.cb.onArenaConfigChange({
        whiteBrain: this.el.arenaWhiteBrain.value,
        whitePersona: this.el.arenaWhitePersona.value,
        blackBrain: this.el.arenaBlackBrain.value,
        blackPersona: this.el.arenaBlackPersona.value,
      });
    };
    this.el.arenaWhiteBrain.addEventListener('change', emitArenaChange);
    this.el.arenaWhitePersona.addEventListener('change', emitArenaChange);
    this.el.arenaBlackBrain.addEventListener('change', emitArenaChange);
    this.el.arenaBlackPersona.addEventListener('change', emitArenaChange);

    this.el.btnLaunchArena.addEventListener('click', () => {
      this.cb.onModeChange('arena');
      this.setDrawerOpen(false);
    });
    this.el.btnArenaToggle.addEventListener('click', () => this.cb.onArenaToggle());
    this.el.btnArenaStep.addEventListener('click', () => this.cb.onArenaStep());
    this.el.arenaSpeedBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const speed = btn.dataset.speed;
        this.setArenaSpeedUI(speed);
        this.cb.onArenaSpeedChange?.(speed);
      });
    });

    // Hint button
    this.el.btnHint.addEventListener('click', () => this.cb.onRequestHint?.());

    // Display & Beginner Tools toggles
    this.el.toggleEvalBar.addEventListener('change', () => {
      this.cb.onSettingsChange?.({ showEvalBar: this.el.toggleEvalBar.checked });
    });
    this.el.toggleHintBtn.addEventListener('change', () => {
      this.cb.onSettingsChange?.({ showHintBtn: this.el.toggleHintBtn.checked });
    });
    this.el.toggleLegalHighlights.addEventListener('change', () => {
      this.cb.onSettingsChange?.({ showLegalHighlights: this.el.toggleLegalHighlights.checked });
    });
    this.el.toggleCapturedPieces.addEventListener('change', () => {
      this.cb.onSettingsChange?.({ showCapturedPieces: this.el.toggleCapturedPieces.checked });
    });

    // PWA Add to Home Screen
    this.el.btnInstallApp.addEventListener('click', () => this.cb.onInstallApp?.());

    // Multiplayer buttons
    this.el.btnHostRoom.addEventListener('click', () => this.cb.onChallengeFriend());
    this.el.btnDisconnectRoom.addEventListener('click', () => this.cb.onDisconnectRoom());
    this.el.btnCopyLink.addEventListener('click', () => {
      const url = this.el.inviteLinkInput.value;
      if (!url) return;
      navigator.clipboard?.writeText(url).then(
        () => this.showToast('Invite link copied!'),
        () => {
          this.el.inviteLinkInput.select();
          document.execCommand('copy');
          this.showToast('Invite link copied!');
        },
      );
    });

    // Thermal intensity slider
    this.el.thermalIntensity.addEventListener('input', () => {
      const pct = parseInt(this.el.thermalIntensity.value, 10);
      this.el.thermalIntensityVal.textContent = `${pct}%`;
      this.cb.onThermalIntensityChange(pct / 100);
    });
  }

  toggleDrawer() {
    const open = this.el.drawer.classList.toggle('open');
    this.el.btnSettings.classList.toggle('active-toggle', open);
  }

  setDrawerOpen(open) {
    this.el.drawer.classList.toggle('open', open);
    this.el.btnSettings.classList.toggle('active-toggle', open);
  }

  setModeUI(mode) {
    this.el.modeBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    this.el.arenaBar.classList.toggle('hidden', mode !== 'arena');
  }

  setDepthUI(depth) {
    this.el.depthBtns.forEach((btn) => {
      btn.classList.toggle('active', parseInt(btn.dataset.depth, 10) === depth);
    });
  }

  setArenaSpeedUI(speed) {
    this.el.arenaSpeedBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.speed === speed);
    });
  }

  syncSettingsUI(settings) {
    this.el.toggleEvalBar.checked = Boolean(settings.showEvalBar);
    this.el.toggleHintBtn.checked = Boolean(settings.showHintBtn);
    this.el.toggleLegalHighlights.checked = Boolean(settings.showLegalHighlights);
    this.el.toggleCapturedPieces.checked = Boolean(settings.showCapturedPieces);

    this.el.evalBarWrap.classList.toggle('hidden', !settings.showEvalBar);
    this.el.btnHint.classList.toggle('hidden', !settings.showHintBtn);
    this.el.capturedBar.classList.toggle('hidden', !settings.showCapturedPieces);
  }

  setHintBusy(busy) {
    this.el.btnHint.disabled = busy;
    const span = this.el.btnHint.querySelector('span');
    if (span) span.textContent = busy ? 'Thinking...' : 'Hint';
  }

  renderCaptured({ capturedByWhite, capturedByBlack, leadWhite, leadBlack }) {
    this.el.capturedByWhite.textContent = capturedByWhite || '—';
    this.el.capturedByBlack.textContent = capturedByBlack || '—';

    if (leadWhite > 0) {
      this.el.leadWhite.textContent = `+${leadWhite}`;
      this.el.leadWhite.classList.remove('hidden', 'ember');
    } else {
      this.el.leadWhite.classList.add('hidden');
    }

    if (leadBlack > 0) {
      this.el.leadBlack.textContent = `+${leadBlack}`;
      this.el.leadBlack.classList.remove('hidden');
      this.el.leadBlack.classList.add('ember');
    } else {
      this.el.leadBlack.classList.add('hidden');
    }
  }

  showInstallTooltip(htmlMessage) {
    if (!htmlMessage) {
      this.el.installTooltip.classList.add('hidden');
      return;
    }
    this.el.installTooltipText.innerHTML = htmlMessage;
    this.el.installTooltip.classList.remove('hidden');
  }

  setMutedUI(muted) {
    this.el.iconSoundOn.classList.toggle('hidden', muted);
    this.el.iconSoundOff.classList.toggle('hidden', !muted);
  }

  syncLlmConfigUI(cfg) {
    this.el.llmProvider.value = cfg.provider;
    this.el.personaBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.persona === cfg.persona);
    });

    const isOff = cfg.provider === 'off';
    const isLocal = cfg.provider === 'ollama' || cfg.provider === 'lmstudio';
    const isCloud = ['gemini', 'openai', 'anthropic'].includes(cfg.provider);

    this.el.llmOptionsWrap.classList.toggle('hidden', isOff);
    this.el.llmLocalFields.classList.toggle('hidden', !isLocal);
    this.el.llmCloudFields.classList.toggle('hidden', !isCloud);

    if (cfg.provider === 'ollama') {
      this.el.llmLocalUrl.value = cfg.ollamaUrl;
      this.el.llmLocalModel.value = cfg.ollamaModel;
    } else if (cfg.provider === 'lmstudio') {
      this.el.llmLocalUrl.value = cfg.lmstudioUrl;
      this.el.llmLocalModel.value = cfg.lmstudioModel;
    } else if (isCloud) {
      this.el.llmCloudModel.value = cfg[`${cfg.provider}Model`] || '';
      this.el.llmApiKey.value = cfg.apiKeys?.[cfg.provider] || '';
    }
  }

  setTurnStatus({ turn, label, inCheck = false, thinking = false }) {
    this.el.turnText.textContent = label;
    this.el.turnPill.classList.toggle('in-check', inCheck);
    this.el.turnSwatch.className = `turn-swatch ${turn === 'w' ? 'white' : 'black'}${thinking ? ' thinking' : ''}`;
  }

  /**
   * Update centipawn evaluation bar (vertical on desktop, horizontal on mobile via CSS var).
   * @param {number} evalCp Score in centipawns from White's perspective
   */
  setEvaluation(evalCp) {
    let text = '0.0';
    let whitePct = 50;

    if (Math.abs(evalCp) > 25000) {
      const mateIn = Math.max(1, Math.ceil((30000 - Math.abs(evalCp)) / 2));
      text = evalCp > 0 ? `M${mateIn}` : `-M${mateIn}`;
      whitePct = evalCp > 0 ? 97 : 3;
    } else {
      const pawns = evalCp / 100;
      text = pawns >= 0 ? `+${pawns.toFixed(1)}` : pawns.toFixed(1);
      // Logistic win-chance curve for smooth visual eval bar
      const winProb = 1 / (1 + Math.exp(-evalCp / 320));
      whitePct = Math.max(4, Math.min(96, winProb * 100));
    }

    this.el.evalBarWhite.style.setProperty('--eval-pct', `${whitePct.toFixed(1)}%`);
    this.el.evalScore.textContent = text;
  }

  setBoardFlipped(isBlackBottom) {
    this.el.evalBarWrap.classList.toggle('flipped', isBlackBottom);
  }

  setCommentary({ badge, text, telemetry, accent = 'cryo' }) {
    if (badge !== undefined) {
      this.el.commentaryBadge.textContent = badge;
      this.el.commentaryBadge.classList.toggle('ember', accent === 'ember');
    }
    if (telemetry !== undefined) {
      this.el.telemetryText.textContent = telemetry;
    }
    if (text !== undefined) {
      this.el.commentaryText.textContent = text;
    }
  }

  renderHistory(historySan) {
    this.el.moveCount.textContent = String(historySan.length);
    if (historySan.length === 0) {
      this.el.moveList.innerHTML = '<div class="move-empty">Click any piece to begin</div>';
      return;
    }

    let html = '';
    for (let i = 0; i < historySan.length; i += 2) {
      const moveNum = Math.floor(i / 2) + 1;
      const wSan = historySan[i] || '';
      const bSan = historySan[i + 1] || '';
      const wLatest = i === historySan.length - 1 ? ' latest' : '';
      const bLatest = i + 1 === historySan.length - 1 ? ' latest' : '';
      html += `<div class="move-row">
        <span class="move-num">${moveNum}.</span>
        <span class="move-san${wLatest}">${wSan}</span>
        <span class="move-san${bLatest}">${bSan}</span>
      </div>`;
    }
    this.el.moveList.innerHTML = html;
    this.el.moveList.scrollTop = this.el.moveList.scrollHeight;
  }

  setArenaState({ running, matchupText }) {
    if (matchupText) this.el.arenaMatchup.textContent = matchupText;
    this.el.btnArenaToggle.textContent = running ? 'Pause' : 'Start Match';
  }

  setMultiplayerUI({ statusText, connected = false, inviteUrl = null, active = false }) {
    this.el.multiStatus.textContent = statusText;
    this.el.multiStatus.classList.toggle('connected', connected);
    this.el.btnDisconnectRoom.classList.toggle('hidden', !active);
    if (inviteUrl) {
      this.el.inviteLinkWrap.classList.remove('hidden');
      this.el.inviteLinkInput.value = inviteUrl;
    } else if (!active) {
      this.el.inviteLinkWrap.classList.add('hidden');
      this.el.inviteLinkInput.value = '';
    }
  }

  /**
   * Show modal and resolve with selected promotion piece ('q'|'r'|'b'|'n').
   */
  askPromotion() {
    return new Promise((resolve) => {
      this.el.promoModal.classList.remove('hidden');
      const handlers = [];
      const cleanup = (choice) => {
        handlers.forEach(([btn, fn]) => btn.removeEventListener('click', fn));
        this.el.promoModal.classList.add('hidden');
        resolve(choice);
      };
      this.el.promoBtns.forEach((btn) => {
        const fn = () => cleanup(btn.dataset.promo);
        handlers.push([btn, fn]);
        btn.addEventListener('click', fn);
      });
    });
  }

  showToast(message, durationMs = 2800) {
    clearTimeout(this.toastTimer);
    this.el.toast.textContent = message;
    this.el.toast.classList.remove('hidden');
    this.toastTimer = setTimeout(() => {
      this.el.toast.classList.add('hidden');
    }, durationMs);
  }
}
