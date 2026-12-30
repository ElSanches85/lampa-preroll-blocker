/*
 * Lampa Preroll Blocker 1.1.0 — MIT
 * Blocks the preroll catalogue, plugin VAST metadata and ad SDK loads.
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
    var counters = { catalogues: 0, pluginVast: 0, sdk: 0 };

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

    var utils, originalLoader;

    // NativeRequest can bypass network hooks. Match advert/ima.js SDK calls only.
    function loadScripts(items, complete, reject, resolve) {
        if (enabled && complete === false && Array.isArray(items) && items.length === 1 &&
            typeof reject === 'function' && typeof resolve === 'function' &&
            typeof items[0] === 'string') {
            var url;
            try { url = new root.URL(items[0], root.location.href); } catch (ignore) {}
            if (url && /^https?:$/.test(url.protocol) &&
                (url.pathname.slice(-20) === '/vender/vast/vast.js' ||
                (url.hostname === 'imasdk.googleapis.com' && url.pathname === '/js/sdkloader/ima3.js'))) {
                counters.sdk++;
                reject(new Error('Ad SDK blocked by LampaPrerollBlocker'));
                return;
            }
        }
        return originalLoader.apply(this, arguments);
    }

    function hookPlayer() {
        var lampa = root.Lampa;
        if (!originalLoader && lampa && lampa.Utils && typeof lampa.Utils.putScriptAsync === 'function') {
            utils = lampa.Utils;
            originalLoader = utils.putScriptAsync;
            try { utils.putScriptAsync = loadScripts; } catch (ignore) { originalLoader = null; }
        }
        if (!hooked && lampa && lampa.Player && lampa.Player.listener) {
            lampa.Player.listener.follow('create', stripPluginVast);
            hooked = true;
        }
    }

    if (xhrOpen) root.XMLHttpRequest.prototype.open = open;
    if (originalFetch) root.fetch = fetch;
    hookPlayer();
    if ((!hooked || !originalLoader) && root.Lampa && root.Lampa.Listener) {
        root.Lampa.Listener.follow('app', function (event) {
            if (event && event.type === 'ready') hookPlayer();
        });
    }

    root.LampaPrerollBlocker = {
        version: '1.1.0',
        status: function () {
            return { enabled: enabled, playerHook: hooked,
                sdk: counters.sdk, catalogues: counters.catalogues, pluginVast: counters.pluginVast };
        },
        disable: function () {
            enabled = false;
            if (utils && utils.putScriptAsync === loadScripts) utils.putScriptAsync = originalLoader;
            if (xhrOpen && root.XMLHttpRequest.prototype.open === open) {
                root.XMLHttpRequest.prototype.open = xhrOpen;
            }
            if (originalFetch && root.fetch === fetch) root.fetch = originalFetch;
        }
    };
    console.info('LampaPrerollBlocker 1.1.0 loaded');
}(window));
