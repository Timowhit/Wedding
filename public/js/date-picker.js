/**
 * Date and time pickers in the app's own style (CLD-067). The native <input type="date"> and
 * <input type="time"> stay the real form fields: same name, value format (YYYY-MM-DD, HH:MM),
 * min, max, required and server-side validation. This file only adds, on top of them:
 * - a calendar or clock button inside each field that opens a picker drawn with the theme's
 *   tokens (a dialog: arrow keys, Page Up and Page Down, Home and End, Enter, Escape); Alt+Down
 *   in the field opens it too, in place of the browser's own picker
 * - on touch screens, a tap anywhere in the field opens that picker, never the phone's keyboard
 *   or the text of one part of the date
 * - with a mouse, a click that enters the field puts the caret on its first part, so typing
 *   always starts at the beginning; once inside, a click picks the part to correct
 * Without JavaScript, or on a page without the picker strings (data-picker-text on <body>),
 * the browser's own picker is used. Pure helpers are exposed as window.FPDatePicker for
 * tests/unit/date-picker.test.js.
 */
(function () {
    'use strict';

    const WEEK_STARTS_MONDAY = ['es', 'fr']; // en (US) and pt (Brazil) start on Sunday
    const TWELVE_HOUR_LANGUAGES = ['en'];
    const GRID_DAYS = 42; // six weeks, so the calendar keeps its height from month to month
    const DAYS_PER_WEEK = 7;
    const MONTHS_PER_YEAR = 12;
    const HOURS_PER_HALF_DAY = 12;
    const HOURS_PER_DAY = 24;
    const MINUTES_PER_HOUR = 60;
    const SECONDS_PER_MINUTE = 60;
    const DEFAULT_MINUTE_STEP = 5;

    const pad = function (number, size) {
        return String(number).padStart(size || 2, '0');
    };

    /**
     * A UTC date for a calendar day. setUTCFullYear keeps years below 100 as written.
     * @param {number} year
     * @param {number} month - 1 to 12; may overflow, as Date does.
     * @param {number} day
     * @returns {Date}
     */
    const utcDate = function (year, month, day) {
        const date = new Date(0);
        date.setUTCFullYear(year, month - 1, day);
        return date;
    };

    /**
     * @param {Date} date
     * @returns {string} YYYY-MM-DD
     */
    const isoOf = function (date) {
        return pad(date.getUTCFullYear(), 4) + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate());
    };

    /**
     * Reads a date input's value.
     * @param {string} value
     * @returns {{year: number, month: number, day: number}|null} Null unless a real day as YYYY-MM-DD.
     */
    const parseDate = function (value) {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
        if (!match) return null;
        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        const date = utcDate(year, month, day);
        if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
        return { year: year, month: month, day: day };
    };

    /**
     * @param {string} iso - YYYY-MM-DD.
     * @param {number} days
     * @returns {string} The day that many days later (or earlier).
     */
    const addDays = function (iso, days) {
        const date = parseDate(iso);
        return isoOf(utcDate(date.year, date.month, date.day + days));
    };

    /**
     * The same day a number of months later, or the month's last day when it is shorter
     * (31 January plus one month is 28 or 29 February).
     * @param {string} iso
     * @param {number} months
     * @returns {string}
     */
    const addMonths = function (iso, months) {
        const date = parseDate(iso);
        const first = utcDate(date.year, date.month + months, 1);
        const lastDay = utcDate(first.getUTCFullYear(), first.getUTCMonth() + 2, 0).getUTCDate();
        return isoOf(utcDate(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(date.day, lastDay)));
    };

    /**
     * @param {string} lang
     * @returns {number} 0 when weeks start on Sunday, 1 on Monday.
     */
    const weekStart = function (lang) {
        return WEEK_STARTS_MONDAY.indexOf(String(lang || '').slice(0, 2)) === -1 ? 0 : 1;
    };

    /**
     * @param {string} lang
     * @returns {boolean} True when the language writes times with AM and PM.
     */
    const usesTwelveHours = function (lang) {
        return TWELVE_HOUR_LANGUAGES.indexOf(String(lang || '').slice(0, 2)) !== -1;
    };

    /**
     * The six weeks shown for a month, starting on the language's first day of the week.
     * @param {number} year
     * @param {number} month - 1 to 12.
     * @param {number} firstDay - 0 (Sunday) or 1 (Monday).
     * @returns {Array<{iso: string, day: number, inMonth: boolean}>}
     */
    const monthGrid = function (year, month, firstDay) {
        const first = utcDate(year, month, 1);
        const offset = (first.getUTCDay() - firstDay + DAYS_PER_WEEK) % DAYS_PER_WEEK;
        const days = [];
        for (let index = 0; index < GRID_DAYS; index += 1) {
            const date = utcDate(year, month, 1 - offset + index);
            days.push({ iso: isoOf(date), day: date.getUTCDate(), inMonth: date.getUTCMonth() === month - 1 });
        }
        return days;
    };

    /**
     * Whether a day is allowed by the input's min and max (both optional, YYYY-MM-DD).
     * @param {string} iso
     * @param {string} [min]
     * @param {string} [max]
     * @returns {boolean}
     */
    const isAllowed = function (iso, min, max) {
        return !(parseDate(min) && iso < min) && !(parseDate(max) && iso > max);
    };

    /**
     * Brings a day inside min and max.
     * @param {string} iso
     * @param {string} [min]
     * @param {string} [max]
     * @returns {string}
     */
    const clampDate = function (iso, min, max) {
        if (parseDate(min) && iso < min) return min;
        if (parseDate(max) && iso > max) return max;
        return iso;
    };

    /**
     * Reads a time input's value (seconds, if any, are ignored).
     * @param {string} value - HH:MM or HH:MM:SS.
     * @returns {{hour: number, minute: number}|null}
     */
    const parseTime = function (value) {
        const match = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(String(value || ''));
        if (!match) return null;
        const hour = Number(match[1]);
        const minute = Number(match[2]);
        if (hour >= HOURS_PER_DAY || minute >= MINUTES_PER_HOUR) return null;
        return { hour: hour, minute: minute };
    };

    /**
     * @param {number} hour - 0 to 23.
     * @param {number} minute
     * @returns {string} HH:MM, the format a time input takes.
     */
    const formatTime = function (hour, minute) {
        return pad(hour) + ':' + pad(minute);
    };

    /**
     * The minutes offered: every five, or the input's own step when it is a larger whole number
     * of minutes, plus the current minute when it is between two of them (so 10:42 stays 10:42).
     * @param {string|number} [step] - The input's step attribute, in seconds.
     * @param {number|null} [current]
     * @returns {number[]}
     */
    const minuteChoices = function (step, current) {
        const stepMinutes = Number(step) / SECONDS_PER_MINUTE;
        const every =
            Number.isInteger(stepMinutes) && stepMinutes > DEFAULT_MINUTE_STEP && stepMinutes < MINUTES_PER_HOUR
                ? stepMinutes
                : DEFAULT_MINUTE_STEP;
        const minutes = [];
        for (let minute = 0; minute < MINUTES_PER_HOUR; minute += every) minutes.push(minute);
        if (typeof current === 'number' && minutes.indexOf(current) === -1) {
            minutes.push(current);
            minutes.sort(function (a, b) {
                return a - b;
            });
        }
        return minutes;
    };

    /**
     * The hours offered, as shown and as stored: 12, 1 … 11 for twelve-hour languages (the
     * period, AM or PM, is chosen separately), 00 … 23 otherwise.
     * @param {boolean} twelveHours
     * @returns {Array<{value: number, label: string}>}
     */
    const hourChoices = function (twelveHours) {
        const hours = [];
        const count = twelveHours ? HOURS_PER_HALF_DAY : HOURS_PER_DAY;
        for (let hour = 0; hour < count; hour += 1) {
            hours.push({
                value: hour,
                label: twelveHours ? String(hour === 0 ? HOURS_PER_HALF_DAY : hour) : pad(hour)
            });
        }
        return hours;
    };

    /**
     * Combines a twelve-hour clock reading with its period.
     * @param {number} hourOfHalf - 0 (for 12) to 11.
     * @param {boolean} afternoon - True for PM.
     * @returns {number} 0 to 23.
     */
    const toDayHour = function (hourOfHalf, afternoon) {
        return (hourOfHalf % HOURS_PER_HALF_DAY) + (afternoon ? HOURS_PER_HALF_DAY : 0);
    };

    /**
     * The time after one choice in the picker's columns. A minute or period chosen before any
     * hour starts from midnight (12 AM in twelve-hour languages, 00 otherwise), so the same
     * clicks give the same time in every language; an hour keeps the period already chosen.
     * @param {{hour: number|null, minute: number|null}} current - hour 0 to 23.
     * @param {{hour?: number, minute?: number, afternoon?: boolean}} pick - hour as the column's
     *        value: 0 (for 12) to 11 in twelve-hour mode, 0 to 23 otherwise.
     * @param {boolean} twelveHours
     * @returns {{hour: number, minute: number}}
     */
    const pickTime = function (current, pick, twelveHours) {
        let hour = current.hour;
        let minute = current.minute;
        if (typeof pick.hour === 'number')
            hour = twelveHours ? toDayHour(pick.hour, hour !== null && hour >= HOURS_PER_HALF_DAY) : pick.hour;
        if (typeof pick.minute === 'number') minute = pick.minute;
        if (typeof pick.afternoon === 'boolean') hour = toDayHour(hour === null ? 0 : hour, pick.afternoon);
        return { hour: hour === null ? 0 : hour, minute: minute === null ? 0 : minute };
    };

    /**
     * @param {string} lang
     * @param {number} year
     * @param {number} month - 1 to 12.
     * @returns {string} The month and year as the language writes them ("December 2026").
     */
    const monthTitle = function (lang, year, month) {
        return new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
            utcDate(year, month, 1)
        );
    };

    /**
     * Weekday names in calendar order, short (for the column headings) and long (for screen readers).
     * @param {string} lang
     * @param {number} firstDay
     * @returns {Array<{short: string, long: string}>}
     */
    const weekdayNames = function (lang, firstDay) {
        const short = new Intl.DateTimeFormat(lang, { weekday: 'short', timeZone: 'UTC' });
        const long = new Intl.DateTimeFormat(lang, { weekday: 'long', timeZone: 'UTC' });
        const names = [];
        // 2023-01-01 was a Sunday.
        for (let index = 0; index < DAYS_PER_WEEK; index += 1) {
            const date = utcDate(2023, 1, 1 + firstDay + index);
            names.push({ short: short.format(date), long: long.format(date) });
        }
        return names;
    };

    /**
     * @param {string} lang
     * @param {string} iso
     * @returns {string} The full day for screen readers ("Monday, December 7, 2026").
     */
    const dayLabel = function (lang, iso) {
        const date = parseDate(iso);
        return new Intl.DateTimeFormat(lang, { dateStyle: 'full', timeZone: 'UTC' }).format(
            utcDate(date.year, date.month, date.day)
        );
    };

    /**
     * The words for AM and PM in a language.
     * @param {string} lang
     * @returns {string[]}
     */
    const periodNames = function (lang) {
        const format = new Intl.DateTimeFormat(lang, { hour: 'numeric', hour12: true, timeZone: 'UTC' });
        return [0, HOURS_PER_HALF_DAY].map(function (hour) {
            const part = format.formatToParts(new Date(Date.UTC(2023, 0, 1, hour))).find(function (piece) {
                return piece.type === 'dayPeriod';
            });
            return part ? part.value : hour === 0 ? 'AM' : 'PM';
        });
    };

    /**
     * Today on this device, YYYY-MM-DD, as the browser's own picker shows it.
     * @param {Date} [now]
     * @returns {string}
     */
    const localToday = function (now) {
        const date = now || new Date();
        return pad(date.getFullYear(), 4) + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
    };

    /**
     * When a press outside the open picker closes it. On a phone the sheet's dimmed backdrop
     * covers the page. Closed at pointerdown, the backdrop was gone before the tap's click, which
     * then landed on what lay beneath: often the field itself, now editable again, so iPhone
     * opened its own picker over ours (CLD-083). The backdrop therefore closes on its own click.
     * Without a backdrop (larger screens) a press elsewhere closes the picker at once and goes on
     * to what was pressed.
     * @param {{ inPanel: boolean, onToggle: boolean, onBackdrop: boolean }} where - what was pressed
     * @returns {string} 'pointerdown', 'click' (the backdrop's own) or '' (the press stays inside)
     */
    const dismissOn = function (where) {
        if (where.inPanel || where.onToggle) return '';
        return where.onBackdrop ? 'click' : 'pointerdown';
    };

    window.FPDatePicker = {
        parseDate: parseDate,
        addDays: addDays,
        addMonths: addMonths,
        weekStart: weekStart,
        usesTwelveHours: usesTwelveHours,
        monthGrid: monthGrid,
        isAllowed: isAllowed,
        clampDate: clampDate,
        parseTime: parseTime,
        formatTime: formatTime,
        minuteChoices: minuteChoices,
        hourChoices: hourChoices,
        toDayHour: toDayHour,
        pickTime: pickTime,
        monthTitle: monthTitle,
        weekdayNames: weekdayNames,
        dayLabel: dayLabel,
        periodNames: periodNames,
        localToday: localToday,
        dismissOn: dismissOn
    };

    if (typeof document === 'undefined' || !document.body) return;

    let text = null;
    try {
        text = JSON.parse(document.body.getAttribute('data-picker-text') || 'null');
    } catch {
        text = null;
    }
    if (!text) return;

    const lang = document.documentElement.lang || 'en';
    const SVG = 'http://www.w3.org/2000/svg';
    const ICONS = {
        date: [
            'M7 3v3',
            'M17 3v3',
            'M4 9h16',
            'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z'
        ],
        time: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z', 'M12 7v5l3 2'],
        previous: ['M15 6l-6 6l6 6'],
        next: ['M9 6l6 6l-6 6']
    };
    const sheet = window.matchMedia('(max-width: 40rem)');
    const MARGIN = 8; // px between the picker and the window's edge or the field
    let lastPointer = 'mouse';
    let current = null; // the open picker: { input, toggle, panel, backdrop, returnTo, ... }

    const icon = function (name) {
        const svg = document.createElementNS(SVG, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        ICONS[name].forEach(function (d) {
            const path = document.createElementNS(SVG, 'path');
            path.setAttribute('d', d);
            svg.appendChild(path);
        });
        return svg;
    };

    const element = function (tag, className, content) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (content !== undefined) node.textContent = content;
        return node;
    };

    const button = function (className, content) {
        const node = element('button', className, content);
        node.type = 'button';
        return node;
    };

    /** The field's visible label, without "(optional)" and similar notes. */
    const fieldName = function (input) {
        const label = input.labels && input.labels[0];
        if (!label) return input.getAttribute('aria-label') || input.name;
        const copy = label.cloneNode(true);
        copy.querySelectorAll('.optional').forEach(function (note) {
            note.remove();
        });
        return copy.textContent.replace(/\s+/g, ' ').trim() || input.name;
    };

    const fill = function (template, field) {
        return String(template).replace('{field}', field);
    };

    const markEmpty = function (input) {
        input.classList.toggle('picker__input--empty', !input.value);
    };

    const setValue = function (input, value) {
        if (input.value === value) return;
        input.value = value;
        markEmpty(input);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const place = function () {
        if (!current) return;
        const panel = current.panel;
        if (sheet.matches) {
            panel.style.removeProperty('top');
            panel.style.removeProperty('left');
            return;
        }
        // The panel lives at the end of <body>, so no scrolling card can clip it.
        const GAP = 4;
        const rect = current.input.closest('.picker').getBoundingClientRect();
        const width = panel.offsetWidth;
        const height = panel.offsetHeight;
        let top = rect.bottom + GAP;
        if (top + height > window.innerHeight - MARGIN && rect.top - GAP - height >= MARGIN) {
            top = rect.top - GAP - height;
        }
        const left = Math.max(MARGIN, Math.min(rect.left, window.innerWidth - width - MARGIN));
        panel.style.setProperty('top', Math.round(top) + 'px');
        panel.style.setProperty('left', Math.round(left) + 'px');
    };

    const focusables = function (panel) {
        return Array.prototype.filter.call(panel.querySelectorAll('button'), function (node) {
            return !node.disabled && node.tabIndex !== -1;
        });
    };

    const close = function (restoreFocus) {
        if (!current) return;
        const open = current;
        current = null;
        open.panel.remove();
        open.backdrop.remove();
        open.toggle.setAttribute('aria-expanded', 'false');
        if (open.input.hasAttribute('data-picker-touch')) {
            open.input.removeAttribute('data-picker-touch');
            open.input.readOnly = false;
        }
        document.removeEventListener('pointerdown', onOutside, true);
        window.removeEventListener('resize', place);
        window.removeEventListener('scroll', place, true);
        if (restoreFocus) open.returnTo.focus({ preventScroll: true });
    };

    const onOutside = function (event) {
        if (!current) return;
        const target = event.target;
        const where = {
            inPanel: current.panel.contains(target),
            onToggle: current.toggle.contains(target),
            onBackdrop: target === current.backdrop
        };
        if (dismissOn(where) === 'pointerdown') close(false);
    };

    const onPanelKey = function (event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            close(true);
            return;
        }
        if (event.key !== 'Tab') return;
        // A modal dialog: Tab goes round its own buttons.
        const items = focusables(current.panel);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    };

    /** Builds the calendar for a date field. */
    const datePanel = function (input, panel) {
        const min = input.getAttribute('min') || '';
        const max = input.getAttribute('max') || '';
        const firstDay = weekStart(lang);
        const today = localToday();
        const chosen = parseDate(input.value) ? input.value : '';
        let focused = clampDate(chosen || today, min, max);

        const header = element('div', 'picker-panel__header');
        const previous = button('picker-panel__nav');
        previous.setAttribute('aria-label', text.previousMonth);
        previous.appendChild(icon('previous'));
        const title = element('p', 'picker-panel__title');
        title.id = 'picker-title';
        title.setAttribute('aria-live', 'polite');
        const next = button('picker-panel__nav');
        next.setAttribute('aria-label', text.nextMonth);
        next.appendChild(icon('next'));
        header.append(previous, title, next);

        const table = element('table', 'picker-calendar');
        table.setAttribute('aria-labelledby', 'picker-title');
        const head = element('thead');
        const headRow = element('tr');
        weekdayNames(lang, firstDay).forEach(function (name) {
            const cell = element('th', '', name.short);
            cell.scope = 'col';
            cell.abbr = name.long;
            headRow.appendChild(cell);
        });
        head.appendChild(headRow);
        const body = element('tbody');
        table.append(head, body);

        const footer = element('div', 'picker-panel__footer');
        const clear = button('btn btn-ghost btn-small', text.clear);
        const todayButton = button('btn btn-secondary btn-small', text.today);
        todayButton.disabled = !isAllowed(today, min, max);
        if (!input.required) footer.appendChild(clear);
        footer.appendChild(todayButton);

        const choose = function (iso) {
            setValue(input, iso);
            close(true);
        };

        const render = function (moveFocus) {
            const date = parseDate(focused);
            title.textContent = monthTitle(lang, date.year, date.month);
            previous.disabled = Boolean(parseDate(min)) && addDays(focused.slice(0, 8) + '01', -1) < min;
            next.disabled = Boolean(parseDate(max)) && addMonths(focused.slice(0, 8) + '01', 1) > max;
            body.textContent = '';
            const days = monthGrid(date.year, date.month, firstDay);
            for (let week = 0; week < days.length; week += DAYS_PER_WEEK) {
                const row = element('tr');
                days.slice(week, week + DAYS_PER_WEEK).forEach(function (day) {
                    const cell = element('td');
                    const dayButton = button(
                        'picker-day' + (day.inMonth ? '' : ' picker-day--outside'),
                        String(day.day)
                    );
                    dayButton.setAttribute('data-date', day.iso);
                    dayButton.setAttribute('aria-label', dayLabel(lang, day.iso));
                    dayButton.setAttribute('aria-pressed', String(day.iso === chosen));
                    if (day.iso === today) dayButton.setAttribute('aria-current', 'date');
                    dayButton.tabIndex = day.iso === focused ? 0 : -1;
                    dayButton.disabled = !isAllowed(day.iso, min, max);
                    cell.appendChild(dayButton);
                    row.appendChild(cell);
                });
                body.appendChild(row);
            }
            if (moveFocus) body.querySelector('[data-date="' + focused + '"]').focus();
        };

        const move = function (iso) {
            focused = clampDate(iso, min, max);
            render(true);
        };

        previous.addEventListener('click', function () {
            focused = clampDate(addMonths(focused, -1), min, max);
            render(false);
        });
        next.addEventListener('click', function () {
            focused = clampDate(addMonths(focused, 1), min, max);
            render(false);
        });
        clear.addEventListener('click', function () {
            setValue(input, '');
            close(true);
        });
        todayButton.addEventListener('click', function () {
            choose(today);
        });
        body.addEventListener('click', function (event) {
            const day = event.target.closest('[data-date]');
            if (day && !day.disabled) choose(day.getAttribute('data-date'));
        });
        body.addEventListener('keydown', function (event) {
            const day = event.target.closest('[data-date]');
            if (!day) return;
            const iso = day.getAttribute('data-date');
            const parts = parseDate(iso);
            const weekday = utcDate(parts.year, parts.month, parts.day).getUTCDay();
            const column = (weekday - firstDay + DAYS_PER_WEEK) % DAYS_PER_WEEK;
            const moves = {
                ArrowLeft: function () {
                    return addDays(iso, -1);
                },
                ArrowRight: function () {
                    return addDays(iso, 1);
                },
                ArrowUp: function () {
                    return addDays(iso, -DAYS_PER_WEEK);
                },
                ArrowDown: function () {
                    return addDays(iso, DAYS_PER_WEEK);
                },
                Home: function () {
                    return addDays(iso, -column);
                },
                End: function () {
                    return addDays(iso, DAYS_PER_WEEK - 1 - column);
                },
                PageUp: function () {
                    return addMonths(iso, event.shiftKey ? -MONTHS_PER_YEAR : -1);
                },
                PageDown: function () {
                    return addMonths(iso, event.shiftKey ? MONTHS_PER_YEAR : 1);
                }
            };
            if (!moves[event.key]) return;
            event.preventDefault();
            move(moves[event.key]());
        });

        panel.classList.add('picker-panel--date');
        panel.append(header, table, footer);
        render(false);
        return function () {
            body.querySelector('[data-date="' + focused + '"]').focus();
        };
    };

    /** A column of choices (hours, minutes or AM/PM) with one tab stop and arrow keys. */
    const column = function (labelText, id, choices, selected, onPick) {
        const wrap = element('div', 'picker-time__column');
        const label = element('p', 'picker-time__label', labelText);
        label.id = id;
        const list = element('div', 'picker-time__list');
        list.setAttribute('role', 'group');
        list.setAttribute('aria-labelledby', id);
        const buttons = choices.map(function (choice) {
            const option = button('picker-option', choice.label);
            option.setAttribute('data-value', String(choice.value));
            list.appendChild(option);
            return option;
        });
        const show = function (value) {
            const target = buttons.find(function (option) {
                return option.getAttribute('data-value') === String(value);
            });
            buttons.forEach(function (option) {
                option.setAttribute('aria-pressed', String(option === target));
                option.tabIndex = -1;
            });
            (target || buttons[0]).tabIndex = 0;
        };
        show(selected);
        list.addEventListener('click', function (event) {
            const option = event.target.closest('[data-value]');
            if (!option) return;
            show(option.getAttribute('data-value'));
            onPick(Number(option.getAttribute('data-value')));
        });
        list.addEventListener('keydown', function (event) {
            const index = buttons.indexOf(event.target);
            if (index === -1) return;
            const targets = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: buttons.length - 1 };
            if (!(event.key in targets)) return;
            event.preventDefault();
            const target = buttons[Math.max(0, Math.min(buttons.length - 1, targets[event.key]))];
            buttons.forEach(function (option) {
                option.tabIndex = option === target ? 0 : -1;
            });
            target.focus();
        });
        wrap.append(label, list);
        return {
            node: wrap,
            show: show,
            reveal: function () {
                const target = list.querySelector('[tabindex="0"]');
                list.scrollTop = target.offsetTop - list.offsetTop - list.clientHeight / 2 + target.offsetHeight / 2;
            },
            focus: function () {
                list.querySelector('[tabindex="0"]').focus({ preventScroll: true });
            }
        };
    };

    /** Builds the hour and minute lists for a time field. */
    const timePanel = function (input, panel) {
        const twelve = usesTwelveHours(lang);
        const start = parseTime(input.value);
        let hour = start ? start.hour : null;
        let minute = start ? start.minute : null;

        const update = function (pick) {
            const time = pickTime({ hour: hour, minute: minute }, pick, twelve);
            hour = time.hour;
            minute = time.minute;
            setValue(input, formatTime(hour, minute));
            hours.show(twelve ? hour % HOURS_PER_HALF_DAY : hour);
            minutes.show(minute);
            if (periods) periods.show(hour >= HOURS_PER_HALF_DAY ? 1 : 0);
        };
        let periods = null;
        const columns = element('div', 'picker-time');
        const hours = column(
            text.hour,
            'picker-hour',
            hourChoices(twelve),
            hour === null ? null : twelve ? hour % HOURS_PER_HALF_DAY : hour,
            function (value) {
                update({ hour: value });
            }
        );
        const minutes = column(
            text.minute,
            'picker-minute',
            minuteChoices(input.getAttribute('step'), minute).map(function (value) {
                return { value: value, label: pad(value) };
            }),
            minute,
            function (value) {
                update({ minute: value });
            }
        );
        columns.append(hours.node, minutes.node);
        if (twelve) {
            const names = periodNames(lang);
            periods = column(
                text.period,
                'picker-period',
                [
                    { value: 0, label: names[0] },
                    { value: 1, label: names[1] }
                ],
                hour === null ? null : hour >= HOURS_PER_HALF_DAY ? 1 : 0,
                function (value) {
                    update({ afternoon: value === 1 });
                }
            );
            columns.appendChild(periods.node);
        }

        const footer = element('div', 'picker-panel__footer');
        if (!input.required) {
            const clear = button('btn btn-ghost btn-small', text.clear);
            clear.addEventListener('click', function () {
                setValue(input, '');
                close(true);
            });
            footer.appendChild(clear);
        }
        const done = button('btn btn-secondary btn-small', text.done);
        done.addEventListener('click', function () {
            close(true);
        });
        footer.appendChild(done);

        panel.classList.add('picker-panel--time');
        panel.append(columns, footer);
        return function () {
            hours.reveal();
            minutes.reveal();
            hours.focus();
        };
    };

    const open = function (input, toggle, returnTo) {
        close(false);
        const kind = input.type;
        const panel = element('div', 'picker-panel');
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-modal', 'true');
        panel.setAttribute('aria-label', fill(kind === 'date' ? text.chooseDate : text.chooseTime, fieldName(input)));
        const backdrop = element('div', 'picker-backdrop');
        backdrop.setAttribute('aria-hidden', 'true');
        backdrop.addEventListener('click', function () {
            close(true);
        });
        const start = kind === 'date' ? datePanel(input, panel) : timePanel(input, panel);
        current = { input: input, toggle: toggle, panel: panel, backdrop: backdrop, returnTo: returnTo };
        document.body.append(backdrop, panel);
        toggle.setAttribute('aria-expanded', 'true');
        panel.addEventListener('keydown', onPanelKey);
        document.addEventListener('pointerdown', onOutside, true);
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        place();
        start();
        if (sheet.matches) {
            // Keep the field in sight above the sheet, so the chosen value shows as it changes.
            const overlap = input.getBoundingClientRect().bottom - panel.getBoundingClientRect().top;
            if (overlap > 0) window.scrollBy(0, overlap + MARGIN);
        }
    };

    const enhance = function (input) {
        const kind = input.type;
        const wrapper = element('span', 'picker picker--' + kind);
        input.parentNode.insertBefore(wrapper, input);
        wrapper.appendChild(input);
        input.classList.add('picker__input');
        markEmpty(input);

        const toggle = button('picker__toggle');
        toggle.setAttribute('aria-haspopup', 'dialog');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', fill(kind === 'date' ? text.chooseDate : text.chooseTime, fieldName(input)));
        toggle.disabled = input.disabled;
        toggle.appendChild(icon(kind));
        wrapper.appendChild(toggle);

        const isOpen = function () {
            return current && current.input === input;
        };

        toggle.addEventListener('click', function () {
            if (isOpen()) close(true);
            else open(input, toggle, toggle);
        });
        input.addEventListener('input', function () {
            markEmpty(input);
        });
        input.addEventListener('pointerdown', function (event) {
            lastPointer = event.pointerType;
            if (input.disabled || input.readOnly || event.pointerType === 'mouse') return;
            // A tap opens our picker. Read-only before the browser reacts, so neither the
            // phone's own picker nor its keyboard opens.
            input.setAttribute('data-picker-touch', '');
            input.readOnly = true;
        });
        input.addEventListener('pointercancel', function () {
            // The tap became a scroll.
            if (!isOpen() && input.hasAttribute('data-picker-touch')) {
                input.removeAttribute('data-picker-touch');
                input.readOnly = false;
            }
        });
        input.addEventListener('mousedown', function (event) {
            if (lastPointer !== 'mouse' || event.button !== 0 || document.activeElement === input) return;
            // Entering the field with a click starts typing at its first part, whichever part was clicked.
            event.preventDefault();
            if (isOpen()) close(false);
            input.focus();
        });
        input.addEventListener('click', function (event) {
            if (input.hasAttribute('data-picker-touch')) {
                event.preventDefault();
                if (!isOpen()) open(input, toggle, toggle);
            } else if (lastPointer === 'mouse') {
                event.preventDefault(); // some browsers open their own picker on any click
            }
        });
        input.addEventListener('keydown', function (event) {
            if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                open(input, toggle, input);
            } else if (event.key === 'Escape' && isOpen()) {
                close(false);
            }
        });
    };

    document.querySelectorAll('input[type="date"], input[type="time"]').forEach(enhance);
})();
