// Eco Saathi - Configurable AI Provider Adapter (Gemini / Claude)
// Zero external dependencies; uses Node.js built-in fetch (Node 18+).

const PLACEHOLDER_KEYS = new Set([
  '',
  'your_gemini_api_key_here',
  'your_anthropic_api_key_here',
  'changeme',
  'replace_me'
]);

function getProviderConfig() {
  const rawProvider = (process.env.AI_PROVIDER || 'gemini').trim().toLowerCase();
  const provider = rawProvider === 'claude' || rawProvider === 'anthropic' ? 'claude' : 'gemini';
  const timeoutMs = Math.max(3000, Math.min(60000, Number(process.env.CHAT_REQUEST_TIMEOUT_MS) || 20000));

  if (provider === 'claude') {
    const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
    const model = (process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-latest').trim();
    return {
      provider: 'claude',
      apiKey,
      model,
      timeoutMs,
      configured: Boolean(apiKey && !PLACEHOLDER_KEYS.has(apiKey.toLowerCase()))
    };
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const model = (process.env.GEMINI_MODEL || 'gemini-2.0-flash').trim();
  return {
    provider: 'gemini',
    apiKey,
    model,
    timeoutMs,
    configured: Boolean(apiKey && !PLACEHOLDER_KEYS.has(apiKey.toLowerCase()))
  };
}

// Parse a text/event-stream body line-by-line and invoke callback per JSON data event
async function consumeSseStream(response, onEvent) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        await onEvent(JSON.parse(payload));
      } catch {
        // Ignore malformed/non-JSON SSE keepalives
      }
    }
  }
}

async function callGemini({ config, systemPrompt, messages, onToken }) {
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }]
  }));

  const body = {
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: 450
    }
  };

  const streaming = typeof onToken === 'function';
  const action = streaming ? 'streamGenerateContent?alt=sse&' : 'generateContent?';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:${action}key=${encodeURIComponent(config.apiKey)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    if (!resp.ok) {
      const err = new Error(`AI provider returned HTTP ${resp.status}`);
      err.code = 'AI_PROVIDER_ERROR';
      throw err;
    }

    if (streaming && resp.body) {
      let fullText = '';
      await consumeSseStream(resp, (evt) => {
        const parts = evt?.candidates?.[0]?.content?.parts || [];
        for (const p of parts) {
          if (typeof p.text === 'string' && p.text) {
            fullText += p.text;
            onToken(p.text);
          }
        }
      });
      return { text: fullText.trim(), provider: 'gemini', model: config.model, streamed: true };
    }

    const data = await resp.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p.text || '').join('').trim();
    return { text, provider: 'gemini', model: config.model, streamed: false };
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutErr = new Error('AI provider request timed out');
      timeoutErr.code = 'AI_TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function callClaude({ config, systemPrompt, messages, onToken }) {
  const streaming = typeof onToken === 'function';
  const body = {
    model: config.model,
    max_tokens: 450,
    temperature: 0.3,
    system: systemPrompt,
    messages: messages.map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content
    })),
    stream: streaming
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    if (!resp.ok) {
      const err = new Error(`AI provider returned HTTP ${resp.status}`);
      err.code = 'AI_PROVIDER_ERROR';
      throw err;
    }

    if (streaming && resp.body) {
      let fullText = '';
      await consumeSseStream(resp, (evt) => {
        if (evt?.type === 'content_block_delta' && typeof evt?.delta?.text === 'string') {
          fullText += evt.delta.text;
          onToken(evt.delta.text);
        }
      });
      return { text: fullText.trim(), provider: 'claude', model: config.model, streamed: true };
    }

    const data = await resp.json();
    const content = Array.isArray(data?.content) ? data.content : [];
    const text = content
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text)
      .join('')
      .trim();
    return { text, provider: 'claude', model: config.model, streamed: false };
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutErr = new Error('AI provider request timed out');
      timeoutErr.code = 'AI_TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function generateReply({ systemPrompt, messages, onToken }) {
  const config = getProviderConfig();
  if (!config.configured) {
    const err = new Error('AI provider API key is not configured');
    err.code = 'AI_NOT_CONFIGURED';
    throw err;
  }

  if (config.provider === 'claude') {
    return callClaude({ config, systemPrompt, messages, onToken });
  }
  return callGemini({ config, systemPrompt, messages, onToken });
}

module.exports = {
  getProviderConfig,
  generateReply
};

