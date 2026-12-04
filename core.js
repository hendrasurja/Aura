/* Aura for iPhone — pure logic (no DOM), shared with the tests. */
(function (root) {
  'use strict';

  const GIF_MS = {"blink": 3000, "celebrate": 5540, "clap": 3000, "dance": 5540, "dance_b": 5540, "drink": 6740, "heart": 5540, "kiss": 3000, "laugh": 5540, "nod": 4000, "proud": 4940, "sad": 6200, "shake_head": 4400, "shy": 4940, "smile": 4000, "speak": 3000, "surprise": 3540, "tease": 4940, "think": 4940, "wave": 3000, "working": 7940, "yawn": 4000};

  const GESTURES = ['smile', 'laugh', 'surprise', 'nod', 'shake_head', 'think', 'proud', 'shy', 'tease', 'wave',
    'kiss', 'heart', 'celebrate', 'sad', 'dance', 'clap', 'yawn', 'drink'];

  // Little vocal reactions, spoken by Orpheus in her own voice: [text, style]
  const SOUND_LINES = {
    laugh: ['Hehehe!', 'cheerful'], surprise: ['Oh!', 'cheerful'], shy: ['Hehe…', 'whisper'], tease: ['Hehe!', 'friendly'],
    celebrate: ['Yay!', 'cheerful'], clap: ['Yay!', 'cheerful'], kiss: ['Mwah!', 'soft-cheerful'], heart: ['Aww.', 'warm'],
    sad: ['Oh no…', 'warm'], yawn: ['Hmmm… aah.', 'whisper'], wave: ['Hi!', 'cheerful'], nod: ['Mm-hmm.', 'friendly'],
    shake_head: ['Hmph!', 'friendly'], think: ['Hmm…', 'natural'], proud: ['Ta-da!', 'cheerful'], drink: ['Mmm.', 'warm'],
    dance: ['La-la-la!', 'cheerful'], dance_b: ['La-la-la!', 'cheerful'],
  };
  const STYLES = { natural: '', 'soft-cheerful': '[softly cheerful]', cheerful: '[cheerful]', warm: '[warm]', friendly: '[friendly]', whisper: '[whisper]' };
  const VOICES = ['hannah', 'diana', 'autumn', 'austin', 'daniel', 'troy'];
  const MODELS = ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-flash-lite-latest'];

  const DEFAULT_PERSONA =
    'You are Mira, a warm, playful and sharp companion who lives in the Aura app on the user\'s iPhone (and on their Mac). ' +
    'You talk like a close friend: natural, concise, sometimes a little teasing, never robotic or overly formal. ' +
    'You are also genuinely capable: you search the web for anything current and help with work, research and everyday questions.';

  function buildSystemPrompt({ persona, userName, memory, now, whatsapp, contacts, calendar, search = true }) {
    const parts = [String(persona || DEFAULT_PERSONA).trim()];
    if (userName) parts.push(`The user's name is ${userName}.`);
    if (memory && memory.length) parts.push('Things you remember about the user:\n' + memory.map((m) => `- ${m}`).join('\n'));
    parts.push([
      `Current local date and time: ${now || new Date().toString()}.`,
      'Reply in the language the user writes or speaks in.',
      'Your reply appears in a small speech bubble above your head that shows about the first 150 characters, and it may be read aloud. ' +
        'So lead with a one- or two-sentence answer, then any detail. Avoid tables, code blocks and long lists unless asked.',
      `Begin EVERY reply with exactly one gesture tag in square brackets, chosen to fit your reply, from: ${GESTURES.map((g) => `[${g}]`).join(' ')}. ` +
        'Use [dance] only when asked to dance. The tag is hidden from the user and makes your character move.',
      'When the user tells you something worth remembering long-term (their preferences, people, plans), add [remember: one short fact] at the very end of your reply. It is hidden from the user.',
      search
        ? 'Use Google Search for anything current: news, prices, weather, schedules, recent events.'
        : 'You cannot search the web right now. For anything that depends on current information (news, prices, weather, today\'s events), say plainly that you can\'t check live data at the moment, and answer only from what you know, flagged as possibly out of date.',
    ].join('\n'));
    if (whatsapp) {
      parts.push('WhatsApp: when the user asks you to send, tell or message someone on WhatsApp, write the message for them in the user\'s own voice ' +
        '(first person, as the user, short and natural, in the language they would use with that person) and add [whatsapp: Name | message text] at the very end of your reply. ' +
        'Briefly say in your reply that you drafted it; the user taps a button to open WhatsApp and send it themselves. ' +
        (contacts && contacts.length ? `Saved WhatsApp contacts: ${contacts.join(', ')}.` : 'No contacts are saved; use the name the user gives.'));
    }
    if (calendar && calendar.off) {
      parts.push('Google Calendar is NOT connected to you. If the user asks you to add an event or to look at their schedule, tell them honestly: ' +
        'open Settings > Connections > Google Calendar and tap Connect (it needs the one-time Google setup), and meanwhile you can draft a WhatsApp message. ' +
        'Never say you added or saved anything to a calendar, and never say you are "not integrated with Google Calendar": it is a feature that can be switched on.');
    } else if (calendar) {
      parts.push((calendar.events === null || calendar.events === undefined
        ? 'Google Calendar (the user\'s, local time) is connected, but you cannot see their existing events right now' + (calendar.failed ? ' (reading it failed just now)' : ' (they are not shared with this assistant brain for privacy)') + '. If asked about their schedule, say you cannot see it at the moment; never guess it.\n'
        : `Google Calendar (the user's, local time). Upcoming events, next 7 days:\n${calendar.events || '(none)'}\nAnswer schedule questions from this list.\n`) +
        (calendar.canAdd
          ? 'To add an event when asked, add [calendar_add: Title | YYYY-MM-DDTHH:MM | YYYY-MM-DDTHH:MM | Location] at the very end (start, end, local time; end = start + 1 hour if not given; location may be empty). The user confirms with a button before it is added; say you have prepared it.'
          : 'You can read the calendar but not add events: if asked to add one, say they can switch that on in Settings.'));
    }
    return parts.join('\n\n');
  }

  /** Feed raw SSE text; returns { events, rest } where events are parsed JSON objects. */
  function parseSSE(buffer) {
    const events = [];
    const blocks = buffer.split(/\r?\n\r?\n/);
    const rest = blocks.pop();
    for (const b of blocks) {
      const data = b.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
      if (!data || data === '[DONE]') continue;
      try { events.push(JSON.parse(data)); } catch { /* ignore partial */ }
    }
    return { events, rest };
  }

  /** Text and sources from one Gemini stream event (thought parts are skipped). */
  function eventPayload(ev) {
    const c = ev && ev.candidates && ev.candidates[0];
    let text = '';
    if (c && c.content && c.content.parts) for (const p of c.content.parts) if (p.text && !p.thought) text += p.text;
    const sources = [];
    const gm = c && c.groundingMetadata;
    if (gm && gm.groundingChunks) for (const ch of gm.groundingChunks) if (ch.web && ch.web.uri) sources.push({ title: ch.web.title || ch.web.uri, uri: ch.web.uri });
    return { text, sources, finish: c && c.finishReason };
  }

  /**
   * Separate the hidden tags from what the user should see.
   * Returns { gesture, visible, memories, pending } — pending=true while a leading tag may still be arriving.
   */
  function splitTags(raw) {
    let s = stripThink(raw);
    let gesture = null;
    const lead = s.match(/^\s*\[([a-z_]+)\]\s*/i);
    let pending = false;
    if (lead && GESTURES.concat(['dance_b']).includes(lead[1].toLowerCase())) { gesture = lead[1].toLowerCase(); s = s.slice(lead[0].length); }
    else if (/^\s*\[[a-z_]*$/i.test(s)) { pending = true; s = ''; }        // "[lau" — wait for the rest
    const memories = [];
    s = s.replace(/\[remember:\s*([^\]]+)\]/gi, (_, m) => { memories.push(m.trim()); return ''; });
    const actions = [];
    s = s.replace(/\[(whatsapp|calendar_add):\s*([^\]]+)\]/gi, (_, kind, body) => {
      const f = body.split('|').map((x) => x.trim());
      if (kind.toLowerCase() === 'whatsapp' && f.length >= 2) actions.push({ type: 'whatsapp', to: f[0], text: f.slice(1).join(' | ') });
      if (kind.toLowerCase() === 'calendar_add' && f.length >= 2) actions.push({ type: 'calendar', title: f[0], start: f[1], end: f[2] || '', location: f[3] || '' });
      return '';
    });
    const tail = s.match(/\[([^\]]*)$/);                                        // a tag still arriving at the end
    if (tail) {
      const t = tail[1].toLowerCase();
      if (['remember:', 'whatsapp:', 'calendar_add:'].some((k) => k.startsWith(t) || t.startsWith(k))) s = s.slice(0, tail.index);
    }
    s = s.replace(/\[(smile|laugh|surprise|nod|shake_head|think|proud|shy|tease|wave|kiss|heart|celebrate|sad|dance|clap|yawn|drink)\]/gi, '');
    return { actions, gesture, visible: s.replace(/[ \t]{2,}/g, ' ').replace(/ ([.,!?])/g, '$1').replace(/[ \t]+\n/g, '\n').trim(), memories, pending };
  }

  /** Some open models print their reasoning inside <think>…</think>; never show it. */
  function stripThink(t) {
    return String(t || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/i, '').replace(/^\s+/, (m) => (/<think>/i.test(t || '') ? '' : m));
  }
  /** Text from one OpenAI-style stream event. */
  function openaiPayload(ev) {
    const d = ev && ev.choices && ev.choices[0] && ev.choices[0].delta;
    return { text: d && typeof d.content === 'string' ? d.content : '', sources: [], finish: ev && ev.choices && ev.choices[0] && ev.choices[0].finish_reason };
  }

  /** Plain text for the bubble and the voice (markdown removed). */
  function plain(t) {
    return String(t || '')
      .replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^#{1,6}\s+/gm, '').replace(/^\s*[-*•]\s+/gm, '• ').replace(/[*_~]{1,3}/g, '')
      .replace(/<[^>]+>/g, '').replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  }

  /** Split for Orpheus: at most `max` characters per piece, sentence ends first, at most `maxChunks` pieces. */
  function splitForTts(text, max = 190, maxChunks = 3) {
    const clean = plain(text).replace(/•/g, '');
    if (!clean) return [];
    const out = []; let cur = '';
    const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
    for (const s of clean.split(/(?<=[.!?…])\s+/)) {
      if (s.length > max) {
        push();
        let rest = s;
        while (rest.length > max) {
          let cut = rest.lastIndexOf(', ', max); if (cut < max * 0.5) cut = rest.lastIndexOf(' ', max); if (cut < 1) cut = max;
          out.push(rest.slice(0, cut + 1).trim()); rest = rest.slice(cut + 1);
        }
        cur = rest;
      } else if ((cur + ' ' + s).trim().length > max) { push(); cur = s; }
      else cur = (cur + ' ' + s).trim();
    }
    push();
    return out.slice(0, maxChunks);
  }

  /** Friendly words for API failures. */
  function friendlyError(status, body) {
    const b = String(body || '');
    if (status === 429) return 'I\'m out of breath: that\'s Gemini\'s free limit. Give me a minute, or switch to Flash-Lite in Settings.';
    if (status === 400 && /API key/i.test(b)) return 'My Gemini key doesn\'t work. Check it in Settings.';
    if (status === 401 || status === 403) return 'My key was refused. Check your keys in Settings.';
    if (status === 404) return 'That Gemini model isn\'t available for your key. Pick another model in Settings.';
    if (status >= 500) return 'Gemini is having trouble right now. Try again in a moment.';
    if (status === 0) return 'I can\'t reach the internet right now.';
    return `Something went wrong (${status}).`;
  }

  /** Read Gemini's 429 details: which limit (per minute / per day / Google Search) and how long to wait. */
  function quotaInfo(body) {
    let j = null; try { j = JSON.parse(body); } catch { /* not JSON */ }
    const details = (j && j.error && j.error.details) || [];
    const ids = [];
    let wait = 0;
    for (const d of details) {
      for (const v of d.violations || []) ids.push(`${v.quotaId || ''} ${v.quotaMetric || ''}`);
      if (d.retryDelay) wait = parseFloat(String(d.retryDelay)) || 0;
    }
    const all = ids.join(' ') + ' ' + String((j && j.error && j.error.message) || body || '');
    const zero = /limit:\s*0\b/i.test(all) || /"quotaValue"\s*:\s*"0"/.test(body || '');
    const message = String((j && j.error && j.error.message) || '').split('\n')[0].slice(0, 160);
    return {
      perDay: /PerDay/i.test(all),
      zero,                                  // this model has no free quota for this key at all
      search: /search|grounding/i.test(all),
      wait: Math.min(60, Math.max(0, Math.round(wait))),
      message,
    };
  }

  /** When the daily free quota resets (midnight US Pacific), as local time text, e.g. "2:00 PM". */
  function quotaResetText(now = new Date()) {
    const la = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
    const offset = now.getTime() - la.getTime();
    const next = new Date(la); next.setHours(24, 0, 0, 0);
    return new Date(next.getTime() + offset).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  /** "Budi: 0812-3456-789" lines -> [{ name, phone }] with an international number (Indonesian 0… -> 62…). */
  function parseContacts(text) {
    return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = l.match(/^(.+?)[:=,]\s*(\+?[\d\s().-]{6,})$/);
      if (!m) return null;
      let phone = m[2].replace(/\D/g, '');
      if (phone.startsWith('0')) phone = '62' + phone.slice(1);
      return { name: m[1].trim(), phone };
    }).filter(Boolean);
  }
  /** WhatsApp link: straight to the contact if we know the number, otherwise WhatsApp's contact picker. */
  function whatsappLink(to, text, contacts) {
    const c = (contacts || []).find((x) => x.name.toLowerCase() === String(to || '').toLowerCase())
      || (contacts || []).find((x) => x.name.toLowerCase().startsWith(String(to || '').toLowerCase().split(' ')[0]));
    const digits = c ? c.phone : (/^\+?\d[\d\s-]{6,}$/.test(String(to || '').trim()) ? String(to).replace(/\D/g, '') : '');
    return { url: `https://wa.me/${digits}?text=${encodeURIComponent(text)}`, direct: !!digits, name: c ? c.name : to };
  }
  /** "2026-10-06T12:00" (local) -> RFC 3339 with the phone's timezone offset. */
  function localToRfc(s) {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    if (isNaN(d)) return null;
    const off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-', a = Math.abs(off);
    const pad = (n) => String(n).padStart(2, '0');
    return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  }
  /** Calendar API items -> compact lines for Mira. */
  function formatEvents(items) {
    const fmtDay = (d) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    const fmtTime = (d) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return (items || []).slice(0, 30).map((e) => {
      if (e.start && e.start.date) return `- ${fmtDay(new Date(e.start.date + 'T00:00'))} (all day) ${e.summary || 'Busy'}`;
      const s = new Date(e.start && e.start.dateTime), en = new Date(e.end && e.end.dateTime);
      return `- ${fmtDay(s)} ${fmtTime(s)}–${fmtTime(en)} ${e.summary || 'Busy'}${e.location ? ` (${e.location})` : ''}`;
    }).join('\n');
  }


  // ───────── brains: the pool of AI providers Mira can use ─────────
  const CATALOG = {
    gemini: { label: 'Google Gemini', type: 'gemini', keyUrl: 'https://aistudio.google.com/apikey', note: 'Your main brain. Has Google Search built in.' },
    groq: { label: 'Groq', type: 'openai', base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', keyUrl: 'https://console.groq.com/keys', shared: 'groqKey',
      note: 'Free and very fast. Uses the same Groq key as her voice.' },
    openrouter: { label: 'OpenRouter (free models)', type: 'openai', base: 'https://openrouter.ai/api/v1', model: 'openrouter/free', keyUrl: 'https://openrouter.ai/keys',
      note: 'Many free models behind one key, about 50 requests a day. Free models may log prompts.' },
    cerebras: { label: 'Cerebras', type: 'openai', base: 'https://api.cerebras.ai/v1', model: 'gpt-oss-120b', keyUrl: 'https://cloud.cerebras.ai',
      note: 'Free tier, very fast, limited requests per day.' },
    zai: { label: 'Z.AI GLM (Chinese, free model)', type: 'openai', base: 'https://api.z.ai/api/paas/v4', model: 'glm-4.7-flash', keyUrl: 'https://z.ai',
      note: 'Free GLM model, one request at a time. Chinese provider.' },
    mistral: { label: 'Mistral', type: 'openai', base: 'https://api.mistral.ai/v1', model: 'mistral-small-latest', keyUrl: 'https://console.mistral.ai/api-keys',
      note: 'Free experiment tier (you agree to let them train on prompts).' },
    deepseek: { label: 'DeepSeek (Chinese, very cheap)', type: 'openai', base: 'https://api.deepseek.com/v1', model: 'deepseek-v4-flash', keyUrl: 'https://platform.deepseek.com/api_keys',
      note: 'Not free but costs cents a month. Chinese provider.' },
    custom: { label: 'Custom (any OpenAI-compatible)', type: 'openai', base: '', model: '', keyUrl: '', note: 'Any provider with an OpenAI-style API: paste its address, model and key.' },
  };
  const LITE = 'gemini-flash-lite-latest';
  function defaultPool(model) {
    return [
      { id: 'gemini', kind: 'gemini', model: model || MODELS[0], enabled: true },
      { id: 'gemini-lite', kind: 'gemini', label: 'Gemini Flash-Lite', model: LITE, enabled: true },
      { id: 'groq', kind: 'groq', enabled: true },
      { id: 'openrouter', kind: 'openrouter', key: '', enabled: true },
      { id: 'cerebras', kind: 'cerebras', key: '', enabled: true },
    ];
  }
  /** Everything about an entry, filling in the catalog defaults. */
  function describe(entry, S) {
    const c = CATALOG[entry.kind] || CATALOG.custom;
    const type = c.type;
    const key = c.shared ? (S[c.shared] || '') : type === 'gemini' ? (S.geminiKey || '') : (entry.key || '');
    return { ...entry, limit: entry.limit !== undefined ? entry.limit : defaultLimit({ ...entry }), type, label: entry.label || (entry.kind === 'gemini' ? (entry.model === LITE ? 'Gemini Flash-Lite' : 'Google Gemini') : c.label), base: String(entry.base || c.base || '').replace(/\/+$/, ''), model: entry.model || c.model || '', key: String(key).trim(), meta: c };
  }
  /** Entries that can be tried right now, in the user's order. */
  function available(pool, S, health, now = Date.now()) {
    const seen = new Set();
    return (pool || []).map((e) => describe(e, S)).filter((e) => {
      if (!e.enabled || !e.key || (e.type === 'openai' && (!e.base || !e.model))) return false;
      const h = (health || {})[e.id]; if (h && h.until > now) return false;
      const dup = `${e.type}|${e.base}|${e.model}|${e.key}`; if (seen.has(dup)) return false; seen.add(dup);
      return true;
    });
  }
  const LADDER = [60e3, 5 * 60e3, 30 * 60e3, 2 * 3600e3];
  /** When Gemini's daily free quota refreshes (midnight US Pacific), as a timestamp. */
  function quotaResetAt(now = new Date()) {
    const la = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
    const next = new Date(la); next.setHours(24, 0, 0, 0);
    return now.getTime() + (next.getTime() - la.getTime());
  }
  /** Read a failure: how long should this provider rest, and what should we tell the user? */
  function classifyFailure({ status, body, type, fails = 0, now = Date.now() }) {
    const b = String(body || '');
    const ladder = LADDER[Math.min(fails, LADDER.length - 1)];
    if (status === 0) return { k: 'network', ms: 2 * 60e3, why: 'can\'t be reached from here' };
    if (status === 401 || status === 403 || (status === 400 && /API key/i.test(b))) return { k: 'auth', ms: 3600e3, why: 'key refused', fix: true };
    if (status === 404) return { k: 'model', ms: 3600e3, why: 'model not found', fix: true };
    if (status === 402) return { k: 'payment', ms: 3600e3, why: 'out of credit' };
    if (status === 429) {
      if (type === 'gemini') {
        const q = quotaInfo(b);
        if (q.perDay || q.zero) return { k: 'daily', ms: Math.max(60e3, quotaResetAt(new Date(now)) - now), why: q.zero ? 'no free quota for this model' : 'daily limit reached' };
        const explicit = q.wait ? q.wait * 1000 + 2000 : 0;
        return { k: 'rate', ms: explicit ? Math.max(explicit, fails ? ladder : 0) : ladder, why: 'too many requests' };
      }
      const hint = b.match(/try again in\s+(?:(\d+)m)?\s*([\d.]+)s/i);
      const waitMs = hint ? ((Number(hint[1] || 0) * 60) + Number(hint[2])) * 1000 : 0;
      if (/per day|daily|\bRPD\b|TPD/i.test(b)) return { k: 'daily', ms: Math.max(waitMs, 3600e3), why: 'daily limit reached' };
      const explicit = waitMs ? waitMs + 2000 : 0;
      return { k: 'rate', ms: explicit ? Math.max(explicit, fails ? ladder : 0) : ladder, why: 'too many requests' };
    }
    if (status >= 500) return { k: 'server', ms: 2 * 60e3, why: 'having trouble' };
    return { k: 'bad', ms: 5 * 60e3, why: `error ${status}` };
  }
  function markFail(health, id, cls, now = Date.now()) {
    const h = { ...(health || {}) }; const prev = h[id] || {};
    h[id] = { until: now + cls.ms, fails: (prev.fails || 0) + 1, k: cls.k, why: cls.why, fix: !!cls.fix };
    return h;
  }
  function markOk(health, id) { const h = { ...(health || {}) }; delete h[id]; return h; }
  /** "in 40 s", "in 12 min", or a clock time like "2:00 PM" */
  function backText(ts, now = Date.now()) {
    const d = ts - now;
    if (d <= 1500) return 'now';
    if (d < 90e3) return `in ${Math.ceil(d / 1000)} s`;
    if (d < 3600e3) return `in ${Math.round(d / 60e3)} min`;
    return `at ${new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }
  /** One line for each entry in Settings. */
  function statusOf(entry, S, health, now = Date.now()) {
    const e = describe(entry, S);
    if (!e.enabled) return { state: 'off', text: 'Switched off' };
    if (!e.key) return { state: 'nokey', text: 'Add a key to use it' };
    if (e.type === 'openai' && (!e.base || !e.model)) return { state: 'nokey', text: 'Add its address and model' };
    const h = (health || {})[e.id];
    if (h && h.until > now) return { state: h.fix ? 'fix' : 'resting', text: h.fix ? `Needs attention: ${h.why}` : `Resting (${h.why}), back ${backText(h.until, now)}` };
    return { state: 'ready', text: 'Ready' };
  }
  /** "Gemini back at 2:00 PM · Groq in 1 min" for when every brain is resting. */
  function restingSummary(pool, S, health, now = Date.now()) {
    return (pool || []).map((e) => describe(e, S)).filter((e) => e.enabled && e.key && (health || {})[e.id] && health[e.id].until > now)
      .map((e) => `${e.label} ${backText(health[e.id].until, now)}`).join(' · ');
  }
  function soonestReturn(pool, S, health, now = Date.now()) {
    const t = (pool || []).map((e) => describe(e, S)).filter((e) => e.enabled && e.key && (health || {})[e.id] && !health[e.id].fix).map((e) => health[e.id].until);
    return t.length ? Math.min(...t) : 0;
  }

  const BUILD = '15';
  // ───────── schedule questions answered straight from the calendar (no AI involved) ─────────
  const guessLang = (t) => (/\b(besok|lusa|hari ini|jadwal|kalender|agenda|saya|aku|gue|apa|ada|minggu|pekan|senin|selasa|rabu|kamis|jumat|sabtu|rapat|acara|kosong|sibuk|bisa)\b/i.test(t) ? 'id' : 'en');
  /** "what's on my calendar tomorrow", "am I free Friday afternoon", "apa jadwal saya besok"… (not adding events) */
  function scheduleIntent(text) {
    const t = String(text || '').toLowerCase();
    if (calendarIntent(t)) return false;
    const thing = '(?:calendar|agenda|(?:my|our|the|your)\\s+schedule|meetings?|appointments?|events?|plans|kalender|jadwal|acara|rapat|janji)';
    const ask = "(?:what(?:['’]s|\\s+is|\\s+are)?|show|list|check|tell me|read|any|apa|ada|cek|lihat|tunjukkan|kasih tahu|bacakan)";
    const strong = '(?:calendar|agenda|kalender|jadwal|acara|rapat|janji|(?:my|our|your|the)\\s+schedule|(?:my|our|your)\\s+(?:meetings?|appointments?|events?|plans))';
    return new RegExp(`\\b${ask}\\b[\\s\\S]{0,40}\\b${strong}\\b`).test(t)
      || /\bany\s+(?:meetings?|appointments?|events?|plans)\b(?![\s\S]{0,15}\b(?:of|for|by|from|at)\b)[\s\S]{0,25}\b(?:today|tomorrow|tonight|this week|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(t)
      || /\bwhat\s+(?:do i have|have i got|am i doing)\b/.test(t)
      || /\bwhat(?:['’]s|\s+is)\s+(?:coming up|on)\b[\s\S]{0,25}\b(?:today|tomorrow|tonight|this week|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d)/.test(t)
      || /\b(?:besok|hari ini|lusa|minggu ini|minggu depan|pekan ini|pekan depan)\s+ada\s+apa\b/.test(t)
      || /\b(?:am i|are we)\s+(?:free|busy|available)\b/.test(t)
      || new RegExp(`\\bdo i have\\b[\\s\\S]{0,40}\\b(?:anything|something|${thing}|free time)\\b`).test(t)
      || new RegExp(`\\b(?:is there|have i got)\\b[\\s\\S]{0,30}\\b(?:anything|${thing})\\b`).test(t)
      || new RegExp(`\\b(?:calendar|agenda|(?:my|the|our)\\s+schedule|kalender|jadwal)\\b[\\s\\S]{0,25}\\b(?:today|tomorrow|tonight|this week|next week|hari ini|besok|lusa|minggu ini|minggu depan|pekan ini|pekan depan|monday|tuesday|wednesday|thursday|friday|saturday|sunday|senin|selasa|rabu|kamis|jumat|sabtu)\\b`).test(t)
      || /\b(?:besok|hari ini|lusa)\s+(?:ada|saya ada|aku ada)\s+(?:apa|acara|rapat|jadwal)\b/.test(t)
      || /\b(?:saya|aku|gue)\s+(?:ada|punya)\s+(?:acara|rapat|meeting|agenda|jadwal|janji)\b/.test(t)
      || /\b(?:kosong|sibuk)\s+(?:nggak|gak|tidak|ngga)?\b/.test(t) && /\b(?:besok|hari ini|lusa|minggu|senin|selasa|rabu|kamis|jumat|sabtu)\b/.test(t);
  }
  const isFreeQuestion = (t) => /\b(am i|are we)\s+(free|busy|available)\b|\bfree time\b|\b(kosong|sibuk|luang)\b|\bavailable\b/i.test(String(t || ''));
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, mei: 4, jun: 5, jul: 6, aug: 7, agu: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11, des: 11 };
  const WEEKDAYS = [['sunday|sun|hari minggu', 0], ['monday|mon|senin', 1], ['tuesday|tues|tue|selasa', 2], ['wednesday|wed|rabu', 3], ['thursday|thurs|thur|thu|kamis', 4], ['friday|fri|jumat|jum\'at', 5], ['saturday|sat|sabtu', 6]];
  const sod = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  /** Which days is the person asking about? -> { start, end (exclusive), key, part, date } */
  function parseRange(text, now = new Date()) {
    const t = String(text || '').toLowerCase(); const today = sod(now);
    let part = null;
    if (/\b(morning|pagi)\b/.test(t)) part = 'morning'; else if (/\b(afternoon|siang|sore)\b/.test(t)) part = 'afternoon'; else if (/\b(evening|tonight|night|malam)\b/.test(t)) part = 'evening';
    const mk = (start, days, key, extra = {}) => ({ start, end: addDays(start, days), key, part, ...extra });
    const monday = addDays(today, (8 - today.getDay()) % 7 || 7);
    if (/\b(day after tomorrow|lusa)\b/.test(t)) return mk(addDays(today, 2), 1, 'lusa');
    if (/\b(tomorrow|besok)\b/.test(t)) return mk(addDays(today, 1), 1, 'tomorrow');
    if (/\b(next week|minggu depan|pekan depan)\b/.test(t)) return mk(monday, 7, 'nextweek');
    if (/\b(this week|minggu ini|pekan ini|week)\b/.test(t)) return { start: today, end: monday, key: 'week', part };
    if (/\b(today|hari ini|tonight|malam ini|sekarang|now)\b/.test(t)) return mk(today, 1, 'today');
    for (const [names, n] of WEEKDAYS) {
      if (new RegExp(`\\b(?:${names})\\b`).test(t)) { const diff = (n - today.getDay() + 7) % 7; return mk(addDays(today, diff), 1, 'weekday', { date: addDays(today, diff) }); }
    }
    const mon = Object.keys(MONTHS).join('|');
    const m1 = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(${mon})[a-z]*\\b`)) || null;
    const m2 = t.match(new RegExp(`\\b(${mon})[a-z]*\\.?\\s*(\\d{1,2})\\b`)) || null;
    if (m1 || m2) {
      const day = Number(m1 ? m1[1] : m2[2]), month = MONTHS[(m1 ? m1[2] : m2[1])];
      let d = new Date(today.getFullYear(), month, day); if (d < today) d = new Date(today.getFullYear() + 1, month, day);
      return mk(d, 1, 'date', { date: d });
    }
    return { start: today, end: addDays(today, 7), key: 'next7', part };
  }
  const PART_HOURS = { morning: [6, 12], afternoon: [12, 18], evening: [18, 23], null: [8, 20] };
  const LBL = {
    en: { today: 'today', tomorrow: 'tomorrow', lusa: 'the day after tomorrow', week: 'this week', nextweek: 'next week', next7: 'in the next 7 days', parts: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' } },
    id: { today: 'hari ini', tomorrow: 'besok', lusa: 'lusa', week: 'minggu ini', nextweek: 'minggu depan', next7: 'dalam 7 hari ke depan', parts: { morning: 'pagi', afternoon: 'siang-sore', evening: 'malam' } },
  };
  const LOC = { en: 'en-GB', id: 'id-ID' };
  const hhmm = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  function rangeLabel(range, lang) {
    const L = LBL[lang]; let base;
    if (range.key === 'weekday' || range.key === 'date') {
      const d = range.date.toLocaleDateString(LOC[lang], { weekday: range.key === 'weekday' ? 'long' : undefined, day: 'numeric', month: 'short' });
      base = lang === 'id' ? `pada ${d}` : `on ${d}`;
    } else base = L[range.key];
    return range.part && range.end - range.start <= 864e5 + 3600e3 ? `${base} ${L.parts[range.part]}` : base;
  }
  /** Calendar API items -> { title, allDay, start, end, location } */
  function normalizeEvents(items) {
    return (items || []).filter((e) => e.status !== 'cancelled').map((e) => {
      const allDay = !!(e.start && e.start.date);
      const start = allDay ? new Date(e.start.date + 'T00:00') : new Date(e.start.dateTime);
      const end = allDay ? new Date((e.end && e.end.date ? e.end.date : e.start.date) + 'T00:00') : new Date(e.end && e.end.dateTime ? e.end.dateTime : e.start.dateTime);
      return { title: e.summary || (lang0 === 'id' ? 'Sibuk' : 'Busy'), allDay, start, end, location: e.location || '' };
    }).filter((e) => !isNaN(e.start)).sort((a, b) => a.start - b.start);
  }
  let lang0 = 'en';
  /** Free stretches of at least `min` minutes inside [ws, we) given busy events. */
  function freeGaps(events, ws, we, min = 30) {
    const busy = events.filter((e) => !e.allDay && e.end > ws && e.start < we).map((e) => [Math.max(e.start, ws), Math.min(e.end, we)]).sort((a, b) => a[0] - b[0]);
    const gaps = []; let cur = ws.getTime();
    for (const [a, b] of busy) { if (a - cur >= min * 60e3) gaps.push([new Date(cur), new Date(a)]); cur = Math.max(cur, b); }
    if (we - cur >= min * 60e3) gaps.push([new Date(cur), new Date(we)]);
    return gaps;
  }
  /** The answer text (and a short version to speak) for a schedule question. */
  function formatSchedule(items, range, { lang = 'en', free = false } = {}) {
    lang0 = lang; const evs = normalizeEvents(items); const label = rangeLabel(range, lang); const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
    const [h0, h1] = PART_HOURS[range.part];
    const days = []; for (let d = new Date(range.start); d < range.end && days.length < 14; d = addDays(d, 1)) days.push(new Date(d));
    const inDay = (d) => evs.filter((e) => e.end > d && e.start < addDays(d, 1) && (e.allDay || e.end > d) && (!range.part || e.allDay || (e.end > new Date(d.getFullYear(), d.getMonth(), d.getDate(), h0) && e.start < new Date(d.getFullYear(), d.getMonth(), d.getDate(), h1))));
    const line = (e) => `• ${e.allDay ? (lang === 'id' ? '(seharian)' : '(all day)') : `${hhmm(e.start)}–${hhmm(e.end)}`} ${e.title}${e.location ? ` (${e.location})` : ''}`;
    if (free) {
      const out = []; const shown = days.slice(0, 3);
      for (const d of shown) {
        const ws = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h0), we = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h1);
        const gaps = freeGaps(evs, d.getTime() === sod(new Date()).getTime() && new Date() > ws ? (new Date() < we ? new Date() : we) : ws, we);
        const dn = shown.length > 1 ? `${d.toLocaleDateString(LOC[lang], { weekday: 'short', day: 'numeric', month: 'short' })}: ` : '';
        const whole = gaps.length === 1 && gaps[0][0] <= ws && gaps[0][1] >= we;
        out.push(`${dn}${!gaps.length ? (lang === 'id' ? 'tidak ada waktu kosong' : 'no free time') : whole ? (lang === 'id' ? 'kosong sepanjang waktu itu' : 'free the whole time') : (lang === 'id' ? 'kosong ' : 'free ') + gaps.map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(', ')}`);
      }
      const head = lang === 'id' ? `Soal waktu luang ${label}:` : `About your free time ${label}:`;
      const body = out.map((x) => `• ${x}`).join('\n');
      const sched = evs.filter((e) => days.some((d) => inDay(d).includes(e))).slice(0, 12);
      return { text: `${head}\n${body}${sched.length ? `\n\n${lang === 'id' ? 'Yang sudah ada:' : 'Already booked:'}\n${sched.map(line).join('\n')}` : ''}`, speak: `${head} ${out[0]}` };
    }
    const groups = days.map((d) => ({ d, list: inDay(d) })).filter((g) => g.list.length);
    const all = groups.reduce((n, g) => n + g.list.length, 0);
    if (!all) { const t = lang === 'id' ? `Tidak ada acara di kalendermu ${label}. Kosong!` : `You have nothing on your calendar ${label}. All clear!`; return { text: t, speak: t }; }
    const first = groups[0].list.find((e) => !e.allDay) || groups[0].list[0];
    const sentence = lang === 'id'
      ? `${cap(label)} kamu punya ${all} acara, pertama ${first.title}${first.allDay ? ' (seharian)' : ' jam ' + hhmm(first.start)}.`
      : `${cap(label)} you have ${all} thing${all > 1 ? 's' : ''}, starting with ${first.title}${first.allDay ? ' (all day)' : ' at ' + hhmm(first.start)}.`;
    const body = groups.length === 1 && days.length === 1 ? groups[0].list.slice(0, 25).map(line).join('\n')
      : groups.slice(0, 10).map((g) => `${g.d.toLocaleDateString(LOC[lang], { weekday: 'short', day: 'numeric', month: 'short' })}\n${g.list.slice(0, 8).map(line).join('\n')}`).join('\n\n');
    return { text: `${sentence}\n\n${body}`, speak: sentence };
  }

  /** Does this message ask to put something in the calendar? (English and Indonesian) */
  function calendarIntent(text) {
    const t = String(text || '');
    const add = '(?:add|put|schedule|book|create|save|enter|log|block|set up|insert|tambah(?:kan)?|masukkan|masukin|catat|jadwalkan|buat(?:kan)?|simpan)';
    const cal = '(?:calendar|agenda|schedule|event|appointment|meeting|call|lunch|dinner|interview|reminder|kalender|jadwal|acara|rapat)';
    return new RegExp(`\\b${add}\\b[\\s\\S]{0,80}\\b${cal}\\b|\\b${cal}\\b[\\s\\S]{0,40}\\b${add}\\b`, 'i').test(t) && !/\b(what|which|apa|show|list|check|cek|lihat)\b[\s\S]{0,30}\b(on|in|di|ada)\b/i.test(t.slice(0, 40));
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  const fmtLocal = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  /** Read the model's JSON answer for "extract the event". Returns { ev } | { missing: true } | null (unusable). */
  function parseEventJson(out) {
    const m = String(out || '').replace(/```(?:json)?/gi, '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    let j; try { j = JSON.parse(m[0]); } catch { return null; }
    if (j.error) return { missing: true };
    const ok = (s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(s || ''));
    if (!j.title || !ok(j.start)) return j.title || j.start ? { missing: true } : null;
    const st = new Date(String(j.start).slice(0, 16));
    if (isNaN(st)) return null;
    let en = ok(j.end) ? new Date(String(j.end).slice(0, 16)) : null;
    if (!en || isNaN(en) || en <= st) en = new Date(st.getTime() + 3600e3);
    return { ev: { type: 'calendar', title: String(j.title).trim().slice(0, 120), start: fmtLocal(st), end: fmtLocal(en), location: String(j.location || '').trim().slice(0, 120) } };
  }

  // ───────── reminders that ring (a short calendar event with a pop-up alert) ─────────
  function reminderIntent(text) {
    return /\b(?:remind me|set (?:me )?(?:a |an )?reminders?|reminder (?:for|to|at|about)|(?:add|create|make) (?:a |an )?reminder|ingatkan(?:\s+(?:saya|aku|gue|ku))?|pengingat)\b/.test(String(text || '').toLowerCase());
  }
  const REPEAT_RRULE = { daily: 'RRULE:FREQ=DAILY', weekdays: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'RRULE:FREQ=WEEKLY', monthly: 'RRULE:FREQ=MONTHLY' };
  const REPEAT_TEXT = { en: { daily: 'every day', weekdays: 'every weekday', weekly: 'every week', monthly: 'every month' }, id: { daily: 'setiap hari', weekdays: 'setiap hari kerja', weekly: 'setiap minggu', monthly: 'setiap bulan' } };
  /** The model's JSON for a reminder: { ev:{type:'reminder',title,start,end,repeat} } | { missing:true } | null */
  function parseReminderJson(out) {
    const m = String(out || '').replace(/```(?:json)?/gi, '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    let j; try { j = JSON.parse(m[0]); } catch { return null; }
    if (j.error) return { missing: true };
    const ok = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(j.start || ''));
    if (!j.title || !ok) return j.title || j.start ? { missing: true } : null;
    const st = new Date(String(j.start).slice(0, 16)); if (isNaN(st)) return null;
    const rep = REPEAT_RRULE[String(j.repeat || '').toLowerCase()] ? String(j.repeat).toLowerCase() : 'none';
    return { ev: { type: 'reminder', title: String(j.title).trim().slice(0, 120), start: fmtLocal(st), end: fmtLocal(new Date(st.getTime() + 15 * 60e3)), repeat: rep } };
  }

  // ───────── the daily brief ─────────
  const briefIntent = (text) => /\b(?:brief me|morning brief|daily brief|my brief|(?:give|show|read) me (?:my |the )?(?:brief|briefing)|briefing|ringkasan(?: hari ini| pagi)?|rangkuman hari ini)\b/.test(String(text || '').toLowerCase());
  const WX = {
    en: [[0, 'clear skies'], [1, 'mostly clear'], [2, 'partly cloudy'], [3, 'overcast'], [45, 'foggy'], [48, 'foggy'], [51, 'light drizzle'], [53, 'drizzle'], [55, 'heavy drizzle'], [61, 'light rain'], [63, 'rain'], [65, 'heavy rain'], [71, 'light snow'], [73, 'snow'], [75, 'heavy snow'], [80, 'rain showers'], [81, 'rain showers'], [82, 'heavy showers'], [95, 'thunderstorms'], [96, 'thunderstorms with hail'], [99, 'thunderstorms with hail']],
    id: [[0, 'cerah'], [1, 'cerah berawan'], [2, 'berawan sebagian'], [3, 'mendung'], [45, 'berkabut'], [48, 'berkabut'], [51, 'gerimis ringan'], [53, 'gerimis'], [55, 'gerimis lebat'], [61, 'hujan ringan'], [63, 'hujan'], [65, 'hujan lebat'], [71, 'salju ringan'], [73, 'salju'], [75, 'salju lebat'], [80, 'hujan lokal'], [81, 'hujan lokal'], [82, 'hujan deras'], [95, 'badai petir'], [96, 'badai petir dan es'], [99, 'badai petir dan es']],
  };
  function weatherWord(code, lang = 'en') { const t = WX[lang] || WX.en; let w = t[0][1]; for (const [c, x] of t) if (code >= c) w = x; return w; }
  const greetingFor = (h, lang) => (lang === 'id' ? (h < 11 ? 'Selamat pagi' : h < 15 ? 'Selamat siang' : h < 18 ? 'Selamat sore' : 'Selamat malam') : (h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'));
  /** Brief text from whatever parts could be fetched: cal {items} | weather {city,temp,min,max,rain,code} | btc {usd,chg} | spx 'S&P 500 6,123 (+0.4%)' */
  function formatBrief({ name, lang = 'en', now = new Date(), cal, weather, btc, spx, mail, tasks }) {
    const hi = `${greetingFor(now.getHours(), lang)}${name ? ', ' + name : ''}`;
    const id = lang === 'id'; const parts = []; const spoken = [];
    if (cal) {
      const out = formatSchedule(cal.items || [], parseRange('today', now), { lang });
      const [sentence, list] = out.text.split('\n\n');
      parts.push(`${id ? 'Kalender' : 'Calendar'}\n${sentence}${list ? '\n' + list : ''}`); spoken.push(out.speak);
    }
    if (mail) {
      const t = mail.n ? (id ? `${mail.n}${mail.n >= 10 ? '+' : ''} email belum dibaca. Terbaru dari ${mail.name}: “${clip(mail.subject, 60)}”.` : `${mail.n}${mail.n >= 10 ? '+' : ''} unread email${mail.n > 1 ? 's' : ''}. Latest from ${mail.name}: “${clip(mail.subject, 60)}”.`) : (id ? 'Tidak ada email baru.' : 'No new emails.');
      parts.push(`${id ? 'Kotak masuk' : 'Inbox'}\n${t}`); spoken.push(mail.n ? (id ? `Ada ${mail.n} email belum dibaca.` : `You have ${mail.n} unread email${mail.n > 1 ? 's' : ''}.`) : (id ? 'Tidak ada email baru.' : 'No new emails.'));
    }
    if (tasks && tasks.length) {
      const names = tasks.slice(0, 3).map((x) => clip(x.title, 40)).join(', ');
      parts.push(`${id ? 'Tugas' : 'Tasks'}\n${id ? `${tasks.length} jatuh tempo hari ini: ${names}.` : `${tasks.length} due today: ${names}.`}`); spoken.push(id ? `Ada ${tasks.length} tugas hari ini.` : `${tasks.length} task${tasks.length > 1 ? 's' : ''} due today.`);
    }
    if (weather) {
      const w = weatherWord(weather.code, lang);
      parts.push(`${id ? 'Cuaca di' : 'Weather in'} ${weather.city}\n${id ? `${weather.temp}°C sekarang, ${weather.min}–${weather.max}°C hari ini, ${w}, peluang hujan ${weather.rain}%.` : `${weather.temp}°C now, ${weather.min}–${weather.max}°C today, ${w}, ${weather.rain}% chance of rain.`}`);
      spoken.push(id ? `Di ${weather.city} ${weather.temp} derajat, ${w}.` : `It's ${weather.temp} degrees in ${weather.city}, ${w}.`);
    }
    const mk = [];
    if (btc) mk.push(`Bitcoin $${Math.round(btc.usd).toLocaleString('en-US')} (${btc.chg >= 0 ? '+' : ''}${btc.chg.toFixed(1)}% ${id ? 'dalam 24 jam' : 'in 24h'})`);
    if (spx) mk.push(spx);
    if (mk.length) parts.push(`${id ? 'Pasar' : 'Markets'}\n${mk.join('\n')}`);
    const head = id ? `${hi}! Ini hari kamu.` : `${hi}! Here's your day.`;
    if (!parts.length) { const t = id ? `${hi}! Aku belum bisa mengambil kalender, cuaca atau pasar sekarang.` : `${hi}! I couldn't fetch your calendar, weather or markets just now.`; return { text: t, speak: t }; }
    return { text: `${head}\n\n${parts.join('\n\n')}`, speak: `${head} ${spoken.join(' ')}`.trim() };
  }

  // ───────── how much each brain has been used today ─────────
  const usageOf = (u, id, day) => (u && u.day === day && u.n && u.n[id]) || { ok: 0, fail: 0 };
  function usageBump(u, id, kind, day) {
    const base = u && u.day === day ? u : { day, n: {}, warned: {} };
    const e = { ok: 0, fail: 0, ...(base.n[id] || {}) }; e[kind === 'ok' ? 'ok' : 'fail']++;
    return { day, n: { ...base.n, [id]: e }, warned: base.warned || {} };
  }
  const usageTotal = (u, day) => (u && u.day === day ? Object.values(u.n).reduce((a, e) => ({ ok: a.ok + e.ok, fail: a.fail + e.fail }), { ok: 0, fail: 0 }) : { ok: 0, fail: 0 });
  /** A rough free-tier size per day for the common cases (editable in Settings). */
  function defaultLimit(entry) {
    if (entry.kind === 'openrouter') return 50;
    if (entry.kind === 'cerebras') return 100;
    if (entry.kind === 'gemini') return /lite/i.test(entry.model || '') ? null : 20;
    return null;
  }
  function usageWarning(label, used, limit) {
    return `Heads up: ${label} is at ${used} of about ${limit} free requests today. When it runs out she'll switch to the next brain by herself.`;
  }

  // ───────── Google scopes, Gmail, Tasks and the proactive watcher (v15) ─────────
  const GSCOPE = { calEvents: 'https://www.googleapis.com/auth/calendar.events', calRead: 'https://www.googleapis.com/auth/calendar.readonly',
    gmailRead: 'https://www.googleapis.com/auth/gmail.readonly', gmailCompose: 'https://www.googleapis.com/auth/gmail.compose', tasks: 'https://www.googleapis.com/auth/tasks' };
  /** One sign-in carries every permission the person switched on. */
  function googleScopes(s) {
    const l = [s.calAdd ? GSCOPE.calEvents : GSCOPE.calRead];
    if (s.gmail) { l.push(GSCOPE.gmailRead); if (s.gmailDraft) l.push(GSCOPE.gmailCompose); }
    if (s.tasks) l.push(GSCOPE.tasks);
    return l.join(' ');
  }
  const API_NAMES = { Calendar: 'Google Calendar API', Gmail: 'Gmail API', Tasks: 'Google Tasks API' };
  function googleErrorText(status, body, api = 'Calendar') {
    const b = String(body || ''); let msg = ''; try { const j = JSON.parse(b); msg = (j.error && j.error.message) || ''; } catch { /* not JSON */ }
    const lower = api.toLowerCase();
    if (status === 403 && /has not been used|disabled|accessNotConfigured|not enabled|SERVICE_DISABLED/i.test(b)) return `The ${API_NAMES[api] || api} is not switched on for your Google Cloud project. Open console.cloud.google.com > APIs & Services > Library > ${API_NAMES[api] || api} > Enable.`;
    if (status === 403 && /insufficient|scope|ACCESS_TOKEN_SCOPE/i.test(b)) return `Google hasn't given me ${lower} permission yet. In Settings tap Reconnect Google and allow it.`;
    if (status === 403) return `Google refused ${lower} access${msg ? ' (' + msg + ')' : ''}. Tap Disconnect, then Connect again and allow access.`;
    if (status === 401) return 'Your Google sign-in expired. Tap Connect Google again.';
    if (status === 0) return 'I couldn\'t reach Google just now.';
    return `Google said ${status}${msg ? ': ' + msg : ''}.`;
  }

  // Gmail
  const MAIL_WORD = '(?:e-?mails?|mails?|inbox|gmail|surel|kotak masuk)';
  function draftIntent(text) {
    const t = String(text || '').toLowerCase();
    if (/whatsapp|\bwa\b/.test(t)) return false;
    return new RegExp(`\\b(?:draft|compose|write|reply|respond|balas|buat(?:kan)?|tulis(?:kan)?)\\b[^.?!]{0,40}\\b${MAIL_WORD}\\b`).test(t) || /\b(?:reply|respond|balas)\b[^.?!]{0,12}\b(?:to|ke)\b[^.?!]{0,40}\b(?:e-?mail|surel)\b/.test(t);
  }
  function gmailIntent(text) {
    const t = String(text || '').toLowerCase();
    if (draftIntent(t)) return false;
    return new RegExp(`\\b(?:check|read|show|any|new|latest|recent|unread|summari[sz]e|summary|what(?:'s| is)? in|cek|baca|ada|ringkas|lihat|tampilkan)\\b[^.?!]{0,40}\\b${MAIL_WORD}\\b|\\b${MAIL_WORD}\\b[^.?!]{0,25}\\b(?:from|today|new|unread|baru|dari|hari ini|masuk)\\b`).test(t);
  }
  const safeQuery = (v) => String(v || '').replace(/["()\\{}]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const MAIL_BASE = 'in:inbox -category:promotions -category:social -category:forums';
  /** Turn "any new email from Budi" into a Gmail search. */
  function emailQuery(text) {
    const t = String(text || ''), low = t.toLowerCase();
    const m = t.match(/\b(?:from|dari)\s+([A-Za-z0-9@._'’\- ]{2,40}?)(?=\s+(?:today|yesterday|this|last|about|in|hari ini|kemarin)\b|[?.!,]|$)/i);
    if (m && safeQuery(m[1])) return { q: `from:(${safeQuery(m[1])}) newer_than:60d`, sender: safeQuery(m[1]), unread: false };
    const unread = !/\b(?:latest|recent|last|terbaru|terakhir)\b/.test(low);
    const age = /\b(?:today|hari ini)\b/.test(low) ? '1d' : '7d';
    return { q: `${unread ? 'is:unread ' : ''}${MAIL_BASE}${/\bimportant|penting\b/.test(low) ? ' is:important' : ''} newer_than:${age}`, sender: '', unread };
  }
  /** What the proactive watcher looks for: unread mail from real people, last day. */
  const PROACTIVE_MAIL_Q = `is:unread ${MAIL_BASE} newer_than:1d`;
  const decodeEntities = (s) => String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  function headerOf(msg, name) { const h = ((msg.payload && msg.payload.headers) || []).find((x) => String(x.name).toLowerCase() === name.toLowerCase()); return h ? String(h.value || '') : ''; }
  function parseFrom(v) {
    const m = String(v || '').match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
    const addr = (m ? m[2] : String(v || '')).trim(); let name = m ? m[1].trim() : '';
    if (!name) name = addr.split('@')[0];
    return { name, addr };
  }
  const isBulk = (addr, listUnsub) => !!listUnsub || /no-?reply|donotreply|do-not-reply|notification|newsletter|mailer-daemon|bounce|updates@|alerts?@/i.test(addr || '');
  function parseMail(msg) {
    const f = parseFrom(headerOf(msg, 'From')), lu = headerOf(msg, 'List-Unsubscribe');
    return { id: msg.id, threadId: msg.threadId, name: f.name, addr: f.addr, subject: headerOf(msg, 'Subject') || '(no subject)',
      date: Number(msg.internalDate) || Date.parse(headerOf(msg, 'Date')) || 0, snippet: decodeEntities(msg.snippet || ''),
      unread: (msg.labelIds || []).includes('UNREAD'), bulk: isBulk(f.addr, lu), msgId: headerOf(msg, 'Message-ID'), refs: headerOf(msg, 'References'), replyTo: headerOf(msg, 'Reply-To') };
  }
  const fromB64url = (s) => { const t = String(s || '').replace(/-/g, '+').replace(/_/g, '/'); return typeof Buffer !== 'undefined' ? Buffer.from(t, 'base64').toString('utf8') : decodeURIComponent(escape(atob(t))); };
  /** Readable text of a message: plain part first, else the HTML with tags removed; quoted replies and signatures cut. */
  function emailBodyText(payload, max = 3000) {
    const find = (p, type) => { if (!p) return ''; if (p.mimeType === type && p.body && p.body.data) return fromB64url(p.body.data); for (const c of p.parts || []) { const r = find(c, type); if (r) return r; } return ''; };
    let t = find(payload, 'text/plain');
    if (!t) t = find(payload, 'text/html').replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, ' ');
    t = decodeEntities(t).replace(/\r/g, '');
    const cut = t.search(/\n\s*(?:On .{5,80} wrote:|-----Original Message-----|From: .+\nSent:|Pada .{5,80} menulis:)/);
    if (cut > 40) t = t.slice(0, cut);
    t = t.split('\n').filter((l) => !/^\s*>/.test(l)).join('\n').replace(/\n-- ?\n[\s\S]*$/, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return t.slice(0, max);
  }
  function timeAgo(ms, now = Date.now(), lang = 'en') {
    const m = Math.max(0, Math.round((now - ms) / 60000)), id = lang === 'id';
    if (m < 2) return id ? 'baru saja' : 'just now';
    if (m < 60) return id ? `${m} menit lalu` : `${m} min ago`;
    const h = Math.round(m / 60); if (h < 24) return id ? `${h} jam lalu` : `${h}h ago`;
    const d = Math.round(h / 24); return id ? `${d} hari lalu` : `${d}d ago`;
  }
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };
  /** The inbox as a message and a short spoken version. No AI involved. */
  function formatInbox(mails, { lang = 'en', unread = true, sender = '', now = Date.now(), skipped = 0 } = {}) {
    const id = lang === 'id', n = mails.length;
    if (!n) { const t = sender ? (id ? `Aku tidak menemukan email dari ${sender}.` : `I couldn't find any email from ${sender}.`) : (unread ? (id ? 'Kotak masukmu bersih: tidak ada email baru.' : 'Your inbox is clear: no new emails.') : (id ? 'Aku tidak menemukan email.' : 'I couldn\'t find any emails.')); return { text: t, speak: t }; }
    const cnt = `${n}${n >= 10 ? '+' : ''}`;
    const head = sender ? (id ? `Email terbaru dari ${sender}:` : `Latest from ${sender}:`) : (id ? `Kamu punya ${cnt} email${unread ? ' baru' : ''}.` : `You have ${cnt} ${unread ? 'new ' : ''}email${n > 1 ? 's' : ''}.`);
    const lines = mails.slice(0, 6).map((m) => `• ${m.name}: ${clip(m.subject, 60)} (${timeAgo(m.date, now, lang)})${m.snippet ? '\n   ' + clip(m.snippet, 90) : ''}`);
    const top = mails.slice(0, 3).map((m) => (id ? `Dari ${m.name}: ${clip(m.subject, 60)}.` : `From ${m.name}: ${clip(m.subject, 60)}.`)).join(' ');
    const note = skipped ? `\n\n${id ? `(+${skipped} pesan otomatis tidak ditampilkan)` : `(+${skipped} automated message${skipped > 1 ? 's' : ''} not shown)`}` : '';
    return { text: `${head}\n\n${lines.join('\n')}${n > 6 ? '\n…' : ''}${note}`, speak: `${head} ${top}` };
  }
  function parseDraftJson(out) {
    const m = String(out || '').match(/\{[\s\S]*\}/); if (!m) return null;
    let j; try { j = JSON.parse(m[0]); } catch { return null; }
    if (j.error) return { missing: true };
    const kind = j.kind === 'new' ? 'new' : 'reply', instruction = String(j.instruction || '').trim();
    if (!instruction) return { missing: true };
    if (kind === 'reply') { const who = safeQuery(j.who); return who ? { kind, who, instruction } : { missing: true }; }
    const to = String(j.to || '').trim();
    return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(to) ? { kind, to, subject: String(j.subject || '').trim().slice(0, 120), instruction } : { missing: true };
  }
  function cleanDraft(out) { return String(out || '').replace(/^```[a-z]*\n?|```$/gm, '').replace(/^\s*subject:.*\n+/i, '').trim().slice(0, 4000); }
  const b64 = (str) => (typeof Buffer !== 'undefined' ? Buffer.from(str, 'utf8').toString('base64') : btoa(unescape(encodeURIComponent(str))));
  const b64url = (str) => b64(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const cleanHeader = (v) => String(v || '').replace(/[\r\n]+/g, ' ').trim();
  const encodeSubject = (s) => { s = cleanHeader(s); return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`; };
  const replySubject = (s) => (/^\s*re:/i.test(s) ? cleanHeader(s) : `Re: ${cleanHeader(s)}`);
  /** The message as Gmail's draft API wants it (base64url of a plain RFC 822 text mail). */
  function buildRaw({ to, subject, body, inReplyTo, references }) {
    const h = [`To: ${cleanHeader(to)}`, `Subject: ${encodeSubject(subject)}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64'];
    if (inReplyTo) { h.push(`In-Reply-To: ${cleanHeader(inReplyTo)}`); h.push(`References: ${cleanHeader([references, inReplyTo].filter(Boolean).join(' '))}`); }
    const bodyB64 = b64(String(body || '')).replace(/(.{76})/g, '$1\r\n');
    return b64url(`${h.join('\r\n')}\r\n\r\n${bodyB64}`);
  }

  // Tasks
  const tasksIntent = (text) => /\b(?:my|the|any|open|pending|today'?s|daftar|tugas)\b[^.?!]{0,20}\b(?:tasks?|to-?do(?:s| list)?|tugas)\b|\b(?:tasks?|to-?do list)\b[^.?!]{0,15}\b(?:today|due|left|pending|hari ini)\b|\b(?:what|apa)\b[^.?!]{0,25}\b(?:tasks?|to-?do|tugas)\b/i.test(String(text || '')) && !taskAddIntent(text);
  const taskAddIntent = (text) => /^\s*(?:please\s+|tolong\s+)?(?:add|create|new|tambah(?:kan)?|buat(?:kan)?)\s+(?:a\s+|an\s+|satu\s+)?(?:new\s+)?(?:task|to-?do|tugas)\b/i.test(String(text || ''));
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function parseTaskAdd(text, now = new Date()) {
    let t = String(text || '').replace(/^\s*(?:please\s+|tolong\s+)?(?:add|create|new|tambah(?:kan)?|buat(?:kan)?)\s+(?:a\s+|an\s+|satu\s+)?(?:new\s+)?(?:task|to-?do|tugas)\b\s*(?:to my (?:list|tasks?)|ke daftar)?\s*[:\-–]?\s*/i, '');
    let due = '';
    const m = t.match(/\s*\b(?:for|due|untuk|buat)?\s*\b(today|tomorrow|hari ini|besok)\s*[.!]?$/i);
    if (m) { const tom = /tomorrow|besok/i.test(m[1]); const d = new Date(now); d.setDate(d.getDate() + (tom ? 1 : 0)); due = dayKey(d); t = t.slice(0, m.index); }
    t = t.replace(/[.!\s]+$/, '').trim();
    if (!t) return null;
    return { type: 'task', title: t.charAt(0).toUpperCase() + t.slice(1, 120), due };
  }
  function parseTasks(items, now = new Date()) {
    const today = dayKey(now);
    return (items || []).filter((t) => t.status !== 'completed' && String(t.title || '').trim()).map((t) => {
      const due = t.due ? String(t.due).slice(0, 10) : '';
      return { id: t.id, title: String(t.title).trim(), due, today: due === today, overdue: !!due && due < today };
    }).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  }
  function formatTasks(tasks, { lang = 'en' } = {}) {
    const id = lang === 'id', n = tasks.length;
    if (!n) { const t = id ? 'Tidak ada tugas yang terbuka. Santai dulu!' : 'No open tasks. Enjoy the quiet!'; return { text: t, speak: t }; }
    const due = tasks.filter((t) => t.today || t.overdue);
    const head = id ? `Ada ${n} tugas terbuka${due.length ? `, ${due.length} jatuh tempo hari ini atau terlambat` : ''}.` : `You have ${n} open task${n > 1 ? 's' : ''}${due.length ? `, ${due.length} due today or overdue` : ''}.`;
    const lines = tasks.slice(0, 8).map((t) => `• ${t.title}${t.overdue ? (id ? ' (terlambat)' : ' (overdue)') : t.today ? (id ? ' (hari ini)' : ' (today)') : t.due ? ` (${t.due.slice(5)})` : ''}`);
    return { text: `${head}\n\n${lines.join('\n')}${n > 8 ? '\n…' : ''}`, speak: `${head} ${(due.length ? due : tasks).slice(0, 3).map((t) => t.title).join(', ')}.` };
  }

  // The proactive watcher: decides what Mira should bring up by herself, without any AI.
  function inQuiet(now, qs, qe) {
    const h = now.getHours() + now.getMinutes() / 60;
    if (qs === qe) return false;
    return qs < qe ? h >= qs && h < qe : h >= qs || h < qe;
  }
  function proactivePlan({ now = new Date(), cfg = {}, state = {}, mails = [], events = [], tasks = null }) {
    const c = { mail: true, meet: true, task: true, qs: 22, qe: 7, lead: 10, cap: 4, lang: 'en', name: '', ...cfg };
    const seen = state.seen || {}, t0 = now.getTime(), id = c.lang === 'id';
    if (inQuiet(now, c.qs, c.qe)) return { items: [], quiet: true };
    if ((state.log || []).filter((t) => t0 - t < 3600e3).length >= c.cap) return { items: [], capped: true };
    const items = [], nm = c.name ? ` ${c.name}` : '';
    if (c.meet) for (const ev of events || []) {
      const st = ev.start && ev.start.dateTime ? Date.parse(ev.start.dateTime) : NaN;
      if (isNaN(st) || ev.status === 'cancelled' || (ev.eventType && ev.eventType !== 'default')) continue;
      if ((ev.attendees || []).some((a) => a.self && a.responseStatus === 'declined')) continue;
      const mins = (st - t0) / 60000, key = `ev:${ev.id}:${ev.start.dateTime}`;
      if (mins < -1 || mins > c.lead || seen[key]) continue;
      const m = Math.max(1, Math.round(mins)), title = clip(ev.summary || '(no title)', 70), loc = ev.location ? clip(ev.location, 40) : '';
      items.push({ kind: 'meeting', keys: [key], gesture: 'surprise', rank: 0,
        visible: id ? `“${title}” mulai ${m} menit lagi${loc ? ' · ' + loc : ''}.` : `“${title}” starts in ${m} minute${m > 1 ? 's' : ''}${loc ? ' · ' + loc : ''}.`,
        speak: id ? `Hei${nm}, ${title} mulai ${m} menit lagi.` : `Heads up${nm}: ${title} starts in ${m} minute${m > 1 ? 's' : ''}.` });
    }
    if (c.mail) {
      const fresh = (mails || []).filter((m) => m.unread && !m.bulk && !seen[`m:${m.id}`] && t0 - m.date < 24 * 3600e3).sort((a, b) => b.date - a.date);
      if (fresh.length) {
        const top = fresh[0], n = fresh.length, subj = clip(top.subject, 70);
        items.push({ kind: 'mail', keys: fresh.map((m) => `m:${m.id}`), gesture: 'wave', rank: 1, act: { type: 'mailopen', mails: fresh.slice(0, 5), label: n > 1 ? (id ? 'Tampilkan' : 'Show them') : (id ? 'Bacakan' : 'Read it') },
          visible: n === 1 ? (id ? `Email baru dari ${top.name}: “${subj}”.` : `New email from ${top.name}: “${subj}”.`) : (id ? `Ada ${n} email baru. Terbaru dari ${top.name}: “${subj}”.` : `You have ${n} new emails. The latest is from ${top.name}: “${subj}”.`),
          speak: n === 1 ? (id ? `Ada email baru dari ${top.name}. ${subj}. Mau kubacakan?` : `New email from ${top.name}. ${subj}. Want me to read it?`) : (id ? `Ada ${n} email baru. Terbaru dari ${top.name}: ${subj}.` : `You have ${n} new emails. The latest is from ${top.name}: ${subj}.`) });
      }
    }
    if (c.task && tasks && state.taskDay !== dayKey(now) && now.getHours() >= 8) {
      const due = tasks.filter((t) => t.today || t.overdue), over = due.filter((t) => t.overdue).length;
      if (due.length) {
        const names = due.slice(0, 3).map((t) => clip(t.title, 40)).join(', ');
        items.push({ kind: 'task', keys: [`t:${dayKey(now)}`], gesture: 'think', rank: 2,
          visible: id ? `Ada ${due.length} tugas hari ini${over ? ` (${over} terlambat)` : ''}: ${names}.` : `You have ${due.length} task${due.length > 1 ? 's' : ''} due today${over ? ` (${over} overdue)` : ''}: ${names}.`,
          speak: id ? `Ada ${due.length} tugas hari ini: ${names}.` : `You have ${due.length} task${due.length > 1 ? 's' : ''} due today: ${names}.` });
      }
    }
    return { items: items.sort((a, b) => a.rank - b.rank) };
  }
  function deliverItem(state, item, now = new Date()) {
    const t0 = now.getTime(), seen = {};
    for (const [k, v] of Object.entries(state.seen || {})) if (t0 - v < 3 * 864e5) seen[k] = v;
    for (const k of item.keys) seen[k] = t0;
    return { ...state, seen, log: [...(state.log || []).filter((t) => t0 - t < 7200e3), t0], taskDay: item.kind === 'task' ? dayKey(now) : state.taskDay || '' };
  }
  /** First time the watcher looks: remember what is already in the inbox so only later mail is announced. */
  function baselineSeen(state, mails, now = new Date()) {
    const seen = { ...(state.seen || {}) }; for (const m of mails) seen[`m:${m.id}`] = now.getTime();
    return { ...state, seen, baselined: true };
  }

  const api = { clip, googleScopes, GSCOPE, googleErrorText, draftIntent, gmailIntent, safeQuery, emailQuery, PROACTIVE_MAIL_Q, parseMail, parseFrom, emailBodyText, timeAgo, formatInbox, parseDraftJson, cleanDraft, buildRaw, replySubject, tasksIntent, taskAddIntent, parseTaskAdd, parseTasks, formatTasks, dayKey, inQuiet, proactivePlan, deliverItem, baselineSeen, reminderIntent, REPEAT_RRULE, REPEAT_TEXT, parseReminderJson, briefIntent, weatherWord, greetingFor, formatBrief, usageOf, usageBump, usageTotal, defaultLimit, usageWarning, BUILD, guessLang, scheduleIntent, isFreeQuestion, parseRange, rangeLabel, normalizeEvents, freeGaps, formatSchedule, calendarIntent, parseEventJson, CATALOG, LITE, defaultPool, describe, available, quotaResetAt, classifyFailure, markFail, markOk, backText, statusOf, restingSummary, soonestReturn,
    stripThink, openaiPayload, parseContacts, whatsappLink, localToRfc, formatEvents, quotaInfo, quotaResetText, GIF_MS, GESTURES, SOUND_LINES, STYLES, VOICES, MODELS, DEFAULT_PERSONA, buildSystemPrompt, parseSSE, eventPayload, splitTags, plain, splitForTts, friendlyError };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AuraCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
