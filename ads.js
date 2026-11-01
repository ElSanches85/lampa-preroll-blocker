/*
 * Lampa Preroll Blocker 1.0.0 — MIT
 * Blocks the preroll catalogue and plugin VAST metadata only.
 * Does not change Premium, video.play(), document.createElement(), or timers.
 */
(function (root) {
    'use strict';
    if (root.LampaPrerollBlocker) return;

    var enabled = true;
    var xhrOpen = root.XMLHttpRequest && root.XMLHttpRequest.prototype.open;
    var originalFetch = root.fetch;
    var emptyCatalogue = null;
    var hooked = false;
    var counters = { catalogues: 0, pluginVast: 0 };

    function isCatalogue(input) {
        try {
            var value = typeof input === 'string' ? input : input && input.url;
            if (!value) return false;
            var url = new root.URL(value, root.location.href);
            return /^https?:$/.test(url.protocol) &&
                /^\/api\/ad\/get\/preroll\/?$/.test(url.pathname);
        } catch (error) { return false; }
    }

    // A same-origin Blob produces an ordinary successful JSON XHR response.
    // Returning an empty catalogue avoids the ad manager's retry/error delays.
    function catalogueURL() {
        if (!emptyCatalogue) {
            emptyCatalogue = root.URL.createObjectURL(new root.Blob(
                ['{"ad":[]}'], { type: 'application/json' }
            ));
        }
        return emptyCatalogue;
    }

    function open(method, url) {
        if (enabled && String(method).toUpperCase() === 'GET' && isCatalogue(url)) {
            try {
                var args = Array.prototype.slice.call(arguments);
                args[1] = catalogueURL();
                counters.catalogues++;
                return xhrOpen.apply(this, args);
            } catch (error) {
                // Fail open if this WebView does not support Blob URLs.
                console.warn('LampaPrerollBlocker: XHR fallback', error.message);
            }
        }
        return xhrOpen.apply(this, arguments);
    }

    function fetch(input, options) {
        var method = (options && options.method) || (input && input.method) || 'GET';
        if (enabled && String(method).toUpperCase() === 'GET' && isCatalogue(input) && root.Response) {
            counters.catalogues++;
            return root.Promise.resolve(new root.Response('{"ad":[]}', {
                status: 200, headers: { 'Content-Type': 'application/json' }
            }));
        }
        return originalFetch.apply(this, arguments);
    }

    function stripPluginVast(event) {
        if (!enabled) return;
        var data = event && event.data;
        // Only the advertising URL is removed. The movie URL, player,
        // subtitles, playlist, quality and playback type stay untouched.
        if (data && typeof data === 'object' && data.vast_url) {
            delete data.vast_url;
            counters.pluginVast++;
        }
    }

    function hookPlayer() {
        var lampa = root.Lampa;
        if (!hooked && lampa && lampa.Player && lampa.Player.listener) {
            lampa.Player.listener.follow('create', stripPluginVast);
            hooked = true;
        }
    }

    if (xhrOpen) root.XMLHttpRequest.prototype.open = open;
    if (originalFetch) root.fetch = fetch;
    hookPlayer();
    if (!hooked && root.Lampa && root.Lampa.Listener) {
        root.Lampa.Listener.follow('app', function (event) {
            if (event && event.type === 'ready') hookPlayer();
        });
    }

    root.LampaPrerollBlocker = {
        version: '1.0.0',
        status: function () {
            return { enabled: enabled, playerHook: hooked,
                catalogues: counters.catalogues, pluginVast: counters.pluginVast };
        },
        disable: function () {
            enabled = false;
            if (xhrOpen && root.XMLHttpRequest.prototype.open === open) {
                root.XMLHttpRequest.prototype.open = xhrOpen;
            }
            if (originalFetch && root.fetch === fetch) root.fetch = originalFetch;
        }
    };
    console.info('LampaPrerollBlocker 1.0.0 loaded');
}(window));
