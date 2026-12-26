/**
 * Progressive enhancement only. Every feature works without JavaScript: forms post normally
 * and the server renders the result. This file adds conveniences on top:
 * - success and info notices fade after a few seconds; every notice gets a close button
 * - settings forms marked [data-autosave] save themselves (public/js/autosave.js); Appearance
 *   also previews every change
 * - selects marked [data-autosubmit] submit their form on change (their button is then hidden)
 * - forms marked [data-confirm] ask for confirmation before submitting
 * - after a form posts, the page that comes back keeps its scroll position (public/js/scroll-keep.js)
 * - buttons marked [data-copy] copy the value of the input they name
 * - a wedding time's zone note ([data-zone-note]) shows when the device's clock differs
 * - search forms marked [data-live-search] show results while typing (the song search)
 * - the mobile navigation toggle
 * - menu shortcuts: "g" then the key a person chose for a page in Settings > Menu
 *   ([data-nav-shortcuts], read by public/js/nav-shortcuts.js)
 * - venue layout: drag pieces or move them with the arrow keys, saved with fetch
 * - seating chart drag and drop (it sets the guest's table picker and submits the same form)
 * - offline event day: registers /sw.js on signed-in pages, saves the event-day pages, shows the
 *   offline banner (see public/sw.js), and keeps day-of ticks made offline to send them later
 *   (helpers in public/js/tick-queue.js)
 * Loaded as an external file because the Content-Security-Policy forbids inline scripts.
 */
