/**
 * Dual-Brain Optional LLM Layer (Zero Illegal Moves Guarantee)
 *
 * Receives the current FEN + the built-in Alpha-Beta engine's top 5 legal moves.
 * Streams a move choice + 1-sentence tactical roast/commentary in the chosen persona
 * from:
 *  - Off (pure built-in engine)
 *  - Localhost: Ollama (http://localhost:11434) or LM Studio (http://localhost:1234/v1)
 *  - BYOK Cloud: Gemini, OpenAI, or Anthropic (API keys stored strictly in localStorage)
 *
 * Strictly validates that the chosen move belongs to the engine's legal top-5 list;
 * gracefully falls back if the LLM is unreachable, times out, or hallucinates.
 */

const STORAGE_KEY = 'thermal_chess_llm_config_v1';

export const DEFAULT_LLM_CONFIG = {
  provider: 'off', // 'off' | 'ollama' | 'lmstudio' | 'gemini' | 'openai' | 'anthropic'
  persona: 'Aggressive', // 'Aggressive' | 'Positional' | 'Chaotic'
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'llama3.2',
  lmstudioUrl: 'http://localhost:1234/v1',
  lmstudioModel: 'local-model',
  geminiModel: 'gemini-2.0-flash',
  openaiModel: 'gpt-4o-mini',
  anthropicModel: 'claude-3-5-haiku-latest',
  apiKeys: {
    gemini: '',
    openai: '',
    anthropic: '',
  },
};

export function loadLlmConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_LLM_CONFIG);
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_LLM_CONFIG,
      ...parsed,
      apiKeys: {
        ...DEFAULT_LLM_CONFIG.apiKeys,
        ...(parsed.apiKeys || {}),
      },
    };
  } catch {
    return structuredClone(DEFAULT_LLM_CONFIG);
  }
}

export function saveLlmConfig(cfg) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota errors
  }
}

const PERSONA_PROMPTS = {
  Aggressive:
    'You are a ruthless, razor-tongued attacking grandmaster. Prefer sharp tactical threats, sacrifices, king-side pressure, and deliver a fierce 1-sentence tactical roast.',
  Positional:
    'You are a cold, clinical positional strategist. Prefer structural dominance, space control, and clean prophylaxis, delivering a dry, surgical 1-sentence tactical assessment.',
  Chaotic:
    'You are an unhinged, theatrical chess trickster who loves wild complications and psychological warfare. Pick disruptive, spicy lines among the candidates and deliver a witty, chaotic 1-sentence roast.',
};

function formatEval(cp) {
  if (Math.abs(cp) > 25000) return cp > 0 ? '+M' : '-M';
  const pawns = (cp / 100).toFixed(2);
  return cp >= 0 ? `+${pawns}` : pawns;
}

function buildPrompt(fen, sideToMove, topMoves, persona) {
  const sideName = sideToMove === 'w' ? 'White' : 'Black';
  const moveList = topMoves
    .map((m, i) => `${i + 1}. ${m.uci} (${m.san}, eval ${formatEval(m.evalCp)})`)
    .join('\n');

  const style = PERSONA_PROMPTS[persona] || PERSONA_PROMPTS.Aggressive;
  return `${style}

Position FEN: ${fen}
Side to move: ${sideName}
Top legal candidate moves (ranked by engine):
${moveList}

Pick EXACTLY ONE move from the candidate list above that best fits your persona (avoid blundering away mate).
Respond strictly in these two lines and nothing else:
MOVE: <exact 4-or-5 char UCI from the list>
ROAST: <one punchy sentence (max 24 words) of tactical commentary/roast>`;
}

/**
 * Fallback selector when LLM is off or unreachable — respects persona slightly
 * while never sacrificing huge material.
 */
export function selectFallbackMove(topMoves, persona = 'Positional') {
  if (!topMoves || topMoves.length === 0) return null;
  if (topMoves.length === 1) return topMoves[0];

  const best = topMoves[0];
  if (persona === 'Chaotic' && topMoves.length >= 2) {
    // Allow picking 2nd or 3rd move if within 75cp of best
    const close = topMoves.slice(0, 3).filter((m) => Math.abs(m.sideScore - best.sideScore) <= 75);
    if (close.length > 1) {
      return close[Math.floor(Math.random() * close.length)];
    }
  } else if (persona === 'Aggressive' && topMoves.length >= 2) {
    // Prefer forcing captures/checks if within 45cp of best
    const sharp = topMoves
      .slice(0, 3)
      .find((m) => (m.san.includes('x') || m.san.includes('+')) && Math.abs(m.sideScore - best.sideScore) <= 45);
    if (sharp) return sharp;
  }
  return best;
}

/**
 * Strictly match LLM output against the engine's top 5 legal candidates.
 */
