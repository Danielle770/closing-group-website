/* The same controls on every page, English and French:
   - city pages: one "Switch Kehilla (community)" control under the header, listing every community
   - all pages: the WhatsApp button in WhatsApp green on the left (made here if the page has none) */
(function () {
  if (window.__cgCohesion) return; window.__cgCohesion = 1;
  var FR = /^fr/i.test(document.documentElement.lang || ""), P = FR ? "/fr/" : "/";
  var CITIES = [["netanya", "Netanya"], ["raanana", "Ra\u2019anana"], ["rishon-lezion", "Rishon LeZion"], ["tel-aviv", "North Tel Aviv", "Nord de Tel-Aviv"],
    ["hadera", "Hadera"], ["lod", "Lod"], ["center", "Tel Aviv\u2013Jaffa", "Tel-Aviv\u2013Jaffa"], ["jerusalem", "Jerusalem", "J\u00e9rusalem"],
    ["petah-tikva", "Petah Tikva"], ["ramat-gan", "Ramat Gan"], ["modiin", "Modi\u2019in"], ["beit-shemesh", "Beit Shemesh"], ["ashdod", "Ashdod"],
    ["beer-sheva", "Be\u2019er Sheva"], ["haifa", "Haifa", "Ha\u00effa"], ["zichron-yaakov", "Zichron Yaakov"], ["kiryat-gat", "Kiryat Gat"], ["eilat", "Eilat"]];
  var path = location.pathname.replace(/index\.html$/, ""), here = null;
  CITIES.forEach(function (c) { if (path === P + c[0] + "/") here = c[0]; });

  function addSwitch() {
    if (!here || document.querySelector(".cx-switch")) return;
    var head = document.querySelector(".cg-top") || document.querySelector(".topbar"); if (!head) return;
    var label = FR ? "Changer de Kehilla (communaut\u00e9)" : "Switch Kehilla (community)";
    var box = document.createElement("nav"); box.className = "cx-switch"; box.setAttribute("aria-label", label);
    box.innerHTML = '<div class="cx-switch-in"><details><summary>' + label + "</summary><ul>" + CITIES.map(function (c) {
      return '<li><a href="' + P + c[0] + '/"' + (c[0] === here ? ' aria-current="page"' : "") + ">" + (FR && c[2] ? c[2] : c[1]) + "</a></li>";
    }).join("") + "</ul></details></div>";
    head.insertAdjacentElement("afterend", box);
    var d = box.querySelector("details");
    document.addEventListener("click", function (e) { if (d.open && !box.contains(e.target)) d.open = false; });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && d.open) { d.open = false; d.querySelector("summary").focus(); } });
  }

  var WA = "https://wa.me/972542222504?text=" + encodeURIComponent(FR ? "Bonjour, j\u2019ai une question sur The Closing Group." : "Hello, I have a question about The Closing Group.");
  var ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.200zm4.500-6.100c-.2-.1-1.500-.7-1.700-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.700 6.700 0 0 1-3.300-2.900c-.3-.4.2-.4.7-1.300.1-.2 0-.3 0-.4l-.8-1.800c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.300 2.900 2.900 0 0 0-.9 2.200c0 1.300.9 2.500 1.100 2.700.1.200 1.900 2.900 4.500 4 1.700.7 2.300.8 3.200.6.500-.1 1.500-.6 1.700-1.200.2-.6.2-1.100.2-1.200-.1-.1-.3-.2-.5-.3z"/></svg>';
  function floating() {
    var found = null;
    document.querySelectorAll('a[href*="wa.me/"], a[href*="api.whatsapp.com/"]').forEach(function (a) { if (!found && getComputedStyle(a).position === "fixed") found = a; });
    return found;
  }
  function addWhatsApp(make) {
    var a = floating();
    if (!a && make) {
      a = document.createElement("a"); a.href = WA; a.target = "_blank"; a.rel = "noopener"; a.innerHTML = ICON;
      a.setAttribute("aria-label", FR ? "\u00c9crivez-nous sur WhatsApp" : "Message us on WhatsApp");
      document.body.appendChild(a);
    }
    if (a) a.classList.add("cx-wa");
  }
  function start() { addSwitch(); addWhatsApp(false); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
  if (document.readyState === "complete") addWhatsApp(true); else window.addEventListener("load", function () { setTimeout(function () { addWhatsApp(true); }, 300); });
})();
