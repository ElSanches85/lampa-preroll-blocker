const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '..', 'ads.js'), 'utf8');

function setup(options = {}) {
    const calls = [];
    const listeners = {};
    const premium = () => false;
    function XHR() {}
    XHR.prototype.open = function (...args) { calls.push(args); };
    const nativeOpen = XHR.prototype.open;
    const nativeFetch = (...args) => { calls.push(args); return Promise.resolve('native'); };
    const url = class extends URL {};
    url.createObjectURL = () => {
        if (options.noBlob) throw new Error('unsupported');
        return 'blob:http://lampa.mx/empty-catalogue';
    };
    const window = {
        XMLHttpRequest: XHR, URL: url, Blob, Response, Promise,
        fetch: nativeFetch, location: { href: 'http://lampa.mx/' },
        Lampa: { Account: { hasPremium: premium }, Player: {
            listener: { follow: (name, fn) => { listeners[name] = fn; } }
        } }
    };
    vm.runInNewContext(code, { window, console: { info() {}, warn() {} } });
    return { window, calls, listeners, premium, nativeOpen, nativeFetch };
}

test('redirects only the GET preroll catalogue and keeps XHR arguments', () => {
    const s = setup();
    const xhr = new s.window.XMLHttpRequest();
    xhr.open('GET', 'https://cub.red/api/ad/get/preroll?device=test', false);
    assert.deepEqual(s.calls[0], ['GET', 'blob:http://lampa.mx/empty-catalogue', false]);
});

test('does not modify movie, account, banner, POST or lookalike paths', () => {
    const s = setup();
    const urls = ['/video.mp4', '/api/users/profile', '/api/ad/get/banner',
        '/api/ad/get/preroll-extra', '/video/api/ad/get/preroll',
        '/api/ad/get/preroll/file.mp4', 'data:application/json,{}'];
    for (const url of urls) {
        new s.window.XMLHttpRequest().open('GET', url, true);
        assert.equal(s.calls.at(-1)[1], url);
    }
    new s.window.XMLHttpRequest().open('POST', '/api/ad/get/preroll', true);
    assert.equal(s.calls.at(-1)[1], '/api/ad/get/preroll');
});

test('fetch receives a successful empty catalogue; other fetches pass through', async () => {
    const s = setup();
    const response = await s.window.fetch('/api/ad/get/preroll');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ad: [] });
    assert.equal(await s.window.fetch('/video.m3u8'), 'native');
    assert.equal(await s.window.fetch('/api/ad/get/preroll', { method: 'POST' }), 'native');
});

test('removes only plugin advertising URL, preserving movie and player parameters', () => {
    const s = setup();
    const data = { url: 'https://video.example/movie.m3u8', vast_url: 'https://ad.example/vast',
        player: 'android', quality: { '1080p': 'video' }, subtitles: [], playlist: [],
        iptv: false, title: 'Movie' };
    const expected = { ...data };
    delete expected.vast_url;
    s.listeners.create({ data });
    assert.deepEqual(data, expected);
    assert.equal(s.window.Lampa.Account.hasPremium, s.premium);
    assert.equal(s.window.Lampa.Account.hasPremium(), false);
});

test('disable restores network methods and stops the player listener', () => {
    const s = setup();
    s.window.LampaPrerollBlocker.disable();
    assert.equal(s.window.XMLHttpRequest.prototype.open, s.nativeOpen);
    assert.equal(s.window.fetch, s.nativeFetch);
    const data = { vast_url: 'ad', url: 'movie' };
    s.listeners.create({ data });
    assert.equal(data.vast_url, 'ad');
});

test('loading twice does not stack wrappers or erase later plugin hooks', () => {
    const s = setup();
    const wrapper = s.window.XMLHttpRequest.prototype.open;
    vm.runInNewContext(code, { window: s.window, console });
    assert.equal(s.window.XMLHttpRequest.prototype.open, wrapper);
    const later = () => {};
    s.window.XMLHttpRequest.prototype.open = later;
    s.window.LampaPrerollBlocker.disable();
    assert.equal(s.window.XMLHttpRequest.prototype.open, later);
});

test('unsupported Blob URLs fail open instead of breaking requests', () => {
    const s = setup({ noBlob: true });
    new s.window.XMLHttpRequest().open('GET', '/api/ad/get/preroll', true);
    assert.equal(s.calls[0][1], '/api/ad/get/preroll');
});
 
test('blocks both ad SDK promises, passes other scripts and restores loader', async () => {
    const s = setup();
    const w = s.window;
    const loader = (...args) => s.calls.push(args);
    const utils = w.Lampa.Utils = { putScriptAsync: loader };
    const fresh = { ...w, LampaPrerollBlocker: undefined };
    vm.runInNewContext(code, { window: fresh, console });
    const load = url => new Promise((ok, fail) => utils.putScriptAsync([url], false, fail, ok));
    await assert.rejects(load('https://cdn.example/lampa/vender/vast/vast.js'), /blocked/);
    await assert.rejects(load('https://imasdk.googleapis.com/js/sdkloader/ima3.js'), /blocked/);
    for (const url of ['https://other.example/js/sdkloader/ima3.js', '/player.js', '/vender/vast/vast.js.map'])
        utils.putScriptAsync([url], false, () => {}, () => {});
    assert.equal(s.calls.length, 3);
    assert.equal(fresh.LampaPrerollBlocker.status().sdk, 2);
    fresh.LampaPrerollBlocker.disable();
    assert.equal(utils.putScriptAsync, loader);
});