(function () {
    'use strict';

    document.documentElement.classList.add('js');

    document.querySelectorAll('select[data-autosubmit]').forEach(function (select) {
        select.addEventListener('change', function () {
            select.form.requestSubmit();
        });
    });
    document.querySelectorAll('[data-hide-with-js]').forEach(function (element) {
        element.hidden = true;
    });

    // Notices: success and info fade after a few seconds (paused while hovered or focused);
    // every notice gets a close button. Errors never fade, because people need them to fix a form.
    // After quick successive ticks the celebration (partials/celebrate.ejs) asks for a shorter
    // time, so the notice clears before the next tick.
    const FLASH_FADE_MS = 400;
    const celebration = document.querySelector('[data-celebrate][data-flash-ms]');
    const FLASH_VISIBLE_MS = (celebration && Number(celebration.getAttribute('data-flash-ms'))) || 4000;
    document.querySelectorAll('.flash').forEach(function (flash) {
        const close = flash.querySelector('[data-dismiss]');
        const hide = function () {
            flash.classList.add('flash--hiding');
            setTimeout(function () {
                flash.remove();
            }, FLASH_FADE_MS);
        };
        if (close) {
            close.hidden = false;
            close.addEventListener('click', hide);
        }
        if (!flash.hasAttribute('data-autohide')) return;
        let timer = setTimeout(hide, FLASH_VISIBLE_MS);
        const pause = function () {
            clearTimeout(timer);
        };
        const resume = function () {
            if (flash.matches(':hover') || flash.contains(document.activeElement)) return;
            clearTimeout(timer);
            timer = setTimeout(hide, FLASH_VISIBLE_MS);
        };
        flash.addEventListener('mouseenter', pause);
        flash.addEventListener('focusin', pause);
        flash.addEventListener('mouseleave', resume);
        flash.addEventListener('focusout', resume);
    });

    document.querySelectorAll('[data-show-with-js]').forEach(function (element) {
        element.hidden = false;
    });

    // An automation's form (REQ-105): only the filter that fits the chosen trigger shows, and the
    // empty name field shows the name it will get. Without this script both filters show, each
    // saying when it is used, and the server names the automation the same way.
    document.querySelectorAll('[data-suggest-name]').forEach(function (nameInput) {
        const form = nameInput.form;
        const fallback = nameInput.placeholder;
        const chosenText = function (select) {
            return select.value ? select.options[select.selectedIndex].text : '';
        };
        const update = function () {
            const trigger = form.elements.trigger;
            form.querySelectorAll('[data-for-trigger]').forEach(function (field) {
                field.hidden = field.getAttribute('data-for-trigger') !== trigger.value;
            });
            const template = chosenText(form.elements.template_id);
            const filter =
                trigger.value === 'vendor_booked'
                    ? chosenText(form.elements.category)
                    : form.elements.title_contains.value.trim();
            const parts = { what: filter || chosenText(trigger), template: template };
            nameInput.placeholder = template
                ? nameInput
                      .getAttribute('data-suggest-name')
                      .replace(/\{(what|template)\}/g, function (match, part) {
                          return parts[part];
                      })
                      .slice(0, nameInput.maxLength)
                : fallback;
        };
        form.addEventListener('input', update);
        form.addEventListener('change', update);
        window.addEventListener('pageshow', update); // Back can restore other choices after loading
        update();
    });

    // Settings forms marked [data-autosave] save themselves as people change them (the rules on
    // timing and order are in autosave.js). Which settings may do this, and which keep an explicit
    // Save, is listed in docs/architecture/frontend-and-accessibility.md ("Auto-saving settings").
    // The status line says what happened; after a failure, an invalid field or a "held" choice the
    // Save button comes back and posts the form the usual way, so nothing depends on this script.
    const TYPING_DELAY_MS = 800;
    const CHOICE_DELAY_MS = 300;
    const autosaveForms = [];
    const saverOf = new Map(); // each [data-autosave] form's saver, for Settings > Menu below
    const leaving = new Set(); // savers whose form is being posted elsewhere, with its changes
    if (window.FPAutosave && window.fetch && window.URLSearchParams) {
        document.querySelectorAll('form[data-autosave]').forEach(function (form) {
            const status = form.querySelector('[data-save-status]');
            const submit = form.querySelector('[data-autosave-submit]');
            const hint = form.querySelector('[data-autosave-hint]');
            const holds = form.querySelectorAll('[data-autosave-hold]');
            let manual = false; // Save posts the form normally (after a failure, or for a held choice)
            if (submit) submit.hidden = true;
            if (hint) hint.hidden = false;
            const setStatus = function (key, extra) {
                if (!status) return;
                const text = status.getAttribute('data-' + key) || '';
                status.textContent = extra ? text + ' ' + extra : text;
            };
            const saver = window.FPAutosave.createAutosave({
                send: function () {
                    return fetch(form.action, {
                        method: 'POST',
                        credentials: 'same-origin',
                        // keepalive lets a save started while leaving the page finish.
                        keepalive: true,
                        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: new URLSearchParams(new FormData(form))
                    }).then(function (response) {
                        // A signed-out session redirects to the sign-in page (HTML): a failure.
                        return response.json().then(function (body) {
                            return { ok: response.ok && body.saved !== false, body: body };
                        });
                    });
                },
                isValid: function () {
                    return form.checkValidity();
                },
                isHeld: function () {
                    return Array.prototype.some.call(holds, function (input) {
                        return input.checked;
                    });
                },
                onState: function (state, result) {
                    const body = (result && result.body) || {};
                    manual = state === 'failed' || state === 'invalid' || state === 'held';
                    if (submit) submit.hidden = !manual;
                    // Refused (a 400 naming what to fix) reads differently from a lost connection.
                    const refused = state === 'failed' && Array.isArray(body.errors) && body.errors.length > 0;
                    form.setAttribute('data-autosave-state', state);
                    setStatus(refused ? 'refused' : state, refused ? body.errors.join(' ') : '');
                    if (state === 'saved') form.dispatchEvent(new CustomEvent('autosave:saved', { detail: body }));
                    // A new language needs the page drawn again in it.
                    if (state === 'saved' && body.reload === true) window.location.reload();
                }
            });
            const typing = function (target) {
                return target.matches('input[type="text"], input[type="number"], input[type="email"], textarea');
            };
            form.addEventListener('input', function (event) {
                saver.schedule(typing(event.target) ? TYPING_DELAY_MS : CHOICE_DELAY_MS);
            });
            form.addEventListener('change', function () {
                saver.schedule(CHOICE_DELAY_MS);
            });
            form.addEventListener('submit', function (event) {
                if (manual) return; // the usual post: the server shows the result or the mistakes
                // A button with its own action (Settings > Menu's "Add group") posts the whole form
                // there, which saves the waiting changes too: don't also send them from here.
                if (event.submitter && event.submitter.hasAttribute('formaction')) {
                    leaving.add(saver);
                    return;
                }
                event.preventDefault();
                saver.flush();
            });
            autosaveForms.push(saver);
            saverOf.set(form, saver);
        });
        // Leaving with a change still waiting sends it now; leaving with one that did not save warns.
        window.addEventListener('beforeunload', function (event) {
            let lost = false;
            autosaveForms.forEach(function (saver) {
                if (leaving.has(saver)) return;
                if (saver.isWaiting()) saver.flush();
                else if (saver.hasUnsaved()) lost = true;
            });
            if (lost) {
                event.preventDefault();
                event.returnValue = '';
            }
        });
    }

    // Settings > Appearance: every change shows at once (and saves itself, as above). The custom
    // colours' stylesheet comes from the server (/css/custom/<key>.css), so the colour rules live in
    // one place. A new stylesheet replaces the old one only once it has loaded, so nothing flickers.
    const appearance = document.querySelector('form[data-live-appearance]');
    if (appearance) {
        const html = document.documentElement;
        const PREVIEW_DELAY_MS = 150;
        let previewTimer = null;

        const colorsKey = function (form) {
            const hex = function (name) {
                return String(form.get(name) || '')
                    .replace('#', '')
                    .toLowerCase();
            };
            return [hex('primary'), hex('secondary'), hex('accent'), form.get('background')].join('-');
        };
        const useCustomSheet = function (href, done) {
            const current = document.querySelector('link[data-custom-theme]');
            if (current && current.getAttribute('href') === href) return done();
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = href;
            link.setAttribute('data-custom-theme', '');
            link.addEventListener('load', function () {
                document.querySelectorAll('link[data-custom-theme]').forEach(function (old) {
                    if (old !== link) old.remove();
                });
                done();
            });
            document.head.appendChild(link);
        };
        const preview = function () {
            const form = new FormData(appearance);
            const palette = String(form.get('palette') || '');
            const apply = function () {
                html.setAttribute('data-palette', palette);
                html.setAttribute('data-mode', String(form.get('mode') || 'auto'));
            };
            if (palette === 'custom' && /^[0-9a-f]{6}-[0-9a-f]{6}-[0-9a-f]{6}-[npsa]$/.test(colorsKey(form))) {
                useCustomSheet('/css/custom/' + colorsKey(form) + '.css', apply);
            } else {
                apply();
            }
        };
        const changed = function () {
            clearTimeout(previewTimer);
            previewTimer = setTimeout(preview, PREVIEW_DELAY_MS);
        };
        appearance.addEventListener('input', changed);
        appearance.addEventListener('change', changed);
    }

    // Dropdowns (navigation groups, the wedding menu, the task badge): <details> elements that
    // already work without JavaScript. Here only one is open at a time, and a click elsewhere or
    // Escape closes it (focus goes back to its summary).
    // In the side header (wide screens) the navigation groups are sections, not dropdowns: they
    // start closed like everything else, and several may be open; the rules below leave them be.
    // Minimized to the rail, each group is a small menu beside it again, so they apply.
    const sideHeader = document.querySelector('.site-header--side');
    const wideScreen = window.matchMedia('(min-width: 66.01rem)');
    const isSection = function (element) {
        return Boolean(
            sideHeader &&
            wideScreen.matches &&
            !sideHeader.classList.contains('site-header--collapsed') &&
            element.classList.contains('nav-group')
        );
    };
    const dropdowns = Array.from(document.querySelectorAll('[data-dropdown], .task-badge'));
    dropdowns.forEach(function (dropdown) {
        dropdown.addEventListener('toggle', function () {
            if (!dropdown.open || isSection(dropdown)) return;
            dropdowns.forEach(function (other) {
                if (other !== dropdown && !isSection(other)) other.open = false;
            });
        });
    });
    // The progress badge's panel also closes a while after the mouse leaves it: never while the
    // pointer is over it or keyboard focus is inside it (a mouse click also focuses it, so only
    // :focus-visible counts). Opened by keyboard, screen reader or touch, there is no mouseleave,
    // so it stays open until closed.
    const BADGE_IDLE_MS = 8000;
    document.querySelectorAll('.task-badge').forEach(function (badge) {
        let timer = null;
        const inUse = function () {
            return badge.matches(':hover') || Boolean(badge.querySelector(':focus-visible'));
        };
        const stop = function () {
            window.clearTimeout(timer);
            timer = null;
        };
        const start = function () {
            stop();
            if (!badge.open || inUse()) return;
            timer = window.setTimeout(function () {
                if (!inUse()) badge.open = false;
            }, BADGE_IDLE_MS);
        };
        badge.addEventListener('toggle', function () {
            if (!badge.open) stop();
        });
        badge.addEventListener('mouseenter', stop);
        badge.addEventListener('focusin', function () {
            if (inUse()) stop();
        });
        badge.addEventListener('mouseleave', start);
    });
    document.addEventListener('click', function (event) {
        dropdowns.forEach(function (dropdown) {
            if (dropdown.open && !isSection(dropdown) && !dropdown.contains(event.target)) dropdown.open = false;
        });
    });
    document.addEventListener('keydown', function (event) {
        if (event.key !== 'Escape') return;
        dropdowns.forEach(function (dropdown) {
            if (!dropdown.open || isSection(dropdown)) return;
            dropdown.open = false;
            dropdown.querySelector('summary').focus();
        });
    });

    // Questionnaire builder and checklist template editor: each question's (or task's) −/+ pill removes it or adds an empty one under it, in
    // place. Without JavaScript the same buttons post the form and the server sends it back changed.
    const builder = document.querySelector('[data-question-builder]');
    if (builder) {
        const list = builder.querySelector('.question-rows');
        const maxRows = Number(builder.getAttribute('data-max-rows'));
        const label = (attr, n) => list.getAttribute(attr).replace('{n}', n);
        const rows = () => Array.from(list.querySelectorAll('[data-question-row]'));
        // Fields are numbered in page order, because the server reads q0, q1… in that order.
        const renumber = function () {
            const all = rows();
            all.forEach(function (row, i) {
                row.querySelector('[data-question-legend]').textContent = label('data-legend', i + 1);
                row.querySelectorAll('[name^="q"],[id^="q"],[for^="q"]').forEach(function (el) {
                    ['name', 'id', 'for'].forEach(function (attr) {
                        const value = el.getAttribute(attr);
                        if (value) el.setAttribute(attr, value.replace(/^q\d+([_-])/, 'q' + i + '$1'));
                    });
                });
                const remove = row.querySelector('[data-remove-question]');
                const add = row.querySelector('[data-add-question]');
                remove.setAttribute('aria-label', label('data-remove-label', i + 1));
                remove.title = remove.getAttribute('aria-label');
                remove.disabled = all.length <= 1;
                add.setAttribute('aria-label', label('data-add-label', i + 1));
                add.title = add.getAttribute('aria-label');
                add.disabled = all.length >= maxRows;
            });
        };
        const blank = function (template) {
            const row = template.cloneNode(true);
            row.querySelectorAll('input, textarea').forEach(function (el) {
                el.value = '';
                el.removeAttribute('aria-invalid');
                el.removeAttribute('autofocus');
            });
            row.querySelectorAll('select').forEach(function (el) {
                // A row may name the choice an empty one starts with; otherwise it is the first.
                const start = el.getAttribute('data-blank');
                if (start) el.value = start;
                else el.selectedIndex = 0;
            });
            return row;
        };
        list.addEventListener('click', function (event) {
            const button = event.target.closest('[data-remove-question], [data-add-question]');
            if (!button || button.disabled) return;
            event.preventDefault();
            const row = button.closest('[data-question-row]');
            let focus;
            if (button.hasAttribute('data-add-question')) {
                focus = blank(row);
                row.after(focus);
            } else {
                focus = row.nextElementSibling || row.previousElementSibling;
                row.remove();
            }
            renumber();
            focus.querySelector('input[type="text"]').focus();
        });
        // Buttons in place now, so Enter in a field saves rather than pressing a row's pill.
        list.querySelectorAll('[data-row-tools] button').forEach(function (button) {
            button.type = 'button';
        });
        renumber();
    }

    // DJ page: each section plays its songs in order with Spotify's embed player (no ads; whole
    // songs for listeners signed in to Spotify Premium, 30-second previews otherwise). Without
    // JavaScript each song still has its own player.
    const djPlayers = Array.from(document.querySelectorAll('[data-dj-player]'));
    if (djPlayers.length > 0) {
        const END_MARGIN_MS = 800; // playback_update stops a little short of the duration
        window.onSpotifyIframeApiReady = function (api) {
            djPlayers.forEach(function (player) {
                const tracks = (player.getAttribute('data-tracks') || '').split(',').filter(Boolean);
                const names = Array.from(player.parentElement.querySelectorAll('[data-track-name]'), (item) =>
                    item.getAttribute('data-track-name')
                );
                const now = player.querySelector('[data-dj-now]');
                let controller = null;
                let index = 0;
                let advanced = false;
                const show = function () {
                    now.textContent = player
                        .getAttribute('data-now-template')
                        .replace('{name}', names[index] || '')
                        .replace('{n}', index + 1)
                        .replace('{total}', tracks.length);
                };
                const playAt = function (next) {
                    index = (next + tracks.length) % tracks.length;
                    advanced = false;
                    show();
                    const uri = 'spotify:track:' + tracks[index];
                    if (controller) {
                        controller.loadUri(uri);
                        controller.play();
                        return;
                    }
                    api.createController(
                        player.querySelector('[data-dj-embed]'),
                        { uri: uri, width: '100%', height: 152 },
                        function (created) {
                            controller = created;
                            controller.addListener('ready', function () {
                                controller.play();
                            });
                            controller.addListener('playback_update', function (event) {
                                const data = event.data || {};
                                const ended = data.duration > 0 && data.position >= data.duration - END_MARGIN_MS;
                                if (ended && !advanced && index < tracks.length - 1) {
                                    advanced = true;
                                    playAt(index + 1);
                                }
                            });
                        }
                    );
                };
                player.hidden = false;
                player.querySelector('[data-dj-play]').addEventListener('click', function () {
                    playAt(0);
                });
                player.querySelector('[data-dj-prev]').addEventListener('click', function () {
                    playAt(index - 1);
                });
                player.querySelector('[data-dj-next]').addEventListener('click', function () {
                    playAt(index + 1);
                });
            });
        };
        const script = document.createElement('script');
        script.src = 'https://open.spotify.com/embed/iframe-api/v1';
        script.async = true;
        document.head.appendChild(script);
    }

    document.querySelectorAll('[data-print]').forEach(function (button) {
        button.hidden = false;
        button.addEventListener('click', function () {
            window.print();
        });
    });

    document.addEventListener('submit', function (event) {
        const message = event.target.getAttribute('data-confirm');
        if (message && !window.confirm(message)) event.preventDefault();
    });

    // Keep the scroll position: saving or ticking something off reloads the page (post/redirect/
    // get), which would open it at the top. Note where the page was when a form posts, and go back
    // there when the same page comes back (helpers in public/js/scroll-keep.js). Registered after
    // the confirm handler, so a cancelled confirmation is not noted. Without JavaScript the page
    // opens at the top, as before.
    const scrollKeep = window.FPScrollKeep;
    let redrawn = null; // set when this load is Settings > Menu redrawing itself (see below)
    let scrollStorage = null;
    try {
        scrollStorage = window.sessionStorage; // reading it throws where storage is blocked
    } catch {
        scrollStorage = null;
    }
    if (scrollKeep && scrollStorage) {
        const storage = scrollStorage;
        let saved = null;
        try {
            saved = storage.getItem(scrollKeep.STORAGE_KEY);
            storage.removeItem(scrollKeep.STORAGE_KEY);
        } catch {
            saved = null;
        }
        redrawn = scrollKeep.redrawnFrom(saved, { path: location.pathname, now: Date.now() });
        const target = scrollKeep.restoreTo(saved, {
            path: location.pathname,
            now: Date.now(),
            hasHash: location.hash.length > 1,
            hasErrors: Boolean(document.querySelector('.form-errors, [aria-invalid="true"]'))
        });
        if (target !== null) {
            const jump = function () {
                window.scrollTo({ top: target, left: 0, behavior: 'instant' });
            };
            jump();
            // Late images and fonts can make a short page longer; try once more on load unless
            // the person has already moved.
            let moved = false;
            const noteMove = function () {
                moved = true;
            };
            ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (type) {
                window.addEventListener(type, noteMove, { once: true, passive: true });
            });
            window.addEventListener('load', function () {
                if (!moved) jump();
            });
        }
        document.addEventListener('submit', function (event) {
            const form = event.target;
            if (event.defaultPrevented || form.method !== 'post') return;
            const target = form.getAttribute('target');
            if (target && target !== '_self') return;
            try {
                storage.setItem(
                    scrollKeep.STORAGE_KEY,
                    scrollKeep.noteFor(location.pathname, window.scrollY, Date.now())
                );
            } catch {
                // Storage full or blocked: the page simply opens at the top.
            }
        });
    }

    // Settings > Menu saves itself (above), but the menu and the form were drawn before the change:
    // a page moved to another group stays where it was until the page is drawn again. The person
    // chooses, the first time they move a page, whether that happens straight away (the page
    // reloads after each saved change, keeping its scroll position and focus) or only when they
    // next reload or open a page. Their answer is kept on the account (users.menu_live); the choice
    // at the top of the page changes it. Without JavaScript every Save already redraws the page.
    const menuForm = document.querySelector('form[data-nav-menu-form]');
    const menuSaver = menuForm ? saverOf.get(menuForm) : null;
    const menuLive = window.FPMenuLive;
    if (menuForm && menuSaver && menuLive) {
        const liveDialog = document.querySelector('[data-nav-live-dialog]');
        const liveChoice = document.querySelector('form[data-nav-live-choice]');
        let mode = menuForm.getAttribute('data-menu-live'); // 'now', 'reload' or 'ask'
        let changed = false; // a change made since the page was drawn
        let asking = false;
        const status = menuForm.querySelector('[data-save-status]');
        if (redrawn) {
            const field = redrawn.focus ? document.getElementById(redrawn.focus) : null;
            if (field && menuForm.contains(field)) field.focus({ preventScroll: true });
            if (status) status.textContent = menuForm.getAttribute('data-redrawn-text') || '';
        }
        const redraw = function () {
            if (!menuLive.shouldRedraw({ mode, changed, asking, unsaved: menuSaver.hasUnsaved() })) return;
            const active = document.activeElement;
            try {
                if (scrollStorage && scrollKeep) {
                    scrollStorage.setItem(
                        scrollKeep.STORAGE_KEY,
                        scrollKeep.noteFor(location.pathname, window.scrollY, Date.now(), {
                            focus: active && menuForm.contains(active) ? active.id : '',
                            redrawn: true
                        })
                    );
                }
            } catch {
                // Storage full or blocked: the page opens at the top, still showing the change.
            }
            // Without the #anchor, so the saved scroll position is used.
            window.location.replace(location.pathname + location.search);
        };
        const setMode = function (value) {
            mode = value;
            menuForm.setAttribute('data-menu-live', value);
            if (!liveChoice) return;
            liveChoice.querySelectorAll('input[name="live"]').forEach(function (input) {
                input.checked = input.value === value;
            });
        };
        // `change` comes at once for a choice, and for a typed field when the person leaves it, so
        // the page never redraws under someone still typing.
        menuForm.addEventListener('change', function (event) {
            changed = true;
            if (!liveDialog || typeof liveDialog.showModal !== 'function') return;
            const moved = event.target.matches('select[name^="group_"]');
            if (!menuLive.shouldAsk({ mode, moved, open: liveDialog.open })) return;
            asking = true;
            liveDialog.showModal();
        });
        menuForm.addEventListener('autosave:saved', redraw);
        if (liveDialog) {
            const answer = liveDialog.querySelector('form');
            answer.addEventListener('submit', function (event) {
                event.preventDefault();
                const value = event.submitter && event.submitter.value;
                if (value !== 'now' && value !== 'reload') return;
                const body = new URLSearchParams(new FormData(answer));
                body.set('live', value);
                // Used for this visit even if saving it fails; the page then asks again next time.
                setMode(value);
                const finish = function () {
                    asking = false;
                    if (liveDialog.open) liveDialog.close();
                    redraw();
                };
                fetch(answer.action, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: body
                }).then(finish, finish);
            });
            // Closed without an answer (Escape): nothing is remembered, so the next move asks again.
            liveDialog.addEventListener('close', function () {
                asking = false;
            });
        }
        if (liveChoice) {
            liveChoice.addEventListener('autosave:saved', function () {
                const checked = liveChoice.querySelector('input[name="live"]:checked');
                if (checked) setMode(checked.value);
            });
        }
    }

    // A wedding's times are in its own zone (CLD-098). Next to a time, say which zone when the
    // device's clock reads differently on that day; the server can't know the device's zone.
    const zoneNotes = document.querySelectorAll('[data-zone-note]');
    if (zoneNotes.length > 0 && window.Intl && Intl.DateTimeFormat) {
        const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const offsetAt = function (zone, moment) {
            try {
                const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
                    .formatToParts(moment)
                    .find(function (item) {
                        return item.type === 'timeZoneName';
                    });
                return part ? part.value : zone;
            } catch {
                return zone;
            }
        };
        zoneNotes.forEach(function (note) {
            const zone = note.getAttribute('data-zone');
            const day = note.getAttribute('data-day') || '';
            // Midday UTC on that day: the offset that applies around it, daylight saving included.
            const moment = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(day + 'T12:00:00Z') : new Date();
            if (zone && deviceZone && zone !== deviceZone && offsetAt(zone, moment) !== offsetAt(deviceZone, moment)) {
                note.hidden = false;
            }
        });
    }

    // Search while typing (REQ-085): after a short pause and at least two characters, the results
    // fragment from the form's [data-live-search] URL replaces its [data-live-target] list. Enter
    // still submits the form, which is all there is without JavaScript.
    const LIVE_SEARCH_DELAY_MS = 350;
    const LIVE_SEARCH_MIN_CHARS = 2;
    document.querySelectorAll('form[data-live-search]').forEach(function (form) {
        const input = form.querySelector('input[type="search"]');
        const target = document.getElementById(form.getAttribute('data-live-target'));
        if (!input || !target || !window.fetch || !window.AbortController) return;
        let timer = null;
        let pending = null;
        input.addEventListener('input', function () {
            clearTimeout(timer);
            const query = input.value.trim();
            if (query.length < LIVE_SEARCH_MIN_CHARS) return;
            timer = setTimeout(function () {
                if (pending) pending.abort();
                pending = new AbortController();
                const params = new URLSearchParams({ q: query });
                fetch(form.getAttribute('data-live-search') + '?' + params.toString(), {
                    credentials: 'same-origin',
                    headers: { Accept: 'text/html' },
                    signal: pending.signal
                })
                    .then(function (response) {
                        return response.ok || response.status === 400 ? response.text() : null;
                    })
                    .then(function (html) {
                        if (html === null) return;
                        target.innerHTML = html;
                        // Reloading or going back shows the same search.
                        history.replaceState(history.state, '', form.getAttribute('action') + '?' + params.toString());
                    })
                    .catch(function () {
                        // Aborted by newer typing, or offline: the form still submits.
                    });
            }, LIVE_SEARCH_DELAY_MS);
        });
    });

    document.querySelectorAll('button[data-copy]').forEach(function (button) {
        const input = document.getElementById(button.getAttribute('data-copy'));
        if (!input || !navigator.clipboard) return;
        const label = button.textContent;
        button.hidden = false;
        button.addEventListener('click', function () {
            navigator.clipboard.writeText(input.value).then(function () {
                button.textContent = button.getAttribute('data-copied-label') || label;
                setTimeout(function () {
                    button.textContent = label;
                }, 2000);
            });
        });
    });

    // Showing or minimizing the side header, in place, saved on the account in the background (the
    // next page opens the same way; its groups still start closed). Without JavaScript the same
    // form saves the choice and comes back to this page.
    const sidebarToggle = document.querySelector('[data-sidebar-toggle]');
    if (sidebarToggle && sideHeader) {
        const button = sidebarToggle.querySelector('button');
        const openField = sidebarToggle.querySelector('input[name="open"]');
        sidebarToggle.addEventListener('submit', function (event) {
            event.preventDefault();
            const open = openField.value === '1';
            sideHeader.classList.toggle('site-header--collapsed', !open);
            // A group open as a small menu beside the rail would become an open section: close them.
            sideHeader.querySelectorAll('.nav-group[open]').forEach(function (group) {
                group.open = false;
            });
            button.setAttribute('aria-expanded', String(open));
            const label = button.getAttribute(open ? 'data-label-hide' : 'data-label-show');
            button.setAttribute('aria-label', label);
            button.setAttribute('title', label);
            const body = new URLSearchParams(new FormData(sidebarToggle));
            openField.value = open ? '0' : '1';
            // Not worth an error message: the menu already moved, only the next page may differ.
            fetch(sidebarToggle.action, {
                method: 'POST',
                body: body,
                credentials: 'same-origin',
                headers: { Accept: 'application/json' }
            }).catch(function () {});
        });
    }

    // Menu shortcuts: the page's two keys, one after the other (public/js/nav-shortcuts.js). The
    // header lists every page the person gave a key, hidden ones included. Never while typing in
    // a field, and never with Ctrl, Alt or Cmd held, so browser and screen-reader keys keep working.
    const shortcutList = document.querySelector('[data-nav-shortcuts]');
    let shortcuts = {};
    try {
        shortcuts = shortcutList ? JSON.parse(shortcutList.getAttribute('data-nav-shortcuts')) : {};
    } catch {
        shortcuts = {};
    }
    if (window.FPNavShortcuts && Object.keys(shortcuts).length > 0) {
        const readShortcut = window.FPNavShortcuts.createReader(shortcuts);
        // A link click is a choice made on the page; a shortcut can be typed by mistake after
        // leaving a field, so it asks before dropping changes that were never sent.
        const guard = window.FPNavShortcuts.createLeaveGuard(
            (message) => window.confirm(message),
            shortcutList.getAttribute('data-nav-leave') || ''
        );
        // Offline, a page that is not saved on this device would only show the offline page, so
        // the shortcut stays here and says so.
        const mayOpen = window.FPNavShortcuts.createOfflineCheck(
            () => navigator.onLine,
            'caches' in window ? (url) => window.caches.match(url) : null
        );
        const showNotSaved = function () {
            const main = document.querySelector('main');
            if (!main) return;
            let notice = main.querySelector('[data-nav-offline-notice]');
            if (!notice) {
                notice = document.createElement('div');
                notice.className = 'flash flash--info';
                notice.setAttribute('role', 'status');
                notice.setAttribute('data-nav-offline-notice', '');
                notice.appendChild(document.createElement('p'));
                main.insertBefore(notice, main.firstChild);
            }
            notice.firstChild.textContent = '';
            // A fresh text each time, so screen readers repeat it.
            setTimeout(function () {
                notice.firstChild.textContent = shortcutList.getAttribute('data-nav-offline') || '';
            }, 50);
        };
        document.querySelectorAll('form').forEach(function (form) {
            if (form.hasAttribute('data-autosave') || (form.method || '').toLowerCase() !== 'post') return;
            form.addEventListener('input', () => guard.changed(form));
            form.addEventListener('change', () => guard.changed(form));
            form.addEventListener('submit', () => guard.done(form));
            form.addEventListener('reset', () => guard.done(form));
        });
        document.addEventListener('keydown', function (event) {
            if (event.defaultPrevented) return;
            const target = event.target;
            if (target.isContentEditable || (target.closest && target.closest('input, textarea, select'))) return;
            const href = readShortcut(event, Date.now());
            if (!href) return;
            event.preventDefault();
            if (!guard.mayLeave()) return;
            const url = new URL(href, window.location.href).href;
            mayOpen(url).then(function (open) {
                if (open) window.location.href = href;
                else showNotSaved();
            });
        });
    }

    const toggle = document.querySelector('.nav-toggle');
    const nav = document.getElementById('site-nav');
    if (toggle && nav) {
        toggle.hidden = false;
        toggle.addEventListener('click', function () {
            const open = toggle.getAttribute('aria-expanded') !== 'true';
            toggle.setAttribute('aria-expanded', String(open));
            nav.classList.toggle('site-nav--open', open);
        });
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape' && nav.classList.contains('site-nav--open')) {
                toggle.setAttribute('aria-expanded', 'false');
                nav.classList.remove('site-nav--open');
                toggle.focus();
            }
        });
    }

    // Seating chart: drag a guest onto a table card (or the unseated list) to move them.
    let dragged = null;
    document.querySelectorAll('[data-guest-id]').forEach((guest) => {
        guest.addEventListener('dragstart', (event) => {
            dragged = guest;
            event.dataTransfer.effectAllowed = 'move';
            guest.classList.add('is-dragging');
        });
        guest.addEventListener('dragend', () => {
            guest.classList.remove('is-dragging');
            dragged = null;
        });
    });
    document.querySelectorAll('[data-drop-table]').forEach((zone) => {
        zone.addEventListener('dragover', (event) => {
            if (!dragged) return;
            event.preventDefault();
            zone.classList.add('is-drop-target');
        });
        zone.addEventListener('dragleave', () => zone.classList.remove('is-drop-target'));
        zone.addEventListener('drop', (event) => {
            event.preventDefault();
            zone.classList.remove('is-drop-target');
            const select = dragged && dragged.querySelector('select[name="table_id"]');
            if (!select || select.value === zone.getAttribute('data-drop-table')) return;
            select.value = zone.getAttribute('data-drop-table');
            select.form.requestSubmit();
        });
    });
    // Venue layout: drag a piece, or focus it and use the arrow keys (Shift moves further). Each
    // move is saved with fetch; the server keeps it inside the room and answers the final spot.
    const plan = document.querySelector('svg[data-layout-editable]');
    if (plan && window.fetch && plan.getScreenCTM) {
        const room = { width: Number(plan.dataset.roomWidth), depth: Number(plan.dataset.roomDepth) };
        const tokenInput = document.querySelector('input[name="_csrf"]');
        const failed = document.querySelector('[data-layout-error]');
        const KEY_STEP = 0.5;
        const KEY_STEP_LARGE = 5;
        const KEY_SAVE_DELAY_MS = 500;
        const snap = (value) => Math.round(value * 2) / 2;
        const positionOf = (piece) => {
            const match = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(piece.getAttribute('transform') || '');
            return match ? { x: Number(match[1]), y: Number(match[2]) } : { x: 0, y: 0 };
        };
        // The same rule as clampToRoom in src/validators/layout.js, so pieces don't jump on save.
        const inside = (piece, x, y) => {
            const radians = (Number(piece.dataset.rotation) * Math.PI) / 180;
            const cos = Math.abs(Math.cos(radians));
            const sin = Math.abs(Math.sin(radians));
            const width = Number(piece.dataset.width);
            const depth = Number(piece.dataset.depth);
            const halfX = (width * cos + depth * sin) / 2;
            const halfY = (width * sin + depth * cos) / 2;
            const fit = (value, half, size) =>
                half * 2 >= size ? size / 2 : Math.min(Math.max(value, half), size - half);
            return { x: snap(fit(x, halfX, room.width)), y: snap(fit(y, halfY, room.depth)) };
        };
        const place = (piece, position) => {
            piece.setAttribute('transform', 'translate(' + position.x + ' ' + position.y + ')');
            const id = piece.getAttribute('data-piece-id');
            const form = document.querySelector('[data-piece-form="' + id + '"]');
            if (form) {
                form.elements.x.value = position.x;
                form.elements.y.value = position.y;
            }
            const meta = document.querySelector('[data-piece-meta="' + id + '"]');
            if (meta)
                meta.textContent = meta
                    .getAttribute('data-template')
                    .replace('{x}', position.x)
                    .replace('{y}', position.y);
        };
        // Each piece remembers its latest save, so an older reply arriving late can't move it back.
        const latestSave = new WeakMap();
        const save = (piece) => {
            const position = positionOf(piece);
            const attempt = (latestSave.get(piece) || 0) + 1;
            latestSave.set(piece, attempt);
            fetch('/layout/items/' + piece.getAttribute('data-piece-id') + '/move', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({ _csrf: tokenInput ? tokenInput.value : '', x: position.x, y: position.y })
            })
                .then((response) =>
                    response.ok ? response.json() : Promise.reject(new Error(String(response.status)))
                )
                .then((saved) => {
                    if (latestSave.get(piece) !== attempt) return;
                    place(piece, saved);
                    if (failed) failed.hidden = true;
                })
                .catch(() => {
                    if (failed && latestSave.get(piece) === attempt) failed.hidden = false;
                });
        };
        const toPlan = (event) => {
            const point = plan.createSVGPoint();
            point.x = event.clientX;
            point.y = event.clientY;
            return point.matrixTransform(plan.getScreenCTM().inverse());
        };

        let drag = null;
        plan.querySelectorAll('[data-piece-id]').forEach((piece) => {
            piece.addEventListener('pointerdown', (event) => {
                if (event.button !== 0) return;
                const start = toPlan(event);
                const position = positionOf(piece);
                drag = { piece, dx: start.x - position.x, dy: start.y - position.y, moved: false };
                // Drawn last, so the piece being moved stays on top. Re-inserting a node releases
                // pointer capture, so this comes before capturing.
                piece.parentNode.appendChild(piece);
                piece.setPointerCapture(event.pointerId);
                piece.classList.add('is-dragging');
            });
            piece.addEventListener('pointermove', (event) => {
                if (!drag || drag.piece !== piece) return;
                const point = toPlan(event);
                place(piece, inside(piece, point.x - drag.dx, point.y - drag.dy));
                drag.moved = true;
            });
            const end = () => {
                if (!drag || drag.piece !== piece) return;
                piece.classList.remove('is-dragging');
                if (drag.moved) save(piece);
                drag = null;
            };
            piece.addEventListener('pointerup', end);
            piece.addEventListener('pointercancel', end);

            let keyTimer = null;
            piece.addEventListener('keydown', (event) => {
                const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
                const moves = {
                    ArrowLeft: [-step, 0],
                    ArrowRight: [step, 0],
                    ArrowUp: [0, -step],
                    ArrowDown: [0, step]
                };
                const move = moves[event.key];
                if (!move) return;
                event.preventDefault();
                const position = positionOf(piece);
                place(piece, inside(piece, position.x + move[0], position.y + move[1]));
                clearTimeout(keyTimer);
                keyTimer = setTimeout(() => save(piece), KEY_SAVE_DELAY_MS);
            });
        });
    }

    // Offline event day -------------------------------------------------------------------------
    const body = document.body;
    // A page older than this when it loads came from the saved copy, not the network.
    const SAVED_COPY_AGE_MS = 10 * 60 * 1000;
    const WORKER_REPLY_TIMEOUT_MS = 20000;
    const renderedAt = new Date(body.getAttribute('data-rendered-at'));
    const isSavedCopy =
        body.hasAttribute('data-saved-copy') ||
        (!Number.isNaN(renderedAt.getTime()) && Date.now() - renderedAt.getTime() > SAVED_COPY_AGE_MS);

    // In the page language and the wedding's time zone, so it reads like the schedule beside it.
    const formatSavedTime = (date) =>
        window.FPTickQueue && window.FPTickQueue.savedTimeText
            ? window.FPTickQueue.savedTimeText(date, new Date(), {
                  lang: document.documentElement.lang,
                  timeZone: body.getAttribute('data-time-zone') || undefined
              })
            : date.toLocaleString();

    const banner = document.querySelector('[data-offline-banner]');
    const showBanner = () => {
        if (!banner) return;
        banner.hidden = navigator.onLine && !isSavedCopy;
        const time = banner.querySelector('[data-saved-time]');
        if (time && !Number.isNaN(renderedAt.getTime())) {
            time.dateTime = renderedAt.toISOString();
            time.textContent = formatSavedTime(renderedAt);
        }
    };
    showBanner();
    window.addEventListener('online', showBanner);
    window.addEventListener('offline', showBanner);

    // Day-of ticks can be kept on this device while offline and sent later (see below), so their
    // forms stay usable; every other form on a saved copy or offline is switched off.
    const tickQueue = window.FPTickQueue;
    const weddingId = body.getAttribute('data-wedding');
    const storage = (() => {
        try {
            return window.localStorage;
        } catch {
            return null; // storage blocked (private mode in some browsers): ticks need a connection
        }
    })();
    const canQueueTicks = Boolean(
        tickQueue && storage && weddingId && body.hasAttribute('data-offline') && window.fetch
    );

    // A form on a saved copy would act on an old page (and offline it cannot be sent at all).
    const connectionForms = Array.from(document.querySelectorAll('[data-needs-connection]')).filter(
        (form) => !(canQueueTicks && form.hasAttribute('data-offline-queue'))
    );
    const connectionHint = document.querySelector('[data-connection-hint]');
    if (connectionHint && canQueueTicks) connectionHint.textContent = connectionHint.getAttribute('data-queue-text');
    const updateConnectionForms = () => {
        const blocked = isSavedCopy || !navigator.onLine;
        connectionForms.forEach((form) => {
            form.querySelectorAll('button, input').forEach((control) => {
                if (control.type !== 'hidden') control.disabled = blocked;
            });
        });
        if (connectionHint) connectionHint.classList.toggle('notice', blocked);
    };
    if (connectionForms.length > 0) {
        updateConnectionForms();
        window.addEventListener('online', updateConnectionForms);
        window.addEventListener('offline', updateConnectionForms);
    }
    if (connectionHint && canQueueTicks) {
        const updateHint = () => connectionHint.classList.toggle('notice', isSavedCopy || !navigator.onLine);
        updateHint();
        window.addEventListener('online', updateHint);
        window.addEventListener('offline', updateHint);
    }

    // Offline day-of ticks ----------------------------------------------------------------------
    // Without a connection (or on a saved copy), a tick is kept in this device's storage and shown
    // as "waiting to send". On any signed-in page of the same wedding with a connection, the queue
    // is sent through the same form route a tick uses online, with a fresh form token. The server
    // treats a tick as "set to done/not done", so sending one twice changes nothing.
    if (canQueueTicks) {
        const KEY = tickQueue.queueKey(weddingId);
        const RETRY_MS = 30000;
        // A tick sent with a connection that gets no answer by then waits with the others.
        const ONLINE_TICK_TIMEOUT_MS = 15000;
        const SENT_NOTE = 'fp-dayof-sent';
        const readQueue = () => tickQueue.parseQueue(storage.getItem(KEY), Date.now());
        const writeQueue = (queue) => {
            try {
                if (Object.keys(queue).length === 0) storage.removeItem(KEY);
                else storage.setItem(KEY, JSON.stringify(queue));
                return true;
            } catch {
                return false; // storage full or blocked
            }
        };

        const list = document.querySelector('[data-dayof-list]');
        const progress = document.querySelector('[data-dayof-progress]');
        const queueStatus = document.querySelector('[data-dayof-queue-status]');
        const rows = list ? Array.from(list.querySelectorAll('li[data-item-id]')) : [];
        // What the server last said about each item (the page as rendered).
        const pageState = rows.map((row) => ({
            id: row.getAttribute('data-item-id'),
            done: row.classList.contains('dayof__item--done')
        }));

        let said = '';
        const say = (key, count) => {
            if (!queueStatus) return;
            said = key;
            const one = queueStatus.getAttribute(`data-${key}-one`);
            const text = count === 1 && one ? one : queueStatus.getAttribute(`data-${key}`) || '';
            queueStatus.textContent = text.replace('{count}', String(count));
            queueStatus.hidden = text === '';
        };

        // The Done chip comes before "Waiting to send", as the server renders it; each chip keeps
        // the one space before it, so ticking back and forth leaves no stray gaps.
        const tagIn = (title, className, text) => {
            let tag = title.querySelector(`.${className}`);
            if (!text) {
                if (tag) {
                    const gap = tag.previousSibling;
                    if (gap && gap.nodeType === Node.TEXT_NODE && gap.textContent.trim() === '') gap.remove();
                    tag.remove();
                }
                return;
            }
            if (!tag) {
                tag = document.createElement('span');
                tag.className = `tag ${className}`;
                const pending = className === 'tag--done' ? title.querySelector('.tag--pending') : null;
                const gap = document.createTextNode(' ');
                if (pending) {
                    const pendingGap = pending.previousSibling;
                    const before = pendingGap && pendingGap.nodeType === Node.TEXT_NODE ? pendingGap : pending;
                    title.insertBefore(gap, before);
                    title.insertBefore(tag, before);
                } else title.append(gap, tag);
            }
            tag.textContent = text;
        };

        // "Tapped at 7:42 PM" under a done item. A tick waiting on this device shows its own tap
        // time, which is the time the server keeps once it is sent (CLD-053); an item the page
        // already shows as done keeps the server's time, since ticking it again changes nothing.
        const showTapped = (row, title, item, queue, serverDone) => {
            let line = row.querySelector('[data-tapped]');
            if (serverDone && line) {
                line.hidden = !item.done; // an undo waiting to send hides it; ticking again shows it
                return;
            }
            const entry = queue[item.id];
            if (!item.done || !entry || !title) {
                if (line) line.remove();
                return;
            }
            if (!line) {
                line = document.createElement('p');
                line.className = 'item-meta dayof__tapped';
                line.setAttribute('data-tapped', '');
                title.after(line);
            }
            line.textContent = (list.getAttribute('data-tapped-at') || '').replace(
                '{time}',
                formatSavedTime(new Date(entry.at))
            );
        };

        /** Shows the list as the page plus the ticks waiting on this device. */
        const render = () => {
            if (!list) return;
            const queue = readQueue();
            const view = tickQueue.applyQueue(pageState, queue);
            view.items.forEach((item, index) => {
                const row = rows[index];
                const title = row.querySelector('.dayof__title');
                // The title's own text, before any Done or "Waiting to send" chip.
                const name = title && title.firstChild ? title.firstChild.textContent.trim() : '';
                const isNext = item.id === view.nextId;
                row.classList.toggle('dayof__item--done', item.done);
                row.classList.toggle('dayof__item--next', isNext);
                if (isNext) row.setAttribute('aria-current', 'step');
                else row.removeAttribute('aria-current');
                const bodyEl = row.querySelector('.dayof__body');
                let badge = row.querySelector('.dayof__badge');
                if (isNext && !badge && bodyEl) {
                    badge = document.createElement('p');
                    badge.className = 'dayof__badge';
                    badge.textContent = list.getAttribute('data-next');
                    bodyEl.prepend(badge);
                } else if (!isNext && badge) badge.remove();
                if (title) {
                    tagIn(title, 'tag--done', item.done ? list.getAttribute('data-done') : '');
                    tagIn(title, 'tag--pending', item.pending ? list.getAttribute('data-pending') : '');
                }
                showTapped(row, title, item, queue, pageState[index].done);
                const form = row.querySelector('form[data-offline-queue]');
                if (form) {
                    form.querySelector('input[name="done"]').value = item.done ? '0' : '1';
                    const button = form.querySelector('button[type="submit"]');
                    const label = item.done ? 'undo' : 'mark-done';
                    button.textContent = list.getAttribute(`data-${label}`);
                    button.setAttribute(
                        'aria-label',
                        (list.getAttribute(`data-${label}-named`) || '').replace('{name}', name)
                    );
                    button.classList.toggle('btn-primary', !item.done);
                    button.classList.toggle('btn-ghost', item.done);
                }
            });
            if (progress) {
                progress.textContent = (progress.getAttribute('data-dayof-progress') || '')
                    .replace('{done}', String(view.doneCount))
                    .replace('{total}', String(view.items.length));
                if (!view.nextId) {
                    const strong = document.createElement('strong');
                    strong.textContent = progress.getAttribute('data-all-done');
                    progress.append(' · ', strong);
                }
            }
            const waiting = Object.keys(readQueue()).length;
            // "Sign in again" stays until a send works: it is the one thing that unblocks the queue.
            if (waiting > 0 && said !== 'sign-in') say('queued', waiting);
            else if (said === 'queued') say('none', 0); // no such text: hides the status
        };

        let sending = false;
        /** Sends the waiting ticks. Resolves with how many were sent. */
        const send = async () => {
            if (sending || !navigator.onLine) return 0;
            const queue = readQueue();
            const ids = Object.keys(queue);
            if (ids.length === 0) return 0;
            sending = true;
            const handled = [];
            let sent = 0;
            let refused = 0;
            try {
                // A fresh page gives a current form token, and shows the session and wedding are
                // still the ones the ticks were made in.
                const page = await fetch('/schedule/day?updated=1', {
                    credentials: 'same-origin',
                    headers: { 'X-FP-Background': '1' }
                });
                if (tickQueue.outcomeOf(page) === 'signIn') {
                    say('sign-in', ids.length);
                    return 0;
                }
                if (!page.ok || page.headers.get('X-FP-Wedding') !== weddingId) return 0;
                const token = tickQueue.csrfFrom(await page.text());
                for (const id of ids) {
                    const entry = queue[id];
                    let outcome = 'refused';
                    if (token) {
                        // The tap time, so a tick sent late keeps the time it was made (CLD-053).
                        const form = new URLSearchParams({
                            _csrf: token,
                            done: entry.done ? '1' : '0',
                            tapped_at: String(entry.at)
                        });
                        const response = await fetch(`/schedule/${id}/done`, {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'X-FP-Background': '1' },
                            body: form
                        });
                        outcome = tickQueue.outcomeOf(response);
                    }
                    if (outcome === 'signIn') {
                        say('sign-in', ids.length - handled.length);
                        break;
                    }
                    if (outcome === 'retry') break;
                    handled.push({ id, at: entry.at });
                    if (outcome === 'sent') sent += 1;
                    else refused += 1;
                }
            } catch {
                // Still no real connection (venue Wi-Fi without internet): try again later.
            } finally {
                writeQueue(tickQueue.removeHandled(readQueue(), handled));
                sending = false;
            }
            if (refused > 0) say('refused', refused);
            return sent;
        };

        const sendAndRefresh = () =>
            send().then((sent) => {
                if (sent === 0) {
                    if (list) render(); // refused ticks lose their "waiting to send" tag
                    return;
                }
                if (list) {
                    // Show the server's list now (with anyone else's ticks), saying what was sent.
                    try {
                        window.sessionStorage.setItem(SENT_NOTE, String(sent));
                    } catch {
                        // No note then; the list itself shows the ticks.
                    }
                    window.location.replace('/schedule/day?updated=1');
                }
            });

        if (list) {
            const sentBefore = (() => {
                try {
                    const note = window.sessionStorage.getItem(SENT_NOTE);
                    window.sessionStorage.removeItem(SENT_NOTE);
                    return Number(note) || 0;
                } catch {
                    return 0;
                }
            })();
            if (sentBefore > 0) say('sent', sentBefore);
            if (Object.keys(readQueue()).length > 0) render();
            /**
             * Sends a tick made with a connection at once, with this page's form token. The tick
             * is already in the queue, so a request that fails (weak signal, venue Wi-Fi without
             * internet) leaves it "waiting to send" instead of landing on the offline page.
             */
            const sendNow = async (form, body, itemId, entry) => {
                sending = true;
                let outcome = 'retry';
                try {
                    const response = await fetch(form.action, {
                        method: 'POST',
                        credentials: 'same-origin',
                        // Keeps the success message for the page loaded next (it is also logged).
                        headers: { 'X-FP-Background': '1' },
                        body,
                        signal: window.AbortSignal?.timeout ? AbortSignal.timeout(ONLINE_TICK_TIMEOUT_MS) : undefined
                    });
                    outcome = tickQueue.outcomeOf(response);
                } catch {
                    // No answer: kept for the retries below. Sending it again changes nothing.
                } finally {
                    sending = false;
                }
                if (outcome === 'sent') {
                    writeQueue(tickQueue.removeHandled(readQueue(), [{ id: itemId, at: entry.at }]));
                    const view = tickQueue.applyQueue(pageState, readQueue());
                    const target = new URL(tickQueue.pageAfterTick(view, itemId, entry.done), window.location.href);
                    // A change of #fragment alone would only scroll, not load the server's list.
                    if (target.pathname + target.search === window.location.pathname + window.location.search) {
                        window.history.replaceState(null, '', target.href);
                        window.location.reload();
                    } else window.location.replace(target.href);
                    return;
                }
                if (outcome === 'signIn') {
                    say('sign-in', Object.keys(readQueue()).length);
                    return;
                }
                render();
                // Refused with this page's token: try once with a fresh one, which drops the tick
                // and says so if it is refused again.
                if (outcome === 'refused') sendAndRefresh();
            };

            list.addEventListener('submit', (event) => {
                const form = event.target.closest('form[data-offline-queue]');
                if (!form) return;
                const row = form.closest('li[data-item-id]');
                const itemId = row.getAttribute('data-item-id');
                const done = form.querySelector('input[name="done"]').value === '1';
                if (!writeQueue(tickQueue.addTick(readQueue(), itemId, done, Date.now()))) return; // could not keep it: let the form go, and the offline page explain
                event.preventDefault();
                // Read before render(), which turns the form into the opposite action.
                const formBody = new URLSearchParams(new FormData(form));
                formBody.set('tapped_at', String(readQueue()[itemId].at));
                render();
                const online = navigator.onLine && !isSavedCopy;
                // While other ticks are being sent this one waits its turn (the retries send it).
                if (online && !sending) sendNow(form, formBody, itemId, readQueue()[itemId]);
                else sendAndRefresh();
            });
        }
        sendAndRefresh();
        window.addEventListener('online', sendAndRefresh);
        window.setInterval(() => {
            if (Object.keys(readQueue()).length > 0) sendAndRefresh();
        }, RETRY_MS);
    }

    // Right after sign-out: nothing saved for offline stays on this device for the next person,
    // including day-of ticks that were never sent (they would be sent as whoever signs in next).
    if (body.hasAttribute('data-signed-out')) {
        try {
            Object.keys(window.localStorage)
                .filter((key) => key.startsWith('fp-dayof-queue:'))
                .forEach((key) => window.localStorage.removeItem(key));
        } catch {
            // Storage blocked: nothing was kept either.
        }
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker
                .getRegistrations()
                .then((registrations) => registrations.forEach((registration) => registration.unregister()))
                .catch(() => {});
        }
        if ('caches' in window) {
            caches
                .keys()
                .then((names) =>
                    Promise.all(names.filter((name) => name.startsWith('fp-')).map((name) => caches.delete(name)))
                )
                .catch(() => {});
        }
    }

    // Day-of mode says plainly whether it will work without signal (REQ-005). Without JavaScript
    // nothing is saved for offline either, so the status stays hidden.
    const offlineStatus = document.querySelector('[data-offline-status]');
    const workerAvailable = body.hasAttribute('data-offline') && 'serviceWorker' in navigator;
    const showOfflineStatus = (state, date) => {
        if (!offlineStatus) return;
        const text = offlineStatus.getAttribute(`data-text-${state}`) || '';
        const time = date && !Number.isNaN(date.getTime()) ? formatSavedTime(date) : '';
        offlineStatus.textContent = text.replace('{time}', time);
        offlineStatus.setAttribute('data-state', state);
        offlineStatus.hidden = text === '';
    };
    if (offlineStatus) {
        if (isSavedCopy || !navigator.onLine) showOfflineStatus('offline', renderedAt);
        else if (!workerAvailable) showOfflineStatus('unsupported');
        window.addEventListener('offline', () => showOfflineStatus('offline', renderedAt));
    }

    if (workerAvailable) {
        /** Sends a message to the active worker; resolves with its reply, or null on timeout. */
        const ask = (message) =>
            navigator.serviceWorker.ready.then(
                (registration) =>
                    new Promise((resolve) => {
                        if (!registration.active) return resolve(null);
                        const channel = new MessageChannel();
                        const timer = window.setTimeout(() => resolve(null), WORKER_REPLY_TIMEOUT_MS);
                        channel.port1.onmessage = (event) => {
                            window.clearTimeout(timer);
                            resolve(event.data);
                        };
                        registration.active.postMessage(message, [channel.port2]);
                    })
            );

        const saveButton = document.querySelector('[data-save-offline]');
        const registered = navigator.serviceWorker.register('/sw.js');
        registered
            .then(() => {
                if (!saveButton || isSavedCopy) return;
                const status = document.querySelector('[data-save-offline-status]');
                const failed = document.querySelector('[data-save-offline-failed]');
                const hint = document.querySelector('[data-save-offline-hint]');
                const pages = () => [
                    '/schedule',
                    '/schedule?print=1',
                    '/layout',
                    '/vendors',
                    ...Array.from(document.querySelectorAll('a[data-offline-page]'), (link) =>
                        link.getAttribute('href')
                    )
                ];
                const save = () => {
                    saveButton.setAttribute('aria-busy', 'true');
                    ask({ type: 'save', urls: pages() }).then((reply) => {
                        saveButton.removeAttribute('aria-busy');
                        // Only a stored schedule counts: Wi-Fi without internet "succeeds" with nothing saved.
                        const saved = Boolean(reply && reply.type === 'saved' && reply.schedule);
                        if (status) {
                            status.querySelector('time').textContent = formatSavedTime(new Date());
                            status.hidden = !saved;
                        }
                        if (failed) failed.hidden = saved;
                    });
                };
                saveButton.hidden = false;
                if (hint) hint.hidden = false;
                saveButton.addEventListener('click', save);
                save();
            })
            .catch(() => {});

        if (offlineStatus) {
            // A copy older than the page on screen (a tick lands on ?updated=1, which is never
            // stored) is saved again, so what works without signal is what was last seen. The
            // saved copy's Date header is whole seconds, hence the margin.
            const STALE_COPY_MS = 2000;
            const page = window.location.pathname;
            const showSaved = (status) => {
                if (status && status.saved && status.savedAt) showOfflineStatus('ready', new Date(status.savedAt));
                else showOfflineStatus('failed');
            };
            const checkStatus = () => {
                if (isSavedCopy || !navigator.onLine) return;
                registered
                    .then(() => ask({ type: 'status', url: page }))
                    .then((status) => {
                        const savedAt = status && status.savedAt ? new Date(status.savedAt) : null;
                        const stale = !savedAt || renderedAt.getTime() - savedAt.getTime() > STALE_COPY_MS;
                        if (status && status.saved && !stale) return showSaved(status);
                        showOfflineStatus('saving');
                        return ask({ type: 'save', urls: [page] })
                            .then(() => ask({ type: 'status', url: page }))
                            .then(showSaved);
                    })
                    .catch(() => showOfflineStatus('failed'));
            };
            checkStatus();
            window.addEventListener('online', checkStatus);
        }
    }
    // Settings: sections fold (plain <details>) and can be reordered up and down by their handle;
    // cards move anywhere, within or between sections, and resize by the grip in their bottom
    // corner. Pointer drag, or focus a handle or grip and use the arrow keys. After a change the
    // arrange form is filled in from the page and sent with fetch, so the arrangement is the one
    // people see; without JavaScript that same form does the work.
    const sectionsRoot = document.querySelector('[data-settings-sections]');
    const layoutForm = document.querySelector('form[data-layout-form]');
    if (sectionsRoot && layoutForm && window.fetch && window.URLSearchParams) {
        const status = document.querySelector('[data-layout-status]');
        const SAVE_DELAY_MS = 400;
        let saveTimer = null;
        const failure = document.querySelector('[data-layout-failed]');
        const announce = function (key, vars) {
            if (!status) return;
            status.textContent = '';
            let text = status.getAttribute(key) || '';
            Object.keys(vars || {}).forEach(function (name) {
                text = text.split('{' + name + '}').join(String(vars[name]));
            });
            // A fresh text node each time, so screen readers repeat the same message.
            setTimeout(function () {
                status.textContent = text;
            }, 50);
        };
        const sections = function () {
            return Array.prototype.slice.call(sectionsRoot.querySelectorAll(':scope > [data-settings-section]'));
        };
        const fillForm = function () {
            sections().forEach(function (section, sectionIndex) {
                const id = section.getAttribute('data-settings-section');
                const order = layoutForm.querySelector('[data-layout-section-order="' + id + '"]');
                if (order) order.value = sectionIndex;
                section.querySelectorAll('[data-settings-card]').forEach(function (card, cardIndex) {
                    const cardId = card.getAttribute('data-settings-card');
                    const where = layoutForm.querySelector('[data-layout-card-section="' + cardId + '"]');
                    const position = layoutForm.querySelector('[data-layout-card-order="' + cardId + '"]');
                    if (where) where.value = id;
                    if (position) position.value = cardIndex;
                });
            });
        };
        // A newer arrangement replaces one still on its way, so an older save can't land last.
        let inFlight = null;
        const showFailure = function (failed) {
            if (failure) failure.hidden = !failed;
        };
        const save = function () {
            fillForm();
            clearTimeout(saveTimer);
            saveTimer = setTimeout(function () {
                if (inFlight) inFlight.abort();
                const controller = window.AbortController ? new AbortController() : null;
                inFlight = controller;
                fetch(layoutForm.action, {
                    method: 'POST',
                    headers: { Accept: 'application/json' },
                    credentials: 'same-origin',
                    body: new URLSearchParams(new FormData(layoutForm)),
                    signal: controller ? controller.signal : undefined
                })
                    .then(function (response) {
                        if (inFlight === controller) inFlight = null;
                        showFailure(!response.ok);
                        announce(response.ok ? 'data-saved' : 'data-failed');
                    })
                    .catch(function (error) {
                        if (error && error.name === 'AbortError') return;
                        if (inFlight === controller) inFlight = null;
                        showFailure(true);
                        announce('data-failed');
                    });
            }, SAVE_DELAY_MS);
        };
        // "Moved Profile to Account, place 2 of 3." or "Moved the Wedding section to place 1 of 4."
        const announceMove = function (item) {
            if (item.matches('[data-settings-section]')) {
                const all = sections();
                announce('data-moved-section', {
                    name: nameOf(item),
                    position: all.indexOf(item) + 1,
                    total: all.length
                });
                return;
            }
            const section = item.closest('[data-settings-section]');
            const cards = Array.prototype.slice.call(
                cardsOf(section).querySelectorAll(':scope > [data-settings-card]')
            );
            announce('data-moved', {
                name: nameOf(item),
                section: nameOf(section),
                position: cards.indexOf(item) + 1,
                total: cards.length
            });
        };
        const itemOf = function (handle) {
            return handle.getAttribute('data-drag-handle') === 'section'
                ? handle.closest('[data-settings-section]')
                : handle.closest('[data-settings-card]');
        };
        const nameOf = function (item) {
            const title = item.matches('[data-settings-section]')
                ? item.querySelector('.settings-section__title')
                : item.querySelector('.card-title');
            return title ? title.textContent.trim() : '';
        };
        const cardsOf = function (section) {
            return section.querySelector('[data-section-cards]');
        };
        // Sections a pointer drag opened on its way, folded again if the drag is cancelled.
        let openedByDrag = [];
        const openSection = function (section) {
            const fold = section.querySelector('details');
            if (!fold || fold.open) return;
            fold.open = true;
            if (drag) openedByDrag.push(fold);
        };

        // Keyboard: sections go up and down; cards go back and forth within a section with any
        // arrow, and Shift+Up/Down sends them to the end of the section above or the start of the one below.
        const moveByKey = function (item, key, shift) {
            const isSection = item.matches('[data-settings-section]');
            const back = key === 'ArrowUp' || key === 'ArrowLeft';
            if (isSection) {
                if (key !== 'ArrowUp' && key !== 'ArrowDown') return false;
                const other = back ? item.previousElementSibling : item.nextElementSibling;
                if (!other) return true;
                sectionsRoot.insertBefore(item, back ? other : other.nextElementSibling);
                return true;
            }
            const section = item.closest('[data-settings-section]');
            if (shift && (key === 'ArrowUp' || key === 'ArrowDown')) {
                const target = back ? section.previousElementSibling : section.nextElementSibling;
                if (!target) return true;
                openSection(target);
                const list = cardsOf(target);
                if (back) list.appendChild(item);
                else list.insertBefore(item, list.firstElementChild);
                return true;
            }
            const other = back ? item.previousElementSibling : item.nextElementSibling;
            if (other) {
                item.parentNode.insertBefore(item, back ? other : other.nextElementSibling);
                return true;
            }
            // At the edge of a section: carry on into the next one.
            const target = back ? section.previousElementSibling : section.nextElementSibling;
            if (!target) return true;
            openSection(target);
            const list = cardsOf(target);
            if (back) list.appendChild(item);
            else list.insertBefore(item, list.firstElementChild);
            return true;
        };

        // Smooth, but still on the grid: a dragged card or section floats under the pointer while a
        // dashed placeholder shows the place it will settle into, other cards slide out of the way,
        // and on release it glides into that place. Widths follow the pointer while resizing and
        // settle on the nearest of 12 columns. All of it is skipped for people who reduce motion.
        const reduceMotion =
            !Element.prototype.animate ||
            (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        const SETTLE_MS = 160;
        const allCards = function () {
            return Array.prototype.slice.call(sectionsRoot.querySelectorAll('[data-settings-card]'));
        };
        // Runs a change of places, then slides each element from where it was to where it is now.
        const slide = function (elements, change) {
            if (reduceMotion) {
                change();
                return;
            }
            const before = elements.map(function (element) {
                return element.getBoundingClientRect();
            });
            change();
            elements.forEach(function (element, index) {
                const now = element.getBoundingClientRect();
                const was = before[index];
                // Hidden in a folded section before or after: nothing to slide from or to.
                if (!was.width || !now.width) return;
                const dx = was.left - now.left;
                const dy = was.top - now.top;
                if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
                element.animate([{ transform: 'translate(' + dx + 'px, ' + dy + 'px)' }, { transform: 'none' }], {
                    duration: SETTLE_MS,
                    easing: 'ease-out'
                });
            });
        };
        const glideFrom = function (element, from) {
            if (reduceMotion) return;
            const now = element.getBoundingClientRect();
            const dx = from.left - now.left;
            const dy = from.top - now.top;
            if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
            element.animate([{ transform: 'translate(' + dx + 'px, ' + dy + 'px)' }, { transform: 'none' }], {
                duration: SETTLE_MS,
                easing: 'ease-out'
            });
        };

        // Pointer drag. What is saved is the placeholder's place, which is what people see.
        let drag = null;
        const placeCard = function (placeholder, x, y) {
            const under = document.elementFromPoint(x, y);
            if (!under) return;
            let list = under.closest('[data-section-cards]');
            if (!list) {
                // Over a folded section's heading: drop at the end of it, opening it.
                const section = under.closest('[data-settings-section]');
                if (!section || section.contains(placeholder)) return;
                openSection(section);
                list = cardsOf(section);
            }
            const others = Array.prototype.slice.call(list.querySelectorAll(':scope > [data-settings-card]'));
            let before = null;
            for (let i = 0; i < others.length; i += 1) {
                const box = others[i].getBoundingClientRect();
                const sameRow = y >= box.top && y <= box.bottom;
                if (y < box.top || (sameRow && x < box.left + box.width / 2)) {
                    before = others[i];
                    break;
                }
            }
            if (before !== placeholder.nextElementSibling || list !== placeholder.parentNode) {
                slide(allCards(), function () {
                    list.insertBefore(placeholder, before);
                });
            }
            document.querySelectorAll('.is-drop-target').forEach(function (element) {
                if (element !== list) element.classList.remove('is-drop-target');
            });
            list.classList.add('is-drop-target');
        };
        const placeSection = function (placeholder, y) {
            const others = sections();
            let before = null;
            for (let i = 0; i < others.length; i += 1) {
                const box = others[i].getBoundingClientRect();
                if (y < box.top + box.height / 2) {
                    before = others[i];
                    break;
                }
            }
            if (before !== placeholder.nextElementSibling) {
                slide(others, function () {
                    sectionsRoot.insertBefore(placeholder, before);
                });
            }
        };
        // Lifts the item out of the page (so the lists hold only the placeholder) and pins it
        // where it was, from where it follows the pointer.
        const startFloat = function (d) {
            const item = d.item;
            const box = item.getBoundingClientRect();
            const placeholder = document.createElement('div');
            placeholder.className = 'layout-placeholder';
            placeholder.setAttribute('aria-hidden', 'true');
            if (!d.isSection) placeholder.setAttribute('data-width', item.getAttribute('data-width') || '');
            placeholder.style.height = box.height + 'px';
            item.parentNode.insertBefore(placeholder, item);
            d.placeholder = placeholder;
            d.offsetX = d.startX - box.left;
            d.offsetY = d.startY - box.top;
            d.left = box.left;
            item.style.width = box.width + 'px';
            item.style.left = box.left + 'px';
            item.style.top = box.top + 'px';
            item.classList.add('is-floating');
            document.body.appendChild(item);
            document.body.classList.add('is-layout-dragging');
        };
        const EDGE_PX = 48;
        const scrollNearEdge = function (y) {
            if (y < EDGE_PX) window.scrollBy(0, -Math.ceil((EDGE_PX - y) / 2));
            else if (y > window.innerHeight - EDGE_PX)
                window.scrollBy(0, Math.ceil((y - window.innerHeight + EDGE_PX) / 2));
        };
        const endDrag = function (cancelled) {
            if (!drag) return;
            const done = drag;
            drag = null;
            document.body.classList.remove('is-layout-dragging');
            document.querySelectorAll('.is-drop-target').forEach(function (element) {
                element.classList.remove('is-drop-target');
            });
            const opened = openedByDrag;
            if (!done.placeholder) {
                openedByDrag = [];
                return;
            }
            const from = done.item.getBoundingClientRect();
            if (cancelled) {
                done.placeholder.remove();
                done.home.parent.insertBefore(done.item, done.home.next);
                opened.forEach(function (fold) {
                    if (!fold.contains(done.item)) fold.open = false;
                });
            } else {
                done.placeholder.replaceWith(done.item);
            }
            done.item.classList.remove('is-floating');
            done.item.style.width = '';
            done.item.style.left = '';
            done.item.style.top = '';
            openedByDrag = [];
            glideFrom(done.item, from);
            if (cancelled) return;
            announceMove(done.item);
            save();
            done.handle.focus({ preventScroll: true });
        };

        sectionsRoot.querySelectorAll('[data-drag-handle]').forEach(function (handle) {
            handle.hidden = false;
            handle.addEventListener('keydown', function (event) {
                if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].indexOf(event.key) === -1) return;
                const item = itemOf(handle);
                if (!item) return;
                event.preventDefault();
                const before = item.previousElementSibling;
                const parent = item.parentNode;
                let handled = false;
                slide(item.matches('[data-settings-section]') ? sections() : allCards(), function () {
                    handled = moveByKey(item, event.key, event.shiftKey);
                });
                if (!handled) return;
                handle.focus();
                if (item.parentNode !== parent || item.previousElementSibling !== before) {
                    announceMove(item);
                    save();
                }
            });
            handle.addEventListener('pointerdown', function (event) {
                if (event.button !== 0 || drag || resize) return;
                const item = itemOf(handle);
                if (!item) return;
                event.preventDefault();
                drag = {
                    item: item,
                    handle: handle,
                    pointerId: event.pointerId,
                    isSection: item.matches('[data-settings-section]'),
                    home: { parent: item.parentNode, next: item.nextElementSibling },
                    startX: event.clientX,
                    startY: event.clientY,
                    placeholder: null,
                    placedAt: 0
                };
            });
        });

        // Resizing: the grip in a card's bottom corner is a slider of grid columns. Dragging it lets
        // the card follow the pointer exactly (taking as many columns as it needs, so nothing
        // overlaps), and on release it settles on the nearest column count.
        const COLUMNS = 12;
        const widthText = status ? status.getAttribute('data-width-text') || '' : '';
        let resize = null;
        const gridOf = function (list) {
            const style = window.getComputedStyle(list);
            const gap = parseFloat(style.columnGap) || 0;
            const inner = list.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            return { gap: gap, inner: inner, column: (inner - gap * (COLUMNS - 1)) / COLUMNS };
        };
        const columnsIn = function (px, grid) {
            return (px + grid.gap) / (grid.column + grid.gap);
        };
        const clampWidth = function (handle, value) {
            const min = Number(handle.getAttribute('aria-valuemin')) || 1;
            const max = Number(handle.getAttribute('aria-valuemax')) || COLUMNS;
            return Math.min(max, Math.max(min, value));
        };
        // The chosen width, everywhere it shows: the grid, the slider and the arrange form.
        const setWidth = function (card, handle, width) {
            card.setAttribute('data-width', String(width));
            handle.setAttribute('aria-valuenow', String(width));
            if (widthText) handle.setAttribute('aria-valuetext', widthText.replace('{n}', String(width)));
            const select = layoutForm.querySelector(
                '[data-layout-card-width="' + card.getAttribute('data-settings-card') + '"]'
            );
            if (select) select.value = String(width);
        };
        const WIDTH_KEYS = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -3, PageUp: 3 };
        const endResize = function (cancelled) {
            if (!resize) return;
            const done = resize;
            resize = null;
            document.body.classList.remove('is-layout-resizing');
            done.list.classList.remove('is-resizing');
            done.card.classList.remove('is-resizing');
            const from = done.card.getBoundingClientRect().width;
            done.card.style.width = '';
            const width = cancelled
                ? done.startWidth
                : clampWidth(done.handle, Math.round(columnsIn(done.width, done.grid)));
            slide(
                allCards().filter(function (card) {
                    return card !== done.card;
                }),
                function () {
                    if (cancelled) done.card.setAttribute('data-width', String(width));
                    else setWidth(done.card, done.handle, width);
                }
            );
            if (!reduceMotion) {
                const to = done.card.getBoundingClientRect().width;
                if (Math.abs(to - from) >= 1) {
                    done.card.animate([{ width: from + 'px' }, { width: to + 'px' }], {
                        duration: SETTLE_MS,
                        easing: 'ease-out'
                    });
                }
            }
            if (!cancelled && done.moved && String(width) !== String(done.startWidth)) save();
        };
        sectionsRoot.querySelectorAll('[data-resize-handle]').forEach(function (handle) {
            const card = handle.closest('[data-settings-card]');
            if (!card) return;
            handle.hidden = false;
            handle.addEventListener('keydown', function (event) {
                const current = Number(card.getAttribute('data-width')) || COLUMNS;
                let next = current + (WIDTH_KEYS[event.key] || 0);
                if (event.key === 'Home') next = clampWidth(handle, 0);
                else if (event.key === 'End') next = clampWidth(handle, COLUMNS);
                else if (!WIDTH_KEYS[event.key]) return;
                event.preventDefault();
                next = clampWidth(handle, next);
                if (next === current) return;
                slide(allCards(), function () {
                    setWidth(card, handle, next);
                });
                save();
            });
            handle.addEventListener('pointerdown', function (event) {
                if (event.button !== 0 || drag || resize) return;
                event.preventDefault();
                const list = card.parentNode;
                const grid = gridOf(list);
                const box = card.getBoundingClientRect();
                const min = clampWidth(handle, 0);
                resize = {
                    card: card,
                    handle: handle,
                    list: list,
                    grid: grid,
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    startBox: box.width,
                    startWidth: Number(card.getAttribute('data-width')) || COLUMNS,
                    minPx: min * grid.column + (min - 1) * grid.gap,
                    width: box.width,
                    moved: false
                };
                list.style.setProperty('--layout-col', grid.column + 'px');
                list.style.setProperty('--layout-gap', grid.gap + 'px');
                list.classList.add('is-resizing');
                card.classList.add('is-resizing');
                document.body.classList.add('is-layout-resizing');
                handle.focus({ preventScroll: true });
            });
        });
        const followResize = function (event) {
            const r = resize;
            const width = Math.max(r.minPx, Math.min(r.grid.inner, r.startBox + (event.clientX - r.startX)));
            if (Math.abs(width - r.width) < 0.5) return;
            r.moved = true;
            r.width = width;
            r.card.style.width = width + 'px';
            // Enough columns to hold the card as drawn, so it never covers its neighbour.
            const span = String(clampWidth(r.handle, Math.ceil(columnsIn(width, r.grid) - 0.01)));
            if (span !== r.card.getAttribute('data-width')) {
                slide(
                    allCards().filter(function (card) {
                        return card !== r.card;
                    }),
                    function () {
                        r.card.setAttribute('data-width', span);
                    }
                );
            }
        };

        // Followed on the document, not the handle: a dragged item leaves its place in the page,
        // and a browser drops pointer capture from an element taken out of the page.
        document.addEventListener('pointermove', function (event) {
            if (resize && event.pointerId === resize.pointerId) {
                followResize(event);
                return;
            }
            if (!drag || event.pointerId !== drag.pointerId) return;
            if (!drag.placeholder) {
                const DRAG_THRESHOLD_PX = 4;
                if (Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) < DRAG_THRESHOLD_PX)
                    return;
                startFloat(drag);
            }
            drag.item.style.left = (drag.isSection ? drag.left : event.clientX - drag.offsetX) + 'px';
            drag.item.style.top = event.clientY - drag.offsetY + 'px';
            scrollNearEdge(event.clientY);
            // Give the last change of places time to finish sliding before the next one, so the
            // placeholder does not flicker between two places at a boundary.
            const now = Date.now();
            if (now - drag.placedAt < SETTLE_MS) return;
            const placeholder = drag.placeholder;
            const parent = placeholder.parentNode;
            const next = placeholder.nextElementSibling;
            if (drag.isSection) placeSection(placeholder, event.clientY);
            else placeCard(placeholder, event.clientX, event.clientY);
            if (placeholder.parentNode !== parent || placeholder.nextElementSibling !== next) drag.placedAt = now;
        });
        document.addEventListener('pointerup', function (event) {
            if (resize && event.pointerId === resize.pointerId) endResize(false);
            if (drag && event.pointerId === drag.pointerId) endDrag(false);
        });
        document.addEventListener('pointercancel', function (event) {
            if (resize && event.pointerId === resize.pointerId) endResize(true);
            if (drag && event.pointerId === drag.pointerId) endDrag(true);
        });
        document.addEventListener('keydown', function (event) {
            if (event.key !== 'Escape') return;
            if (resize) endResize(true);
            if (drag) endDrag(true);
        });
    }

    // A link to a card inside a folded section (#card-delete, an error summary, the page after a
    // card's form is saved) opens it first, along with any folded part of that card holding the
    // target; a link to a folded section itself (#checklist-save-template) opens that section.
    const openTargetFold = function () {
        if (!location.hash || location.hash.length < 2) return;
        let target = null;
        try {
            target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
        } catch {
            return;
        }
        const folds = [];
        for (let fold = target && target.closest('details:not([open])'); fold;) {
            folds.push(fold);
            fold = fold.parentElement && fold.parentElement.closest('details:not([open])');
        }
        const opens =
            folds[0] === target ||
            folds.some(function (fold) {
                return fold.classList.contains('settings-section__fold');
            });
        if (folds.length > 0 && opens) {
            folds.forEach(function (fold) {
                fold.open = true;
            });
            target.scrollIntoView();
        }
    };
    openTargetFold();
    window.addEventListener('hashchange', openTargetFold);
})();
