/* Project pages (Rishon LeZion, Ra'anana): the "Ask us about this project" form and the members-only prices.
   The page says which project it is: <body data-project="rishon-lezion" data-project-name="Rishon LeZion project">.
   Email and phone are required. Questions go to /api/inquiry, which emails the team (ADMIN_EMAIL). */
(function () {
  var FR = /^fr/i.test(document.documentElement.lang || "");
  var PROJECT = document.body.getAttribute("data-project") || "";
  var NAME = document.body.getAttribute("data-project-name") || PROJECT;
  var T = FR ? {
    needEmail: "Veuillez saisir une adresse e-mail valide.",
    needPhone: "Veuillez saisir votre numéro avec l’indicatif du pays, par exemple +33 6 12 34 56 78.",
    sending: "Envoi…", ok: "Merci ! Nous avons bien reçu votre message. Un membre de notre équipe vous recontacte au moment qui vous convient.",
    fail: "Impossible d’envoyer pour le moment. Écrivez-nous à closinggroupisrael@gmail.com."
  } : {
    needEmail: "Please enter a valid email address.",
    needPhone: "Please enter your phone number with the country code, for example +1 212 555 0100.",
    sending: "Sending…", ok: "Thank you! We have your message. A liaison will contact you at a time that suits you.",
    fail: "We couldn't send this right now. Please email closinggroupisrael@gmail.com."
  };
  var f = document.getElementById("askform"), msg = document.getElementById("askmsg");
  if (!f) return;
  function say(t, cls) { msg.textContent = t; msg.className = "formmsg" + (cls ? " " + cls : ""); }
  f.addEventListener("submit", function (e) {
    e.preventDefault();
    var email = f.email.value.trim(), phone = f.whatsapp.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { say(T.needEmail, "err"); f.email.focus(); return; }
    if (!/^\+?[\d\s().-]{8,}$/.test(phone)) { say(T.needPhone, "err"); f.whatsapp.focus(); return; }
    var q = f.question.value.trim();
    var body = {
      full_name: f.full_name.value.trim(),
      whatsapp: phone,
      question: "[" + NAME + (FR ? ", French: Levy Levin" : "") + "] Email: " + email + " | " + (q || "No question written: please call back."),
      page: location.pathname,
      website: f.website.value
    };
    var btn = f.querySelector("button[type=submit]"); btn.disabled = true; say(T.sending);
    fetch("/api/inquiry", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return { ok: false }; }).then(function (j) { return { r: r, j: j }; }); })
      .then(function (x) {
        if (x.r.ok && x.j.ok) { say(T.ok, "ok"); f.reset(); try { window.posthog && posthog.capture("project_inquiry_sent", { project: PROJECT }); } catch (e) {} }
        else say((x.j && x.j.error) || T.fail, "err");
      })
      .catch(function () { say(T.fail, "err"); })
      .then(function () { btn.disabled = false; });
  });
})();

/* Members-only prices. Group prices are never in the page or in this public code: they come from
   /api/member/project/<id>, which answers only to a signed-in member (session cookie set when they join,
   or by an emailed sign-in link). List prices that may be public are written in the page itself. */
(function () {
  var FR = /^fr/i.test(document.documentElement.lang || "");
  var PROJECT = document.body.getAttribute("data-project") || "";
  var out = document.getElementById("price-out"), inn = document.getElementById("price-in");
  if (!PROJECT || !out || !inn) return;
  var T = FR ? {
    hi: function (n) { return (n ? "Bonjour " + n + ", v" : "V") + "oici les prix réservés aux membres."; },
    soon: "Le prix de groupe arrive très bientôt. Nous vous préviendrons.",
    bad: "Veuillez saisir une adresse e-mail valide.", sending: "Envoi…",
    sent: "Si cette adresse est inscrite, un lien de connexion vient de partir. Ouvrez-le sur cet appareil.",
    fail: "Impossible d’envoyer pour le moment. Veuillez réessayer."
  } : {
    hi: function (n) { return (n ? "Hi " + n + ", here is" : "Here is") + " the members-only group price."; },
    soon: "The group price is coming soon. We'll let you know.",
    bad: "Please enter a valid email address.", sending: "Sending…",
    sent: "If this email is registered, a sign-in link is on its way. Open it on this device.",
    fail: "We couldn't send this right now. Please try again."
  };
  function money(n, cur) {
    if (!n) return "";
    var s = Number(n).toLocaleString(FR ? "fr-FR" : "en-US");
    return cur === "ILS" ? (FR ? s + " ₪" : "₪" + s) : s + " " + (cur || "");
  }
  fetch("/api/member/project/" + PROJECT, { credentials: "same-origin", cache: "no-store" })
    .then(function (r) { return r.json().catch(function () { return {}; }); })
    .then(function (j) {
      if (!j || !j.member) return;                 // not signed in: keep the join + sign-in view
      out.hidden = true; inn.hidden = false;
      var p = j.project || {};
      document.getElementById("price-hi").textContent = T.hi(j.name);
      var soon = inn.getAttribute("data-soon") || T.soon;
      // Several apartments with different prices (Ra'anana): one box each, only those with a price set on the server
      if (Array.isArray(p.apartments)) {
        var box = inn.querySelector(".prices"), any = false; box.textContent = "";
        p.apartments.forEach(function (a) {
          var g = money(a.group_price, p.currency); if (!g) return;
          any = true;
          var d = document.createElement("div"), n = document.createElement("span"), b = document.createElement("b");
          d.className = "grp"; n.textContent = (FR ? a.name_fr : a.name_en) || ""; b.textContent = g;
          d.appendChild(n); d.appendChild(b); box.appendChild(d);
        });
        box.hidden = !any;
        if (!any) document.getElementById("price-hi").textContent = (FR ? "Bonjour" : "Hi") + (j.name ? " " + j.name : "") + (FR ? ", vous êtes membre." : ", you're in.");
        document.getElementById("p-note").textContent = any ? ((FR ? p.note_fr : p.note_en) || "") : soon;
        if (any) try { window.posthog && posthog.capture("member_prices_viewed", { project: PROJECT }); } catch (e) {}
        return;
      }
      var grp = document.getElementById("p-group") ? money(p.group_price, p.currency) : "";
      if (!grp) { inn.querySelector(".prices").hidden = true; document.getElementById("p-note").textContent = soon; return; }
      document.getElementById("p-group").textContent = grp;
      document.getElementById("p-note").textContent = (FR ? p.note_fr : p.note_en) || "";
      try { window.posthog && posthog.capture("member_prices_viewed", { project: PROJECT }); } catch (e) {}
    })
    .catch(function () {});

  var f = document.getElementById("signin"), msg = document.getElementById("signinmsg");
  if (!f) return;
  f.addEventListener("submit", function (e) {
    e.preventDefault();
    var email = f.email.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = T.bad; msg.className = "formmsg err"; return; }
    msg.textContent = T.sending; msg.className = "formmsg";
    fetch("/api/member/login", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email, next: location.pathname + "#price", lang: FR ? "fr" : "en" }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { r: r, j: j }; }); })
      .then(function (x) { if (x.r.ok) { msg.textContent = T.sent; msg.className = "formmsg ok"; } else { msg.textContent = (x.j && x.j.error) || T.fail; msg.className = "formmsg err"; } })
      .catch(function () { msg.textContent = T.fail; msg.className = "formmsg err"; });
  });
})();
