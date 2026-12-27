/* Seeker's Rest form autofill engine. Shared by the browser extension and the phone bookmark.
 * SeekersAutofill.fill(raw, opts) fills a job-application form from your Seeker's Rest profile:
 * text fields, dropdowns, Yes/No radios, dates, phone/country code, CV upload, and (optional) AI answers
 * for open questions. It never ticks consent boxes and never submits: you check and press Submit. */
(function () {
  if (window.SeekersAutofill) return;

  // ---------------------------------------------------------------- your details → field keys
  function values(raw) {
    raw = raw || {};
    var a = raw.autofill || {};
    var full = (raw.full_name || "").trim();
    var parts = full.split(/\s+/);
    var phone = String(a.phone || raw.phone || "").replace(/[^\d+]/g, "");
    var digits = phone.replace(/\D/g, "");
    var local = digits.length > 10 ? digits.slice(-10) : digits;
    var cc = a.phone_cc || (digits.length > 10 ? "+" + digits.slice(0, digits.length - 10) : "+91");
    var lpa = function (x) { var n = parseFloat(x); return isNaN(n) ? "" : n; };
    var exp = a.total_exp_years !== undefined && a.total_exp_years !== "" ? a.total_exp_years : raw.experience_years;
    var expN = parseFloat(exp);
    var notice = a.notice_days === undefined || a.notice_days === "" ? "" : Number(a.notice_days);
    var city = a.city || (raw.location || "").split(",")[0].trim();
    return {
      first: a.first_name || parts[0] || "", middle: a.middle_name || (parts.length > 2 ? parts.slice(1, -1).join(" ") : ""),
      last: a.last_name || (parts.length > 1 ? parts[parts.length - 1] : ""), full: full,
      email: a.email || raw.email || "", phone: local ? (cc.replace(/\D/g, "") === "91" ? local : phone) : phone,
      phone_full: local ? cc + " " + local : phone, phone_cc: cc, phone_local: local,
      linkedin: raw.linkedin || a.linkedin || "", github: a.github || "", portfolio: a.portfolio || "",
      address: a.address || "", address2: a.address2 || "", city: city, state: a.state || "", pincode: a.pincode || "",
      country: a.country || "India", nationality: a.nationality || "Indian", dob: a.dob || "", gender: a.gender || "",
      current_ctc: lpa(a.current_ctc_lpa), expected_ctc: lpa(a.expected_ctc_lpa), notice_days: notice,
      notice: notice === "" ? "" : notice === 0 ? "Immediate" : notice + " days",
      total_exp: isNaN(expN) ? "" : String(Math.round(expN * 10) / 10), total_exp_years: isNaN(expN) ? "" : Math.floor(expN),
      total_exp_months: isNaN(expN) ? "" : Math.round((expN % 1) * 12),
      current_company: a.current_company || "", current_title: a.current_title || raw.headline || "",
      degree: a.degree || "", branch: a.branch || "", college: a.college || "", grad_year: a.grad_year || "",
      cgpa: a.cgpa || "", pct12: a.class12_pct || "", pct10: a.class10_pct || "",
      skills: (raw.skills || []).join(", "), languages: a.languages || "English, Hindi",
      heard: a.heard_from || "Job portal", relocate: a.relocate === false ? "No" : "Yes", authorized: "Yes",
      sponsorship: "No", cover: a.cover || raw.summary || "", answers: a.answers || []
    };
  }

  // ---------------------------------------------------------------- which field is which
  var AUTOCOMPLETE = { "given-name": "first", "additional-name": "middle", "family-name": "last", name: "full", email: "email",
    tel: "phone", "tel-national": "phone_local", "tel-country-code": "phone_cc", "address-line1": "address", "street-address": "address",
    "address-line2": "address2", "postal-code": "pincode", "address-level2": "city", "address-level1": "state",
    "country-name": "country", country: "country", bday: "dob", sex: "gender", organization: "current_company",
    "organization-title": "current_title", url: "portfolio" };
  var RULES = [
    ["skip", /captcha|password|passcode|\botp\b|verification code|coupon|promo|search|keyword|referr(?:al|er)[\s_-]*(?:name|code|email|id|phone)|emergency|reference[\s_-]*(?:name|email|phone|contact)|manager'?s?[\s_-]*(?:name|email)|signature/i],
    ["phone_cc", /country[\s_-]*(?:phone[\s_-]*)?code|dial(?:ling)?[\s_-]*code|phone[\s_-]*(?:country|code)|\bisd\b|calling[\s_-]*code/i],
    ["first", /\b(?:first|given|fore)[\s_-]*name|\bfname\b|firstname|legalnamesection_firstname/i],
    ["middle", /middle[\s_-]*name/i],
    ["last", /\b(?:last|family|sur)[\s_-]*name|\blname\b|lastname|surname/i],
    ["email", /e-?mail/i],
    ["phone", /phone|mobile|contact[\s_-]*(?:no|number)|cell|whats\s?app|\btel\b/i],
    ["linkedin", /linked[\s_-]*in/i],
    ["github", /git[\s_-]*hub/i],
    ["portfolio", /portfolio|personal[\s_-]*(?:web)?site|\bwebsite\b|\bblog\b/i],
    ["address2", /address[\s_-]*(?:line)?[\s_-]*2/i],
    ["pincode", /pin[\s_-]*code|postal|\bzip\b|post[\s_-]*code/i],
    ["address", /address[\s_-]*(?:line)?[\s_-]*1|street|current[\s_-]*address|residential|permanent[\s_-]*address|^\s*address\s*$/i],
    ["nationality", /nationality|citizenship/i],
    ["state", /\bstate\b|province|\bregion\b/i],
    ["city", /\bcity\b|\btown\b|current[\s_-]*location|present[\s_-]*location|^\s*location\s*$|where.*(?:based|live)/i],
    ["country", /\bcountry\b/i],
    ["dob", /birth|\bdob\b/i],
    ["gender", /gender|\bsex\b/i],
    ["expected_ctc", /expect(?:ed|ation)s?[\s_-]*(?:ctc|salary|compensation|pay|package)|salary[\s_-]*expect|desired[\s_-]*(?:salary|pay)/i],
    ["current_ctc", /current[\s_-]*(?:ctc|salary|compensation|pay|package)|present[\s_-]*(?:ctc|salary)|last[\s_-]*drawn|^\s*ctc\s*$/i],
    ["notice", /notice[\s_-]*period|when can you (?:join|start)|earliest[\s_-]*(?:start|joining)|availability to (?:join|start)|joining[\s_-]*time/i],
    ["total_exp_months", /experience.*months?|months? of experience/i],
    ["total_exp", /total[\s_-]*(?:work[\s_-]*)?experience|years? of (?:work |relevant |professional )?experience|experience[\s_-]*\(?\s*(?:in\s*)?years|relevant experience|^\s*experience\s*$/i],
    ["current_company", /current[\s_-]*(?:company|employer|organi[sz]ation)|present[\s_-]*(?:company|employer)|most recent (?:company|employer)/i],
    ["current_title", /current[\s_-]*(?:job[\s_-]*)?(?:title|designation|role|position)|present[\s_-]*designation/i],
    ["grad_year", /(?:graduation|passing|passed[\s_-]*out|completion)[\s_-]*year|year[\s_-]*of[\s_-]*(?:graduation|passing|completion)|batch/i],
    ["pct12", /(?:12th|xii|class[\s_-]*12|intermediate|hsc|senior secondary).*(?:%|percent|marks|score)/i],
    ["pct10", /(?:10th|\bx\b|class[\s_-]*10|ssc|matric|secondary).*(?:%|percent|marks|score)/i],
    ["cgpa", /\bc?gpa\b|cgpa|percentage|aggregate|\bmarks\b|\bgrade\b/i],
    ["branch", /branch|speciali[sz]ation|\bmajor\b|discipline|\bstream\b|field of study/i],
    ["degree", /degree|qualification|education(?:al)?[\s_-]*(?:level|qualification)|highest education/i],
    ["college", /college|university|institut|\bschool\b/i],
    ["skills", /\bskills?\b/i],
    ["languages", /languages?/i],
    ["heard", /how did you (?:hear|find|come)|where did you (?:hear|find)|source of (?:application|information)|referral source/i],
    ["relocate", /reloca/i],
    ["sponsorship", /sponsor/i],
    ["authorized", /authori[sz]ed to work|legally (?:eligible|allowed|authori)|right to work|eligible to work|work permit/i],
    ["full", /full[\s_-]*name|your name|candidate[\s_-]*name|applicant[\s_-]*name|^\s*name\s*\*?\s*$|^name$/i],
    ["cover", /cover[\s_-]*letter|tell us about yourself|about (?:you|yourself)|introduce yourself|professional summary|^\s*summary\s*$/i]
  ];
  var YESNO = { relocate: 1, sponsorship: 1, authorized: 1 };

  function txt(s) { return String(s || "").replace(/\s+/g, " ").trim(); }

  function labelOf(el) {
    var d = el.ownerDocument, out = [];
    var al = el.getAttribute("aria-labelledby");
    if (al) al.split(/\s+/).forEach(function (id) { var n = d.getElementById(id); if (n) out.push(n.textContent); });
    if (el.id) { var f = d.querySelector('label[for="' + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id) + '"]'); if (f) out.push(f.textContent); }
    var c = el.closest("label"); if (c) out.push(c.textContent);
    if (!out.length) {
      var box = el.closest("[data-automation-id],.field,.form-group,.form-field,.application-question,fieldset,li,div");
      for (var i = 0; box && i < 3 && !out.length; i++) {
        var t = box.querySelector("label,legend,[class*=label],[class*=Label],h3,h4");
        if (t && !t.contains(el)) out.push(t.textContent);
        box = box.parentElement && box.parentElement.closest("div,fieldset,li");
      }
    }
    return txt(out.join(" "));
  }

  function describe(el) {
    return txt([el.getAttribute("data-automation-id"), el.name, el.id, el.getAttribute("aria-label"), el.placeholder,
      el.getAttribute("title"), labelOf(el)].join(" ")).replace(/([a-z])([A-Z])/g, "$1 $2");
  }

  function keyFor(el, desc) {
    var ac = (el.getAttribute("autocomplete") || "").toLowerCase().replace(/^section-\S+\s+/, "").split(" ").pop();
    if (AUTOCOMPLETE[ac]) return AUTOCOMPLETE[ac];
    for (var i = 0; i < RULES.length; i++) if (RULES[i][1].test(desc)) return RULES[i][0];
    return null;
  }

  // ---------------------------------------------------------------- writing values the way frameworks notice
  function setNative(el, v) {
    var proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    var desc = Object.getOwnPropertyDescriptor(proto, "value");
    el.focus && el.focus();
    if (desc && desc.set) desc.set.call(el, v); else el.value = v;
    ["input", "change"].forEach(function (t) { el.dispatchEvent(new Event(t, { bubbles: true })); });
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function asDate(v, el) {
    var m = String(v).match(/(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return v;
    if (el.type === "date") return m[0];
    var ph = (el.placeholder || "").toLowerCase();
    if (/mm.?dd/.test(ph)) return m[2] + "/" + m[3] + "/" + m[1];
    return m[3] + "/" + m[2] + "/" + m[1];
  }

  function money(key, v, el, desc) {
    if (v === "" || v === undefined) return "";
    if (key !== "current_ctc" && key !== "expected_ctc") return v;
    if (/lakh|lac|lpa|\bl\b/i.test(desc)) return String(v);
    if (el.type === "number" || /inr|rs\.?|₹|rupee|per annum|annual|p\.?a/i.test(desc)) return String(Math.round(v * 100000));
    return v + " LPA";
  }

  function norm(s) { return txt(s).toLowerCase().replace(/[^a-z0-9+ ]/g, " ").replace(/\s+/g, " ").trim(); }

  function pickOption(options, key, v) {
    var want = norm(v), best = null, bestScore = 0;
    options.forEach(function (o) {
      var t = norm(o.text);
      if (!t || /^(select|choose|please|--)/.test(t)) return;
      var s = 0;
      if (t === want) s = 100;
      else if (want && (t.indexOf(want) >= 0 || want.indexOf(t) >= 0)) s = 60 + Math.min(t.length, want.length);
      if (key === "notice" || key === "total_exp" || key === "total_exp_years") {
        var days = key === "notice" ? Number(v === "Immediate" ? 0 : String(v).replace(/\D/g, "")) : Number(v);
        if (key === "notice" && /immediate|currently serving|0 day/.test(t) && days === 0) s = 95;
        var nums = (t.match(/\d+/g) || []).map(Number);
        if (key === "notice" && /month/.test(t)) nums = nums.map(function (n) { return n * 30; });
        if (nums.length === 1 && Math.abs(nums[0] - days) <= (key === "notice" ? 7 : 0)) s = Math.max(s, 90);
        if (nums.length >= 2 && days >= nums[0] && days <= nums[1]) s = Math.max(s, 92);
        if (/less than|upto|up to|within|or less/.test(t) && nums.length && days <= nums[0]) s = Math.max(s, 80 - nums[0] / 10);
      }
      if (YESNO[key] && ((want === "yes" && /^(yes|y|true|i am|i do)/.test(t)) || (want === "no" && /^(no|n|false|i am not|i do not)/.test(t)))) s = 99;
      if (key === "gender" && want && t.charAt(0) === want.charAt(0) && t.length < 12) s = Math.max(s, 70);
      if (s > bestScore) { best = o; bestScore = s; }
    });
    return bestScore >= 60 ? best : null;
  }

  var filled = [], todo = [], aiFields = [];
  function mark(el, ok) {
    el.style.outline = ok ? "2px solid #22c55e" : "2px dashed #f59e0b";
    el.style.outlineOffset = "1px";
  }

  function fillText(el, key, V, desc) {
    if (el.value && !OPTS.overwrite) return;
    var v = V[key];
    if (key === "phone" && /country|code/.test(desc) === false && el.maxLength > 0 && el.maxLength <= 10) v = V.phone_local;
    if (key === "phone" && el.type === "tel" && /\+?91/.test(el.closest("div") ? el.closest("div").textContent.slice(0, 80) : "")) v = V.phone_local;
    if (key === "dob") v = asDate(v, el);
    v = money(key, v, el, desc);
    if (el.type === "number") v = String(v).replace(/[^\d.]/g, "");
    if (v === "" || v === undefined || v === null) { todo.push(el); mark(el, false); return; }
    setNative(el, String(v));
    filled.push(el); mark(el, true);
  }

  function fillSelect(el, key, V, desc) {
    if (el.selectedIndex > 0 && !OPTS.overwrite) return;
    var v = key === "dob" ? asDate(V[key], el) : money(key, V[key], el, desc);
    if (v === "" || v === undefined) { todo.push(el); mark(el, false); return; }
    var o = pickOption(Array.prototype.slice.call(el.options), key, v);
    if (!o) { todo.push(el); mark(el, false); return; }
    setNative(el, o.value);
    filled.push(el); mark(el, true);
  }

  function fillRadios(group, key, V) {
    if (group.some(function (r) { return r.checked; }) && !OPTS.overwrite) return;
    var opts = group.map(function (r) { return { el: r, text: labelOf(r) || r.value }; });
    var o = pickOption(opts, key, V[key]);
    if (!o) return;
    o.el.click();
    filled.push(o.el); mark(o.el.closest("label") || o.el, true);
  }

  function attachCv(el) {
    if (!OPTS.cvFile || (el.files && el.files.length)) return;
    try {
      var dt = new DataTransfer();
      dt.items.add(OPTS.cvFile);
      el.files = dt.files;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      filled.push(el); mark(el.closest("div") || el, true);
    } catch (e) { todo.push(el); }
  }

  function savedAnswer(V, question) {
    var q = norm(question);
    for (var i = 0; i < V.answers.length; i++) {
      var a = V.answers[i];
      if (a && a.q && a.a) {
        var words = norm(a.q).split(" ").filter(function (w) { return w.length > 3; });
        var hit = words.filter(function (w) { return q.indexOf(w) >= 0; }).length;
        if (words.length && hit / words.length >= 0.6) return a.a;
      }
    }
    return "";
  }

  // ---------------------------------------------------------------- walk the page (frames, shadow roots)
  function roots(doc) {
    var out = [doc];
    doc.querySelectorAll("*").forEach(function (n) { if (n.shadowRoot) out = out.concat(roots(n.shadowRoot)); });
    return out;
  }

  // Only boxes you can see are filled: a page can hide extra ones (see-through, tiny, off the edge) to collect details
  // its form doesn't ask for. File pickers and radio buttons are often restyled that way for good reasons, and get no typed details.
  function visible(el) {
    var win = el.ownerDocument.defaultView;
    var r = el.getBoundingClientRect();
    var st = win.getComputedStyle(el);
    if (st.visibility === "hidden" || st.display === "none") return false;
    if (el.type === "file") return true;
    if (el.type === "radio") return r.width > 0 || r.height > 0;
    if (r.width < 8 || r.height < 8) return false;
    if (r.right + (win.scrollX || 0) <= 0 || r.bottom + (win.scrollY || 0) <= 0) return false;
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
      var s = n === el ? st : win.getComputedStyle(n);
      if (parseFloat(s.opacity) < 0.1) return false;
    }
    return true;
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }

  // the question above a Yes/No group: the first label-like text in its box that isn't one of the options
  function radioQuestion(r) {
    var box = r.closest("[role=radiogroup]") || r.parentElement;
    for (var i = 0; box && i < 4; i++, box = box.parentElement) {
      var cands = box.querySelectorAll("label,legend,[class*=label],[class*=question],p,span,h3,h4");
      for (var j = 0; j < cands.length; j++) {
        var c = cands[j];
        if (c.querySelector("input") || c.closest("label") && c.closest("label").querySelector("input[type=radio]")) continue;
        var t = txt(c.textContent);
        if (t.length > 3 && !/^(yes|no|male|female|other)$/i.test(t)) return t;
      }
    }
    return "";
  }

  var OPTS = {};
  function fillDoc(doc, V) {
    var radios = {};
    roots(doc).forEach(function (root) {
      root.querySelectorAll("input,select,textarea").forEach(function (el) {
        var type = (el.type || "").toLowerCase();
        if (el.disabled || el.readOnly || /^(hidden|submit|button|reset|image|checkbox|password|search)$/.test(type)) return;
        if (!visible(el)) return;
        var desc = describe(el);
        if (type === "file") { if (/resume|\bcv\b|curriculum|upload/i.test(desc) && !/cover|photo|picture|transcript|certificate/i.test(desc)) attachCv(el); return; }
        if (type === "radio") { var k = el.name || desc; (radios[k] = radios[k] || []).push(el); return; }
        var key = keyFor(el, desc);
        if (key === "skip") return;
        if (!key) {
          if (!el.value && (el.tagName === "TEXTAREA" || desc.length > 25)) {
            var saved = savedAnswer(V, desc);
            if (saved) { setNative(el, saved); filled.push(el); mark(el, true); }
            else { aiFields.push({ el: el, question: labelOf(el) || el.placeholder || desc }); mark(el, false); }
          }
          return;
        }
        if (key === "cover" && el.tagName !== "TEXTAREA") return;
        if (el.tagName === "SELECT") fillSelect(el, key, V, desc); else fillText(el, key, V, desc);
      });
    });
    Object.keys(radios).forEach(function (k) {
      var group = radios[k];
      var q = "";
      var fs = group[0].closest("fieldset");
      if (fs) { var lg = fs.querySelector("legend"); q = lg ? lg.textContent : ""; }
      if (!q) q = radioQuestion(group[0]);
      var desc = txt(q + " " + k);
      var key = keyFor(group[0], desc);
      if (key && key !== "skip") fillRadios(group, key, V);
    });
  }

  function toast(doc, html, ms) {
    var old = doc.getElementById("sr-autofill-toast"); if (old) old.remove();
    var t = doc.createElement("div");
    t.id = "sr-autofill-toast";
    t.innerHTML = html;
    t.style.cssText = "position:fixed;z-index:2147483647;right:16px;bottom:16px;max-width:340px;background:#0f172a;color:#fff;padding:14px 16px;" +
      "border-radius:16px;font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:0 14px 40px rgba(2,6,23,.35)";
    doc.body.appendChild(t);
    if (ms) setTimeout(function () { t.remove(); }, ms);
    return t;
  }

  async function aiAnswer(field) {
    if (!OPTS.answer) return false;
    try {
      var a = await OPTS.answer(field.question, field.el.maxLength > 0 ? field.el.maxLength : 1200);
      if (!a) return false;
      setNative(field.el, a);
      mark(field.el, true);
      return true;
    } catch (e) { return false; }
  }

  async function fill(raw, opts) {
    OPTS = opts || {};
    filled = []; todo = []; aiFields = [];
    var V = values(raw);
    fillDoc(document, V);
    document.querySelectorAll("iframe").forEach(function (f) { try { if (f.contentDocument) fillDoc(f.contentDocument, V); } catch (e) {} });
    var n = filled.length, ask = aiFields.length;
    var html = "<b>⚡ Seeker’s Rest filled " + n + " field" + (n === 1 ? "" : "s") + "</b><br>" +
      (todo.length ? "🟠 " + todo.length + " need you (orange). " : "") +
      (ask ? "✨ " + ask + " open question" + (ask === 1 ? "" : "s") + (OPTS.answer ? ": writing answers with AI…" : ".") : "") +
      "<br><span style='opacity:.75'>Check everything, then press Submit yourself.</span>";
    var keep = OPTS.markApplied || (OPTS.answer && ask);
    var t = toast(document, html, keep ? 0 : 7000);
    function addButtons() {
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;margin-top:10px";
      var btnCss = "border:0;border-radius:999px;padding:8px 12px;font:600 13px system-ui,sans-serif;cursor:pointer;";
      if (OPTS.markApplied) {
        var ap = document.createElement("button");
        ap.textContent = "✅ I applied";
        ap.style.cssText = btnCss + "background:#22c55e;color:#04210f";
        ap.onclick = async function (ev) {
          if (ev && ev.isTrusted === false) return; // pressed by the page's script, not by you
          ap.disabled = true; ap.textContent = "Saving…";
          try { var r = await OPTS.markApplied(); ap.textContent = r && r.ok ? "✅ Tracked in Seeker’s Rest" : "Couldn’t save"; } catch (e) { ap.textContent = "Couldn’t save"; }
          setTimeout(function () { t.remove(); }, 2500);
        };
        row.appendChild(ap);
      }
      var x = document.createElement("button");
      x.textContent = "Close";
      x.style.cssText = btnCss + "background:#334155;color:#fff";
      x.onclick = function () { t.remove(); };
      row.appendChild(x);
      t.appendChild(row);
    }
    if (keep) addButtons();
    if (OPTS.answer && ask) {
      var done = 0;
      for (var i = 0; i < aiFields.length && i < 6; i++) if (await aiAnswer(aiFields[i])) done++;
      t.innerHTML = html.replace(/: writing answers with AI…/, ": AI wrote " + done + " (green), edit if needed.");
      addButtons();
    }
    return { filled: n, todo: todo.length, questions: ask };
  }

  window.SeekersAutofill = { fill: fill, values: values, describe: describe, keyFor: keyFor, toast: toast, visible: visible, esc: esc };
})();
