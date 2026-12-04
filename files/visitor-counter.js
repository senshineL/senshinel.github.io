(function () {
    'use strict';

    var container = document.getElementById('busuanzi_container_site_pv');
    var value = document.getElementById('busuanzi_value_site_pv');
    var status = document.getElementById('visitor-counter-status');
    if (!container || !value || !status) {
        return;
    }

    if (!/^https?:$/.test(window.location.protocol) ||
        ['localhost', '127.0.0.1', '[::1]'].indexOf(window.location.hostname) !== -1) {
        value.textContent = '-';
        container.dataset.counterState = 'preview';
        return;
    }

    var cacheKey = 'homepage:visitor-count:site-pv:v1';
    var retryDelays = [1000, 3000];
    var attempts = 0;
    var cached = null;

    function validCount(count) {
        return Number.isSafeInteger(count) && count >= 0;
    }

    try {
        var saved = JSON.parse(window.localStorage.getItem(cacheKey));
        if (saved && validCount(saved.count)) {
            cached = saved;
        }
    } catch (error) {
        // Counting must still work when browser storage is unavailable.
    }

    function showFallback(loading) {
        container.dataset.counterState = cached ? 'cached' : loading ? 'loading' : 'unavailable';
        value.textContent = cached ? String(cached.count) : loading ? '...' : container.dataset.unavailableText;
        status.textContent = cached ? container.dataset.cachedText : '';
    }

    function requestCount() {
        attempts += 1;
        var callback = 'BusuanziCallback_' + Math.floor(Math.random() * 1099511627776);
        var script = document.createElement('script');
        var settled = false;
        var timeout;

        function finish(data) {
            if (settled) {
                return;
            }
            settled = true;
            window.clearTimeout(timeout);
            script.onload = null;
            script.onerror = null;
            if (script.parentNode) {
                script.parentNode.removeChild(script);
            }
            delete window[callback];

            if (data && validCount(data.site_pv)) {
                value.textContent = String(data.site_pv);
                status.textContent = '';
                container.dataset.counterState = 'ready';
                try {
                    window.localStorage.setItem(cacheKey, JSON.stringify({ count: data.site_pv }));
                } catch (error) {
                    // Rendering a live count does not depend on caching it.
                }
                return;
            }

            showFallback(false);
            if (attempts <= retryDelays.length) {
                window.setTimeout(requestCount, retryDelays[attempts - 1]);
            }
        }

        window[callback] = finish;
        script.async = true;
        // Keep the original service and referrer policy so existing totals carry over.
        script.src = 'https://busuanzi.ibruce.info/busuanzi?jsonpCallback=' + callback;
        script.referrerPolicy = 'no-referrer-when-downgrade';
        script.onerror = function () { finish(null); };
        script.onload = function () { finish(null); };
        timeout = window.setTimeout(function () { finish(null); }, 6000);
        document.head.appendChild(script);
    }

    showFallback(true);
    requestCount();
}());
