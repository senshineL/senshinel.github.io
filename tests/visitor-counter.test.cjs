const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../files/visitor-counter.js'), 'utf8');
const cacheKey = 'homepage:visitor-count:site-pv:v1';

function setup({ cached, protocol = 'https:', hostname = 'senshinel.github.io', storageBlocked = false } = {}) {
    const elements = {
        busuanzi_container_site_pv: { dataset: { unavailableText: 'Unavailable', cachedText: ' (cached)' } },
        busuanzi_value_site_pv: { textContent: 'Unavailable' },
        'visitor-counter-status': { textContent: '' }
    };
    const requests = [];
    const timers = new Map();
    let timerId = 0;
    let now = 0;
    let saved = cached === undefined ? null : JSON.stringify(cached);
    const head = {
        appendChild(script) { requests.push(script); script.parentNode = head; },
        removeChild(script) { script.parentNode = null; }
    };
    const window = {
        location: { protocol, hostname },
        setTimeout(callback, delay) { timers.set(++timerId, { callback, time: now + delay }); return timerId; },
        clearTimeout(id) { timers.delete(id); },
        localStorage: {
            getItem(key) {
                assert.equal(key, cacheKey);
                if (storageBlocked) throw new Error('Storage blocked');
                return saved;
            },
            setItem(key, data) {
                assert.equal(key, cacheKey);
                if (storageBlocked) throw new Error('Storage blocked');
                saved = data;
            }
        }
    };
    vm.runInNewContext(source, {
        window,
        document: { head, createElement: () => ({}), getElementById: id => elements[id] }
    });
    function runNextTimer() {
        const [id, timer] = [...timers.entries()].sort((a, b) => a[1].time - b[1].time)[0];
        timers.delete(id);
        now = timer.time;
        timer.callback();
    }
    return {
        requests, elements, window,
        count: () => elements.busuanzi_value_site_pv.textContent,
        state: () => elements.busuanzi_container_site_pv.dataset.counterState,
        saved: () => JSON.parse(saved),
        respond(data) {
            const script = requests.at(-1);
            const callback = new URL(script.src).searchParams.get('jsonpCallback');
            window[callback](data);
        },
        runNextTimer,
        runTimers() {
            let remaining = 20;
            while (timers.size) {
                assert.ok(remaining-- > 0, 'Retries must terminate');
                runNextTimer();
            }
        }
    };
}

test('live data preserves the original metric and is cached', () => {
    const counter = setup();
    assert.equal(new URL(counter.requests[0].src).origin, 'https://busuanzi.ibruce.info');
    assert.equal(counter.requests[0].referrerPolicy, 'no-referrer-when-downgrade');
    counter.respond({ site_pv: 9298, site_uv: 7764 });
    assert.equal(counter.count(), '9298');
    assert.equal(counter.state(), 'ready');
    assert.deepEqual(counter.saved(), { count: 9298 });
    counter.runTimers();
    assert.equal(counter.requests.length, 1);
    assert.equal(counter.requests[0].parentNode, null);
});

test('a stalled service stops after three attempts and retains a marked cached total', () => {
    const counter = setup({ cached: { count: 9298 } });
    assert.equal(counter.count(), '9298');
    counter.runTimers();
    assert.equal(counter.requests.length, 3);
    assert.equal(counter.count(), '9298');
    assert.equal(counter.state(), 'cached');
    assert.equal(counter.elements['visitor-counter-status'].textContent, ' (cached)');
    assert.equal(Object.keys(counter.window).filter(key => key.startsWith('BusuanziCallback_')).length, 0);
});

test('an outage without a cache stays visible as unavailable', () => {
    const counter = setup();
    counter.requests[0].onerror();
    counter.runTimers();
    assert.equal(counter.requests.length, 3);
    assert.equal(counter.count(), 'Unavailable');
    assert.equal(counter.state(), 'unavailable');
});

test('malformed service data never becomes a fabricated count and retry can recover', () => {
    const counter = setup({ cached: { count: 9298 } });
    counter.respond({ site_pv: null });
    assert.equal(counter.count(), '9298');
    assert.equal(counter.requests[0].parentNode, null);
    assert.equal(counter.state(), 'cached');
    counter.runNextTimer();
    counter.respond({ site_pv: 9300 });
    counter.runTimers();
    assert.equal(counter.requests.length, 2);
    assert.equal(counter.state(), 'ready');
    assert.equal(counter.count(), '9300');
    assert.equal(counter.elements['visitor-counter-status'].textContent, '');
});

test('blocked storage does not prevent a live count from rendering', () => {
    const counter = setup({ storageBlocked: true });
    counter.respond({ site_pv: 0 });
    assert.equal(counter.state(), 'ready');
    assert.equal(counter.count(), '0');
    counter.runTimers();
    assert.equal(counter.requests.length, 1);
});

test('an invalid cache is ignored and a script without a callback retries', () => {
    const counter = setup({ cached: { count: -1 } });
    assert.equal(counter.state(), 'loading');
    counter.requests[0].onload();
    counter.runNextTimer();
    counter.respond({ site_pv: 9301 });
    counter.runTimers();
    assert.equal(counter.requests.length, 2);
    assert.equal(counter.state(), 'ready');
    assert.equal(counter.count(), '9301');
});

test('file and localhost previews do not send counter requests', () => {
    for (const options of [{ protocol: 'file:', hostname: '' }, { hostname: 'localhost' }]) {
        const counter = setup(options);
        assert.equal(counter.state(), 'preview');
        assert.equal(counter.count(), '-');
        assert.equal(counter.requests.length, 0);
    }
});
