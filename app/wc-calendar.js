// wc-calendar.js — the calendar of the page and the Mac app (supabase/functions/calendar; the new calendar 15.12.2026).
//
// The calendar of the base, the same as the iPhone's tab Calendar (the boards «Lex — календарь заново» of 15.12.2026:
// Day, DayBusy, DayEmpty, DayLoading, WeekA, Views, Month, MonthMac, Meet, Rem): the head — the pill of the month with
// the leaf Day · Month · Year and Show, and «+»; the week strip; the day — the meetings as the widget's white blocks
// over their hours, what is over gone, the reminders under a thin line; the week — seven columns by a second press on
// the chosen day; the month — the grid and a quiet list in a narrow tile, the meetings in the days over a wide one
// (MonthMac, the Mac's own); the year. A meeting and a reminder open in the same tile, the next level with the arrow
// back (the session's decision, as the iPhone's sheet: a card in the tile, never a window over Lex). The old calendar —
// the switcher Calendar · Reminders · All, the row Day · 3 days · Week · Month · Year, the sheet and the form — is gone.
// What the server says comes on the signal «calendar» of the base (the frame's watch); nothing is asked on a timer.
// The line «now» moves by itself once a minute — that is the clock of this page, not a question to the server.
//
// The parts of the calendar (ios/Lex/STANDARD.md В7.43–В7.46) are drawn here and styled in wc-calendar.css:
//   В7.43 an event on the hours   eventCard() — .wc-cal-event (.is-pill, .is-google, .is-student, .is-allday, .is-short, .is-past,
//                                 .is-done)
//   В7.44 the hours and «now»     hoursGrid() — .wc-cal-hours, .wc-cal-hour, .wc-cal-now
//   В7.45 the days of a week      dayButton() — .wc-cal-day
//   В7.46 the grid of a month     monthGrid() — .wc-cal-grid, .wc-cal-date
// and the new ones of 15.12.2026 (styled in the same file):
//   В7.159 the head               .wc-cal-head, .wc-cal-pill, .wc-cal-plus; the leaf .wc-cal-views
//   В7.160 the day and the week   .wc-cal-scale, .wc-cal-dblk.is-band, .wc-cal-wgrid, .wc-cal-wblk.is-band (strip — В7.145)
//   В7.161 the month over a tile  .wc-cal-mwide, .wc-cal-mcell, .wc-cal-mstrip.is-band
//   В7.162 the cards              .wc-cal-card (Person, Time and place, Alerts, Delete)
//
// createSection(deps) — deps:
//   back                 the arrow of the window (lex-back.js)
//   signals              the channel of the database's signals (lex-account-events.js)
//   call(sub, query, body)   the edge function calendar: sub '', '/item', '/people', '/settings', '/unsend'; body — a POST
//   kept(span)           the copy of the days { from, to } this device kept (lex-reads.js, `calendar`), or null
//   head(spec)           the head in the bar of the window (wc-app.js paintCalendarHead): { title, nodes } — the pill and
//                        «+» on the first screen; null — the bar as it was. Without it the frame's own bar holds them.
//   changed()            the view or the day changed (the place of a tile keeps where())
(function (global) {
  'use strict';

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('calendar: ' + place, err, code); };

  const S = () => global.LexSection;
  const UI = () => global.WcUI;
  const M = () => global.LexMessage;

  // ── Words and days ───────────────────────────────────────────────────────────────────────────────────────────
  // The dates are Russian (the common words of the calendar), written here and not by Intl: the Mac app shows this
  // page in WebKit, whose «ru-RU» differs from Chrome's («21 нояб. 2026 г.»).
  const WD = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
  const MONTH_OF = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const MONTH = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const DAY_MS = 86400000;
  const pad = (n) => String(n).padStart(2, '0');
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
  const sameDay = (a, b) => !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  // 0 Monday … 6 Sunday; the contract's numbers are 1 Monday … 7 Sunday.
  const wdOf = (d) => (d.getDay() + 6) % 7;
  const weekStart = (d) => addDays(dayStart(d), -wdOf(d));
  const monthGridStart = (d) => weekStart(new Date(d.getFullYear(), d.getMonth(), 1));
  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function fromKey(k) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(k || ''));
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  // «сб, 21 ноября»
  const dayWords = (d) => `${WD[wdOf(d)]}, ${d.getDate()} ${MONTH_OF[d.getMonth()]}`;
  // «чт 19 ноября» — where a thing was found.
  const dayPlain = (d) => `${WD[wdOf(d)]} ${d.getDate()} ${MONTH_OF[d.getMonth()]}`;
  // The dates of the calendar are Russian, its words English (28-calendar.md, «Вход в календарь»; Gennady 15.12.2026 — one
  // language for the dates of a card). The head of a list of a day: «Сегодня, сб 21 ноября», «Завтра, вс 22 ноября»,
  // «Вчера, пт 20 ноября», «пн, 23 ноября».
  function dayTitle(d, now) {
    const n = now || new Date();
    if (sameDay(d, n)) return `Сегодня, ${dayPlain(d)}`;
    if (sameDay(d, addDays(n, 1))) return `Завтра, ${dayPlain(d)}`;
    if (sameDay(d, addDays(n, -1))) return `Вчера, ${dayPlain(d)}`;
    return dayWords(d);
  }
  // The day of an open record: «Сегодня, 21 ноября», «Завтра, 22 ноября», else «сб, 21 ноября» (as the iPhone's Cal.sheetDay).
  const sheetDay = (d, now) => {
    const n = now || new Date();
    if (sameDay(d, n)) return `Сегодня, ${d.getDate()} ${MONTH_OF[d.getMonth()]}`;
    if (sameDay(d, addDays(n, 1))) return `Завтра, ${d.getDate()} ${MONTH_OF[d.getMonth()]}`;
    return dayWords(d);
  };
  // «16–22 ноября», «30 ноября – 6 декабря»; with the year on the Mac: «16–22 ноября 2026».
  function spanWords(a, b, year) {
    const y = year ? ` ${b.getFullYear()}` : '';
    if (sameDay(a, b)) return `${a.getDate()} ${MONTH_OF[a.getMonth()]}${y}`;
    if (a.getMonth() === b.getMonth()) return `${a.getDate()}–${b.getDate()} ${MONTH_OF[b.getMonth()]}${y}`;
    return `${a.getDate()} ${MONTH_OF[a.getMonth()]} – ${b.getDate()} ${MONTH_OF[b.getMonth()]}${y}`;
  }
  const monthWords = (d) => `${MONTH[d.getMonth()]} ${d.getFullYear()}`;

  // ── The data of the contract (CalendarModel.swift) ─────────────────────────────────────────────────────────
  function msOf(v) {
    if (v == null) return NaN;
    if (typeof v === 'number') return v;
    if (typeof v === 'string') return Date.parse(v);
    if (typeof v === 'object') return Number.isFinite(Number(v.ms)) ? Number(v.ms) : msOf(v.at);
    return NaN;
  }
  const dateOf = (v) => { const ms = msOf(v); return Number.isFinite(ms) ? new Date(ms) : null; };
  const str = (v) => (v == null || v === '' ? null : String(v));
  // The words shown never carry a Profi.ru order number (2026-12-15; lex-agent-words.js `withoutOrderNo`, the one rule of
  // the page, the server and the iPhone): the base names a client «Елена (заказ №96825323)» to tell namesakes apart. The
  // server cuts it already (calendar-words.ts); this is for a server before it and an answer kept in the page.
  const cut = (s) => (typeof s === 'string' && global.LexAgentWords ? global.LexAgentWords.withoutOrderNo(s) : s);
  function personOf(j) {
    if (!j || typeof j !== 'object' || str(j.id) == null || typeof j.name !== 'string') return null;
    // The channel: the base's `chat.channel` (the contract of 15.12.2026), else the old `channel`.
    return { id: String(j.id), name: cut(j.name), line: cut(j.line) || null, channel: (j.chat && typeof j.chat === 'object' && j.chat.channel) || j.channel || null,
      hasChat: j.has_chat !== false, personal: j.personal === true, source: j.source || null,
      // The key of his chat in Lex (2026-12-15, the contract of the new calendar): his card and its channels (person-card).
      chatKey: typeof j.chat_key === 'string' && j.chat_key ? j.chat_key : null };
  }
  function stepOf(j) {
    if (!j || typeof j !== 'object') return null;
    // `action` — the task of the base's queue of actions: «Don't send» takes it off; none — not queued yet.
    return { at: dateOf(j.at), state: String(j.state || ''), reason: j.reason || null, action: str(j.action) };
  }
  function eventOf(j) {
    if (!j || typeof j !== 'object') return null;
    const id = str(j.id);
    const start = dateOf(j.start);
    if (!id || !start) return null;
    const source = j.source || 'own';
    const kind = j.kind || (source === 'google' ? 'google' : 'meeting');
    const m = j.messages && typeof j.messages === 'object' ? j.messages : null;
    const o = j.origin && typeof j.origin === 'object' && j.origin.kind ? j.origin : null;
    const rep = j.repeat && typeof j.repeat === 'object' ? j.repeat : null;
    return {
      id, source, kind, start,
      readonly: j.readonly != null ? !!j.readonly : source === 'google',
      item: str(j.item), occurrence: str(j.occurrence),
      title: typeof j.title === 'string' ? cut(j.title) : '',
      // A reminder's details (2026-12-08): a few lines of plain text under its short title; `done` — when it was marked
      // done ({at, ms}, as `start`). A base that does not give them yet — null both.
      details: typeof j.details === 'string' && j.details.trim() ? j.details.replace(/\s+$/, '') : null,
      done: dateOf(j.done),
      // When Gennady pressed its circle himself — «seen» (2026-12-09, the base's `seen`): no list shows the reminder then.
      // A reminder an agent closed has `done` and no `seen`: it waits grey and struck through for his press.
      seen: dateOf(j.seen),
      end: dateOf(j.end), allDay: j.all_day === true,
      person: personOf(j.person),
      deal: j.deal && typeof j.deal === 'object' ? (cut(j.deal.title) || null) : null,
      // What the meeting is about (2026-12-15, the server's `about`: the deal or the person's Profi.ru order).
      about: typeof j.about === 'string' && j.about.trim() ? cut(j.about.trim()) : null,
      place: j.place || null, link: j.link || null,
      repeatDays: rep && Array.isArray(rep.days) ? rep.days.map(Number).filter((n) => n >= 1 && n <= 7).sort() : [],
      repeatUntil: rep && rep.until ? String(rep.until) : null,
      remindMinutes: Number.isFinite(Number(j.remind_minutes)) && j.remind_minutes != null ? Number(j.remind_minutes) : null,
      notifyPerson: typeof j.notify_person === 'boolean' ? j.notify_person : null,
      loud: kind === 'alarm' || j.loud === true,
      // Gennady is at the meeting (the base's `gennady`, 2026-12-09); false — his student's lesson with a teacher (isStudent).
      // No field (Google, a base before it) — true.
      gennady: j.gennady !== false,
      messages: m ? { willSend: m.will_send === true, whyNot: m.why_not || null, test: m.test === true, channel: m.channel || null,
        reminder: stepOf(m.reminder), link: stepOf(m.link) } : null,
      origin: o ? { kind: String(o.kind), channel: o.channel || null, at: dateOf(o.at), quote: o.quote || null, url: o.url || null } : null,
      googleURL: j.google && typeof j.google === 'object' ? (j.google.url || null) : null,
      twin: str(j.twin),
      // The alerts of a meeting (2026-12-15, `event.alerts`): null — a base before them (the card makes them of the old
      // fields); `alerts_auto` — the list the base made of the old fields itself. A reminder «for the day»: a date, no time.
      alerts: Array.isArray(j.alerts) ? j.alerts.map(alertOf).filter(Boolean) : null,
      alertsAuto: j.alerts_auto === true,
      allDayReminder: j.all_day_reminder === true,
      version: j.version != null ? Number(j.version) : null,
      // The agent of the base that placed it (18.12.2026, «чат Lex на любом экране»: the word said over it goes to that
      // agent, in the chat of the thing — wc-app.js openThingChat); none — Gennady's own, the word goes to Lex.
      agent: typeof j.agent === 'string' && /^[a-z0-9-]{1,40}$/.test(j.agent) ? j.agent : null,
    };
  }
  const isGoogle = (e) => e.source === 'google' || e.kind === 'google';
  const isPill = (e) => e.kind === 'reminder' || e.kind === 'alarm';
  const closedByAgent = (e) => e.kind === 'reminder' && !!e.done && !e.seen;
  // A meeting Gennady is not at (2026-12-09): his student's schedule, `person` is the student. Drawn paler (the card of a
  // Google event) with the student's name; the server's widget read and «Today» leave it out; the iPhone rings nothing.
  const isStudent = (e) => e.kind === 'meeting' && e.gennady === false;
  const STUDENT_LINE = "Student's schedule — you are not at this meeting";
  const placedByBase = (e) => !!(e.origin && (e.origin.kind === 'message' || e.origin.kind === 'call'));
  const endOf = (e) => (e.end && e.end > e.start ? e.end : new Date(e.start.getTime() + (isPill(e) ? 30 : 15) * 60000));
  function headline(e) {
    if (e.kind === 'reminder') return e.title || 'Reminder';
    if (e.kind === 'alarm') return e.title || 'Alarm';
    // A title that already starts with the person's name or first name («Лиза — вайб» of Лиза, «Володя · созвон» of
    // Володя Петров): the title, the name not said twice (Gennady 16.12.2026; the iPhone's CalEvent.headline the same).
    const name = e.person && e.person.name;
    if (namePrefix(e) != null) return e.title;
    const parts = [name, e.title || null].filter(Boolean);
    return parts.length ? parts.join(' · ') : (isGoogle(e) ? 'Event' : 'Meeting');
  }
  // The name of a column of three days: the person's name, else the title; of a column of the iPhone's week: the first name.
  const whom = (e) => (e.person && e.person.name) || headline(e);
  const shortName = (e) => (e.person && e.person.name ? e.person.name.split(/\s+/)[0] : headline(e));
  const span = (e) => (e.allDay ? 'all day' : (e.end && e.end > e.start ? `${hm(e.start)}–${hm(e.end)}` : hm(e.start)));
  const PLACES = ['zoom', 'telemost', 'meet', 'link'];
  const PLACE_NAMES = { zoom: 'Zoom', telemost: 'Телемост', meet: 'Google Meet', link: 'Own link' };
  // The form has one place more: nothing agreed yet (`unknown`, the base's own word, and its default since 27.11.2026).
  const FORM_PLACES = ['unknown'].concat(PLACES);
  const FORM_PLACE_NAMES = Object.assign({ unknown: 'Not agreed' }, PLACE_NAMES);
  const CHANNEL_NAMES = { telegram: 'Telegram', whatsapp: 'WhatsApp', max: 'Max', profi: 'Профи.ру' };
  // The messages to the person on a card: all went — «Sent»; one did not — «Not sent»; else nothing.
  function sentWord(e) {
    const m = e.kind === 'meeting' && e.messages;
    if (!m || !m.willSend) return null;
    const steps = [m.reminder, m.link].filter(Boolean);
    if (steps.some((s) => s.state === 'failed')) return { text: 'Not sent', failed: true };
    if (steps.length && steps.every((s) => s.state === 'sent')) return { text: 'Sent', failed: false };
    return null;
  }
  const WHY_NOT = {
    personal: 'a personal meeting', no_chat: 'no chat with the person', off: 'turned off', no_person: 'no person',
    no_link: 'the place has no link', manual: 'the base does not send in this channel itself: it sends you the text in time',
    test: 'a check, and you have no test chat in this channel',
  };
  const whyNot = (w) => WHY_NOT[w] || 'the base does not send';
  // The message stands in the queue and has not gone: «Don't send» can take it off.
  const waits = (s) => !!(s && s.state === 'queued' && s.action && s.at);
  // «4:32» of a time that is ahead; null — it has come.
  function leftWords(at, now) {
    const n = Math.round((at.getTime() - now.getTime()) / 1000);
    if (n <= 0) return null;
    const ss = String(n % 60).padStart(2, '0');
    return n >= 3600 ? `${Math.floor(n / 3600)}:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${ss}` : `${Math.floor(n / 60)}:${ss}`;
  }
  function stepWords(name, s, channel, now) {
    const at = s.at ? hm(s.at) : '';
    const via = channel ? ` · ${channel}` : '';
    switch (s.state) {
      case 'planned': return `${name} — goes${at ? ` at ${at}` : ''}${via}`;
      case 'queued': {
        const left = s.at && leftWords(s.at, now || new Date());
        return `${name} — ${!s.at ? 'queued' : left ? `goes in ${left}` : 'goes now'}${via}`;
      }
      case 'sending': return `${name} — sending now`;
      case 'sent': return `${name} — sent${at ? ` at ${at}` : ''}${via}`;
      case 'failed': return `${name} — not sent${s.reason ? `: ${s.reason}` : ''}`;
      case 'cancelled': return `${name} — cancelled`;
      case 'skipped': return `${name} — skipped: the time has passed`;
      default: return name;
    }
  }
  function repeatWords(days, until) {
    const set = [...new Set(days || [])].sort();
    if (!set.length) return null;
    const names = set.map((n) => WD[n - 1]);
    let out;
    if (set.length === 7) out = 'Every day';
    else if (set.join() === '1,2,3,4,5') out = 'Weekdays';
    else if (names.length === 1) out = `Every week, ${names[0]}`;
    else out = `${names.slice(0, -1).join(', ')} и ${names[names.length - 1]}`;
    const u = fromKey(until);
    if (u) out += ` until ${u.getDate()} ${MONTH_OF[u.getMonth()]}`;
    return out;
  }
  function originWords(o) {
    const when = o.at ? `, ${dayPlain(o.at)}` : '';
    if (o.kind === 'message') return `The base found the agreement in ${CHANNEL_NAMES[o.channel] || 'a chat'}${when}`;
    if (o.kind === 'call') return `The base found it in a call${when}`;
    if (o.kind === 'chat') return `You asked in a chat${when}`;
    return null;
  }
  const shortLink = (l) => String(l || '').replace(/^https?:\/\//, '').replace(/^www\./, '');

  // ── Marks ────────────────────────────────────────────────────────────────────────────────────────────────────
  // Lines of the common marks (LexSection.markSvg); the bell and the page of a calendar are the drawings of
  // lex-send-later.js, the spark of the base is LexMessage.sparkle.
  const PATHS = {
    video: ['M5 7h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z', 'M15 10.5l5-3v9l-5-3'],
    link: ['M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1', 'M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1'],
    calendar: ['M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M16 3v4', 'M8 3v4', 'M3 10h18'],
    bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
    clock: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
    left: ['M15 18l-6-6 6-6'],
    right: ['M9 6l6 6-6 6'],
    plus: ['M12 5v14', 'M5 12h14'],
    alert: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 8v5', 'M12 16h.01'],
    check: ['M5 12l5 5L20 7'],
    copy: ['M9 9h10v10H9z', 'M5 15V5h10'],
    pencil: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
    trash: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
    repeat: ['M17 2l4 4-4 4', 'M3 11V9a3 3 0 0 1 3-3h15', 'M7 22l-4-4 4-4', 'M21 13v2a3 3 0 0 1-3 3H3'],
    deal: ['M4 8h16v11H4z', 'M9 8V5h6v3'],
    open: ['M7 17L17 7', 'M8 7h9v9'],
    cross: ['M6 6l12 12', 'M18 6L6 18'],
    minus: ['M5 12h14'],
    undo: ['M9 14L4 9l5-5', 'M4 9h11a5 5 0 0 1 0 10h-3'],
    mic: ['M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3z', 'M19 10v1a7 7 0 0 1-14 0v-1', 'M12 18v4'],
    keyboard: ['M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z', 'M6 10h.01', 'M10 10h.01', 'M14 10h.01', 'M18 10h.01', 'M7 14h10'],
  };
  const mark = (name, size) => S().markSvg(PATHS[name] || PATHS.calendar, size || 16, 2);
  const svgText = (name) => mark(name, 20).outerHTML;
  const placeMark = (p, size) => mark(p === 'link' ? 'link' : 'video', size || 12);
  const make = (tag, cls, text) => S().make(tag, cls, text);

  // ── В7.43 an event on the hours ──────────────────────────────────────────────────────────────────────────────
  // o: { density: 'full' | 'mid' | 'tight', height, now, onOpen(e), wide } (wide — the Mac's week: the whole name and its time).
  //   full — a column of a day: «Анна Смирнова · Английский» and «19:00–20:00 · Zoom · Sent»;
  //   mid  — a column of three days or of the Mac's week: the name, and the time with the mark of the place;
  //   tight — a column of the iPhone's week: the first name, the start under it.
  //   band — a block on the scale of the widget (the tile of the calendar, Gennady 05.12.2026): a flat block with straight
  //          corners, of `tone` 'today' (the main text's white) or 'next' (`--attention`), what is over a solid grey; its
  //          words 13/600 in the dark of the base: «10:00 Миша · урок» on one line in the middle of its height, the name
  //          cut by «…»; `height` 34 and more — «10:00–11:00» over the name (in two lines from 53). A reminder is never
  //          drawn so (the widget leaves the reminders out).
  function eventCard(e, o) {
    o = o || {};
    const density = o.density || 'full';
    const now = o.now || new Date();
    if (density === 'band') return bandCard(e, o, now);
    const pill = isPill(e);
    const past = (pill ? e.start : endOf(e)) < now;
    // A record marked done: quiet and struck through, as a done task in a list (Apple Reminders, Google Tasks).
    const b = make('button', `wc-cal-event${pill ? ' is-pill' : ''}${isGoogle(e) ? ' is-google' : ''}${isStudent(e) ? ' is-student' : ''}${past ? ' is-past' : ''}${e.done ? ' is-done' : ''} is-${density}`);
    b.type = 'button';
    b.dataset.id = e.id;
    b.setAttribute('aria-label', `${headline(e)}, ${span(e)}${e.done ? ', done' : ''}${isStudent(e) ? ", student's schedule" : ''}`);
    b.addEventListener('click', () => o.onOpen && o.onOpen(e));
    if (pill) {
      const icon = make('span', 'wc-cal-event-mark');
      icon.appendChild(e.kind === 'alarm' ? mark('clock', 12) : mark('bell', 12));
      // A column of three days or of the iPhone's week: the bell and the hour («08»); a day and the Mac's week: the
      // time and the words.
      const whole = density === 'full' || !!o.wide;
      b.classList.toggle('is-bare', !whole);
      b.append(icon, make('span', 'wc-cal-event-time', whole ? hm(e.start) : pad(e.start.getHours())));
      if (whole) b.appendChild(make('span', 'wc-cal-event-name', headline(e)));
      return b;
    }
    const h = o.height || 60;
    const sent = sentWord(e);
    const name = make('span', 'wc-cal-event-name');
    if (placedByBase(e) && density === 'full') {
      const sp = make('span', 'wc-cal-event-spark');
      sp.appendChild(M().sparkle(12));
      name.appendChild(sp);
    }
    if ((h < 40 && density === 'full') || (h < 44 && o.wide && density === 'mid')) {
      // A short one: the time and the name on one line (the Mac's week: two lines need 44).
      b.classList.add('is-short');
      const line = make('span', 'wc-cal-event-line');
      line.append(make('span', 'wc-cal-event-time', hm(e.start)));
      name.appendChild(document.createTextNode(headline(e)));
      line.appendChild(name);
      if (sent && sent.failed) line.appendChild(make('span', 'wc-cal-event-bad', 'Not sent'));
      b.appendChild(line);
      return b;
    }
    name.appendChild(document.createTextNode(density === 'full' || o.wide ? headline(e) : density === 'mid' ? whom(e) : shortName(e)));
    b.appendChild(name);
    if (density === 'tight') {
      // The first name, red when a message did not go; the start under it on a card high enough.
      if (sent && sent.failed) b.classList.add('is-failed');
      if (h >= 64) b.appendChild(make('span', 'wc-cal-event-meta', hm(e.start)));
      return b;
    }
    if (density === 'mid' && !o.wide) {
      // A column of three days: whom (two lines when the card has room), under it the start or, red, «Not sent».
      if (h >= 52) b.classList.add('is-two');
      if (sent && sent.failed) b.appendChild(make('span', 'wc-cal-event-bad', 'Not sent'));
      else if (h >= 34) b.appendChild(make('span', 'wc-cal-event-meta', hm(e.start)));
      return b;
    }
    const meta = make('span', 'wc-cal-event-meta');
    meta.appendChild(make('span', 'wc-cal-event-time', span(e)));
    const place = isGoogle(e) ? 'Google' : PLACE_NAMES[e.place] || null;
    if (place) {
      meta.appendChild(isGoogle(e) ? mark('calendar', 12) : placeMark(e.place, 12));
      meta.appendChild(make('span', 'wc-cal-event-place', place));
    }
    if (sent && density === 'full') {
      meta.appendChild(make('span', 'wc-cal-event-dot', '·'));
      meta.appendChild(make('span', sent.failed ? 'wc-cal-event-bad' : 'wc-cal-event-sent', sent.text));
    }
    b.appendChild(meta);
    // The Mac's week: the name and the time; a message that did not go — the red word under them.
    if (density !== 'full' && sent && sent.failed) b.appendChild(make('span', 'wc-cal-event-bad', 'Not sent'));
    return b;
  }
  // The time as the widget writes it: «9:00», «18:30» (the hour without its nought, as the iPhone's widget).
  const hmShort = (d) => `${d.getHours()}:${pad(d.getMinutes())}`;
  // The words of a block of the widget's hours, as the iPhone's (CalendarEventWords.swift, Gennady's sketch 15.12.2026):
  // whom and where from — «Елена · Profi.ru»; what about — the server's `about`, the deal, a title of its own.
  const SOURCES = { profi: 'Profi.ru', telegram: 'Telegram', whatsapp: 'WhatsApp', max: 'Max' };
  function sourceName(e) {
    if (e.person && e.person.source === 'profi') return 'Profi.ru';
    return SOURCES[(e.messages && e.messages.channel) || (e.person && e.person.channel) || ''] || null;
  }
  function whoLine(e) {
    if (!e.person || !e.person.name) return headline(e);
    return [e.person.name, sourceName(e)].filter(Boolean).join(' · ');
  }
  function aboutLine(e) {
    if (e.about) return e.about;
    if (e.deal) return e.deal;
    const name = e.person && e.person.name;
    if (!name || !e.title || e.title.toLowerCase() === name.toLowerCase()) return null;
    // Under «Лиза · WhatsApp» the title «Лиза — вайб» says «вайб»: the name is the line above.
    const cut = namePrefix(e);
    if (cut == null) return e.title;
    const rest = e.title.slice(cut).replace(/^[\s—–\-·:,.]+/, '');
    return rest || null;
  }
  // How many characters of the title are the person's name or first name it starts with, as a whole word (case aside);
  // null — it does not start with them («Лизавета» is not Лиза). The iPhone's CalEvent.namePrefix.
  function namePrefix(e) {
    const name = String((e.person && e.person.name) || '').trim();
    const title = String(e.title || '');
    if (!name || !title) return null;
    const low = title.toLowerCase();
    const whole = (n) => n >= low.length || !/\p{L}/u.test(low[n]);
    if (low.startsWith(name.toLowerCase()) && whole(name.length)) return name.length;
    const first = name.split(/\s+/)[0];
    if (first.length < name.length && low.startsWith(first.toLowerCase()) && whole(first.length)) return first.length;
    return null;
  }
  function bandCard(e, o, now) {
    const tall = (o.height || 0) >= 34;
    const about = tall ? aboutLine(e) : null;
    // What about takes two lines where they fit under the name (4 + 16 + 2 × 15 + 4), else one cut by «…»; with nothing
    // to say about it the name takes the two.
    const two = tall && (o.height || 0) >= 52;
    // A meeting over is not drawn by the widget at all (widgetEvents): no grey block of the past. No time of its own: the
    // hours on the left say it (Gennady's sketch, 15.12.2026).
    const b = make('button', `wc-cal-event is-band is-${o.tone === 'next' ? 'next' : 'today'}${tall ? ' is-tall' : ''}${two ? ' is-two' : ''}${about ? ' has-about' : ''}`);
    b.type = 'button';
    b.dataset.id = e.id;
    b.setAttribute('aria-label', `${headline(e)}, ${span(e)}`);
    b.addEventListener('click', () => o.onOpen && o.onOpen(e));
    b.append(make('span', 'wc-cal-event-name', whoLine(e)));
    if (about) b.append(make('span', 'wc-cal-event-about', about));
    return b;
  }
  // An event of the whole day: a line in a frame, the page of a calendar and the title; «all day» at the right (Day).
  function allDayLine(e, o) {
    o = o || {};
    const b = make('button', `wc-cal-event is-allday${o.compact ? ' is-compact' : ''}`);
    b.type = 'button';
    b.setAttribute('aria-label', `${headline(e)}, all day`);
    const icon = make('span', 'wc-cal-event-mark');
    icon.appendChild(mark('calendar', 12));
    if (!o.compact) b.appendChild(icon);
    b.appendChild(make('span', 'wc-cal-event-name', headline(e)));
    if (!o.compact) b.appendChild(make('span', 'wc-cal-event-allday', 'all day'));
    b.addEventListener('click', () => o.onOpen && o.onOpen(e));
    return b;
  }

  // ── В7.44 the hours of the days and the line «now» ───────────────────────────────────────────────────────────
  // The places of a day: what overlaps stands side by side, each in its column (CalLayout of the iPhone, by the pixels
  // the parts take: a meeting from its start to its end and not less than 30, a reminder centred on its time).
  const PAD = 10;
  const MIN_CARD = 30;
  const PILL = 28;
  function placesOf(events, day, hourH) {
    const y = (d) => PAD + ((d.getTime() - day.getTime()) / 3600000) * hourH;
    const bottom = PAD + 24 * hourH;
    const items = events.filter((e) => !e.allDay).map((e) => {
      if (isPill(e)) {
        const c = y(e.start);
        return { e, top: Math.max(0, c - PILL / 2), bottom: Math.max(0, c - PILL / 2) + PILL };
      }
      const top = Math.max(PAD, y(e.start));
      return { e, top, bottom: Math.min(bottom, Math.max(top + MIN_CARD, y(endOf(e)))) };
    }).sort((a, b) => a.top - b.top || b.bottom - a.bottom);
    const out = [];
    let group = [];
    let ends = [];
    let groupEnd = -Infinity;
    const flush = () => {
      const n = Math.max(1, ends.length);
      for (const g of group) out.push(Object.assign(g, { columns: n }));
      group = [];
      ends = [];
    };
    for (const it of items) {
      if (it.top >= groupEnd && group.length) flush();
      let col = ends.findIndex((end) => end <= it.top + 0.5);
      if (col < 0) { col = ends.length; ends.push(it.bottom); } else ends[col] = it.bottom;
      it.column = col;
      group.push(it);
      groupEnd = Math.max(groupEnd === -Infinity ? it.bottom : groupEnd, it.bottom);
    }
    if (group.length) flush();
    return out;
  }
  // o: { days: [Date], eventsOn(day) → [], hourH, now, density, wide, onOpen }. The box is 24 hours high plus PAD above
  // and below: 08:00 stands PAD under the top of the view when the box is scrolled to 8 hours.
  function hoursGrid(o) {
    const now = o.now || new Date();
    const hourH = o.hourH;
    const grid = make('div', 'wc-cal-grid-hours');
    grid.style.height = `${Math.round(24 * hourH + 2 * PAD)}px`;
    for (let h = 0; h <= 24; h++) {
      const top = Math.round(PAD + h * hourH);
      const line = make('div', 'wc-cal-hour');
      line.style.top = `${top}px`;
      if (h < 24) line.appendChild(make('span', 'wc-cal-hour-time', `${pad(h)}:00`));
      grid.appendChild(line);
    }
    const cols = make('div', `wc-cal-cols is-${o.days.length}`);
    o.days.forEach((day, i) => {
      const col = make('div', 'wc-cal-col');
      col.style.left = `${(i / o.days.length) * 100}%`;
      col.style.width = `${100 / o.days.length}%`;
      for (const p of placesOf(o.eventsOn(day), day, hourH)) {
        const card = eventCard(p.e, { density: o.density, height: p.bottom - p.top, now, onOpen: o.onOpen, wide: o.wide });
        card.style.top = `${Math.round(p.top)}px`;
        if (!isPill(p.e)) card.style.height = `${Math.max(MIN_CARD, Math.round(p.bottom - p.top) - 2)}px`;
        card.style.left = `calc(${(p.column / p.columns) * 100}% + 2px)`;
        if (isPill(p.e)) card.style.maxWidth = `calc(${100 / p.columns}% - 4px)`;
        else card.style.width = `calc(${100 / p.columns}% - 4px)`;
        col.appendChild(card);
      }
      // «Now»: a line 2 of the yellow with a dot 8 at its start, on today only, by the minute.
      if (sameDay(day, now)) {
        const line = make('div', 'wc-cal-now');
        line.style.top = `${Math.round(PAD + ((now.getTime() - day.getTime()) / 3600000) * hourH) - 1}px`;
        line.setAttribute('aria-hidden', 'true');
        col.appendChild(line);
      }
      cols.appendChild(col);
    });
    grid.appendChild(cols);
    return grid;
  }

  // The hours of the widget (the tile of the calendar, Gennady 05.12.2026): not 24 hours to scroll but the hours of its
  // meetings squeezed into its height — a line 1 of `--line` at every hour in every column on its own (no line between
  // the columns), the time «10:00» 12 in `--fg-faint` at the left of every hour (every second one when an hour is lower
  // than 14), none closer than 14 to «now»; «now» — a line 2 of `--attention` across its column and its time «14:20» in
  // `--attention` at the left. The lines stand on the board of the widget by its own points:
  // o: { from, to (hours), top, hourH, cols: [{ left, width }], nowAt (hours, or null), nowCol, nowWords }.
  // Gives the nodes (the widget lays them on its board).
  function hoursScale(o) {
    const out = [];
    const Y = (h) => Math.round(o.top + (h - o.from) * o.hourH);
    const nowY = o.nowAt != null ? o.top + (o.nowAt - o.from) * o.hourH : null;
    const every = o.hourH >= 14 ? 1 : 2;
    const put = (n, st) => { Object.assign(n.style, st); out.push(n); return n; };
    for (let h = o.from; h <= o.to; h++) {
      for (const c of o.cols) put(make('div', 'wc-cal-hour is-scale'), { top: `${Y(h)}px`, left: `${c.left}px`, width: `${c.width}px` });
      if ((h - o.from) % every === 0 && (nowY == null || Math.abs(Y(h) - nowY) >= 14)) put(make('span', 'wc-cal-hour-time is-scale', `${h}:00`), { top: `${Y(h) - 6}px` });
    }
    if (nowY != null) {
      const c = o.cols[o.nowCol || 0];
      put(make('span', 'wc-cal-hour-time is-scale is-now', o.nowWords), { top: `${Math.round(nowY) - 6}px` });
      const line = put(make('div', 'wc-cal-now is-scale'), { top: `${Math.round(nowY) - 1}px`, left: `${c.left}px`, width: `${c.width}px` });
      line.setAttribute('aria-hidden', 'true');
    }
    return out;
  }

  // ── В7.45 a day of a week ────────────────────────────────────────────────────────────────────────────────────
  // The head of a day over its column (CalendarView.swift dayHead): the weekday 12 in grey and the number 15/600 in a circle
  // 28, 52 high, the whole share of the width is the button; today — the weekday in `--attention` and the circle of the
  // main button; `chosen` — the circle of the chosen ground; `dot` — a dot 4 under the number (a day that has something).
  // o: { now, chosen, dot, onPick(day) }.
  function dayButton(d, o) {
    o = o || {};
    const now = o.now || new Date();
    const chosen = !!o.chosen;
    const today = sameDay(d, now);
    const b = make('button', `wc-cal-day${chosen ? ' is-chosen' : ''}${today ? ' is-today' : ''}`);
    b.type = 'button';
    b.setAttribute('aria-label', dayWords(d));
    if (chosen) b.setAttribute('aria-current', 'date');
    b.append(make('span', 'wc-cal-day-name', WD[wdOf(d)]), make('span', 'wc-cal-day-num', String(d.getDate())));
    if (o.dot) b.appendChild(make('span', 'wc-cal-dot'));
    b.addEventListener('click', () => o.onPick && o.onPick(d));
    return b;
  }

  // ── В7.46 the grid of a month ────────────────────────────────────────────────────────────────────────────────
  // o: { size: 'big' (the view Month: numbers 15/600 in a circle 28, rows of 44) | 'small' (the Mac's left column:
  //      numbers 12 in cells of 22) | 'year' (a month of the year, 29.12.2026: the name 12/600 in capitals, numbers
  //      500 alone, the weekend grey, today in the circle of `--attention`; its sizes are the feed's, `yearPlan`) |
  //      'widget' (the tile of the calendar on the board, drawn on its board of 364 × 382 and scaled: the widget of the
  //      iPhone, Gennady 05.12.2026 — the name 7/600 in capitals, the letters П В С Ч П С В 8/600, numbers 8/600 in
  //      square cells of 15, the weekend grey, always six rows of weeks; `tight` — the year of twelve months: rows of 12,
  //      today in a circle of 13), chosen (big: the chosen day has the circle of the chosen ground), week: [from, to]
  //      (small: the days of the week shown stand on a band), now, busy(key) → bool, onPick(day), head (the name over the
  //      grid), and for the widget: year (the year after the name, grey), current (the name in `--attention`), letters
  //      (false — no row of the letters), tight; and for any size but the widget's: weekdays (the seven words of the row
  //      of the weekdays, from Monday, in place of «пн … вс»: the sheet of the time writes «M T W T F S S»), off(day) →
  //      bool (the day cannot be picked: faint, not pressed — the sheet of the time, the days past and those over 60 days
  //      ahead), label(day) (the words a screen reader says for a day, in place of «сб, 21 ноября»), bare (no padding and
  //      no line under the big grid: it stands inside a card) }.
  // Days of other months are not shown (CalMonthGrid of the iPhone); the past days are faint (not in the widget); today —
  // the circle of the main button (the widget: of `--attention`); a day that has something — the dot 4 under its number.
  const LETTERS = ['П', 'В', 'С', 'Ч', 'П', 'С', 'В'];
  function monthGrid(month, o) {
    o = o || {};
    const now = o.now || new Date();
    const size = o.size || 'small';
    const widget = size === 'widget';
    const root = make('div', `wc-cal-grid is-${size}${widget && o.tight ? ' is-tight' : ''}${o.bare ? ' is-bare' : ''}`);
    if (o.head) {
      const head = make('div', `wc-cal-grid-head${widget && o.current ? ' is-now' : ''}`, o.head);
      if (widget && o.year) head.appendChild(make('span', 'wc-cal-grid-year', String(o.year)));
      root.appendChild(head);
    }
    const cells = make('div', 'wc-cal-grid-cells');
    if (widget) {
      if (o.letters !== false) LETTERS.forEach((w, i) => cells.appendChild(make('span', `wc-cal-grid-wd${i >= 5 ? ' is-weekend' : ''}`, w)));
    } else if (size !== 'year') for (const w of (o.weekdays || WD)) cells.appendChild(make('span', 'wc-cal-grid-wd', w));
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    let n0 = 0;
    // A month of the feed of the years is as light as it can be (365 days come at once while it is scrolled): no empty cells
    // before the 1st, a day is one node, today alone has its circle.
    const light = size === 'year';
    if (!light) for (let i = 0; i < wdOf(first); i++, n0++) cells.appendChild(make('span', 'wc-cal-grid-gap'));
    for (let d = first; d.getMonth() === first.getMonth(); d = addDays(d, 1), n0++) {
      const day = d;
      const today = sameDay(day, now);
      const chosen = size === 'big' && !today && sameDay(day, o.chosen);
      const past = day < dayStart(now);
      const inWeek = size === 'small' && o.week && day >= o.week[0] && day <= o.week[1];
      const weekend = (widget || size === 'year') && wdOf(day) >= 5;
      const off = !widget && size !== 'year' && !!o.off && !!o.off(day);
      const cls = `wc-cal-date${chosen ? ' is-chosen' : ''}${today ? ' is-today' : ''}${past ? ' is-past' : ''}${inWeek ? ' is-week' : ''}${weekend ? ' is-weekend' : ''}${off ? ' is-off' : ''}`;
      const n = make(light ? 'span' : 'button', cls, light && !today ? String(day.getDate()) : undefined);
      if (light && day.getDate() === 1) n.style.gridColumnStart = String(wdOf(first) + 1);
      if (!light) {
        n.type = 'button';
        n.setAttribute('aria-label', o.label ? o.label(day) : dayWords(day));
        n.dataset.day = dayKey(day);
        if (off) n.disabled = true;
        n.addEventListener('click', () => { if (!off && o.onPick) o.onPick(day); });
      }
      if (!light || today) n.appendChild(make('span', 'wc-cal-date-num', String(day.getDate())));
      if (!light && !today && o.busy && o.busy(dayKey(day))) n.appendChild(make('span', 'wc-cal-dot'));
      cells.appendChild(n);
    }
    // The widget keeps six rows of weeks: the rows of the months side by side stand level.
    if (widget) for (; n0 < 42; n0++) cells.appendChild(make('span', 'wc-cal-grid-gap'));
    root.appendChild(cells);
    return root;
  }

  // ── The years (В7.46; Gennady 29.12.2026: «чтобы он был как на айфоне… если скроллишь вниз, просто он скроллится вниз и
  // всё… сделай из этого ленту») ─────────────────────────────────────────────────────────────────────────────────
  // One scroll of years, a hundred each way, as Apple's Calendar and the iPhone's feed (CalendarYearFeed.swift): at rest a
  // year fills the block from its head to its bottom, and the name of the next one stands at the bottom edge (a narrow
  // block, whose pill has no words, shows the name of the year itself instead). Every height
  // is known before anything is drawn (six rows of weeks in every month), so a year stands at a counted place — the feed
  // opens on its year at once and never jumps — and only the years near the screen are in the page.
  const YEARS = { reach: 100, title: 52, top: 8, head: 24, air: 14, side: 16 };
  // w — the width of the months, h — from the top of the months at rest to the bottom edge, under — what lies over that edge
  // (the button of Lex in the corner of a block, the capsule «New chat»), named — the name of the next year stands at it.
  // Four months in a row in a wide block, three, two, one in the narrowest: two figures of a day never touch the next day's
  // (they ran together at 12 px a cell). No figure of a year at rest is under what lies there: `tail` stays empty.
  function yearPlan(w, h, under, named) {
    const cols = w >= 688 ? 4 : w >= 356 ? 3 : w >= 236 ? 2 : 1;
    const gap = cols === 4 ? 40 : w >= 520 ? 24 : w >= 378 || cols < 3 ? 16 : 12;
    const cell = (w - gap * (cols - 1)) / (7 * cols);
    const tail = Math.max(0, under - YEARS.air - (named ? YEARS.title : 0));
    const fit = Math.floor((h - YEARS.title - tail) / (12 / cols));
    const week = Math.max(16, Math.min(36, Math.floor(cell * 1.25), Math.floor((fit - YEARS.head - YEARS.air) / 6)));
    const row = Math.max(fit, YEARS.head + YEARS.air + week * 6);
    const font = cell >= 28 && week >= 26 ? 14 : cell >= 23 && week >= 20 ? 13 : cell >= 18.5 ? 12 : 11;
    // The names stand on the line of the two figures of a day, which are in the middle of their cell.
    const inset = Math.max(0, Math.round((cell - font * 1.28) / 2));
    return { cols, gap, week, row, font, inset, tail, block: YEARS.title + row * (12 / cols) + tail };
  }
  // How far over the end of its block the last figures of a year stand: its months at the bottom may be a week shorter than
  // six, and a tall row has room under its weeks.
  function yearFoot(y, plan) {
    let weeks = 0;
    for (let m = 12 - plan.cols; m < 12; m++) weeks = Math.max(weeks, Math.ceil((wdOf(new Date(y, m, 1)) + new Date(y, m + 1, 0).getDate()) / 7));
    return plan.tail + plan.row - YEARS.head - weeks * plan.week;
  }
  // A year: its name, its twelve months — each one a button: that month.
  function yearNode(y, now, onMonth) {
    const box = make('section', 'wc-cal-yr');
    box.dataset.year = String(y);
    const grid = make('div', 'wc-cal-yr-months');
    for (let m = 0; m < 12; m++) {
      const month = new Date(y, m, 1);
      const current = now.getFullYear() === y && now.getMonth() === m;
      const b = make('button', `wc-cal-year-month${current ? ' is-now' : ''}`);
      b.type = 'button';
      b.setAttribute('aria-label', monthWords(month));
      b.appendChild(monthGrid(month, { size: 'year', now, head: MONTH[m] }));
      b.addEventListener('click', () => onMonth(current ? new Date() : month));
      grid.appendChild(b);
    }
    box.append(make('h2', 'wc-cal-yr-name', String(y)), grid);
    return box;
  }

  // ── The widget: the tile of the calendar on the board (Gennady 05.12.2026) ─────────────────────────────────────
  // The look of the widget of the iPhone (ios/Lex/LexLive/CalendarWidgetViews.swift), drawn on its own board of 364 × 382
  // and scaled to the tile whole (nothing cut). A meeting in the two days shown — «with meetings»: the last, this and the
  // next month in a row (this one in the middle), a line under them, and two columns on a scale of hours — «Сегодня» and
  // «Завтра» (after 18:00, when nothing of today is left, «Завтра» and the day after). No meeting in those two days —
  // «the year» (Gennady 05.12.2026: «когда нету встреч на сегодня, завтра — просто календарь»): the twelve months of this
  // year, 3 × 4. The reminders and the events of the whole day are not drawn. Every part is a
  // common one: the months — monthGrid size 'widget', the hours — hoursScale, a meeting — eventCard density 'band'.
  // o: { events: [eventOf], now, width, height (the tile's pixels), onDay(day), onEvent(e) }.
  // Gives the node; node.__tick(now) draws it for that moment (the line «now» each minute — the page's clock, no read).
  const WIDGET = { width: 364, height: 382 };
  const WD_FULL = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
  const hoursOf = (d, day) => (d.getTime() - day.getTime()) / 3600000;
  // What the widget shows of a day: the meetings, the Google events and the alarms, by their start on it — those not over
  // yet (Gennady 05.12.2026: «как только встреча закончилась — она исчезает»; one going now stays to its end).
  function widgetEvents(events, day, now) {
    const next = addDays(day, 1);
    return events.filter((e) => e && !e.allDay && e.kind !== 'reminder' && e.start >= day && e.start < next && endOf(e) > now)
      .sort((a, b) => a.start - b.start);
  }
  // «With meetings» when one of the two days shown holds a meeting not over yet (its own or Google's): not a reminder,
  // not an alarm, not an event of the whole day.
  function widgetHasMeetings(events, first, now) {
    return [first, addDays(first, 1)].some((d) => widgetEvents(events, d, now).some((e) => !isPill(e)));
  }
  // The first of the two columns: today, or tomorrow when nothing of today is left after 18:00 (CalendarWidgetBody.firstDay).
  function widgetFirstDay(events, now) {
    const today = dayStart(now);
    const left = widgetEvents(events, today, now).length > 0;
    return !left && now.getHours() >= 18 ? addDays(today, 1) : today;
  }
  function widgetDayWords(day, now) {
    if (sameDay(day, now)) return 'Сегодня';
    if (sameDay(day, addDays(now, 1))) return 'Завтра';
    return WD_FULL[wdOf(day)];
  }
  function widget(o) {
    o = o || {};
    const events = (o.events || []).filter((e) => e && e.start instanceof Date);
    const root = make('div', 'wc-cal-widget');
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', 'Calendar');
    const board = make('div', 'wc-cal-widget-board');
    root.appendChild(board);
    const w = Number(o.width) || 0;
    const h = Number(o.height) || 0;
    const k = w > 0 && h > 0 ? Math.min(w / WIDGET.width, h / WIDGET.height) : 1;
    board.style.transform = `translate(-50%, -50%) scale(${Math.round(k * 1000) / 1000})`;
    const onDay = (d) => o.onDay && o.onDay(d);
    let monthsKey = null;
    let months = null;
    const lower = [];
    function paintMonths(now, year) {
      const box = make('div', `wc-cal-widget-months${year ? ' is-year' : ''}`);
      const cur = new Date(now.getFullYear(), now.getMonth(), 1);
      const list = year ? Array.from({ length: 12 }, (_, i) => new Date(now.getFullYear(), i, 1)) : [-1, 0, 1].map((n) => addMonths(cur, n));
      list.forEach((m, i) => box.appendChild(monthGrid(m, {
        size: 'widget', tight: year, now, head: MONTH[m.getMonth()], year: m.getMonth() === 0 ? m.getFullYear() : null,
        current: m.getFullYear() === now.getFullYear() && m.getMonth() === now.getMonth(), letters: !year || i < 3, onPick: onDay,
      })));
      return box;
    }
    function paintDays(now) {
      const put = (n) => { board.appendChild(n); lower.push(n); return n; };
      const AREA = 164;                      // under the months (6 + 13 + 15 + 6 × 15), the line, the heads of 22
      const H = WIDGET.height - AREA - 14;
      const L = 48;                          // 8 and the times of 40
      const GAP = 8;
      const COLW = Math.floor((WIDGET.width - 16 - 40 - GAP) / 2);
      const first = widgetFirstDay(events, now);
      const days = [first, addDays(first, 1)];
      const cols = days.map((_, i) => ({ left: L + i * (COLW + GAP), width: COLW }));
      const lists = days.map((d) => widgetEvents(events, d, now));
      const nowAt = sameDay(first, now) ? hoursOf(now, first) : null;
      const starts = [];
      const ends = [];
      lists.forEach((l, i) => l.forEach((e) => { starts.push(hoursOf(e.start, days[i])); ends.push(Math.min(24, hoursOf(endOf(e), days[i]))); }));
      // «Now» does not stretch the scale (as the iPhone's, Gennady 05.12.2026): its line stands only inside it.
      let from = starts.length ? Math.floor(Math.min(...starts)) : 9;
      let to = ends.length ? Math.ceil(Math.max(...ends)) : from + 1;
      if (to <= from) to = from + 1;
      // An hour higher than 44: the scale takes the hours down to midnight, then up, so no hour is empty room.
      while (H / (to - from) > 44 && to < 24) to++;
      while (H / (to - from) > 44 && from > 0) from--;
      const hourH = Math.floor(H / (to - from));
      const Y = (x) => Math.round(AREA + (x - from) * hourH);
      put(make('div', 'wc-cal-widget-line')).style.top = '130px';
      days.forEach((d, i) => {
        const head = put(make('button', `wc-cal-widget-day${lists[i].length ? '' : ' is-empty'}`, widgetDayWords(d, now)));
        head.type = 'button';
        head.setAttribute('aria-label', dayWords(d));
        Object.assign(head.style, { top: '136px', left: `${cols[i].left}px`, width: `${cols[i].width}px` });
        head.addEventListener('click', () => onDay(d));
      });
      const showNow = nowAt != null && nowAt >= from && nowAt <= to;
      for (const n of hoursScale({ from, to, top: AREA, hourH, cols, nowAt: showNow ? nowAt : null, nowCol: 0, nowWords: hmShort(now) })) put(n);
      // A meeting: from 2 under the line of its start (its top 3 under it, the line is 1) to 2 over the line of its end.
      lists.forEach((l, i) => {
        for (const p of placesOf(l, days[i], hourH)) {
          const e = p.e;
          const top = Y(hoursOf(e.start, days[i])) + 3;
          const bottom = Y(Math.min(24, hoursOf(endOf(e), days[i]))) - 2;
          const height = Math.max(14, bottom - top);
          const share = Math.floor(cols[i].width / p.columns);
          const card = eventCard(e, { density: 'band', tone: i ? 'next' : 'today', height, now, onOpen: o.onEvent });
          Object.assign(card.style, { top: `${top}px`, height: `${height}px`, left: `${cols[i].left + p.column * share}px`, width: `${share - (p.columns > 1 ? 2 : 0)}px` });
          put(card);
        }
      });
    }
    function draw(now) {
      const year = !widgetHasMeetings(events, widgetFirstDay(events, now), now);
      const key = `${year ? 'year' : 'week'}|${dayKey(now)}`;
      if (key !== monthsKey) {
        const next = paintMonths(now, year);
        if (months) months.replaceWith(next); else board.insertBefore(next, board.firstChild);
        months = next;
        monthsKey = key;
      }
      while (lower.length) lower.pop().remove();
      root.classList.toggle('is-year', year);
      if (!year) paintDays(now);
    }
    root.__tick = (now) => draw(now || new Date());
    // Shown again as the same node (the board keeps it while its events are the same): this moment, and on the clock again.
    root.__shown = () => { draw(new Date()); clockOn(root); };
    draw(o.now || new Date());
    clockOn(root);
    return root;
  }
  // One clock for every widget on the page: at each minute the widgets on the screen draw «now» anew (no read). A widget
  // out of the page three minutes in a row is let go; with none left the clock stops (a widget drawn again starts it).
  const clocked = new Map();   // node → minutes out of the page
  let clockTimer = null;
  function clockOn(node) {
    clocked.set(node, 0);
    if (!clockTimer) clockArm();
  }
  // The nodes that stood here when the minute turned, taken aside first: a tick may draw its part anew and put a new node on
  // the clock (the day of the calendar does). Read while it grew, the Map gave that one its turn too, it drew the next — for
  // ever: the page hung on the turn of a minute with a day of the calendar on the screen (29.12.2026, Gennady's window for a
  // quarter of an hour, 3 GB). One timer at a time: such a tick arms the clock itself.
  function clockArm() {
    if (clockTimer) return;
    clockTimer = setTimeout(() => {
      clockTimer = null;
      const now = new Date();
      const seen = !global.document || global.document.visibilityState !== 'hidden';
      for (const [n, out] of [...clocked]) {
        if (!n.isConnected) { if (out >= 2) clocked.delete(n); else clocked.set(n, out + 1); continue; }
        clocked.set(n, 0);
        if (seen && n.getClientRects().length) n.__tick(now);
      }
      if (clocked.size) clockArm();
    }, 60000 - (Date.now() % 60000) + 50);
  }

  // ── The calendar of a tile (2026-12-15, the boards «Lex — календарь заново»: Day, DayBusy, DayEmpty, DayLoading, WeekA,
  // Views, Month, MonthMac, Meet, Rem; ios/Lex/STANDARD.md В7.159–В7.162) ───────────────────────────────────────────
  // The same calendar as the iPhone's tab Calendar, in a tile of the board (and in the page's own place): the head — the
  // pill of the month and «+» (В7.159); the week strip (В7.145); the day — the meetings as the widget's white blocks over
  // their hours, the reminders under a thin line (В7.160, В7.141); the week — seven columns under the cells of the strip,
  // by a second press on the chosen day (В7.160); the month — the grid and a quiet list in a narrow tile, the whole tile
  // with the meetings in the days in a wide one (В7.161); the years in one scroll (В7.46, 29.12.2026). A meeting and a reminder open in the
  // same tile, the next level with the arrow back (В7.162) — never a window over Lex. There is no other calendar screen.
  const WIDE_MONTH = 720;          // a tile at least this wide draws the month over the whole tile (the board MonthMac)
  const SAMPLE_WORDS = 'Test data: the base does not give the calendar yet.';
  const SHOW_KEY = 'lexCalendarShow';
  const VIEW_KEY = 'lexCalendarView';
  const VIEWS = ['day', 'week', 'month', 'year'];
  // The calendars of this window: a record changed in one, what is shown chosen in one — the others show it.
  const MATES = global.LexSection.peers();
  const WD_CELL = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  // «9:00» — the hours of the scale and of a block, no zero in front (as the widget, 05.12.2026).
  const clockOf = (d) => `${d.getHours()}:${pad(d.getMinutes())}`;
  // «Сегодня», «Завтра», «Среда, 16 декабря» — the heads of the days of the month's list (a date: Russian, as the iPhone's).
  function listDayWords(d, now) {
    if (sameDay(d, now)) return 'Сегодня';
    if (sameDay(d, addDays(now, 1))) return 'Завтра';
    return `${WD_FULL[wdOf(d)]}, ${d.getDate()} ${MONTH_OF[d.getMonth()]}`;
  }
  // «Вт, 15 дек.» — the day of a pill of a card (the iPhone's `CalPill.words`, ru «EEEEEE, d MMM»).
  const RU_MON = ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
  const pillDay = (d) => `${WD[wdOf(d)].charAt(0).toUpperCase()}${WD[wdOf(d)].slice(1)}, ${d.getDate()} ${RU_MON[d.getMonth()]}`;
  // «in 4 h 40 min» — a meeting of today ahead; «now» — going on; null otherwise.
  function soonWords(e, now) {
    if (!sameDay(e.start, now) || e.allDay) return null;
    if (e.start <= now) return endOf(e) > now ? 'now' : null;
    const min = Math.round((e.start - now) / 60000);
    return min >= 60 ? `in ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` : `in ${Math.max(1, min)} min`;
  }

  // ── Alerts of a meeting (the contract of 15.12.2026, `event.alerts`) ────────────────────────────────────────────────
  // { id, minutes, send: 'none' | 'reminder' | 'link', link: 'zoom' | 'telemost' | 'meet' | 'own' | null, loud } and,
  // read only, at, text, state, why_not. A base that does not give them yet — up to two from the old fields: the
  // reminder (`remind_minutes` > 0) and the link 5 minutes before (the base's message `link`).
  const ALERT_TIMES = [5, 15, 30, 60, 120, 180, 1440];
  const ALERT_TIME_WORDS = { 5: '5 min', 15: '15 min', 30: '30 min', 60: '1 hour', 120: '2 hours', 180: '3 hours', 1440: '1 day' };
  const LINK_NAMES = { zoom: 'Zoom', telemost: 'Телемост', meet: 'Google Meet', own: 'Own link' };
  function alertOf(j) {
    if (!j || typeof j !== 'object' || !Number.isFinite(Number(j.minutes))) return null;
    const send = j.send === 'reminder' || j.send === 'link' ? j.send : 'none';
    return { id: str(j.id), minutes: Math.max(0, Math.round(Number(j.minutes))), send,
      link: send === 'link' && ['zoom', 'telemost', 'meet', 'own'].includes(j.link) ? j.link : null, loud: j.loud === true,
      at: dateOf(j.at), text: typeof j.text === 'string' && j.text.trim() ? j.text.trim() : null,
      state: str(j.state), whyNot: str(j.why_not) || str(j.reason), action: str(j.action) };
  }
  function alertsFromOld(e, settings) {
    const out = [];
    const m = e.messages;
    const sends = !!(e.person && e.notifyPerson !== false && (!m || m.willSend));
    const rm = e.remindMinutes == null ? Number(settings && settings.remind_minutes) || 30 : e.remindMinutes;
    if (rm > 0) {
      const s = m && m.reminder;
      out.push({ id: 'reminder', minutes: rm, send: sends ? 'reminder' : 'none', link: null, loud: !!e.loud,
        at: s ? s.at : null, text: null, state: s ? s.state : null, whyNot: s ? s.reason : null, action: s ? s.action : null });
    }
    if (m && m.link) {
      out.push({ id: 'link', minutes: 5, send: 'link', link: null, loud: false,
        at: m.link.at, text: null, state: m.link.state, whyNot: m.link.reason, action: m.link.action });
    }
    return out;
  }
  // «1 day before», «3 hours before · 13:00», «5 minutes before · 15:55».
  function alertWhen(a, start) {
    const m = a.minutes;
    let w;
    if (m === 0) w = 'At the start';
    else if (m % 1440 === 0) w = `${m / 1440} ${m === 1440 ? 'day' : 'days'} before`;
    else if (m % 60 === 0) w = `${m / 60} ${m === 60 ? 'hour' : 'hours'} before`;
    else if (m > 60) w = `${Math.floor(m / 60)} h ${m % 60} min before`;
    else w = `${m} ${m === 1 ? 'minute' : 'minutes'} before`;
    return m && m < 1440 && start ? `${w} · ${hm(new Date(start.getTime() - m * 60000))}` : w;
  }

  // ── The screen a word is said on (Gennady 18.12.2026, «чат Lex на любом экране»; docs/spec/20-chat.md, «Экран при
  // слове»; the iPhone's LexScreen.swift) ─────────────────────────────────────────────────────────────────────────
  // The field over the calendar carries what it shows: the open card of a meeting or a reminder, else the day. The screen
  // names its thing itself, with its number (`id`) and the agent that placed it; the words are those the card shows. The
  // field shows it as a pill (wc-quick.js), the first word to Lex carries it (`meta.screen`, the server's screen-note.ts).
  const SCREEN_TEXT_MAX = 2000;
  function screenOf(e) {
    if (!e) return null;
    const kind = e.kind === 'reminder' ? 'reminder' : e.kind === 'alarm' ? 'alarm' : 'meeting';
    const what = kind === 'reminder' ? 'Напоминалка' : kind === 'alarm' ? 'Будильник' : 'Встреча';
    const lines = [`${what}: ${e.title || 'без названия'}`];
    const time = e.allDay || e.allDayReminder ? ' · на день' : kind === 'meeting' ? ` · ${hm(e.start)}–${hm(endOf(e))}` : ` · ${hm(e.start)}`;
    lines.push(`Когда: ${dayWords(e.start)}${time}`);
    if (e.person && e.person.name) lines.push(`Человек: ${e.person.name}`);
    if (e.deal) lines.push(`Дело: ${e.deal}`);
    if (e.done) lines.push('Отмечена сделанной.');
    if (e.details) lines.push(`Подробности:\n${e.details}`);
    const from = e.origin ? originWords(e.origin) : null;
    if (from) lines.push(`Откуда: ${from}${e.origin.quote ? ` — «${e.origin.quote}»` : ''}`);
    return { kind, id: e.item || e.id, title: e.title || headline(e), place: 'Calendar',
      text: lines.join('\n').slice(0, SCREEN_TEXT_MAX), agent: e.agent || null };
  }
  // The day of the calendar: its date, its meetings and reminders by time.
  function screenOfDay(day, events) {
    const list = (events || []).filter((e) => sameDay(e.start, day)).sort((a, b) => a.start - b.start).slice(0, 30);
    const date = dayWords(day);
    const lines = list.map((e) => `${e.allDay || e.allDayReminder ? 'на день' : hm(e.start)} · ${e.kind === 'reminder' ? 'напоминалка' : e.kind === 'alarm' ? 'будильник' : 'встреча'} «${e.title || headline(e)}»${e.done ? ' (сделана)' : ''}`);
    return { kind: 'day', id: dayKey(day), title: `Calendar · ${date}`, place: 'Calendar',
      text: (list.length ? `День ${date}:\n${lines.join('\n')}` : `День ${date}: ничего не стоит.`).slice(0, SCREEN_TEXT_MAX), agent: null };
  }
  // The card opened last, of whichever calendar (the section, a tile of the board): what it shows while it stands.
  let lastCard = null;

  function createSection(deps) {
    let view = 'day';
    try { const v = localStorage.getItem(VIEW_KEY); if (v === 'month' || v === 'year') view = v; } catch (_) { /* memory only */ }
    let selected = dayStart(new Date());
    let data = null;          // { mode, version, events }
    let readSpan = null;      // { from, to } of what was read
    let settings = null;
    let wideMonth = false;
    let pendingReveal = null;
    // The circle of a reminder: pressed — «seen» at once here, its row leaving for 0.8 s + 0.2 s (not drawn anew meanwhile).
    const seenAhead = new Set();
    const leaving = new Set();
    const manual = new Map(); // «Send it yourself»: the text of a notification, by meeting (memory only)
    // What the day shows (the switches of «Show»); the done ones always stand in their day (16.12.2026: «Done reminders» gone).
    let show = { meetings: true, reminders: true };
    try { show = Object.assign(show, JSON.parse(localStorage.getItem(SHOW_KEY) || '{}')); } catch (_) { /* defaults */ }
    const mates = MATES.join((what, v) => {
      if (what === 'show') { show = Object.assign({}, v); if (frame.isShown()) paint(); } else if (frame.isShown()) frame.lookNow();
    });

    // ── the head (В7.159): the pill of the month with the leaf of today, «+» ──
    const pill = make('button', 'wc-cal-pill');
    pill.type = 'button';
    const faceBox = make('span', 'wc-cal-face');
    const pillWords = make('span', 'wc-cal-pill-words');
    pill.append(faceBox, pillWords);
    pill.addEventListener('click', () => openViews());
    const plus = S().iconButton('lex-section-icon wc-cal-plus', svgText('plus'), 'New', () => newMenu(plus));
    const head = make('div', 'wc-cal-head');
    head.append(pill, plus);
    function faceNode(n) {
      const NS = 'http://www.w3.org/2000/svg';
      const s = document.createElementNS(NS, 'svg');
      s.setAttribute('viewBox', '0 0 32 32');
      s.setAttribute('width', '32');
      s.setAttribute('height', '32');
      s.setAttribute('aria-hidden', 'true');
      const add = (tag, attrs) => { const c = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) c.setAttribute(k, v); s.appendChild(c); return c; };
      add('rect', { x: 0, y: 0, width: 32, height: 32, rx: 8, class: 'wc-cal-face-ground' });
      add('rect', { x: 7, y: 6, width: 18, height: 4, rx: 2, class: 'wc-cal-face-band' });
      const t = add('text', { x: 16, y: 26, 'text-anchor': 'middle', 'font-size': 9, 'font-weight': 700, class: 'wc-cal-face-num' });
      t.textContent = String(n);
      return s;
    }

    const frame = S().createFrame({
      title: 'Calendar',
      cls: 'wc-cal',
      back: deps.back,
      out: deps.out,
      signals: deps.signals,
      // The base (or another device) changed the calendar: calendar.sql gives the open Lex its signal «calendar».
      events: ['calendar'],
      check: () => read(true),
      tools: deps.head ? [] : [head],
    });
    const { say } = frame;
    frame.el.classList.add('is-new');
    const home = frame.body;   // the first screen's own: a leaf over it has another body
    const root = make('div', 'wc-cal-root');
    const strip = make('div', 'wc-cal-strip');
    const viewHost = make('div', 'wc-cal-view');
    root.append(strip, viewHost);
    frame.body.appendChild(root);
    frame.body.classList.add('wc-cal-body');

    // The head in the bar of the window (the page's own place, wc-app.js paintCalendarHead): on the first screen only.
    let headSaid = null;
    function syncHead() {
      if (!deps.head) return;
      const shape = frame.isShown() && frame.screen === 'home' ? 'home' : null;
      if (shape === headSaid) return;
      headSaid = shape;
      deps.head(shape ? { title: null, nodes: [head] } : null);
    }
    frame.onMoved(() => syncHead());

    // ── reading ──
    // The window a day needs: from a week before the grid of its month, eight weeks (the base gives 62 days at most).
    function spanOf(d) {
      const from = addDays(monthGridStart(d), -7);
      return { from, to: addDays(from, 56) };
    }
    function sampleLine() { say(data && data.mode === 'sample' ? SAMPLE_WORDS : ''); }
    let reading = 0;
    let drawnAs = '';
    async function read(force) {
      const want = spanOf(selected);
      if (!force && readSpan && readSpan.from.getTime() === want.from.getTime()) return;
      const mine = ++reading;
      const span = { from: want.from.toISOString(), to: want.to.toISOString() };
      const take = (j) => {
        // A meeting Gennady is not at (his student's lesson) never comes: the server's read cuts it (calendar-read.ts).
        const events = (Array.isArray(j && j.events) ? j.events : []).map(eventOf).filter((e) => e && !e.twin)
          .sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
        const same = !!data && !!readSpan && readSpan.from.getTime() === want.from.getTime() && readSpan.to.getTime() === want.to.getTime()
          && JSON.stringify(data.events) === JSON.stringify(events) && data.mode === ((j && j.mode) || 'base') && drawnOf() === drawnAs;
        data = { mode: (j && j.mode) || 'base', version: j && j.version, events };
        readSpan = want;
        if (same) { refreshCard(); return; }
        for (const item of [...seenAhead]) if (events.some((e) => e.item === item && e.seen)) seenAhead.delete(item);
        sampleLine();
        paint();
        refreshCard();
      };
      // The copy of these days this device kept draws them at once (lex-reads.js, `calendar`); no copy — the skeleton of
      // the day after 500 ms (DayLoading), the word of the head at 3 s (lex-skeleton.js ladder).
      if (!data && deps.kept) {
        const c = await deps.kept(span).catch(() => null);
        if (c && typeof c === 'object' && mine === reading && !data) {
          take(c);
          if (frame.isShown() && global.LexBusy && global.LexBusy.settle) global.LexBusy.settle();
        }
      }
      const K = global.LexSkeleton;
      const wait = !data && K ? K.ladder(null, { shown: () => frame.isShown(), empty: () => null }) : null;
      let j;
      try {
        j = await deps.call('', { from: span.from, to: span.to, alarms: '1' });
      } catch (e) {
        if (wait) wait.stop();
        if (e && e.status) { say(String(e.message || ''), true); return; }
        throw e;
      }
      if (wait) wait.stop();
      if (mine !== reading) return;
      take(j);
      if (!settings) deps.call('/settings').then((s) => { settings = s || {}; }).catch((err) => { fault('the settings were not read', err); });
    }
    const inSpan = (a, b) => !!readSpan && a >= readSpan.from && b <= readSpan.to;

    // ── what a day holds ──
    const isSeen = (e) => !!e.seen || (!!e.item && seenAhead.has(e.item));
    const isMeeting = (e) => !isPill(e);
    // The meetings of a day on the hours: not over yet (a meeting leaves at its end, the one going on stays to its end).
    function meetingsOn(day, now) {
      if (!data || !show.meetings) return [];
      const next = addDays(day, 1);
      return data.events.filter((e) => isMeeting(e) && !e.allDay && e.start < next && endOf(e) > day && endOf(e) > now);
    }
    function allDayOn(day) {
      if (!data || !show.meetings) return [];
      const next = addDays(day, 1);
      return data.events.filter((e) => isMeeting(e) && e.allDay && e.start < next && endOf(e) > day);
    }
    // The reminders of a day, every one of them, seen too: «for the day» first, then by their time.
    function remindersOn(day) {
      if (!data || !show.reminders) return [];
      const next = addDays(day, 1);
      return data.events.filter((e) => isPill(e) && e.start >= day && e.start < next)
        .sort((a, b) => (isTask(b) ? 1 : 0) - (isTask(a) ? 1 : 0) || a.start - b.start);
    }
    // A task (Gennady 16.12.2026, «разделить дела и напоминалки»): a reminder «for the day» — a date, no hour, no ring.
    const isTask = (e) => e.kind === 'reminder' && (!!e.allDayReminder || !!e.allDay);
    // Done in the lists of the day: seen by Gennady, or closed by an agent (grey, it waits for his press).
    const isDone = (e) => e.kind === 'reminder' && (isSeen(e) || closedByAgent(e));
    // The two lists of a day (the iPhone's CalendarStore.dayLists): the tasks, then the reminders with an hour and the
    // alarms; in each the open ones by their time, then the done ones by their time — struck through at the bottom.
    function dayListsOn(day) {
      const all = remindersOn(day);
      const order = (a, b) => (isDone(a) ? 1 : 0) - (isDone(b) ? 1 : 0) || a.start - b.start || (a.id < b.id ? -1 : 1);
      return { tasks: all.filter(isTask).sort(order), timed: all.filter((e) => !isTask(e)).sort(order) };
    }

    // ── painting ──
    const drawnOf = () => [selected.getTime(), view, wideMonth, frame.el.clientWidth, JSON.stringify(show)].join('|');
    function paint() {
      if (leaving.size) return;     // a row leaves: the list is drawn when it is gone
      drawnAs = drawnOf();
      const now = new Date();
      // The leaf of today, drawn anew only when the day changed (not on every painting).
      if (faceBox.dataset.day !== String(now.getDate())) { faceBox.replaceChildren(faceNode(now.getDate())); faceBox.dataset.day = String(now.getDate()); }
      root.className = `wc-cal-root is-${view}${view === 'month' && wideMonth ? ' is-wide' : ''}${wideMonth ? ' is-broad' : ''}`;
      strip.hidden = view === 'month' || view === 'year';
      if (!strip.hidden) paintStrip(now);
      if (view === 'year') paintYear(now);
      else {
        const scrollTop = frame.body.scrollTop;
        const fromYears = !!years;
        years = null;
        viewHost.replaceChildren();
        if (view === 'day') paintDay(now);
        else if (view === 'week') paintWeek(now);
        else (wideMonth ? paintMonthWide : paintMonth)(now);
        // The feed of the years was scrolled decades down: the view after it opens at its own top.
        if (fromYears) home.scrollTop = 0; else frame.body.scrollTop = scrollTop;
      }
      sayPill(now);
      syncHead();
    }
    // The pill: the month of the chosen day («Декабрь», another year — «Январь 2027»); in the feed — the year on the screen.
    function sayPill(now) {
      const words = view === 'year' ? String(years ? years.shown : selected.getFullYear())
        : `${MONTH[selected.getMonth()]}${selected.getFullYear() !== now.getFullYear() || (view === 'month' && wideMonth) ? ` ${selected.getFullYear()}` : ''}`;
      if (pillWords.textContent === words) return;
      pillWords.textContent = words;
      pill.setAttribute('aria-label', `${words}. Views`);
    }

    // The week strip (В7.145): a press on a day — its day; a second press on the chosen day — its week (Gennady
    // 15.12.2026: «нажал… ещё раз… показывает неделю»); in the week no day is chosen, today's weekday is yellow.
    // The seven cells stand once; a painting only says their days and which is chosen (nothing removed, nothing added).
    const cells = [];
    function paintStrip(now) {
      const from = weekStart(selected);
      if (!cells.length) {
        for (let i = 0; i < 7; i++) {
          const b = make('button', 'wc-cal-cell');
          b.type = 'button';
          const wd = make('span', 'wc-cal-cell-wd', WD_CELL[i]);
          const num = make('span', 'wc-cal-cell-num');
          b.append(wd, num);
          b.addEventListener('click', () => {
            const d = b.__day;
            if (view === 'day' && sameDay(d, selected)) setView('week');
            else pick(d, 'day');
          });
          cells.push({ b, num });
          strip.appendChild(b);
        }
      }
      cells.forEach(({ b, num }, i) => {
        const d = addDays(from, i);
        b.__day = d;
        const on = view === 'day' && sameDay(d, selected);
        if (num.textContent !== String(d.getDate())) num.textContent = String(d.getDate());
        b.classList.toggle('is-on', on);
        b.classList.toggle('is-today', view === 'week' && sameDay(d, now));
        b.setAttribute('aria-label', `${dayWords(d)}${on ? ', chosen — press again for the week' : ''}`);
        if (on) b.setAttribute('aria-pressed', 'true'); else b.removeAttribute('aria-pressed');
      });
    }

    // ── the day (В7.160): the scale of the widget, one column ──
    // The hours run from the first to the last meeting not over; a block from 4 under the line of its hour to 4 over the
    // line of its end (not under 14), what is lower than 34 — one line «14:30 Елена · обучение ИИ»; «now» — a line 2
    // `--attention` with its time in the column of the hours. Then air, one thin line, and the reminders (В7.141).
    const LABEL_W = 40;   // the column of the hours: the time 34 wide and 6 to the lines
    function hourFit(n) { return Math.max(24, Math.min(40, Math.floor(300 / Math.max(1, n)))); }
    function paintDay(now) {
      const box = make('div', 'wc-cal-dview');
      if (!data) {
        // Not read yet and no copy: nothing for 500 ms, then the skeleton of the day (В7.87, the board DayLoading).
        viewHost.appendChild(box);
        setTimeout(() => { if (!data && box.isConnected) box.appendChild(daySkeleton()); }, 500);
        return;
      }
      const meets = meetingsOn(selected, now);
      const allDay = allDayOn(selected);
      for (const e of allDay) box.appendChild(allDayStrip(e));
      if (!meets.length) box.appendChild(make('div', 'wc-cal-quiet', 'No meetings'));
      else box.appendChild(dayScale(meets, now));
      const lists = dayListsOn(selected);
      if (lists.tasks.length || lists.timed.length) {
        box.appendChild(make('div', 'wc-cal-sep'));
        if (lists.tasks.length) box.append(make('div', 'wc-cal-mlist-head wc-cal-dlist-head', 'Дела'), remindList(lists.tasks, now, false));
        if (lists.timed.length) box.append(make('div', 'wc-cal-mlist-head wc-cal-dlist-head', 'Напоминалки'), remindList(lists.timed, now, true));
      }
      viewHost.appendChild(box);
    }
    function allDayStrip(e) {
      const b = make('button', 'wc-cal-dblk is-band is-one is-allday');
      b.type = 'button';
      b.style.cssText = 'position: relative; width: 100%; height: 20px; margin-bottom: 2px;';
      b.append(make('span', 'wc-cal-dblk-time', 'all day'), make('span', 'wc-cal-dblk-name', headline(e)));
      b.addEventListener('click', () => openEvent(e));
      return b;
    }
    // id → { col, cols } of the meetings of a day (placesOf, the iPhone's CalLayout).
    function placeMap(list, day, H) {
      const m = new Map();
      for (const x of placesOf(list, day, H)) m.set(x.e.id, { col: x.column, cols: x.columns });
      return m;
    }
    function hoursOfDay(e, day) { return Math.max(0, Math.min(24, (e.getTime() - day.getTime()) / 3600000)); }
    function dayScale(meets, now) {
      const day = selected;
      const from = Math.floor(Math.min(...meets.map((e) => hoursOfDay(e.start, day))));
      const to = Math.max(from + 1, Math.ceil(Math.max(...meets.map((e) => hoursOfDay(endOf(e), day)))));
      const H = hourFit(to - from);
      const sc = make('div', 'wc-cal-scale');
      sc.style.height = `${(to - from) * H + 2}px`;
      const nowH = sameDay(now, day) ? hoursOfDay(now, day) : null;
      const showNow = nowH != null && nowH >= from && nowH <= to;
      // «Now» takes the place of one hour's label only — the nearest, and only when they would touch (a label is 16 high):
      // the hour on the other side stays (QA of train 84, 19.12.2026: «2:45» hid «3:00» and stood on «2:00»).
      const nearH = showNow ? Math.round(nowH) : null;
      const hideH = showNow && Math.abs((nowH - nearH) * H) < 16 ? nearH : null;
      for (let h = from; h <= to; h++) {
        const y = (h - from) * H;
        const line = make('div', 'wc-cal-hl');
        line.style.top = `${y}px`;
        sc.appendChild(line);
        if (h === hideH) continue;
        const t = make('span', 'wc-cal-ht', `${h % 24}:00`);
        t.style.top = `${y}px`;
        sc.appendChild(t);
      }
      // Meetings at one time and meetings back to back stand side by side, sharing the column (as the widget).
      const places = placeMap(meets, day, H);
      for (const e of meets) {
        const p = places.get(e.id) || { col: 0, cols: 1 };
        const s = Math.max(hoursOfDay(e.start, day), from);
        const en = Math.min(hoursOfDay(endOf(e), day), to);
        const top = (s - from) * H + 4;
        const hh = Math.max(14, (en - s) * H - 8);
        const one = hh < 34;
        const b = make('button', `wc-cal-dblk is-band${one ? ' is-one' : ''}${sameDay(e.start, day) ? '' : ' is-cont'}`);
        b.type = 'button';
        b.style.top = `${Math.round(top)}px`;
        b.style.height = `${Math.round(hh)}px`;
        b.style.left = `calc(${LABEL_W}px + (100% - ${LABEL_W}px) * ${p.col / p.cols} + ${p.col ? 1 : 0}px)`;
        b.style.width = `calc((100% - ${LABEL_W}px) / ${p.cols} - ${p.cols > 1 ? 2 : 0}px)`;
        const time = one ? clockOf(e.start) : `${clockOf(e.start)}–${clockOf(endOf(e))}${e.place && PLACE_NAMES[e.place] ? ` · ${PLACE_NAMES[e.place]}` : ''}`;
        b.append(make('span', 'wc-cal-dblk-time', time), make('span', 'wc-cal-dblk-name', headline(e)));
        b.setAttribute('aria-label', `${span(e)}, ${headline(e)}`);
        b.addEventListener('click', () => openEvent(e));
        sc.appendChild(b);
      }
      if (showNow) {
        const y = (nowH - from) * H;
        const l = make('div', 'wc-cal-nowl');
        l.style.top = `${Math.round(y) - 1}px`;
        const t = make('span', 'wc-cal-ht is-now', clockOf(now));
        t.style.top = `${Math.round(y)}px`;
        sc.append(l, t);
        // «now» moves by the minute here, with no read: the clock of the page draws the day again.
        sc.__tick = () => { if (view === 'day' && frame.isShown()) paint(); };
        clockOn(sc);
      }
      return sc;
    }
    // One list of the day; `timed` — the list with an hour: on today the line of now stands among its open rows, after the
    // last one whose minute has come (the done ones are under all of them).
    function remindList(rems, now, timed) {
      const LC = global.LexChecklist;
      const list = make('div', 'wc-cal-rems');
      if (!LC) return list;
      const line = timed && sameDay(selected, now) ? rems.filter((e) => !isDone(e) && e.start <= now).length : -1;
      rems.forEach((e, i) => {
        if (i === line) list.appendChild(LC.nowLine(hm(now)));
        list.appendChild(remindOf(e, now, LC));
      });
      if (line === rems.length) list.appendChild(LC.nowLine(hm(now)));
      return list;
    }
    function remindOf(e, now, LC) {
      const seen = isSeen(e) && !leaving.has(e.item);
      const r = LC.remindRow({
        title: headline(e), time: e.allDayReminder ? '' : hm(e.start), past: !e.allDayReminder && e.start < now,
        closed: closedByAgent(e) || seen, alarm: e.kind === 'alarm',
        onCircle: () => (seen ? unsee(e) : pressCircle(e, r)), onOpen: () => openEvent(e),
        label: `${headline(e)}${e.allDayReminder ? ', for the day' : `, ${hm(e.start)}`}${seen ? ', done' : ''}`,
      });
      if (seen) r.check();
      r.el.dataset.item = e.item || '';
      return r.el;
    }
    function daySkeleton() {
      const n = make('div', 'wc-cal-skel');
      const sc = make('div', 'wc-cal-scale');
      sc.style.height = `${7 * 40}px`;
      for (let i = 0; i < 8; i++) { const l = make('div', 'wc-cal-hl'); l.style.top = `${i * 40}px`; sc.appendChild(l); }
      for (const [t, h] of [[4, 52], [74, 68], [204, 14]]) {
        const b = make('div', 'wc-cal-skel-blk');
        b.style.top = `${t}px`;
        b.style.height = `${h}px`;
        sc.appendChild(b);
      }
      n.append(sc, make('div', 'wc-cal-sep'));
      for (const w of [62, 78, 54, 70]) {
        const r = make('div', 'wc-cal-skel-row');
        const bar = make('span', 'wc-cal-skel-bar');
        bar.style.width = `${w}%`;
        r.append(make('span', 'wc-cal-skel-ring'), bar);
        n.appendChild(r);
      }
      return n;
    }

    // ── the week (В7.160): seven columns under the cells of the strip ──
    // An hour of 58, the hours from the first to the last meeting of the week not over; the same white blocks, in them
    // who and with whom (the person over the rest of the title), no hour; what is over is gone; no reminders.
    function paintWeek(now) {
      const box = make('div', 'wc-cal-week');
      const from = weekStart(selected);
      const cols = [];
      for (let i = 0; i < 7; i++) cols.push(meetingsOn(addDays(from, i), now).filter((e) => sameDay(e.start, addDays(from, i))));
      const all = cols.flat();
      if (!data) { viewHost.appendChild(box); return; }
      if (!all.length) { box.appendChild(make('div', 'wc-cal-quiet', 'No meetings this week')); viewHost.appendChild(box); return; }
      const hOf = (d) => d.getHours() + d.getMinutes() / 60;
      const lo = Math.floor(Math.min(...all.map((e) => hOf(e.start))));
      const hi = Math.max(lo + 1, Math.ceil(Math.max(...all.map((e) => (sameDay(endOf(e), e.start) ? hOf(endOf(e)) : 24)))));
      const H = 58;
      const grid = make('div', 'wc-cal-wgrid');
      grid.style.height = `${(hi - lo) * H + 2}px`;
      for (let h = lo; h <= hi; h++) {
        const t = make('span', 'wc-cal-wk-hour is-scale', String(h % 24));
        t.style.top = `${(h - lo) * H}px`;
        grid.appendChild(t);
      }
      cols.forEach((list, i) => {
        const col = make('div', 'wc-cal-wcol');
        for (let h = lo; h <= hi; h++) { const l = make('div', 'wc-cal-hl'); l.style.top = `${(h - lo) * H}px`; col.appendChild(l); }
        const day = addDays(from, i);
        const places = placeMap(list, day, H);
        for (const e of list) {
          const p = places.get(e.id) || { col: 0, cols: 1 };
          const s = hOf(e.start);
          const en = sameDay(endOf(e), e.start) ? hOf(endOf(e)) : 24;
          const hh = Math.max(14, (en - s) * H - 8);
          const b = make('button', 'wc-cal-wblk is-band');
          b.type = 'button';
          b.style.top = `${Math.round((s - lo) * H + 4)}px`;
          b.style.height = `${Math.round(hh)}px`;
          b.style.left = `calc(100% * ${p.col / p.cols})`;
          b.style.width = `calc(100% / ${p.cols} - ${p.cols > 1 ? 2 : 0}px)`;
          const [who, what] = whoWhat(e);
          b.appendChild(make('span', 'wc-cal-wblk-who', who));
          // Under the name as many lines of what as the block holds (4 + 15 + 1 over them, lines of 13; the last may touch
          // the bottom edge by 2), up to three, «…» only where the height ends.
          const lines = Math.floor((hh - 18) / 13);
          if (what && lines > 0) { const w = make('span', 'wc-cal-wblk-what', what); w.style.webkitLineClamp = String(Math.min(3, lines)); b.appendChild(w); }
          b.setAttribute('aria-label', `${dayWords(day)}, ${span(e)}, ${headline(e)}`);
          b.addEventListener('click', () => openEvent(e));
          col.appendChild(b);
        }
        if (sameDay(day, now)) {
          const nh = hOf(now);
          if (nh >= lo && nh <= hi) { const l = make('div', 'wc-cal-nowl'); l.style.top = `${Math.round((nh - lo) * H) - 1}px`; col.appendChild(l); }
        }
        grid.appendChild(col);
      });
      box.appendChild(grid);
      viewHost.appendChild(box);
    }
    // «Коля» over «Полина»: the person, else the title before « — » or « · », and the rest under it.
    function whoWhat(e) {
      const t = headline(e);
      const m = /^(.+?)\s+[—·-]\s+(.+)$/.exec(t);
      if (e.person && e.person.name) {
        const first = e.person.name.split(/\s+/)[0];
        const rest = m && m[1].startsWith(first) ? m[2] : (e.about || (t !== e.person.name ? t : null));
        return [first, rest];
      }
      return m ? [m[1], m[2]] : [t, null];
    }

    // ── the month in a narrow tile (В7.46 with a quiet list, the board Month) ──
    function busyDay(d, now) {
      if (!data) return false;
      const next = addDays(d, 1);
      return data.events.some((e) => e.start < next && endOf(e) > d && endOf(e) > now && (isMeeting(e) ? show.meetings : show.reminders && !isSeen(e)));
    }
    function paintMonth(now) {
      const box = make('div', 'wc-cal-mnarrow');
      const first = new Date(selected.getFullYear(), selected.getMonth(), 1);
      // The grid is the common big one (В7.46): a press on a day — that day.
      const grid = monthGrid(first, { size: 'big', bare: true, now, weekdays: WD_CELL, busy: (key) => { const d = fromKey(key); return !!d && d >= dayStart(now) && busyDay(d, now); },
        onPick: (d) => pick(d, 'day') });
      box.appendChild(grid);
      box.appendChild(make('div', 'wc-cal-sep'));
      // The quiet list: from today (or the first of a month ahead) to the end of the month, the hour and the name in a row.
      const list = make('div', 'wc-cal-mlist');
      const start = first > dayStart(now) ? first : dayStart(now);
      const end = new Date(first.getFullYear(), first.getMonth() + 1, 1);
      for (let d = start; d < end; d = addDays(d, 1)) {
        const items = meetingsOn(d, now).filter((e) => sameDay(e.start, d)).concat(remindersOn(d).filter((e) => !isSeen(e) && e.kind !== 'alarm'))
          .sort((a, b) => a.start - b.start);
        if (!items.length) continue;
        list.appendChild(make('div', 'wc-cal-mlist-head', listDayWords(d, now)));
        for (const e of items) {
          const r = make('button', 'wc-cal-mrow');
          r.type = 'button';
          r.appendChild(make('span', 'wc-cal-mrow-time', e.allDayReminder ? '' : hm(e.start)));
          if (isPill(e)) r.appendChild(make('span', 'wc-cal-ring is-18'));
          r.appendChild(make('span', 'wc-cal-mrow-name', headline(e)));
          r.setAttribute('aria-label', `${e.allDayReminder ? 'for the day' : hm(e.start)}, ${headline(e)}`);
          r.addEventListener('click', () => openEvent(e));
          list.appendChild(r);
        }
      }
      if (data && !list.childNodes.length) list.appendChild(make('div', 'wc-cal-quiet', 'Nothing ahead this month'));
      box.appendChild(list);
      viewHost.appendChild(box);
    }

    // ── the month over a wide tile (В7.161, the board MonthMac) ──
    // The meetings read in the days: white strips 20 «10:00 Коля — Полина» 12/600, the reminders with a circle 12; what
    // does not fit — «ещё N» (as FullCalendar's dayMaxEvents: true — the cell's height decides, the line itself not
    // counted among them); a press on a day — that day.
    function paintMonthWide(now) {
      const box = make('div', 'wc-cal-mwide');
      const first = new Date(selected.getFullYear(), selected.getMonth(), 1);
      const from = weekStart(first);
      const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
      const weeks = Math.ceil((wdOf(first) + last.getDate()) / 7);
      const letters = make('div', 'wc-cal-mwide-wd');
      for (const w of WD_CELL) letters.appendChild(make('span', '', w));
      const grid = make('div', 'wc-cal-mwide-grid');
      grid.style.gridTemplateRows = `repeat(${weeks}, minmax(0, 1fr))`;
      box.append(letters, grid);
      viewHost.appendChild(box);
      // The rows that fit: measured once the grid stands in the tile.
      const cellH = Math.max(60, Math.floor((frame.body.clientHeight - 28 - 16) / weeks) || 120);
      const fit = Math.max(1, Math.floor((cellH - 38 - 4) / 22));
      for (let i = 0; i < weeks * 7; i++) {
        const d = addDays(from, i);
        const inMonth = d.getMonth() === first.getMonth();
        const cell = make('div', `wc-cal-mcell${inMonth ? '' : ' is-out'}`);
        grid.appendChild(cell);
        if (!inMonth) continue;
        const past = d < dayStart(now);
        const today = sameDay(d, now);
        const hit = make('button', 'wc-cal-mcell-hit');
        hit.type = 'button';
        hit.addEventListener('click', () => pick(d, 'day'));
        cell.appendChild(hit);
        cell.appendChild(make('span', `wc-cal-mcell-num${today ? ' is-today' : ''}${past ? ' is-past' : ''}`, String(d.getDate())));
        if (past) continue;
        // The meetings by their time, the reminders of the day under them (the board MonthMac).
        const items = meetingsOn(d, now).filter((e) => sameDay(e.start, d))
          .concat(remindersOn(d).filter((e) => !isSeen(e) && e.kind !== 'alarm').sort((a, b) => a.start - b.start));
        const room = items.length > fit ? fit - 1 : fit;
        for (const e of items.slice(0, room)) {
          if (isPill(e)) {
            const r = make('span', 'wc-cal-mrem');
            r.append(make('span', 'wc-cal-ring is-12'), make('span', 'wc-cal-mrem-name', headline(e)));
            cell.appendChild(r);
            continue;
          }
          const s = make('span', 'wc-cal-mstrip is-band');
          s.append(make('span', 'wc-cal-mstrip-time', e.allDay ? 'all day' : hm(e.start)), make('span', 'wc-cal-mstrip-name', headline(e)));
          cell.appendChild(s);
        }
        if (items.length > room) cell.appendChild(make('span', 'wc-cal-mmore', `ещё ${items.length - room}`));
        // The whole cell is one press — its day; a reader of the screen hears what the day holds.
        hit.setAttribute('aria-label', `${dayWords(d)}${items.length ? `: ${items.map((e) => `${e.allDayReminder ? '' : `${hm(e.start)} `}${headline(e)}`).join(', ')}` : ''}`);
      }
    }

    // ── the years (В7.46): one feed; a press on a month — its month ──
    // years — the feed while it is on the screen: box, from (its first year), plan and size (what it is laid out for), over
    // (the head that lies over the body), rest (how far under the top of its name a year rests), at (how far the feed is
    // scrolled), shown (the year the pill names), day (today, as drawn), parts (year → its node).
    let years = null;
    const yearRest = (y) => Math.max(0, (y - years.from) * years.plan.block + years.rest);
    function paintYear(now) {
      const css = getComputedStyle(home);
      const over = parseFloat(css.paddingTop) || 0;
      const under = parseFloat(css.paddingBottom) || 0;
      const w = home.clientWidth - 2 * YEARS.side;
      const h = home.clientHeight - over - YEARS.top;
      if (w <= 0 || h <= 0) return;   // under the leaf of the pill or off the screen: laid out when it is back
      // The pill names the year, so at rest its name is behind the head; a narrow block's pill has no words (lex-section.css).
      const named = getComputedStyle(pillWords).display !== 'none';
      const rest = named ? YEARS.title - YEARS.top : -YEARS.top;
      const size = `${w}|${h}|${under}|${rest}`;
      const fresh = !years;
      if (fresh) {
        years = { box: make('div', 'wc-cal-years'), from: now.getFullYear() - YEARS.reach, plan: null, size: '', rest, at: 0, shown: selected.getFullYear(), day: '', parts: new Map() };
        viewHost.replaceChildren(years.box);
      }
      if (years.size !== size) {
        const was = years.plan;
        const p = years.plan = yearPlan(w, h, under, named);
        const wasRest = years.rest;
        Object.assign(years, { size, over, rest });
        years.box.className = `wc-cal-years is-font-${p.font}`;
        const set = { cols: p.cols, gap: `${p.gap}px`, week: `${p.week}px`, row: `${p.row}px`, h: `${p.block}px`, inset: `${p.inset}px` };
        for (const [k, v] of Object.entries(set)) years.box.style.setProperty(`--wc-year-${k}`, v);
        // The last year stands at rest too.
        years.box.style.height = `${2 * YEARS.reach * p.block + YEARS.title + h}px`;
        years.at = was ? (years.at - wasRest) / was.block * p.block + rest : yearRest(Math.max(years.from, Math.min(years.from + 2 * YEARS.reach, selected.getFullYear())));
        for (const [y, n] of years.parts) n.style.top = `${(y - years.from) * p.block}px`;
        home.scrollTop = years.at;
      } else if (Math.abs(home.scrollTop - years.at) > 1 && home.scrollTop === 0) {
        home.scrollTop = years.at;   // the block stood off the page for a while: the browser forgets the place of its scroll
      }
      drawYears(now);
    }
    // The years near the screen are in the page, half a year over and under it; one that left goes a year later, so a scroll to
    // and fro over a border makes nothing anew.
    function drawYears(now) {
      const { plan, from } = years;
      if (years.day !== dayKey(now)) { for (const n of years.parts.values()) n.remove(); years.parts.clear(); years.day = dayKey(now); }
      const top = home.scrollTop - years.over;
      const near = plan.block / 2;
      const last = from + 2 * YEARS.reach;
      const lo = Math.max(from, from + Math.floor((top - near) / plan.block));
      const hi = Math.min(last, from + Math.floor((top + home.clientHeight + near) / plan.block));
      for (const [y, n] of years.parts) if (y < lo - 1 || y > hi + 1) { n.remove(); years.parts.delete(y); }
      for (let y = lo; y <= hi; y++) {
        if (years.parts.has(y)) continue;
        const n = yearNode(y, now, (d) => pick(d, 'month'));
        n.style.top = `${(y - from) * plan.block}px`;
        years.parts.set(y, n);
        years.box.appendChild(n);
      }
      // The pill names the year whose days are on the screen: the next one as soon as the last figures of this one are gone
      // under the head.
      const y = Math.max(from, Math.min(last, from + Math.floor(home.scrollTop / plan.block)));
      years.shown = y < last && home.scrollTop >= (y - from + 1) * plan.block - yearFoot(y, plan) ? y + 1 : y;
    }
    home.addEventListener('scroll', () => {
      if (view !== 'year' || !years || !home.clientHeight) return;
      years.at = home.scrollTop;
      const now = new Date();
      drawYears(now);
      sayPill(now);
    }, { passive: true });
    // A year at rest: this one by a second press on «Year» in the leaf, the one before or after by ← →. A year or two on the
    // feed glides, farther it stands there at once.
    function goYear(y) {
      if (!years) return;
      const to = yearRest(Math.max(years.from, Math.min(years.from + 2 * YEARS.reach, y)));
      const far = Math.abs(to - home.scrollTop) > years.plan.block * 2.5;
      const calm = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
      home.scrollTo({ top: to, behavior: far || calm ? 'auto' : 'smooth' });
      years.goal = { year: y, till: Date.now() + 700 };
    }

    // ── moving ──
    function setView(v) {
      if (!VIEWS.includes(v)) return;
      // Year again: this year. A frame later: the feed has just come back from under the leaf, and Safari would glide from the
      // top of its scroll, not from the year it stands on.
      if (v === 'year' && view === 'year') { requestAnimationFrame(() => requestAnimationFrame(() => goYear(new Date().getFullYear()))); return; }
      view = v;
      try { localStorage.setItem(VIEW_KEY, v === 'week' ? 'day' : v); } catch (_) { /* memory only */ }
      if (deps.changed) deps.changed();
      changed();
    }
    function pick(day, v) {
      selected = dayStart(day);
      if (v) view = v;
      if (deps.changed) deps.changed();
      changed();
    }
    // A step of the view: a week (the day and the week), a month, a year — the trackpad's sideways swipe and the arrows of
    // the keyboard (the boards have no arrows: the iPhone swipes).
    function step(dir) {
      if (view === 'month') selected = new Date(selected.getFullYear(), selected.getMonth() + dir, 1);
      else if (view === 'year') {
        if (years) goYear((years.goal && years.goal.till > Date.now() ? years.goal.year : years.shown) + dir);
        return;
      }
      else selected = addDays(selected, 7 * dir);
      changed();
    }
    // The days a view shows: the day (and its week strip), the week, the grid of the month; the year shows no record.
    function shownDays() {
      if (view === 'year') return null;
      if (view === 'month') { const a = monthGridStart(selected); return [a, addDays(a, 42)]; }
      const a = weekStart(selected);
      return [a, addDays(a, 7)];
    }
    // Inside the days already read the view stands at once, nothing asked; outside them it is read first.
    function changed() {
      paint();
      const want = shownDays();
      if (!want || inSpan(want[0], want[1])) return;
      read(false).catch((e) => console.warn('[calendar] read:', e && e.message));
    }
    let swipe = 0;
    let swipeTimer = 0;
    root.addEventListener('wheel', (ev) => {
      if (Math.abs(ev.deltaX) <= Math.abs(ev.deltaY) || frame.screen !== 'home') return;
      ev.preventDefault();
      swipe += ev.deltaX;
      clearTimeout(swipeTimer);
      swipeTimer = setTimeout(() => { swipe = 0; }, 250);
      if (Math.abs(swipe) < 80) return;
      const dir = swipe > 0 ? 1 : -1;
      swipe = -1e6 * dir;   // one step per gesture
      step(dir);
    }, { passive: false });
    frame.el.tabIndex = -1;
    frame.el.addEventListener('keydown', (ev) => {
      if (frame.screen !== 'home' || ev.target.closest('input, textarea, [contenteditable]')) return;
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { ev.preventDefault(); step(ev.key === 'ArrowLeft' ? -1 : 1); }
    });

    // ── the leaf of the pill (В7.159, the board Views): View — Day, Month, Year; Show — Meetings, Reminders, Done ──
    const VIEW_ICONS = {
      day: ['M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z', 'M8 9h8', 'M8 13h8', 'M8 17h5'],
      month: ['M6 7h.01', 'M12 7h.01', 'M18 7h.01', 'M6 12h.01', 'M12 12h.01', 'M18 12h.01', 'M6 17h.01', 'M12 17h.01'],
      year: ['M5 3h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M15 3h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
        'M5 13h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2z', 'M15 13h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2z'],
    };
    function openViews() {
      const body = frame.push({ id: 'views', title: 'Calendar' });
      body.classList.add('wc-cal-body');
      const box = make('div', 'wc-cal-views');
      const tiles = make('div', 'wc-cal-vtiles');
      for (const [id, label] of [['day', 'Day'], ['month', 'Month'], ['year', 'Year']]) {
        const t = make('button', `wc-cal-vtile${view === id || (id === 'day' && view === 'week') ? ' is-on' : ''}`);
        t.type = 'button';
        t.append(S().markSvg(VIEW_ICONS[id], 24, id === 'month' ? 3 : 2), make('span', '', label));
        // The arrows ← → step the view at once: the focus goes back to the calendar with the leaf.
        t.addEventListener('click', () => { frame.pop(); setView(id === 'day' ? 'day' : id); frame.el.focus({ preventScroll: true }); });
        tiles.appendChild(t);
      }
      const rows = [['meetings', 'Meetings'], ['reminders', 'Reminders']].map(([k, title]) => S().settingRow({ title, id: k,
        toggle: { on: show[k] !== false, onChange: (on) => {
          show = Object.assign({}, show, { [k]: on });
          try { localStorage.setItem(SHOW_KEY, JSON.stringify(show)); } catch (_) { /* memory only */ }
          mates.tell('show', show);
          paint();
        } } }));
      box.append(S().settingsGroup('View', [tiles]), S().settingsGroup('Show', [S().settingsBlock(rows)]));
      body.appendChild(box);
    }

    // ── «+»: a new meeting, reminder or alarm on the chosen day, in the same tile ──
    function newMenu(anchor) {
      UI().menu(anchor, [
        { label: 'Meeting', svg: mark('calendar', 18), onSelect: () => openNew('meeting') },
        { label: 'Reminder', svg: mark('bell', 18), onSelect: () => openNew('reminder') },
        { label: 'Alarm', svg: mark('clock', 18), onSelect: () => openNew('alarm') },
      ]);
    }

    // ── the circle of a reminder (one way on every screen; В7.141) ──
    const refusalWords = (err) => (err && err.status ? String(err.message || '') : 'No connection to the Lex server.');
    function pressCircle(e, r) {
      const item = e.item;
      if (!item || leaving.has(item) || e.readonly) return;
      if (e.repeatDays && e.repeatDays.length) { openEvent(e); return; }
      const was = { done: e.done };
      let undone = false;
      // The day shows its done ones, struck through at the bottom of their list (16.12.2026). The last open row of its
      // list (and, among the reminders with an hour, one ahead of now) is already where the done ones begin: it stays,
      // filled and struck through — nothing is drawn anew, nothing under it moves. Another one dissolves where it stood
      // and the list is drawn again with it at the bottom.
      const lists = dayListsOn(dayStart(e.start));
      const own = isTask(e) ? lists.tasks : lists.timed;
      const at = own.findIndex((x) => x.item === item);
      const keep = at >= 0 && !own.slice(at + 1).some((x) => !isDone(x)) && (isTask(e) || !sameDay(e.start, new Date()) || e.start > new Date());
      seenAhead.add(item);
      leaving.add(item);
      if (keep) { r.check(); r.el.classList.add('is-closed'); leaving.delete(item); } else r.press(() => { if (leaving.delete(item)) paint(); });
      deps.call('', null, { op: 'seen', item, note: 'Геннадий в календаре Lex', lex: { command: S().newOpId() } })
        .then(() => mates.tell('changed'))
        .catch((err) => {
          if (undone) return;
          undone = true;
          seenAhead.delete(item);
          if (leaving.delete(item)) r.back();
          paint();
          UI().toast(refusalWords(err), { error: true });
        });
      UI().toast('Done', { action: { label: 'Undo', onClick: () => {
        if (undone) return;
        undone = true;
        seenAhead.delete(item);
        if (leaving.delete(item)) r.back();
        if (data) for (const x of data.events) if (x.item === item) { x.seen = null; x.done = was.done; }
        paint();
        deps.call('', null, { op: 'seen', item, undo: true, note: 'Геннадий нажал Undo в Lex', lex: { command: S().newOpId() } })
          .then(() => mates.tell('changed'))
          .catch((err) => UI().toast(refusalWords(err), { error: true }));
      } } });
    }
    // A seen one of the day (struck through at the bottom of its list): its filled circle takes the mark off.
    function unsee(e) {
      if (!e.item || e.readonly) return;
      seenAhead.delete(e.item);
      if (data) for (const x of data.events) if (x.item === e.item) { x.seen = null; x.done = null; }
      paint();
      deps.call('', null, { op: 'seen', item: e.item, undo: true, note: 'Геннадий снял отметку в Lex', lex: { command: S().newOpId() } })
        .then(() => { mates.tell('changed'); return read(true); })
        .catch((err) => UI().toast(refusalWords(err), { error: true }));
    }

    // ── the cards (В7.162): a meeting and a reminder in the same tile, the arrow back ──
    let card = null;          // { id, body, e, draft, isNew, open: index of the alert open, src: bool }
    const personCards = new Map(); // chat_key → { card } of person-card: asked once per person
    const sendOf = (e) => { const s = e && e.person && (e.person.channel || (e.messages && e.messages.channel)); return CHANNEL_NAMES[s] || null; };
    function openEvent(e, opts) {
      if (card && frame.screen === 'card') frame.pop();
      const body = frame.push({ id: 'card', title: e.kind === 'reminder' ? 'Reminder' : e.kind === 'alarm' ? 'Alarm' : isGoogle(e) ? 'Google Calendar' : 'Meeting' });
      body.classList.add('wc-cal-body');
      card = { body, e, draft: draftOf(e), isNew: false, open: -1, src: false, cancelled: !!(opts && opts.cancelled), alerts: null };
      lastCard = cardScreen;
      paintCard();
      tickCard();
    }
    // What the card on the screen shows (the field over it attaches it); null — no card stands.
    function cardScreen() {
      return card && !card.isNew && frame.screen === 'card' && frame.isShown() && frame.el.isConnected ? screenOf(card.e) : null;
    }
    // The entry of Lex on the card (STANDARD.md В7.166, «Вход Lex на листе»): the microphone and the keyboard, as the right
    // block of the strip, at the bottom right of the card; a press — the field over the card with its pill, or the chat of
    // the thing with the agent that placed it (deps.ask → wc-app.js askAboutScreen).
    function lexEntry(e) {
      const box = make('div', 'wc-cal-lex');
      const button = (name, label, mode) => {
        const b = make('button', 'wc-cal-lex-btn');
        b.type = 'button';
        b.title = label;
        b.setAttribute('aria-label', label);
        b.appendChild(mark(name, 22));
        b.addEventListener('click', () => deps.ask(screenOf(e), mode));
        return b;
      };
      box.append(button('mic', 'Talk about this', 'dictate'), button('keyboard', 'Write about this', 'type'));
      return box;
    }
    function openNew(kind) {
      const e = newEvent(kind);
      if (card && frame.screen === 'card') frame.pop();
      const body = frame.push({ id: 'card', title: kind === 'reminder' ? 'New reminder' : kind === 'alarm' ? 'New alarm' : 'New meeting' });
      body.classList.add('wc-cal-body');
      card = { body, e, draft: draftOf(e), isNew: true, open: -1, src: false, alerts: null };
      paintCard();
      const t = body.querySelector('.wc-cal-ctitle');
      if (t) t.focus();
    }
    frame.onMoved(() => { if (card && frame.screen !== 'card' && frame.screen !== 'people') card = null; });
    function newEvent(kind) {
      const now = new Date();
      let start = sameDay(selected, now) ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), Math.min(now.getHours() + 1, 23), 0)
        : new Date(selected.getFullYear(), selected.getMonth(), selected.getDate(), 10, 0);
      if (start < now) start = new Date(now.getTime() + 3600000);
      const minutes = Math.max(15, Number(settings && settings.minutes) || 60);
      return { id: 'new', kind, source: 'own', start, end: kind === 'meeting' ? new Date(start.getTime() + minutes * 60000) : null,
        readonly: false, item: null, occurrence: null, title: '', details: null, done: null, seen: null, allDay: false, person: null,
        deal: null, about: null, place: kind === 'meeting' ? (FORM_PLACES.includes(settings && settings.place) ? settings.place : 'unknown') : null,
        link: null, repeatDays: [], repeatUntil: null, remindMinutes: null, notifyPerson: null, loud: kind === 'alarm', gennady: true,
        messages: null, origin: null, googleURL: null, twin: null, version: null, alerts: null, alertsAuto: true, allDayReminder: false };
    }
    function draftOf(e) {
      return { title: e.title, start: e.start, end: e.end || new Date(e.start.getTime() + 3600000), repeatDays: e.repeatDays.slice(),
        repeatUntil: e.repeatUntil, place: e.place || 'unknown', link: e.place === 'link' ? (e.link || '') : '', person: e.person,
        loud: !!e.loud, allDayReminder: !!e.allDayReminder, command: S().newOpId() };
    }
    // The alerts the card shows and edits: the read's, else those of the old fields.
    const alertsKnown = () => !!(data && data.events.some((x) => Array.isArray(x.alerts)));
    function cardAlerts() {
      if (!card.alerts) {
        const e = card.e;
        card.alerts = (Array.isArray(e.alerts) ? e.alerts : card.isNew ? [] : alertsFromOld(e, settings)).map((a) => Object.assign({}, a));
      }
      return card.alerts;
    }
    // After a read: the record open in the card, drawn again when what the base says about it changed.
    function refreshCard() {
      if (!card || card.isNew || !data) return;
      // A record made a repeat comes back under another occurrence: the same item at the time nearest to the one open.
      const near = (list) => list.reduce((a, x) => (!a || Math.abs(x.start - card.e.start) < Math.abs(a.start - card.e.start) ? x : a), null);
      const now = data.events.find((x) => x.id === card.e.id) || data.events.find((x) => x.item && x.item === card.e.item && x.occurrence === card.e.occurrence)
        || (card.e.item ? near(data.events.filter((x) => x.item === card.e.item)) : null);
      if (!now || JSON.stringify(now) === JSON.stringify(card.e)) return;
      if (card.body.contains(document.activeElement) && document.activeElement.matches('input, textarea')) return;
      card.e = now;
      card.draft = draftOf(now);
      card.alerts = null;
      paintCard();
    }
    // A change of a field: a new record keeps it until «Add»; a record of the base is written at once (op update with what
    // changed only), the calendar read again, the card drawn from what the base says.
    let saving = 0;
    async function change(patch, fields) {
      Object.assign(card.draft, patch);
      if (card.isNew) { paintCard(); return; }
      const e = card.e;
      if (!e.item || e.readonly) return;
      const body = Object.assign({ op: 'update', item: e.item, lex: { command: S().newOpId() } }, fields);
      const mine = ++saving;
      paintCard();
      try {
        await deps.call('', null, body);
        mates.tell('changed');
        if (mine === saving) cardError('');
      } catch (err) {
        if (mine === saving) cardError(refusalWords(err));
        card.draft = draftOf(e);
        card.alerts = null;
        paintCard();
        return;
      }
      await read(true).catch((err) => { fault('not read again after a change', err); });
    }
    function cardError(text) {
      if (card) card.error = text || '';
      const n = card && card.body.querySelector('.wc-cal-error');
      if (n) { n.textContent = text; n.hidden = !text; }
    }
    // The alerts written: the whole list where the base knows them; else the old fields of the first one.
    function saveAlerts() {
      const list = cardAlerts();
      if (card.isNew) { paintCard(); return; }
      if (alertsKnown() || Array.isArray(card.e.alerts)) {
        change({}, { alerts: list.map((a) => Object.assign(a.id ? { id: a.id } : {}, { minutes: a.minutes, send: a.send, link: a.send === 'link' ? a.link : null, loud: !!a.loud })) });
        return;
      }
      const first = list.find((a) => a.id !== 'link') || null;
      const f = { remind_minutes: first ? first.minutes : 0, loud: !!(first && first.loud) };
      if (card.e.person) f.notify_person = !!list.find((a) => a.send !== 'none');
      change({}, f);
    }

    function paintCard() {
      if (!card) return;
      const { e, draft: d, isNew } = card;
      const now = new Date();
      const top = card.body.scrollTop;
      const box = make('div', `wc-cal-card is-${e.kind}`);
      const ro = e.readonly || isGoogle(e);
      // The decision on top: a message to the person did not go.
      const failed = e.kind === 'meeting' && e.messages && e.messages.willSend && [e.messages.link, e.messages.reminder].find((s) => s && s.state === 'failed');
      if (failed) {
        const band = make('div', 'wc-cal-band');
        const t = make('div', 'wc-cal-band-title');
        t.append(mark('alert', 16), document.createTextNode(failed === e.messages.link ? 'The link did not go' : 'The reminder did not go'));
        const reason = failed.reason ? String(failed.reason).replace(/[.\s]+$/, '') : '';
        band.append(t, make('div', 'wc-cal-band-line', reason ? `${reason}. Send it yourself.` : 'Send it yourself.'));
        box.appendChild(band);
      }
      if (isStudent(e)) box.appendChild(make('div', 'wc-cal-placed wc-cal-student', STUDENT_LINE));
      if (card.cancelled) box.appendChild(make('div', 'wc-cal-cancelled', 'The meeting was cancelled'));
      // The title is edited right in the card (the boards Meet and Rem: no «⋯», no Edit).
      // (a field of as many lines as the title takes: a long one wraps, as on the boards; Return ends the editing)
      const title = make(ro ? 'div' : 'textarea', 'wc-cal-ctitle');
      if (ro) title.textContent = headline(e);
      else {
        title.rows = 1;
        // A meeting with no title of its own says what the calendar says of it («Елена»); it is written only when edited.
        const shownTitle = isNew ? '' : (e.title || headline(e));
        title.value = isNew ? d.title : shownTitle;
        const fit = () => { title.style.height = 'auto'; title.style.height = `${title.scrollHeight}px`; };
        title.addEventListener('input', fit);
        requestAnimationFrame(fit);
        title.placeholder = e.kind === 'meeting' ? 'Title' : 'What to remind';
        title.setAttribute('aria-label', 'Title');
        const commit = () => { const v = title.value.trim(); if (isNew) { d.title = title.value; return; } if (v && v !== shownTitle) change({ title: v }, { title: v }); else title.value = shownTitle; };
        title.addEventListener('input', () => { if (isNew) d.title = title.value; });
        title.addEventListener('change', commit);
        title.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); title.blur(); } if (ev.key === 'Escape' && !isNew) { title.value = shownTitle; title.blur(); } });
      }
      box.appendChild(title);
      const when = make('div', 'wc-cal-cwhen');
      const startD = d.start;
      const whenWords = e.kind === 'meeting' || isGoogle(e)
        ? `${sheetDay(startD, now)} · ${e.allDay ? 'all day' : `${hm(startD)}–${hm(d.end)}`}`
        : `${sheetDay(startD, now)} · ${d.allDayReminder ? 'for the day' : hm(startD)}`;
      // A reminder (board B, Gennady 18.12.2026): the bell before its day and time, as Apple Reminders.
      if (e.kind === 'reminder') when.appendChild(mark('bell', 16));
      when.appendChild(make('span', 'wc-cal-cwhen-words', whenWords));
      const soon = !isNew && (e.kind === 'meeting' || isGoogle(e)) ? soonWords(e, now) : null;
      if (soon) when.appendChild(make('span', 'wc-cal-tag', soon));
      if (e.kind !== 'meeting' && e.done && e.seen) when.appendChild(make('span', 'wc-cal-tag is-go', `Done · ${hm(e.seen)}`));
      box.appendChild(when);
      // A refusal stands under the time, where it is seen, and outlives the repaint of the card (it was drawn anew hidden
      // right after the refusal, and a change that did not go looked like a press that did nothing — Gennady 16.12.2026).
      const error = make('div', 'wc-cal-error', card.error || '');
      error.hidden = !card.error;
      box.appendChild(error);
      // The notes of a reminder (board B): its details right under the title and the time, two lines and «More».
      if (e.kind === 'reminder' && e.details) box.appendChild(notesNode(e.details));
      if (e.kind === 'reminder' && !isNew && !ro && e.item) box.appendChild(doneButton(e));
      if (e.kind === 'meeting' && !isStudent(e)) box.appendChild(personGroup(e, d));
      if (e.kind === 'meeting' || isGoogle(e)) box.appendChild(timeGroup(e, d, ro));
      else box.appendChild(whenGroup(e, d));
      // «Send it yourself»: the text of a message the base does not send itself, from the tap on its notification.
      const own = e.item && manual.get(e.item);
      if (own) box.appendChild(group('Send it yourself', [make('div', 'wc-cal-msg', own), copyButton('Copy', own)]));
      if (e.kind === 'meeting' && !isStudent(e)) box.appendChild(alertsGroup(e, d));
      if (e.details && e.kind !== 'reminder') box.appendChild(group('Details', [make('div', 'wc-cal-msg', e.details)]));
      // A reminder's «From» is the last row of its box (whenGroup, board B).
      const src = e.kind === 'reminder' ? null : sourceNode(e);
      if (src) box.appendChild(src);
      if (isGoogle(e)) {
        box.appendChild(make('div', 'wc-cal-note', 'A Google Calendar event: view only here.'));
        if (e.googleURL) {
          const b = M().button({ label: 'Open in Google Calendar', icon: mark('calendar', 16) });
          b.addEventListener('click', () => { try { global.open(e.googleURL, '_blank', 'noopener'); } catch (_) { /* the shell */ } });
          box.appendChild(b);
        }
      }
      if (isNew) {
        const add = M().button({ label: e.kind === 'meeting' ? 'Add meeting' : e.kind === 'alarm' ? 'Add alarm' : 'Add reminder', main: true });
        add.classList.add('wc-cal-wide-btn');
        add.addEventListener('click', () => create(add));
        box.appendChild(add);
      } else if (!ro && e.item && !card.cancelled) box.appendChild(deleteButton(e));
      // The entry of Lex stands in a band of the card's ground under the scroll (wc-calendar.css .wc-cal-lexband): it never
      // lies on a row (Gennady 18.12.2026, the microphone and the keyboard over the row Time).
      if (!isNew && typeof deps.ask === 'function') {
        const band = make('div', 'wc-cal-lexband');
        band.appendChild(lexEntry(e));
        box.appendChild(band);
        // The band takes the ground the card stands on (a tile, the panel on the right, the Mac's window): the first ground
        // up the tree that is not clear.
        requestAnimationFrame(() => {
          for (let n = band.parentElement; n; n = n.parentElement) {
            const c = getComputedStyle(n).backgroundColor;
            if (c && c !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(c)) { band.style.background = c; break; }
          }
        });
      }
      card.body.replaceChildren(box);
      card.body.scrollTop = top;
    }
    const group = (title, nodes) => { const g = S().settingsGroup(title, nodes); g.classList.add('wc-cal-group'); return g; };
    function copyButton(label, text) {
      const b = M().button({ label, icon: mark('copy', 16) });
      b.addEventListener('click', async () => {
        const ok = await navigator.clipboard.writeText(text).then(() => true, () => false);
        if (!ok) return;
        const w = b.querySelector('.lex-btn-words');
        if (w) { w.textContent = 'Copied'; setTimeout(() => { w.textContent = label; }, 1500); }
      });
      return b;
    }
    // «Done» — the main button of a reminder; «Mark as not done» after it (the board Rem).
    function doneButton(e) {
      // «Done» — the main button of the board Rem: white (`--fg`) with the words of the ground; «Mark as not done» — framed.
      const seen = isSeen(e);
      const b = make('button', `wc-cal-done${seen ? ' is-undo' : ''}`, seen ? 'Mark as not done' : 'Done');
      b.type = 'button';
      b.addEventListener('click', async () => {
        b.disabled = true;
        const body = seen ? { op: 'seen', item: e.item, undo: true, note: 'Геннадий в карточке напоминалки в Lex' }
          : { op: 'seen', item: e.item, note: 'Геннадий в карточке напоминалки в Lex' };
        try {
          await deps.call('', null, Object.assign(body, { lex: { command: S().newOpId() } }));
          if (seen && e.done && !e.seen) await deps.call('', null, { op: 'done', item: e.item, undo: true, note: body.note, lex: { command: S().newOpId() } });
          if (!seen) seenAhead.add(e.item); else seenAhead.delete(e.item);
          mates.tell('changed');
        } catch (err) { cardError(refusalWords(err)); b.disabled = false; return; }
        await read(true).catch((err) => { fault('not read again after a change', err); });
      });
      return b;
    }
    // A pill of a value (the boards Meet, Rem: «Tue, 15 Dec», «16:00»): the system's own picker of a day or an hour.
    function valuePill(words, type, value, onPick, label) {
      const b = make('label', 'wc-cal-val');
      b.appendChild(make('span', 'wc-cal-val-words', words));
      const input = make('input', 'wc-cal-val-input');
      input.type = type;
      input.value = value;
      input.setAttribute('aria-label', label);
      input.addEventListener('change', () => { if (input.value) onPick(input.value); });
      input.addEventListener('click', () => { try { input.showPicker(); } catch (_) { /* the field takes the keys */ } });
      b.appendChild(input);
      return b;
    }
    const dateValue = (t) => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
    const atTime = (day, value) => { const [h, m] = String(value).split(':').map(Number); return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h || 0, m || 0); };
    function row(cls, nodes) { const n = make('div', `lex-setting wc-cal-row${cls ? ` ${cls}` : ''}`); n.append(...nodes.filter(Boolean)); return n; }
    const rowIcon = (name) => { const s = make('span', 'wc-cal-row-icon'); if (name) s.appendChild(mark(name, 18)); return s; };
    const rowWords = (t, sub) => { const w = make('span', 'wc-cal-row-words'); w.appendChild(make('span', 'wc-cal-row-title', t)); if (sub) w.appendChild(make('span', 'wc-cal-row-sub', sub)); return w; };
    // Person (the board Meet): the card of the person — the letter, the name, who he is ›; under it a button for every
    // channel of his — Telegram, WhatsApp, Profi.ru, Call (his card of person-card by `person.chat_key`; without the key —
    // one button of the meeting's channel).
    function personGroup(e, d) {
      const p = d.person;
      if (!p) {
        if (!card.isNew) return make('span');
        const add = S().settingRow({ title: 'Person', go: { value: 'Add', onClick: () => openPeople() } });
        return group('Person', [S().settingsBlock([add])]);
      }
      const first = make('button', 'lex-setting wc-cal-row wc-cal-person');
      first.type = 'button';
      first.append(M().avatar(p.name, { size: 36 }), rowWords(p.name, p.line || (sendOf(e) ? `Client · ${sendOf(e)}` : null)));
      if (p.chatKey || card.isNew) first.appendChild(S().markSvg(['M9 6l6 6-6 6'], 16, 2));
      first.addEventListener('click', () => {
        if (card.isNew) { openPeople(); return; }
        if (p.chatKey && global.LexPerson && global.WcBus) global.LexPerson.open({ chatKey: p.chatKey, name: p.name, call: (body) => global.WcBus.call('WC_PERSON', { body }) });
      });
      const chips = make('div', 'lex-setting wc-cal-row wc-cal-chips');
      // The channels of his card (person-card by `chat_key`), asked once per person while the calendar lives: a card
      // drawn again (an alert opened, a field changed, a signal of the base) takes them from here, nothing asked.
      const known = p.chatKey ? personCards.get(p.chatKey) : null;
      const fromCard = (c) => {
        const list = (Array.isArray(c.open) ? c.open : []).map((o) => chip(o.label, o.channel, () => global.open(o.url, '_blank', 'noopener')));
        if (c.phone) {
          const tel = 'tel:' + String(c.phone).replace(/[^\d+]/g, '');
          list.push(chip('Call', null, () => { if (global.LexLinks && global.LexLinks.open) global.LexLinks.open(tel); else global.open(tel); }));
        }
        return list;
      };
      const ready = known && known.card ? fromCard(known.card) : [];
      if (ready.length) chips.append(...ready);
      else {
        const one = CHANNEL_NAMES[p.channel];
        if (one) chips.appendChild(chip(one === 'Профи.ру' ? 'Profi.ru' : one, null, e.origin && e.origin.channel === p.channel && e.origin.url ? () => global.open(e.origin.url, '_blank', 'noopener') : null));
      }
      if (p.chatKey && global.WcBus && !known) {
        const entry = { card: null };
        personCards.set(p.chatKey, entry);
        global.WcBus.call('WC_PERSON', { body: { op: 'card', chatKey: p.chatKey } }).then((r) => {
          const c = r && (r.card || r);
          if (!c || typeof c !== 'object') { personCards.delete(p.chatKey); return; }
          entry.card = c;
          const list = fromCard(c);
          if (list.length && chips.isConnected) chips.replaceChildren(...list);
        }).catch(() => personCards.delete(p.chatKey));
      }
      return group('Person', [S().settingsBlock([first, chips.childNodes.length || p.chatKey ? chips : null])]);
    }
    function chip(label, channel, onClick) {
      const b = make('button', 'wc-cal-chip');
      b.type = 'button';
      b.textContent = label;
      if (onClick) b.addEventListener('click', onClick); else b.setAttribute('aria-disabled', 'true');
      return b;
    }
    // Time and place (the board Meet): Starts — the day and the hour as pills; Ends; Repeat; the place with a small Join
    // and the copy of its link (no big Join: «нахрена такая огромная»).
    const REPEATS = [['never', 'Never'], ['day', 'Every day'], ['weekdays', 'Weekdays'], ['week', 'Every week']];
    function timeGroup(e, d, ro) {
      const rows = [];
      const day = (v) => { const t = fromKey(v); if (!t) return; const len = d.end - d.start; const s = new Date(t.getFullYear(), t.getMonth(), t.getDate(), d.start.getHours(), d.start.getMinutes()); const en = new Date(s.getTime() + len); change({ start: s, end: en }, { start: s.toISOString(), end: en.toISOString() }); };
      const startAt = (v) => { const len = d.end - d.start; const s = atTime(d.start, v); const en = new Date(s.getTime() + Math.max(15 * 60000, len)); change({ start: s, end: en }, { start: s.toISOString(), end: en.toISOString() }); };
      const endAt = (v) => { let en = atTime(d.start, v); if (en <= d.start) en = addDays(en, 1); change({ end: en }, { end: en.toISOString() }); };
      if (ro || e.allDay) rows.push(row('', [rowIcon('clock'), rowWords(e.allDay ? 'All day' : 'Starts'), make('span', 'wc-cal-val is-ro', e.allDay ? sheetDay(d.start, new Date()) : `${pillDay(d.start)} · ${hm(d.start)}`)]));
      else {
        rows.push(row('', [rowIcon('clock'), rowWords('Starts'), valuePill(pillDay(d.start), 'date', dateValue(d.start), day, 'The day'), valuePill(hm(d.start), 'time', hm(d.start), startAt, 'Starts at')]));
        rows.push(row('', [rowIcon(null), rowWords('Ends'), valuePill(hm(d.end), 'time', hm(d.end), endAt, 'Ends at')]));
        rows.push(repeatRow(d));
      }
      if (e.kind === 'meeting' || e.link) rows.push(placeRow(e, d, ro));
      return group('Time and place', [S().settingsBlock(rows)]);
    }
    function repeatRow(d) {
      const now = repeatWords(d.repeatDays, d.repeatUntil) || 'Never';
      const r = S().settingRow({ title: 'Repeat', menu: { value: now, onOpen: (anchor) => UI().menu(anchor, REPEATS.map(([id, label]) => ({ label, onSelect: () => {
        const days = id === 'day' ? [1, 2, 3, 4, 5, 6, 7] : id === 'weekdays' ? [1, 2, 3, 4, 5] : id === 'week' ? [wdOf(d.start) + 1] : [];
        change({ repeatDays: days, repeatUntil: null }, { repeat: days.length ? { days } : null });
      } }))) } });
      r.prepend(rowIcon('repeat'));
      r.classList.add('wc-cal-row');
      return r;
    }
    // Repeat of a reminder (board B): the value with › as the row «From» has it — one kind of «value ›» in the box; the press
    // opens the same choice as a meeting's Repeat.
    function repeatGoRow(d) {
      const b = make('button', 'lex-setting wc-cal-row wc-cal-rrow wc-cal-gorow');
      b.type = 'button';
      b.id = 'cal-repeat';
      const now = repeatWords(d.repeatDays, d.repeatUntil) || 'Never';
      b.append(rowIcon('repeat'), rowWords('Repeat'), make('span', 'wc-cal-row-value', now), S().markSvg(['M9 6l6 6-6 6'], 16, 2));
      b.setAttribute('aria-haspopup', 'menu');
      b.setAttribute('aria-label', `Repeat: ${now}`);
      b.addEventListener('click', () => UI().menu(b, REPEATS.map(([id, label]) => ({ label, onSelect: () => {
        const days = id === 'day' ? [1, 2, 3, 4, 5, 6, 7] : id === 'weekdays' ? [1, 2, 3, 4, 5] : id === 'week' ? [wdOf(d.start) + 1] : [];
        change({ repeatDays: days, repeatUntil: null }, { repeat: days.length ? { days } : null });
      } }))));
      return b;
    }
    // A row of a reminder whose value is picked (board B): the mark, the title and the value under it; the press on the
    // words opens the system's picker of a day or an hour (an invisible field over the words, as the pill had it). `type`
    // null — no value, nothing to pick (Time off). `row.pick()` opens the picker from another press (the switch of Date).
    function pickRow(icon, title, value, type, inputValue, onPick, label, id) {
      const r = row('wc-cal-rrow', [rowIcon(icon)]);
      const words = make(type ? 'label' : 'span', 'wc-cal-row-words wc-cal-pick');
      words.appendChild(make('span', 'wc-cal-row-title', title));
      if (value) words.appendChild(make('span', 'wc-cal-row-sub', value));
      r.pick = () => {};
      if (type) {
        words.id = id;
        const input = make('input', 'wc-cal-val-input');
        input.type = type;
        input.value = inputValue;
        input.setAttribute('aria-label', `${label}: ${value}`);
        input.addEventListener('change', () => { if (input.value) onPick(input.value); });
        r.pick = () => { try { input.showPicker(); } catch (_) { input.focus(); } };
        input.addEventListener('click', (ev) => { ev.preventDefault(); r.pick(); });
        words.appendChild(input);
      }
      r.appendChild(words);
      return r;
    }
    function placeRow(e, d, ro) {
      const place = d.place || 'unknown';
      const st = settings || {};
      const link = (card.isNew ? null : e.link) || (st.places && st.places[place]) || null;
      // A link of its own with no place named (Google, a meeting of before): the link says where.
      const own = !PLACE_NAMES[place] && !!link;
      const name = own ? shortLink(link).split('/')[0] : PLACE_NAMES[place] || (place === 'unknown' ? 'Place not agreed' : 'Place');
      const sub = own ? 'Own link' : place === 'unknown' ? 'Only the short message 5 minutes before' : link ? (e.link && e.place === 'link' ? shortLink(link) : 'Your link from settings') : 'No link in the base settings';
      const words = make(ro ? 'span' : 'button', 'wc-cal-row-words wc-cal-place');
      if (!ro) words.type = 'button';
      words.append(make('span', 'wc-cal-row-title', name), make('span', 'wc-cal-row-sub', sub));
      if (!ro) {
        words.setAttribute('aria-haspopup', 'menu');
        words.addEventListener('click', () => UI().menu(words, FORM_PLACES.filter((p) => p !== 'link').map((p) => ({ label: FORM_PLACE_NAMES[p], onSelect: () => change({ place: p }, { place: p }) }))));
      }
      const out = [rowIcon(place === 'link' ? 'link' : 'video'), words];
      if (link && /^https?:\/\//i.test(link)) {
        const join = make('button', 'wc-cal-join');
        join.type = 'button';
        join.textContent = 'Join';
        join.addEventListener('click', () => { try { global.open(link, '_blank', 'noopener'); } catch (_) { /* the shell */ } });
        const copy = S().iconButton('lex-section-icon wc-cal-copy', mark('copy', 18).outerHTML, 'Copy link', async () => {
          const ok = await navigator.clipboard.writeText(link).then(() => true, () => false);
          if (ok) UI().toast('Link copied');
        });
        out.push(join, copy);
      }
      return row('', out);
    }
    // When of a reminder (board B, as Apple Reminders; Gennady 18.12.2026: «есть выключатель, нет выключателя»): every row of
    // the box one kind — the mark 22, the words 16 and the value 13 under them, the switch or the value with › at the right.
    // Date — the day under the word and a switch always on (a reminder always has a day): a press on the row or on the switch
    // opens the system's month. Time — the hour under the word and its switch (off — for the day). «Ring even in silent
    // mode» — the same switch. Repeat and From — the value with ›. An alarm keeps its pills.
    function whenGroup(e, d) {
      const day = (v) => { const t = fromKey(v); if (!t) return; const s = new Date(t.getFullYear(), t.getMonth(), t.getDate(), d.start.getHours(), d.start.getMinutes()); change({ start: s }, { start: d.allDayReminder ? dateValue(s) : s.toISOString() }); };
      const at = (v) => { const s = atTime(d.start, v); change({ start: s }, { start: s.toISOString() }); };
      const rows = [];
      if (e.kind === 'reminder') {
        const date = pickRow('calendar', 'Date', pillDay(d.start), 'date', dateValue(d.start), day, 'The day', 'cal-date');
        // The switch of Date is always on and opens the month as the row does — no switch that jumps back.
        const fixed = S().toggle(true, () => {}, 'Date');
        fixed.classList.add('wc-cal-fixed-on');
        fixed.input.tabIndex = -1;
        fixed.input.setAttribute('aria-hidden', 'true');
        fixed.addEventListener('click', (ev) => { ev.preventDefault(); date.pick(); });
        date.appendChild(fixed);
        rows.push(date);
        // Time with its switch (board B, as the Time switch of Apple Reminders): off — for the day, the date alone (the
        // base's «ГГГГ-ММ-ДД», no ring); on — an hour again: today the next whole hour, another day 9:00 (the iPhone's
        // card the same, CalRemCard.hourFor).
        const time = pickRow('clock', 'Time', d.allDayReminder ? null : hm(d.start), d.allDayReminder ? null : 'time', hm(d.start), at, 'The time', 'cal-when');
        time.appendChild(S().toggle(!d.allDayReminder, (on) => {
          if (on === !d.allDayReminder) return;
          const now = new Date();
          const today = d.start.toDateString() === now.toDateString();
          const start = on ? new Date(d.start.getFullYear(), d.start.getMonth(), d.start.getDate(), today ? Math.min(now.getHours() + 1, 23) : 9, 0) : d.start;
          change({ allDayReminder: !on, start, loud: on ? d.loud : false }, on ? { all_day_reminder: false, start: start.toISOString() } : { all_day_reminder: true, start: dateValue(start) });
        }, 'Time'));
        rows.push(time);
        if (!d.allDayReminder) {
          const loud = row('wc-cal-rrow', [rowIcon('bell'), rowWords('Ring even in silent mode')]);
          loud.appendChild(S().toggle(!!d.loud, (on) => change({ loud: on }, { loud: on }), 'Ring even in silent mode'));
          rows.push(loud);
        }
      } else {
        rows.push(row('', [rowIcon('clock'), rowWords('Date'), valuePill(pillDay(d.start), 'date', dateValue(d.start), day, 'The day')]));
        if (!d.allDayReminder) {
          rows.push(row('', [rowIcon(null), rowWords('Time'), valuePill(hm(d.start), 'time', hm(d.start), at, 'The time')]));
          rows.push(repeatRow(d));
        }
      }
      // A reminder repeats as a meeting does (Apple Reminders: Repeat under the day and the time); an alarm has its own row.
      if (e.kind === 'reminder') rows.push(repeatGoRow(d));
      if (e.kind === 'reminder' && e.origin) { const f = fromRow(e.origin); if (f) rows.push(f); }
      // A reminder's box has no label and no line under it (board B); an alarm keeps «When».
      return e.kind === 'reminder' ? group('', [S().settingsBlock(rows)]) : group('When', [S().settingsBlock(rows)]);
    }
    // «From» of a reminder as one row of its box (board B): the channel's mark, «Telegram · Fri, 18 Dec», under it the words
    // it was set by in one line; a press — that chat at that message.
    function fromRow(o) {
      const place = o.kind === 'message' ? (CHANNEL_NAMES[o.channel] || 'A message') : o.kind === 'call' ? 'Call' : o.kind === 'chat' ? 'Your words to Lex' : 'Placed in Lex';
      const b = make('button', 'lex-setting wc-cal-row wc-cal-rrow wc-cal-gorow wc-cal-fromrow');
      b.type = 'button';
      const icon = make('span', 'wc-cal-row-icon');
      icon.appendChild((o.channel && M().channel(o.channel)) || M().sparkle(16));
      const words = rowWords(`${place}${o.at ? ` · ${dayPlain(o.at)}` : ''}`, o.quote ? `«${o.quote}»` : null);
      b.append(icon, words);
      if (o.url) {
        b.appendChild(S().markSvg(['M9 6l6 6-6 6'], 16, 2));
        b.addEventListener('click', () => { try { global.open(o.url, '_blank', 'noopener'); } catch (_) { /* the shell */ } });
      } else b.disabled = true;
      b.setAttribute('aria-label', `${originWords(o) || place}${o.quote ? `: «${o.quote}»` : ''}`);
      return b;
    }
    // The notes of a reminder (board B): 16 `--fg-soft`, two lines; «More» only when two lines cut them (measured), «Less».
    function notesNode(text) {
      const box = make('div', 'wc-cal-notes');
      const words = make('div', 'wc-cal-notes-words', text);
      box.appendChild(words);
      const more = make('button', 'wc-cal-notes-more', card.notesOpen ? 'Less' : 'More');
      more.type = 'button';
      more.hidden = true;
      if (card.notesOpen) box.classList.add('is-open');
      more.addEventListener('click', () => { card.notesOpen = !card.notesOpen; box.classList.toggle('is-open', card.notesOpen); more.textContent = card.notesOpen ? 'Less' : 'More'; });
      box.appendChild(more);
      requestAnimationFrame(() => { more.hidden = !card.notesOpen && words.scrollHeight <= words.clientHeight + 1; });
      return box;
    }
    // Alerts (the board Meet, the contract `alerts`): as many as he likes, «Add alert»; each — when, «Also to <name>»
    // (Nothing / Reminder / Link), the text that goes, its own «Ring even in silent mode», «Remove alert», «Done».
    function alertsGroup(e, d) {
      const list = cardAlerts();
      const name = d.person ? d.person.name.split(/\s+/)[0] : null;
      const ch = sendOf(e);
      const nodes = [];
      list.forEach((a, i) => {
        const open = card.open === i;
        const r = make('button', 'lex-setting wc-cal-row wc-cal-alert');
        r.type = 'button';
        const bell = rowIcon('bell');
        if (a.send !== 'none') bell.classList.add('is-attention');
        const sendWord = a.send === 'reminder' ? `You + reminder to ${name || 'the person'}` : a.send === 'link' ? `You + ${LINK_NAMES[a.link] || PLACE_NAMES[d.place] || 'the'} link to ${name || 'the person'}` : 'Only you';
        const stateWord = a.send === 'none' ? null : a.state === 'sent' ? `sent${a.at ? ` at ${hm(a.at)}` : ''}` : a.state === 'cancelled' ? 'cancelled' : a.state === 'skipped' ? 'skipped' : null;
        const sub = [sendWord, a.send !== 'none' && ch ? ch : null, a.loud ? 'rings on silent' : null, stateWord].filter(Boolean).join(' · ');
        const words = rowWords(alertWhen(a, d.start), sub);
        if (a.state === 'failed') words.appendChild(make('span', 'wc-cal-row-sub is-danger', `Not sent${a.whyNot ? `: ${whyNot(a.whyNot) === 'the base does not send' ? a.whyNot : whyNot(a.whyNot)}` : ''}`));
        r.append(bell, words, S().markSvg(open ? ['M6 9l6 6 6-6'] : ['M9 6l6 6-6 6'], 16, 2));
        r.setAttribute('aria-expanded', String(open));
        r.addEventListener('click', () => { card.open = open ? -1 : i; paintCard(); });
        nodes.push(r);
        // The countdown before it goes to the person, with «Don't send» (30.11.2026, kept).
        const s = a.action && a.state === 'queued' && a.at ? { at: a.at, state: a.state, action: a.action, reason: a.whyNot } : null;
        if (s) nodes.push(stepRow(e, 'Before it goes to the person', s, ch));
        if (open) nodes.push(alertEditor(e, d, a, i, name, ch));
      });
      if (!isGoogle(e)) {
        const add = make('button', 'lex-setting wc-cal-row wc-cal-add');
        add.type = 'button';
        add.append(rowIcon('plus'), rowWords('Add alert'));
        add.addEventListener('click', () => { list.push({ id: null, minutes: 30, send: 'none', link: null, loud: false }); card.open = list.length - 1; paintCard(); });
        nodes.push(add);
      }
      const out = [S().settingsBlock(nodes)];
      if (!alertsKnown() && list.filter((a) => a.id !== 'link').length > 1 && !card.isNew) out.push(S().settingsFoot('The base keeps one alert for now: the first one is written.'));
      return group('Alerts', out);
    }
    function alertEditor(e, d, a, i, name, ch) {
      const box = make('div', 'wc-cal-edit');
      const set = (patch) => { Object.assign(a, patch); paintCard(); };
      box.appendChild(make('span', 'wc-cal-edit-k', 'When'));
      const times = make('div', 'wc-cal-chips-row');
      for (const m of ALERT_TIMES) {
        const b = make('button', `wc-cal-chip${a.minutes === m ? ' is-on' : ''}`);
        b.type = 'button';
        b.textContent = ALERT_TIME_WORDS[m];
        b.addEventListener('click', () => set({ minutes: m }));
        times.appendChild(b);
      }
      const custom = make('label', `wc-cal-chip is-custom${ALERT_TIMES.includes(a.minutes) ? '' : ' is-on'}`);
      const ci = make('input', 'wc-cal-custom');
      ci.type = 'number';
      ci.min = '1';
      ci.max = '10080';
      ci.placeholder = 'Custom…';
      ci.setAttribute('aria-label', 'Minutes before');
      if (!ALERT_TIMES.includes(a.minutes)) ci.value = String(a.minutes);
      ci.addEventListener('change', () => { const m = Math.round(Number(ci.value)); if (m > 0) set({ minutes: m }); });
      custom.append(ci, make('span', 'wc-cal-custom-unit', 'min'));
      times.appendChild(custom);
      box.appendChild(times);
      if (d.person) {
        box.appendChild(make('span', 'wc-cal-edit-k', `Also to ${name}`));
        const seg = make('div', 'wc-cal-seg');
        for (const [k, label] of [['none', 'Nothing'], ['reminder', 'Reminder'], ['link', 'Link']]) {
          const b = make('button', a.send === k ? 'is-on' : '');
          b.type = 'button';
          b.textContent = label;
          b.addEventListener('click', () => set({ send: k, link: k === 'link' ? (a.link || null) : null }));
          seg.appendChild(b);
        }
        box.appendChild(seg);
        if (a.send === 'link') {
          const links = make('div', 'wc-cal-chips-row');
          for (const [k, label] of [[null, PLACE_NAMES[d.place] ? `${PLACE_NAMES[d.place]} (the meeting's)` : "The meeting's place"], ['zoom', 'Zoom'], ['telemost', 'Телемост'], ['own', 'Other link…']]) {
            if (k && k === d.place) continue;
            const b = make('button', `wc-cal-chip${a.link === k ? ' is-on' : ''}`);
            b.type = 'button';
            b.textContent = label;
            b.addEventListener('click', () => set({ link: k }));
            links.appendChild(b);
          }
          box.appendChild(links);
        }
        if (a.send !== 'none') {
          box.appendChild(make('div', 'wc-cal-msg', a.text || (a.send === 'link' ? `${name}, the link to the call at ${hm(d.start)} goes here.` : `${name}, a reminder of the meeting at ${hm(d.start)}.`)));
          box.appendChild(make('div', 'wc-cal-hint', `Goes to ${ch || 'the person'}. 5 minutes before, Lex asks you: Send or Don't send. That question is your alert.`));
        }
      }
      const loud = S().settingRow({ title: 'Ring even in silent mode', toggle: { on: !!a.loud, onChange: (on) => { a.loud = on; } } });
      loud.classList.add('wc-cal-edit-loud');
      box.appendChild(loud);
      const foot = make('div', 'wc-cal-edit-foot');
      const rm = make('button', 'wc-cal-chip is-danger');
      rm.type = 'button';
      rm.textContent = 'Remove alert';
      rm.addEventListener('click', () => { cardAlerts().splice(i, 1); card.open = -1; saveAlerts(); });
      const done = make('button', 'wc-cal-chip is-main');
      done.type = 'button';
      done.textContent = 'Done';
      done.addEventListener('click', () => { card.open = -1; saveAlerts(); });
      foot.append(rm, done);
      box.appendChild(foot);
      return box;
    }
    // One step of a message to the person that waits in the queue: it counts down, with «Don't send» under it.
    function stepRow(e, name, s, ch) {
      const n = make('div', 'lex-setting wc-cal-row wc-cal-step');
      const words = make('span', 'wc-cal-row-sub');
      n.append(rowIcon('clock'), words);
      const stop = make('button', 'wc-cal-chip is-danger wc-cal-unsend');
      stop.type = 'button';
      stop.textContent = 'Don\'t send';
      stop.addEventListener('click', () => unsend(e, s.action));
      n.appendChild(stop);
      n.__lexTick = () => {
        const now = new Date();
        const left = leftWords(s.at, now);
        words.textContent = `${name}: ${left ? `goes in ${left}` : 'goes now'}${ch ? ` · ${ch}` : ''}${refusals.get(s.action) ? ` — ${refusals.get(s.action)}` : ''}`;
        stop.hidden = now >= s.at;
        stop.disabled = unsending === s.action;
      };
      n.__lexTick();
      return n;
    }
    let unsending = null;
    const refusals = new Map();
    async function unsend(e, action) {
      if (unsending) return;
      unsending = action;
      refusals.delete(action);
      try {
        const r = await deps.call('/unsend', null, { action, item: e.item || undefined });
        if (!r || r.state !== 'cancelled') refusals.set(action, (r && r.text) || 'It was not cancelled. Try again.');
      } catch (err) {
        refusals.set(action, refusalWords(err));
      }
      unsending = null;
      await read(true).catch((err) => { fault('not read again after a change', err); });
    }
    let cardClock = null;
    function tickCard() {
      if (cardClock) return;
      cardClock = setInterval(() => {
        if (!card || !card.body.isConnected) { clearInterval(cardClock); cardClock = null; return; }
        for (const n of card.body.querySelectorAll('.wc-cal-step')) if (n.__lexTick) n.__lexTick();
      }, 1000);
    }
    // Where it came from: «Lex added it from Telegram · чт, 10 декабря ›» opens the quote and the button of the channel.
    function sourceNode(e) {
      const o = e.origin;
      if (!o) return null;
      const words = originWords(o);
      if (!words) return null;
      if (!card.src) {
        const b = make('button', 'wc-cal-src');
        b.type = 'button';
        const via = o.kind === 'message' ? `Lex added it from ${CHANNEL_NAMES[o.channel] || 'a chat'}` : o.kind === 'call' ? 'Lex added it from a call' : 'You asked in a chat';
        b.append(M().sparkle(12), make('span', 'wc-cal-src-words', `${via}${o.at ? ` · ${dayPlain(o.at)}` : ''}`), S().markSvg(['M9 6l6 6-6 6'], 16, 2));
        b.addEventListener('click', () => { card.src = true; paintCard(); });
        return b;
      }
      const nodes = [make('div', 'wc-cal-hint', words)];
      if (o.quote) nodes.push(make('div', 'wc-cal-quote', `«${o.quote}»`));
      if (o.url) {
        const b = M().button({ label: CHANNEL_NAMES[o.channel] || 'Open the chat', icon: (o.channel && M().channel(o.channel)) || mark('open', 16) });
        b.addEventListener('click', () => { try { global.open(o.url, '_blank', 'noopener'); } catch (_) { /* the shell */ } });
        nodes.push(b);
      }
      const block = make('div', 'wc-cal-from');
      block.append(...nodes);
      return group('From', [block]);
    }
    const DELETE = { meeting: ['Delete meeting', 'Delete the meeting?'], reminder: ['Delete reminder', 'Delete the reminder?'], alarm: ['Delete alarm', 'Delete the alarm?'] };
    function deleteButton(e) {
      const [word, ask] = DELETE[e.kind] || DELETE.meeting;
      const del = make('button', 'wc-cal-delete');
      del.type = 'button';
      del.textContent = word;
      del.addEventListener('click', async () => {
        if (e.repeatDays.length && e.occurrence && e.occurrence !== 'once') {
          UI().menu(del, [{ head: ask }, { label: 'Only this day', danger: true, onSelect: () => remove(e, e.occurrence) }, { label: 'All days', danger: true, onSelect: () => remove(e, null) }]);
          return;
        }
        const yes = await UI().confirm(ask, e.kind === 'meeting' ? 'Unsent messages to the person will be cancelled.' : '', { okText: 'Delete', cancelText: 'Cancel', danger: true });
        if (yes) remove(e, null);
      });
      return del;
    }
    async function remove(e, occurrence) {
      const body = { op: 'delete', item: e.item, lex: { command: S().newOpId() } };
      if (occurrence && occurrence !== 'once') body.occurrence = occurrence;
      try {
        await deps.call('', null, body);
        mates.tell('changed');
      } catch (err) { cardError(refusalWords(err)); return; }
      if (frame.screen === 'card') frame.pop();
      await read(true).catch((err) => { fault('not read again after a change', err); });
    }
    // «Add»: a new record of the base by the contract's names (CalDraft.fields); the same press again is the same command.
    async function create(button) {
      const { e, draft: d } = card;
      const title = d.title.trim();
      if (e.kind !== 'meeting' && !title) { cardError('Write the text of the reminder.'); return; }
      if (e.kind === 'meeting' && d.end <= d.start) { cardError('The end is before the start.'); return; }
      const f = { op: 'create', lex: { command: d.command }, kind: e.kind, title, start: d.start.toISOString(), repeat: d.repeatDays.length ? { days: d.repeatDays.slice().sort() } : null };
      if (e.kind === 'meeting') {
        f.end = d.end.toISOString();
        f.person = d.person ? d.person.id : null;
        f.place = d.place || null;
        const list = cardAlerts();
        if (list.length && alertsKnown()) f.alerts = list.map((a) => ({ minutes: a.minutes, send: a.send, link: a.send === 'link' ? a.link : null, loud: !!a.loud }));
        else if (list.length) { const a = list[0]; f.remind_minutes = a.minutes; f.loud = !!a.loud; if (d.person) f.notify_person = list.some((x) => x.send !== 'none'); }
      }
      if (e.kind === 'reminder') {
        f.loud = !!d.loud;
        // For the day (the contract of 15.12.2026): the date alone, no ring.
        if (d.allDayReminder) { f.all_day_reminder = true; f.start = dateValue(d.start); f.loud = false; }
      }
      button.disabled = true;
      try {
        await deps.call('', null, f);
        mates.tell('changed');
      } catch (err) { cardError(refusalWords(err)); button.disabled = false; return; }
      selected = dayStart(d.start);
      if (frame.screen === 'card') frame.pop();
      await read(true).catch((err) => { fault('not read again after a change', err); });
    }
    // People of the base for a new meeting: the list in the same tile, a pick comes back to the card.
    function openPeople() {
      const body = frame.push({ id: 'people', title: 'Person' });
      body.classList.add('wc-cal-body');
      const search = make('input', 'wc-cal-search');
      search.type = 'search';
      search.placeholder = 'Search';
      search.setAttribute('aria-label', 'Search');
      const list = make('div', 'lex-section-list wc-cal-people');
      const back = (p) => { if (p !== undefined && card) { card.draft.person = p; } frame.pop(); paintCard(); };
      let asked = 0;
      async function find() {
        const mine = ++asked;
        let people = [];
        try {
          const r = await deps.call('/people', { q: search.value.trim(), limit: '12' });
          people = Array.isArray(r && r.people) ? r.people.map(personOf).filter(Boolean) : [];
        } catch (_) { people = []; }
        if (mine !== asked) return;
        const rowsOut = [S().row({ id: 'none', title: 'No person', onClick: () => back(null) })];
        for (const p of people) {
          const marks = [p.personal ? 'personal' : null, !p.hasChat ? 'no chat' : null].filter(Boolean).join(' · ');
          rowsOut.push(S().row({ id: p.id, title: p.name, sub: [p.line, marks].filter(Boolean).join(' · ') || null, onClick: () => back(p) }));
        }
        list.replaceChildren(...rowsOut);
      }
      let timer = null;
      search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(find, 250); });
      body.append(search, list);
      find();
      search.focus();
    }

    // ── the size of the tile: the month over the whole of a wide one ──
    let lastW = 0;
    let lastH = 0;
    const ro = new ResizeObserver(() => {
      const w = frame.el.clientWidth;
      const h = frame.el.clientHeight;
      if (!w || !h || (w === lastW && h === lastH)) return;
      lastW = w;
      lastH = h;
      wideMonth = w >= WIDE_MONTH;
      if (frame.isShown()) paint();
    });
    ro.observe(frame.el);
    // The body is nothing under the leaf of the pill: a block that took another size meanwhile lays its years out as the leaf
    // goes (they stood in the grid of the old size).
    const roYears = new ResizeObserver(() => { if (view === 'year' && years && home.clientWidth && frame.isShown()) paintYear(new Date()); });
    roYears.observe(home);
    // «Now» moves by itself while the section is on the screen (the day's scale has its own minute; the rest at the minute).
    let clock = null;
    const tick = () => { if (frame.isShown() && frame.screen === 'home') paint(); };

    return {
      el: frame.el,
      stopOpening: frame.stopOpening,
      async show(opts) {
        if (!(opts && opts.back)) frame.reset();
        frame.enter();
        if (!clock) clock = setInterval(tick, 60000);
        paint();
        const lex = pendingReveal;
        pendingReveal = null;
        if (lex) await revealNow(lex);
        else {
          try { await read(true); } catch (e) { console.warn('[calendar] show:', e && e.message); }
        }
        if (frame.isShown()) frame.watch();
      },
      async warm() { if (!frame.isShown()) await read(false); },
      hide() {
        frame.unwatch();
        if (clock) { clearInterval(clock); clock = null; }
        if (deps.head && headSaid) { headSaid = null; deps.head(null); }
      },
      destroy() {
        this.hide();
        mates.leave();
        ro.disconnect();
        roYears.disconnect();
        frame.destroy();
      },
      // «New event» from a tile's menu (wc-app.js): a new meeting on the chosen day, in the same tile.
      add() { openNew('meeting'); },
      // The items of «+» in the menu ⋯ of a block (18.12.2026): a narrow block has no room for «+» in its head.
      menu() {
        return [
          { label: 'New meeting', svg: mark('calendar', 18), onSelect: () => openNew('meeting') },
          { label: 'New reminder', svg: mark('bell', 18), onSelect: () => openNew('reminder') },
          { label: 'New alarm', svg: mark('clock', 18), onSelect: () => openNew('alarm') },
        ];
      },
      // What this calendar shows for the field over it (В7.166): the open card, else the day; null — neither on the screen.
      screen() {
        const c = cardScreen();
        if (c) return c;
        return frame.isShown() && frame.screen === 'home' && view === 'day' ? screenOfDay(selected, data ? data.events : []) : null;
      },
      // A tile of before (2026-12-09…15) pulled out of the switcher of the old calendar (`at`: 'calendar' | 'reminders'):
      // the switcher is gone — the tile is the calendar on its day, the reminders of the day under its meetings.
      fix() {},
      // The view picked (the place of a tile after a reload); the day is always today's.
      where: () => (view === 'day' ? null : { view }),
      restore(w) {
        // «3 days» and the lists of before are no more: their tile opens on the day.
        view = w && VIEWS.includes(w.view) ? w.view : 'day';
        changed();
      },
      // A notification of the calendar: its day, the record open on it. Said before the section is on the screen (the page
      // enters the section with it), it waits for show().
      reveal(lex) {
        if (!frame.isShown()) { pendingReveal = lex || {}; return Promise.resolve(); }
        return revealNow(lex || {});
      },
    };

    // A notification of the calendar (push-decide.ts: lex.item, lex.occurrence, lex.start, lex.manual, lex.text): its
    // day, and the record open on it in the same tile. A record far from the window, or one the base has just cancelled,
    // is read whole.
    // `view: 'year'` — a press on the months of the Mac's widget: the year, on this one.
    async function revealNow(lex) {
      if (lex && lex.view === 'year') {
        const onYear = view === 'year' && !!years;
        selected = dayStart(new Date());
        view = 'year';
        frame.reset();
        paint();
        if (onYear) requestAnimationFrame(() => requestAnimationFrame(() => goYear(selected.getFullYear())));
        return;
      }
      const item = lex && lex.item != null ? String(lex.item) : '';
      const at = lex && Number.isFinite(Number(lex.start)) && lex.start != null ? new Date(Number(lex.start)) : null;
      if (at) selected = dayStart(at);
      view = 'day';
      frame.reset();
      if (item && lex.manual === true && typeof lex.text === 'string' && lex.text.trim()) manual.set(item, lex.text.trim());
      paint();
      await read(true).catch((e) => console.warn('[calendar] reveal:', e && e.message));
      if (!item) return;
      const occ = lex.occurrence != null ? String(lex.occurrence) : null;
      const all = (data && data.events) || [];
      const onDay = all.filter((e) => e.item === item && sameDay(e.start, selected));
      const e = onDay.find((x) => !occ || x.occurrence === occ) || onDay[0] || all.find((x) => x.item === item);
      if (e) {
        if (!sameDay(e.start, selected)) { selected = dayStart(e.start); paint(); }
        openEvent(e);
        return;
      }
      // Not in the window read: the record alone (GET /calendar/item), or the word that it is gone.
      try {
        const r = await deps.call('/item', { id: item });
        const one = r && r.item ? eventOf(r.item) : null;
        if (one) { selected = dayStart(one.start); paint(); openEvent(one, { cancelled: !!(r && r.cancelled) }); }
      } catch (err) {
        console.warn('[calendar] item:', err && err.message);
      }
    }
  }

  // What the calendar's widget of the Mac shows of an answer of the server, as one word: the meetings and the events of
  // Google on their hours. The reminders, the alarms and what lasts all day are not on it (CalendarWidgetBody.shown), so two
  // answers of one word are one picture.
  const widgetWord = (answer) => JSON.stringify(((answer && answer.events) || []).map(eventOf)
    .filter((e) => e && !e.allDay && e.kind !== 'reminder' && e.kind !== 'alarm')
    .map((e) => [e.id, e.start.getTime(), e.end ? e.end.getTime() : 0, e.title, e.person ? e.person.name : '', e.about, e.deal, e.place])
    .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)));

  global.WcCalendar = {
    widgetWord,
    // msOf — the one reading of a time of the calendar ({at, ms}, an ISO string or a number) for every tile of the board.
    msOf, createSection, screenOf, screenOfDay,
    // The card open last in any calendar of the window, while it stands (the field over it attaches it), else null.
    screenOpen: () => (lastCard ? lastCard() : null),
    eventCard, allDayLine, hoursGrid, hoursScale, dayButton, monthGrid, widget, eventOf, headline, dayWords, dayTitle, spanWords,
    repeatWords, stepWords, sentWord, placesOf,
  };
})(typeof window !== 'undefined' ? window : globalThis);
