(() => {

  let analyticsLoaded = false;
  function loadAnalytics() {
    if (analyticsLoaded || location.hostname === "admin.zertainity.in") return;
    if (!/^\/(?:about|careers(?:\/[^/]+)?)?\/?$/.test(location.pathname)) return;
    if (location.search || location.hash) return;
    // Privacy preference must be explicit before optional tracking.
    try {
      if (localStorage.getItem("zertainity_optional_cookies") !== "accepted") return;
    } catch (e) { return; }
    analyticsLoaded = true;

    // Google tag (gtag.js)
    var gtagScript = document.createElement('script');
    gtagScript.async = true;
    gtagScript.src = "https://www.googletagmanager.com/gtag/js?id=G-255T5WRZV7";
    document.head.appendChild(gtagScript);

    window.dataLayer = window.dataLayer || [];
    function gtag(){window.dataLayer.push(arguments);}
    window.gtag = gtag;
    gtag('js', new Date());
    gtag('config', 'G-255T5WRZV7');

    // Microsoft Clarity
    (function(c,l,a,r,i,t,y){
        c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
        t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
        y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
    })(window, document, "clarity", "script", "wwqxza9uy6");
  }

  // Load optional trackers immediately after opt-in.
  window.addEventListener("zertainity:tracking-consent", loadAnalytics);

  // Delay trackers until interaction where possible (and never without consent)
  ['scroll', 'mousemove', 'touchstart', 'click', 'keydown'].forEach(function(e) {
    window.addEventListener(e, loadAnalytics, { once: true, passive: true });
  });
  // Fallback for visitors who do not interact immediately
  setTimeout(loadAnalytics, 6000);
})();
