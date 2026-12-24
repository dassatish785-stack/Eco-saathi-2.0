// Eco Saathi - Grounded AI Shopping Assistant Widget
// - In-memory chat state only (no localStorage PII or session persistence)
// - Calls POST /api/chat with SSE streaming + JSON fallback
// - Accessible, mobile-friendly, and styled with Eco Saathi brand tokens

(function () {
  if (document.getElementById('ecosaathi-ai-widget')) return;

  const DEFAULT_CONFIG = {
    whatsappNumber: '917978739732',
    supportEmail: 'support@ecosaathi.com',
    maxMessageLength: 500,
    aiLabel: 'Ask Saathi'
  };

  let config = { ...DEFAULT_CONFIG };
  let isOpen = false;
  let isSending = false;
  // Pure in-memory conversation state for the current page session
  const conversationHistory = [];

  const root = document.createElement('div');
  root.id = 'ecosaathi-ai-widget';
  root.className = 'eco-chat-root';
  root.innerHTML = `
    <!-- Floating Trigger Button -->
    <button
      type="button"
      id="ecoChatToggleBtn"
      class="eco-chat-toggle fixed bottom-5 right-5 sm:bottom-6 sm:right-6 z-50 flex items-center gap-2.5 bg-[#14532D] hover:bg-[#0e3b20] text-[#FFFFFF] px-4 sm:px-5 py-3.5 rounded-full shadow-2xl border border-[#4D9B59]/40 transition duration-200 focus:outline-none focus-visible:ring-4 focus-visible:ring-[#A8C5A0]"
      aria-label="Open Ask Saathi chat"
      aria-expanded="false"
      aria-controls="ecoChatPanel"
    >
      <span class="relative flex h-2.5 w-2.5" aria-hidden="true">
        <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#A8C5A0] opacity-75"></span>
        <span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#4D9B59]"></span>
      </span>
      <i class="fa-solid fa-comments text-sm" aria-hidden="true"></i>
      <span class="font-heading font-bold text-sm tracking-wide">Ask Saathi</span>
    </button>

    <!-- Chat Panel -->
    <section
      id="ecoChatPanel"
      class="eco-chat-panel hidden fixed bottom-[84px] right-3 sm:right-6 w-[calc(100vw-1.5rem)] sm:w-[400px] h-[min(78dvh,620px)] bg-[#F7F7ED] rounded-3xl z-50 flex flex-col border border-[#A8C5A0]/50 shadow-2xl overflow-hidden font-sans"
      role="dialog"
      aria-modal="false"
      aria-labelledby="ecoChatTitle"
    >
      <!-- Header -->
      <header class="bg-[#14532D] text-[#FFFFFF] px-4 py-3.5 flex items-center justify-between border-b border-[#1b6d3c]">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-10 h-10 rounded-2xl bg-[#1b6d3c] border border-[#A8C5A0]/40 flex items-center justify-center flex-shrink-0" aria-hidden="true">
            <i class="fa-solid fa-leaf text-[#A8C5A0] text-lg"></i>
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <h2 id="ecoChatTitle" class="font-heading font-bold text-sm leading-tight text-white">Eco Saathi</h2>
              <span class="bg-[#4D9B59] text-white text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full">
                Ask Saathi
              </span>
            </div>
            <p class="text-[11px] text-[#e8f1e6]/90 truncate mt-0.5">Bhubaneswar · Real catalogue &amp; FAQ answers</p>
          </div>
        </div>
        <button
          type="button"
          id="ecoChatCloseBtn"
          class="w-9 h-9 rounded-full hover:bg-[#1b6d3c] flex items-center justify-center text-[#e8f1e6] hover:text-white transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C5A0]"
          aria-label="Close Ask Saathi chat"
        >
          <i class="fa-solid fa-xmark text-lg" aria-hidden="true"></i>
        </button>
      </header>

      <!-- Messages Stream -->
      <div
        id="ecoChatMessages"
        class="flex-1 p-4 overflow-y-auto space-y-3.5 text-sm bg-[#F7F7ED]"
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
      >
        <!-- Welcome Message -->
        <div class="flex gap-2.5 items-start">
          <div class="w-7 h-7 rounded-xl bg-[#14532D] text-[#A8C5A0] flex items-center justify-center text-xs flex-shrink-0 mt-0.5" aria-hidden="true">
            <i class="fa-solid fa-leaf"></i>
          </div>
          <div class="bg-[#FFFFFF] rounded-2xl rounded-tl-sm p-3.5 shadow-sm border border-[#A8C5A0]/40 max-w-[88%] text-[#26332A] leading-relaxed">
            <div class="flex items-center gap-1.5 mb-1">
              <span class="text-[10px] font-bold uppercase tracking-wide text-[#4D9B59]">Ask Saathi</span>
            </div>
            <p class="font-semibold text-[#14532D] mb-1">Namaste! Welcome to Eco Saathi.</p>
            <p class="text-[13px] text-[#26332A]">
              I can help you find bamboo, sabai grass, jute, neem wood, or organic items by need and budget, or answer shipping, returns, and care questions.
            </p>
          </div>
        </div>

        <!-- Quick-Reply Buttons -->
        <div id="ecoChatQuickReplies" class="flex flex-wrap gap-2 pl-9" role="group" aria-label="Quick reply options">
          <button type="button" class="eco-quick-btn" data-prompt="Find a gift under 500 rupees">
            Find a gift
          </button>
          <button type="button" class="eco-quick-btn" data-prompt="Plastic-free kitchen items">
            Plastic-free kitchen
          </button>
          <button type="button" class="eco-quick-btn" data-prompt="Track my order">
            Track my order
          </button>
          <button type="button" class="eco-quick-btn" data-prompt="Talk to a person">
            Talk to a person
          </button>
        </div>
      </div>

      <!-- Typing Indicator -->
      <div id="ecoChatTyping" class="hidden px-4 py-2 bg-[#F7F7ED] text-xs text-[#526356] flex items-center gap-2 border-t border-[#A8C5A0]/20" aria-live="polite">
        <span class="eco-typing-dots flex items-center gap-1" aria-hidden="true">
          <span></span><span></span><span></span>
        </span>
        <span>Ask Saathi is thinking...</span>
      </div>

      <!-- Footer: Input + Human Hand-off -->
      <footer class="p-3 bg-[#FFFFFF] border-t border-[#A8C5A0]/40 space-y-2">
        <form id="ecoChatForm" class="flex items-end gap-2" novalidate>
          <label for="ecoChatInput" class="sr-only">Message Ask Saathi</label>
          <div class="flex-1 relative">
            <input
              id="ecoChatInput"
              type="text"
              maxlength="500"
              placeholder="Ask about gifts, kitchen items, shipping..."
              autocomplete="off"
              class="w-full bg-[#F7F7ED] focus:bg-[#FFFFFF] text-[#26332A] placeholder-[#526356]/70 text-sm pl-4 pr-14 py-2.5 rounded-full border border-[#A8C5A0]/60 focus:outline-none focus:ring-2 focus:ring-[#4D9B59]"
            />
            <span id="ecoChatCharCount" class="absolute right-3.5 top-1/2 -translate-y-1/2 text-[10px] text-[#526356]/80 pointer-events-none" aria-live="off">0/500</span>
          </div>
          <button
            type="submit"
            id="ecoChatSendBtn"
            class="w-10 h-10 rounded-full bg-[#14532D] hover:bg-[#4D9B59] disabled:opacity-50 disabled:cursor-not-allowed text-white flex items-center justify-center flex-shrink-0 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#14532D]"
            aria-label="Send message"
          >
            <i class="fa-solid fa-paper-plane text-xs" aria-hidden="true"></i>
          </button>
        </form>

        <div class="flex items-center justify-between gap-2 text-[11px] text-[#526356] px-1">
          <a
            id="ecoChatFooterWa"
            href="https://wa.me/917978739732"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 font-semibold text-[#14532D] hover:text-[#4D9B59] transition focus:outline-none focus-visible:underline"
          >
            <i class="fa-brands fa-whatsapp text-[#4D9B59] text-sm" aria-hidden="true"></i>
            <span>Chat on WhatsApp</span>
          </a>
          <a
            id="ecoChatFooterEmail"
            href="mailto:support@ecosaathi.com"
            class="inline-flex items-center gap-1 text-[#526356] hover:text-[#14532D] transition truncate focus:outline-none focus-visible:underline"
          >
            <i class="fa-regular fa-envelope" aria-hidden="true"></i>
            <span id="ecoChatFooterEmailText">support@ecosaathi.com</span>
          </a>
        </div>
      </footer>
    </section>
  `;

  document.body.appendChild(root);

  const toggleBtn = document.getElementById('ecoChatToggleBtn');
  const closeBtn = document.getElementById('ecoChatCloseBtn');
  const panel = document.getElementById('ecoChatPanel');
  const messagesEl = document.getElementById('ecoChatMessages');
  const typingEl = document.getElementById('ecoChatTyping');
  const form = document.getElementById('ecoChatForm');
  const input = document.getElementById('ecoChatInput');
  const sendBtn = document.getElementById('ecoChatSendBtn');
  const charCount = document.getElementById('ecoChatCharCount');
  const footerWa = document.getElementById('ecoChatFooterWa');
  const footerEmail = document.getElementById('ecoChatFooterEmail');
  const footerEmailText = document.getElementById('ecoChatFooterEmailText');

  // Load non-secret config (WhatsApp number, email, max length)
  fetch('/api/chat/config')
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data) return;
      config = { ...DEFAULT_CONFIG, ...data };
      input.maxLength = config.maxMessageLength;
      updateCharCount();
      refreshFooterHandoff();
    })
    .catch(() => {
      refreshFooterHandoff();
    });

  function updateCharCount() {
    charCount.textContent = `${input.value.length}/${config.maxMessageLength}`;
  }

  function buildClientWhatsAppUrl() {
    const recentUserTopics = conversationHistory
      .filter((m) => m.role === 'user')
      .slice(-3)
      .map((m) => m.content.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]').replace(/\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, '[phone]'))
      .map((t) => (t.length > 65 ? t.slice(0, 62) + '...' : t));

    const summary = recentUserTopics.length
      ? recentUserTopics.join(' | ')
      : 'Need help choosing an Eco Saathi product';
    const text = `Hi Eco Saathi team, I need help from your website chat. Summary: ${summary}`;
    return `https://wa.me/${config.whatsappNumber}?text=${encodeURIComponent(text)}`;
  }

  function refreshFooterHandoff(customHandoff) {
    const waUrl = customHandoff?.whatsappUrl || buildClientWhatsAppUrl();
    const email = customHandoff?.supportEmail || config.supportEmail;
    const mailUrl = customHandoff?.mailtoUrl || `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent('Eco Saathi Website Support')}`;
    footerWa.href = sanitizeUrl(waUrl);
    footerEmail.href = sanitizeUrl(mailUrl);
    footerEmailText.textContent = email;
  }

  function openPanel() {
    isOpen = true;
    panel.classList.remove('hidden');
    toggleBtn.setAttribute('aria-expanded', 'true');
    input.focus();
    scrollToBottom();
  }

  function closePanel(returnFocus = true) {
    isOpen = false;
    panel.classList.add('hidden');
    toggleBtn.setAttribute('aria-expanded', 'false');
    if (returnFocus) toggleBtn.focus();
  }

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  toggleBtn.addEventListener('click', () => {
    if (isOpen) closePanel(false);
    else openPanel();
  });

  closeBtn.addEventListener('click', () => closePanel(true));

  // Keyboard accessibility: Escape closes panel
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      closePanel(true);
    }
  });

  // Quick-reply buttons
  messagesEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.eco-quick-btn');
    if (!btn || isSending) return;
    const prompt = btn.getAttribute('data-prompt');
    if (prompt) sendMessage(prompt);
  });

  input.addEventListener('input', updateCharCount);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || isSending) return;
    sendMessage(text);
  });

  function setBusy(busy) {
    isSending = busy;
    sendBtn.disabled = busy;
    input.disabled = busy;
    typingEl.classList.toggle('hidden', !busy);
    if (busy) scrollToBottom();
  }

  async function sendMessage(rawText) {
    const text = rawText.trim().slice(0, config.maxMessageLength);
    if (!text) return;

    appendUserBubble(text);
    const historySnapshot = conversationHistory.slice(-8);
    conversationHistory.push({ role: 'user', content: text });
    if (conversationHistory.length > 20) conversationHistory.shift();

    input.value = '';
    updateCharCount();
    refreshFooterHandoff();
    setBusy(true);

    // Prepare streaming assistant bubble on first chunk
    let streamBubble = null;
    let accumulated = '';

    try {
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream'
        },
        body: JSON.stringify({
          message: text,
          history: historySnapshot,
          stream: true
        })
      });

      if (!resp.ok) {
        let errorMsg = `Sorry, I couldn't process that right now. Please try again or chat with our team on WhatsApp.`;
        try {
          const errData = await resp.json();
          if (errData && typeof errData.error === 'string') errorMsg = errData.error;
        } catch {
          // keep default message
        }
        setBusy(false);
        appendAssistantBubble({
          reply: errorMsg,
          products: [],
          showHandoff: true
        });
        return;
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();

      if (contentType.includes('text/event-stream') && resp.body) {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let finalPayload = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            const lines = frame.split('\n');
            let eventName = 'message';
            let dataLine = '';
            for (const line of lines) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
            }
            if (!dataLine) continue;

            let parsed;
            try {
              parsed = JSON.parse(dataLine);
            } catch {
              continue;
            }

            if (eventName === 'token' && typeof parsed.text === 'string') {
              typingEl.classList.add('hidden');
              accumulated += parsed.text;
              if (!streamBubble) {
                streamBubble = createAssistantBubbleShell();
              }
              streamBubble.textContainer.innerHTML = renderSafeMarkdown(accumulated);
              scrollToBottom();
            } else if (eventName === 'done') {
              finalPayload = parsed;
            }
          }
        }

        setBusy(false);
        const payload = finalPayload || { reply: accumulated || "I'm not sure about that. Please reach our team on WhatsApp.", products: [], showHandoff: !accumulated };
        if (!streamBubble) {
          appendAssistantBubble(payload);
        } else {
          finalizeAssistantBubble(streamBubble, payload);
        }
        if (payload.reply) {
          conversationHistory.push({ role: 'assistant', content: payload.reply.slice(0, config.maxMessageLength) });
        }
        if (payload.handoff) refreshFooterHandoff(payload.handoff);
      } else {
        const data = await resp.json();
        setBusy(false);
        appendAssistantBubble(data);
        if (data.reply) {
          conversationHistory.push({ role: 'assistant', content: data.reply.slice(0, config.maxMessageLength) });
        }
        if (data.handoff) refreshFooterHandoff(data.handoff);
      }
    } catch {
      setBusy(false);
      appendAssistantBubble({
        reply: `Sorry, I couldn't connect right now. Please try again in a moment, or contact our team on WhatsApp or at ${config.supportEmail}.`,
        products: [],
        showHandoff: true
      });
    } finally {
      if (isOpen) input.focus();
    }
  }

  function appendUserBubble(text) {
    const row = document.createElement('div');
    row.className = 'flex justify-end';
    const bubble = document.createElement('div');
    bubble.className = 'bg-[#14532D] text-[#FFFFFF] rounded-2xl rounded-tr-sm px-3.5 py-2.5 max-w-[85%] shadow-sm text-[13px] leading-relaxed break-words';
    bubble.textContent = text;
    row.appendChild(bubble);
    messagesEl.appendChild(row);
    scrollToBottom();
  }

  function createAssistantBubbleShell() {
    const row = document.createElement('div');
    row.className = 'flex gap-2.5 items-start eco-fade-in';

    const avatar = document.createElement('div');
    avatar.className = 'w-7 h-7 rounded-xl bg-[#14532D] text-[#A8C5A0] flex items-center justify-center text-xs flex-shrink-0 mt-0.5';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.innerHTML = '<i class="fa-solid fa-leaf"></i>';

    const bubble = document.createElement('div');
    bubble.className = 'bg-[#FFFFFF] rounded-2xl rounded-tl-sm p-3.5 shadow-sm border border-[#A8C5A0]/40 max-w-[88%] text-[#26332A] text-[13px] leading-relaxed space-y-2.5 min-w-0';

    const label = document.createElement('div');
    label.className = 'text-[10px] font-bold uppercase tracking-wide text-[#4D9B59]';
    label.textContent = config.aiLabel || 'Ask Saathi';

    const textContainer = document.createElement('div');
    textContainer.className = 'eco-chat-text break-words';

    const extras = document.createElement('div');
    extras.className = 'space-y-2.5';

    bubble.appendChild(label);
    bubble.appendChild(textContainer);
    bubble.appendChild(extras);
    row.appendChild(avatar);
    row.appendChild(bubble);
    messagesEl.appendChild(row);

    return { row, bubble, textContainer, extras };
  }

  function appendAssistantBubble(payload) {
    const shell = createAssistantBubbleShell();
    shell.textContainer.innerHTML = renderSafeMarkdown(payload.reply || '');
    finalizeAssistantBubble(shell, payload);
  }

  function finalizeAssistantBubble(shell, payload) {
    shell.textContainer.innerHTML = renderSafeMarkdown(payload.reply || '');

    // Product cards
    if (Array.isArray(payload.products) && payload.products.length > 0) {
      const list = document.createElement('div');
      list.className = 'grid grid-cols-1 gap-2.5 pt-2 border-t border-[#e8f1e6]';
      for (const p of payload.products) {
        list.appendChild(buildProductCard(p));
      }
      shell.extras.appendChild(list);
    }

    // Human hand-off buttons (WhatsApp + Email)
    if (payload.showHandoff) {
      const handoffBox = document.createElement('div');
      handoffBox.className = 'flex flex-wrap gap-2 pt-2 border-t border-[#e8f1e6]';

      const waUrl = sanitizeUrl(payload.handoff?.whatsappUrl || buildClientWhatsAppUrl());
      const waLink = document.createElement('a');
      waLink.href = waUrl;
      waLink.target = '_blank';
      waLink.rel = 'noopener noreferrer';
      waLink.className = 'inline-flex items-center gap-1.5 bg-[#14532D] hover:bg-[#4D9B59] text-white text-xs font-semibold px-3 py-2 rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C5A0]';
      waLink.innerHTML = '<i class="fa-brands fa-whatsapp text-sm" aria-hidden="true"></i><span>Chat on WhatsApp</span>';

      const emailAddr = payload.handoff?.supportEmail || config.supportEmail;
      const mailUrl = sanitizeUrl(payload.handoff?.mailtoUrl || `mailto:${encodeURIComponent(emailAddr)}?subject=${encodeURIComponent('Eco Saathi Website Support')}`);
      const mailLink = document.createElement('a');
      mailLink.href = mailUrl;
      mailLink.className = 'inline-flex items-center gap-1.5 bg-[#F7F7ED] hover:bg-[#e8f1e6] text-[#14532D] border border-[#A8C5A0] text-xs font-semibold px-3 py-2 rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4D9B59]';
      mailLink.innerHTML = `<i class="fa-regular fa-envelope" aria-hidden="true"></i><span></span>`;
      mailLink.querySelector('span').textContent = emailAddr;

      handoffBox.appendChild(waLink);
      handoffBox.appendChild(mailLink);
      shell.extras.appendChild(handoffBox);
    }

    // Thumbs up / down feedback
    const fbRow = document.createElement('div');
    fbRow.className = 'flex items-center justify-between pt-2 border-t border-[#F7F7ED] text-[11px] text-[#526356]';

    const promptSpan = document.createElement('span');
    promptSpan.textContent = 'Helpful?';

    const btns = document.createElement('div');
    btns.className = 'flex items-center gap-1.5';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'w-7 h-7 rounded-full hover:bg-[#e8f1e6] text-[#526356] hover:text-[#14532D] flex items-center justify-center transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4D9B59]';
    upBtn.setAttribute('aria-label', 'Thumbs up — helpful reply');
    upBtn.innerHTML = '<i class="fa-regular fa-thumbs-up" aria-hidden="true"></i>';

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'w-7 h-7 rounded-full hover:bg-[#F7F7ED] text-[#526356] hover:text-[#795548] flex items-center justify-center transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#795548]';
    downBtn.setAttribute('aria-label', 'Thumbs down — not helpful');
    downBtn.innerHTML = '<i class="fa-regular fa-thumbs-down" aria-hidden="true"></i>';

    const sendFeedback = (rating) => {
      fetch('/api/chat/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating })
      }).catch(() => {});
      btns.innerHTML = '<span class="text-[#14532D] font-semibold">Thanks for the feedback!</span>';
    };

    upBtn.addEventListener('click', () => sendFeedback('up'));
    downBtn.addEventListener('click', () => sendFeedback('down'));

    btns.appendChild(upBtn);
    btns.appendChild(downBtn);
    fbRow.appendChild(promptSpan);
    fbRow.appendChild(btns);
    shell.extras.appendChild(fbRow);

    scrollToBottom();
  }

  function buildProductCard(p) {
    const card = document.createElement('article');
    card.className = 'bg-[#F7F7ED] border border-[#A8C5A0]/50 rounded-2xl p-2.5 flex flex-col gap-2';

    const top = document.createElement('div');
    top.className = 'flex items-start gap-2.5';

    const img = document.createElement('img');
    img.src = sanitizeUrl(p.image || '/images/products/bamboo-toothbrush-pack-4.jpg');
    img.alt = p.title || 'Eco Saathi product';
    img.loading = 'lazy';
    img.className = 'w-14 h-14 rounded-xl object-cover flex-shrink-0 bg-white border border-[#A8C5A0]/30';
    img.addEventListener('error', () => {
      img.src = '/images/products/bamboo-toothbrush-pack-4.jpg';
    }, { once: true });

    const info = document.createElement('div');
    info.className = 'flex-1 min-w-0';

    const title = document.createElement('h3');
    title.className = 'text-xs font-bold text-[#14532D] leading-snug line-clamp-2 font-heading';
    title.textContent = p.title || 'Product';

    const meta = document.createElement('div');
    meta.className = 'flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-1 text-[11px]';

    const price = document.createElement('span');
    price.className = 'font-bold text-[#26332A]';
    price.textContent = `₹${p.price}`;
    meta.appendChild(price);

    const stock = document.createElement('span');
    const inStock = Boolean(p.in_stock && Number(p.stock) > 0);
    stock.className = inStock
      ? 'text-[#14532D] font-semibold'
      : 'text-[#795548] font-semibold';
    stock.textContent = inStock ? `In stock (${p.stock})` : 'Out of stock';
    meta.appendChild(stock);

    info.appendChild(title);
    info.appendChild(meta);
    top.appendChild(img);
    top.appendChild(info);

    const actions = document.createElement('div');
    actions.className = 'flex items-center gap-2';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.disabled = !inStock;
    addBtn.className = inStock
      ? 'flex-1 bg-[#14532D] hover:bg-[#4D9B59] text-white text-[11px] font-bold px-2.5 py-1.5 rounded-xl transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C5A0]'
      : 'flex-1 bg-[#e8f1e6] text-[#526356] text-[11px] font-semibold px-2.5 py-1.5 rounded-xl cursor-not-allowed';
    addBtn.textContent = inStock ? 'Add to cart' : 'Out of stock';
    addBtn.addEventListener('click', () => {
      if (!inStock) return;
      if (typeof window.quickAddToCart === 'function') {
        window.quickAddToCart(p.id, p.title, Number(p.price), p.image);
      } else if (window.App && typeof window.App.addToCart === 'function') {
        window.App.addToCart(p.id, p.title, Number(p.price), p.image);
      }
      addBtn.textContent = 'Added!';
      setTimeout(() => {
        if (inStock) addBtn.textContent = 'Add to cart';
      }, 1500);
    });

    const viewBtn = document.createElement('button');
    viewBtn.type = 'button';
    viewBtn.className = 'flex-1 bg-white hover:bg-[#e8f1e6] text-[#14532D] border border-[#A8C5A0] text-[11px] font-bold px-2.5 py-1.5 rounded-xl transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4D9B59]';
    viewBtn.textContent = 'View product';
    viewBtn.addEventListener('click', () => {
      if (typeof window.viewProductDetail === 'function') {
        window.viewProductDetail(p.handle);
      } else {
        window.location.hash = `product/${encodeURIComponent(p.handle || '')}`;
      }
      if (window.innerWidth < 640) closePanel(false);
    });

    actions.appendChild(addBtn);
    actions.appendChild(viewBtn);

    card.appendChild(top);
    card.appendChild(actions);
    return card;
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  function sanitizeUrl(rawUrl) {
    const value = String(rawUrl || '').trim();
    if (
      value.startsWith('/') ||
      value.startsWith('https://') ||
      value.startsWith('http://') ||
      value.startsWith('mailto:')
    ) {
      return value;
    }
    return '#';
  }

  function renderSafeMarkdown(md) {
    if (!md) return '';
    let html = escapeHtml(md);
    // Bold **text**
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong class="font-semibold text-[#14532D]">$1</strong>');
    // Bullet lines
    html = html.replace(/(?:^|\n)[•\-]\s+(.+?)(?=\n|$)/g, '<div class="flex gap-1.5 items-start mt-1"><span class="text-[#4D9B59] font-bold">•</span><span>$1</span></div>');
    // Preserve paragraphs and line breaks
    html = html.replace(/\n{2,}/g, '</p><p class="mt-2">').replace(/\n/g, '<br/>');
    return `<p>${html}</p>`;
  }
})();
