/*
 * Lampa Preroll Blocker 1.2.0 — MIT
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

    var log = [], observer, guards = [], emptyVast;
    var blocked = 0, tags = 0, markers = 0, elements = 0;
    function record(kind) {
        if (!enabled) return;
        if (log.length >= 50) log.shift();
        log.push(Date.now() + ' ' + kind);
    }
    function parse(input) {
        try {
            var value = typeof input === 'string' ? input : input && (input.url || input.href);
            if (value) return new root.URL(value, root.location.href);
        } catch (ignore) {}
    }
    function isTag(input) {
        var url = parse(input);
        return url && /^https?:$/.test(url.protocol) &&
            (/^(?:pubads|securepubads)\.g\.doubleclick\.net$/.test(url.hostname) &&
             url.pathname === '/gampad/ads' && /[?&]output=(?:xml_)?(?:vast|vmap)\d*(?:&|$)/i.test(url.search) ||
             url.hostname === 'an.yandex.ru' && /^\/meta\/\d+\/?$/.test(url.pathname) &&
             /[?&]format=vast(?:&|$)/i.test(url.search));
    }
    var xml = '<VAST version="3.0"></VAST>';
    function isList(input) {
        var url = parse(input);
        return url && /\.m3u8$/i.test(url.pathname);
    }
    function inspect(text) {
        if (!enabled || typeof text !== 'string' || text.length > 262144 || !/^#EXTM3U/.test(text)) return;
        if (/^#EXT-X-(?:CUE-OUT\b|SCTE35\b|DATERANGE:.*(?:SCTE35-OUT|com\.apple\.hls\.interstitial))/mi.test(text)) {
            markers++;
            record('hls:cue');
        }
    }
    function inspectXHR() {
        this.removeEventListener('loadend', inspectXHR);
        try {
            if (enabled && (!this.responseType || this.responseType === 'text')) inspect(this.responseText);
        } catch (ignore) {}
    }
    function inspectResponse(response) {
        try {
            var length = Number(response.headers.get('content-length'));
            if (enabled && length > 0 && length <= 262144 && !response.headers.get('content-encoding'))
                response.clone().text().then(inspect, function () {});
        } catch (ignore) {}
        return response;
    }

    // Only intercept constructors inside Lampa's dedicated preroll container.
    // Both Lampa players handle initialization errors and resume playback.
    function guard(owner, key) {
        if (!owner || typeof Proxy !== 'function' || typeof Reflect === 'undefined') return;
        var original = owner[key];
        if (typeof original !== 'function' || guards.some(function (g) { return g.owner === owner && g.key === key; })) return;
        var wrapper = new Proxy(original, {
            construct: function (target, args, ctor) {
                var node = args[0];
                if (enabled && node && node.classList && node.classList.contains('ad-video-block__vast')) {
                    blocked++;
                    record('blocked:' + key);
                    throw new Error('Preroll blocked');
                }
                return Reflect.construct(target, args, ctor);
            }
        });
        try {
            owner[key] = wrapper;
            guards.push({ owner: owner, key: key, original: original, wrapper: wrapper });
        } catch (ignore) {}
    }
    function guardPlayers() {
        if (!enabled) return;
        guard(root, 'VASTPlayer');
        guard(root.google && root.google.ima, 'AdDisplayContainer');
    }
    function observe() {
        if (observer || !root.MutationObserver || !root.document || !root.document.body) return;
        observer = new root.MutationObserver(function (batch) {
            if (!enabled) return;
            batch.forEach(function (change) {
                Array.prototype.forEach.call(change.addedNodes, function (node) {
                    if (!node.classList) return;
                    if (node.classList.contains('ad-preroll') || node.classList.contains('ad-video-block')) {
                        elements++;
                        record(node.classList.contains('ad-preroll') ? 'ui:preroll' : 'ui:video');
                        guardPlayers();
                    }
                });
            });
        });
        observer.observe(root.document.body, { childList: true });
    }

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
        if (enabled && String(method).toUpperCase() === 'GET' && isTag(url)) {
            try {
                if (!emptyVast) emptyVast = root.URL.createObjectURL(new root.Blob([xml], { type: 'application/xml' }));
                var params = Array.prototype.slice.call(arguments);
                params[1] = emptyVast;
                var result = xhrOpen.apply(this, params);
                tags++;
                record('request:vast');
                return result;
            } catch (ignore) {}
        }
        if (enabled && String(method).toUpperCase() === 'GET' && isCatalogue(url)) {
            try {
                var args = Array.prototype.slice.call(arguments);
                args[1] = catalogueURL();
                counters.catalogues++; record('catalogue');
                return xhrOpen.apply(this, args);
            } catch (error) {
                // Fail open if this WebView does not support Blob URLs.

            }
        }
        var opened = xhrOpen.apply(this, arguments);
        if (this.removeEventListener) this.removeEventListener('loadend', inspectXHR);
        if (enabled && isList(url) && this.addEventListener) this.addEventListener('loadend', inspectXHR);
        return opened;
    }

    function fetch(input, options) {
        var method = (options && options.method) || (input && input.method) || 'GET';
        if (enabled && String(method).toUpperCase() === 'GET' && isCatalogue(input) && root.Response) {
            counters.catalogues++; record('catalogue');
            return root.Promise.resolve(new root.Response('{"ad":[]}', {
                status: 200, headers: { 'Content-Type': 'application/json' }
            }));
        }
        if (enabled && String(method).toUpperCase() === 'GET' && isTag(input) && root.Response) {
            tags++;
            record('request:vast');
            return root.Promise.resolve(new root.Response(xml, { headers: { 'Content-Type': 'application/xml' } }));
        }
        var response = originalFetch.apply(this, arguments);
        return enabled && isList(input) ? response.then(inspectResponse) : response;
    }

    function stripPluginVast(event) {
        if (!enabled) return;
        guardPlayers();
        observe();
        var data = event && event.data;
        // Only the advertising URL is removed. The movie URL, player,
        // subtitles, playlist, quality and playback type stay untouched.
        if (data && typeof data === 'object' && data.vast_url) {
            delete data.vast_url;
            counters.pluginVast++; blocked++; record('blocked:plugin');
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
                counters.sdk++; record(url.hostname === 'imasdk.googleapis.com' ? 'sdk:ima' : 'sdk:vast');
                reject(new Error('Ad SDK blocked by LampaPrerollBlocker'));
                return;
            }
        }
        return originalLoader.apply(this, arguments);
    }

    function hookPlayer() {
        if (!enabled) return;
        guardPlayers();
        observe();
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
        version: '1.2.0',
        log: function () { return log.slice(); },
        clearLog: function () { log.length = 0; },
        status: function () {
            return { enabled: enabled, playerHook: hooked, blocked: blocked, vastRequests: tags, hlsMarkers: markers, adElements: elements,
                sdk: counters.sdk, catalogues: counters.catalogues, pluginVast: counters.pluginVast };
        },
        disable: function () {
            enabled = false;
            if (observer) observer.disconnect();
            guards.forEach(function (g) {
                if (g.owner[g.key] === g.wrapper) g.owner[g.key] = g.original;
            });
            guards.length = 0;
            if (utils && utils.putScriptAsync === loadScripts) utils.putScriptAsync = originalLoader;
            if (xhrOpen && root.XMLHttpRequest.prototype.open === open) {
                root.XMLHttpRequest.prototype.open = xhrOpen;
            }
            if (originalFetch && root.fetch === fetch) root.fetch = originalFetch;
        }
    };

}(window));