function parseLegalChoice(rawText, topMoves) {
  const text = rawText || '';
  const moveLine = text.match(/MOVE\s*:\s*([a-h][1-8][a-h][1-8][qrbn]?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|O-O-O|O-O)/i);
  if (moveLine) {
    const token = moveLine[1].trim();
    const lower = token.toLowerCase();
    const byUci = topMoves.find((m) => m.uci.toLowerCase() === lower);
    if (byUci) return byUci;
    const bySan = topMoves.find((m) => m.san.replace(/[+#]/g, '').toLowerCase() === token.replace(/[+#]/g, '').toLowerCase());
    if (bySan) return bySan;
  }

  // Fallback scan: look for any exact candidate UCI mentioned anywhere in text
  const lowerAll = text.toLowerCase();
  for (const m of topMoves) {
    if (lowerAll.includes(m.uci.toLowerCase())) return m;
  }
  for (const m of topMoves) {
    if (text.includes(m.san)) return m;
  }
  return null;
}

function extractRoast(rawText) {
  if (!rawText) return '';
  const match = rawText.match(/ROAST\s*:\s*([\s\S]+)/i);
  if (match) {
    return match[1].trim().replace(/^["']|["']$/g, '').split('\n')[0].trim();
  }
  // If model didn't prefix ROAST:, strip MOVE line and return remainder
  return rawText
    .replace(/MOVE\s*:.*(\n|$)/i, '')
    .trim()
    .split('\n')[0]
    .trim();
}

/**
 * Parse SSE or NDJSON streams gracefully.
 */
async function streamTextResponse(response, format, onDelta) {
  if (!response.body) {
    const full = await response.text();
    onDelta(full);
    return full;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      let delta = '';
      if (format === 'ollama-ndjson') {
        try {
          const obj = JSON.parse(line);
          delta = obj?.message?.content || obj?.response || '';
        } catch { /* ignore partial */ }
      } else if (line.startsWith('data:')) {
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const obj = JSON.parse(payload);
          if (format === 'openai-sse') {
            delta = obj?.choices?.[0]?.delta?.content || '';
          } else if (format === 'gemini-sse') {
            delta = obj?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          } else if (format === 'anthropic-sse') {
            if (obj.type === 'content_block_delta') {
              delta = obj?.delta?.text || '';
            }
          }
        } catch { /* ignore partial */ }
      }

      if (delta) {
        fullText += delta;
        onDelta(fullText);
      }
    }
  }

  return fullText;
}

/**
 * Ask the configured LLM to choose from the top 5 legal moves and stream a tactical roast.
 *
 * @param {object} params
 * @param {string} params.fen
 * @param {'w'|'b'} params.sideToMove
 * @param {Array} params.topMoves
 * @param {object} params.config - provider, persona, model, urls, apiKeys
 * @param {(partialRoast: string) => void} params.onStream
 * @param {AbortSignal} [params.signal]
 */
export async function chooseMoveWithLLM({ fen, sideToMove, topMoves, config, onStream, signal }) {
  const provider = config?.provider || 'off';
  const persona = config?.persona || 'Aggressive';

  if (provider === 'off' || !topMoves || topMoves.length === 0) {
    return {
      move: topMoves[0],
      commentary: null,
      source: 'engine',
    };
  }

  const prompt = buildPrompt(fen, sideToMove, topMoves, persona);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 16000);

  if (signal) {
    signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  const handleDelta = (accumulated) => {
    const roast = extractRoast(accumulated);
    if (roast && onStream) onStream(roast);
  };

  try {
    let rawOutput = '';

    if (provider === 'ollama') {
      const base = (config.ollamaUrl || 'http://localhost:11434').replace(/\/$/, '');
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: config.ollamaModel || 'llama3.2',
          stream: true,
          messages: [{ role: 'user', content: prompt }],
          options: { temperature: persona === 'Chaotic' ? 0.9 : 0.45, num_predict: 96 },
        }),
      });
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      rawOutput = await streamTextResponse(res, 'ollama-ndjson', handleDelta);
    } else if (provider === 'lmstudio') {
      const base = (config.lmstudioUrl || 'http://localhost:1234/v1').replace(/\/$/, '');
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: config.lmstudioModel || 'local-model',
          stream: true,
          temperature: persona === 'Chaotic' ? 0.9 : 0.45,
          max_tokens: 96,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!res.ok) throw new Error(`LM Studio HTTP ${res.status}`);
      rawOutput = await streamTextResponse(res, 'openai-sse', handleDelta);
    } else if (provider === 'gemini') {
      const key = config.apiKeys?.gemini?.trim();
      if (!key) throw new Error('Gemini API key not configured');
      const model = config.geminiModel || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: persona === 'Chaotic' ? 0.95 : 0.5,
            maxOutputTokens: 110,
          },
        }),
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      rawOutput = await streamTextResponse(res, 'gemini-sse', handleDelta);
    } else if (provider === 'openai') {
      const key = config.apiKeys?.openai?.trim();
      if (!key) throw new Error('OpenAI API key not configured');
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: config.openaiModel || 'gpt-4o-mini',
          stream: true,
          temperature: persona === 'Chaotic' ? 0.95 : 0.5,
          max_tokens: 100,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
      rawOutput = await streamTextResponse(res, 'openai-sse', handleDelta);
    } else if (provider === 'anthropic') {
      const key = config.apiKeys?.anthropic?.trim();
      if (!key) throw new Error('Anthropic API key not configured');
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: config.anthropicModel || 'claude-3-5-haiku-latest',
          max_tokens: 110,
          stream: true,
          temperature: persona === 'Chaotic' ? 0.95 : 0.5,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
      rawOutput = await streamTextResponse(res, 'anthropic-sse', handleDelta);
    }

    clearTimeout(timeout);
    const chosen = parseLegalChoice(rawOutput, topMoves);
    const roast = extractRoast(rawOutput);

    if (chosen) {
      return {
        move: chosen,
        commentary: roast || `Selected ${chosen.san} (${persona}).`,
        source: provider,
      };
    }

    // Strict Zero-Illegal-Moves enforcement: fallback cleanly if LLM deviated
    const fallback = selectFallbackMove(topMoves, persona);
    return {
      move: fallback,
      commentary: roast
        ? `${roast} (Engine enforced legal ${fallback.san})`
        : `LLM output unmapped; engine enforced legal ${fallback.san}.`,
      source: `${provider}→engine`,
    };
  } catch (err) {
    clearTimeout(timeout);
    const fallback = selectFallbackMove(topMoves, persona);
    const reason = err.name === 'AbortError' ? 'timed out' : err.message;
    return {
      move: fallback,
      commentary: `[${provider} fallback: ${reason}] Playing ${fallback.san}.`,
      source: 'engine-fallback',
    };
  }
}
