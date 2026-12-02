/* ==========================================================================
   קטלוג פעילויות רווחה — app logic (plain JavaScript, no build step)
   - renders the catalog from js/data.js
   - selection + "התוכנית שלי" budget (desktop sidebar + mobile bar/sheet)
   - order form dialog (validation, copy to clipboard, send via mailto)
   - toasts
   ========================================================================== */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const fmt = (n) => n.toLocaleString();
  const esc = (value) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const ALL_ACTIVITIES = CATEGORIES.flatMap((c) => c.activities);
  const DIVIDER = "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━";

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    } else {
      fallbackCopy(text);
    }
  }
  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) { /* ignore */ }
    ta.remove();
  }

  /* ------------------------------------------------------------------ */
  /* Pricing                                                             */
  /* ------------------------------------------------------------------ */
  /** Price of an activity; activities priced 0 use their category's range */
  function getActivityPriceRange(id) {
    for (const category of CATEGORIES) {
      const a = category.activities.find((x) => x.id === id);
      if (a) {
        return a.price > 0
          ? { min: a.price, max: a.maxPrice ?? a.price, vatExcluded: a.vatExcluded }
          : { min: category.priceRange.min, max: category.priceRange.max, vatExcluded: false };
      }
    }
    return { min: 0, max: 0, vatExcluded: false };
  }

  function formatPriceRange(min, max, vatExcluded) {
    const base = min === max ? `${fmt(min)} ₪` : `${fmt(min)}-${fmt(max)} ₪`;
    return vatExcluded ? `${base} + מע״מ` : base;
  }

  /** Selected ids → items with price info (an id may also be an activity-less category) */
  function resolveSelectedItems(ids) {
    return ids
      .map((id) => {
        const cat = CATEGORIES.find((c) => c.id === id && c.activities.length === 0);
        if (cat) {
          return {
            id: cat.id, name: cat.title, description: cat.description, duration: "", participants: "",
            price: 0, category: cat.id, priceRange: cat.priceRange, perPerson: cat.perPerson,
          };
        }
        const a = ALL_ACTIVITIES.find((x) => x.id === id);
        if (!a) return null;
        return Object.assign({}, a, { priceRange: getActivityPriceRange(id), perPerson: a.perPerson });
      })
      .filter(Boolean);
  }

  function getTotals(items) {
    const hasPerPerson = items.some((i) => i.perPerson);
    const total = items.reduce(
      (acc, i) => (i.perPerson ? acc : { min: acc.min + i.priceRange.min, max: acc.max + i.priceRange.max }),
      { min: 0, max: 0 }
    );
    const remaining = { min: SETTINGS.annualBudget - total.max, max: SETTINGS.annualBudget - total.min };
    return { hasPerPerson, total, remaining };
  }

  function buildPlanText(items, total) {
    return `תוכנית הפעילויות שלי - קיט הפעילויות לגדוד המילואים
${DIVIDER}

פעילויות נבחרות:
${items
  .map((i, idx) => `${idx + 1}. ${i.name} (${formatPriceRange(i.priceRange.min, i.priceRange.max, i.priceRange.vatExcluded)}${i.perPerson ? " לאדם" : ""})`)
  .join("\n")}

${DIVIDER}
סה"כ פעילויות: ${items.length}
עלויות משוער: ${formatPriceRange(total.min, total.max)}
תקציב שנתי: ${fmt(SETTINGS.annualBudget)} ₪
`;
  }

  /* ------------------------------------------------------------------ */
  /* State                                                               */
  /* ------------------------------------------------------------------ */
  let selected = []; // activity ids, in the order they were picked

  function toggleActivity(id) {
    selected = selected.includes(id) ? selected.filter((x) => x !== id) : selected.concat(id);
    onSelectionChange();
  }
  function removeActivity(id) {
    selected = selected.filter((x) => x !== id);
    onSelectionChange();
  }

  /* ------------------------------------------------------------------ */
  /* Toasts (sonner look-alike)                                          */
  /* ------------------------------------------------------------------ */
  const Toast = (function () {
    const GAP = 14, VISIBLE = 3, LIFETIME = 4000;
    const SUCCESS_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" height="20" width="20"><path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clip-rule="evenodd"/></svg>';
    const ERROR_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" height="20" width="20"><path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clip-rule="evenodd"/></svg>';

    let toasts = []; // newest first
    let expanded = false;
    let root = null;

    function ensureRoot() {
      if (root) return root;
      const section = document.createElement("section");
      section.setAttribute("aria-label", "Notifications alt+T");
      section.tabIndex = -1;
      section.setAttribute("aria-live", "polite");
      root = document.createElement("ol");
      root.className = "toaster";
      root.dir = "rtl";
      root.addEventListener("mouseenter", () => { expanded = true; pauseAll(); layout(); });
      root.addEventListener("mouseleave", () => { expanded = false; resumeAll(); layout(); });
      section.appendChild(root);
      document.body.prepend(section);
      return root;
    }

    function show(type, message) {
      ensureRoot();
      const li = document.createElement("li");
      li.className = `toast toast--${type}`;
      li.setAttribute("role", "status");
      li.innerHTML =
        `<div class="toast-icon">${type === "error" ? ERROR_SVG : SUCCESS_SVG}</div>` +
        `<div class="toast-content"><div class="toast-title">${esc(message)}</div></div>`;
      root.appendChild(li);
      const t = { el: li, height: li.getBoundingClientRect().height, remaining: LIFETIME, start: 0, timer: null };
      toasts.unshift(t);
      layout();
      requestAnimationFrame(() => requestAnimationFrame(() => { li.classList.add("is-mounted"); layout(); }));
      if (!expanded) startTimer(t);
    }

    function startTimer(t) {
      t.start = Date.now();
      t.timer = setTimeout(() => dismiss(t), t.remaining);
    }
    function pauseAll() {
      toasts.forEach((t) => {
        if (t.timer) { clearTimeout(t.timer); t.timer = null; t.remaining -= Date.now() - t.start; }
      });
    }
    function resumeAll() { toasts.forEach((t) => { if (!t.timer) startTimer(t); }); }

    function dismiss(t) {
      const isFront = toasts[0] === t;
      toasts = toasts.filter((x) => x !== t);
      t.el.style.opacity = "0";
      if (isFront) t.el.style.transform = "translateY(100%)";
      setTimeout(() => t.el.remove(), 400);
      layout();
    }

    function layout() {
      const frontHeight = toasts[0] ? toasts[0].height : 0;
      let offset = 0;
      toasts.forEach((t, i) => {
        const el = t.el;
        el.style.zIndex = String(toasts.length - i);
        const content = el.children;
        if (!el.classList.contains("is-mounted")) return;
        if (i >= VISIBLE) {
          el.style.opacity = "0";
        } else {
          el.style.opacity = "";
        }
        if (expanded) {
          el.style.transform = `translateY(${-offset}px)`;
          el.style.height = t.height + "px";
          for (const c of content) c.style.opacity = "";
        } else if (i === 0) {
          el.style.transform = "translateY(0)";
          el.style.height = t.height + "px";
          for (const c of content) c.style.opacity = "";
        } else {
          el.style.transform = `translateY(${-GAP * i}px) scale(${1 - 0.05 * i})`;
          el.style.height = frontHeight + "px";
          for (const c of content) c.style.opacity = "0";
        }
        offset += t.height + GAP;
      });
    }

    return {
      success: (msg) => show("success", msg),
      error: (msg) => show("error", msg),
    };
  })();

  /* ------------------------------------------------------------------ */
  /* Modal helpers (overlay, scroll lock, Escape, focus trap)            */
  /* ------------------------------------------------------------------ */
  const modalStack = [];
  let scrollLocks = 0;

  function lockScroll() {
    if (scrollLocks++ === 0) {
      const gap = window.innerWidth - document.documentElement.clientWidth;
      document.body.style.overflow = "hidden";
      if (gap > 0) document.body.style.paddingRight = gap + "px";
    }
  }
  function unlockScroll() {
    if (--scrollLocks === 0) {
      document.body.style.overflow = "";
      document.body.style.paddingRight = "";
    }
  }

  const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

  /**
   * Opens a modal panel. `panel` is the content element (already filled).
   * Returns a close() function.
   */
  function openModal(panel, { onClose, closingMs }) {
    const trigger = document.activeElement;
    const overlay = document.createElement("div");
    overlay.className = "overlay is-open";
    document.body.appendChild(overlay);
    document.body.appendChild(panel);
    panel.classList.add("is-open");
    lockScroll();

    const entry = { panel, close };
    modalStack.push(entry);
    overlay.addEventListener("mousedown", () => close());

    const first = panel.querySelector(FOCUSABLE);
    if (first) first.focus({ preventScroll: true });

    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      modalStack.splice(modalStack.indexOf(entry), 1);
      overlay.classList.replace("is-open", "is-closing");
      panel.classList.replace("is-open", "is-closing");
      setTimeout(() => { overlay.remove(); panel.remove(); unlockScroll(); }, closingMs);
      if (trigger && trigger.focus && document.contains(trigger)) trigger.focus({ preventScroll: true });
      if (onClose) onClose();
    }
    return close;
  }

  document.addEventListener("keydown", (e) => {
    if (SelectMenu.isOpen()) return; // the select menu handles its own keys
    const top = modalStack[modalStack.length - 1];
    if (!top) return;
    if (e.key === "Escape") {
      e.preventDefault();
      top.close();
    } else if (e.key === "Tab") {
      const items = Array.from(top.panel.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  /* ------------------------------------------------------------------ */
  /* Yes/No select (same look as the original dropdown)                  */
  /* ------------------------------------------------------------------ */
  const SelectMenu = (function () {
    let menu = null, current = null;

    function isOpen() { return !!menu; }

    function open(trigger, options, value, onPick) {
      close();
      current = { trigger, onPick };
      trigger.setAttribute("aria-expanded", "true");
      menu = document.createElement("div");
      menu.className = "select-menu";
      menu.setAttribute("role", "listbox");
      menu.dir = "ltr";
      menu.innerHTML = options
        .map(
          (opt) =>
            `<div class="select-option" role="option" tabindex="-1" data-value="${esc(opt)}" aria-selected="${opt === value}">` +
            `<span class="select-option-check">${opt === value ? icon("check") : ""}</span>${esc(opt)}</div>`
        )
        .join("");
      document.body.appendChild(menu);
      position();

      menu.addEventListener("mousemove", (e) => {
        const opt = e.target.closest(".select-option");
        if (opt && document.activeElement !== opt) opt.focus({ preventScroll: true });
      });
      menu.addEventListener("click", (e) => {
        const opt = e.target.closest(".select-option");
        if (opt) pick(opt.dataset.value);
      });

      const sel = menu.querySelector('[aria-selected="true"]') || menu.querySelector(".select-option");
      sel.focus({ preventScroll: true });

      setTimeout(() => {
        document.addEventListener("mousedown", onOutside, true);
        document.addEventListener("keydown", onKey, true);
        window.addEventListener("resize", close);
        document.addEventListener("scroll", onScroll, true);
      });
    }

    function position() {
      const r = current.trigger.getBoundingClientRect();
      menu.style.width = r.width + "px";
      menu.style.left = r.left + "px";
      const h = menu.offsetHeight;
      const below = window.innerHeight - r.bottom;
      if (below < h + 14 && r.top > below) {
        menu.style.top = r.top - h - 4 + "px";
      } else {
        menu.style.top = r.bottom + 4 + "px";
      }
    }

    function pick(value) {
      const cb = current.onPick;
      const trigger = current.trigger;
      close();
      trigger.focus({ preventScroll: true });
      cb(value);
    }

    function onOutside(e) {
      if (menu && !menu.contains(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        const trigger = current.trigger;
        close();
        trigger.focus({ preventScroll: true });
      }
    }
    function onScroll(e) { if (menu && !menu.contains(e.target)) close(); }
    function onKey(e) {
      if (!menu) return;
      const opts = Array.from(menu.querySelectorAll(".select-option"));
      const idx = opts.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); (opts[idx + 1] || opts[opts.length - 1]).focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); (opts[idx - 1] || opts[0]).focus(); }
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (idx >= 0) pick(opts[idx].dataset.value); }
      else if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault(); e.stopPropagation();
        const trigger = current.trigger; close(); trigger.focus({ preventScroll: true });
      }
    }

    function close() {
      if (!menu) return;
      current.trigger.setAttribute("aria-expanded", "false");
      menu.remove();
      menu = null;
      document.removeEventListener("mousedown", onOutside, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", onScroll, true);
    }

    return { open, close, isOpen };
  })();

  function selectHtml(attrs, value) {
    return (
      `<button type="button" class="select-trigger" role="combobox" aria-expanded="false" dir="ltr" ${attrs} data-value="${esc(value)}">` +
      `<span>${value ? esc(value) : "בחר"}</span>${icon("chevron-down")}</button>`
    );
  }

  /* ------------------------------------------------------------------ */
  /* Catalog rendering                                                   */
  /* ------------------------------------------------------------------ */
  function activityCardHtml(a) {
    const disabled = SETTINGS.activitiesDisabled;
    const isSelected = selected.includes(a.id);
    const contacts = a.contactPerson == null ? [] : a.contactPerson.split(" / ");
    const phones = a.phone == null ? [] : a.phone.split(" / ");
    const rows = Math.max(contacts.length, phones.length);

    let html = `<div class="card${isSelected ? " is-selected" : ""}${disabled ? " is-disabled" : ""}" data-activity="${esc(a.id)}" aria-disabled="${disabled}">`;
    html +=
      `<div class="card-check" data-stop>` +
      `<button type="button" role="checkbox" class="checkbox" aria-checked="${isSelected}" data-toggle="${esc(a.id)}"${disabled ? " disabled" : ""}>${icon("check")}</button>` +
      `</div>`;

    html += `<div class="card-body">`;
    html += `<h4 class="card-title">${esc(a.name)}</h4>`;
    if (a.organization) html += `<p class="card-meta">${icon("building-2")}${esc(a.organization)}</p>`;
    if (a.lecturer) html += `<p class="card-meta">${icon("user")}<span class="muted">מרצה:</span> ${esc(a.lecturer)}</p>`;
    for (let i = 0; i < rows; i++) {
      html +=
        `<p class="card-meta card-meta--contact" dir="rtl">${icon("user-check")}<span class="muted">איש קשר:</span>` +
        (contacts[i] ? `<span>${esc(contacts[i])}</span>` : "") +
        (phones[i] ? `<span class="card-phone" dir="ltr">${icon("phone")}${esc(phones[i])}</span>` : "") +
        `</p>`;
    }
    html += `<p class="card-desc">${a.description}</p>`;

    html += `<div class="chips">`;
    if (a.highlightBadge) {
      html += `<div class="chip chip--highlight">${icon("sparkles")}<span>${esc(a.highlightBadge)}</span></div>`;
    } else if (a.lecturer === "[הוסר]") {
      html += `<div class="chip chip--purple">${icon("gift")}<span>אפשרות לעזרי הדרכה</span></div>`;
    }
    html += `<div class="chip">${icon("clock")}<span>${esc(a.duration)}</span></div>`;
    html += `<div class="chip">${icon("users")}<span>${esc(a.participants)}</span></div>`;
    if (a.deliveryMode) {
      html += `<div class="chip chip--primary">${icon("video")}<span>${esc(a.deliveryMode)}</span></div>`;
    } else {
      if (a.availableOnZoom) html += `<div class="chip chip--primary">${icon("video")}<span>זמין בזום</span></div>`;
      if (a.availableInPerson) html += `<div class="chip chip--primary">${icon("building-2")}<span>זמין פרונטלי</span></div>`;
    }
    if (a.price > 0) {
      const label = a.priceNote
        ? a.priceNote
        : a.maxPrice && a.maxPrice !== a.price
          ? `${fmt(a.price)}-${fmt(a.maxPrice)} ₪`
          : `${fmt(a.price)} ₪`;
      const suffix = (a.vatExcluded ? " + מע״מ" : "") + (a.perPerson && !a.priceNote ? " לאדם" : "");
      html += `<div class="chip chip--price">${icon("banknote")}<span>${esc(label + suffix)}</span></div>`;
    }
    if (a.targetAudience && a.targetAudience !== a.participants) {
      html += `<div class="chip chip--primary">${icon("target")}<span>${esc(a.targetAudience)}</span></div>`;
    }
    html += `</div></div>`; // chips, card-body

    if (isSelected) html += `<div class="card-corner"><span>✓</span></div>`;
    html += `</div>`;
    return html;
  }

  function cardsGridHtml(activities) {
    return `<div class="cards">${activities.map(activityCardHtml).join("")}</div>`;
  }

  function subgroupHtml(title, activities) {
    if (!activities.length) return "";
    return `<div><h4 class="subgroup-title">${title}</h4>${cardsGridHtml(activities)}</div>`;
  }

  /** Special layout for the (currently hidden) election-period category */
  function electionActivitiesHtml(category) {
    const acts = category.activities;
    const isMethodian = (a) => a.organization === "מכון מתודיאן";
    const isTasting = (a) => a.id.startsWith("election-tasting-");
    const isSector = (a) => a.id === "election-sector-tours";
    const isMuseum = (a) => a.id.startsWith("election-museum-");
    const isTorch = (a) => a.id.startsWith("election-torch-");
    return (
      `<div class="subgroups">` +
      subgroupHtml("תוכניות יזמות", acts.filter(isMethodian)) +
      subgroupHtml("סיורי טעימות", acts.filter(isTasting)) +
      subgroupHtml("סיורי גזרה ומורשת", acts.filter(isSector)) +
      subgroupHtml("הרצאות", acts.filter((a) => !isMethodian(a) && !isTasting(a) && !isSector(a) && !isMuseum(a) && !isTorch(a))) +
      subgroupHtml("מוזיאונים ואתרים", acts.filter(isMuseum)) +
      subgroupHtml("מרצי מעבירי הלפיד - מורשת קרב", acts.filter(isTorch)) +
      `</div>`
    );
  }

  function categoryHtml(category) {
    const rank = (a) =>
      a.lecturer === "[הוסר]" ? 0
        : a.id === "eureka-mabua" ? 1
          : category.id === "workshops" && a.organization === "מכון מבוע" ? 2
            : 3;

    let body = "";
    if (category.id === "election-activities") body = electionActivitiesHtml(category);
    else if (category.activities.length > 0) body = cardsGridHtml(category.activities.slice().sort((a, b) => rank(a) - rank(b)));

    return (
      `<div class="anim-fade-in">` +
      `<div class="cat-head">` +
      `<div class="cat-icon">${category.icon}</div>` +
      `<div class="cat-text">` +
      `<div class="cat-title-row"><h3 class="cat-title">${esc(category.title)}</h3></div>` +
      `<p class="cat-desc">${esc(category.description)}</p>` +
      (category.subtitle ? `<p class="cat-subtitle">${esc(category.subtitle)}</p>` : "") +
      `</div></div>` +
      body +
      `<div class="back-top-row"><button type="button" class="pill back-top" data-back-top>${icon("arrow-up")}<span>חזרה למעלה</span></button></div>` +
      `</div>`
    );
  }

  function renderCatalog() {
    const visible = CATEGORIES.filter((c) => c.id !== SETTINGS.hiddenCategoryId);
    const ungrouped = visible.filter((c) => !c.group);
    const grouped = {};
    visible.forEach((c) => {
      if (c.group) (grouped[c.group] = grouped[c.group] || []).push(c);
    });

    // quick-jump nav
    const navItems = ungrouped.slice();
    CATEGORY_GROUPS.forEach((g) => (grouped[g.id] || []).forEach((c) => navItems.push(c)));
    $("#category-nav").innerHTML = navItems
      .map(
        (c) =>
          `<button type="button" class="pill" data-jump="${esc(c.id)}">` +
          `<span class="pill-emoji">${c.icon}</span><span>${esc(c.title)}</span></button>`
      )
      .join("");

    // categories
    let html = ungrouped
      .map((c) => `<div id="cat-${esc(c.id)}" class="cat-anchor">${categoryHtml(c)}</div>`)
      .join("");

    CATEGORY_GROUPS.forEach((g) => {
      const cats = grouped[g.id];
      if (!cats || !cats.length) return;
      html +=
        `<div class="anim-fade-in">` +
        `<div class="group-head"><div class="group-icon">${g.icon}</div><h2 class="group-title">${esc(g.title)}</h2></div>` +
        `<div class="group-body">` +
        cats.map((c) => `<div id="cat-${esc(c.id)}" class="cat-anchor">${categoryHtml(c)}</div>`).join("") +
        `</div></div>`;
    });

    $("#category-list").innerHTML = html;
  }

  /** Updates selected state of cards in place (no re-render, keeps scroll position) */
  function syncCards() {
    document.querySelectorAll(".card[data-activity]").forEach((card) => {
      const on = selected.includes(card.dataset.activity);
      card.classList.toggle("is-selected", on);
      $(".checkbox", card).setAttribute("aria-checked", String(on));
      const corner = $(".card-corner", card);
      if (on && !corner) card.insertAdjacentHTML("beforeend", '<div class="card-corner"><span>✓</span></div>');
      if (!on && corner) corner.remove();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Plan (sidebar + mobile)                                             */
  /* ------------------------------------------------------------------ */
  const copiedState = { sidebar: false, sheet: false };

  function planItemsHtml(items) {
    return items
      .map(
        (i) =>
          `<div class="plan-item">` +
          `<div class="plan-item-text"><p class="plan-item-name">${esc(i.name)}</p>` +
          `<p class="plan-item-price">${esc(formatPriceRange(i.priceRange.min, i.priceRange.max, i.priceRange.vatExcluded))}${i.perPerson ? " לאדם" : ""}</p></div>` +
          `<button class="plan-remove" aria-label="הסר פעילות" data-remove="${esc(i.id)}">${icon("x")}</button>` +
          `</div>`
      )
      .join("");
  }

  function planTotalsHtml(totals) {
    const { hasPerPerson, total, remaining } = totals;
    return (
      `<div class="plan-row"><span>תקציב שנתי</span><span>${fmt(SETTINGS.annualBudget)} ₪</span></div>` +
      `<div class="plan-row"><span>${total.min === total.max ? "עלות משוערת" : "טווח עלויות משוער"}</span><span>${formatPriceRange(total.min, total.max)}</span></div>` +
      `<div class="plan-row plan-row--remaining"><span>יתרה משוערת</span><span class="${remaining.min >= 0 ? "" : "is-negative"}">${formatPriceRange(remaining.min, remaining.max)}</span></div>` +
      (hasPerPerson
        ? `<p class="plan-note">* מחיר הוואוצ'רים (10-30 ₪ לאדם) יחושב בהתאם לכמות המשתתפים ואינו נכלל בסיכום העלות.</p>`
        : "")
    );
  }

  function planActionsHtml(where) {
    const copied = copiedState[where];
    return (
      `<button type="button" class="btn btn-lg btn-gradient" data-copy-plan="${where}">` +
      (copied ? `${icon("clipboard-check")}הועתק!` : `${icon("copy")}העתק תוכנית`) +
      `</button>` +
      `<button type="button" class="btn btn-lg btn-outline-primary" data-open-order>${icon("package")}הזמן פעילויות</button>`
    );
  }

  function renderSidebar() {
    const el = $("#plan-sidebar");
    const cartIcon = `<div class="plan-icon">${icon("shopping-cart")}</div>`;
    if (selected.length === 0) {
      el.innerHTML =
        `<div class="plan">` +
        `<div class="plan-head">${cartIcon}<h3 class="plan-title">התוכנית שלי</h3></div>` +
        `<div class="plan-empty"><div class="plan-empty-icon">${icon("shopping-cart")}</div>` +
        `<p>עדיין לא נבחרו פעילויות</p><p>סמנו פעילויות מהקטלוג להוספה לתוכנית</p></div>` +
        `<div class="plan-available"><div class="plan-row"><span>תקציב זמין</span><strong>${fmt(SETTINGS.annualBudget)} ₪</strong></div></div>` +
        `</div>`;
      return;
    }
    const items = resolveSelectedItems(selected);
    const totals = getTotals(items);
    el.innerHTML =
      `<div class="plan">` +
      `<div class="plan-head">${cartIcon}<div><h3 class="plan-title">התוכנית שלי</h3><p class="plan-count">${items.length} פעילויות נבחרו</p></div></div>` +
      `<div class="plan-list">${planItemsHtml(items)}</div>` +
      `<div class="plan-totals">${planTotalsHtml(totals)}</div>` +
      `<div class="plan-actions" data-actions="sidebar">${planActionsHtml("sidebar")}</div>` +
      `</div>`;
  }

  function renderMobileBar() {
    const bar = $("#mobile-bar");
    if (selected.length === 0) {
      bar.hidden = true;
      bar.innerHTML = "";
      if (sheet.close) sheet.close();
      return;
    }
    const items = resolveSelectedItems(selected);
    const { total, remaining } = getTotals(items);
    bar.hidden = false;
    bar.innerHTML =
      `<button type="button" class="mobile-bar-btn" data-open-sheet aria-haspopup="dialog">` +
      `<div class="mobile-bar-start">` +
      `<div class="mobile-bar-iconwrap"><div class="plan-icon">${icon("shopping-cart")}</div><span class="mobile-bar-badge">${selected.length}</span></div>` +
      `<div class="mobile-bar-text"><p class="mobile-bar-title">התוכנית שלי</p><p class="mobile-bar-small">${formatPriceRange(total.min, total.max)}</p></div>` +
      `</div>` +
      `<div class="mobile-bar-end"><p class="mobile-bar-small">יתרה משוערת</p><p class="mobile-bar-remaining">${formatPriceRange(remaining.min, remaining.max)}</p></div>` +
      `</button>`;
    if (sheet.el) fillSheet();
  }

  /* bottom sheet */
  const sheet = { el: null, close: null };

  function fillSheet() {
    const items = resolveSelectedItems(selected);
    const totals = getTotals(items);
    $(".sheet-list", sheet.el).innerHTML = planItemsHtml(items);
    $(".plan-totals", sheet.el).innerHTML = planTotalsHtml(totals);
    $(".plan-actions", sheet.el).innerHTML = planActionsHtml("sheet");
  }

  function openSheet() {
    const el = document.createElement("div");
    el.className = "sheet";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.dir = "rtl";
    el.innerHTML =
      `<div class="sheet-head"><h2 class="sheet-title"><div class="plan-icon">${icon("shopping-cart")}</div>התוכנית שלי</h2></div>` +
      `<div class="sheet-list"></div>` +
      `<div class="plan-totals"></div>` +
      `<div class="plan-actions" data-actions="sheet"></div>` +
      `<button type="button" class="close-x" data-close>${icon("x")}<span class="sr-only">Close</span></button>`;
    sheet.el = el;
    fillSheet();
    sheet.close = openModal(el, {
      closingMs: 300,
      onClose: () => { sheet.el = null; sheet.close = null; },
    });
    el.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) sheet.close && sheet.close(); });
  }

  /* ------------------------------------------------------------------ */
  /* Order dialog                                                        */
  /* ------------------------------------------------------------------ */
  const emptyForm = () => ({
    unit: { division: "", brigade: "", battalion: "", sector: "", exactHeadcount: "" },
    contact: { personalNumber: "", name: "", role: "", phone: "" },
    details: {},
    extra: { agmiApproval: "", supplierOrInstitute: "", exactItem: "", exactQuantity: "", totalCost: "", lecturerDegrees: "", detailedSchedule: "" },
  });
  let form = emptyForm();
  let closeOrder = null;

  const getDetails = (id) => form.details[id] || { requestedDate: "", startTime: "", exactLocation: "", supplierConfirmed: "" };

  function orderActivities() {
    return selected.map((id) => ALL_ACTIVITIES.find((a) => a.id === id)).filter(Boolean);
  }

  function field(label, group, key, value, opts = {}) {
    const { placeholder = "", max, wide, type = "text", ltr, activity } = opts;
    const data = `data-group="${group}" data-key="${key}"${activity ? ` data-activity-id="${esc(activity)}"` : ""}`;
    return (
      `<div class="field${wide ? " field--wide" : ""}">` +
      `<label class="field-label">${label}</label>` +
      `<input class="input" type="${type}" ${data} value="${esc(value)}"` +
      (placeholder ? ` placeholder="${esc(placeholder)}"` : "") +
      (max ? ` maxlength="${max}"` : "") +
      (ltr ? ` dir="ltr"` : "") +
      ` />` +
      `</div>`
    );
  }

  function orderFormHtml() {
    const { unit, contact, extra } = form;
    const acts = orderActivities();
    return (
      `<div class="dialog-head">` +
      `<h2 class="dialog-title">${icon("package")}הזמנת פעילויות</h2>` +
      `<p class="dialog-desc">מלאו את הפרטים הנדרשים לפני שליחת ההזמנה</p>` +
      `</div>` +
      `<div class="form-body">` +
      // unit
      `<div class="form-section">` +
      `<h4 class="form-section-title">${icon("user")}פרטי יחידה *</h4>` +
      `<p class="form-hint">לענות עפ״י שיוך אורגני</p>` +
      `<div class="form-grid">` +
      field("אוגדה *", "unit", "division", unit.division, { placeholder: "אוגדה", max: 100 }) +
      field("חטיבה *", "unit", "brigade", unit.brigade, { placeholder: "חטיבה", max: 100 }) +
      field("גדוד *", "unit", "battalion", unit.battalion, { placeholder: "גדוד", max: 100 }) +
      field("גזרת תע״מ (נוכחית) *", "unit", "sector", unit.sector, { placeholder: "גזרת תע״מ", max: 100 }) +
      `</div>` +
      field("סד״כ מדויק בפעילות עצמה *", "unit", "exactHeadcount", unit.exactHeadcount, { placeholder: "מספר משתתפים מדויק", max: 50 }) +
      `</div>` +
      // contact
      `<div class="form-section">` +
      `<h4 class="form-section-title">${icon("user")}איש קשר *</h4>` +
      `<p class="form-hint">(עדיף של מי שסגר מול הספק)</p>` +
      `<div class="form-grid">` +
      field("מ.א (מספר אישי) *", "contact", "personalNumber", contact.personalNumber, { placeholder: "מספר אישי", max: 20 }) +
      field("שם *", "contact", "name", contact.name, { placeholder: "שם מלא", max: 100 }) +
      field("תפקיד *", "contact", "role", contact.role, { placeholder: "תפקיד", max: 100 }) +
      field("מס׳ טלפון *", "contact", "phone", contact.phone, { placeholder: "050-0000000", max: 20, ltr: true }) +
      `</div></div>` +
      // per activity
      `<div class="form-activities">` +
      `<h4 class="form-section-title">פרטי הפעילויות</h4>` +
      acts
        .map((a) => {
          const d = getDetails(a.id);
          return (
            `<div class="form-activity">` +
            `<p class="form-activity-name">${esc(a.name)}</p>` +
            `<div class="form-grid">` +
            field("תאריך *", "detail", "requestedDate", d.requestedDate, { type: "date", ltr: true, activity: a.id }) +
            field("שעה *", "detail", "startTime", d.startTime, { type: "time", ltr: true, activity: a.id }) +
            field("מיקום מדויק של פעילות *", "detail", "exactLocation", d.exactLocation, { placeholder: "מיקום הפעילות", max: 200, activity: a.id }) +
            `<div class="field"><label class="field-label">אישור תיאום מול הספק לפני הזנה *</label>` +
            selectHtml(`data-group="detail" data-key="supplierConfirmed" data-activity-id="${esc(a.id)}"`, d.supplierConfirmed) +
            `</div>` +
            `</div></div>`
          );
        })
        .join("") +
      `</div>` +
      // extra questions
      `<div class="form-section">` +
      `<h4 class="form-section-title">${icon("circle-help")}שאלות נוספות</h4>` +
      `<div class="form-grid">` +
      `<div class="field"><label class="field-label">אישור אג״מי של היחידה קיים? *</label>` +
      selectHtml(`data-group="extra" data-key="agmiApproval"`, extra.agmiApproval) +
      `</div>` +
      field("ספק/מכון *", "extra", "supplierOrInstitute", extra.supplierOrInstitute, { placeholder: "שם הספק או המכון", max: 200 }) +
      field("פריט מדויק להזמנה *", "extra", "exactItem", extra.exactItem, { placeholder: "פריט מדויק", max: 200 }) +
      field("פריט מדויק כמות הזנה (כמה להזין?) *", "extra", "exactQuantity", extra.exactQuantity, { placeholder: "כמות", max: 100 }) +
      field("עלות כוללת של ההזמנה הזו (הצעת מחיר)", "extra", "totalCost", extra.totalCost, { placeholder: "עלות כוללת", max: 100, wide: true }) +
      field("תארים אקדמיים של המרצה (אם רלוונטי - 2 תארים)", "extra", "lecturerDegrees", extra.lecturerDegrees, { placeholder: "למשל: MA, PhD", max: 200, wide: true }) +
      `<div class="field field--wide"><label class="field-label">לו״ז מפורט *</label>` +
      `<textarea class="textarea" data-group="extra" data-key="detailedSchedule" placeholder="תיאור מה קורה באותו היום" maxlength="1000">${esc(extra.detailedSchedule)}</textarea></div>` +
      `</div></div>` +
      `</div>` +
      // privacy note
      `<p class="form-privacy">מסירת הפרטים נעשית מרצון ולצורך טיפול בבקשת ההזמנה בלבד. הפרטים משמשים לתיאום הפעילות מול הספק ואינם מועברים לצדדים שלישיים למטרות שיווק. לפרטים נוספים ולמימוש זכויות עיון, תיקון ומחיקה — <a href="privacy.html" target="_blank" rel="noopener noreferrer">מדיניות הפרטיות</a>.</p>` +
      // actions
      `<div class="dialog-actions">` +
      `<button type="button" class="btn btn-gradient" data-send-order>${icon("mail")}שלח הזמנה במייל</button>` +
      `<button type="button" class="btn btn-outline-primary" data-copy-order>${icon("copy")}העתק פרטי הזמנה</button>` +
      `<button type="button" class="btn btn-outline" data-close>ביטול</button>` +
      `</div>` +
      `<button type="button" class="close-x" data-close>${icon("x")}<span class="sr-only">Close</span></button>`
    );
  }

  function setFormValue(group, key, value, activityId) {
    if (group === "detail") form.details[activityId] = Object.assign(getDetails(activityId), { [key]: value });
    else form[group][key] = value;
  }

  function buildOrderText() {
    const { unit, contact, extra } = form;
    const lines = [
      "הזמנת פעילויות", DIVIDER, "",
      "פרטי יחידה (עפ״י שיוך אורגני):",
      `אוגדה: ${unit.division}`,
      `חטיבה: ${unit.brigade}`,
      `גדוד: ${unit.battalion}`,
      `גזרת תע״מ (נוכחית): ${unit.sector}`,
      `סד״כ מדויק בפעילות עצמה: ${unit.exactHeadcount}`,
      "", DIVIDER,
      "איש קשר:",
      `מ.א: ${contact.personalNumber}`,
      `שם: ${contact.name}`,
      `תפקיד: ${contact.role}`,
      `טלפון: ${contact.phone}`,
    ];
    lines.push("", DIVIDER, "פעילויות מוזמנות:", "");
    orderActivities().forEach((a, i) => {
      const d = getDetails(a.id);
      const p = getActivityPriceRange(a.id);
      lines.push(`${i + 1}. ${a.name}`);
      lines.push(`   תאריך: ${d.requestedDate || "לא צוין"}`);
      lines.push(`   שעה: ${d.startTime || "לא צוינה"}`);
      lines.push(`   מיקום מדויק: ${d.exactLocation || "לא צוין"}`);
      lines.push(`   אישור תיאום מול הספק: ${d.supplierConfirmed || "לא צוין"}`);
      lines.push(`   מחיר: ${formatPriceRange(p.min, p.max, p.vatExcluded)}`);
      lines.push("");
    });
    lines.push(DIVIDER);
    lines.push("שאלות נוספות:");
    lines.push(`אישור אג״מי של היחידה קיים?: ${extra.agmiApproval || "לא צוין"}`);
    lines.push(`ספק/מכון: ${extra.supplierOrInstitute || "לא צוין"}`);
    lines.push(`פריט מדויק להזמנה: ${extra.exactItem || "לא צוין"}`);
    lines.push(`פריט מדויק כמות הזנה: ${extra.exactQuantity || "לא צוין"}`);
    lines.push(`עלות כוללת של ההזמנה הזו: ${extra.totalCost || "לא צוין"}`);
    if (extra.lecturerDegrees) lines.push(`תארים אקדמיים של המרצה: ${extra.lecturerDegrees}`);
    lines.push(`לו״ז מפורט: ${extra.detailedSchedule || "לא צוין"}`);
    lines.push("");
    lines.push(`סה"כ פעילויות: ${orderActivities().length}`);
    return lines.join("\n");
  }

  function validateOrder() {
    const { unit, contact, extra } = form;
    const fail = (msg) => { Toast.error(msg); return false; };
    if (!unit.division.trim() || !unit.brigade.trim() || !unit.battalion.trim()) return fail("יש להזין אוגדה, חטיבה וגדוד");
    if (!unit.sector.trim()) return fail("יש להזין גזרת תע״מ");
    if (!unit.exactHeadcount.trim()) return fail("יש להזין סד״כ מדויק");
    if (!contact.personalNumber.trim() || !contact.name.trim() || !contact.phone.trim() || !contact.role.trim())
      return fail("יש למלא את כל פרטי איש הקשר (מ.א, שם, תפקיד וטלפון)");
    for (const a of orderActivities()) {
      const d = getDetails(a.id);
      if (!d.requestedDate || !d.startTime || !d.exactLocation.trim() || !d.supplierConfirmed)
        return fail(`יש למלא את כל פרטי הפעילות: ${a.name}`);
    }
    if (!extra.agmiApproval) return fail("יש לציין אם קיים אישור אג״מי");
    if (!extra.supplierOrInstitute.trim()) return fail("יש להזין ספק/מכון");
    if (!extra.exactItem.trim()) return fail("יש להזין פריט מדויק להזמנה");
    if (!extra.exactQuantity.trim()) return fail("יש להזין כמות הזנה");
    if (!extra.detailedSchedule.trim()) return fail("יש למלא לו״ז מפורט");
    return true;
  }

  function openOrderDialog() {
    const el = document.createElement("div");
    el.className = "dialog";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.dir = "rtl";
    el.innerHTML = orderFormHtml();

    el.addEventListener("input", (e) => {
      const t = e.target;
      if (!t.dataset.group) return;
      setFormValue(t.dataset.group, t.dataset.key, t.value, t.dataset.activityId);
    });

    el.addEventListener("click", (e) => {
      const trigger = e.target.closest(".select-trigger");
      if (trigger) {
        SelectMenu.open(trigger, ["כן", "לא"], trigger.dataset.value, (value) => {
          trigger.dataset.value = value;
          trigger.querySelector("span").textContent = value;
          setFormValue(trigger.dataset.group, trigger.dataset.key, value, trigger.dataset.activityId);
        });
        return;
      }
      if (e.target.closest("[data-close]")) { closeOrder && closeOrder(); return; }
      if (e.target.closest("[data-copy-order]")) {
        if (!validateOrder()) return;
        copyText(buildOrderText());
        Toast.success("פרטי ההזמנה הועתקו ללוח!");
        return;
      }
      if (e.target.closest("[data-send-order]")) {
        if (!validateOrder()) return;
        const subject = encodeURIComponent(SETTINGS.orderSubject);
        const body = encodeURIComponent(buildOrderText());
        window.location.href = `mailto:${SETTINGS.orderEmail}?subject=${subject}&body=${body}`;
        closeOrder && closeOrder();
        form = emptyForm();
      }
    });

    closeOrder = openModal(el, { closingMs: 200, onClose: () => { SelectMenu.close(); closeOrder = null; } });
  }

  /* ------------------------------------------------------------------ */
  /* Wiring                                                              */
  /* ------------------------------------------------------------------ */
  function onSelectionChange() {
    syncCards();
    renderSidebar();
    renderMobileBar();
    if (selected.length === 0) form = emptyForm(); // the original forgets the form when the plan empties
  }

  function copyPlan(where) {
    const items = resolveSelectedItems(selected);
    copyText(buildPlanText(items, getTotals(items).total));
    copiedState[where] = true;
    Toast.success("התוכנית הועתקה ללוח!");
    refreshActions(where);
    setTimeout(() => { copiedState[where] = false; refreshActions(where); }, 3000);
  }
  function refreshActions(where) {
    document.querySelectorAll(`[data-actions="${where}"]`).forEach((el) => (el.innerHTML = planActionsHtml(where)));
  }

  document.addEventListener("click", (e) => {
    const t = e.target;

    // checkbox click: toggle, don't let the card handle it too
    const checkbox = t.closest(".checkbox[data-toggle]");
    if (checkbox) {
      if (!SETTINGS.activitiesDisabled) toggleActivity(checkbox.dataset.toggle);
      return;
    }
    if (t.closest("[data-stop]")) return;

    const card = t.closest(".card[data-activity]");
    if (card) {
      if (!SETTINGS.activitiesDisabled) toggleActivity(card.dataset.activity);
      return;
    }

    const jump = t.closest("[data-jump]");
    if (jump) {
      const target = document.getElementById(`cat-${jump.dataset.jump}`);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (t.closest("[data-back-top]")) {
      document.getElementById("catalog").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const remove = t.closest("[data-remove]");
    if (remove) { removeActivity(remove.dataset.remove); return; }

    const copy = t.closest("[data-copy-plan]");
    if (copy) { copyPlan(copy.dataset.copyPlan); return; }

    if (t.closest("[data-open-order]")) { openOrderDialog(); return; }
    if (t.closest("[data-open-sheet]")) { openSheet(); return; }
  });

  // settings shown in the static page
  document.querySelectorAll("[data-setting]").forEach((el) => {
    const v = SETTINGS[el.dataset.setting];
    el.textContent = (typeof v === "number" ? fmt(v) : v) + (el.dataset.suffix || "");
  });

  renderCatalog();
  renderSidebar();
  renderMobileBar();
})();
