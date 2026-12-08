/* Pueblo Phase B page: the "Ask us about this project" form.
   Email and phone are required. Sends to /api/inquiry, which emails the team (ADMIN_EMAIL). */
(function () {
  var FR = /^fr/i.test(document.documentElement.lang || "");
  var T = FR ? {
    needEmail: "Veuillez saisir une adresse e-mail valide.",
    needPhone: "Veuillez saisir votre numéro avec l’indicatif du pays, par exemple +33 6 12 34 56 78.",
    sending: "Envoi…", ok: "Merci ! Nous avons bien reçu votre message. Un membre de notre équipe vous recontacte au moment qui vous convient.",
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
      question: "[Pueblo Phase B, Rishon LeZion" + (FR ? ", French: Levy Levin" : "") + "] Email: " + email + " | " + (q || "No question written: please call back."),
      page: location.pathname,
      website: f.website.value
    };
    var btn = f.querySelector("button[type=submit]"); btn.disabled = true; say(T.sending);
    fetch("/api/inquiry", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return { ok: false }; }).then(function (j) { return { r: r, j: j }; }); })
      .then(function (x) {
        if (x.r.ok && x.j.ok) { say(T.ok, "ok"); f.reset(); try { window.posthog && posthog.capture("project_inquiry_sent", { project: "pueblo-rishon" }); } catch (e) {} }
        else say((x.j && x.j.error) || T.fail, "err");
      })
      .catch(function () { say(T.fail, "err"); })
      .then(function () { btn.disabled = false; });
  });
})();
