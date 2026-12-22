// Cloudflare Worker: auth + tenant dashboard routing + signup/onboarding flow.
// Falls back to static assets (the marketing site) for everything else.

const SESSION_COOKIE = 'session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const NO_STORE = 'private, no-store, no-cache, must-revalidate';
const VERIFICATION_TTL_SECONDS = 60 * 60 * 24; // 24 hours
const RESET_TTL_SECONDS = 60 * 60; // 1 hour
const NOTIFY_EMAIL = 'info@claims-collection.net';
const SUPPORT_EMAIL = 'info@claims-collection.net';
const SALES_EMAIL = 'info@claims-collection.net';
const FROM_EMAIL = 'clAIms <info@claims-collection.net>';

// Shared brand typography + motion for every standalone page the worker renders.
const BRAND_FONTS_HEAD = '<link rel="preconnect" href="https://fonts.googleapis.com">' +
  '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500..800&family=Instrument+Sans:ital,wght@0,400..700;1,400..700&family=JetBrains+Mono:wght@400..700&display=swap" rel="stylesheet">';
const BRAND_FONT_BODY = '"Instrument Sans","IBM Plex Sans",system-ui,-apple-system,Segoe UI,sans-serif';
const BRAND_FONT_DISPLAY = '"Bricolage Grotesque","Space Grotesk",system-ui,sans-serif';
const BRAND_BASE_CSS =
  ':root{--clms-ease:cubic-bezier(.16,1,.3,1);--clms-spring:cubic-bezier(.34,1.56,.64,1);}' +
  'body{font-family:' + BRAND_FONT_BODY + ';-webkit-font-smoothing:antialiased;background-image:radial-gradient(1000px 520px at 6% -10%,rgba(194,155,87,.13),transparent 60%),radial-gradient(800px 460px at 100% 0%,rgba(47,122,107,.09),transparent 60%);background-attachment:fixed;}' +
  'h1,h2,h3,.acct-brand,.ty-card h1,.plan-name{font-family:' + BRAND_FONT_DISPLAY + ';letter-spacing:-0.015em;font-variation-settings:"opsz" 40;}' +
  'code,pre,.mono{font-family:"JetBrains Mono","IBM Plex Mono",ui-monospace,monospace;}' +
  '@keyframes clmsIn{from{opacity:0;transform:translateY(16px);}to{opacity:1;transform:none;}}' +
  '.acct-card,.ty-card,.card,.plan-banner,.restricted-box,.sub-card,.gate{animation:clmsIn .6s var(--clms-ease) both;}' +
  '.acct-card:nth-child(2),.plan-banner+.acct-card{animation-delay:.08s;}.acct-card:nth-child(3){animation-delay:.16s;}.acct-card:nth-child(4){animation-delay:.24s;}.acct-card:nth-child(n+5){animation-delay:.3s;}' +
  '.acct-panel.active{animation:clmsIn .45s var(--clms-ease) both;}' +
  '.acct-card,.card,.ty-card{transition:transform .4s var(--clms-ease),box-shadow .4s ease,border-color .3s ease;}' +
  '.acct-card:hover{transform:translateY(-2px);box-shadow:0 22px 44px -22px rgba(23,23,23,.28);border-color:#DCC393;}' +
  '.acct-tab{position:relative;border-bottom-color:transparent!important;transition:color .2s ease;}' +
  '.acct-tab::after{content:"";position:absolute;left:14px;right:14px;bottom:-1px;height:3px;border-radius:3px 3px 0 0;background:linear-gradient(90deg,#C29B57,#2F7A6B);transform:scaleX(0);transform-origin:left;transition:transform .35s var(--clms-ease);}' +
  '.acct-tab.active::after{transform:scaleX(1);}' +
  '.acct-brand{position:relative;padding-left:14px;}' +
  '.acct-brand::before{content:"";position:absolute;left:0;top:50%;width:4px;height:60%;transform:translateY(-50%);border-radius:2px;background:linear-gradient(180deg,#C29B57,#2F7A6B);}' +
  '.btn-dark,.btn-outline,.btn-to-dashboard,.btn-sm,button.primary,a.btn,.btn{transition:transform .35s var(--clms-spring),box-shadow .3s ease,opacity .2s ease,border-color .2s ease,color .2s ease,background .2s ease;}' +
  '.btn-dark:hover,.btn-outline:hover,.btn-to-dashboard:hover,a.btn:hover,.btn:hover{transform:translateY(-2px);box-shadow:0 12px 24px -12px rgba(23,23,23,.45);}' +
  '.btn-dark:active,.btn-outline:active,.btn-to-dashboard:active,a.btn:active,.btn:active{transform:translateY(0) scale(.98);transition-duration:.08s;}' +
  '.acct-field .acct-value{transition:border-color .25s ease;}.acct-field:hover .acct-value{border-bottom-color:#DCC393;}' +
  '.acct-role-badge{font-family:"JetBrains Mono","IBM Plex Mono",monospace;font-weight:600;}' +
  '::selection{background:#F3E9D8;color:#171717;}' +
  ':focus-visible{outline:2px solid #2F7A6B;outline-offset:3px;border-radius:4px;}' +
  '@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.001ms!important;animation-delay:0ms!important;transition-duration:.001ms!important;}}';
const OPERATIONS_FROM_EMAIL = 'clAIms Operations <operations@claims-collection.net>';
const SITE_URL = 'https://claims-collection.net';
const OFFICE_LABELS = { arizona: 'Arizona', dallas: 'Dallas', houston: 'Houston', hillcountry: 'Hill Country' };
const DEFAULT_DEPARTMENT_LABELS = { mitigation: 'Mitigation', contents: 'Contents', reconstruction: 'Reconstruction' };
const CONCIERGE_INTEGRATION_MSG = 'The clAIms team sets up and maintains integrations for you, so everything stays seamless. Use "Request an Integration" on the dashboard Integrations panel (or email info@claims-collection.net) and we will connect it promptly.';

// Per-company workspace config. tenants.offices stores an ordered array of
// [key, label] pairs (jsonb objects lose key order); tenants.departments
// stores label renames for the three standard pipelines. Null means defaults.
function normalizeConfigEntries(raw, maxEntries) {
  if (!raw) return null;
  let entries = [];
  if (Array.isArray(raw)) {
    for (const it of raw) {
      if (Array.isArray(it) && it.length >= 2) entries.push([it[0], it[1]]);
      else if (it && typeof it === 'object') entries.push([it.key, it.label]);
    }
  } else if (typeof raw === 'object') {
    entries = Object.keys(raw).map(function (k) { return [k, raw[k]]; });
  } else {
    return null;
  }
  const out = {};
  let n = 0;
  for (const pair of entries) {
    const key = String(pair[0] == null ? '' : pair[0]).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    const label = String(pair[1] == null ? '' : pair[1]).trim().slice(0, 40);
    if (!key || !label || out[key]) continue;
    out[key] = label;
    n++;
    if (maxEntries && n >= maxEntries) break;
  }
  return n ? out : null;
}
const MAX_OFFICES = 24;
function resolveOffices(raw) {
  return normalizeConfigEntries(raw, MAX_OFFICES) || OFFICE_LABELS;
}
// Departments: null -> the three restoration defaults; entries that only use
// the default keys -> renames of those pipelines; anything else -> the
// company's own ordered list (e.g. a holding company whose "departments" are
// its operating companies), up to 16.
const MAX_DEPARTMENTS = 16;
function resolveDepartments(raw) {
  const entries = normalizeConfigEntries(raw, MAX_DEPARTMENTS);
  if (!entries) return Object.assign({}, DEFAULT_DEPARTMENT_LABELS);
  const keys = Object.keys(entries);
  const renameOnly = keys.every(function (k) { return !!DEFAULT_DEPARTMENT_LABELS[k]; });
  if (renameOnly) {
    return {
      mitigation: entries.mitigation || DEFAULT_DEPARTMENT_LABELS.mitigation,
      contents: entries.contents || DEFAULT_DEPARTMENT_LABELS.contents,
      reconstruction: entries.reconstruction || DEFAULT_DEPARTMENT_LABELS.reconstruction
    };
  }
  return entries;
}
// Which part of the company a teammate may see. Admins see everything. For
// managers and employees two optional limits apply together: their office
// (city) and their businesses (users.departments, a list of department keys;
// null = every business). A member with neither limit sees the whole company.
function userDepartments(user) {
  if (!user) return null;
  let d = user.departments;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = null; } }
  if (!Array.isArray(d)) return null;
  const keys = d.map(function (k) { return String(k || '').trim(); }).filter(Boolean);
  return keys.length ? keys : null;
}
// The cities a teammate covers: users.offices (a list of office keys; null =
// every city). Older rows only have the single users.office, which counts as
// a one-city list. users.office is still kept as the first city so places
// that only need "their office" keep working.
function userOffices(user) {
  if (!user) return null;
  let o = user.offices;
  if (typeof o === 'string') { try { o = JSON.parse(o); } catch (e) { o = null; } }
  if (Array.isArray(o)) {
    const keys = o.map(function (k) { return String(k || '').trim(); }).filter(Boolean);
    if (keys.length) return keys;
    return null;
  }
  return user.office ? [String(user.office)] : null;
}
function pgInList(keys) { return 'in.(' + keys.map(function (k) { return '"' + String(k).replace(/["\\]/g, '') + '"'; }).join(',') + ')'; }
// Customer-level access: a teammate limited to the customers whose name,
// parent or contact-email domain matches one of their patterns (Angela on
// "billingsley" / "thousand oaks" sees only the Billingsley properties).
// Patterns are plain words, matched case-insensitively as substrings.
// Customer access: comma-separated fragments matched against the customer
// name, QuickBooks parent and contact email. A fragment starting with '-'
// EXCLUDES instead ("-billingsley": every customer except Billingsley), so
// one teammate can own a set of accounts and a colleague on the same IES
// file can see everything else.
function userCustomerPatterns(user) {
if (!user || user.role === 'admin') return null;
const raw = user.customer_scope;
if (!raw) return null;
const list = String(raw).split(/[,;\n]+/).map(function (x) { return x.trim().toLowerCase().replace(/[(),*%"\\]/g, ''); });
const include = [], exclude = [];
list.forEach(function (x) {
if (x.charAt(0) === '-' || x.charAt(0) === '!') { const v = x.slice(1).trim(); if (v.length >= 2) exclude.push(v); }
else if (x.length >= 2) include.push(x);
});
if (!include.length && !exclude.length) return null;
return { include: include.slice(0, 20), exclude: exclude.slice(0, 20) };
}
function customerScopeQuery(user) {
const pats = userCustomerPatterns(user);
if (!pats) return '';
let q = '';
if (pats.include.length) {
const parts = [];
pats.include.forEach(function (p) {
const enc = encodeURIComponent('*' + p + '*');
parts.push('customer_name.ilike.' + enc, 'qbo_parent.ilike.' + enc, 'contact_email.ilike.' + enc);
});
q += '&or=(' + parts.join(',') + ')';
}
// PostgREST: each excluded fragment must miss all three columns.
pats.exclude.forEach(function (p) {
const enc = encodeURIComponent('*' + p + '*');
q += '&and=(or(customer_name.is.null,customer_name.not.ilike.' + enc + '),or(qbo_parent.is.null,qbo_parent.not.ilike.' + enc + '),or(contact_email.is.null,contact_email.not.ilike.' + enc + '))';
});
return q;
}
function customerInScope(user, acct) {
const pats = userCustomerPatterns(user);
if (!pats) return true;
const hay = [acct.customer_name, acct.qbo_parent, acct.contact_email].map(function (v) { return String(v || '').toLowerCase(); }).join(' | ');
if (pats.exclude.some(function (p) { return hay.indexOf(p) !== -1; })) return false;
if (!pats.include.length) return true;
return pats.include.some(function (p) { return hay.indexOf(p) !== -1; });
}
// Do two teammates share a city (or does either cover every city)?
function officesOverlap(a, b) {
  const x = userOffices(a), y = userOffices(b);
  if (!x || !y) return true;
  return x.some(function (k) { return y.indexOf(k) !== -1; });
}
// Is an IES / QuickBooks company file (integration row) one this teammate
// works? The file's invoices are filed under its office key and business, so
// the same two limits decide: a scoped teammate only sees the files on their
// access list, never the other files' names, credits or totals.
function connInScope(user, conn) {
  if (!user || user.role === 'admin') return true;
  const label = qboConnOfficeLabel(conn);
  return accountInScope(user, { office: officeSlugOf(label) || '', department: (conn.cfg && conn.cfg.department) || '' });
}
// PostgREST filter fragment ('&office=in.(...)&department=in.(...)') for the
// accounts a user may see; '' for admins and unrestricted members.
function accountScopeQuery(user) {
  if (!user || user.role === 'admin') return '';
  let q = '';
  const offices = userOffices(user);
  if (offices) q += '&office=' + (offices.length === 1 ? 'eq.' + encodeURIComponent(offices[0]) : pgInList(offices));
  const depts = userDepartments(user);
  if (depts) q += '&department=' + pgInList(depts);
  q += customerScopeQuery(user);
  return q;
}
// Same rule applied to one account row already in hand.
function accountInScope(user, acct) {
  if (!user || user.role === 'admin') return true;
  const offices = userOffices(user);
  if (offices && offices.indexOf(String(acct.office || '')) === -1) return false;
  const depts = userDepartments(user);
  if (depts && depts.indexOf(String(acct.department || '')) === -1) return false;
  if (!customerInScope(user, acct)) return false;
  return true;
}
// Companies whose admins connect their own accounting system from the
// dashboard (tenants.integration_mode). 'quickbooks' shows a QuickBooks-only
// setup card; null keeps the concierge flow where the clAIms team wires it.
const SELF_SERVE_INTEGRATION_MODES = { quickbooks: 'QuickBooks Online' };
function selfServeIntegrationMode(t) {
  if (!t) return null;
  const mode = String(t.tenant_integration_mode !== undefined ? t.tenant_integration_mode : t.integration_mode || '').trim().toLowerCase();
  return SELF_SERVE_INTEGRATION_MODES[mode] ? mode : null;
}
function canSelfServeIntegrations(user) {
  return !!user && (user.tenant_slug === 'base' || !!selfServeIntegrationMode(user));
}

// Per-company settings (tenants.settings jsonb): branding colours for the
// signed-in pages and the outbound-email policy. Accepts a tenants row
// ({ settings }) or a session user ({ tenant_settings }).
const THEME_KEYS = ['navy', 'accent', 'ink', 'paper', 'accentText'];
function tenantSettingsOf(t) {
  if (!t) return {};
  let raw = t.tenant_settings !== undefined ? t.tenant_settings : t.settings;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { raw = null; } }
  return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
}
// Optional feature packs, switched on per company in tenants.settings.features
// ({ claimsOps: true }). 'claimsOps' is the claims-operations pack built for
// Revolve: claim status, follow-up flags, business-level access for
// teammates, team cadences, escalation pills everywhere and the
// "Sent to Legal, DO NOT CONTACT" wording. Companies without it keep the
// standard dashboard unchanged.
function tenantFeatures(t) {
  const f = tenantSettingsOf(t).features;
  if (Array.isArray(f)) { const o = {}; f.forEach(function (k) { o[String(k)] = true; }); return o; }
  return (f && typeof f === 'object') ? f : {};
}
function featureOn(t, name) { return !!tenantFeatures(t)[name]; }
function claimsOpsOn(t) { return featureOn(t, 'claimsOps'); }
const COLLECTIONS_LABEL = 'DO NOT CONTACT - Sent to Collections Agency';
const LEGAL_LABEL = 'Sent to Legal, DO NOT CONTACT';
function dncLabelFor(t) { return claimsOpsOn(t) ? LEGAL_LABEL : COLLECTIONS_LABEL; }
function safeHexColor(v) {
  const s = String(v == null ? '' : v).trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : null;
}
// A co-brand logo shown beside the clAIms mark: a small data: PNG/SVG/WebP
// (what the onboarding page uploads) or an https URL.
const THEME_LOGO_MAX = 120000;
function safeLogoSrc(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s || s.length > THEME_LOGO_MAX) return null;
  if (/^data:image\/(png|svg\+xml|webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
  if (/^https:\/\/[^\s"'<>]+$/i.test(s)) return s;
  return null;
}
function tenantTheme(t) {
  const theme = tenantSettingsOf(t).theme;
  if (!theme || typeof theme !== 'object') return null;
  const out = {};
  THEME_KEYS.forEach(function (k) { const c = safeHexColor(theme[k]); if (c) out[k] = c; });
  const logo = safeLogoSrc(theme.logo);
  if (logo) { out.logo = logo; out.logoAlt = String(theme.logoAlt || '').replace(/[<>"]/g, '').slice(0, 80) || 'Company logo'; }
  return (out.navy || out.accent || out.logo) ? out : null;
}
// Drops the company logo into the page header next to the clAIms mark
// (dashboard .gh-title, account .acct-brand, subscription .sub-brand).
function tenantLogoMarkup(theme) {
  if (!theme || !theme.logo) return '';
  const css = '<style id="tenant-logo-style">' +
    '.gh-cobrand-sep{display:inline-block;width:1px;height:26px;background:rgba(255,255,255,.28);margin:0 4px 0 6px;}' +
    '.gh-cobrand{height:30px;width:auto;max-width:200px;display:block;object-fit:contain;}' +
    '.acct-brand .gh-cobrand,.sub-brand .gh-cobrand{display:inline-block;vertical-align:middle;height:26px;margin-left:12px;padding-left:12px;border-left:1px solid rgba(255,255,255,.28);max-width:180px;}' +
    '@media (max-width:820px){.gh-cobrand{height:22px;max-width:120px;}.gh-cobrand-sep{height:20px;}}' +
    '</style>';
  const js = '<script>(function(){function place(){' +
    'var src=' + JSON.stringify(theme.logo) + ',alt=' + JSON.stringify(theme.logoAlt || 'Company logo') + ';' +
    'function img(){var i=document.createElement("img");i.className="gh-cobrand";i.src=src;i.alt=alt;i.decoding="async";return i;}' +
    'var t=document.querySelector(".gh-title");' +
    'if(t&&!t.querySelector(".gh-cobrand")){var logo=t.querySelector(".gh-logo");var sep=document.createElement("span");sep.className="gh-cobrand-sep";var i=img();if(logo&&logo.nextSibling){t.insertBefore(sep,logo.nextSibling);t.insertBefore(i,sep.nextSibling);}else{t.appendChild(sep);t.appendChild(i);}}' +
    '["acct-brand","sub-brand"].forEach(function(c){var b=document.querySelector("."+c);if(b&&!b.querySelector(".gh-cobrand"))b.appendChild(img());});' +
    '}if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",place);else place();})();</script>';
  return css + js;
}
// Every company emails customers only from its own people's addresses: a user
// without a connected mailbox (or a verified sending domain) cannot send, and
// the cadence holds that user's sends instead of using a clAIms address. On
// for everyone unless clAIms Ops switches a company off (settings
// requireOwnSender: false).
function requiresOwnSender(t) {
  return tenantSettingsOf(t).requireOwnSender !== false;
}
// Whether emails mention the customer's unapplied payments / credit memos
// (tenants.settings.creditInEmails). Off by default: payers asked about it.
function creditInEmails(t) {
  return tenantSettingsOf(t).creditInEmails === true;
}
// Each teammate's own choice (cadence_settings.credit_in_emails) wins over
// the company default: every user, employee or admin, has the switch.
function creditInEmailsFor(settings, t) {
  if (settings && typeof settings.credit_in_emails === 'boolean') return settings.credit_in_emails;
  return creditInEmails(t);
}
// POST /api/company/settings { creditInEmails } - the few company-wide
// preferences a company admin sets from the dashboard.
async function handleCompanySettingsSave(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false }, 401);
  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
  // Mention unapplied credit: a per-user switch that every role has. It is
  // saved on the user's own cadence settings; an admin's choice also becomes
  // the company default that new teammates start from.
  if (typeof body.creditInEmails === 'boolean') {
    const existing = await pgSelectOne(env, 'cadence_settings', 'tenant_id=' + pgEq(user.tenant_id) + '&user_id=' + pgEq(user.id) + '&select=id');
    if (existing) await pgUpdate(env, 'cadence_settings', 'id=' + pgEq(existing.id), { credit_in_emails: body.creditInEmails });
    else await pgInsert(env, 'cadence_settings', Object.assign({}, CADENCE_DEFAULTS, { tenant_id: user.tenant_id, user_id: user.id, credit_in_emails: body.creditInEmails }));
    try { await logUserActivity(env, user, null, 'settings', 'Mention unapplied credit in my emails: ' + (body.creditInEmails ? 'on' : 'off') + '.'); } catch (e) {}
    if (user.role !== 'admin') return json({ ok: true, creditInEmails: body.creditInEmails });
  }
  if (user.role !== 'admin') return json({ ok: false, error: 'Only an admin can change company settings.' }, 403);
  const current = await pgSelectOne(env, 'tenants', 'id=' + pgEq(user.tenant_id) + '&select=settings');
  const next = Object.assign({}, tenantSettingsOf(current || {}));
  let changed = false;
  if (typeof body.creditInEmails === 'boolean') { if (body.creditInEmails) next.creditInEmails = true; else delete next.creditInEmails; changed = true; }
  if (!changed) return json({ ok: false, error: 'Nothing to update' }, 400);
  await pgUpdate(env, 'tenants', 'id=' + pgEq(user.tenant_id), { settings: Object.keys(next).length ? next : null });
  try { await logUserActivity(env, user, null, 'settings', 'Company setting: mention unapplied credit in emails ' + (next.creditInEmails ? 'on' : 'off') + '.'); } catch (e) {}
  return json({ ok: true, creditInEmails: next.creditInEmails === true });
}
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgba(hex, a) { const c = hexToRgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
function mixHex(hex, withHex, t) {
  const a = hexToRgb(hex), b = hexToRgb(withHex);
  const m = a.map(function (v, i) { return Math.round(v + (b[i] - v) * t); });
  return '#' + m.map(function (v) { return v.toString(16).padStart(2, '0'); }).join('').toUpperCase();
}
function readableOn(hex) {
  const c = hexToRgb(hex);
  const lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  return lum > 0.6 ? '#171717' : '#FFFFFF';
}
// Overrides for the signed-in pages: the dashboard reads CSS variables, the
// account/subscription pages are restyled by selector. Served inline from the
// page handlers so there is no flash of the default brand.
function tenantThemeStyle(theme) {
  if (!theme || !(theme.navy || theme.accent)) return '';
  const navy = theme.navy || '#171717';
  const accent = theme.accent || '#C29B57';
  const ink = theme.ink || mixHex(navy, '#000000', 0.2);
  const paper = theme.paper || mixHex(accent, '#FFFFFF', 0.92);
  const accentText = theme.accentText || readableOn(accent);
  const accentSoft = mixHex(accent, '#FFFFFF', 0.82);
  const navyDeep = mixHex(navy, '#000000', 0.25);
  const css =
    ':root{--brand-navy:' + navy + ';--brand-rust:' + accent + ';--ink:' + ink + ';--paper:' + paper + ';--teal:' + mixHex(navy, accent, 0.35) + ';--teal-soft:' + accentSoft + ';--sf-blue:' + mixHex(navy, accent, 0.35) + ';--shadow-soft:0 1px 2px ' + rgba(navy, 0.05) + ', 0 8px 24px -12px ' + rgba(navy, 0.2) + ';--shadow-lift:0 2px 4px ' + rgba(navy, 0.06) + ', 0 18px 40px -18px ' + rgba(navy, 0.3) + ';}' +
    '.gh-account-link:not(.gh-home-link),.acct-role-badge.admin,.btn-to-dashboard{color:' + accentText + '!important;background:' + accent + '!important;}' +
    '.gh-account-link:hover{box-shadow:0 10px 24px -10px ' + rgba(accent, 0.7) + '!important;}' +
    '.gh-home-link,.gh-logout-btn{color:' + mixHex(accent, '#FFFFFF', 0.6) + '!important;background:transparent!important;}' +
    '.gh-home-link:hover,.gh-logout-btn:hover{color:#fff!important;border-color:' + accent + '!important;}' +
    '.global-header{background:linear-gradient(90deg,' + navy + ',' + navyDeep + ')!important;}' +
    '.sidebar{background:' + navy + '!important;}' +
    '.nav-item.active::before{background:' + accent + '!important;}.nav-item.active .ic{border-color:' + accent + '!important;color:' + accent + '!important;}' +
    '.topbar h1::after{background:linear-gradient(90deg,' + accent + ',' + rgba(accent, 0) + ')!important;}' +
    '.btn-primary{background:' + ink + '!important;border-color:' + ink + '!important;}' +
    '.badge.dept{background:' + accentSoft + '!important;color:' + ink + '!important;}' +
    /* account + subscription pages */
    'body{background-image:radial-gradient(1000px 520px at 6% -10%,' + rgba(accent, 0.16) + ',transparent 60%),radial-gradient(800px 460px at 100% 0%,' + rgba(navy, 0.08) + ',transparent 60%)!important;background-color:' + paper + '!important;}' +
    '.acct-topbar,.sub-topbar,.plan-banner,.btn-dark{background:' + navy + '!important;}' +
    '.acct-tab.active{border-bottom-color:' + accent + '!important;}.acct-tab::after{background:linear-gradient(90deg,' + accent + ',' + navy + ')!important;}' +
    '.acct-brand::before{background:linear-gradient(180deg,' + accent + ',' + navy + ')!important;}' +
    '.btn-outline:hover{border-color:' + accent + '!important;color:' + ink + '!important;}' +
    '.plan-banner .plan-label,.plan-feature-list li:before{color:' + accent + '!important;}' +
    '.acct-card:hover{border-color:' + mixHex(accent, '#FFFFFF', 0.5) + '!important;}' +
    '#clms-help-btn{background:' + accent + '!important;color:' + accentText + '!important;}';
  return '<style id="tenant-theme">' + css + '</style>';
}
// Drops the company's theme into a page's <head> (before </head> so it wins
// over the page's own :root block).
function withTenantTheme(html, user) {
  const theme = tenantTheme(user);
  const style = tenantThemeStyle(theme) + tenantLogoMarkup(theme);
  if (!style) return html;
  if (html.indexOf('</head>') !== -1) return html.replace('</head>', style + '</head>');
  // dashboard.html has no </head>: land right after its main stylesheet.
  if (html.indexOf('</style>') !== -1) return html.replace('</style>', '</style>' + style);
  return style + html;
}
async function tenantHasConnectedIntegration(env, tenantId) {
  try {
    const row = await pgSelectOne(env, 'integrations', 'tenant_id=' + pgEq(tenantId) + '&status=' + pgEq('connected') + '&select=id');
    return !!row;
  } catch (e) { return false; }
}

const PERSONAL_EMAIL_DOMAINS = new Set([
  'gmail.com','yahoo.com','outlook.com','hotmail.com','icloud.com','aol.com',
  'protonmail.com','live.com','msn.com','me.com','mail.com','gmx.com'
]);

const STRIPE_LINKS = {
  starter: 'https://buy.stripe.com/3cI9AM8I3a1j5Rnf5Zb7y00',
  growth: 'https://buy.stripe.com/dRm5kw2jF8Xf6Vr0b5b7y01',
  enterprise: null
};

// ---------------------------------------------------------------------------
// Billing exemption policy
// Exactly one company is exempt from payment: the platform's own workspace
// (tenants.slug 'base', tenant id 1), administered by
// info@claims-collection.net. Every other company must pay through Stripe
// before anyone on it can sign in, keeps access only while it is paid up
// (see tenantLockState), and nothing in this file marks a company active
// without a successful Stripe payment (see activateTenantAfterPayment).
// The 'base' slug cannot be produced by signup (uniqueSlug never reuses an
// existing slug), so the slug is the exemption key.
// ---------------------------------------------------------------------------
const BILLING_EXEMPT_TENANT_SLUG = 'base';
const BILLING_EXEMPT_ADMIN_EMAIL = 'info@claims-collection.net';
// Accepts a tenants row ({ slug }) or a session user ({ tenant_slug }).
function isBillingExempt(t) {
  if (!t) return false;
  const slug = t.slug !== undefined ? t.slug : t.tenant_slug;
  return String(slug || '') === BILLING_EXEMPT_TENANT_SLUG;
}
// Stripe Payment Link for a company that still has to pay. The plan the
// clAIms team selected for the company wins over the size-based
// recommendation; null when the plan has no self-serve link (Enterprise).
function checkoutUrlFor(tenant, email) {
  if (!tenant) return null;
  const plan = tenant.selected_plan || tenant.recommended_plan || 'starter';
  const link = STRIPE_LINKS[plan];
  if (!link) return null;
  return link + '?prefilled_email=' + encodeURIComponent(email || '') + '&client_reference_id=' + tenant.id;
}

const HELP_WIDGET_HTML = '<style>' +
  '#clms-help-btn{position:fixed;bottom:24px;right:24px;width:56px;height:56px;border-radius:50%;background:#C29B57;color:#171717;border:none;box-shadow:0 10px 30px -8px rgba(23,23,23,0.45);cursor:pointer;font-family:"Instrument Sans",Arial,sans-serif;font-weight:700;font-size:22px;z-index:99999;display:flex;align-items:center;justify-content:center;transition:transform .15s ease, box-shadow .15s ease;line-height:1;}' +
  '#clms-help-btn:hover{transform:scale(1.06);box-shadow:0 14px 36px -8px rgba(23,23,23,0.55);}' +
  '#clms-help-panel{position:fixed;bottom:92px;right:24px;width:320px;max-width:calc(100vw - 32px);background:#fff;border:1px solid #E5E0D2;border-radius:14px;box-shadow:0 24px 60px -20px rgba(23,23,23,0.35);z-index:99999;display:none;overflow:hidden;font-family:"Instrument Sans",Arial,sans-serif;}' +
  '#clms-help-panel.open{display:block;}' +
  '#clms-help-panel .chp-head{background:#171717;color:#fff;padding:14px 16px;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;}' +
  '#clms-help-panel .chp-head h2{margin:0;font-size:14px;font-weight:600;}' +
  '#clms-help-panel .chp-head span{display:block;font-size:10.5px;color:#DCC393;margin-top:3px;}' +
  '#clms-help-panel .chp-close{background:none;border:none;color:#D8D4C8;font-size:18px;cursor:pointer;line-height:1;padding:0;}' +
  '#clms-help-panel .chp-close:hover{color:#fff;}' +
  '#clms-help-panel .chp-body{padding:16px;}' +
  '#clms-help-panel input,#clms-help-panel textarea{width:100%;font-family:inherit;font-size:13px;color:#171717;border:1.5px solid #E5E0D2;border-radius:8px;padding:9px 11px;background:#FBFAF6;margin-bottom:10px;box-sizing:border-box;}' +
  '#clms-help-panel textarea{min-height:70px;resize:vertical;}' +
  '#clms-help-panel input:focus,#clms-help-panel textarea:focus{outline:2px solid #2F7A6B;outline-offset:2px;border-color:#C29B57;}' +
  '#clms-help-btn:focus-visible,#clms-help-panel .chp-close:focus-visible,#clms-help-panel button.chp-submit:focus-visible{outline:2px solid #2F7A6B;outline-offset:3px;}' +
  '#clms-help-panel button.chp-submit{width:100%;background:#171717;color:#fff;font-weight:600;font-size:13px;padding:10px;border:none;border-radius:8px;cursor:pointer;}' +
  '#clms-help-panel button.chp-submit:hover{opacity:.87;}' +
  '#clms-help-panel button.chp-submit:disabled{opacity:.6;cursor:default;}' +
  '#clms-help-panel .chp-note{font-size:11.5px;color:#615D53;margin-top:10px;line-height:1.5;}' +
  '#clms-help-panel .chp-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}' +
  '#clms-help-panel .chp-status{display:none;padding:12px 15px;font-size:12.5px;border-radius:8px;margin-top:4px;line-height:1.5;}' +
  '#clms-help-panel .chp-status.ok{display:block;background:#DFEEE9;color:#1E5245;}' +
  '#clms-help-panel .chp-status.err{display:block;background:#F7E2DF;color:#6E3B3B;}' +
  '@media (max-width:420px){#clms-help-btn{bottom:16px;right:16px;}#clms-help-panel{right:16px;bottom:80px;}}' +
  '</style>' +
  '<button id="clms-help-btn" aria-label="Customer support and help" aria-haspopup="dialog" aria-expanded="false" aria-controls="clms-help-panel" onclick="clmsToggleHelp()">?</button>' +
  '<div id="clms-help-panel" role="dialog" aria-modal="false" aria-labelledby="chp-title">' +
  '<div class="chp-head"><div><h2 id="chp-title">Need help?</h2><span>We usually reply within one business day</span></div>' +
  '<button class="chp-close" aria-label="Close help" onclick="clmsToggleHelp(false)">&times;</button></div>' +
  '<div class="chp-body">' +
  '<form id="clms-help-form" onsubmit="return clmsSubmitHelp(event)">' +
  '<label for="chp-name" class="chp-sr">Your name</label><input type="text" id="chp-name" placeholder="Your name" autocomplete="name" required>' +
  '<label for="chp-email" class="chp-sr">Your email</label><input type="email" id="chp-email" placeholder="Your email" autocomplete="email" required>' +
  '<label for="chp-message" class="chp-sr">How can we help?</label><textarea id="chp-message" placeholder="How can we help?" required></textarea>' +
  '<button type="submit" class="chp-submit" id="chp-submit-btn">Send message</button>' +
  '</form>' +
  '<div class="chp-status" id="chp-status" role="status" aria-live="polite"></div>' +
  '<div class="chp-note">Or email us directly at <a href="mailto:info@claims-collection.net" style="color:#7F5F24;font-weight:600;">info@claims-collection.net</a></div>' +
  '</div></div>' +
  '<script>' +
  'function clmsToggleHelp(force){' +
  'var p=document.getElementById("clms-help-panel"),b=document.getElementById("clms-help-btn");' +
  'var open=(typeof force==="boolean")?force:!p.classList.contains("open");' +
  'p.classList.toggle("open",open);b.setAttribute("aria-expanded",open?"true":"false");' +
  'if(open){var f=document.getElementById("chp-name");if(f){setTimeout(function(){f.focus();},20);}}else{b.focus();}' +
  '}' +
  'document.addEventListener("keydown",function(e){if(e.key==="Escape"){var p=document.getElementById("clms-help-panel");if(p&&p.classList.contains("open")){clmsToggleHelp(false);}}});' +
  'function clmsSubmitHelp(e){' +
  'e.preventDefault();' +
  'var btn=document.getElementById("chp-submit-btn");' +
  'var status=document.getElementById("chp-status");' +
  'status.className="chp-status";status.textContent="";' +
  'var name=document.getElementById("chp-name").value.trim();' +
  'var email=document.getElementById("chp-email").value.trim();' +
  'var message=document.getElementById("chp-message").value.trim();' +
  'if(!name||!email||!message){return false;}' +
  'btn.disabled=true;btn.textContent="Sending...";' +
  'fetch("/api/support",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:name,email:email,message:message,page:location.href})})' +
  '.then(function(r){return r.json().then(function(d){return {ok:r.ok,data:d};});})' +
  '.then(function(res){' +
  'btn.disabled=false;btn.textContent="Send message";' +
  'if(res.ok&&res.data&&res.data.ok){' +
  'status.className="chp-status ok";' +
  'status.textContent="Thanks, "+name.split(" ")[0]+" — we got your message and will reply to "+email+" soon.";' +
  'document.getElementById("clms-help-form").reset();' +
  '}else{' +
  'status.className="chp-status err";' +
  'status.textContent=(res.data&&res.data.error)||"Something went wrong sending your message. Please email info@claims-collection.net directly.";' +
  '}' +
  '})' +
  '.catch(function(){' +
  'btn.disabled=false;btn.textContent="Send message";' +
  'status.className="chp-status err";' +
  'status.textContent="Network error — please email info@claims-collection.net directly.";' +
  '});' +
  'return false;' +
  '}' +
  '<' + '/script>';

const RESET_PASSWORD_SCRIPT = '<script>' +
  '(function(){' +
  'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
  'ready(function(){' +
  'var resetView=document.getElementById("resetView");' +
  'var authCard=resetView?resetView.parentElement:null;' +
  'if(!resetView||!authCard){return;}' +
  'var resetNote=document.getElementById("resetNote");' +
  'if(resetNote){resetNote.classList.remove("show");}' +
  'var confirmView=document.createElement("div");' +
  'confirmView.id="clmsResetConfirmView";' +
  'confirmView.style.display="none";' +
  'confirmView.innerHTML=' +
  '\'<div class="auth-eyebrow">Reset Password</div>\'+' +
  '\'<h1>Choose a new password</h1>\'+' +
  '\'<p class="auth-sub">Enter a new password for your account.</p>\'+' +
  '\'<div class="auth-field"><label>New Password</label><input type="password" id="clms-rc-password" placeholder="At least 8 characters" autocomplete="new-password"></div>\'+' +
  '\'<div class="auth-field"><label>Confirm New Password</label><input type="password" id="clms-rc-confirm" placeholder="Re-enter new password" autocomplete="new-password"></div>\'+' +
  '\'<button class="btn-auth" id="clms-rc-submit">Set New Password</button>\'+' +
  '\'<div class="auth-note" id="clmsResetConfirmNote"></div>\';' +
  'authCard.appendChild(confirmView);' +
  'var resetToken=null;' +
  'try{var params=new URLSearchParams(location.search);resetToken=params.get("reset_token");}catch(e){}' +
  'function showConfirmView(){' +
  'var loginView=document.getElementById("loginView");' +
  'if(loginView){loginView.style.display="none";}' +
  'resetView.style.display="none";' +
  'confirmView.style.display="block";' +
  '}' +
  'function backToLogin(){' +
  'confirmView.style.display="none";' +
  'resetView.style.display="none";' +
  'var loginView=document.getElementById("loginView");' +
  'if(loginView){loginView.style.display="block";}' +
  '}' +
  'document.getElementById("clms-rc-submit").addEventListener("click",function(){' +
  'var password=document.getElementById("clms-rc-password").value;' +
  'var confirmPassword=document.getElementById("clms-rc-confirm").value;' +
  'var note=document.getElementById("clmsResetConfirmNote");' +
  'note.classList.add("show");' +
  'if(!password||password.length<8){note.textContent="Password must be at least 8 characters.";return;}' +
  'if(password!==confirmPassword){note.textContent="Passwords do not match.";return;}' +
  'if(!resetToken){note.textContent="This reset link is missing its token. Please use the link from your email.";return;}' +
  'var btn=document.getElementById("clms-rc-submit");' +
  'btn.disabled=true;' +
  'note.textContent="Updating your password...";' +
  'fetch("/api/reset-password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:resetToken,password:password,confirmPassword:confirmPassword})})' +
  '.then(function(r){return r.json().then(function(d){return {ok:r.ok,data:d};});})' +
  '.then(function(res){' +
  'btn.disabled=false;' +
  'if(res.ok&&res.data&&res.data.ok){' +
  'note.textContent=(res.data.message&&res.data.redirect!=="/dashboard")?res.data.message:"Password updated — you can log in now.";' +
  'document.getElementById("clms-rc-password").value="";' +
  'document.getElementById("clms-rc-confirm").value="";' +
  'try{history.replaceState(null,"",location.pathname+"#login");}catch(e2){}' +
  'if(res.data.redirect==="/dashboard"){setTimeout(function(){window.location.href="/dashboard";},900);}' +
  'else{setTimeout(backToLogin,2600);}' +
  '}else{' +
  'note.textContent=(res.data&&res.data.error)||"That reset link is invalid or expired.";' +
  '}' +
  '})' +
  '.catch(function(){' +
  'btn.disabled=false;' +
  'note.textContent="Something went wrong. Please try again.";' +
  '});' +
  '});' +
  'window.submitAuthReset=function(){' +
  'var emailInput=document.getElementById("reset-email");' +
  'var email=emailInput?emailInput.value.trim():"";' +
  'var note=document.getElementById("resetNote");' +
  'var rbtn=document.querySelector("#resetView .btn-auth");' +
  'note.classList.add("show");' +
  'if(!email){note.textContent="Please enter your email address.";return;}' +
  'if(!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)){note.textContent="Please enter a valid email address.";return;}' +
  'if(rbtn&&rbtn.disabled){return;}' +
  'if(rbtn){rbtn.disabled=true;}' +
  'note.textContent="Sending reset link...";' +
  'fetch("/api/forgot-password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:email})})' +
  '.then(function(r){return r.json();})' +
  '.then(function(d){' +
  'if(rbtn){rbtn.disabled=false;}' +
  'note.textContent=(d&&(d.message||d.error))||"If an account exists for that email, we\'ve sent a reset link.";' +
  '})' +
  '.catch(function(){' +
  'if(rbtn){rbtn.disabled=false;}' +
  'note.textContent="Something went wrong. Please try again.";' +
  '});' +
  '};' +
  'if(resetToken){' +
  'if(typeof navigateToOverlay==="function"){navigateToOverlay("#login");}' +
  'else{var overlay=document.getElementById("loginOverlay");if(overlay){overlay.classList.add("open");}}' +
  'showConfirmView();' +
  '}' +
  '});' +
  '})();' +
  '<' + '/script>';

const DEMO_FIX_SCRIPT = '<script>' +
  '(function(){' +
  'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
  'ready(function(){' +
  'var frame=document.getElementById("dashboardFrame");' +
  'if(!frame){return;}' +
  'var loaded=!!window.__demoLoadStarted;' +
  'window.loadDemoIfNeeded=function(){' +
  'if(loaded||window.__demoLoadStarted){loaded=true;return;}' +
  'window.__demoLoadStarted=true;' +
  'loaded=true;' +
  'var loading=document.getElementById("demoLoading");' +
  'fetch("/api/demo-dashboard").then(function(r){' +
  'if(!r.ok){throw new Error("bad status");}' +
  'return r.text();' +
  '}).then(function(html){' +
  'frame.srcdoc=html;' +
  'frame.addEventListener("load",function(){' +
  'if(loading){loading.classList.add("hide");}' +
  '},{once:true});' +
  '}).catch(function(){' +
  'loaded=false;window.__demoLoadStarted=false;' +
  'if(loading){loading.textContent="Couldn\'t load the demo right now — please try again shortly.";}' +
  '});' +
  '};' +
  'if(location.hash==="#demo"){window.loadDemoIfNeeded();}' +
  '});' +
  '})();' +
  '<' + '/script>';

const PROCESS_EXPLAINER_HTML = '<div class="clms-process-explainer">' +
  '<div class="section-head" style="margin-bottom:36px;">' +
  '<h2 style="font-size:26px;">From sign-up to a working dashboard</h2>' +
  '<p>Here\'s exactly what happens after you click Get Started.</p>' +
  '</div>' +
  '<div class="steps-row" style="margin-bottom:56px;">' +
  '<div class="step-card">' +
  '<div class="step-num">1</div>' +
  '<h3>Create Your Account</h3>' +
  '<p>Sign up using your company\'s work domain email so we can verify your business and connect you with your team.</p>' +
  '</div>' +
  '<div class="step-card">' +
  '<div class="step-num">2</div>' +
  '<h3>Submit Payment</h3>' +
  '<p>Choose the plan that fits your AR volume and submit payment to activate your account.</p>' +
  '</div>' +
  '<div class="step-card">' +
  '<div class="step-num">3</div>' +
  '<h3>Implementation Period</h3>' +
  '<p>Our team configures your offices, departments, and integrations during a short onboarding window.</p>' +
  '</div>' +
  '<div class="step-card">' +
  '<div class="step-num">4</div>' +
  '<h3>Log In &amp; Get Results</h3>' +
  '<p>Receive your clAIms login and dashboard access, then watch your outstanding AR start moving.</p>' +
  '</div>' +
  '</div>' +
  '</div>';

const CONTACT_FORM_SCRIPT = '<script>' +
  '(function(){' +
  'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
  'ready(function(){' +
  'var headerBtns=document.querySelectorAll(\'a.btn-header-primary[href="#contact"]\');' +
  'for(var i=0;i<headerBtns.length;i++){headerBtns[i].textContent="Contact Us";}' +
  'var card=document.querySelector(".contact-card");' +
  'if(!card){return;}' +
  'card.innerHTML=' +
  '\'<div class="c-field">\'+' +
  '\'<label>Full Name</label>\'+' +
  '\'<input type="text" id="c-name" placeholder="Jane Smith">\'+' +
  '\'</div>\'+' +
  '\'<div class="c-field">\'+' +
  '\'<label>Work Email</label>\'+' +
  '\'<input type="email" id="c-email" placeholder="jane@yourcompany.com">\'+' +
  '\'</div>\'+' +
  '\'<div class="c-field">\'+' +
  '\'<label>Company</label>\'+' +
  '\'<input type="text" id="c-company" placeholder="Your Company Name">\'+' +
  '\'</div>\'+' +
  '\'<div class="c-field">\'+' +
  '\'<label>What can we help you with?</label>\'+' +
  '\'<select id="c-help-topic">\'+' +
  '\'<option value="login">Login help</option>\'+' +
  '\'<option value="account">Account help</option>\'+' +
  '\'<option value="status">Check status of my account set up</option>\'+' +
  '\'<option value="other">Other</option>\'+' +
  '\'</select>\'+' +
  '\'</div>\'+' +
  '\'<div class="c-field" id="c-help-other-wrap" style="display:none;">\'+' +
  '\'<label>Please tell us more</label>\'+' +
  '\'<textarea id="c-help-other" placeholder="Tell us what you need help with..."></textarea>\'+' +
  '\'</div>\'+' +
  '\'<div class="c-field">\'+' +
  '\'<label>Anything you\\\'d like us to know? <span style="text-transform:none;font-weight:400;">(optional)</span></label>\'+' +
  '\'<textarea id="c-message" placeholder="Anything else we should know..."></textarea>\'+' +
  '\'</div>\'+' +
  '\'<button class="btn-primary contact-submit" onclick="submitContact()">Send inquiry →</button>\'+' +
  '\'<div class="contact-note">Sent straight to our team at <b id="contactEmailDisplay">info@claims-collection.net</b>. We reply within one business day.</div>\';' +
  'var topicSelect=document.getElementById("c-help-topic");' +
  'var otherWrap=document.getElementById("c-help-other-wrap");' +
  'function syncOther(){otherWrap.style.display=(topicSelect.value==="other")?"block":"none";}' +
  'topicSelect.addEventListener("change",syncOther);' +
  'syncOther();' +
  'var TOPIC_LABELS={login:"Login help",account:"Account help",status:"Check status of my account set up",other:"Other"};' +
  'window.submitContact=function(){' +
  'var name=document.getElementById("c-name").value.trim();' +
  'var email=document.getElementById("c-email").value.trim();' +
  'var company=document.getElementById("c-company").value.trim();' +
  'var topic=document.getElementById("c-help-topic").value;' +
  'var otherEl=document.getElementById("c-help-other");' +
  'var otherDetail=otherEl?otherEl.value.trim():"";' +
  'var messageEl=document.getElementById("c-message");' +
  'var message=messageEl?messageEl.value.trim():"";' +
  'var noteEl0=document.querySelector(".contact-note");' +
  'var warn=function(m){if(noteEl0){noteEl0.textContent=m;noteEl0.style.color="#8A1C13";}else{alert(m);}};' +
  'if(!name||!email){warn("Please enter your name and work email so we know who to follow up with.");return;}' +
  'if(!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)){warn("Please enter a valid email address, e.g. jane@yourcompany.com");var ce=document.getElementById("c-email");if(ce){ce.focus();}return;}' +
  'var topicLabel=TOPIC_LABELS[topic]||topic;' +
  'var subject="New inquiry — "+topicLabel+" — "+(company||name);' +
  'var bodyLines=["Name: "+name,"Email: "+email,"Company: "+(company||"(not provided)"),"What can we help with: "+topicLabel];' +
  'if(topic==="other"&&otherDetail){bodyLines.push("Details: "+otherDetail);}' +
  'bodyLines.push("");' +
  'bodyLines.push("Anything else: "+(message||"(none)"));' +
  'var body=bodyLines.join("\\n");' +
  // Post the lead straight to us. The old mailto handoff silently lost anyone
  // without a configured mail client, and left no record on our side.
  'var btn=document.querySelector(".contact-submit");' +
  'var noteEl=document.querySelector(".contact-note");' +
  'var fail=function(msg){if(noteEl){noteEl.textContent=msg;noteEl.style.color="#8A1C13";}if(btn){btn.disabled=false;btn.textContent="Send inquiry \u2192";}};' +
  'if(btn&&btn.disabled){return;}' +
  'if(btn){btn.disabled=true;btn.textContent="Sending...";}' +
  'fetch("/api/get-started",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({fullName:name,email:email,companyName:company,topic:topic,topicLabel:topicLabel,details:otherDetail,message:message,summary:body})})' +
  '.then(function(r){return r.json();})' +
  '.then(function(d){' +
  'if(d&&d.ok){if(noteEl){noteEl.textContent="Thanks - we have your details and will follow up within one business day.";noteEl.style.color="#1F5346";}if(btn){btn.textContent="Sent";}}' +
  'else{fail((d&&d.error)||"Something went wrong. Please email info@claims-collection.net directly.");}' +
  '})' +
  '.catch(function(){fail("Could not send right now. Please email info@claims-collection.net directly.");});' +
  '};' +
  '});' +
  '})();' +
  '<' + '/script>';

const GET_STARTED_FORM_SCRIPT = '<script>' +
  '(function(){' +
  'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
  'ready(function(){' +
  'var headerBtns=document.querySelectorAll(\'[onclick="openSignup()"]\');' +
  'for(var i=0;i<headerBtns.length;i++){headerBtns[i].textContent="Get Started";}' +
  'var eyebrow=document.querySelector("#signupOverlay .auth-eyebrow");' +
  'if(eyebrow){eyebrow.textContent="Get Started";}' +
  'var formFields=document.getElementById("signupFormFields");' +
  'if(!formFields){return;}' +
  'var pwField=document.getElementById("su-password");' +
  'if(pwField){var pwWrap=pwField.closest(".auth-field");if(pwWrap&&pwWrap.parentNode){pwWrap.parentNode.removeChild(pwWrap);}}' +
  'var cpwField=document.getElementById("su-confirm-password");' +
  'if(cpwField){var cpwWrap=cpwField.closest(".auth-field");if(cpwWrap&&cpwWrap.parentNode){cpwWrap.parentNode.removeChild(cpwWrap);}}' +
  'var sizeField=document.getElementById("su-size");' +
  'var sizeWrap=sizeField?sizeField.closest(".auth-field"):null;' +
  'var planWrap=document.createElement("div");' +
  'planWrap.className="auth-field";' +
  'planWrap.innerHTML=' +
  '\'<label>Desired Plan</label>\'+' +
  '\'<div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:4px;">\'+' +
  '\'<label style="display:flex;align-items:center;gap:6px;font-weight:400;text-transform:none;letter-spacing:0;font-size:14px;"><input type="radio" name="su-plan-choice" value="starter" style="width:auto;">Starter</label>\'+' +
  '\'<label style="display:flex;align-items:center;gap:6px;font-weight:400;text-transform:none;letter-spacing:0;font-size:14px;"><input type="radio" name="su-plan-choice" value="growth" style="width:auto;">Growth</label>\'+' +
  '\'<label style="display:flex;align-items:center;gap:6px;font-weight:400;text-transform:none;letter-spacing:0;font-size:14px;"><input type="radio" name="su-plan-choice" value="enterprise" style="width:auto;">Enterprise</label>\'+' +
  '\'</div>\';' +
  'if(sizeWrap&&sizeWrap.parentNode){sizeWrap.parentNode.insertBefore(planWrap,sizeWrap.nextSibling);}else{formFields.appendChild(planWrap);}' +
  'var submitBtn=document.getElementById("su-submit-btn");' +
  'if(!submitBtn){return;}' +
  'submitBtn.textContent="Get Started";' +
  'submitBtn.style.display="none";' +
  'function fieldVal(id){var el=document.getElementById(id);return el?el.value.trim():"";}' +
  'function checkComplete(){' +
  'var complete=!!(' +
  'fieldVal("su-fullname")&&' +
  'fieldVal("su-email")&&' +
  'fieldVal("su-company")&&' +
  'fieldVal("su-address")&&' +
  'fieldVal("su-city")&&' +
  'fieldVal("su-state")&&' +
  'fieldVal("su-zip")&&' +
  'fieldVal("su-size")&&' +
  'document.querySelector(\'input[name="su-plan-choice"]:checked\')&&' +
  '(document.getElementById("su-terms")&&document.getElementById("su-terms").checked)' +
  ');' +
  'submitBtn.style.display=complete?"inline-block":"none";' +
  '}' +
  'formFields.addEventListener("input",checkComplete);' +
  'formFields.addEventListener("change",checkComplete);' +
  'checkComplete();' +
  'window.submitSignup=function(){' +
  'var note=document.getElementById("signupNote");' +
  'var planEl=document.querySelector(\'input[name="su-plan-choice"]:checked\');' +
  'var payload={' +
  'fullName:fieldVal("su-fullname"),' +
  'email:fieldVal("su-email"),' +
  'companyName:fieldVal("su-company"),' +
  'address:fieldVal("su-address"),' +
  'city:fieldVal("su-city"),' +
  'state:fieldVal("su-state"),' +
  'zip:fieldVal("su-zip"),' +
  'companySize:fieldVal("su-size"),' +
  'desiredPlan:planEl?planEl.value:"",' +
  'currentCrm:fieldVal("su-crm"),' +
  'currentAccounting:fieldVal("su-accounting"),' +
  'currentSoftwareOther:fieldVal("su-software-other"),' +
  'agreeToTerms:(document.getElementById("su-terms")?document.getElementById("su-terms").checked:false)' +
  '};' +
  'if(!payload.fullName||!payload.email||!payload.companyName||!payload.desiredPlan||!payload.agreeToTerms){' +
  'if(note){note.classList.add("show");note.textContent="Please complete all fields and agree to the Terms & Conditions.";}' +
  'return;' +
  '}' +
  'if(!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(payload.email)){' +
  'if(note){note.classList.add("show");note.textContent="Please enter a valid work email address.";}' +
  'var ef=document.getElementById("su-email");if(ef){ef.focus();}' +
  'return;' +
  '}' +
  'if(submitBtn.disabled){return;}' +
  'submitBtn.disabled=true;submitBtn.textContent="Submitting...";' +
  'fetch("/api/get-started",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)})' +
  '.then(function(r){return r.json().then(function(d){return {ok:r.ok,data:d};});})' +
  '.then(function(res){' +
  'if(res.ok&&res.data&&res.data.ok){' +
  'window.location.href="/thank-you";' +
  '}else{' +
  'submitBtn.disabled=false;submitBtn.textContent="Get Started";' +
  'if(note){note.classList.add("show");note.textContent=(res.data&&res.data.error)||"Something went wrong. Please try again.";}' +
  '}' +
  '})' +
  '.catch(function(){' +
  'submitBtn.disabled=false;submitBtn.textContent="Get Started";' +
  'if(note){note.classList.add("show");note.textContent="Network error. Please try again.";}' +
  '});' +
  '};' +
  '});' +
  '})();' +
  '<' + '/script>';

const THANK_YOU_HTML = '<!doctype html><html lang="en"><head><meta charset="UTF-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>Thank you — clAIms</title>' +
  '<link rel="icon" href="/favicon.ico">' + BRAND_FONTS_HEAD +
  '<style>' + BRAND_BASE_CSS +
  'body{margin:0;font-family:' + BRAND_FONT_BODY + ';background:#F5F2EA;color:#171717;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;box-sizing:border-box;}' +
  '.ty-card{background:#fff;border:1px solid #E5E0D2;border-radius:16px;padding:48px 40px;max-width:520px;text-align:center;box-shadow:0 24px 60px -20px rgba(23,23,23,0.15);}' +
  '.ty-card .ty-mark{font-size:14px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#C29B57;margin-bottom:18px;}' +
  '.ty-card h1{font-size:26px;margin:0 0 16px;}' +
  '.ty-card p{font-size:15px;line-height:1.6;color:#3B3A35;margin:0 0 28px;}' +
  '.ty-card a{display:inline-block;background:#171717;color:#fff;text-decoration:none;font-weight:600;padding:12px 26px;border-radius:8px;}' +
  '.ty-card a:hover{opacity:.88;}' +
  '</style></head><body>' +
  '<div class="ty-card">' +
  '<div class="ty-mark">clAIms</div>' +
  '<h1>Thank you for your submission!</h1>' +
  '<p>Please allow adequate time for the clAIms Software team to reach out to you to begin the setup process.</p>' +
  '<a href="/">Back to home</a>' +
  '</div>' +
  '</body></html>';

// The Reports panel (controls + result area) and its styles, shared by the
// My Account page and the dashboard's Reports tab.
const REPORTS_PANEL_HTML = "<div class=\"rpt-fields\"> <div class=\"acct-field\"><label>Report</label><div class=\"rpt-chips\" id=\"rptType\"></div></div> <div class=\"acct-field\"><label id=\"rptCityLabel\">City</label><div class=\"rpt-chips\" id=\"rptCity\"></div></div> <div class=\"acct-field\"><label id=\"rptBizLabel\">Business</label><div class=\"rpt-chips\" id=\"rptBiz\"></div></div> <div class=\"acct-field\"><label>Payer</label><div class=\"rpt-chips\" id=\"rptPayer\"></div></div> <div class=\"acct-field\"><label>Status</label><div class=\"rpt-chips\" id=\"rptStatus\"></div></div> <div class=\"acct-field\"><label><span id=\"rptDateLabel\">Date</span> range</label><div class=\"rpt-range\"><input type=\"date\" id=\"rptFrom\"><span>to</span><input type=\"date\" id=\"rptTo\"></div><div class=\"rpt-presets\"><button type=\"button\" class=\"btn-outline btn-sm\" data-rpt-range=\"month\">This month</button><button type=\"button\" class=\"btn-outline btn-sm\" data-rpt-range=\"last-month\">Last month</button><button type=\"button\" class=\"btn-outline btn-sm\" data-rpt-range=\"quarter\">This quarter</button><button type=\"button\" class=\"btn-outline btn-sm\" data-rpt-range=\"year\">This year</button><button type=\"button\" class=\"btn-outline btn-sm\" data-rpt-range=\"30\">Last 30 days</button><button type=\"button\" class=\"btn-outline btn-sm\" data-rpt-range=\"all\">All time</button></div></div> </div> <div class=\"rpt-actions\"><button class=\"btn-dark\" id=\"rptRun\">Run report</button><div id=\"rptExports\" style=\"display:none;\"><span>Download:</span><button type=\"button\" class=\"btn-outline btn-sm\" id=\"rptPdf\">PDF</button><button type=\"button\" class=\"btn-outline btn-sm\" id=\"rptXlsx\">Spreadsheet (.xlsx)</button><button type=\"button\" class=\"btn-outline btn-sm\" id=\"rptCsv\">CSV</button></div></div> <div id=\"rptMsg\" style=\"display:none;font-size:12.5px;margin-top:10px;\"></div> </div> <div class=\"acct-card\"><div id=\"rptPreview\"><div class=\"restricted-box\">Pick a report above and press <b>Run report</b>. The result shows here first, then download it in the format you need.</div></div></div> ";
const REPORTS_CSS = ".rpt-fields{display:flex;flex-direction:column;gap:14px;} .rpt-chips{display:flex;flex-wrap:wrap;gap:6px;padding-top:2px;} .rpt-chip{font-family:inherit;font-size:12.5px;font-weight:600;padding:6px 13px;border-radius:20px;border:1px solid #E5E0D2;background:#fff;color:#615D53;cursor:pointer;transition:all .12s ease;} .rpt-chip:hover{border-color:#171717;color:#171717;} .rpt-chip.active{background:#171717;border-color:#171717;color:#fff;} .rpt-chip.multi.active::before{content:\"\\2713\";margin-right:6px;font-size:11px;} .rpt-range{display:flex;gap:8px;align-items:center;flex-wrap:wrap;} .rpt-range input{font:inherit;font-size:13px;padding:7px 9px;border:1px solid #E5E0D2;border-radius:8px;background:#fff;color:#171717;} .rpt-presets{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;} .rpt-actions{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:18px;} #rptExports{display:flex;gap:8px;align-items:center;font-size:12.5px;color:#615D53;} .rpt-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:12px;} .rpt-dl{display:flex;gap:8px;align-items:center;flex-wrap:wrap;} .rpt-dl .btn-dark{font-size:13.5px;padding:10px 16px;} .rpt-count{font-size:12px;color:#615D53;} .rpt-table{font-size:12px;min-width:900px;} .rpt-table th,.rpt-table td{padding:7px 9px;white-space:nowrap;} .rpt-table td{max-width:320px;overflow:hidden;text-overflow:ellipsis;} .rpt-foot{margin-top:10px;font-weight:700;font-size:13px;} #rptExports{display:flex;gap:8px;align-items:center;font-size:12.5px;color:#615D53;} @media (max-width:760px){.rpt-chips{gap:5px;}} ";
// Base rules the panel relies on when it is mounted inside the dashboard
// (the My Account page already has them), scoped to the mount.
const REPORTS_EMBED_CSS = ['.acct-card{background:#fff;border:1px solid #E5E0D2;border-radius:14px;padding:22px 24px;margin-bottom:18px;box-shadow:0 12px 30px -18px rgba(23,23,23,0.15);}',
'.acct-card h3{margin:0 0 4px;font-size:16px;}', '.acct-card .acct-card-sub{font-size:12.5px;color:#615D53;margin-bottom:16px;}',
'.acct-field label{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#8A8578;font-weight:700;margin-bottom:5px;}',
'.btn-dark{background:#171717;color:#fff;border:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:9px;cursor:pointer;font-family:inherit;}', '.btn-dark:hover{opacity:.88;}',
'.btn-outline{background:none;color:#171717;border:1.5px solid #E5E0D2;font-weight:600;font-size:13px;padding:9px 16px;border-radius:9px;cursor:pointer;font-family:inherit;}', '.btn-outline:hover{border-color:#C29B57;color:#C29B57;}',
'.btn-sm{font-size:12px;padding:6px 12px;border-radius:7px;}',
'.restricted-box{background:#FBFAF6;border:1px dashed #E5E0D2;border-radius:12px;padding:32px 24px;text-align:center;color:#8A8578;font-size:13.5px;}', '.restricted-box b{color:#3B3A35;}',
'table.acct-table{width:100%;border-collapse:collapse;font-size:13.5px;}', 'table.acct-table th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#8A8578;font-weight:700;padding:10px 12px;border-bottom:1.5px solid #E5E0D2;}',
'table.acct-table td{padding:12px 12px;border-bottom:1px solid #F0EDE3;vertical-align:middle;}', '.table-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;}'
].map(function (r) { return '#reports-mount ' + r; }).join('') + REPORTS_CSS.split('} ').filter(Boolean).map(function (r) { r = r.trim(); if (!r) return ''; if (r[r.length - 1] !== '}') r += '}'; return r.indexOf('@media') === 0 ? r.replace('{.', '{#reports-mount .') : '#reports-mount ' + r; }).join('');

// The Reports tab's own script (My Account): kept apart from the page string
// so it reads as plain JavaScript. Backslashes are doubled for the template
// literal, so the page receives them as written above.
const ACCOUNT_REPORTS_SCRIPT = `<script>
(function(){
  // Reports: every dashboard tab as a downloadable PDF or spreadsheet, cut by
  // city, business, payer, status and a date range. Everything is read from
  // the same endpoints the dashboard uses, so a report always matches the
  // screen at the moment it is run.
  var R = { me: null, accounts: null, payments: null, comms: null, activity: null, loading: null, lastRows: null, lastCols: null, lastTitle: '' };
  // What is picked on the page. Report and Status take one value; City,
  // Business and Payer take any number (none picked = all).
  var SEL = { type: 'queue', city: [], biz: [], payer: [], status: 'all' };
  var EM = '—';
  function $(id){ return document.getElementById(id); }
  function esc(v){ return String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function money(n){ var x = Number(n || 0); return '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function day(v){ if(!v) return ''; var s = String(v); if(/^\\d{4}-\\d{2}-\\d{2}/.test(s)) return s.slice(0, 10); var d = new Date(s); return isNaN(d.getTime()) ? '' : (d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0')); }
  function fmtDay(v){ var s = day(v); if(!s) return ''; var d = new Date(s + 'T12:00:00'); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); }
  function fmtWhen(v){ if(!v) return ''; var d = new Date(v); return isNaN(d.getTime()) ? String(v) : d.toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function localDay(d){ var x = d || new Date(); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); }
  function today(){ return localDay(); }
  function custom(){ return !!(R.me && R.me.departments && Object.keys(R.me.departments).length && R.me.integrationMode); }
  function cityWord(){ if (legal()) return 'IES file'; return R.me && R.me.integrationMode === 'quickbooks' ? 'City' : 'Office'; }
  function cityWordPlural(){ var w = cityWord(); return w === 'IES file' ? 'IES files' : (w === 'City' ? 'cities' : 'offices'); }
  function bizWord(){ return R.me && R.me.integrationMode === 'quickbooks' ? 'Business' : 'Department'; }
  function officeLabel(k){ var f = fileNames(); if (f[k]) return f[k]; var o = (R.me && R.me.offices) || {}; return o[k] || (k ? String(k).replace(/_/g, ' ') : ''); }
  // Revolve: the IES / QuickBooks company file each invoice came from (/api/me.files), named by the file.
  function fileNames(){ var m = {}; if (legal() && R.me && Array.isArray(R.me.files)) R.me.files.forEach(function(f){ if (f && f.key) m[f.key] = m[f.key] ? m[f.key] + ' / ' + f.name : f.name; }); return m; }
  function deptLabel(k){ var d = (R.me && R.me.departments) || {}; return d[k] || (k ? String(k).replace(/_/g, ' ') : ''); }
  var PAYER = { insurance: 'Insurance', pm: 'Commercial or Property Management', private: 'Private Pay' };
  var STATUS = { in_progress: 'In Progress', work_completed: 'Work Completed', in_ar: 'In A/R', paid: 'Paid', ar_sent: 'In A/R', completed: 'Work Completed' };
  var CW = { adjuster: 'Adjuster', pm: 'Property Manager', homeowner: 'Homeowner' };
  // Same default the dashboard uses: a file nobody has moved sits with the payer.
  function cwLabel(a){ var k = a.currentlyWith || (a.payer === 'insurance' ? 'adjuster' : (a.payer === 'pm' ? 'pm' : 'homeowner')); return CW[k] || k; }
  var PT = { payment_link: 'Payment Link', check: 'Check', ach: 'ACH', credit_card: 'Credit Card', wire: 'Wire/Direct Deposit', integration: 'Accounting system' };
  function statusLabel(a){ if(isPaid(a)) return 'Paid'; return STATUS[a.jobStatus] || (a.jobStatus ? String(a.jobStatus).replace(/_/g,' ') : 'Open'); }
  function isPaid(a){ var amt = Number(a.amount || 0), paid = a.paidAmount == null ? null : Number(a.paidAmount || 0); return String(a.jobStatus || '') === 'paid' || (amt > 0 && paid != null && paid + 0.005 >= amt) || (!!a.paidDate && (paid == null || paid + 0.005 >= amt)); }
  function balance(a){ return Math.max(0, Number(a.amount || 0) - Number(a.paidAmount || 0)); }
  function ageDays(a){ var d = day(a.invoicedDate); if(!d) return Number(a.days || 0); return Math.max(0, Math.round((Date.now() - new Date(d + 'T12:00:00').getTime()) / 86400000)); }
  function followUpDay(ts){ return day(ts); }
  // Escalation flags and follow-up reminders, same rules as the dashboard
  // (claims-operations pack companies only).
  function flagsOf(a){ var f = []; if(a.sensitive) f.push('Sensitive'); if(a.badDebt) f.push('Bad debt'); if(a.escalated) f.push('Escalated'); if(a.demandLetterSentAt) f.push('Demand letter sent'); if(a.noilSentAt || a.noilSent) f.push('NOIL sent'); if(a.lienFiled) f.push('Lien filed'); if(a.doNotContact) f.push(legal() ? 'Sent to Legal (DNC)' : 'Sent to collections'); return f; }
  function bizDaysSince(v){ var d = day(v); if(!d) return null; var start = new Date(d + 'T12:00:00'); if(isNaN(start.getTime())) return null; var t = new Date(); t.setHours(12,0,0,0); var n = 0, x = new Date(start); while(x < t){ x.setDate(x.getDate() + 1); var wd = x.getDay(); if(wd !== 0 && wd !== 6) n++; if(n > 400) break; } return n; }
  // Due after 3 business days, overdue after 5, on either trigger: the customer
  // replied and nobody has followed up since, or nothing has touched the
  // invoice since the last outreach.
  function followUp(a){ if(!legal() || isPaid(a) || a.doNotContact || balance(a) <= 0) return null; var fu = day(a.lastFollowUpAt), lc = day(a.lastContact); var replied = a.responded === 'replied'; var since, why; if(replied){ if(!lc || (fu && fu >= lc)) return null; since = lc; why = 'reply'; } else { since = [fu, lc].filter(Boolean).sort().pop(); why = 'silent'; } if(!since) return null; var n = bizDaysSince(since); if(n == null || n < 3) return null; return { level: n >= 5 ? 'overdue' : 'due', days: n, reason: why }; }
  function followUpText(a){ var r = followUp(a); return r ? ((r.level === 'overdue' ? 'OVERDUE' : 'DUE') + ' (' + r.days + ' business days' + (r.reason === 'reply' ? ', reply unanswered' : '') + ')') : ''; }
  var CLAIM_STATUS = { under_review: 'Under Review', approved: 'Approved', denied: 'Denied', pending_documentation: 'Pending Documentation', resolved: 'Resolved' };
  function claimStatusText(a){ return CLAIM_STATUS[a.claimStatus] || ''; }
  // Extra columns for pack companies, appended to the invoice-level reports.
  function packCols(){ return legal() ? ['Flags', 'Follow-up', 'Claim status'] : []; }
  function packRow(a){ return legal() ? [flagsOf(a).join(' · '), followUpText(a), claimStatusText(a)] : []; }

  var REPORTS = {
    queue: { label: 'Invoice Queue', dateField: 'Invoice date', needs: ['accounts', 'payments'] },
    accounts: { label: 'Accounts', dateField: 'Invoice date', needs: ['accounts', 'payments'] },
    ar: { label: 'Accounts Receivable', dateField: 'Invoice date', needs: ['accounts', 'payments'] },
    mtd: { label: 'Invoiced (by invoice date)', dateField: 'Invoice date', needs: ['accounts', 'payments'] },
    collected: { label: 'Collected (payments)', dateField: 'Payment date', needs: ['accounts', 'payments'] },
    aging: { label: 'Aging Report', dateField: 'Invoice date', needs: ['accounts', 'payments'] },
    responses: { label: 'Response Received', dateField: 'Last contact', needs: ['accounts'] },
    escalations: { label: 'Escalations', dateField: 'Invoice date', needs: ['accounts'] },
    comms: { label: 'Comms Log', dateField: 'Sent', needs: ['accounts', 'comms'] },
    activity: { label: 'Employee Activity', dateField: 'When', needs: ['accounts', 'activity'], adminOnly: true }
  };

  // The dashboard mounts this same panel as a tab and hands over its own data
  // (window.__clmsReportsSource = { me(), load(kind) }), so a report there
  // reads exactly what is on screen - including on the interactive demo,
  // which has no sign-in and no API. Anything the source does not provide
  // falls back to the API.
  function source(){ return window.__clmsReportsSource || null; }
  function load(kind){
    if(R[kind]) return Promise.resolve(R[kind]);
    var src = source();
    if(src && typeof src.load === 'function'){
      var given = null; try { given = src.load(kind); } catch(e) { given = null; }
      if(given){ return Promise.resolve(given).then(function(d){ R[kind] = d || []; return R[kind]; }); }
    }
    var url = { accounts: '/api/accounts', payments: '/api/invoices/payments', comms: '/api/invoices/comms?limit=5000', activity: '/api/team/activity?days=365' }[kind];
    return fetch(url, { credentials: 'same-origin', cache: 'no-store' }).then(function(r){ return r.json(); }).then(function(d){
      if(!d || !d.ok) throw new Error((d && d.error) || ('Could not load ' + kind + '.'));
      R[kind] = kind === 'accounts' ? (d.accounts || []) : kind === 'payments' ? (d.payments || []) : kind === 'comms' ? (d.comms || []) : (d.activity || []);
      return R[kind];
    });
  }
  function msg(t, ok){ var el = $('rptMsg'); if(!el) return; el.style.display = t ? 'block' : 'none'; el.style.color = ok ? '#1F5346' : '#8A1C13'; el.textContent = t || ''; }

  // Every choice is a row of buttons you click, not a drop-down: what is
  // picked is always visible, and City / Business / Payer take several.
  function legal(){ return !!(R.me && R.me.features && R.me.features.claimsOps); }
  // The claims-operations pack reports by business only: no City filter,
  // no City column, aging grouped by business.
  function noCity(){ return false; }
  function noBiz(){ return legal(); }
  function dncWord(){ return legal() ? 'Sent to Legal (DNC)' : 'Sent to collections'; }
  function statusOpts(){ var o = [['all', 'Default for the report'], ['open', 'Open only'], ['paid', 'Paid only'], ['collections', dncWord()], ['escalated', 'Escalated'], ['replied', 'Replied']]; if(legal()) o = o.concat([['partial', 'Partial payment'], ['follow-up', 'Follow-up due'], ['overdue', 'Overdue (5+ business days)'], ['legal', 'Sent to Legal'], ['demand', 'Demand letter sent'], ['lien', 'Lien filed'], ['sensitive', 'Sensitive customer'], ['credits', 'Customers with credit'], ['baddebt', 'Bad debt (written off)'], ['flagged', 'Escalated / NOIL / Demand / Legal']]).concat(Object.keys(CLAIM_STATUS).map(function(k){ return ['cs-' + k, 'Claim status: ' + CLAIM_STATUS[k]]; })); return o; }
  function statusWord(k){ if(k.indexOf('cs-') === 0) return 'Claim status: ' + (CLAIM_STATUS[k.slice(3)] || k.slice(3)); return { open: 'Open only', paid: 'Paid only', collections: dncWord(), escalated: 'Escalated', replied: 'Replied', partial: 'Partial payment', 'follow-up': 'Follow-up due', credits: 'Customers with credit', flagged: 'Escalated / NOIL / Demand / Legal' }[k] || k; }
  var PAYER_OPTS = [['insurance', 'Insurance'], ['pm', 'Commercial or Property Management'], ['private', 'Private Pay']];
  function chipRow(id, opts, picked, multi, allLabel){
    var el = $(id); if(!el) return;
    var isOn = function(k){ return multi ? picked.indexOf(k) !== -1 : picked === k; };
    var html = multi ? ('<button type="button" class="rpt-chip' + (picked.length ? '' : ' active') + '" data-key="all">' + esc(allLabel || 'All') + '</button>') : '';
    html += opts.map(function(o){ return '<button type="button" class="rpt-chip' + (multi ? ' multi' : '') + (isOn(o[0]) ? ' active' : '') + '" data-key="' + esc(o[0]) + '">' + esc(o[1]) + '</button>'; }).join('');
    el.innerHTML = html;
  }
  function fillSelects(){
    var me = R.me || {};
    var cityWordV = cityWord(), bizWordV = bizWord();
    $('rptCityLabel').textContent = cityWordV; $('rptBizLabel').textContent = bizWordV;
    // A manager or employee limited to one city only gets that city to pick
    // from (the data they receive is already limited the same way); the
    // business list from /api/me is already cut to their access.
    var acc = me.access || {};
    var myCities = acc.offices || (acc.office ? [acc.office] : null);
    var cities = Object.keys(me.offices || {}).filter(function(k){ return !myCities || myCities.indexOf(k) !== -1; }).map(function(k){ return [k, me.offices[k]]; });
    var fn = fileNames(); if (legal() && Object.keys(fn).length) { cities = Object.keys(fn).filter(function(k){ return !myCities || myCities.indexOf(k) !== -1; }).map(function(k){ return [k, fn[k]]; }); cities.sort(function(a, b){ return String(a[1]).localeCompare(String(b[1])); }); }
    var bizs = Object.keys(me.departments || {}).map(function(k){ return [k, me.departments[k]]; });
    SEL.city = SEL.city.filter(function(k){ return !!(me.offices || {})[k]; });
    SEL.biz = SEL.biz.filter(function(k){ return !!(me.departments || {})[k]; });
    var types = Object.keys(REPORTS).filter(function(k){ return !REPORTS[k].adminOnly || (me.role === 'admin'); });
    if(types.indexOf(SEL.type) === -1) SEL.type = types[0];
    chipRow('rptType', types.map(function(k){ return [k, REPORTS[k].label]; }), SEL.type, false);
    if(noCity()){ SEL.city = []; var cityField = $('rptCity') && $('rptCity').parentNode; if(cityField) cityField.style.display = 'none'; document.querySelectorAll('[data-feat-hide="claimsOps"]').forEach(function(el){ el.style.display = 'none'; }); }
    else chipRow('rptCity', cities, SEL.city, true, 'All ' + cityWordPlural());
    if(noBiz()){ SEL.biz = []; var bizField = $('rptBiz') && $('rptBiz').parentNode; if(bizField) bizField.style.display = 'none'; }
    else chipRow('rptBiz', bizs, SEL.biz, true, 'All ' + (bizWordV === 'Business' ? 'businesses' : 'departments'));
    chipRow('rptPayer', PAYER_OPTS, SEL.payer, true, 'All payers');
    chipRow('rptStatus', statusOpts(), SEL.status, false);
    syncDateLabel();
  }
  function pick(group, key){
    if(group === 'type'){ SEL.type = key; }
    else if(group === 'status'){ SEL.status = key; }
    else {
      if(key === 'all') SEL[group] = [];
      else { var i = SEL[group].indexOf(key); if(i === -1) SEL[group].push(key); else SEL[group].splice(i, 1); }
    }
    fillSelects();
  }
  function wireChips(){
    [['rptType', 'type'], ['rptCity', 'city'], ['rptBiz', 'biz'], ['rptPayer', 'payer'], ['rptStatus', 'status']].forEach(function(pair){
      var el = $(pair[0]); if(!el) return;
      el.addEventListener('click', function(e){ var b = e.target && e.target.closest ? e.target.closest('.rpt-chip') : null; if(!b || !el.contains(b)) return; pick(pair[1], b.getAttribute('data-key')); });
    });
  }
  function syncDateLabel(){ var k = SEL.type; var el = $('rptDateLabel'); if(el) el.textContent = (REPORTS[k] && REPORTS[k].dateField) || 'Date'; }
  function filters(){
    return { type: SEL.type, city: SEL.city.length ? SEL.city.slice() : 'all', biz: SEL.biz.length ? SEL.biz.slice() : 'all', payer: SEL.payer.length ? SEL.payer.slice() : 'all', status: SEL.status, from: $('rptFrom').value, to: $('rptTo').value };
  }
  function hits(filter, value){ return filter === 'all' || filter.indexOf(String(value || '')) !== -1; }
  function inRange(d, f){ var s = day(d); if(f.from && (!s || s < f.from)) return false; if(f.to && (!s || s > f.to)) return false; return true; }
  function accountMatches(a, f){
    return hits(f.city, a.officeLocation) && hits(f.biz, a.department) && hits(f.payer, a.payer);
  }
  function statusMatches(a, f){
    var paid = isPaid(a);
    if(f.status === 'open' && paid) return false;
    if(f.status === 'paid' && !paid) return false;
    if(f.status === 'collections' && !a.doNotContact) return false;
    if(f.status === 'escalated' && !a.escalated) return false;
    if(f.status === 'replied' && a.responded !== 'replied') return false;
    if(f.status === 'partial' && !(!paid && Number(a.paidAmount || 0) > 0.005 && balance(a) > 0.005)) return false;
    if(f.status === 'follow-up' && !followUp(a)) return false;
    if(f.status === 'overdue' && !(followUp(a) && followUp(a).level === 'overdue')) return false;
    if(f.status === 'legal' && !a.doNotContact) return false;
    if(f.status === 'demand' && !a.demandLetterSentAt) return false;
    if(f.status === 'lien' && !a.lienFiled) return false;
    if(f.status === 'sensitive' && !a.sensitive) return false;
    if(f.status === 'credits' && !(Number(a.creditOnAccount || 0) > 0.005)) return false;
    if(f.status === 'baddebt' && !a.badDebt) return false;
    if(f.status === 'flagged' && !flagsOf(a).length) return false;
    if(f.status.indexOf('cs-') === 0 && String(a.claimStatus || '') !== f.status.slice(3)) return false;
    return true;
  }
  function byName(a, b){ return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base', numeric: true }); }

  function baseCols(){ return ['Account', 'Invoice #', 'Invoice date', 'Days', cityWord(), bizWord(), 'Payer', 'Status', 'Invoiced', 'Paid', 'Balance due']; }
  function baseRow(a){ return [a.name, a.invoiceNumber || '', fmtDay(a.invoicedDate), ageDays(a), officeLabel(a.officeLocation), deptLabel(a.department), PAYER[a.payer] || a.payer || '', statusLabel(a), money(a.amount), money(a.paidAmount), money(balance(a))]; }

  // A payment dated after today is post-dated: it is not money received until
  // that date, so it is left out of Collected and added back to the invoice
  // balance (the dashboard applies the same rule to everything it shows).
  function withoutPostDated(){
    var today = day(new Date()), pd = {};
    (R.payments || []).forEach(function(p){ var d = day(p.deposited_on || p.created_at); if(d && d > today && p.kind !== 'credit') pd[String(p.account_id)] = (pd[String(p.account_id)] || 0) + Number(p.amount || 0); });
    var accounts = (R.accounts || []).map(function(a){
      var x = pd[String(a.id)]; if(!x) return a;
      var b = Object.assign({}, a); b.paidAmount = Math.max(0, +(Number(a.paidAmount || 0) - x).toFixed(2));
      if(Number(b.amount || 0) - b.paidAmount > 0.005){ if(String(b.jobStatus || '') === 'paid') b.jobStatus = 'in_ar'; b.paidDate = null; }
      return b;
    });
    var payments = (R.payments || []).filter(function(p){ var d = day(p.deposited_on || p.created_at); return !(d && d > today); });
    return { accounts: accounts, payments: payments };
  }
  function build(f){
    var D = withoutPostDated();
    var accts = D.accounts.filter(function(a){ return accountMatches(a, f); });
    var byId = {}; D.accounts.forEach(function(a){ byId[String(a.id)] = a; });
    var cols, rows, title = REPORTS[f.type].label, foot = null;
    if(f.type === 'queue' || f.type === 'mtd'){
      var list = accts.filter(function(a){ return inRange(a.invoicedDate, f) && statusMatches(a, f === 'queue' ? f : f); });
      if(f.type === 'queue' && f.status === 'all') list = list.filter(function(a){ return !isPaid(a); });
      list.sort(byName);
      cols = baseCols().concat(['Follow-ups', 'Last contact', 'Responded?', 'Currently with']).concat(packCols());
      rows = list.map(function(a){ return baseRow(a).concat([a.followups || 0, fmtDay(a.lastContact), a.responded === 'replied' ? 'Yes' : (a.responded === 'opened' ? 'Opened' : (a.responded === 'sent' ? 'No response yet' : 'None')), cwLabel(a)]).concat(packRow(a)); });
      foot = totals(list);
    } else if(f.type === 'accounts'){
      // One row per customer: every invoice that shares the customer name.
      var al = accts.filter(function(a){ return inRange(a.invoicedDate, f) && statusMatches(a, f); });
      if(f.status === 'all') al = al.filter(function(a){ return !isPaid(a); });
      var grp = {};
      al.forEach(function(a){
        var k = String(a.name || '').trim().toLowerCase().replace(/\\s+/g, ' ');
        var g = grp[k] || (grp[k] = { name: a.name, n: 0, biz: {}, cities: {}, open: 0, invoiced: 0, ageSum: 0, last: '' , contact: a.contact || '', email: a.contactEmail || '', flags: {}, fu: 0 });
        g.n++; g.biz[deptLabel(a.department)] = 1; g.cities[officeLabel(a.officeLocation)] = 1;
        flagsOf(a).forEach(function(x){ g.flags[x] = 1; }); if(followUp(a)) g.fu++;
        g.open += balance(a); g.invoiced += Number(a.amount || 0); g.ageSum += ageDays(a);
        if(a.lastContact && String(day(a.lastContact)) > String(g.last)) g.last = day(a.lastContact);
        if(!g.email && a.contactEmail) g.email = a.contactEmail;
      });
      var glist = Object.keys(grp).map(function(k){ return grp[k]; }).sort(function(x, y){ return y.open - x.open || String(x.name).localeCompare(String(y.name)); });
      cols = ['Account', 'Invoices', bizWord(), cityWord(), 'Open balance', 'Total invoiced', 'Avg age (days)', 'Last contact', 'Contact', 'Contact email'].concat(legal() ? ['Flags', 'Follow-ups due'] : []);
      rows = glist.map(function(g){ return [g.name, g.n, Object.keys(g.biz).sort().join(', '), Object.keys(g.cities).sort().join(', '), money(g.open), money(g.invoiced), g.n ? Math.round(g.ageSum / g.n) : 0, g.last ? fmtDay(g.last) : '', g.contact, g.email].concat(legal() ? [Object.keys(g.flags).join(' · '), g.fu || ''] : []); });
      var gOpen = glist.reduce(function(s2, g){ return s2 + g.open; }, 0);
      foot = glist.length + ' account' + (glist.length === 1 ? '' : 's') + ' · ' + al.length + ' invoice' + (al.length === 1 ? '' : 's') + ' · ' + money(gOpen) + ' open';
    } else if(f.type === 'ar'){
      var ar = accts.filter(function(a){ return inRange(a.invoicedDate, f) && statusMatches(a, f); });
      if(f.status === 'all') ar = ar.filter(function(a){ return !isPaid(a); });
      ar.sort(byName);
      cols = baseCols().concat(['Contact', 'Contact email', 'Point of contact', 'Last contact', 'Responded?', 'Response summary', 'Notes', 'Last follow-up', 'Follow-up by', 'Projected payment', 'Payment type', dncWord(), 'Escalated']).concat(packCols());
      rows = ar.map(function(a){ return baseRow(a).concat([a.contact || '', a.contactEmail || '', a.contactInfo || '', fmtDay(a.lastContact), a.responded === 'replied' ? 'Yes' : (a.responded === 'opened' ? 'Opened' : (a.responded === 'sent' ? 'No response yet' : 'None')), a.responseSummary || '', a.note || '', fmtDay(followUpDay(a.lastFollowUpAt)), a.lastFollowUpBy || '', fmtDay(a.projectedPaymentDate), PT[a.paymentType] || a.paymentType || '', a.doNotContact ? 'Yes' : 'No', a.escalated ? 'Yes' : 'No']).concat(packRow(a)); });
      foot = totals(ar);
    } else if(f.type === 'collected'){
      var pays = D.payments.map(function(p){ return { p: p, a: byId[String(p.account_id)] }; }).filter(function(x){ return x.a && accountMatches(x.a, f) && inRange(x.p.deposited_on || x.p.created_at, f); });
      pays.sort(function(x, y){ return String(y.p.deposited_on || y.p.created_at || '').localeCompare(String(x.p.deposited_on || x.p.created_at || '')) || byName(x.a, y.a); });
      cols = ['Payment date', 'Account', 'Invoice #', cityWord(), bizWord(), 'Payer', 'Amount', 'Method', 'Reference', 'Payer name', 'Bank', 'Memo', 'Source'].concat(legal() ? ['Flags'] : []);
      rows = pays.map(function(x){ return [fmtDay(x.p.deposited_on || x.p.created_at), x.a.name, x.a.invoiceNumber || '', officeLabel(x.a.officeLocation), deptLabel(x.a.department), PAYER[x.a.payer] || '', money(x.p.amount), PT[x.p.method] || x.p.method || '', x.p.reference || '', x.p.payer_name || '', x.p.bank_name || '', x.p.memo || '', x.p.source || (x.p.recorded_by ? 'manual' : 'integration')].concat(legal() ? [flagsOf(x.a).join(' · ')] : []); });
      var tot = pays.reduce(function(s, x){ return s + Number(x.p.amount || 0); }, 0);
      foot = pays.length + ' payment' + (pays.length === 1 ? '' : 's') + ' · ' + money(tot) + ' collected';
    } else if(f.type === 'aging'){
      var open = accts.filter(function(a){ return !isPaid(a) && inRange(a.invoicedDate, f) && balance(a) > 0; });
      var buckets = ['0–30', '31–60', '61–90', '90+'];
      function bucket(a){ var d = ageDays(a); return d <= 30 ? 0 : d <= 60 ? 1 : d <= 90 ? 2 : 3; }
      var groups = {};
      open.forEach(function(a){ var k = noCity() ? deptLabel(a.department) : (officeLabel(a.officeLocation) + ' · ' + deptLabel(a.department)); (groups[k] = groups[k] || { n: 0, b: [0,0,0,0], total: 0 }); groups[k].n++; groups[k].b[bucket(a)] += balance(a); groups[k].total += balance(a); });
      cols = [noCity() ? bizWord() : (cityWord() + ' · ' + bizWord()), 'Open invoices', 'Balance ' + buckets[0] + ' days', 'Balance ' + buckets[1] + ' days', 'Balance ' + buckets[2] + ' days', 'Balance ' + buckets[3] + ' days', 'Total balance'];
      rows = Object.keys(groups).sort().map(function(k){ var g = groups[k]; return [k, g.n, money(g.b[0]), money(g.b[1]), money(g.b[2]), money(g.b[3]), money(g.total)]; });
      var all = [0,0,0,0]; open.forEach(function(a){ all[bucket(a)] += balance(a); });
      rows.push(['Total', open.length, money(all[0]), money(all[1]), money(all[2]), money(all[3]), money(all.reduce(function(s, x){ return s + x; }, 0))]);
      // Then every open account, oldest first, so the detail sits under the summary.
      rows.push(['', '', '', '', '', '', '']);
      rows.push(['Account', 'Invoice #', 'Invoice date', 'Days', 'Bucket', 'Payer', 'Balance due']);
      open.slice().sort(function(a, b){ return ageDays(b) - ageDays(a) || byName(a, b); }).forEach(function(a){ rows.push([a.name, a.invoiceNumber || '', fmtDay(a.invoicedDate), ageDays(a), buckets[bucket(a)] + ' days', PAYER[a.payer] || '', money(balance(a))]); });
    } else if(f.type === 'responses'){
      var rep = accts.filter(function(a){ return a.responded === 'replied' && a.responseSummary && inRange(a.lastContact, f) && statusMatches(a, f); });
      rep.sort(function(a, b){ return String(day(b.lastContact)).localeCompare(String(day(a.lastContact))) || byName(a, b); });
      cols = ['Account', 'Invoice #', cityWord(), bizWord(), 'Payer', 'Status', 'Balance due', 'Received', 'Last follow-up type', 'Response summary'];
      rows = rep.map(function(a){ return [a.name, a.invoiceNumber || '', officeLabel(a.officeLocation), deptLabel(a.department), PAYER[a.payer] || '', statusLabel(a), money(balance(a)), fmtDay(a.lastContact), ({ followup: 'Follow-up', demand: 'Demand letter', demand_letter: 'Demand letter', noil: 'NOIL' })[a.lastFollowUpKind] || (a.lastFollowUpKind || ''), a.responseSummary || '']; });
      foot = rep.length + ' response' + (rep.length === 1 ? '' : 's');
    } else if(f.type === 'escalations'){
      // Pack companies: every flagged invoice (escalated, demand letter, NOIL,
      // lien, Sent to Legal); otherwise escalated invoices as before.
      var escd = accts.filter(function(a){ return (legal() ? flagsOf(a).length : a.escalated) && inRange(a.invoicedDate, f) && statusMatches(a, f); }).sort(function(a, b){ return balance(b) - balance(a) || byName(a, b); });
      cols = baseCols().concat(['Follow-ups', 'Last contact', 'Manager notified', 'Contact', 'Notes']).concat(packCols());
      rows = escd.map(function(a){ return baseRow(a).concat([a.followups || 0, fmtDay(a.lastContact), a.notifiedName || 'Not yet', [a.contact, a.contactEmail].filter(Boolean).join(' · '), a.note || '']).concat(packRow(a)); });
      foot = totals(escd);
    } else if(f.type === 'comms'){
      var cm = (R.comms || []).map(function(c){ return { c: c, a: byId[String(c.accountId)] }; }).filter(function(x){ return (!x.a || accountMatches(x.a, f)) && inRange(x.c.at, f); });
      cm.sort(function(x, y){ return String(y.c.at || '').localeCompare(String(x.c.at || '')); });
      cols = ['Sent', 'Account', 'Invoice #', cityWord(), bizWord(), 'Type', 'To', 'Subject', 'Status', 'Source', 'Sent by'];
      rows = cm.map(function(x){ var c = x.c; return [fmtWhen(c.at), c.accountName || (x.a && x.a.name) || '', c.invoiceNumber || (x.a && x.a.invoiceNumber) || '', officeLabel(c.office || (x.a && x.a.officeLocation)), deptLabel(c.department || (x.a && x.a.department)), c.label || c.kind || '', [c.recipientRole, c.recipientEmail].filter(Boolean).join(' · '), c.subject || '', String(c.status || '').replace(/_/g, ' '), c.source === 'automation' ? 'Automated' : 'Manual', c.senderName || c.sentBy || (c.source === 'automation' ? 'clAIms automation' : '')]; });
      foot = cm.length + ' message' + (cm.length === 1 ? '' : 's');
    } else if(f.type === 'activity'){
      var act = (R.activity || []).filter(function(r){ var a = r.accountId ? byId[String(r.accountId)] : null; if(!hits(f.city, r.office || (a && a.officeLocation))) return false; if(f.biz !== 'all' && (!a || !hits(f.biz, a.department))) return false; if(f.payer !== 'all' && (!a || !hits(f.payer, a.payer))) return false; return inRange(r.at, f); });
      act.sort(function(x, y){ return String(y.at || '').localeCompare(String(x.at || '')); });
      cols = ['When', 'Who', 'Role', cityWord(), 'Type', 'Account', 'Invoice #', 'What happened'];
      rows = act.map(function(r){ return [fmtWhen(r.at), r.actor || '', r.role || '', officeLabel(r.office), String(r.type || '').replace(/_/g, ' '), r.customer || '', r.invoiceNumber || '', r.summary || '']; });
      foot = act.length + ' entr' + (act.length === 1 ? 'y' : 'ies');
    }
    if(noCity()){ var ci = cols.indexOf(cityWord()); if(ci !== -1){ cols = cols.filter(function(_, i){ return i !== ci; }); rows = rows.map(function(r){ return r.filter(function(_, i){ return i !== ci; }); }); } }
    return { title: title, cols: cols, rows: rows, foot: foot };
  }
  function totals(list){ var inv = 0, paid = 0, due = 0; list.forEach(function(a){ inv += Number(a.amount || 0); paid += Number(a.paidAmount || 0); due += balance(a); }); return list.length + ' invoice' + (list.length === 1 ? '' : 's') + ' · ' + money(inv) + ' invoiced · ' + money(paid) + ' paid · ' + money(due) + ' still due'; }
  function subtitle(f){
    var bits = [];
    if(!noCity()) bits.push(f.city === 'all' ? ('All ' + cityWordPlural()) : f.city.map(officeLabel).join(', '));
    if(!noBiz()) bits.push(f.biz === 'all' ? ('All ' + (bizWord() === 'Business' ? 'businesses' : 'departments')) : f.biz.map(deptLabel).join(', '));
    if(f.payer !== 'all') bits.push(f.payer.map(function(p){ return PAYER[p] || p; }).join(', '));
    if(f.status !== 'all') bits.push(statusWord(f.status));
    if(f.from || f.to) bits.push((REPORTS[f.type].dateField || 'Date') + ' ' + (f.from ? fmtDay(f.from) : 'start') + ' – ' + (f.to ? fmtDay(f.to) : 'today'));
    return bits.join(' · ');
  }
  function companyName(){ return (R.me && R.me.companyName) || 'clAIms'; }

  function run(){
    var f = filters(); var spec = REPORTS[f.type]; if(!spec) return;
    if(source()){ R.accounts = null; R.payments = null; R.comms = null; R.activity = null; }
    msg('');
    var btn = $('rptRun'); btn.disabled = true; btn.textContent = 'Running…';
    Promise.all(spec.needs.map(load)).then(function(){
      var out = build(f);
      R.lastRows = out.rows; R.lastCols = out.cols; R.lastTitle = out.title; R.lastSub = subtitle(f); R.lastFoot = out.foot;
      renderPreview(out);
      $('rptExports').style.display = out.rows.length ? 'flex' : 'none';
      try { var pv = $('rptPreview'); if(pv && out.rows.length) pv.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch(e) {}
    }).catch(function(e){ msg(String((e && e.message) || e), false); }).then(function(){ btn.disabled = false; btn.textContent = 'Run report'; });
  }
  function renderPreview(out){
    var box = $('rptPreview'); if(!box) return;
    if(!out.rows.length){ box.innerHTML = '<div class="restricted-box">Nothing matches those filters. Widen the date range or pick a different ' + (noCity() ? '' : esc(cityWord().toLowerCase()) + ' or ') + esc(bizWord().toLowerCase()) + '.</div>'; return; }
    var show = out.rows.slice(0, 200);
    // The download sits right on the result: one dark button for the PDF,
    // the spreadsheet and CSV beside it, so there is nothing to scroll back to.
    box.innerHTML = '<div class="rpt-head"><div><b>' + esc(out.title) + '</b><div class="acct-card-sub" style="margin:2px 0 0;">' + esc(R.lastSub) + ' · ' + esc(companyName()) + ' · run ' + esc(fmtDay(today())) + '</div><div class="rpt-count" style="margin-top:4px;">' + out.rows.length + ' row' + (out.rows.length === 1 ? '' : 's') + (out.rows.length > show.length ? ' (first ' + show.length + ' shown; the download has all of them)' : '') + '</div></div>' +
      '<div class="rpt-dl"><button type="button" class="btn-dark" data-dl="pdf">\\u2B07 Download report (PDF)</button><button type="button" class="btn-outline btn-sm" data-dl="xlsx">Spreadsheet (.xlsx)</button><button type="button" class="btn-outline btn-sm" data-dl="csv">CSV</button></div></div>' +
      '<div class="table-scroll"><table class="acct-table rpt-table"><thead><tr>' + out.cols.map(function(c){ return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      show.map(function(r){ return '<tr>' + r.map(function(v){ return '<td>' + esc(v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' +
      (out.foot ? '<div class="rpt-foot">' + esc(out.foot) + '</div>' : '');
  }
  function fileBase(){ return (R.lastTitle || 'report').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() + '-' + today(); }
  function downloadBlob(blob, name){ var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 1500); }
  function loadScript(src){ return new Promise(function(res, rej){ var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = function(){ rej(new Error('Could not load ' + src)); }; document.head.appendChild(s); }); }
  function exportCsv(){
    if(!R.lastRows) return;
    var lines = [[R.lastTitle], [R.lastSub + ' · ' + companyName() + ' · run ' + fmtDay(today())], []].concat([R.lastCols]).concat(R.lastRows);
    if(R.lastFoot) lines.push([], [R.lastFoot]);
    var csv = lines.map(function(r){ return r.map(function(v){ var s = String(v == null ? '' : v); return /[",\\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(','); }).join('\\r\\n');
    downloadBlob(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), fileBase() + '.csv');
  }
  function exportXlsx(){
    if(!R.lastRows) return;
    var b = $('rptXlsx'); b.disabled = true; b.textContent = 'Building…'; busy('xlsx', true);
    (window.XLSX ? Promise.resolve() : loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js')).then(function(){
      var data = [[R.lastTitle], [R.lastSub + ' · ' + companyName() + ' · run ' + fmtDay(today())], []].concat([R.lastCols]).concat(R.lastRows.map(function(r){ return r.map(function(v){ if(typeof v === 'string' && /^\\$[\\d,]+\\.\\d{2}$/.test(v)) return Number(v.replace(/[$,]/g, '')); return v; }); }));
      if(R.lastFoot) data.push([], [R.lastFoot]);
      var ws = XLSX.utils.aoa_to_sheet(data);
      ws['!cols'] = R.lastCols.map(function(c, i){ var w = Math.max(String(c).length, 8); R.lastRows.slice(0, 300).forEach(function(r){ w = Math.max(w, Math.min(60, String(r[i] == null ? '' : r[i]).length)); }); return { wch: w + 2 }; });
      var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, (R.lastTitle || 'Report').slice(0, 31));
      XLSX.writeFile(wb, fileBase() + '.xlsx');
    }).catch(function(){ exportCsv(); msg('The spreadsheet library could not load, so a CSV was downloaded instead (opens in Excel).', false); })
    .then(function(){ b.disabled = false; b.textContent = 'Spreadsheet (.xlsx)'; busy('xlsx', false); });
  }
  // Lays the columns out for a letter page. Each column gets a width from its
  // own content (long text like Notes wraps inside a capped width), and when a
  // report is wider than the page its columns are split into groups, each
  // group a table of its own with Account and Invoice # repeated, so nothing
  // is ever squeezed to a letter per line.
  function planColumns(cols, rows, avail, charW){
    var MIN = 54, CAP = 200;
    var longText = /summary|notes|point of contact|what happened|subject|contact$|memo|city · business|·/i;
    var chars = cols.map(function(c, i){
      var m = Math.min(String(c).length, 18);
      rows.slice(0, 500).forEach(function(r){ var s = String(r[i] == null ? '' : r[i]); m = Math.max(m, Math.min(s.length, longText.test(String(c)) ? 48 : 30)); });
      return m;
    });
    var pts = chars.map(function(ch, i){ var bold = i < 2 && /Account|Invoice #/.test(String(cols[i])); return Math.min(Math.max(ch * charW * (bold ? 1.12 : 1) + 14, MIN), longText.test(String(cols[i])) ? CAP : 150); });
    var keyCount = cols[0] === 'Account' ? (cols[1] === 'Invoice #' ? 2 : 1) : (cols[1] === 'Account' ? 2 : 0);
    var keyW = pts.slice(0, keyCount).reduce(function(s, x){ return s + x; }, 0);
    var groups = [], cur = [], curW = keyW;
    for(var i = keyCount; i < cols.length; i++){
      if(cur.length && curW + pts[i] > avail){ groups.push(cur); cur = []; curW = keyW; }
      cur.push(i); curW += pts[i];
    }
    if(cur.length || !groups.length) groups.push(cur);
    return groups.map(function(ix){
      var idx = []; for(var k = 0; k < keyCount; k++) idx.push(k);
      idx = idx.concat(ix);
      var total = idx.reduce(function(s, i){ return s + pts[i]; }, 0);
      var scale = Math.min(1.35, avail / total);
      return { idx: idx, widths: idx.map(function(i){ return pts[i] * scale; }), keyCount: keyCount };
    });
  }
  function exportPdf(){
    if(!R.lastRows) return;
    var b = $('rptPdf'); b.disabled = true; b.textContent = 'Building…'; busy('pdf', true);
    var need = [];
    if(!(window.jspdf && window.jspdf.jsPDF)) need.push('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
    need.reduce(function(p, src){ return p.then(function(){ return loadScript(src); }); }, Promise.resolve())
      .then(function(){ if(!(window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API && window.jspdf.jsPDF.API.autoTable)) return loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js'); })
      .then(function(){
        var cols = R.lastCols, rows = R.lastRows.map(function(r){ return r.map(function(v){ return String(v == null ? '' : v); }); });
        var landscape = cols.length > 6;
        var doc = new window.jspdf.jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'pt', format: 'letter' });
        var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 36;
        var fontSize = cols.length > 12 ? 7.5 : (cols.length > 8 ? 8 : 9);
        var charW = fontSize * 0.6;
        var groups = planColumns(cols, rows, W - 2 * M, charW);
        var header = function(first){
          doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(23, 23, 23); doc.text(R.lastTitle, M, 42);
          doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(97, 93, 83);
          doc.text(R.lastSub + '  ·  ' + companyName() + '  ·  run ' + fmtDay(today()), M, 57, { maxWidth: W - 2 * M });
          doc.setTextColor(23, 23, 23);
        };
        var footer = function(){ doc.setFontSize(8); doc.setTextColor(138, 133, 120); doc.text(companyName() + ' · clAIms · page ' + doc.internal.getNumberOfPages(), W - M, H - 18, { align: 'right' }); doc.setTextColor(23, 23, 23); };
        groups.forEach(function(g, gi){
          if(gi > 0) doc.addPage();
          header(gi === 0);
          var y = 68;
          if(groups.length > 1){
            doc.setFontSize(8.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(97, 93, 83);
            doc.text('Columns ' + (gi + 1) + ' of ' + groups.length + ' - ' + cols[g.idx[g.keyCount]] + ' to ' + cols[g.idx[g.idx.length - 1]] + (g.keyCount ? ' (' + cols.slice(0, g.keyCount).join(' and ') + ' repeated)' : ''), M, y);
            doc.setTextColor(23, 23, 23); doc.setFont('helvetica', 'normal'); y += 10;
          }
          var columnStyles = {}; g.widths.forEach(function(w, i){ columnStyles[i] = { cellWidth: w }; });
          var moneyCols = {}; g.idx.forEach(function(ci, i){ if(/^\\$|^(Invoiced|Paid|Balance|Amount|Total)/.test(String(cols[ci])) || /^\\$[\\d,]+\\.\\d{2}$/.test(String(rows[0] ? rows[0][ci] : ''))) moneyCols[i] = true; });
          doc.autoTable({
            head: [g.idx.map(function(ci){ return cols[ci]; })],
            body: rows.map(function(r){ return g.idx.map(function(ci){ return r[ci]; }); }),
            startY: y, margin: { left: M, right: M, bottom: 30 }, tableWidth: 'wrap', columnStyles: columnStyles,
            styles: { fontSize: fontSize, cellPadding: { top: 3, right: 4, bottom: 3, left: 4 }, overflow: 'linebreak', valign: 'top', textColor: [23, 23, 23], lineColor: [229, 224, 210], lineWidth: 0.4 },
            headStyles: { fillColor: [23, 23, 23], textColor: 255, fontStyle: 'bold', fontSize: fontSize - 0.5 },
            alternateRowStyles: { fillColor: [247, 245, 239] },
            didParseCell: function(d){ if(d.section === 'body' && moneyCols[d.column.index]) d.cell.styles.halign = 'right'; if(d.section === 'body' && d.column.index < g.keyCount) d.cell.styles.fontStyle = 'bold'; },
            didDrawPage: function(d){ if(d.pageNumber > 1 || gi > 0) { /* repeat the title on continuation pages */ } footer(); }
          });
          if(gi === groups.length - 1 && R.lastFoot){ var fy = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y) + 16; if(fy > H - 40){ doc.addPage(); footer(); fy = 50; } doc.setFontSize(9.5); doc.setFont('helvetica', 'bold'); doc.text(R.lastFoot, M, fy); }
        });
        doc.save(fileBase() + '.pdf');
      })
      .catch(function(){ printFallback(); })
      .then(function(){ b.disabled = false; b.textContent = 'PDF'; busy('pdf', false); });
  }
  function busy(kind, on){ document.querySelectorAll('#rptPreview [data-dl="' + kind + '"]').forEach(function(el){ el.disabled = !!on; if(kind === 'pdf') el.textContent = on ? 'Building your PDF…' : '⬇ Download report (PDF)'; }); }
  function printFallback(){
    var w = window.open('', '_blank'); if(!w){ msg('Allow pop-ups to print this report.', false); return; }
    var cols = R.lastCols, rows = R.lastRows;
    var groups = planColumns(cols, rows, 1000, 5.2);
    var tables = groups.map(function(g, gi){
      return (groups.length > 1 ? '<div class="grp">Columns ' + (gi + 1) + ' of ' + groups.length + (g.keyCount ? ' (' + cols.slice(0, g.keyCount).join(' and ') + ' repeated)' : '') + '</div>' : '') +
        '<table><colgroup>' + g.widths.map(function(wd){ return '<col style="width:' + (wd / 10).toFixed(1) + '%">'; }).join('') + '</colgroup><thead><tr>' + g.idx.map(function(ci){ return '<th>' + esc(cols[ci]) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        rows.map(function(r){ return '<tr>' + g.idx.map(function(ci){ return '<td>' + esc(r[ci]) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
    }).join('');
    w.document.write('<!doctype html><html><head><title>' + esc(R.lastTitle) + '</title><style>body{font-family:Arial,sans-serif;color:#171717;padding:24px;}h1{font-size:18px;margin:0 0 4px;}.sub{color:#615D53;font-size:12px;margin-bottom:14px;}.grp{font-size:11px;font-weight:700;color:#615D53;margin:14px 0 6px;page-break-before:always;}.grp:first-of-type{page-break-before:auto;}table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:10px;margin-bottom:10px;}th,td{border:1px solid #ddd;padding:4px 6px;text-align:left;vertical-align:top;word-wrap:break-word;overflow-wrap:anywhere;}th{background:#171717;color:#fff;}tr:nth-child(even) td{background:#F7F5EF;}.foot{margin-top:10px;font-weight:700;font-size:12px;}@page{size:' + (cols.length > 6 ? 'landscape' : 'portrait') + ';margin:12mm;}</style></head><body><h1>' + esc(R.lastTitle) + '</h1><div class="sub">' + esc(R.lastSub) + ' · ' + esc(companyName()) + ' · run ' + esc(fmtDay(today())) + '</div>' + tables + (R.lastFoot ? '<div class="foot">' + esc(R.lastFoot) + '</div>' : '') + '</body></html>');
    w.document.close(); setTimeout(function(){ try { w.focus(); w.print(); } catch(e) {} }, 400);
    msg('The PDF library could not load, so the report opened in a print window: choose "Save as PDF" there.', false);
  }
  function presetRange(which){
    var now = new Date(); var from = '', to = today();
    if(which === 'month'){ from = localDay(new Date(now.getFullYear(), now.getMonth(), 1)); }
    else if(which === 'last-month'){ from = localDay(new Date(now.getFullYear(), now.getMonth() - 1, 1)); to = localDay(new Date(now.getFullYear(), now.getMonth(), 0)); }
    else if(which === 'quarter'){ from = localDay(new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1)); }
    else if(which === 'year'){ from = now.getFullYear() + '-01-01'; }
    else if(which === '30'){ from = localDay(new Date(now.getTime() - 30 * 86400000)); }
    else { from = ''; to = ''; }
    $('rptFrom').value = from; $('rptTo').value = to;
  }
  function setMe(m){ if(m && m.ok){ R.me = m; fillSelects(); } }
  function init(){
    if(!$('rptType')){
      var mount = $('reports-mount');
      if(!mount) return;
      if(!document.getElementById('rpt-embed-style')){ var st = document.createElement('style'); st.id = 'rpt-embed-style'; st.textContent = ${JSON.stringify(REPORTS_EMBED_CSS)}; document.head.appendChild(st); }
      mount.innerHTML = ${JSON.stringify(REPORTS_PANEL_HTML)};
    }
    wireChips();
    $('rptRun').addEventListener('click', run);
    $('rptCsv').addEventListener('click', exportCsv);
    $('rptXlsx').addEventListener('click', exportXlsx);
    $('rptPdf').addEventListener('click', exportPdf);
    // The download buttons drawn on each result.
    $('rptPreview').addEventListener('click', function(e){ var b = e.target && e.target.closest ? e.target.closest('[data-dl]') : null; if(!b) return; var k = b.getAttribute('data-dl'); if(k === 'pdf') exportPdf(); else if(k === 'xlsx') exportXlsx(); else exportCsv(); });
    // Arriving from the dashboard's Reports link opens this tab directly.
    if(window.location.hash === '#reports'){ var tab = document.querySelector('.acct-tab[data-tab="reports"]'); if(tab) setTimeout(function(){ tab.click(); }, 0); }
    // The dashboard's "Edit signature" link lands on the user's own messaging identity.
    if(window.location.hash === '#identity'){ var ftab = document.querySelector('.acct-tab[data-tab="frequency"]'); if(ftab) setTimeout(function(){ ftab.click(); var card = document.getElementById('identityCard'); if(card && card.scrollIntoView) card.scrollIntoView({ block: 'start' }); }, 300); }
    document.querySelectorAll('[data-rpt-range]').forEach(function(b){ b.addEventListener('click', function(){ presetRange(b.getAttribute('data-rpt-range')); }); });
    var src = source();
    var m = (src && typeof src.me === 'function') ? src.me() : null;
    if(m) setMe(m);
    else fetch('/api/me', { credentials: 'same-origin' }).then(function(r){ return r.json(); }).then(function(d){ if(d && d.ok){ R.me = d; fillSelects(); } }).catch(function(){});
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.__clmsReports = { run: run, build: build, filters: filters, pick: pick, planColumns: planColumns, setMe: setMe, refresh: function(){ var src = source(); if(src && src.me) setMe(src.me()); R.accounts = null; R.payments = null; R.comms = null; R.activity = null; }, _R: R, _SEL: SEL };
})();
</script>`;

const ACCOUNT_PAGE_HTML = '<!doctype html><html lang="en"><head><meta charset="UTF-8"> ' +
  '<meta name="viewport" content="width=device-width, initial-scale=1"> ' +
  '<title>My Account — clAIms</title> ' +
  '<link rel="icon" href="/favicon.ico"> ' + BRAND_FONTS_HEAD +
  '<style> ' + BRAND_BASE_CSS +
  '*{box-sizing:border-box;} ' +
  'body{margin:0;font-family:' + BRAND_FONT_BODY + ';background:#F5F2EA;color:#171717;} ' +
  '.acct-topbar{background:#171717;color:#fff;padding:16px 28px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;} ' +
  '.acct-brand{font-weight:700;font-size:18px;letter-spacing:.02em;} ' +
  '.acct-topbar-right{display:flex;align-items:center;gap:16px;flex-wrap:wrap;} ' +
  '.acct-user-chip{font-size:13px;color:#D8D4C8;} ' +
  '.acct-user-chip b{color:#fff;} ' +
  '.acct-role-badge{display:inline-block;margin-left:8px;padding:2px 9px;border-radius:20px;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;} ' +
  '.acct-role-badge.admin{background:#C29B57;color:#171717;} ' +
  '.acct-role-badge.manager{background:#3E5C8A;color:#fff;} ' +
  '.acct-role-badge.employee{background:#4A4A46;color:#fff;} ' +
  '.btn-to-dashboard{display:inline-flex;align-items:center;gap:8px;background:#C29B57;color:#171717;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:10px;box-shadow:0 8px 22px -6px rgba(194,155,87,0.65);transition:transform .15s ease, box-shadow .15s ease;white-space:nowrap;} ' +
  '.btn-to-dashboard:hover{transform:translateY(-1px);box-shadow:0 12px 28px -6px rgba(194,155,87,0.8);} ' +
  '.acct-wrap{max-width:1080px;margin:0 auto;padding:28px 24px 80px;} ' +
  '.acct-tabs{display:flex;gap:4px;border-bottom:1px solid #E5E0D2;margin-bottom:24px;overflow-x:auto;} ' +
  '.acct-tab{background:none;border:none;font-family:inherit;font-size:14px;font-weight:600;color:#615D53;padding:12px 18px;cursor:pointer;border-bottom:3px solid transparent;white-space:nowrap;} ' +
  '.acct-tab:hover{color:#171717;} ' +
  '.acct-tab.active{color:#171717;border-bottom-color:#C29B57;} ' +
  '.acct-panel{display:none;} ' +
  '.acct-panel.active{display:block;} ' +
  '.acct-card{background:#fff;border:1px solid #E5E0D2;border-radius:14px;padding:22px 24px;margin-bottom:18px;box-shadow:0 12px 30px -18px rgba(23,23,23,0.15);} ' +
  '.acct-card h3{margin:0 0 4px;font-size:16px;} ' +
  '.acct-card .acct-card-sub{font-size:12.5px;color:#615D53;margin-bottom:16px;} ' +
  '.acct-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px 24px;} ' +
  '@media (max-width:640px){.acct-grid{grid-template-columns:1fr;}} ' +
  '.acct-field label{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#8A8578;font-weight:700;margin-bottom:5px;} ' +
  '.acct-field .acct-value{font-size:14.5px;color:#171717;padding:9px 0;border-bottom:1px solid #F0EDE3;} ' +
  '.btn-dark{background:#171717;color:#fff;border:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:8px;cursor:pointer;} ' +
  '.btn-dark:hover{opacity:.88;} ' +
  '.btn-outline{background:none;color:#171717;border:1.5px solid #E5E0D2;font-weight:600;font-size:13px;padding:9px 17px;border-radius:8px;cursor:pointer;} ' +
  '.btn-outline:hover{border-color:#C29B57;color:#C29B57;} ' +
  '.btn-sm{font-size:12px;padding:6px 12px;border-radius:7px;} ' +
  '.restricted-box{background:#FBFAF6;border:1px dashed #E5E0D2;border-radius:12px;padding:32px 24px;text-align:center;color:#8A8578;font-size:13.5px;line-height:1.6;} ' +
  '.restricted-box b{color:#3B3A35;} ' +
  '.plan-banner{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;background:#171717;color:#fff;border-radius:14px;padding:18px 22px;margin-bottom:18px;} ' +
  '.plan-banner .plan-label{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#C29B57;font-weight:700;margin-bottom:4px;} ' +
  '.plan-banner .plan-name{font-size:18px;font-weight:700;} ' +
  '.plan-feature-list{list-style:none;margin:14px 0 0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:8px 20px;} ' +
  '.plan-feature-list li{font-size:13px;color:#3B3A35;padding-left:20px;position:relative;} ' +
  '.plan-feature-list li:before{content:"✓";position:absolute;left:0;color:#C29B57;font-weight:700;} ' +
  '@media (max-width:640px){.plan-feature-list{grid-template-columns:1fr;}} ' +
  'table.acct-table{width:100%;border-collapse:collapse;font-size:13.5px;} ' +
  'table.acct-table th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#8A8578;font-weight:700;padding:10px 12px;border-bottom:1.5px solid #E5E0D2;} ' +
  'table.acct-table td{padding:12px 12px;border-bottom:1px solid #F0EDE3;vertical-align:middle;} ' +
  'table.acct-table tr:last-child td{border-bottom:none;} ' +
  '.filters-row{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:18px;} ' +
  '.filters-row select{font-family:inherit;font-size:13.5px;padding:9px 34px 9px 12px;border:1.5px solid #E5E0D2;border-radius:8px;background:#fff url("data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'12\' height=\'8\' viewBox=\'0 0 12 8\'><path d=\'M1 1l5 5 5-5\' fill=\'none\' stroke=\'%23615D53\' stroke-width=\'1.8\' stroke-linecap=\'round\' stroke-linejoin=\'round\'/></svg>") no-repeat right 12px center;color:#171717;-webkit-appearance:none;appearance:none;min-width:180px;cursor:pointer;} ' +
  '.filters-row select:focus{outline:none;border-color:#DCC393;box-shadow:0 0 0 3px rgba(220,195,147,.25);} ' +
  REPORTS_CSS +
  '.team-name-cell{display:flex;align-items:center;gap:10px;} ' +
  '.team-avatar{width:32px;height:32px;border-radius:50%;background:#F0EDE3;color:#615D53;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex-shrink:0;} ' +
  '.role-pill{display:inline-block;padding:3px 10px;border-radius:20px;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;} ' +
  '.role-pill.admin{background:#F3E7D2;color:#8A6A2F;} ' +
  '.role-pill.manager{background:#DCE6F5;color:#2F4E80;} ' +
  '.role-pill.employee{background:#EAE8E1;color:#57544B;} ' +
  '.section-divider{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#8A8578;font-weight:700;padding:16px 12px 6px;} ' +
  '.perm-matrix{width:100%;border-collapse:collapse;font-size:13px;margin-top:10px;} ' +
  '.perm-matrix th,.perm-matrix td{padding:9px 10px;border-bottom:1px solid #F0EDE3;text-align:left;} ' +
  '.perm-matrix th{color:#8A8578;font-size:11px;text-transform:uppercase;letter-spacing:.04em;} ' +
  '.perm-yes{color:#1E5245;font-weight:700;} ' +
  '.perm-no{color:#B7B2A4;} ' +
  '.toggle-row{display:flex;align-items:center;justify-content:space-between;padding:12px 0;border-bottom:1px solid #F0EDE3;gap:16px;} ' +
  '.toggle-row:last-child{border-bottom:none;} ' +
  '.toggle-row .toggle-label{font-size:13.5px;color:#171717;font-weight:600;} ' +
  '.toggle-row .toggle-sub{font-size:12px;color:#8A8578;margin-top:2px;} ' +
  '.switch{position:relative;width:40px;height:22px;flex-shrink:0;} ' +
  '.switch input{opacity:0;width:0;height:0;} ' +
  '.switch .slider{position:absolute;inset:0;background:#E5E0D2;border-radius:22px;transition:.15s;cursor:pointer;} ' +
  '.switch .slider:before{content:"";position:absolute;width:16px;height:16px;left:3px;top:3px;background:#fff;border-radius:50%;transition:.15s;} ' +
  '.switch input:checked + .slider{background:#C29B57;} ' +
  '.switch input:checked + .slider:before{transform:translateX(18px);} ' +
  '.loading-state{padding:60px 20px;text-align:center;color:#8A8578;font-size:14px;} ' +
  '.edit-modal-backdrop{position:fixed;inset:0;background:rgba(23,23,23,0.55);display:none;align-items:center;justify-content:center;z-index:999;padding:20px;} ' +
  '.edit-modal-backdrop.open{display:flex;} ' +
  '.dept-access{display:grid;grid-template-columns:1fr 1fr;gap:2px 16px;padding:0 12px 8px;border:1px solid #E5E7EB;border-radius:8px;background:#FAFAF7;max-height:200px;overflow-y:auto;} .acct-field .dept-access label{display:flex;align-items:center;gap:9px;margin:0;padding:3px 0;font-size:13px;font-weight:500;line-height:1.3;color:#16233A;text-transform:none;letter-spacing:0;cursor:pointer;} .acct-field .dept-access label.all{grid-column:1 / -1;font-weight:700;position:sticky;top:0;z-index:1;margin:0 -12px 4px;padding:9px 12px 7px;background:#FAFAF7;border-bottom:1px solid #E5E7EB;box-shadow:0 2px 0 #FAFAF7;} .dept-access input[type=checkbox]{width:16px;height:16px;margin:0;flex:0 0 16px;accent-color:#16233A;} @media (max-width:520px){.dept-access{grid-template-columns:1fr;}} ' +
  '.edit-modal{background:#fff;border-radius:14px;padding:26px;max-width:460px;width:100%;max-height:calc(100vh - 40px);overflow-y:auto;-webkit-overflow-scrolling:touch;} ' +
  '.edit-modal h4{margin:0 0 16px;} ' +
  '.edit-modal .acct-field{margin-bottom:14px;} ' +
  '.edit-modal select,.edit-modal input{width:100%;font-family:inherit;font-size:14px;padding:9px 11px;border:1.5px solid #E5E0D2;border-radius:8px;} ' +
  '.edit-modal-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:18px;} ' +
  '.mock-flag{display:none;font-size:10px;color:#B08A3E;background:#FBF3E4;border:1px solid #EEDDB6;padding:2px 8px;border-radius:6px;margin-left:8px;font-weight:600;vertical-align:middle;} ' +
  '.freq-day-grid{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;margin-top:14px;} ' +
  '@media (max-width:640px){.freq-day-grid{grid-template-columns:repeat(4,1fr);}} ' +
  '.freq-day-chip{border:1.5px solid #E5E0D2;border-radius:8px;padding:8px 4px;text-align:center;font-size:11.5px;font-weight:600;color:#8A8578;cursor:pointer;background:#FBFAF6;user-select:none;} ' +
  '.freq-day-chip .freq-day-num{display:block;font-size:13px;font-weight:700;color:#171717;margin-bottom:2px;} ' +
  '.freq-day-chip.on{background:#FBF3E4;border-color:#C29B57;color:#8A6A2F;} ' +
  '.freq-day-chip.on .freq-day-num{color:#171717;} ' +
  '.freq-day-chip.readonly{cursor:default;} ' +
  '.freq-legend{display:flex;gap:18px;margin-top:12px;font-size:11.5px;color:#8A8578;} ' +
  '.freq-legend span{display:inline-flex;align-items:center;gap:6px;} ' +
  '.freq-legend .dot{width:10px;height:10px;border-radius:3px;display:inline-block;} ' +
  '.freq-legend .dot.on{background:#C29B57;} ' +
  '.freq-legend .dot.off{background:#E5E0D2;} ' +
  '.freq-inline-field{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px;} ' +
  '.freq-inline-field label{font-size:12.5px;color:#615D53;} ' +
  '.freq-inline-field input[type=number]{width:70px;font-family:inherit;font-size:13px;padding:7px 9px;border:1.5px solid #E5E0D2;border-radius:7px;} ' +
  '.freq-inline-field input[type=time]{font-family:inherit;font-size:13px;padding:7px 9px;border:1.5px solid #E5E0D2;border-radius:7px;} ' +
  '.freq-inline-field select{font-family:inherit;font-size:13px;padding:7px 9px;border:1.5px solid #E5E0D2;border-radius:7px;} ' +
  '.freq-note{font-size:12px;color:#615D53;background:#F5F2EA;border-radius:8px;padding:10px 12px;margin-top:12px;line-height:1.5;} ' +
  '.table-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;} ' +
  '.table-scroll .acct-table{min-width:560px;} ' +
  '.acct-logout-btn{background:rgba(255,255,255,.08);color:#EDEFF1;border:1px solid rgba(255,255,255,.18);border-radius:8px;font-weight:600;font-size:12.5px;padding:9px 14px;cursor:pointer;font-family:inherit;} ' +
  '.acct-logout-btn:hover{border-color:#C29B57;color:#C29B57;} ' +
  '</style></head> ' +
  '<body> ' +
  '<div class="acct-topbar"> ' +
  '<div class="acct-brand">clAIms</div> ' +
  '<div class="acct-topbar-right"> ' +
  '<div class="acct-user-chip" id="acctUserChip">Loading account…</div> ' +
  '<a href="/dashboard" class="btn-to-dashboard" id="toDashboardBtn">To my Dashboard →</a> ' +
  '<button class="acct-logout-btn" id="acctLogoutBtn" type="button">Log out</button> ' +
  '</div> ' +
  '</div> ' +
  ' ' +
  '<div class="acct-wrap"> ' +
  '<div class="acct-tabs" id="acctTabs"> ' +
  '<button class="acct-tab active" data-tab="account">Account</button> ' +
  '<button class="acct-tab" data-tab="billing">Payment &amp; Billing</button> ' +
  '<button class="acct-tab" data-tab="team">My Team</button> ' +
  '<button class="acct-tab" data-tab="frequency">Contact Frequency</button> ' +
  '<button class="acct-tab" data-tab="settings">Settings &amp; Permissions</button> ' +
  '<button class="acct-tab" data-tab="reports">Reports</button> ' +
  '</div> ' +
  ' ' +
  '<div id="acctLoading" class="loading-state">Loading your account…</div> ' +
  ' ' +
  '<div id="acctPanels" style="display:none;"> ' +
  ' ' +
  '<div class="acct-panel active" id="panel-account"> ' +
  '<div class="acct-card"> ' +
  '<h3>Account information</h3> ' +
  '<div class="acct-card-sub">Your login and profile details.</div> ' +
  '<div class="acct-grid"> ' +
  '<div class="acct-field"><label>Full name</label><div class="acct-value" id="acctFullName">—</div></div> ' +
  '<div class="acct-field"><label>Username / Email</label><div class="acct-value" id="acctEmail">—</div></div> ' +
  '<div class="acct-field"><label>Company</label><div class="acct-value" id="acctCompany">—</div></div> ' +
  '<div class="acct-field"><label>Account type</label><div class="acct-value" id="acctRoleValue">—</div></div> ' +
  '<div class="acct-field"><label>Member since</label><div class="acct-value" id="acctJoined">—<span class="mock-flag">sample</span></div></div> ' +
  '</div> ' +
  '<div class="acct-field" style="grid-column:1/-1;"><label>Password</label><div class="acct-value"><button class="btn-outline btn-sm" id="changePasswordToggleBtn" onclick="toggleChangePasswordForm()" type="button">Change password</button></div></div> ' +
  '<div id="changePasswordForm" style="display:none;grid-column:1/-1;max-width:340px;margin-top:8px;"> ' +
  '<div style="margin-bottom:8px;"><label style="display:block;font-size:12px;margin-bottom:4px;">Current password</label><input type="password" id="cpCurrent" style="width:100%;padding:8px;border:1px solid #E5E0D2;border-radius:6px;"></div> ' +
  '<div style="margin-bottom:8px;"><label style="display:block;font-size:12px;margin-bottom:4px;">New password</label><input type="password" id="cpNew" style="width:100%;padding:8px;border:1px solid #E5E0D2;border-radius:6px;"></div> ' +
  '<div style="margin-bottom:8px;"><label style="display:block;font-size:12px;margin-bottom:4px;">Confirm new password</label><input type="password" id="cpConfirm" style="width:100%;padding:8px;border:1px solid #E5E0D2;border-radius:6px;"></div> ' +
  '<div id="cpMsg" style="font-size:13px;margin:6px 0;"></div> ' +
  '<button class="btn-primary btn-sm" id="cpSaveBtn" type="button">Save new password</button> ' +
  '<button class="btn-outline btn-sm" onclick="toggleChangePasswordForm()" type="button">Cancel</button> ' +
  '</div> ' +
  '</div> ' +
  '<div class="acct-card" id="email"> ' +
  '<h3>Sending email as you</h3> ' +
  '<div class="acct-card-sub">Connect your work email so follow-ups you send from the dashboard come from your address, and replies come straight back to you. Takes about 30 seconds, nothing technical needed.</div> ' +
  '<div id="mailboxStatus" style="font-size:13.5px;margin:10px 0;">Checking...</div> ' +
  '<div id="mailboxActions" style="display:flex;gap:10px;flex-wrap:wrap;"></div> ' +
  '<div id="mailboxNote" style="font-size:12.5px;color:#615D53;margin-top:10px;"></div> ' +
  '</div> ' +
  '</div> ' +
  ' ' +
  '<div class="acct-panel" id="panel-billing"> ' +
  '<div id="billingRestricted" class="restricted-box" style="display:none;">Payment &amp; Billing is available to <b>managers</b> and <b>admins</b>. Contact your company admin if you need access.</div> ' +
  '<div id="billingContent" style="display:none;"> ' +
  '<div class="plan-banner"> ' +
  '<div> ' +
  '<div class="plan-label">Current plan</div> ' +
  '<div class="plan-name" id="billingPlanName">—</div> ' +
  '</div> ' +
  '<button class="btn-dark btn-sm" id="manageSubBtn" onclick="window.location.href=\'/account/subscription\'">Manage Subscription</button> ' +
  '</div> ' +
  '<div class="acct-card"> ' +
  '<h3>Plan features<span class="mock-flag">sample</span></h3> ' +
  '<ul class="plan-feature-list" id="planFeatureList"></ul> ' +
  '</div> ' +
  '<div class="acct-card"> ' +
  '<h3>Payment method</h3> ' +
  '<div class="acct-grid"> ' +
  '<div class="acct-field"><label>Card on file</label><div class="acct-value" id="billingCardOnFile">Stored securely with Stripe</div></div> ' +
  '<div class="acct-field"><label>Billed to</label><div class="acct-value" id="billingAddress">—</div></div> ' +
  '</div> ' +
  '<div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap;" id="billingAdminActions"> ' +
  '<button class="btn-outline btn-sm" id="updatePaymentBtn" onclick="openUpdatePaymentMethod()">Update payment method</button> ' +
  '</div> ' +
  '<div id="billingPortalMsg" style="font-size:12.5px;color:#B3261E;margin-top:8px;display:none;"></div> ' +
  '</div> ' +
  '<div class="acct-card"> ' +
  '<h3>Transaction history</h3> ' +
  '<div class="table-scroll"><table class="acct-table"> ' +
  '<thead><tr><th>Date</th><th>Description</th><th>Amount</th><th>Status</th></tr></thead> ' +
  '<tbody id="billingTxRows"></tbody> ' +
  '</table></div> ' +
  '<div style="margin-top:14px;font-size:12.5px;color:#615D53;" id="billingManagerActions">Only an admin can change the subscription or payment method.</div> ' +
  '</div> ' +
  '</div> ' +
  '</div> ' +
  ' ' +
  '<div class="acct-panel" id="panel-team"> ' +
  '<div class="acct-card"> ' +
  '<h3>My Team</h3> ' +
  '<div class="acct-card-sub" id="teamSub">Everyone at your company with a clAIms account.</div> ' +
  '<div class="filters-row"> ' +
  '<select id="filterOffice"><option value="">All offices</option></select> ' +
  '<select id="filterType"><option value="">All account types</option><option value="admin">Admin</option><option value="manager">Manager</option><option value="employee">Employee</option></select> ' +
  '</div> ' +
  '<div id="teamMsg" style="font-size:13px;margin:6px 0;display:none;"></div> ' +
  '<div class="table-scroll"><table class="acct-table"> ' +
  '<thead><tr> ' +
  '<th>Name</th><th>Email</th><th>Office</th><th>Account type</th><th>Status</th><th id="teamCredHeader" style="display:none;">Password</th><th id="teamEditHeader" style="display:none;">Actions</th> ' +
  '</tr></thead> ' +
  '<tbody id="teamRows"></tbody> ' +
  '</table></div> ' +
  '</div> ' +
  '</div> ' +
  ' ' +
  '<div class="acct-panel" id="panel-frequency"> ' +
  '<div class="acct-card"> ' +
  '<h3>Automated follow-ups</h3> ' +
  '<div class="acct-card-sub">The cadence below only runs once it is switched on. With review required, every drafted message waits for a person to approve it.</div> ' +
  '<div class="toggle-row"><div><div class="toggle-label">Run the automated cadence</div><div class="toggle-sub">Off by default. When on, follow-ups go out on the schedule below during business hours.</div></div><label class="switch"><input type="checkbox" id="cadenceEnabled"><span class="slider"></span></label></div> ' +
  '<div class="toggle-row"><div><div class="toggle-label">Require review before sending</div><div class="toggle-sub">Hold each drafted message for approval instead of sending it automatically.</div></div><label class="switch"><input type="checkbox" id="requireReview"><span class="slider"></span></label></div> ' +
  '<div id="freqSwitchNote" style="display:none;font-size:12.5px;color:#1E5245;margin-top:10px;"></div> ' +
  '</div> ' +
  '<div class="acct-card"> ' +
  '<h3>Follow-up cadence (Day 1&ndash;30)</h3> ' +
  '<div class="acct-card-sub">Choose which days after Day 1 your automated follow-ups go out. Turn any day off to create a quiet period.</div> ' +
  '<div class="freq-day-grid" id="freqDayGrid"></div> ' +
  '<div class="freq-legend"><span><span class="dot on"></span>Follow-up scheduled</span><span><span class="dot off"></span>Automation off</span></div> ' +
  '<div class="freq-inline-field" style="margin-top:12px;"><label for="intervalDays">My cadence &mdash; repeat account follow-ups every</label><input type="number" id="intervalDays" min="1" max="365"><span style="font-size:12.5px;color:#615D53;">days, on every account that has no cadence of its own (an account\'s own setting on the Accounts tab overrides this)</span></div> ' +
  '</div> ' +
  ' ' +
  '<div class="acct-card" id="noilCard"> ' +
  '<h3>Notice of Intent to Lien (NOIL)</h3> ' +
  '<div class="acct-card-sub">Draft a NOIL for review once an invoice reaches a set age.</div> ' +
  '<div class="toggle-row"><div><div class="toggle-label">Enable NOIL automation</div><div class="toggle-sub">clAIms drafts a NOIL for review; nothing sends without your approval.</div></div><label class="switch"><input type="checkbox" id="noilEnabled"><span class="slider"></span></label></div> ' +
  '<div class="freq-inline-field"><label for="noilDay">Draft NOIL on day</label><input type="number" id="noilDay" min="1" max="120"><span style="font-size:12.5px;color:#615D53;">since Day 1</span></div> ' +
  '</div> ' +
  ' ' +
  '<div class="acct-card" id="demandCard"> ' +
  '<h3>Demand Letter</h3> ' +
  '<div class="acct-card-sub">Draft a formal demand letter for review once an invoice reaches a set age.</div> ' +
  '<div class="toggle-row"><div><div class="toggle-label">Enable Demand Letter automation</div><div class="toggle-sub">clAIms drafts a demand letter for review; nothing sends without your approval.</div></div><label class="switch"><input type="checkbox" id="demandEnabled"><span class="slider"></span></label></div> ' +
  '<div class="freq-inline-field"><label for="demandDay">Draft demand letter on day</label><input type="number" id="demandDay" min="1" max="120"><span style="font-size:12.5px;color:#615D53;">since Day 1</span></div> ' +
  '</div> ' +
  ' ' +
  '<div class="acct-card"> ' +
  '<h3>Guardrails<span class="mock-flag">sample</span></h3> ' +
  '<div class="acct-card-sub">Limits that keep automation respectful of customers, regardless of the cadence configured above.</div> ' +
  '<div class="freq-inline-field"><label>Quiet hours &mdash; no sends between</label><input type="time" id="quietStart"><span style="font-size:12.5px;color:#615D53;">and</span><input type="time" id="quietEnd"></div> ' +
  '<div class="freq-inline-field"><label for="maxPerWeek">Maximum automated contacts per customer, per week</label><input type="number" id="maxPerWeek" min="1" max="7"></div> ' +
  '<div class="freq-inline-field"><label for="timeZone">Time zone for quiet hours</label><select id="timeZone"><option value="America/Chicago">Central</option><option value="America/New_York">Eastern</option><option value="America/Denver">Mountain</option><option value="America/Phoenix">Arizona</option><option value="America/Los_Angeles">Pacific</option></select></div> ' +
  '<div class="freq-note">Accounts you mark Do Not Contact or escalate to a teammate are removed from all automation immediately, whatever the cadence above says. Customers who opt out are removed from all future automation immediately and flagged here for manual follow-up. This cannot be overridden by the cadence settings above.</div> ' +
  '</div> ' +
  ' ' +
  '<div class="acct-card" id="identityCard"> ' +
  '<h3>My messaging identity</h3> ' +
  '<div class="acct-card-sub">Yours alone &mdash; every teammate has their own. This signature is added to every email sent from your account: the ones you send from the dashboard and the automated follow-ups you switch on.</div> ' +
  '<div class="acct-grid"> ' +
  '<div class="acct-field"><label>Sender name</label><input type="text" id="senderName" maxlength="120" placeholder="Your full name" style="width:100%;font-family:inherit;font-size:14.5px;padding:9px 11px;border:1.5px solid #E5E0D2;border-radius:8px;"></div> ' +
  '<div class="acct-field"><label>Title</label><input type="text" id="senderTitle" maxlength="120" placeholder="Accounts Receivable Coordinator" style="width:100%;font-family:inherit;font-size:14.5px;padding:9px 11px;border:1.5px solid #E5E0D2;border-radius:8px;"></div> ' +
  '<div class="acct-field"><label>Phone</label><input type="tel" id="senderPhone" maxlength="40" placeholder="(214) 555-0100" style="width:100%;font-family:inherit;font-size:14.5px;padding:9px 11px;border:1.5px solid #E5E0D2;border-radius:8px;"></div> ' +
  '<div class="acct-field"><label>Replies go to</label><input type="email" id="replyTo" placeholder="Your email address" style="width:100%;font-family:inherit;font-size:14.5px;padding:9px 11px;border:1.5px solid #E5E0D2;border-radius:8px;"></div> ' +
  '</div> ' +
  '<div style="margin-top:16px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#615D53;">My signature image</div> ' +
  '<div class="acct-card-sub" style="margin-top:4px;">Upload a screenshot or image file of the signature you use today (PNG or JPEG, with your company logo, name and email). clAIms trims the edges, cleans the background and sharpens it, then signs every email with it in place of the typed lines above.</div> ' +
  '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px;"> ' +
  '<input type="file" id="sigImageFile" accept="image/png,image/jpeg,image/webp" style="font-size:13px;max-width:100%;"> ' +
  '<button class="btn-dark" id="sigImageUploadBtn" type="button">Upload my signature</button> ' +
  '<button class="btn-outline btn-sm" id="sigImageRemoveBtn" type="button" style="display:none;">Remove image</button> ' +
  '</div> ' +
  '<div id="sigImageNote" style="display:none;font-size:12.5px;margin-top:8px;"></div> ' +
  '<div style="margin-top:14px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#615D53;">What my signature looks like</div> ' +
  '<div class="acct-card-sub" style="margin-top:4px;">Exactly as it appears at the bottom of every email you send, manual or automated.</div> ' +
  '<div id="identityPreview" style="margin-top:6px;padding:14px 16px;border:1px dashed #E5E0D2;border-radius:8px;background:#fff;font-size:14px;line-height:1.5;font-family:Arial,Helvetica,sans-serif;color:#171717;"></div> ' +
  '<div class="freq-note">Every follow-up, NOIL, and demand letter is signed by you and your company. Customers never see the clAIms platform name in a message.</div> ' +
  '<div id="identitySavedNote" style="display:none;font-size:12.5px;color:#1E5245;margin-top:10px;">&#10003; Saved &mdash; your signature is on every email you send from now on.</div> ' +
  '<div id="identityErrNote" style="display:none;font-size:12.5px;color:#B3261E;margin-top:10px;"></div> ' +
  '<div style="display:flex;justify-content:flex-end;margin-top:12px;"><button class="btn-dark" id="identitySaveBtn">Save my identity</button></div> ' +
  '</div> ' +
  ' ' +
  '<div id="freqSavedNote" style="display:none;font-size:12.5px;color:#1E5245;margin-bottom:14px;">&#10003; Saved</div> ' +
  '<div id="freqErrNote" style="display:none;font-size:12.5px;color:#B3261E;margin-bottom:14px;"></div> ' +
  '<div id="freqActions" style="display:flex;justify-content:flex-end;"><button class="btn-dark" id="freqSaveBtn">Save changes</button></div> ' +
  '<div id="freqReadonlyNote" class="restricted-box" style="display:none;">These settings are your own cadence: switching it on runs automation only on the invoices you cover (your IES files and customer access), with your days, limits, quiet hours and signature. The review setting is set by your admin.</div> ' +
  '</div> ' +
  ' ' +
  '<div class="acct-panel" id="panel-settings"> ' +
  '<div class="acct-card" id="demandTemplateCard" style="display:none;"> ' +
  '<h3>Demand letter template</h3> ' +
  '<div class="acct-card-sub">Your company\'s own demand letter. When a template is saved here, every demand letter clAIms drafts (from the invoice drawer or the Day-30 cadence) uses it instead of the generic AI letter, filled in with the invoice and customer details.</div> ' +
  '<div id="demandTemplateRestricted" class="restricted-box" style="display:none;">Only admins and managers can change the template. The current template is shown below.</div> ' +
  '<div class="acct-field" style="margin-top:12px;"><label>Subject line</label><input type="text" id="dtSubject" class="acct-input" placeholder="Demand for payment - {{customer_name}} - {{invoice_number}}" style="width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid #D9D6CE;border-radius:6px;font-size:14px;"></div> ' +
  '<div class="acct-field" style="margin-top:10px;"><label>Letter body</label><textarea id="dtBody" rows="16" placeholder="Paste your demand letter here. Use the merge fields below where the invoice details go." style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #D9D6CE;border-radius:6px;font-size:13.5px;line-height:1.5;font-family:inherit;"></textarea></div> ' +
  '<div class="acct-card-sub" style="margin-top:8px;">Merge fields (type them exactly, with the braces): <span id="dtFields" style="font-family:ui-monospace,Menlo,monospace;font-size:12px;"></span></div> ' +
  '<div style="margin-top:12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;"><button class="btn-dark btn-sm" id="dtSaveBtn">Save template</button><button class="btn-outline btn-sm" id="dtClearBtn">Remove template (use the generic letter)</button><span id="dtMsg" style="font-size:13px;"></span></div> ' +
  '<div class="acct-card-sub" id="dtMeta" style="margin-top:8px;"></div> ' +
  '</div> ' +
  '<div class="acct-card" id="permissionsCard" style="display:none;"> ' +
  '<h3>Permissions</h3> ' +
  '<div class="acct-card-sub">What each account type can do at your company.</div> ' +
  '<table class="perm-matrix"> ' +
  '<thead><tr><th>Capability</th><th>Employee</th><th>Manager</th><th>Admin</th></tr></thead> ' +
  '<tbody id="permMatrixRows"></tbody> ' +
  '</table> ' +
  '</div> ' +
  ' ' +
  '<div class="acct-card" id="integrationsCardOuter"> ' +
  '<h3>Integrations</h3> ' +
  '<div class="acct-card-sub" id="integrationsSub">Software connected to your dashboard.</div> ' +
  '<div id="integrationsRestricted" class="restricted-box" style="display:none;">Only admins can add or change integrations. Ask your company admin to make changes here.</div> ' +
  '<div id="integrationsContent" style="display:none;"> ' +
  '<div class="acct-grid" id="integrationsSummaryGrid"> ' +
  '<div class="acct-field"><label>QuickBooks</label><div class="acct-value">Connected</div></div> ' +
  '<div class="acct-field"><label>CRM</label><div class="acct-value">Not connected</div></div> ' +
  '</div> ' +
  '<div style="margin-top:14px;"><button class="btn-outline btn-sm" onclick="openManageIntegrations()">Manage integrations</button></div> ' +
  '</div> ' +
  '</div> ' +
  '</div> ' +
  ' ' +
  '<div class="acct-panel" id="panel-reports"> ' +
  '<div class="acct-card"> ' +
  '<h3>Reports</h3> ' +
  '<div class="acct-card-sub">Run any dashboard tab as a report, narrowed to <span data-feat-hide="claimsOps">a city, </span>business, payer, status and date range, then download it as a PDF or a spreadsheet. Reports read the same live data the dashboard shows.</div> ' +
  REPORTS_PANEL_HTML +
  '</div> ' +
  ' ' +
  '</div> ' +
  '</div> ' +
  ' ' +
  '<div class="edit-modal-backdrop" id="editModalBackdrop"> ' +
  '<div class="edit-modal"> ' +
  '<h4 id="editModalTitle">Edit team member</h4> ' +
  '<div class="acct-field"><label>Name</label><input type="text" id="editModalName" disabled></div> ' +
  '<div class="acct-field"><label>Email</label><input type="email" id="editModalEmail" placeholder="name@company.com"></div> ' +
  '<div class="acct-field" id="editModalDeptRow" style="display:none;"><label>Business access</label><div id="editModalDepts" class="dept-access"></div><div class="acct-card-sub" style="margin-top:4px;">Leave "All businesses" on for full access, or tick only the businesses this person should see.</div></div> ' +
  '<div class="acct-field" id="editModalCityRow" style="display:none;"><label>City access</label><div id="editModalCities" class="dept-access"></div><div class="acct-card-sub" style="margin-top:4px;">Leave "All cities" on, or tick each city this person works.</div></div> ' +
  '<div class="acct-field" id="editModalOfficeRow"><label>Office</label><select id="editModalOffice"></select></div> ' +
  '<div class="acct-field"><label>Account type</label> ' +
  '<select id="editModalRole"> ' +
  '<option value="employee">Employee</option> ' +
  '<option value="manager">Manager</option> ' +
  '<option value="admin">Admin (every office, manages team &amp; settings)</option> ' +
  '</select> ' +
  '</div> ' +
  '<div id="editModalMsg" style="font-size:12.5px;color:#B3261E;margin:-4px 0 8px;display:none;"></div> ' +
  '<div class="acct-card-sub" id="editModalNote" style="margin-top:-6px;"></div> ' +
  '<div class="edit-modal-actions"> ' +
  '<button class="btn-outline btn-sm" id="editModalCancel">Cancel</button> ' +
  '<button class="btn-outline btn-sm" id="editModalRemove" style="color:#B0473F;border-color:#F0C9C4;">Remove user</button> ' +
  '<button class="btn-dark btn-sm" id="editModalSave">Save changes</button> ' +
  '</div> ' +
  '</div> ' +
  '</div> ' +
  ' ' +
   '<div class="edit-modal-backdrop" id="integrationsModalBackdrop"> ' +
 '<div class="edit-modal" style="max-width:540px;"> ' +
 '<h4>Manage Integrations</h4> ' +
 '<div class="acct-card-sub" style="margin-top:-4px;margin-bottom:14px;">Connect or disconnect the systems clAIms syncs with.</div> ' +
 '<div id="integrationsModalList"></div> ' +
 '<div class="edit-modal-actions"> ' +
 '<button class="btn-dark btn-sm" id="integrationsModalClose" onclick="closeManageIntegrations()">Done</button> ' +
 '</div> ' +
 '</div> ' +
 '</div> ' +
'<script>(function(){ ' +
  'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}} ' +
  ' ' +
  'var ROLE_RANK={admin:0,manager:1,employee:2,user:2}; ' +
  'function roleRank(r){ var v=ROLE_RANK[String(r||"").toLowerCase()]; return (v===undefined)?9:v; } ' +
  'var ROLE_LABEL={admin:"Admin",manager:"Manager",employee:"Employee",user:"User"}; ' +
 'var INTEGRATION_CATEGORIES=["Accounting","CRM","ERP","Estimating","E-Signature","Payments","Storage","Other"]; ' +
 'var INTEGRATIONS_CATALOG=[{id:"quickbooks",name:"QuickBooks",category:"Accounting",connected:false},{id:"salesforce",name:"Salesforce",category:"CRM",connected:false},{id:"netsuite",name:"NetSuite",category:"ERP",connected:false},{id:"xactimate",name:"Xactimate",category:"Estimating",connected:false},{id:"docusign",name:"DocuSign",category:"E-Signature",connected:false}]; ' +
  ' ' +
  'var PLAN_FEATURES={ ' +
  '  starter:{name:"Starter",features:["2–3 user seats","1 integration","Autonomous cadence & AI drafting","Accounts Receivable & aging reports","Email support"]}, ' +
  '  growth:{name:"Growth",features:["5–8 user seats","QuickBooks, Dash, Salesforce, NetSuite, and more","Everything in Starter","Invoiced MTD & Collected reporting by office","Priority support"]}, ' +
  '  enterprise:{name:"Enterprise",features:["Unlimited seats","All integrations","Everything in Growth","Multi-office & multi-entity support","Dedicated account manager"]} ' +
  '}; ' +
  ' ' +
  'var MOCK_TEAM=[]; ' +
  ' ' +
  'ready(function(){ var EMDASH=String.fromCharCode(8212); var PERM_ROWS=[ {label:"View and follow up on invoices in my office",employee:true,manager:true,admin:true}, {label:"Send follow-ups and account statements",employee:true,manager:true,admin:true}, {label:"Send demand letters and NOILs; view Bad Debt",employee:false,manager:true,admin:true}, {label:"Record payments",employee:false,manager:true,admin:true}, {label:"Edit last day on site",employee:false,manager:true,admin:true}, {label:"View invoices across every office",employee:false,manager:false,admin:true}, {label:"View Payment and Billing",employee:false,manager:true,admin:true}, {label:"Add, edit and remove team members",employee:false,manager:false,admin:true}, {label:"Send teammates a password reset",employee:false,manager:false,admin:true}, {label:"Edit my own contact frequency and guardrails",employee:true,manager:true,admin:true}, {label:"Switch my own automation on or off",employee:true,manager:true,admin:true}, {label:"Change the review setting; edit a teammate\'s cadence",employee:false,manager:false,admin:true}, {label:"Manage software integrations",employee:false,manager:false,admin:true}, {label:"Manage subscription and payment method",employee:false,manager:false,admin:true} ]; var FREQ_DEFAULT_DAYS=[true,false,true,false,true,false,true,false,false,true,false,false,false,false,true,false,false,false,false,true,false,false,false,false,true,false,false,false,false,true]; var state={ me:null, role:"employee", team:[], editingId:null, plan:"growth", freq:{ enabled:false, requireReview:true, days:[1,3,5,7,10,15,25], noilDay:40, demandDay:30, quietStart:"20:00", quietEnd:"08:00", maxPerWeek:2, timeZone:"America/Chicago", senderName:"", replyTo:"" } }; function role(){ return state.role; } function initials(name){ var parts=String(name||"").trim().split(" ").filter(Boolean); if(!parts.length){ return "?"; } if(parts.length===1){ return parts[0].slice(0,2).toUpperCase(); } return (parts[0].charAt(0)+parts[parts.length-1].charAt(0)).toUpperCase(); } function titleCase(v){ var t=String(v||"").replace(/[_-]+/g," ").trim(); if(!t){ return ""; } return t.charAt(0).toUpperCase()+t.slice(1); } var txRows=document.getElementById("billingTxRows"); ' +
  'fetch("/api/transactions",{credentials:"same-origin"}).then(function(r){return r.json();}).then(function(d){ var rows=(d&&d.ok&&d.transactions)||[]; if(!rows.length){ txRows.innerHTML="<tr><td colspan=\'4\' style=\'color:#8a8a8a;\'>No transactions yet.</td></tr>"; return; } rows.forEach(function(tx){ var tr=document.createElement("tr"); var amt="$"+Number(tx.amount||0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2}); var amtCell=tx.url?("<a href=\'"+tx.url+"\' target=\'_blank\' rel=\'noopener\'>"+amt+"</a>"):amt; tr.innerHTML="<td>"+(tx.dateLabel||"")+"</td><td>"+(tx.desc||"")+"</td><td>"+amtCell+"</td><td>"+(tx.status||"")+"</td>"; txRows.appendChild(tr); }); }).catch(function(){ txRows.innerHTML="<tr><td colspan=\'4\' style=\'color:#8a8a8a;\'>Unable to load transactions.</td></tr>"; }); ' +
  ' ' +
  '    function applyBillingRoleUI(r){ document.getElementById("manageSubBtn").style.display=(r==="admin")?"inline-block":"none"; ' +
  '    document.getElementById("billingAdminActions").style.display=(r==="admin")?"flex":"none"; ' +
  '    document.getElementById("billingManagerActions").style.display=(r!=="admin")?"block":"none"; ' +
  '  } ' +
  ' ' +
  '  function officeMap(){ var m=(state.me&&state.me.offices)||{}; if(!Object.keys(m).length){ m={arizona:"Arizona",dallas:"Dallas",houston:"Houston",hillcountry:"Hill Country"}; } return m; } ' +
  '  function officeLabel(k){ var m=officeMap(); return m[k]||(k?titleCase(k):EMDASH); } ' +
  '  function esc(v){ return String(v==null?"":v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); } ' +
  '  function teamMsg(t,ok){ var el=document.getElementById("teamMsg"); if(!el) return; if(!t){ el.style.display="none"; el.textContent=""; return; } el.style.display="block"; el.style.color=ok?"#1E5245":"#B3261E"; el.textContent=t; } ' +
  '  function populateFilterOptions(){ ' +
  '    var offices={}; ' +
  '    state.team.forEach(function(u){ if(u.office) offices[u.office]=1; (u.offices||[]).forEach(function(o){ offices[o]=1; }); }); ' +
  '    var officeSel=document.getElementById("filterOffice"); ' +
  '    var cur=officeSel.value; ' +
  '    officeSel.innerHTML="<option value=\\"\\">"+(claimsOps()?"All IES files":"All offices")+"</option>"+Object.keys(offices).sort(function(a,b){ return String(accessLabel(a)).localeCompare(String(accessLabel(b))); }).map(function(o){return "<option value=\\""+esc(o)+"\\">"+esc(accessLabel(o))+"</option>";}).join(""); ' +
  '    officeSel.value=cur; ' +
  '  } ' +
  '  function renderTeamTab(){ ' +
  '    var r=role(); ' +
  '    populateFilterOptions(); ' +
  '    var canEdit=(r==="admin"); ' +
  '    document.getElementById("teamCredHeader").style.display=canEdit?"table-cell":"none"; ' +
  '    document.getElementById("teamEditHeader").style.display=canEdit?"table-cell":"none"; ' +
  '    var sub=document.getElementById("teamSub"); ' +
  '    if(sub){ var b=state.me&&state.me.billing; var active=state.team.filter(function(u){return u.status!=="disabled";}).length; sub.textContent="Everyone at your company with a clAIms account."+(b&&b.seats&&b.seats.limit?(" "+active+" of "+b.seats.limit+" seats in use on the "+(b.planName||"current")+" plan."):""); } ' +
  '    var officeVal=document.getElementById("filterOffice").value; ' +
  '    var typeVal=document.getElementById("filterType").value; ' +
  '    var rows=state.team.filter(function(u){ ' +
  '      if(u.status==="disabled") return false; ' +
  '      if(officeVal&&u.office!==officeVal&&(u.offices||[]).indexOf(officeVal)===-1) return false; ' +
  '      if(typeVal&&u.role!==typeVal) return false; ' +
  '      return true; ' +
  '    }).sort(function(a,b){ ' +
  '      if(roleRank(a.role)!==roleRank(b.role)) return roleRank(a.role)-roleRank(b.role); ' +
  '      return a.name.localeCompare(b.name); ' +
  '    }); ' +
  '    var tbody=document.getElementById("teamRows"); ' +
  '    tbody.innerHTML=""; ' +
  '    if(!rows.length){ var er=document.createElement("tr"); er.innerHTML="<td colspan=\\"7\\" style=\\"color:#8a8a8a;\\">"+(state.team.length?"No teammates match those filters.":"No team members yet.")+"</td>"; tbody.appendChild(er); } ' +
  '    var lastRank=-1; ' +
  '    rows.forEach(function(u){ ' +
  '      if(roleRank(u.role)!==lastRank){ ' +
  '        lastRank=roleRank(u.role); ' +
  '        var divider=document.createElement("tr"); ' +
  '        var colCount=5+(canEdit?2:0); ' +
  '        divider.innerHTML="<td colspan=\\""+colCount+"\\" class=\\"section-divider\\">"+(ROLE_LABEL[u.role]||titleCase(u.role))+"s</td>"; ' +
  '        tbody.appendChild(divider); ' +
  '      } ' +
  '      var tr=document.createElement("tr"); ' +
  '      var isSelf=!!(state.me&&((state.me.id&&String(state.me.id)===String(u.id))||(state.me.email&&String(state.me.email).toLowerCase()===String(u.email||"").toLowerCase()))); ' +
  '      var credsCell=canEdit?("<td>"+(isSelf?"<span style=\\"color:#B7B2A4;font-size:12px;\\" title=\\"Use Change password above for your own account\\">Your account</span>":"<button class=\\"btn-outline btn-sm\\" data-reset=\\""+esc(u.id)+"\\">Send reset link</button>")+"</td>"):""; ' +
  '      var editCell=canEdit?("<td>"+(isSelf?"<span style=\\"color:#B7B2A4;font-size:12px;\\" title=\\"Edit your own details in the profile card above\\">Your account</span>":"<button class=\\"btn-outline btn-sm\\" data-edit=\\""+esc(u.id)+"\\">Edit</button>")+"</td>"):""; ' +
  '      var st=u.status||"active"; var stLabel=st==="active"?"Active":(st==="pending_approval"?"Pending approval":(st==="pending_verification"||st==="invited"?"Invited":titleCase(st))); ' +
  '      tr.innerHTML= ' +
  '        "<td><div class=\\"team-name-cell\\"><div class=\\"team-avatar\\">"+esc(initials(u.name))+"</div>"+esc(u.name)+(isSelf?" <span style=\\"color:#8A8578;font-size:11px;\\">(you)</span>":"")+"</div></td>"+ ' +
  '        "<td>"+esc(u.email)+"</td>"+ ' +
  '        "<td>"+esc((u.offices&&u.offices.length)?u.offices.map(accessLabel).join(", "):(u.office?accessLabel(u.office):(u.role==="admin"||claimsOps()?accessAllWord():EMDASH)))+"</td>"+ ' +
  '        "<td><span class=\\"role-pill "+esc(u.role)+"\\">"+esc(ROLE_LABEL[u.role]||titleCase(u.role))+"</span></td>"+ ' +
  '        "<td>"+esc(stLabel)+"</td>"+ ' +
  '        credsCell+editCell; ' +
  '      tbody.appendChild(tr); ' +
  '    }); ' +
  '    if(canEdit && !document.getElementById("addUserBtnWrap")){ ' +
  '      var wrap=document.createElement("div"); ' +
  '      wrap.id="addUserBtnWrap"; ' +
  '      wrap.style.marginTop="16px"; ' +
  '      wrap.innerHTML="<button class=\\"btn-dark btn-sm\\" id=\\"addUserBtn\\">+ Add user</button>"; ' +
  '      tbody.parentNode.parentNode.parentNode.appendChild(wrap); ' +
  '      document.getElementById("addUserBtn").addEventListener("click",function(){ openEditModal(null); }); ' +
  '    } ' +
  '    tbody.querySelectorAll("[data-edit]").forEach(function(btn){ ' +
  '      btn.addEventListener("click",function(){ openEditModal(btn.getAttribute("data-edit")); }); ' +
  '    }); ' +
  '    tbody.querySelectorAll("[data-reset]").forEach(function(btn){ ' +
  '      btn.addEventListener("click",function(){ ' +
  '        var u=state.team.filter(function(x){return String(x.id)===String(btn.getAttribute("data-reset"));})[0]; ' +
  '        if(!u||!u.email) return; ' +
  '        btn.disabled=true; btn.textContent="Sending…"; ' +
  '        fetch("/api/forgot-password",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:u.email})}).then(function(r){return r.json();}).then(function(d){ ' +
  '          if(d&&d.ok){ btn.textContent="Reset link sent"; teamMsg("A password reset link was emailed to "+u.email+".",true); } ' +
  '          else { btn.disabled=false; btn.textContent="Send reset link"; teamMsg((d&&d.error)||"Could not send the reset link.",false); } ' +
  '        }).catch(function(){ btn.disabled=false; btn.textContent="Send reset link"; teamMsg("Could not send the reset link.",false); }); ' +
  '      }); ' +
  '    }); ' +
  '    ["filterOffice","filterType"].forEach(function(id){ ' +
  '      var el=document.getElementById(id); ' +
  '      el.onchange=renderTeamTab; ' +
  '    }); ' +
  '  } ' +
  ' ' +
   'function renderIntegrationsSummary(){ ' +
 'if(!window.__integrationsLoaded){ window.__integrationsLoaded=true; loadIntegrations().then(function(){ renderIntegrationsSummary(); renderIntegrationsModalList(); }); } ' +
 'var grid=document.getElementById("integrationsSummaryGrid"); ' +
 'if(!grid) return; ' +
 'var connected=INTEGRATIONS_CATALOG.filter(function(i){return i.connected;}); ' +
 'grid.innerHTML=connected.length?connected.map(function(i){return "<div class=\\"acct-field\\"><label>"+i.name+"</label><div class=\\"acct-value\\">"+(i.lastSyncedAt?"Synced "+agoLabel(i.lastSyncedAt):"Connected")+"</div></div>"; }).join(""):"<div class=\\"acct-field\\"><label>None</label><div class=\\"acct-value\\">No integrations connected</div></div>"; ' +
 '} ' +
 'function integrationsMsg(t){ ' +
'var wrap=document.getElementById("integrationsModalList"); if(!wrap) return; ' +
'var m=document.getElementById("integrationsMsg"); ' +
'if(!m){ m=document.createElement("div"); m.id="integrationsMsg"; m.style.cssText="font-size:12px;color:#B4462F;margin-bottom:10px;"; wrap.parentNode.insertBefore(m,wrap); } ' +
'm.textContent=t||""; ' +
'} ' +
'function loadIntegrations(){ ' +
'return fetch("/api/integrations",{credentials:"same-origin",cache:"no-store"}) ' +
'.then(function(r){ return r.json(); }) ' +
'.then(function(d){ ' +
'if(!d||!d.ok) return; ' +
'var rows=d.integrations||[]; ' +
'INTEGRATIONS_CATALOG.forEach(function(i){ i.connected=false; i.dbId=null; i.lastSyncedAt=null; }); ' +
'rows.forEach(function(row){ ' +
'var nm=String(row.provider||""); var hit=null; ' +
'for(var k=0;k<INTEGRATIONS_CATALOG.length;k++){ if(INTEGRATIONS_CATALOG[k].name.toLowerCase()===nm.toLowerCase()){ hit=INTEGRATIONS_CATALOG[k]; break; } } ' +
'if(!hit){ hit={id:nm.toLowerCase(),name:nm,category:"Other",connected:false,dbId:null}; INTEGRATIONS_CATALOG.push(hit); } ' +
'hit.dbId=row.id; if(row.status==="connected") hit.connected=true; hit.lastSyncedAt=row.last_synced_at||null; ' +
'}); ' +
'}) ' +
'.catch(function(){}); ' +
'} ' +
'function renderIntegrationsModalList(){ ' +
'var wrap=document.getElementById("integrationsModalList"); ' +
'if(!wrap) return; ' +
'wrap.innerHTML=INTEGRATIONS_CATALOG.map(function(i,idx){ ' +
'var label=i.busy?"Working...":(i.connected?"Remove":"Add"); ' +
'var dis=i.busy?" disabled":""; ' +
'return "<div class=\\"acct-field\\" style=\\"display:flex;align-items:center;justify-content:space-between;gap:10px;\\"><div><div style=\\"font-weight:600;font-size:13.5px;\\">"+i.name+"</div><div style=\\"font-size:11.5px;color:#9C978A;margin-top:2px;\\">"+i.category+"</div>"+(i.connected?"<div style=\\"font-size:11.5px;color:#1F5346;margin-top:2px;\\">Last synced "+agoLabel(i.lastSyncedAt)+"</div>":"")+"</div><div style=\\"display:flex;gap:8px;flex-shrink:0;\\">"+(i.connected?"<button class=\\"btn-outline btn-sm\\""+(i.syncing?" disabled":"")+" onclick=\\"syncIntegrationNow("+idx+")\\">"+(i.syncing?"Syncing...":"Sync now")+"</button>":"")+"<button class=\\"btn-outline btn-sm\\""+dis+" onclick=\\"toggleIntegration("+idx+")\\">"+label+"</button></div></div>"; ' +
'}).join(""); ' +
'} ' +
'function toggleIntegration(idx){ ' +
'var it=INTEGRATIONS_CATALOG[idx]; if(!it||it.busy) return; ' +
'integrationsMsg(""); ' +
'it.busy=true; renderIntegrationsModalList(); ' +
'var url=it.connected?"/api/integrations/disconnect":"/api/integrations/connect"; ' +
'var payload=it.connected?{id:it.dbId}:{provider:it.name}; ' +
'fetch(url,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}) ' +
'.then(function(r){ return r.json().catch(function(){ return {ok:false}; }); }) ' +
'.then(function(d){ if(!d||!d.ok){ integrationsMsg((d&&d.error)||"Could not update that integration."); } return loadIntegrations(); }) ' +
'.catch(function(){ integrationsMsg("Network error. Please try again."); }) ' +
'.then(function(){ it.busy=false; renderIntegrationsModalList(); renderIntegrationsSummary(); }); ' +
'} ' +
'function openManageIntegrations(){ ' +
'document.getElementById("integrationsModalBackdrop").classList.add("open"); ' +
'renderIntegrationsModalList(); ' +
'loadIntegrations().then(function(){ renderIntegrationsModalList(); renderIntegrationsSummary(); }); ' +
'} ' +

'function agoLabel(ts){ if(!ts) return "never - waiting for the first data push"; var t=(typeof ts==="number")?ts:new Date(ts).getTime(); if(!t||isNaN(t)) return "just now"; var m=Math.max(0,Math.round((Date.now()-t)/60000)); if(m<1) return "just now"; if(m===1) return "1 minute ago"; if(m<60) return m+" minutes ago"; var h=Math.round(m/60); if(h===1) return "1 hour ago"; if(h<24) return h+" hours ago"; var d=Math.round(h/24); return d===1?"1 day ago":d+" days ago"; } ' +
'function syncIntegrationNow(idx){ ' +
'var it=INTEGRATIONS_CATALOG[idx]; if(!it||!it.connected||it.syncing||!it.dbId) return; ' +
'integrationsMsg(""); it.syncing=true; renderIntegrationsModalList(); ' +
'fetch("/api/integrations/sync",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:it.dbId})}) ' +
'.then(function(r){ return r.json().catch(function(){ return {ok:false}; }); }) ' +
'.then(function(d){ if(d&&d.ok){ it.lastSyncedAt=d.lastSyncedAt; } else { integrationsMsg((d&&d.error)||"Sync failed. Please try again."); } }) ' +
'.catch(function(){ integrationsMsg("Network error. Please try again."); }) ' +
'.then(function(){ it.syncing=false; renderIntegrationsModalList(); renderIntegrationsSummary(); }); ' +
'} ' +
'window.syncIntegrationNow=syncIntegrationNow; ' +
'function closeManageIntegrations(){ ' +
 'document.getElementById("integrationsModalBackdrop").classList.remove("open"); ' +
 '} ' +
 ' ' +
'  function renderDemandTemplateCard(){ ' +
  '    var card=document.getElementById("demandTemplateCard"); if(!card) return; ' +
  '    var me=state.me||{}; var feats=me.features||{}; if(!feats.claimsOps){ card.style.display="none"; return; } ' +
  '    card.style.display="block"; var r=role(); var canEdit=(r==="admin"||r==="manager"); ' +
  '    document.getElementById("demandTemplateRestricted").style.display=canEdit?"none":"block"; ' +
  '    var sub=document.getElementById("dtSubject"), body=document.getElementById("dtBody"); sub.disabled=!canEdit; body.disabled=!canEdit; ' +
  '    document.getElementById("dtSaveBtn").style.display=canEdit?"inline-block":"none"; document.getElementById("dtClearBtn").style.display=canEdit?"inline-block":"none"; ' +
  '    var t=me.demandTemplate||null; if(!sub.dataset.loaded){ sub.value=t?(t.subject||""):""; body.value=t?(t.body||""):""; sub.dataset.loaded="1"; } ' +
  '    document.getElementById("dtFields").textContent=(me.demandMergeFields||[]).map(function(k){ return "{{"+k+"}}"; }).join("  "); ' +
  '    document.getElementById("dtMeta").textContent=t?("Saved "+(t.updatedAt?new Date(t.updatedAt).toLocaleString():"")+(t.updatedBy?" by "+t.updatedBy:"")+"."):"No template saved - demand letters use the generic clAIms letter."; ' +
  '    var save=document.getElementById("dtSaveBtn"), clear=document.getElementById("dtClearBtn"), msg=document.getElementById("dtMsg"); ' +
  '    function post(payload,okText){ save.disabled=true; clear.disabled=true; msg.textContent="Saving\u2026"; fetch("/api/settings/demand-template",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}).then(function(x){return x.json();}).then(function(d){ save.disabled=false; clear.disabled=false; if(d&&d.ok){ me.demandTemplate=d.template||null; msg.style.color="#1F5346"; msg.textContent=okText; if(!d.template){ sub.value=""; body.value=""; } renderDemandTemplateCard(); } else { msg.style.color="#8A1C13"; msg.textContent=(d&&d.error)||"Could not save."; } }).catch(function(){ save.disabled=false; clear.disabled=false; msg.style.color="#8A1C13"; msg.textContent="Could not save."; }); } ' +
  '    if(!save.dataset.wired){ save.dataset.wired="1"; save.addEventListener("click",function(){ if(!body.value.trim()){ msg.style.color="#8A1C13"; msg.textContent="Paste the letter body first."; return; } post({subject:sub.value,body:body.value},"Template saved. Demand letters now use it."); }); ' +
  '      clear.addEventListener("click",function(){ post({clear:true},"Template removed. Demand letters use the generic letter again."); }); } ' +
  '  } ' +
  '  function renderSettingsTab(){ ' +
  '    renderDemandTemplateCard(); ' +
  '    var r=role(); ' +
  '    document.getElementById("integrationsCardOuter").style.display=(r==="admin")?"block":"none"; ' +
  '    document.getElementById("permissionsCard").style.display="block"; ' +
  '    if(true){ ' +
  '      var body=document.getElementById("permMatrixRows"); ' +
  '      body.innerHTML=""; ' +
  '      PERM_ROWS.forEach(function(row){ ' +
  '        var tr=document.createElement("tr"); ' +
  '        tr.innerHTML="<td>"+row.label+"</td>"+ ' +
  '          "<td class=\\""+(row.employee?"perm-yes":"perm-no")+"\\">"+(row.employee?"Yes":"No")+"</td>"+ ' +
  '          "<td class=\\""+(row.manager?"perm-yes":"perm-no")+"\\">"+(row.manager?"Yes":"No")+"</td>"+ ' +
  '          "<td class=\\""+(row.admin?"perm-yes":"perm-no")+"\\">"+(row.admin?"Yes":"No")+"</td>"; ' +
  '        body.appendChild(tr); ' +
  '      }); ' +
  '    } ' +
  '    document.getElementById("integrationsRestricted").style.display=(r==="admin")?"none":"none"; ' +
  '    document.getElementById("integrationsContent").style.display="block"; ' +
  '    var integActionsWrap=document.querySelector("#integrationsContent > div:last-child"); ' +
  '    if(integActionsWrap){ integActionsWrap.style.display=(r==="admin")?"block":"none"; } ' +
  '    document.getElementById("integrationsSub").textContent=(r==="admin")?"Software connected to your dashboard.":"Software connected to your dashboard. Ask your admin to make changes."; ' +
 'renderIntegrationsSummary(); ' +
  '  } ' +
  ' ' +
  '  function freqSet(id,fn){ var el=document.getElementById(id); if(el) fn(el); } ' +
  '  function renderFrequencyTab(){ ' +
  '    var r=role(); ' +
  '    var canEdit=true; var isAdminHere=(r==="admin"); var isEmployee=(r==="employee"); ' +
  '    ["noilCard","demandCard"].forEach(function(id){ var c=document.getElementById(id); if(c) c.style.display=isEmployee?"none":""; }); ' +
  '    var f=state.freq; ' +
  '    var grid=document.getElementById("freqDayGrid"); ' +
  '    grid.innerHTML=""; ' +
  '    for(var idx=0; idx<30; idx++){ ' +
  '      (function(idx){ ' +
  '        var day=idx+1; ' +
  '        var isOn=f.days.indexOf(day)!==-1; ' +
  '        var chip=document.createElement("div"); ' +
  '        chip.className="freq-day-chip"+(isOn?" on":"")+(canEdit?"":" readonly"); ' +
  '        chip.innerHTML="<span class=\\"freq-day-num\\">"+day+"</span>"+(isOn?"On":"Off"); ' +
  '        if(canEdit){ ' +
  '          chip.addEventListener("click",function(){ ' +
  '            var i=f.days.indexOf(day); ' +
  '            if(i===-1){ f.days.push(day); f.days.sort(function(a,b){return a-b;}); } else { f.days.splice(i,1); } ' +
  '            renderFrequencyTab(); ' +
  '          }); ' +
  '        } ' +
  '        grid.appendChild(chip); ' +
  '      })(idx); ' +
  '    } ' +
  '    freqSet("cadenceEnabled",function(el){ el.checked=!!f.enabled; }); ' +
  '    freqSet("requireReview",function(el){ el.checked=!!f.requireReview; }); ' +
  '    freqSet("noilEnabled",function(el){ el.checked=!!f.noilDay; }); ' +
  '    freqSet("noilDay",function(el){ el.value=f.noilDay||40; }); ' +
  '    freqSet("demandEnabled",function(el){ el.checked=!!f.demandDay; }); ' +
  '    freqSet("demandDay",function(el){ el.value=f.demandDay||30; }); ' +
  '    freqSet("quietStart",function(el){ el.value=f.quietStart||""; }); ' +
  '    freqSet("quietEnd",function(el){ el.value=f.quietEnd||""; }); ' +
  '    freqSet("maxPerWeek",function(el){ el.value=f.maxPerWeek||2; }); ' +
  '    freqSet("intervalDays",function(el){ el.value=f.intervalDays||7; }); ' +
  '    freqSet("timeZone",function(el){ el.value=f.timeZone||"America/Chicago"; if(el.value!==(f.timeZone||"America/Chicago")){ var o=document.createElement("option"); o.value=f.timeZone; o.textContent=f.timeZone; el.appendChild(o); el.value=f.timeZone; } }); ' +
  '    renderIdentity(); ' +
  '    ["noilEnabled","noilDay","demandEnabled","demandDay","quietStart","quietEnd","maxPerWeek","intervalDays","timeZone"].forEach(function(id){ ' +
  '      freqSet(id,function(el){ el.disabled=!canEdit; }); ' +
  '    }); ' +
  '    freqSet("cadenceEnabled",function(el){ el.disabled=false; }); freqSet("requireReview",function(el){ el.disabled=!isAdminHere; }); ' +
  '    /* The two switches save the moment they are flipped - no Save button needed. */ ' +
  '    [["cadenceEnabled","enabled"],["requireReview","requireReview"]].forEach(function(pair){ freqSet(pair[0],function(el){ if(el.dataset.autosave) return; el.dataset.autosave="1"; el.addEventListener("change",function(){ ' +
  '      var body={}; body[pair[1]]=el.checked; var note=document.getElementById("freqSwitchNote")||document.getElementById("freqSavedNote"); var err=document.getElementById("freqErrNote"); err.style.display="none"; el.disabled=true; ' +
  '      fetch("/api/cadence-settings",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}).then(function(r){return r.json();}).then(function(d){ ' +
  '        el.disabled=false; if(d&&d.ok&&d.settings){ applyFreq(d.settings); el.checked=(pair[1]==="enabled")?!!d.settings.enabled:(d.settings.require_review!==false); note.style.color="#1E5245"; note.textContent=(pair[1]==="enabled")?(el.checked?"\u2713 Saved - automation is on for the invoices you cover.":"\u2713 Saved - automation is off."):"\u2713 Saved"; note.style.display="block"; setTimeout(function(){ note.style.display="none"; },3000); } ' +
  '        else { el.checked=!el.checked; note.style.color="#B3261E"; note.textContent=(d&&d.error)||"Could not save that switch."; note.style.display="block"; } ' +
  '      }).catch(function(){ el.disabled=false; el.checked=!el.checked; note.style.color="#B3261E"; note.textContent="Could not save that switch."; note.style.display="block"; }); ' +
  '    }); }); }); ' +
  '    document.getElementById("freqActions").style.display=canEdit?"flex":"none"; ' +
  '    document.getElementById("freqReadonlyNote").style.display=isAdminHere?"none":"block"; ' +
  '    var saveBtn=document.getElementById("freqSaveBtn"); ' +
  '    if(canEdit && !saveBtn.dataset.wired){ ' +
  '      saveBtn.addEventListener("click",function(){ ' +
  '        var payload={ ' +
  '          contactDays:f.days.slice(), ' +
  '          noilDay:(!isEmployee&&document.getElementById("noilEnabled").checked)?(parseInt(document.getElementById("noilDay").value,10)||40):null, ' +
  '          demandLetterDay:(!isEmployee&&document.getElementById("demandEnabled").checked)?(parseInt(document.getElementById("demandDay").value,10)||30):null, ' +
  '          quietStart:document.getElementById("quietStart").value||null, ' +
  '          quietEnd:document.getElementById("quietEnd").value||null, ' +
  '          maxPerWeek:parseInt(document.getElementById("maxPerWeek").value,10)||2, ' +
  '          intervalDays:Math.min(365,Math.max(1,parseInt(document.getElementById("intervalDays").value,10)||7)), ' +
  '          timeZone:document.getElementById("timeZone").value, ' +
  '          senderName:document.getElementById("senderName").value, ' +
  '          senderTitle:document.getElementById("senderTitle").value, ' +
  '          senderPhone:document.getElementById("senderPhone").value, ' +
  '          replyTo:document.getElementById("replyTo").value ' +
  '        }; ' +
  '        payload.enabled=document.getElementById("cadenceEnabled").checked; if(isAdminHere){ payload.requireReview=document.getElementById("requireReview").checked; } ' +
  '        var note=document.getElementById("freqSavedNote"); var err=document.getElementById("freqErrNote"); ' +
  '        note.style.display="none"; err.style.display="none"; ' +
  '        saveBtn.disabled=true; saveBtn.textContent="Saving…"; ' +
  '        fetch("/api/cadence-settings",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}).then(function(r){return r.json();}).then(function(d){ ' +
  '          saveBtn.disabled=false; saveBtn.textContent="Save changes"; ' +
  '          if(d&&d.ok&&d.settings){ applyFreq(d.settings); renderFrequencyTab(); note.style.display="block"; setTimeout(function(){ note.style.display="none"; },2200); } ' +
  '          else { err.textContent=(d&&d.error)||"Could not save these settings."; err.style.display="block"; } ' +
  '        }).catch(function(){ saveBtn.disabled=false; saveBtn.textContent="Save changes"; err.textContent="Could not save these settings."; err.style.display="block"; }); ' +
  '      }); ' +
  '      saveBtn.dataset.wired="1"; ' +
  '    } ' +
  '  } ' +
  '  function identityPreviewText(){ ' +
  '    var me=state.me||{}; function v(id){ var el=document.getElementById(id); return el?String(el.value||"").trim():""; } ' +
  '    var name=v("senderName")||me.fullName||(me.email?String(me.email).split("@")[0]:"Accounts Receivable"); ' +
  '    var lines=[name]; var t=v("senderTitle"); if(t) lines.push(t); ' +
  '    var co=String(me.companyName||"").trim(); if(co && co.toLowerCase()!==name.toLowerCase()) lines.push(co); ' +
  '    var c=[]; var ph=v("senderPhone"); if(ph) c.push(ph); var em=v("replyTo")||me.email||""; if(em) c.push(em); if(c.length) lines.push(c.join("  |  ")); ' +
  '    return "Thank you,\\n\\n"+lines.join("\\n"); ' +
  '  } ' +
  '  function identityPreviewHtml(){ ' +
  '    var f=state.freq||{}; var lines=identityPreviewText().split("\\n"); var body="<div>"+esc(lines[0])+"</div><div>&nbsp;</div>"; ' +
  '    if(f.signatureImage && f.signatureToken){ var w=f.sigW>0?Math.min(520,Math.round(f.sigW/2)):520; if(w<120) w=Math.min(520,Math.max(120,f.sigW||120)); var h=(f.sigW>0&&f.sigH>0)?Math.round(f.sigH*w/f.sigW):null; ' +
  '      return body+"<img src=\\"/sig/"+esc(f.signatureToken)+".png?v="+esc(String(f.sigVersion||""))+"\\" alt=\\"My signature\\" width=\\""+w+"\\""+(h?" height=\\""+h+"\\"":"")+" style=\\"display:block;border:0;max-width:100%;height:auto;\\">"; } ' +
  '    var rest=lines.slice(2); if(!rest.length) return body; ' +
  '    return body+"<div><strong>"+esc(rest[0])+"</strong>"+rest.slice(1).map(function(l){ return "<br><span style=\\"color:#615D53;\\">"+esc(l)+"</span>"; }).join("")+"</div>"; ' +
  '  } ' +
  '  function updateIdentityPreview(){ var el=document.getElementById("identityPreview"); if(el) el.innerHTML=identityPreviewHtml(); var rm=document.getElementById("sigImageRemoveBtn"); if(rm) rm.style.display=(state.freq&&state.freq.signatureImage)?"inline-flex":"none"; } ' +
  // Tidy the uploaded picture before it goes anywhere: flatten onto white,
  // snap near-white pixels to white (screenshot noise, JPEG haze), trim the
  // empty margins, and scale to at most 1040px wide (shown at half size, so
  // it stays sharp on retina screens). Returns a PNG blob with its size.
  '  function cleanSignatureImage(file){ ' +
  '    return new Promise(function(resolve,reject){ ' +
  '      var url=URL.createObjectURL(file); var img=new Image(); ' +
  '      img.onload=function(){ ' +
  '        try{ ' +
  '          var W=img.naturalWidth, H=img.naturalHeight; if(!W||!H) throw new Error("bad"); ' +
  '          var c=document.createElement("canvas"); c.width=W; c.height=H; var x=c.getContext("2d"); x.fillStyle="#fff"; x.fillRect(0,0,W,H); x.drawImage(img,0,0); ' +
  '          var d=x.getImageData(0,0,W,H); var p=d.data; var minX=W,minY=H,maxX=-1,maxY=-1; ' +
  '          for(var y=0;y<H;y++){ for(var i=0;i<W;i++){ var o=(y*W+i)*4; var r=p[o],g=p[o+1],b=p[o+2]; if(r>238&&g>238&&b>238){ p[o]=255;p[o+1]=255;p[o+2]=255; } else { if(i<minX)minX=i; if(i>maxX)maxX=i; if(y<minY)minY=y; if(y>maxY)maxY=y; } p[o+3]=255; } } ' +
  '          if(maxX<0){ throw new Error("blank"); } ' +
  '          x.putImageData(d,0,0); ' +
  '          var pad=Math.round(Math.max(6,Math.min(W,H)*0.02)); var sx=Math.max(0,minX-pad), sy=Math.max(0,minY-pad), sw=Math.min(W,maxX+pad+1)-sx, sh=Math.min(H,maxY+pad+1)-sy; ' +
  '          var tw=Math.min(sw,1040); var th=Math.round(sh*tw/sw); ' +
  '          var out=document.createElement("canvas"); out.width=tw; out.height=th; var ox=out.getContext("2d"); ox.imageSmoothingEnabled=true; ox.imageSmoothingQuality="high"; ox.fillStyle="#fff"; ox.fillRect(0,0,tw,th); ox.drawImage(c,sx,sy,sw,sh,0,0,tw,th); ' +
  '          out.toBlob(function(blob){ URL.revokeObjectURL(url); if(!blob) reject(new Error("encode")); else resolve({blob:blob,width:tw,height:th}); },"image/png"); ' +
  '        }catch(e){ URL.revokeObjectURL(url); reject(e); } ' +
  '      }; ' +
  '      img.onerror=function(){ URL.revokeObjectURL(url); reject(new Error("load")); }; ' +
  '      img.src=url; ' +
  '    }); ' +
  '  } ' +
  '  function wireSignatureImage(){ ' +
  '    var up=document.getElementById("sigImageUploadBtn"), rm=document.getElementById("sigImageRemoveBtn"), fileEl=document.getElementById("sigImageFile"), note=document.getElementById("sigImageNote"); ' +
  '    if(!up||up.dataset.wired) return; up.dataset.wired="1"; ' +
  '    function say(msg,bad){ note.style.color=bad?"#B3261E":"#1E5245"; note.textContent=msg; note.style.display="block"; } ' +
  '    up.addEventListener("click",function(){ ' +
  '      var f=fileEl&&fileEl.files&&fileEl.files[0]; if(!f){ say("Choose a PNG or JPEG of your signature first.",true); return; } ' +
  '      if(f.size>12*1024*1024){ say("That image is too large - keep it under 12 MB.",true); return; } ' +
  '      up.disabled=true; up.textContent="Cleaning up\u2026"; ' +
  '      cleanSignatureImage(f).then(function(r){ ' +
  '        up.textContent="Uploading\u2026"; var fd=new FormData(); fd.append("file",r.blob,"signature.png"); fd.append("width",String(r.width)); fd.append("height",String(r.height)); ' +
  '        return fetch("/api/signature-image",{method:"POST",credentials:"same-origin",body:fd}).then(function(x){return x.json();}); ' +
  '      }).then(function(d){ ' +
  '        up.disabled=false; up.textContent="Upload my signature"; ' +
  '        if(d&&d.ok&&d.settings){ applyFreq(d.settings); state.freq.sigVersion=Date.now(); fileEl.value=""; updateIdentityPreview(); say("\u2713 Your signature image is on every email you send from now on."); } ' +
  '        else say((d&&d.error)||"Could not upload that image.",true); ' +
  '      }).catch(function(e){ up.disabled=false; up.textContent="Upload my signature"; say(String(e&&e.message)==="blank"?"That image looks blank - try a screenshot that shows your signature.":"Could not read that image. Try a PNG or JPEG screenshot of your signature.",true); }); ' +
  '    }); ' +
  '    rm.addEventListener("click",function(){ ' +
  '      rm.disabled=true; ' +
  '      fetch("/api/signature-image",{method:"DELETE",credentials:"same-origin"}).then(function(x){return x.json();}).then(function(d){ rm.disabled=false; if(d&&d.ok){ applyFreq(d.settings||{}); updateIdentityPreview(); say("Image removed - emails sign with the typed lines above again."); } else say((d&&d.error)||"Could not remove the image.",true); }).catch(function(){ rm.disabled=false; say("Could not remove the image.",true); }); ' +
  '    }); ' +
  '  } ' +
  '  function renderIdentity(){ ' +
  '    wireSignatureImage(); ' +
  '    var f=state.freq||{}; ' +
  '    freqSet("senderName",function(el){ el.value=f.senderName||""; el.disabled=false; }); ' +
  '    freqSet("senderTitle",function(el){ el.value=f.senderTitle||""; el.disabled=false; }); ' +
  '    freqSet("senderPhone",function(el){ el.value=f.senderPhone||""; el.disabled=false; }); ' +
  '    freqSet("replyTo",function(el){ el.value=f.replyTo||""; el.disabled=false; }); ' +
  '    ["senderName","senderTitle","senderPhone","replyTo"].forEach(function(id){ freqSet(id,function(el){ if(!el.dataset.wired){ el.addEventListener("input",updateIdentityPreview); el.dataset.wired="1"; } }); }); ' +
  '    updateIdentityPreview(); ' +
  '    var btn=document.getElementById("identitySaveBtn"); ' +
  '    if(btn && !btn.dataset.wired){ ' +
  '      btn.addEventListener("click",function(){ ' +
  '        var note=document.getElementById("identitySavedNote"); var err=document.getElementById("identityErrNote"); ' +
  '        note.style.display="none"; err.style.display="none"; ' +
  '        var rt=String(document.getElementById("replyTo").value||"").trim(); ' +
  '        if(rt && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(rt)){ err.textContent="Enter a valid email address for replies, or leave it blank to use your own."; err.style.display="block"; return; } ' +
  '        var payload={ senderName:document.getElementById("senderName").value, senderTitle:document.getElementById("senderTitle").value, senderPhone:document.getElementById("senderPhone").value, replyTo:rt }; ' +
  '        btn.disabled=true; btn.textContent="Saving…"; ' +
  '        fetch("/api/cadence-settings",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}).then(function(r){return r.json();}).then(function(d){ ' +
  '          btn.disabled=false; btn.textContent="Save my identity"; ' +
  '          if(d&&d.ok&&d.settings){ applyFreq(d.settings); renderIdentity(); if(d.warning){ err.textContent=d.warning; err.style.display="block"; } else { note.style.display="block"; setTimeout(function(){ note.style.display="none"; },3000); } } ' +
  '          else { err.textContent=(d&&d.error)||"Could not save your identity."; err.style.display="block"; } ' +
  '        }).catch(function(){ btn.disabled=false; btn.textContent="Save my identity"; err.textContent="Could not save your identity."; err.style.display="block"; }); ' +
  '      }); ' +
  '      btn.dataset.wired="1"; ' +
  '    } ' +
  '  } ' +
  '  function applyFreq(row){ ' +
  '    row=row||{}; ' +
  '    state.freq={ ' +
  '      enabled:!!row.enabled, requireReview:row.require_review!==false, ' +
  '      days:(Array.isArray(row.contact_days)?row.contact_days:[1,3,5,7,10,15,25]).map(function(d){return parseInt(d,10);}).filter(function(d){return d>=1&&d<=30;}), ' +
  '      noilDay:row.noil_day||null, demandDay:row.demand_letter_day||null, ' +
  '      quietStart:row.quiet_start||"", quietEnd:row.quiet_end||"", maxPerWeek:row.max_per_week||2, intervalDays:row.interval_days||7, ' +
  '      timeZone:row.time_zone||"America/Chicago", senderName:row.sender_name||"", senderTitle:row.sender_title||"", senderPhone:row.sender_phone||"", replyTo:row.reply_to||"", ' +
  '      signatureImage:!!row.signature_image_path, signatureToken:row.signature_token||"", sigW:Number(row.signature_image_w||0), sigH:Number(row.signature_image_h||0), sigVersion:(state.freq&&state.freq.sigVersion)||"" ' +
  '    }; ' +
  '  } ' +
  '  function loadFreq(){ ' +
  '    return fetch("/api/cadence-settings",{credentials:"same-origin"}).then(function(r){return r.json();}).then(function(d){ if(d&&d.ok) applyFreq(d.settings||{}); }).catch(function(){}); ' +
  '  } ' +
  ' ' +
  '  function wireTabs(){ ' +
  '    var tabs=document.querySelectorAll(".acct-tab"); ' +
  '    tabs.forEach(function(tab){ ' +
  '      tab.addEventListener("click",function(){ ' +
  '        tabs.forEach(function(t){ t.classList.remove("active"); }); ' +
  '        tab.classList.add("active"); ' +
  '        document.querySelectorAll(".acct-panel").forEach(function(p){ p.classList.remove("active"); }); ' +
  '        document.getElementById("panel-"+tab.getAttribute("data-tab")).classList.add("active"); ' +
  '      }); ' +
  '    }); ' +
  '  } ' +
  ' ' +
  '  function modalMsg(t){ var el=document.getElementById("editModalMsg"); if(!el) return; el.style.display=t?"block":"none"; el.textContent=t||""; } ' +
  '  function claimsOps(){ return !!(state.me&&state.me.features&&state.me.features.claimsOps); } ' +
  '  function deptMap(){ return (state.me&&(state.me.allDepartments||state.me.departments))||{}; } ' +
  '  function deptListHTML(selected){ var all=deptMap(); var keys=Object.keys(all); var isAll=!selected||!selected.length; ' +
  '    return "<label class=\\"all\\"><input type=\\"checkbox\\" data-all=\\"1\\" "+(isAll?"checked":"")+"> All businesses</label>"+keys.map(function(k){ return "<label><input type=\\"checkbox\\" value=\\""+esc(k)+"\\" "+(!isAll&&selected.indexOf(k)!==-1?"checked":"")+"> "+esc(all[k])+"</label>"; }).join(""); } ' +
  '  function deptListRead(){ var box=document.getElementById("editModalDepts"); if(!box) return null; var all=box.querySelector("input[data-all]"); if(all&&all.checked) return null; var keys=[].slice.call(box.querySelectorAll("input[value]:checked")).map(function(i){return i.value;}); return keys.length?keys:null; } ' +
  '  function wireDeptList(){ wireCheckList(document.getElementById("editModalDepts")); wireCheckList(document.getElementById("editModalCities")); } ' +
  // Revolve pack: access is by IES company file, named exactly as on the
  // Integrations tab (the key is the file's office slug underneath).
  '  function fileMap(){ var m={}; ((state.me&&state.me.files)||[]).forEach(function(f){ if(!f||!f.key) return; m[f.key]=m[f.key]?m[f.key]+" / "+f.name:f.name; }); return m; } ' +
  '  function accessLabel(k){ var om=officeMap(); if(claimsOps()){ var fm=fileMap(); return fm[k]||om[k]||k; } return om[k]||k; } ' +
  '  function accessAllWord(){ return claimsOps()?"All IES files":"All cities"; } ' +
  '  function cityListHTML(selected){ var om=officeMap(); var fm=claimsOps()?fileMap():null; var keys=Object.keys(om).filter(function(k){ return !fm||fm[k]||(selected&&selected.indexOf(k)!==-1); }).sort(function(a,b){ return String(accessLabel(a)).localeCompare(String(accessLabel(b))); }); var isAll=!selected||!selected.length; ' +
  '    return "<label class=\\"all\\"><input type=\\"checkbox\\" data-all=\\"1\\" "+(isAll?"checked":"")+"> "+accessAllWord()+"</label>"+keys.map(function(k){ return "<label><input type=\\"checkbox\\" value=\\""+esc(k)+"\\" "+(!isAll&&selected.indexOf(k)!==-1?"checked":"")+"> "+esc(accessLabel(k))+"</label>"; }).join(""); } ' +
  '  function cityListRead(){ var box=document.getElementById("editModalCities"); if(!box) return null; var all=box.querySelector("input[data-all]"); if(all&&all.checked) return null; var keys=[].slice.call(box.querySelectorAll("input[value]:checked")).map(function(i){return i.value;}); return keys.length?keys:null; } ' +
  '  function wireCheckList(box){ if(!box) return; box.addEventListener("change",function(e){ var all=box.querySelector("input[data-all]"); if(e.target===all){ if(all.checked) box.querySelectorAll("input[value]").forEach(function(i){i.checked=false;}); else if(!box.querySelector("input[value]:checked")) all.checked=true; } else { if(all) all.checked=!box.querySelector("input[value]:checked"); } }); } ' +
  '  function syncDeptRow(){ var role=document.getElementById("editModalRole").value; var row=document.getElementById("editModalDeptRow"); if(row) row.style.display="none"; var crow=document.getElementById("editModalCityRow"); if(crow){ crow.style.display=(claimsOps()&&role!=="admin")?"block":"none"; var lab=crow.querySelector("label"); if(lab) lab.textContent=claimsOps()?"IES file access":"City access"; var hint=crow.querySelector(".acct-card-sub"); if(hint) hint.textContent=claimsOps()?"Leave \\"All IES files\\" on for someone who works every file, or tick only the IES files this person works. Everything they see - invoices, accounts, credits, reports and their automated cadence - is limited to those files.":"Leave \\"All cities\\" on, or tick each city this person works."; } var orow=document.getElementById("editModalOfficeRow"); if(orow) orow.style.display=claimsOps()?"none":"block"; } ' +
  '  function openEditModal(id){ ' +
  '    state.editingId=id; ' +
  '    var backdrop=document.getElementById("editModalBackdrop"); ' +
  '    var isNew=(id===null); ' +
  '    var user=isNew?{name:"",email:"",office:"",role:"employee"}:state.team.filter(function(u){return String(u.id)===String(id);})[0]; ' +
  '    if(!user) return; ' +
  '    modalMsg(""); ' +
  '    document.getElementById("editModalTitle").textContent=isNew?"Add team member":"Edit team member"; ' +
  '    document.getElementById("editModalName").value=isNew?"":user.name; ' +
  '    document.getElementById("editModalName").disabled=!isNew; ' +
  '    document.getElementById("editModalName").placeholder=isNew?"Full name":""; ' +
  '    document.getElementById("editModalEmail").value=isNew?"":user.email; ' +
  '    document.getElementById("editModalEmail").disabled=!isNew; ' +
  '    document.getElementById("editModalEmail").placeholder=isNew?"name@company.com":""; ' +
  '    var offSel=document.getElementById("editModalOffice"); var om=officeMap(); ' +
  '    offSel.innerHTML=(claimsOps()?"<option value=\\"\\">All cities</option>":"")+Object.keys(om).map(function(k){ return "<option value=\\""+esc(k)+"\\">"+esc(om[k])+"</option>"; }).join(""); ' +
  '    offSel.value=user.office&&om[user.office]?user.office:(claimsOps()?"":Object.keys(om)[0]); ' +
  '    document.getElementById("editModalRole").value=(user.role==="manager"||user.role==="admin")?user.role:"employee"; ' +
  '    var deptBox=document.getElementById("editModalDepts"); if(deptBox){ deptBox.innerHTML=deptListHTML(isNew?null:(user.departments||null)); } ' +
  '    var cityBox=document.getElementById("editModalCities"); if(cityBox){ cityBox.innerHTML=cityListHTML(isNew?null:(user.offices||(user.office?[user.office]:null))); } syncDeptRow(); ' +
  '    document.getElementById("editModalNote").textContent=isNew?"They will get an email with a link to set their password.":""; ' +
  '    document.getElementById("editModalRemove").style.display=isNew?"none":"inline-block"; ' +
  '    document.getElementById("editModalSave").textContent=isNew?"Send invite":"Save changes"; ' +
  '    backdrop.classList.add("open"); ' +
  '  } ' +
  '  function closeEditModal(){ document.getElementById("editModalBackdrop").classList.remove("open"); } ' +
  '  function postJson(url,body){ return fetch(url,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}).then(function(r){return r.json();}); } ' +
  '  function wireEditModal(){ ' +
  '    wireDeptList(); document.getElementById("editModalRole").addEventListener("change",syncDeptRow); ' +
  '    document.getElementById("editModalCancel").addEventListener("click",closeEditModal); ' +
  '    document.getElementById("editModalBackdrop").addEventListener("click",function(e){ if(e.target===e.currentTarget) closeEditModal(); }); ' +
  '    document.getElementById("editModalSave").addEventListener("click",function(){ ' +
  '      var saveBtn=document.getElementById("editModalSave"); ' +
  '      var name=document.getElementById("editModalName").value.trim(); ' +
  '      var office=document.getElementById("editModalOffice").value; ' +
  '      var newRole=document.getElementById("editModalRole").value; ' +
  '      var email=document.getElementById("editModalEmail").value.trim().toLowerCase(); ' +
  '      if(state.editingId===null){ ' +
  '        if(!name){ modalMsg("Enter their full name."); return; } ' +
  '        if(!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)){ modalMsg("Enter a valid email address."); return; } ' +
  '        saveBtn.disabled=true; ' +
  '        var cities=claimsOps()?cityListRead():null; ' +
  '        postJson("/api/team/invite",{email:email,fullName:name,role:newRole,office:claimsOps()?(cities?cities[0]:""):office,offices:claimsOps()?cities:undefined,departments:null}).then(function(d){ ' +
  '          saveBtn.disabled=false; ' +
  '          if(!d||!d.ok){ modalMsg((d&&d.error)||"Could not send the invite."); return; } ' +
  '          closeEditModal(); teamMsg("Invite sent to "+email+".",true); ' +
  '          return refreshTeam(); ' +
  '        }).catch(function(){ saveBtn.disabled=false; modalMsg("Could not send the invite."); }); ' +
  '      }else{ ' +
  '        saveBtn.disabled=true; ' +
  '        var cities2=claimsOps()?cityListRead():null; ' +
  '        postJson("/api/team/update",{id:state.editingId,role:newRole,office:claimsOps()?(cities2?cities2[0]:""):office,offices:claimsOps()?cities2:undefined,departments:claimsOps()?null:undefined}).then(function(d){ ' +
  '          saveBtn.disabled=false; ' +
  '          if(!d||!d.ok){ modalMsg((d&&d.error)||"Could not save those changes."); return; } ' +
  '          closeEditModal(); teamMsg("Changes saved.",true); ' +
  '          return refreshTeam(); ' +
  '        }).catch(function(){ saveBtn.disabled=false; modalMsg("Could not save those changes."); }); ' +
  '      } ' +
  '    }); ' +
  '    document.getElementById("editModalRemove").addEventListener("click",function(){ ' +
  '      var u=state.team.filter(function(x){return String(x.id)===String(state.editingId);})[0]; ' +
  '      if(!u) return; ' +
  '      if(!confirm("Remove "+(u.name||u.email)+" from the team? They will lose access immediately.")) return; ' +
  '      postJson("/api/team/remove",{id:state.editingId}).then(function(d){ ' +
  '        if(!d||!d.ok){ modalMsg((d&&d.error)||"Could not remove that teammate."); return; } ' +
  '        closeEditModal(); teamMsg((u.name||u.email)+" was removed.",true); ' +
  '        return refreshTeam(); ' +
  '      }).catch(function(){ modalMsg("Could not remove that teammate."); }); ' +
  '    }); ' +
  '  } ' +
  '  function refreshTeam(){ ' +
  '    return fetch("/api/me",{credentials:"same-origin"}).then(function(r){return r.json();}).then(function(d){ if(d&&d.ok){ state.me=d; } }).catch(function(){}).then(loadTeam).then(function(){ renderTeamTab(); }); ' +
  '  } ' +
  'function renderAccountTab(){ var me=state.me||{}; function setTxt(id,val){ var el=document.getElementById(id); if(el){ el.textContent=val; } } setTxt("acctFullName", me.fullName||(me.email?titleCase(me.email.split("@")[0]):EMDASH)); setTxt("acctEmail", me.email||EMDASH); setTxt("acctCompany", me.companyName||EMDASH); setTxt("acctRoleValue", ROLE_LABEL[state.role]||EMDASH); var joined=document.getElementById("acctJoined"); if(joined){ var jd=me.createdAt?new Date(me.createdAt):null; joined.textContent=(jd&&!isNaN(jd.getTime()))?jd.toLocaleDateString(undefined,{year:"numeric",month:"long",day:"numeric"}):EMDASH; } } function renderBillingTab(){ var r=role(); var allowed=(r==="admin"||r==="manager"); var restricted=document.getElementById("billingRestricted"); if(restricted){ restricted.style.display=allowed?"none":"block"; } var content=document.getElementById("billingContent"); if(content){ content.style.display=allowed?"block":"none"; } if(!allowed){ return; } var me=state.me||{}; var planKey=me.selectedPlan||me.recommendedPlan||state.plan; var plan=PLAN_FEATURES[planKey]||PLAN_FEATURES.growth; var nameEl=document.getElementById("billingPlanName"); if(nameEl){ nameEl.textContent=plan?plan.name:EMDASH; } var list=document.getElementById("planFeatureList"); if(list&&plan){ list.innerHTML=plan.features.map(function(f){ return "<li>"+f+"</li>"; }).join(""); } var addr=document.getElementById("billingAddress"); if(addr){ addr.textContent=me.companyName||EMDASH; } applyBillingRoleUI(r); } function toggleChangePasswordForm(){ var f=document.getElementById("changePasswordForm"); if(!f){ return; } f.style.display=(!f.style.display||f.style.display==="none")?"block":"none"; } function openUpdatePaymentMethod(){ var b=document.getElementById("updatePaymentBtn"); var m=document.getElementById("billingPortalMsg"); if(b){ b.disabled=true; b.textContent="Opening Stripe…"; } if(m){ m.style.display="none"; } fetch("/api/billing-portal",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:"{}"}).then(function(r){return r.json();}).then(function(d){ if(d&&d.ok&&d.url){ window.location.href=d.url; return; } if(b){ b.disabled=false; b.textContent="Update payment method"; } if(m){ m.textContent=(d&&d.error)||"Could not open the billing portal."; m.style.display="block"; } }).catch(function(){ if(b){ b.disabled=false; b.textContent="Update payment method"; } if(m){ m.textContent="Could not open the billing portal."; m.style.display="block"; } }); } function wireChangePassword(){ var btn=document.getElementById("cpSaveBtn"); if(!btn||btn.dataset.wired){ return; } btn.addEventListener("click",function(){ var msg=document.getElementById("cpMsg"); function show(t,ok){ if(msg){ msg.style.display="block"; msg.style.color=ok?"#2E7D32":"#B3261E"; msg.textContent=t; } } var cur=document.getElementById("cpCurrent").value; var nw=document.getElementById("cpNew").value; var cf=document.getElementById("cpConfirm").value; if(!cur||!nw){ show("Please fill in every field.",false); return; } if(nw!==cf){ show("New passwords do not match.",false); return; } btn.disabled=true; fetch("/api/change-password",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({currentPassword:cur,newPassword:nw})}).then(function(r){return r.json();}).then(function(d){ btn.disabled=false; if(d&&d.ok){ show("Password updated.",true); document.getElementById("cpCurrent").value=""; document.getElementById("cpNew").value=""; document.getElementById("cpConfirm").value=""; } else { show((d&&d.error)||"Could not update password.",false); } }).catch(function(){ btn.disabled=false; show("Could not update password.",false); }); }); btn.dataset.wired="1"; } function loadTeam(){ return fetch("/api/team",{credentials:"same-origin"}).then(function(r){return r.json();}).then(function(d){ if(d&&d.ok&&Array.isArray(d.team)){ state.team=d.team.map(function(u){ return { id:u.id, name:u.full_name||titleCase(String(u.email||"teammate").split("@")[0]), email:u.email||"", office:u.office||"", role:u.role||"employee", status:u.status||"active", departments:Array.isArray(u.departments)?u.departments:null, offices:Array.isArray(u.offices)?u.offices:null }; }); } else if(d&&d.error){ teamMsg(d.error,false); } }).catch(function(){ teamMsg("Unable to load your team right now.",false); }); } window.toggleChangePasswordForm=toggleChangePasswordForm; window.openUpdatePaymentMethod=openUpdatePaymentMethod; window.openManageIntegrations=openManageIntegrations; window.closeManageIntegrations=closeManageIntegrations; window.toggleIntegration=toggleIntegration; wireTabs(); wireEditModal(); wireChangePassword(); var lo=document.getElementById("acctLogoutBtn"); if(lo){ lo.addEventListener("click",function(){ lo.disabled=true; fetch("/api/logout",{method:"POST",credentials:"same-origin"}).then(function(){ window.location.href="/"; }).catch(function(){ window.location.href="/"; }); }); } function mbRender(d){var s=document.getElementById("mailboxStatus");var a=document.getElementById("mailboxActions");var n=document.getElementById("mailboxNote");if(!s||!a)return;var avail=(d&&d.available)||{};var mb=d&&d.mailbox;a.innerHTML="";n.textContent=""; if(mb&&mb.status==="connected"){s.textContent="Connected as "+mb.email+". Your emails send from this address.";s.style.color="";var db=document.createElement("button");db.className="btn-outline btn-sm";db.textContent="Disconnect";db.onclick=mbDisconnect;a.appendChild(db); if(mb.canRead){n.textContent="A copy of everything you send is saved in your own Sent folder, and customer replies to your follow-ups are read automatically (every 2 minutes) and logged on the invoice.";} else {var rb=document.createElement("button");rb.className="btn-dark btn-sm";rb.textContent="Reconnect to capture replies";rb.onclick=function(){mbConnect(mb.provider);};a.appendChild(rb);n.textContent="A copy of everything you send is saved in your own Sent folder. Reconnect once to let clAIms read customer replies to your follow-ups, so Response Summary and Last Contact update on their own.";} return;} var ownOnly=!!(state.me&&state.me.requireOwnSender); if(mb){s.textContent=mb.email+" needs to be reconnected."+(ownOnly?" Until then nothing sends from you, and your automated follow-ups are on hold.":"");s.style.color="#8A1C13";}else{s.textContent=ownOnly?"Not connected. Your company sends every email from its own people, so follow-ups (manual and automated) wait until you connect your email.":"Not connected. Emails send from the clAIms address with your name on them.";s.style.color=ownOnly?"#8A1C13":"";} if(avail.google){var g=document.createElement("button");g.className="btn-dark btn-sm";g.textContent="Connect Google";g.onclick=function(){mbConnect("google");};a.appendChild(g);} if(avail.microsoft){var m=document.createElement("button");m.className="btn-dark btn-sm";m.textContent="Connect Outlook / Microsoft 365";m.onclick=function(){mbConnect("microsoft");};a.appendChild(m);} if(!avail.google&&!avail.microsoft){n.textContent="Email connection is not switched on for this site yet.";} else if(!avail.microsoft){n.textContent="Use a Google / Gmail address. Outlook and Microsoft 365 are not switched on for this site yet.";} else if(!avail.google){n.textContent="Use an Outlook / Microsoft 365 address. Google is not switched on for this site yet.";}} function mbConnect(p){window.location.href="/api/mailbox/connect?provider="+encodeURIComponent(p);} function mbDisconnect(){var ownOnly=!!(state.me&&state.me.requireOwnSender);if(!confirm(ownOnly?"Disconnect your email? Your company only sends from its own people, so your follow-ups will pause until you connect an email again.":"Disconnect your email? Follow-ups will go back to sending from the clAIms address."))return;fetch("/api/mailbox/disconnect",{method:"POST",credentials:"same-origin"}).then(function(r){return r.json();}).then(function(){mbLoad();});} function mbLoad(){fetch("/api/mailbox",{credentials:"same-origin"}).then(function(r){return r.json();}).then(mbRender).catch(function(){});} mbLoad(); var mbP=new URLSearchParams(window.location.search).get("mailbox"); if(mbP){setTimeout(function(){var nn=document.getElementById("mailboxNote");if(!nn)return;if(mbP==="connected"){nn.textContent="Your email is connected.";nn.style.color="#1F5346";}else if(mbP==="declined"){nn.textContent="Connection cancelled. Nothing was changed.";}else if(mbP==="token_failed"){nn.textContent="Your email provider accepted the sign-in but the final step failed. Please try again; if it happens twice, email info@claims-collection.net and we will look at the log.";nn.style.color="#8A1C13";}else if(mbP==="no_encryption_key"){nn.textContent="Email connection is not fully set up on this site yet. Please contact support.";nn.style.color="#8A1C13";}else if(mbP==="not_configured"){nn.textContent="That email provider is not switched on for this site yet. Please contact support.";nn.style.color="#8A1C13";}else if(mbP==="expired"){nn.textContent="That sign-in took longer than 10 minutes. Click Connect again.";nn.style.color="#8A1C13";}else if(mbP==="admin_consent"){nn.innerHTML="Your organization only lets an IT administrator approve new apps. Send your admin this link - it opens the Microsoft approval page for clAIms: <a href=\'/api/mailbox/admin-consent?provider=microsoft\'>claims-collection.net/api/mailbox/admin-consent</a>. Once they approve, come back here and click Connect Outlook again.";nn.style.color="#8A1C13";}else if(mbP==="admin_ok"){nn.textContent="clAIms is approved for your organization. Click Connect Outlook / Microsoft 365 to connect your mailbox.";nn.style.color="#1F5346";}else if(mbP==="admin_declined"){nn.textContent="The administrator did not approve clAIms. Nothing was changed.";nn.style.color="#8A1C13";}else{nn.textContent="That did not complete. Please try again.";nn.style.color="#8A1C13";}},800);} fetch("/api/me",{credentials:"same-origin"}).then(function(r){ if(r.status===401){ window.location.replace("/?login=1"); return null; } return r.json(); }).then(function(d){ if(d===null) return null; if(d&&d.ok){ state.me=d; state.role=d.role||"employee"; mbLoad(); if(window.location.hash==="#email"){ var ec=document.getElementById("email"); if(ec){ setTimeout(function(){ ec.scrollIntoView({behavior:"smooth",block:"center"}); },300); } } } return Promise.all([loadTeam(), loadFreq()]); }).catch(function(){ return null; }).then(function(){ try{ renderAccountTab(); renderBillingTab(); renderTeamTab(); renderFrequencyTab(); renderSettingsTab(); }catch(e){ if(window.console&&console.error){ console.error(e); } } var l=document.getElementById("acctLoading"); if(l){ l.style.display="none"; } var p=document.getElementById("acctPanels"); if(p){ p.style.display="block"; } }); ' +
  '}); ' +
  '})(); ' +
  '</script> ' +
  '<script>(function(){fetch("/api/me",{credentials:"same-origin"}).then(function(r){return r.json();}).then(function(d){var chip=document.getElementById("acctUserChip");if(chip){chip.textContent=(d&&d.ok)?((d.email||"Account")+(d.role?(" ("+d.role+")"):"")):"Account";}}).catch(function(){var chip=document.getElementById("acctUserChip");if(chip){chip.textContent="Account";}});})();</script> ' +
  ACCOUNT_REPORTS_SCRIPT +
  '</body></html> ' +
  ' ';

const PRICING_LINKS_SCRIPT = '<script>' +
  '(function(){' +
  'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
  'ready(function(){' +
  'var tiersRow=document.getElementById("tiersRow");' +
  'if(!tiersRow){return;}' +
  'var startPrice=tiersRow.querySelector(".tier.starter .tier-price");' +
  'if(startPrice){startPrice.innerHTML="$249<span class=\\"per\\">–$409/mo</span>";}' +
  'var startImpl=tiersRow.querySelector(".tier.starter .tier-impl b");' +
  'if(startImpl){startImpl.textContent="$1,250–$2,050";}' +
  'var growPrice=tiersRow.querySelector(".tier.growth .tier-price");' +
  'if(growPrice){growPrice.innerHTML="$739<span class=\\"per\\">–$1,649/mo</span>";}' +
  'var growImpl=tiersRow.querySelector(".tier.growth .tier-impl b");' +
  'if(growImpl){growImpl.textContent="$2,900–$3,750";}' +
  'var entPrice=tiersRow.querySelector(".tier.enterprise .tier-price");' +
  'if(entPrice){entPrice.innerHTML="$1,750+<span class=\\"per\\">/mo</span>";}' +
  'var entImpl=tiersRow.querySelector(".tier.enterprise .tier-impl b");' +
  'if(entImpl){entImpl.textContent="$5,250+";}' +
  'var startFit=tiersRow.querySelector(".tier.starter .tier-fit");' +
  'if(startFit){startFit.textContent="Under $500K in annual revenue";}' +
  'var growFit=tiersRow.querySelector(".tier.growth .tier-fit");' +
  'if(growFit){growFit.textContent="$500K–$2M in annual revenue";}' +
  'var entFit=tiersRow.querySelector(".tier.enterprise .tier-fit");' +
  'if(entFit){entFit.textContent="$2M+ in annual revenue, multiple offices or entities";}' +
  'var tierBtns=tiersRow.querySelectorAll("a.btn-tier");' +
  'for(var i=0;i<tierBtns.length;i++){' +
  '(function(a){' +
  'a.setAttribute("href","#signup");' +
  'a.removeAttribute("onclick");' +
  'a.textContent="Get started";' +
  'a.style.cursor="pointer";' +
  'var tierEl=a.closest?a.closest(".tier"):null;' +
  'var tierKey=tierEl&&tierEl.getAttribute("data-tier");' +
  'a.addEventListener("click",function(e){' +
  'e.preventDefault();' +
  'if(typeof openSignup==="function"){openSignup();}' +
  'if(tierKey==="starter"||tierKey==="growth"||tierKey==="enterprise"){' +
  'var r=document.querySelector(\'input[name="su-plan-choice"][value="\'+tierKey+\'"]\');' +
  'if(r){r.checked=true;r.dispatchEvent(new Event("change",{bubbles:true}));}' +
  '}' +
  '});' +
  '})(tierBtns[i]);' +
  '}' +
  '});' +
  '})();' +
  '<' + '/script>';

const COMPARE_COPY_SCRIPT = '<script>' +
  '(function(){' +
  'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
  'ready(function(){' +
  'var ps=document.querySelectorAll("p");' +
  'for(var i=0;i<ps.length;i++){' +
  'if(ps[i].textContent.indexOf("sit exactly in between")!==-1){' +
  'ps[i].textContent="Restoration platforms don\'t automate collections. Collections platforms don\'t integrate restoration knowledge. clAIms is built to sit exactly in between.";' +
  'break;' +
  '}' +
  '}' +
  '});' +
  '})();' +
  '<' + '/script>';

const ROI_CALC_SCRIPT = '<script>' +
  '(function(){' +
  'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
  'ready(function(){' +
  'var labels=document.querySelectorAll("label");' +
  'for(var i=0;i<labels.length;i++){' +
  'if(labels[i].textContent.indexOf("Credit Sales")!==-1){' +
  'labels[i].textContent="Annual Revenue";' +
  'break;' +
  '}' +
  '}' +
  'var revenueInput=document.getElementById("revenue");' +
  'if(revenueInput){' +
  'setTimeout(function(){' +
  'revenueInput.value="10,000,000";' +
  'revenueInput.dispatchEvent(new Event("input",{bubbles:true}));' +
  '},50);' +
  '}' +
  '});' +
  '})();' +
  '<' + '/script>';

const DEMO_POPUP_SCRIPT = '<script>' +
  '(function(){' +
  'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
  'ready(function(){' +
  'setTimeout(function(){' +
  'if(location.hash==="#demo"||location.hash==="#login"||location.hash==="#signup"){return;}' +
'if(/[?&](login=1|verify=|reset_token=)/.test(location.search)){return;}' +
'if(location.pathname!=="/"&&location.pathname!=="/index.html"){return;}' +
'try{if(sessionStorage.getItem("clmsDemoPopup")){return;}}catch(e0){}' +
'if(document.querySelector(".login-overlay.open")){return;}' +
  'var wrap=document.createElement("div");' +
  'wrap.id="clms-demo-popup";' +
  'wrap.innerHTML=' +
  '\'<style>\'+' +
  '\'#clms-demo-popup{position:fixed;bottom:24px;left:24px;max-width:300px;background:#D32F2F;color:#fff;padding:16px 18px;border-radius:14px;box-shadow:0 20px 50px -15px rgba(179,25,25,0.55);z-index:99998;font-family:"Instrument Sans",Arial,sans-serif;cursor:pointer;animation:clmsPopIn .35s ease;}\'+' +
  '\'@keyframes clmsPopIn{from{opacity:0;transform:translateY(14px);}to{opacity:1;transform:translateY(0);}}\'+' +
  '\'@keyframes clmsBangPulse{0%,100%{opacity:1;}50%{opacity:.55;}}\'+' +
  '\'#clms-demo-popup .cdp-close{position:absolute;top:6px;right:10px;background:none;border:none;color:#fff;font-size:16px;cursor:pointer;opacity:.8;line-height:1;}\'+' +
  '\'#clms-demo-popup .cdp-close:hover{opacity:1;}\'+' +
  '\'#clms-demo-popup .cdp-bang{font-weight:800;font-size:15px;letter-spacing:.04em;margin-bottom:4px;animation:clmsBangPulse 1.1s ease-in-out infinite;}\'+' +
  '\'#clms-demo-popup .cdp-text{font-size:13.5px;line-height:1.5;font-weight:500;padding-right:14px;}\'+' +
  '\'@media (max-width:420px){#clms-demo-popup{left:16px;bottom:16px;max-width:calc(100vw - 96px);}}\'+' +
  '\'</style>\'+' +
  '\'<button class="cdp-close" aria-label="Dismiss">&times;</button>\'+' +
  '\'<div class="cdp-bang">!!!</div>\'+' +
  '\'<div class="cdp-text">Try out the interactive demo! Let us show you how everything works!</div>\';' +
  'document.body.appendChild(wrap);' +
  'function dismissed(){try{sessionStorage.setItem("clmsDemoPopup","1");}catch(e1){}}' +
  'window.addEventListener("hashchange",function(){if(location.hash&&wrap.parentNode){dismissed();wrap.remove();}});' +
  'wrap.addEventListener("click",function(e){' +
  'if(e.target&&e.target.className==="cdp-close"){' +
  'e.stopPropagation();' +
  'dismissed();' +
  'wrap.remove();' +
  'return;' +
  '}' +
  'dismissed();' +
  'wrap.remove();' +
  'var demoLink=document.querySelector(\'a[href="#demo"]\')||document.querySelector(\'a[href$="#demo"]\');' +
  'if(demoLink){demoLink.click();}' +
  'else{' +
  'location.hash="demo";' +
  'if(typeof loadDemoIfNeeded==="function"){loadDemoIfNeeded();}' +
  '}' +
  '});' +
  '},2000);' +
  '});' +
  '})();' +
  '<' + '/script>';

const DEMO_INTEGRATIONS_SEED_SCRIPT = '<script>' +
'(function(){' +
'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
'window.__clmsSeedDemoIntegrations=function(){' +
'if(typeof state!=="undefined"&&state.customIntegrations&&state.customIntegrations.length===0){' +
'state.customIntegrations.push(' +
'{id:state.nextIntegrationId++,name:"CRM",category:"crm",environment:"production",baseUrl:"https://api.your-crm.com",authType:"oauth2",syncFreq:"realtime",keyMasked:"crm_live_\u2022\u2022\u2022\u20227f2a",secretMasked:"\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022",notes:"",status:"connected",addedAt:"Jan 3, 2026",lastSyncedAt:Date.now()-4*60*1000},' +
'{id:state.nextIntegrationId++,name:"NetSuite",category:"accounting",environment:"production",baseUrl:"https://xxxxx.app.netsuite.com",authType:"oauth2",syncFreq:"hourly",keyMasked:"ns_\u2022\u2022\u2022\u202291cd",secretMasked:"\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022",notes:"",status:"connected",addedAt:"Jan 3, 2026",lastSyncedAt:Date.now()-52*60*1000}' +
'); ' +
'if(typeof saveState==="function") saveState();' +
'if(typeof renderCustomIntegrations==="function") renderCustomIntegrations();' +
'}' +
'};' +
'ready(function(){' +
'setTimeout(function(){window.__clmsSeedDemoIntegrations();},300);' +
'});' +
'})();' +
'<' + '/script>';

const DEMO_TOUR_SCRIPT = '<script>' +
  '(function(){' +
  'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
  'ready(function(){' +
  'var steps=[' +
  '{sel:"#nav",title:"Your command center",text:"Every stage of your AR lifecycle — from new invoices to collected cash — is one click away."},' +
  '{sel:"#kpis",title:"Live KPIs",text:"See exactly what is outstanding, overdue, and needs attention today, updated in real time."},' +
  '{sel:"#search",title:"Search and filter",text:"Find any invoice instantly by office, department, payer, or status."},' +
  '{sel:"#queue",title:"Your prioritized queue",text:"clAIms automatically ranks every open invoice so your team always knows who to follow up with next, and why."},' +
  '{sel:"#view-sheet .topbar",nav:"sheet",title:"Accounts Receivable",text:"Your full A/R ledger in one place, with autonomous contact tracking. Notes update automatically as customers reply to follow-up emails or as records change in your account and homeowner database."},' +
  '{sel:"#view-report .topbar",nav:"report",title:"Aging, at a glance",text:"See exactly how much AR is sitting in each aging bucket, broken down by payer, so nothing slips through the cracks."},' +
  '{sel:"#view-invoicedmtd .topbar",nav:"invoicedmtd",title:"Invoiced Month to Date",text:"Synced automatically from your accounting and CRM systems, sorted by office and broken down by department, so you always know what went out this month."},' +
  '{sel:"#view-collectedmtd .topbar",nav:"collectedmtd",title:"Collected This Month",text:"Updates in real time as payments post, with notes and statuses refreshed automatically from customer email responses and your account database."},' +
  '{sel:"#view-collected .topbar",nav:"collected",title:"Collected",text:"All-time payments received, organized by year and month and filterable by office and department, always current thanks to automated updates pulled from customer responses and your homeowner records."},' +
  '{sel:"#view-automations",nav:"automations",title:"Automated follow-ups",text:"Set your cadence once. Follow-ups go out automatically, with a full activity trail for every action taken."},' +
  '{sel:"#view-integrations .topbar",nav:"integrations",title:"Connects to what you already use",text:"Plug clAIms into your restoration and accounting software so data flows in and payments flow back out, with no manual re-entry."},' +
  '{sel:"#money-wrap",nav:"queue",title:"Track cash collected in real time",text:"Watch your recovered revenue tick up as payments come in. That is the whole point."},' +
  '{click:"#clmsAcctTriggerBtn",sel:"#clmsAcctOverlay .cdap-topbar",title:"Your account page",text:"Every teammate lands here after logging in. It is where you manage your profile, billing, team, and settings without leaving clAIms."},' +
  '{click:\'#clmsAcctOverlay [data-tab="billing"]\',sel:"#cdap-panel-billing",title:"Payment & Billing",text:"Admins and managers can see the plan, payment method, and transaction history, and admins can manage the subscription right from here."},' +
  '{click:\'#clmsAcctOverlay [data-tab="team"]\',sel:"#cdap-panel-team",title:"My Team",text:"Filter your roster by office, department, or account type. Admins and managers can add, edit, or remove teammates and adjust their permissions here."},' +
  '{click:\'#clmsAcctOverlay [data-tab="frequency"]\',sel:"#cdap-panel-frequency",title:"Contact Frequency",text:"Set exactly which days automation runs, when a NOIL or demand letter gets drafted, and guardrails like quiet hours, weekly contact caps, and human escalation — all sent under your company name, never clAIms."},' +
  '{click:\'#clmsAcctOverlay [data-tab="settings"]\',sel:"#cdap-panel-settings",title:"Settings & Permissions",text:"Everyone controls their own automation preferences here, and admins can see exactly what each account type — employee, manager, admin — is allowed to do."},' +
  '{click:"#cdapCloseBtn",nav:"queue",sel:"#queue",title:"Back to your dashboard",text:"Close your account page any time to jump back into your queue."}' +
  '];' +
  'var idx=-1;' +
  'var spot,tip,replayBtn;' +
  'function ensureUI(){' +
  'if(spot){return;}' +
  'var style=document.createElement("style");' +
  'style.textContent=' +
  '".clms-tour-spot{position:fixed;pointer-events:none;box-shadow:0 0 0 9999px rgba(10,10,10,.62);border-radius:10px;transition:top .25s ease,left .25s ease,width .25s ease,height .25s ease;z-index:999998;}" +' +
  '".clms-tour-tip{position:fixed;z-index:999999;background:#171717;color:#fff;border-radius:12px;padding:16px 18px;width:300px;box-shadow:0 20px 50px -15px rgba(0,0,0,.55);font-family:\\"Instrument Sans\\",Arial,sans-serif;}" +' +
  '".clms-tour-tip .ctt-step{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#C29B57;font-weight:700;margin-bottom:6px;}" +' +
  '".clms-tour-tip h4{margin:0 0 6px;font-size:15px;}" +' +
  '".clms-tour-tip p{margin:0 0 14px;font-size:13px;line-height:1.5;color:#D8D4C8;}" +' +
  '".clms-tour-tip .ctt-row{display:flex;justify-content:space-between;align-items:center;gap:8px;}" +' +
  '".clms-tour-tip button{font-family:inherit;font-size:12.5px;font-weight:600;border-radius:7px;padding:7px 12px;cursor:pointer;border:none;}" +' +
  '".clms-tour-tip .ctt-skip{background:none;color:#B7B2A4;padding:7px 4px;}" +' +
  '".clms-tour-tip .ctt-back{background:#2b2b2b;color:#fff;}" +' +
  '".clms-tour-tip .ctt-next{background:#C29B57;color:#171717;}" +' +
  '".clms-tour-replay{position:fixed;bottom:16px;left:16px;background:#171717;color:#fff;font-size:12px;font-weight:600;padding:9px 14px;border-radius:20px;cursor:pointer;z-index:999997;box-shadow:0 10px 24px -8px rgba(0,0,0,.4);font-family:\\"Instrument Sans\\",Arial,sans-serif;display:none;}" +' +
  '"@media (max-width:520px){.clms-tour-tip{width:calc(100vw - 32px);}}";' +
  'document.head.appendChild(style);' +
  'spot=document.createElement("div");spot.className="clms-tour-spot";spot.style.display="none";document.body.appendChild(spot);' +
  'tip=document.createElement("div");tip.className="clms-tour-tip";tip.style.display="none";document.body.appendChild(tip);' +
  'replayBtn=document.createElement("button");replayBtn.className="clms-tour-replay";replayBtn.innerHTML="&#8635; Replay tour";' +
  'replayBtn.addEventListener("click",function(){replayBtn.style.display="none";idx=-1;nextStep();});' +
  'document.body.appendChild(replayBtn);' +
  '}' +
  'function place(el){' +
  'var r=el.getBoundingClientRect();' +
  'var pad=6;' +
  'spot.style.top=(r.top-pad)+"px";' +
  'spot.style.left=(r.left-pad)+"px";' +
  'spot.style.width=(r.width+pad*2)+"px";' +
  'spot.style.height=(r.height+pad*2)+"px";' +
  'spot.style.display="block";' +
  'tip.style.visibility="hidden";' +
  'tip.style.display="block";' +
  'var th=tip.offsetHeight,tw=tip.offsetWidth;' +
  'var top=r.bottom+14;' +
  'if(top+th>window.innerHeight-10){top=r.top-th-14;}' +
  'if(top<10){top=10;}' +
  'var left=r.left;' +
  'if(left+tw>window.innerWidth-10){left=window.innerWidth-tw-10;}' +
  'if(left<10){left=10;}' +
  'tip.style.top=top+"px";' +
  'tip.style.left=left+"px";' +
  'tip.style.visibility="visible";' +
  '}' +
  'function renderTip(step,i){' +
  'tip.innerHTML=' +
  '"<div class=\\"ctt-step\\">Step "+(i+1)+" of "+steps.length+"</div>"+' +
  '"<h4>"+step.title+"</h4>"+' +
  '"<p>"+step.text+"</p>"+' +
  '"<div class=\\"ctt-row\\"><button class=\\"ctt-skip\\" id=\\"clmsTourSkip\\">Skip tour</button>"+' +
  '"<div style=\\"display:flex;gap:8px;\\">"+' +
  '(i>0?"<button class=\\"ctt-back\\" id=\\"clmsTourBack\\">Back</button>":"")+' +
  '"<button class=\\"ctt-next\\" id=\\"clmsTourNext\\">"+(i===steps.length-1?"Finish":"Next")+"</button>"+' +
  '"</div></div>";' +
  'document.getElementById("clmsTourSkip").addEventListener("click",endTour);' +
  'var backBtn=document.getElementById("clmsTourBack");' +
  'if(backBtn){backBtn.addEventListener("click",function(){idx-=2;nextStep();});}' +
  'document.getElementById("clmsTourNext").addEventListener("click",function(){' +
  'if(i===steps.length-1){endTour();}else{nextStep();}' +
  '});' +
  '}' +
  'function nextStep(){' +
  'idx++;' +
  'if(idx>=steps.length){endTour();return;}' +
  'var step=steps[idx];' +
  'if(step.nav){' +
  'var btn=document.querySelector(\'.nav-item[data-view="\'+step.nav+\'"]\');' +
  'if(btn){btn.click();}' +
  '}' +
  'if(step.click){' +
  'var cbtn=document.querySelector(step.click);' +
  'if(cbtn){cbtn.click();}' +
  '}' +
  'setTimeout(function(){' +
  'var el=document.querySelector(step.sel);' +
  'if(!el){nextStep();return;}' +
  'el.scrollIntoView({block:"center"});' +
  'setTimeout(function(){place(el);renderTip(step,idx);},80);' +
  '},(step.nav||step.click)?320:0);' +
  '}' +
  'function endTour(){' +
  'if(spot){spot.style.display="none";}' +
  'if(tip){tip.style.display="none";}' +
  'if(replayBtn){replayBtn.style.display="block";}' +
  '}' +
  'ensureUI();' +
  'setTimeout(function(){nextStep();},900);' +
  '});' +
  '})();' +
  '<' + '/script>';

const DEMO_FETCH_ISOLATION_SCRIPT = '<script>' + "window.__CLMS_DEMO=true;(function(){var _origFetch=window.fetch;var BLOCKED=['/api/me','/api/accounts','/api/integrations','/api/team'];window.fetch=function(input,init){try{var u=(typeof input==='string')?input:(input&&input.url)||'';if(u.indexOf('/api/documents')!==-1){var J=function(o){return Promise.resolve(new Response(JSON.stringify(o),{status:200,headers:{'Content-Type':'application/json'}}));};if(u.indexOf('/api/documents/upload')!==-1){var f=null,k='Other',lb='';try{var B=init&&init.body;if(B&&B.get){f=B.get('file');k=B.get('kind')||'Other';lb=B.get('label')||'';}}catch(e2){}return J({ok:true,demo:true,document:{id:'demo-'+Date.now(),name:(f&&f.name)||'document.pdf',kind:k,label:lb||null,size:(f&&f.size)||0,contentType:(f&&f.type)||null,createdAt:new Date().toISOString(),auto:false}});}if(u.indexOf('/api/documents/delete')!==-1){return J({ok:true,demo:true});}if(u.indexOf('/api/documents/download')!==-1){return J({ok:false,demo:true,error:'Sample document in the demo - not a stored file.'});}return J({ok:true,demo:true,documents:[]});}if(u.indexOf('/api/escalate-notify')!==-1){var MG={arizona:['Maria Chen','maria.chen@example.com'],dallas:['Dana Whitfield','dana.whitfield@example.com'],houston:['James Okafor','james.okafor@example.com'],hill_country:['Sarah Liu','sarah.liu@example.com'],hillcountry:['Sarah Liu','sarah.liu@example.com']};var off='dallas',nt='manager';try{var pb=JSON.parse((init&&init.body)||'{}');off=String(pb.officeLocation||pb.office||'dallas').toLowerCase();nt=String(pb.notify||'manager');}catch(e3){}if(nt==='none'){return Promise.resolve(new Response(JSON.stringify({ok:true,sent:false,skipped:true,demo:true}),{status:200,headers:{'Content-Type':'application/json'}}));}var mg=nt==='admin'?['Alex Rivera','alex.rivera@example.com']:(nt==='user'?[String((pb&&pb.userName)||'Your teammate'),'teammate@example.com']:(MG[off]||MG.dallas));return Promise.resolve(new Response(JSON.stringify({ok:true,sent:true,demo:true,notifiedName:mg[0],notifiedEmail:mg[1]}),{status:200,headers:{'Content-Type':'application/json'}}));}for(var i=0;i<BLOCKED.length;i++){if(u.indexOf(BLOCKED[i])!==-1){return Promise.resolve(new Response(JSON.stringify({ok:false,demo:true}),{status:401,headers:{'Content-Type':'application/json'}}));}}}catch(e){}return _origFetch.apply(this,arguments);};})();" + '</scr' + 'ipt>';
const DEMO_ACCOUNT_OVERLAY_SCRIPT = '<style> ' +
  '.cdap-trigger{position:fixed;top:16px;right:16px;z-index:99996;background:#171717;color:#fff;border:none;font-family:' + BRAND_FONT_BODY + ';font-weight:600;font-size:12.5px;padding:9px 16px;border-radius:20px;box-shadow:0 8px 20px -8px rgba(23,23,23,0.5);cursor:pointer;} ' +
  '#clmsAcctOverlay{display:none;position:fixed;inset:0;background:#F5F2EA;z-index:999995;overflow-y:auto;font-family:' + BRAND_FONT_BODY + ';color:#171717;} ' +
  '#clmsAcctOverlay *{box-sizing:border-box;} ' +
  '.cdap-topbar{background:#171717;color:#fff;padding:16px 28px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;} ' +
  '.cdap-brand{font-weight:700;font-size:18px;letter-spacing:.02em;} ' +
  '.cdap-topbar-right{display:flex;align-items:center;gap:16px;flex-wrap:wrap;} ' +
  '.cdap-user-chip{font-size:13px;color:#D8D4C8;} ' +
  '.cdap-user-chip b{color:#fff;} ' +
  '.cdap-role-badge{display:inline-block;margin-left:8px;padding:2px 9px;border-radius:20px;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;background:#C29B57;color:#171717;} ' +
  '.cdap-close-btn{background:none;border:1.5px solid #4A4A46;color:#fff;font-weight:700;font-size:13px;padding:8px 16px;border-radius:8px;cursor:pointer;} ' +
  '.cdap-close-btn:hover{border-color:#C29B57;color:#C29B57;} ' +
  '.cdap-wrap{max-width:1080px;margin:0 auto;padding:28px 24px 80px;} ' +
  '.cdap-tabs{display:flex;gap:4px;border-bottom:1px solid #E5E0D2;margin-bottom:24px;overflow-x:auto;} ' +
  '.cdap-tab{background:none;border:none;font-family:inherit;font-size:14px;font-weight:600;color:#615D53;padding:12px 18px;cursor:pointer;border-bottom:3px solid transparent;white-space:nowrap;} ' +
  '.cdap-tab:hover{color:#171717;} ' +
  '.cdap-tab.active{color:#171717;border-bottom-color:#C29B57;} ' +
  '.cdap-panel{display:none;} ' +
  '.cdap-panel.active{display:block;} ' +
  '.cdap-card{background:#fff;border:1px solid #E5E0D2;border-radius:14px;padding:22px 24px;margin-bottom:18px;box-shadow:0 12px 30px -18px rgba(23,23,23,0.15);} ' +
  '.cdap-card h3{margin:0 0 4px;font-size:16px;} ' +
  '.cdap-card-sub{font-size:12.5px;color:#615D53;margin-bottom:16px;} ' +
  '.cdap-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px 24px;} ' +
  '@media (max-width:640px){.cdap-grid{grid-template-columns:1fr;}} ' +
  '.cdap-field label{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#8A8578;font-weight:700;margin-bottom:5px;} ' +
  '.cdap-field .cdap-value{font-size:14.5px;color:#171717;padding:9px 0;border-bottom:1px solid #F0EDE3;} ' +
  '.cdap-btn-dark{background:#171717;color:#fff;border:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:8px;cursor:pointer;} ' +
  '.cdap-btn-outline{background:none;color:#171717;border:1.5px solid #E5E0D2;font-weight:600;font-size:13px;padding:9px 17px;border-radius:8px;cursor:pointer;} ' +
  '.cdap-btn-sm{font-size:12px;padding:6px 12px;border-radius:7px;} ' +
  '.cdap-plan-banner{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;background:#171717;color:#fff;border-radius:14px;padding:18px 22px;margin-bottom:18px;} ' +
  '.cdap-plan-banner .cdap-plan-label{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#C29B57;font-weight:700;margin-bottom:4px;} ' +
  '.cdap-plan-banner .cdap-plan-name{font-size:18px;font-weight:700;} ' +
  '.cdap-feature-list{list-style:none;margin:14px 0 0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:8px 20px;} ' +
  '.cdap-feature-list li{font-size:13px;color:#3B3A35;padding-left:20px;position:relative;} ' +
  '.cdap-feature-list li:before{content:"✓";position:absolute;left:0;color:#C29B57;font-weight:700;} ' +
  '@media (max-width:640px){.cdap-feature-list{grid-template-columns:1fr;}} ' +
  'table.cdap-table{width:100%;border-collapse:collapse;font-size:13.5px;} ' +
  'table.cdap-table th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#8A8578;font-weight:700;padding:10px 12px;border-bottom:1.5px solid #E5E0D2;} ' +
  'table.cdap-table td{padding:12px 12px;border-bottom:1px solid #F0EDE3;vertical-align:middle;} ' +
  'table.cdap-table tr:last-child td{border-bottom:none;} ' +
  '.cdap-filters-row{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:18px;} ' +
  '.cdap-filters-row select{font-family:inherit;font-size:13px;padding:9px 12px;border:1.5px solid #E5E0D2;border-radius:8px;background:#fff;color:#171717;} ' +
  '.cdap-team-name-cell{display:flex;align-items:center;gap:10px;} ' +
  '.cdap-avatar{width:32px;height:32px;border-radius:50%;background:#F0EDE3;color:#615D53;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex-shrink:0;} ' +
  '.cdap-role-pill{display:inline-block;padding:3px 10px;border-radius:20px;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;} ' +
  '.cdap-role-pill.admin{background:#F3E7D2;color:#8A6A2F;} ' +
  '.cdap-role-pill.manager{background:#DCE6F5;color:#2F4E80;} ' +
  '.cdap-role-pill.employee{background:#EAE8E1;color:#57544B;} ' +
  '.cdap-section-divider{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#8A8578;font-weight:700;padding:16px 12px 6px;} ' +
  '.cdap-perm-matrix{width:100%;border-collapse:collapse;font-size:13px;margin-top:10px;} ' +
  '.cdap-perm-matrix th,.cdap-perm-matrix td{padding:9px 10px;border-bottom:1px solid #F0EDE3;text-align:left;} ' +
  '.cdap-perm-matrix th{color:#8A8578;font-size:11px;text-transform:uppercase;letter-spacing:.04em;} ' +
  '.cdap-perm-yes{color:#1E5245;font-weight:700;} ' +
  '.cdap-perm-no{color:#B7B2A4;} ' +
  '.cdap-toggle-row{display:flex;align-items:center;justify-content:space-between;padding:12px 0;border-bottom:1px solid #F0EDE3;gap:16px;} ' +
  '.cdap-toggle-row:last-child{border-bottom:none;} ' +
  '.cdap-toggle-row .cdap-toggle-label{font-size:13.5px;color:#171717;font-weight:600;} ' +
  '.cdap-toggle-row .cdap-toggle-sub{font-size:12px;color:#8A8578;margin-top:2px;} ' +
  '.cdap-switch{position:relative;width:40px;height:22px;flex-shrink:0;} ' +
  '.cdap-switch input{opacity:0;width:0;height:0;} ' +
  '.cdap-switch .cdap-slider{position:absolute;inset:0;background:#E5E0D2;border-radius:22px;transition:.15s;cursor:pointer;} ' +
  '.cdap-switch .cdap-slider:before{content:"";position:absolute;width:16px;height:16px;left:3px;top:3px;background:#fff;border-radius:50%;transition:.15s;} ' +
  '.cdap-switch input:checked + .cdap-slider{background:#C29B57;} ' +
  '.cdap-switch input:checked + .cdap-slider:before{transform:translateX(18px);} ' +
  '.cdap-mock-flag{display:inline-block;font-size:10px;color:#B08A3E;background:#FBF3E4;border:1px solid #EEDDB6;padding:2px 8px;border-radius:6px;margin-left:8px;font-weight:600;vertical-align:middle;} ' +
  '.cdap-freq-day-grid{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;margin-top:14px;} ' +
  '@media (max-width:640px){.cdap-freq-day-grid{grid-template-columns:repeat(4,1fr);}} ' +
  '.cdap-freq-day-chip{border:1.5px solid #E5E0D2;border-radius:8px;padding:8px 4px;text-align:center;font-size:11.5px;font-weight:600;color:#8A8578;cursor:pointer;background:#FBFAF6;user-select:none;} ' +
  '.cdap-freq-day-chip .cdap-freq-day-num{display:block;font-size:13px;font-weight:700;color:#171717;margin-bottom:2px;} ' +
  '.cdap-freq-day-chip.on{background:#FBF3E4;border-color:#C29B57;color:#8A6A2F;} ' +
  '.cdap-freq-day-chip.on .cdap-freq-day-num{color:#171717;} ' +
  '.cdap-freq-legend{display:flex;gap:18px;margin-top:12px;font-size:11.5px;color:#8A8578;} ' +
  '.cdap-freq-legend span{display:inline-flex;align-items:center;gap:6px;} ' +
  '.cdap-freq-legend .dot{width:10px;height:10px;border-radius:3px;display:inline-block;} ' +
  '.cdap-freq-legend .dot.on{background:#C29B57;} ' +
  '.cdap-freq-legend .dot.off{background:#E5E0D2;} ' +
  '.cdap-freq-inline-field{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px;} ' +
  '.cdap-freq-inline-field label{font-size:12.5px;color:#615D53;} ' +
  '.cdap-freq-inline-field input[type=number]{width:70px;font-family:inherit;font-size:13px;padding:7px 9px;border:1.5px solid #E5E0D2;border-radius:7px;} ' +
  '.cdap-freq-inline-field input[type=time]{font-family:inherit;font-size:13px;padding:7px 9px;border:1.5px solid #E5E0D2;border-radius:7px;} ' +
  '.cdap-freq-inline-field select{font-family:inherit;font-size:13px;padding:7px 9px;border:1.5px solid #E5E0D2;border-radius:7px;} ' +
  '.cdap-freq-note{font-size:12px;color:#615D53;background:#F5F2EA;border-radius:8px;padding:10px 12px;margin-top:12px;line-height:1.5;} ' +
  '</style> ' +
  ' ' +
  '<button class="cdap-trigger" id="clmsAcctTriggerBtn">My Account</button> ' +
  ' ' +
  '<div id="clmsAcctOverlay"> ' +
  '<div class="cdap-topbar"> ' +
  '<div class="cdap-brand">clAIms</div> ' +
  '<div class="cdap-topbar-right"> ' +
  '<div class="cdap-user-chip"><b>demo.admin@yourcompany.com</b><span class="cdap-role-badge">Admin</span></div> ' +
  '<button class="cdap-close-btn" id="cdapCloseBtn">Close ✕</button> ' +
  '</div> ' +
  '</div> ' +
  ' ' +
  '<div class="cdap-wrap"> ' +
  '<div class="cdap-tabs" id="cdapTabs"> ' +
  '<button class="cdap-tab active" data-tab="account">Account</button> ' +
  '<button class="cdap-tab" data-tab="billing">Payment &amp; Billing</button> ' +
  '<button class="cdap-tab" data-tab="team">My Team</button> ' +
  '<button class="cdap-tab" data-tab="frequency">Contact Frequency</button> ' +
  '<button class="cdap-tab" data-tab="settings">Settings &amp; Permissions</button> ' +
  '</div> ' +
  ' ' +
  '<div class="cdap-panel active" id="cdap-panel-account"> ' +
  '<div class="cdap-card"> ' +
  '<h3>Account information</h3> ' +
  '<div class="cdap-card-sub">Your login and profile details.<span class="cdap-mock-flag">sample</span></div> ' +
  '<div class="cdap-grid"> ' +
  '<div class="cdap-field"><label>Full name</label><div class="cdap-value">Jordan Avery</div></div> ' +
  '<div class="cdap-field"><label>Username / Email</label><div class="cdap-value">demo.admin@yourcompany.com</div></div> ' +
  '<div class="cdap-field"><label>Company</label><div class="cdap-value">Your Company Name</div></div> ' +
  '<div class="cdap-field"><label>Account type</label><div class="cdap-value"><span class="cdap-role-pill admin">Admin</span></div></div> ' +
  '<div class="cdap-field"><label>Password</label><div class="cdap-value">••••••••••• <span style="color:#C29B57;font-weight:600;font-size:12.5px;">Change password</span></div></div> ' +
  '<div class="cdap-field"><label>Member since</label><div class="cdap-value">March 2025</div></div> ' +
  '</div> ' +
  '</div> ' +
  '</div> ' +
  ' ' +
  '<div class="cdap-panel" id="cdap-panel-billing"> ' +
  '<div class="cdap-plan-banner"> ' +
  '<div> ' +
  '<div class="cdap-plan-label">Current plan</div> ' +
  '<div class="cdap-plan-name">Growth</div> ' +
  '</div> ' +
  '<button class="cdap-btn-dark cdap-btn-sm" onclick="alert(\'In your real account, this opens a full subscription page where you can upgrade your plan or cancel future billing \u2014 handled securely through Stripe.\')">Manage Subscription</button> ' +
  '</div> ' +
  '<div class="cdap-card"> ' +
  '<h3>Plan features<span class="cdap-mock-flag">sample</span></h3> ' +
  '<ul class="cdap-feature-list"> ' +
  '<li>5–8 user seats</li> ' +
  '<li>QuickBooks, Dash, Salesforce, NetSuite, and more</li> ' +
  '<li>Everything in Starter</li> ' +
  '<li>Invoiced MTD &amp; Collected reporting by office</li> ' +
  '<li>Priority support</li> ' +
  '</ul> ' +
  '</div> ' +
  '<div class="cdap-card"> ' +
  '<h3>Payment method<span class="cdap-mock-flag">sample</span></h3> ' +
  '<div class="cdap-grid"> ' +
  '<div class="cdap-field"><label>Card on file</label><div class="cdap-value">Visa •••• 4242, exp 08/28</div></div> ' +
  '<div class="cdap-field"><label>Business address</label><div class="cdap-value">123 Main St, Dallas, TX 75201</div></div> ' +
  '</div> ' +
  '<div style="margin-top:14px;"><button class="cdap-btn-outline cdap-btn-sm">Update payment method</button></div> ' +
  '</div> ' +
  '<div class="cdap-card"> ' +
  '<h3>Transaction history<span class="cdap-mock-flag">sample</span></h3> ' +
  '<table class="cdap-table"> ' +
  '<thead><tr><th>Date</th><th>Description</th><th>Amount</th><th>Status</th></tr></thead> ' +
  '<tbody> ' +
  '<tr><td>Aug 1, 2026</td><td>Monthly subscription</td><td>$899.00</td><td>Paid</td></tr> ' +
  '<tr><td>Jul 1, 2026</td><td>Monthly subscription</td><td>$899.00</td><td>Paid</td></tr> ' +
  '<tr><td>May 12, 2026</td><td>Implementation fee</td><td>$4,900.00</td><td>Paid</td></tr> ' +
  '</tbody> ' +
  '</table> ' +
  '</div> ' +
  '</div> ' +
  ' ' +
  '<div class="cdap-panel" id="cdap-panel-team"> ' +
  '<div class="cdap-card"> ' +
  '<h3>My Team<span class="cdap-mock-flag">sample data</span></h3> ' +
  '<div class="cdap-card-sub">Everyone at your company with a clAIms account.</div> ' +
  '<div class="cdap-filters-row"> ' +
  '<select id="cdapFilterOffice"><option value="">All offices</option></select> ' +
  '<select id="cdapFilterDept"><option value="">All departments</option></select> ' +
  '<select id="cdapFilterType"><option value="">All account types</option><option value="admin">Admin</option><option value="manager">Manager</option><option value="employee">Employee</option></select> ' +
  '</div> ' +
  '<table class="cdap-table"> ' +
  '<thead><tr> ' +
  '<th>Name</th><th>Email</th><th>Department</th><th>Office</th><th>Account type</th><th>Credentials</th><th>Actions</th> ' +
  '</tr></thead> ' +
  '<tbody id="cdapTeamRows"></tbody> ' +
  '</table> ' +
  '</div> ' +
  '</div> ' +
  ' ' +
  '<div class="cdap-panel" id="cdap-panel-frequency"> ' +
  '<div class="cdap-card"> ' +
  '<h3>Follow-up cadence (Day 1&ndash;30)<span class="cdap-mock-flag">sample</span></h3> ' +
  '<div class="cdap-card-sub">Choose which days after Day 1 your automated follow-ups go out. Turn any day off to create a quiet period.</div> ' +
  '<div class="cdap-freq-day-grid" id="cdapFreqDayGrid"></div> ' +
  '<div class="cdap-freq-legend"><span><span class="dot on"></span>Follow-up scheduled</span><span><span class="dot off"></span>Automation off</span></div> ' +
  '</div> ' +
  '<div class="cdap-card"> ' +
  '<h3>Notice of Intent to Lien (NOIL)</h3> ' +
  '<div class="cdap-card-sub">Draft a NOIL for review once an invoice reaches a set age.</div> ' +
  '<div class="cdap-toggle-row"><div><div class="cdap-toggle-label">Enable NOIL automation</div><div class="cdap-toggle-sub">clAIms drafts a NOIL for review; nothing sends without your approval.</div></div><label class="cdap-switch"><input type="checkbox" checked><span class="cdap-slider"></span></label></div> ' +
  '<div class="cdap-freq-inline-field"><label>Draft NOIL on day</label><input type="number" value="45" min="1" max="120"><span style="font-size:12.5px;color:#615D53;">since Day 1</span></div> ' +
  '</div> ' +
  '<div class="cdap-card"> ' +
  '<h3>Demand Letter</h3> ' +
  '<div class="cdap-card-sub">Draft a formal demand letter for review once an invoice reaches a set age.</div> ' +
  '<div class="cdap-toggle-row"><div><div class="cdap-toggle-label">Enable Demand Letter automation</div><div class="cdap-toggle-sub">clAIms drafts a demand letter for review; nothing sends without your approval.</div></div><label class="cdap-switch"><input type="checkbox" checked><span class="cdap-slider"></span></label></div> ' +
  '<div class="cdap-freq-inline-field"><label>Draft demand letter on day</label><input type="number" value="60" min="1" max="120"><span style="font-size:12.5px;color:#615D53;">since Day 1</span></div> ' +
  '</div> ' +
  '<div class="cdap-card"> ' +
  '<h3>Guardrails<span class="cdap-mock-flag">sample</span></h3> ' +
  '<div class="cdap-card-sub">Limits that keep automation respectful of customers, regardless of the cadence configured above.</div> ' +
  '<div class="cdap-freq-inline-field"><label>Quiet hours &mdash; no sends between</label><input type="time" value="18:00"><span style="font-size:12.5px;color:#615D53;">and</span><input type="time" value="08:00"></div> ' +
  '<div class="cdap-freq-inline-field"><label>Maximum automated contacts per customer, per week</label><input type="number" value="2" min="1" max="14"></div> ' +
  '<div class="cdap-toggle-row"><div><div class="cdap-toggle-label">Escalate to a human</div><div class="cdap-toggle-sub">Hand a customer off to a teammate after repeated unanswered contact.</div></div><label class="cdap-switch"><input type="checkbox" checked><span class="cdap-slider"></span></label></div> ' +
  '<div class="cdap-freq-inline-field"><label>Escalate after</label><input type="number" value="3" min="1" max="10"><span style="font-size:12.5px;color:#615D53;">unanswered follow-ups, assign to</span><select id="cdapEscalateAssignee"></select></div> ' +
  '<div class="cdap-freq-note">Every automated message includes a one-click opt-out. Customers who opt out are removed from all future automation immediately and flagged here for manual follow-up. This cannot be overridden by the cadence settings above.</div> ' +
  '</div> ' +
  '<div class="cdap-card"> ' +
  '<h3>Messaging identity</h3> ' +
  '<div class="cdap-card-sub">What customers see when a message arrives.</div> ' +
  '<div class="cdap-field"><label>Sender name</label><div class="cdap-value">Your Company Name Collections Team</div></div> ' +
  '<div class="cdap-freq-note">Every follow-up, NOIL, and demand letter is sent and signed as your company. Customers never see the clAIms platform name in a message.</div> ' +
  '</div> ' +
  '<div style="display:flex;justify-content:flex-end;"><button class="cdap-btn-dark">Save changes</button></div> ' +
  '</div> ' +
  ' ' +
  '<div class="cdap-panel" id="cdap-panel-settings"> ' +
  '<div class="cdap-card"> ' +
  '<h3>Automation settings</h3> ' +
  '<div class="cdap-card-sub">Applies to your personal follow-up activity.<span class="cdap-mock-flag">sample</span></div> ' +
  '<div class="cdap-toggle-row"><div><div class="cdap-toggle-label">Autonomous follow-up cadence</div><div class="cdap-toggle-sub">Send scheduled reminders automatically on your behalf.</div></div><label class="cdap-switch"><input type="checkbox" checked><span class="cdap-slider"></span></label></div> ' +
  '<div class="cdap-toggle-row"><div><div class="cdap-toggle-label">AI drafting</div><div class="cdap-toggle-sub">Let clAIms draft follow-up emails for your review.</div></div><label class="cdap-switch"><input type="checkbox" checked><span class="cdap-slider"></span></label></div> ' +
  '<div class="cdap-toggle-row"><div><div class="cdap-toggle-label">Daily digest email</div><div class="cdap-toggle-sub">Get a morning summary of what needs attention.</div></div><label class="cdap-switch"><input type="checkbox"><span class="cdap-slider"></span></label></div> ' +
  '</div> ' +
  '<div class="cdap-card"> ' +
  '<h3>Permissions<span class="cdap-mock-flag">sample</span></h3> ' +
  '<div class="cdap-card-sub">What each account type can do at your company.</div> ' +
  '<table class="cdap-perm-matrix"> ' +
  '<thead><tr><th>Capability</th><th>Employee</th><th>Manager</th><th>Admin</th></tr></thead> ' +
  '<tbody> ' +
  '<tr><td>View own account info</td><td class="cdap-perm-yes">Yes</td><td class="cdap-perm-yes">Yes</td><td class="cdap-perm-yes">Yes</td></tr> ' +
  '<tr><td>View all team members</td><td class="cdap-perm-yes">Yes</td><td class="cdap-perm-yes">Yes</td><td class="cdap-perm-yes">Yes</td></tr> ' +
  '<tr><td>Add / remove team members</td><td class="cdap-perm-no">No</td><td class="cdap-perm-yes">Yes</td><td class="cdap-perm-yes">Yes</td></tr> ' +
  '<tr><td>Edit team member permissions</td><td class="cdap-perm-no">No</td><td class="cdap-perm-yes">Yes</td><td class="cdap-perm-yes">Yes</td></tr> ' +
  '<tr><td>Reset teammate passwords</td><td class="cdap-perm-no">No</td><td class="cdap-perm-no">No</td><td class="cdap-perm-yes">Yes</td></tr> ' +
  '<tr><td>Manually apply a payment</td><td class="cdap-perm-no">No</td><td class="cdap-perm-yes">Yes</td><td class="cdap-perm-yes">Yes</td></tr> ' +
  '<tr><td>Manage subscription &amp; payment method</td><td class="cdap-perm-no">No</td><td class="cdap-perm-no">No</td><td class="cdap-perm-yes">Yes</td></tr> ' +
  '<tr><td>Add / change integrations</td><td class="cdap-perm-no">No</td><td class="cdap-perm-no">No</td><td class="cdap-perm-yes">Yes</td></tr> ' +
  '</tbody> ' +
  '</table> ' +
  '</div> ' +
  '<div class="cdap-card"> ' +
  '<h3>Integrations<span class="cdap-mock-flag">sample</span></h3> ' +
  '<div class="cdap-card-sub">Software connected to your dashboard.</div> ' +
  '<div class="cdap-grid"> ' +
  '<div class="cdap-field"><label>QuickBooks</label><div class="cdap-value">Connected &middot; synced 12 minutes ago</div></div> ' +
  '<div class="cdap-field"><label>CRM</label><div class="cdap-value">Not connected</div></div> ' +
  '</div> ' +
  '<div style="margin-top:14px;"><button class="cdap-btn-outline cdap-btn-sm">Manage integrations</button></div> ' +
  '</div> ' +
  '</div> ' +
  ' ' +
  '</div> ' +
  '</div> ' +
  '<script>(function(){ ' +
  'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}} ' +
  ' ' +
  'var CDAP_TEAM=[ ' +
  '  {name:"Jordan Avery",email:"demo.admin@yourcompany.com",dept:"Collections",office:"Dallas HQ",role:"admin"}, ' +
  '  {name:"Marcus Ojeda",email:"marcus.ojeda@example.com",dept:"Operations",office:"Austin",role:"manager"}, ' +
  '  {name:"Priya Chandran",email:"priya.chandran@example.com",dept:"Collections",office:"Dallas HQ",role:"manager"}, ' +
  '  {name:"Sam Fielding",email:"sam.fielding@example.com",dept:"Accounting",office:"Austin",role:"employee"}, ' +
  '  {name:"Leah Buckner",email:"leah.buckner@example.com",dept:"Collections",office:"Houston",role:"employee"}, ' +
  '  {name:"Reese Alvarado",email:"reese.alvarado@example.com",dept:"Operations",office:"Houston",role:"employee"} ' +
  ']; ' +
  'var CDAP_ROLE_RANK={admin:0,manager:1,employee:2}; ' +
  'var CDAP_ROLE_LABEL={admin:"Admin",manager:"Manager",employee:"Employee"}; ' +
  ' ' +
  'function cdapInitials(name){ ' +
  '  var parts=String(name||"").trim().split(/\\s+/); ' +
  '  return ((parts[0]||"")[0]||"")+((parts[1]||"")[0]||""); ' +
  '} ' +
  ' ' +
  'ready(function(){ ' +
  '  var overlay=document.getElementById("clmsAcctOverlay"); ' +
  '  var trigger=document.getElementById("clmsAcctTriggerBtn"); ' +
  '  if(!overlay||!trigger){return;} ' +
  // The demo dashboard has the same header slot real dashboards use for
  // My Account / Logout; the demo button lives there instead of floating
  // over the tracker.
  '  var gh=document.getElementById("gh-account"); ' +
  '  if(gh){ ' +
  '    var link=gh.querySelector(".gh-account-link"); var lo=document.getElementById("gh-logout-btn"); ' +
  '    if(lo){lo.style.display="none";} ' +
  '    if(link){ link.setAttribute("href","#"); link.setAttribute("role","button"); link.textContent="My Account"; ' +
  '      if(trigger.parentNode){trigger.parentNode.removeChild(trigger);} link.id="clmsAcctTriggerBtn"; trigger=link; } ' +
  '    gh.style.display="flex"; ' +
  '  } ' +
  ' ' +
  '  function openOverlay(){ ' +
  '    overlay.style.display="block"; ' +
  '    document.body.style.overflow="hidden"; ' +
  '  } ' +
  '  function closeOverlay(){ ' +
  '    overlay.style.display="none"; ' +
  '    document.body.style.overflow=""; ' +
  '  } ' +
  '  trigger.addEventListener("click",function(e){ if(e&&e.preventDefault){e.preventDefault();} openOverlay(); }); ' +
  '  var closeBtn=document.getElementById("cdapCloseBtn"); ' +
  '  if(closeBtn){closeBtn.addEventListener("click",closeOverlay);} ' +
  '  window.clmsOpenAccountOverlay=openOverlay; ' +
  '  window.clmsCloseAccountOverlay=closeOverlay; ' +
  ' ' +
  '  var tabs=overlay.querySelectorAll(".cdap-tab"); ' +
  '  tabs.forEach(function(tab){ ' +
  '    tab.addEventListener("click",function(){ ' +
  '      tabs.forEach(function(t){ t.classList.remove("active"); }); ' +
  '      tab.classList.add("active"); ' +
  '      overlay.querySelectorAll(".cdap-panel").forEach(function(p){ p.classList.remove("active"); }); ' +
  '      var panel=document.getElementById("cdap-panel-"+tab.getAttribute("data-tab")); ' +
  '      if(panel){panel.classList.add("active");} ' +
  '    }); ' +
  '  }); ' +
  ' ' +
  '  function populateFilters(){ ' +
  '    var offices={},depts={}; ' +
  '    CDAP_TEAM.forEach(function(u){ offices[u.office]=1; depts[u.dept]=1; }); ' +
  '    var officeSel=document.getElementById("cdapFilterOffice"); ' +
  '    var deptSel=document.getElementById("cdapFilterDept"); ' +
  '    officeSel.innerHTML="<option value=\\"\\">All offices</option>"+Object.keys(offices).sort().map(function(o){return "<option value=\\""+o+"\\">"+o+"</option>";}).join(""); ' +
  '    deptSel.innerHTML="<option value=\\"\\">All departments</option>"+Object.keys(depts).sort().map(function(d){return "<option value=\\""+d+"\\">"+d+"</option>";}).join(""); ' +
  '  } ' +
  ' ' +
  '  function renderTeam(){ ' +
  '    var officeVal=document.getElementById("cdapFilterOffice").value; ' +
  '    var deptVal=document.getElementById("cdapFilterDept").value; ' +
  '    var typeVal=document.getElementById("cdapFilterType").value; ' +
  ' ' +
  '    var rows=CDAP_TEAM.filter(function(u){ ' +
  '      if(officeVal&&u.office!==officeVal) return false; ' +
  '      if(deptVal&&u.dept!==deptVal) return false; ' +
  '      if(typeVal&&u.role!==typeVal) return false; ' +
  '      return true; ' +
  '    }).sort(function(a,b){ ' +
  '      if(CDAP_ROLE_RANK[a.role]!==CDAP_ROLE_RANK[b.role]) return CDAP_ROLE_RANK[a.role]-CDAP_ROLE_RANK[b.role]; ' +
  '      return a.name.localeCompare(b.name); ' +
  '    }); ' +
  ' ' +
  '    var tbody=document.getElementById("cdapTeamRows"); ' +
  '    tbody.innerHTML=""; ' +
  '    var lastRank=-1; ' +
  '    rows.forEach(function(u){ ' +
  '      if(CDAP_ROLE_RANK[u.role]!==lastRank){ ' +
  '        lastRank=CDAP_ROLE_RANK[u.role]; ' +
  '        var divider=document.createElement("tr"); ' +
  '        divider.innerHTML="<td colspan=\\"7\\" class=\\"cdap-section-divider\\">"+CDAP_ROLE_LABEL[u.role]+"s</td>"; ' +
  '        tbody.appendChild(divider); ' +
  '      } ' +
  '      var tr=document.createElement("tr"); ' +
  '      tr.innerHTML= ' +
  '        "<td><div class=\\"cdap-team-name-cell\\"><div class=\\"cdap-avatar\\">"+cdapInitials(u.name)+"</div>"+u.name+"</div></td>"+ ' +
  '        "<td>"+u.email+"</td>"+ ' +
  '        "<td>"+u.dept+"</td>"+ ' +
  '        "<td>"+u.office+"</td>"+ ' +
  '        "<td><span class=\\"cdap-role-pill "+u.role+"\\">"+CDAP_ROLE_LABEL[u.role]+"</span></td>"+ ' +
  '        "<td><button class=\\"cdap-btn-outline cdap-btn-sm\\">Reset password</button></td>"+ ' +
  '        "<td><button class=\\"cdap-btn-outline cdap-btn-sm\\">Edit</button></td>"; ' +
  '      tbody.appendChild(tr); ' +
  '    }); ' +
  '  } ' +
  ' ' +
  '  function renderFreqDays(){ ' +
  '    var grid=document.getElementById("cdapFreqDayGrid"); ' +
  '    if(!grid){return;} ' +
  '    var days=[]; ' +
  '    for(var i=0;i<30;i++){ days.push(i%7!==5&&i%7!==6); } ' +
  '    grid.innerHTML=""; ' +
  '    days.forEach(function(isOn,idx){ ' +
  '      var day=idx+1; ' +
  '      var chip=document.createElement("div"); ' +
  '      chip.className="cdap-freq-day-chip"+(isOn?" on":""); ' +
  '      chip.innerHTML="<span class=\\"cdap-freq-day-num\\">"+day+"</span>"+(isOn?"On":"Off"); ' +
  '      chip.addEventListener("click",function(){ ' +
  '        chip.classList.toggle("on"); ' +
  '        chip.innerHTML="<span class=\\"cdap-freq-day-num\\">"+day+"</span>"+(chip.classList.contains("on")?"On":"Off"); ' +
  '      }); ' +
  '      grid.appendChild(chip); ' +
  '    }); ' +
  '  } ' +
  ' ' +
  '  function populateEscalateAssignee(){ ' +
  '    var sel=document.getElementById("cdapEscalateAssignee"); ' +
  '    if(!sel){return;} ' +
  '    sel.innerHTML=CDAP_TEAM.filter(function(u){return u.role==="admin"||u.role==="manager";}).map(function(u){return "<option>"+u.name+"</option>";}).join(""); ' +
  '  } ' +
  ' ' +
  '  populateFilters(); ' +
  '  renderTeam(); ' +
  '  renderFreqDays(); ' +
  '  populateEscalateAssignee(); ' +
  '  ["cdapFilterOffice","cdapFilterDept","cdapFilterType"].forEach(function(id){ ' +
  '    document.getElementById(id).addEventListener("change",renderTeam); ' +
  '  }); ' +
  '}); ' +
  '})(); ' +
  '</script> ' +
  ' ';

function planForSize(size) {
  if (size === '1-10') return 'starter';
  if (size === '11-50') return 'growth';
  return 'enterprise';
}

function toHex(buf) {
  return Array.from(new Uint8Array(buf)).map(function(b){ return b.toString(16).padStart(2, '0'); }).join('');
}

function fromHex(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return bytes;
}

async function pgFetch(env, method, table, query, body, extraPrefer) {
const url = env.SUPABASE_URL + '/rest/v1/' + table + (query ? ('?' + query) : '');
const headers = {
'apikey': env.SUPABASE_SERVICE_KEY,
'Authorization': 'Bearer ' + env.SUPABASE_SERVICE_KEY,
'Content-Type': 'application/json'
};
let prefer = extraPrefer || '';
if (method === 'POST' || method === 'PATCH') {
prefer = (prefer ? prefer + ',' : '') + 'return=representation';
}
if (prefer) headers['Prefer'] = prefer;
const opts = { method: method, headers: headers };
if (body !== undefined) opts.body = JSON.stringify(body);
const res = await fetch(url, opts);
if (!res.ok) {
const errText = await res.text();
throw new Error('Supabase ' + method + ' ' + table + ' failed: ' + res.status + ' ' + errText);
}
const text = await res.text();
return text ? JSON.parse(text) : null;
}
async function pgSelect(env, table, query) {
const rows = await pgFetch(env, 'GET', table, query);
return rows || [];
}
// Supabase answers at most 1,000 rows per request. The company-wide lists
// (accounts, payments) page through in 1,000-row steps so a workspace with
// years of invoice history is never silently cut off.
//
// The first page is asked for the exact row count; every remaining page is
// then fetched at once (in bounded batches) instead of one after another. For
// a 47,000-invoice company that is ~2 s instead of ~24 s, and there is no
// fixed page cap that could drop rows past it.
const PG_PARALLEL = 16;
async function pgSelectAll(env, table, query, pageSize) {
const size = pageSize || 1000;
const url0 = env.SUPABASE_URL + '/rest/v1/' + table + '?' + query + '&limit=' + size + '&offset=0';
const headers = { 'apikey': env.SUPABASE_SERVICE_KEY, 'Authorization': 'Bearer ' + env.SUPABASE_SERVICE_KEY, 'Prefer': 'count=exact' };
const res0 = await fetch(url0, { headers: headers });
if (!res0.ok) throw new Error('Supabase GET ' + table + ' failed: ' + res0.status + ' ' + (await res0.text()));
const first = (await res0.json()) || [];
// Content-Range: 0-999/47259
const range = String(res0.headers.get('content-range') || '');
const total = parseInt(range.split('/')[1], 10);
if (first.length < size) return first;
let out = first;
if (!isFinite(total) || total <= first.length) {
// No usable count: fall back to walking the pages one at a time.
let offset = size;
for (let guard = 0; guard < 500; guard++) {
const rows = await pgFetch(env, 'GET', table, query + '&limit=' + size + '&offset=' + offset) || [];
out = out.concat(rows);
if (rows.length < size) break;
offset += size;
}
return out;
}
const offsets = [];
for (let o = size; o < total; o += size) offsets.push(o);
const pages = new Array(offsets.length);
for (let i = 0; i < offsets.length; i += PG_PARALLEL) {
const batch = offsets.slice(i, i + PG_PARALLEL);
const got = await Promise.all(batch.map(function (o) { return pgFetch(env, 'GET', table, query + '&limit=' + size + '&offset=' + o); }));
got.forEach(function (rows, j) { pages[i + j] = rows || []; });
}
pages.forEach(function (rows) { out = out.concat(rows); });
// Rows added while the pages were in flight land past the counted total:
// pick them up so nothing is missed.
let offset = size + offsets.length * size;
for (let guard = 0; guard < 20; guard++) {
const rows = await pgFetch(env, 'GET', table, query + '&limit=' + size + '&offset=' + offset) || [];
if (!rows.length) break;
out = out.concat(rows);
if (rows.length < size) break;
offset += size;
}
return out;
}
// Read every matching row of a large table by walking id ranges in parallel.
// pgSelectAll pages with OFFSET under the caller's ORDER BY, so each page of
// a 47k-row tenant made Postgres sort the whole set again (13 s cold for
// /api/accounts). Here the id space is split into PG_PARALLEL ranges and each
// range is walked by primary key (id >= lo, id < hi, ORDER BY id, LIMIT) - an
// index scan with no sort and no offset. Rows come back ordered by id; the
// caller sorts them the way it wants. `query` must not contain order/limit.
async function pgSelectAllById(env, table, query, pageSize) {
const size = pageSize || 1000;
const [lo, hi] = await Promise.all([
pgSelect(env, table, query + '&select=id&order=id.asc&limit=1'),
pgSelect(env, table, query + '&select=id&order=id.desc&limit=1')
]);
const minId = lo && lo[0] ? Number(lo[0].id) : null;
const maxId = hi && hi[0] ? Number(hi[0].id) : null;
if (minId === null || maxId === null) return [];
const lanes = Math.max(1, Math.min(PG_PARALLEL, Math.ceil((maxId - minId + 1) / size)));
const span = Math.ceil((maxId - minId + 1) / lanes);
const walk = async function (from, to) {
const rows = [];
let cursor = from;
for (let guard = 0; guard < 2000 && cursor <= to; guard++) {
const page = await pgFetch(env, 'GET', table, query + '&id=gte.' + cursor + '&id=lte.' + to + '&order=id.asc&limit=' + size) || [];
for (let i = 0; i < page.length; i++) rows.push(page[i]);
if (page.length < size) break;
cursor = Number(page[page.length - 1].id) + 1;
}
return rows;
};
const jobs = [];
for (let i = 0; i < lanes; i++) {
const from = minId + i * span;
const to = Math.min(maxId, from + span - 1);
if (from > maxId) break;
jobs.push(walk(from, to));
}
const parts = await Promise.all(jobs);
let out = [];
parts.forEach(function (p) { out = out.concat(p); });
return out;
}
// Postgres ORDER BY x DESC puts NULLs first; keep that so the API order is
// exactly what the OFFSET-paged query returned.
function descNullsFirst(a, b) {
if (a == null && b == null) return 0;
if (a == null) return -1;
if (b == null) return 1;
return a < b ? 1 : (a > b ? -1 : 0);
}
// How many rows match, without reading them (HEAD + Prefer: count=exact).
async function pgCount(env, table, query) {
const url = env.SUPABASE_URL + '/rest/v1/' + table + '?' + query + '&select=id&limit=1';
const res = await fetch(url, { method: 'HEAD', headers: { 'apikey': env.SUPABASE_SERVICE_KEY, 'Authorization': 'Bearer ' + env.SUPABASE_SERVICE_KEY, 'Prefer': 'count=exact' } });
if (!res.ok) throw new Error('Supabase COUNT ' + table + ' failed: ' + res.status);
const n = parseInt(String(res.headers.get('content-range') || '').split('/')[1], 10);
return isFinite(n) ? n : 0;
}
async function pgSelectOne(env, table, query) {
const rows = await pgSelect(env, table, query);
return (rows && rows[0]) || null;
}
async function pgInsert(env, table, data, prefer) {
const rows = await pgFetch(env, 'POST', table, null, data, prefer);
if (Array.isArray(data)) return rows;
return (rows && rows[0]) || null;
}
async function pgUpdate(env, table, query, data) {
return await pgFetch(env, 'PATCH', table, query, data);
}
async function pgDelete(env, table, query) {
return await pgFetch(env, 'DELETE', table, query);
}
function pgEq(value) { return 'eq.' + encodeURIComponent(value); }

async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const salt = fromHex(saltHex);
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return toHex(bits);
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return toHex(bytes.buffer);
}

function randomSalt() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return toHex(bytes.buffer);
}

function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const out = {};
  header.split(';').forEach(function(part) {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

function slugify(name) {
  const s = String(name).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  return s || 'company';
}

function emailDomain(email) {
  const parts = String(email).toLowerCase().split('@');
  return parts.length === 2 ? parts[1] : '';
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, function(c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}

// Readable plain text for an email we sent, so the dashboard can show the
// message itself without ever rendering stored HTML. Block-level tags become
// line breaks, list items get a bullet, links keep their href, tags are
// dropped and entities are decoded.
function htmlToText(html) {
  if (!html) return '';
  let s = String(html);
  s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
  s = s.replace(/<\s*br\s*\/?\s*>/gi, '\n');
  s = s.replace(/<\s*li[^>]*>/gi, '\n- ');
  s = s.replace(/<\s*a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, function (m, href, inner) {
    const label = inner.replace(/<[^>]*>/g, '').trim();
    if (!label) return href;
    return label.indexOf(href) !== -1 ? label : (label + ' (' + href + ')');
  });
  s = s.replace(/<\s*\/\s*(p|div|tr|h[1-6]|li|table|blockquote|section)\s*>/gi, '\n');
  s = s.replace(/<\s*\/\s*td\s*>\s*<\s*td[^>]*>/gi, ': ');
  s = s.replace(/<[^>]+>/g, '');
  s = s.replace(/&nbsp;/gi, ' ').replace(/&mdash;/gi, '—').replace(/&ndash;/gi, '–')
       .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
       .replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); });
  s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^[\s\n]+|[\s\n]+$/g, '');
  return s;
}
// What the dashboard shows for one sent message. Bodies are stored as the HTML
// we actually sent; bodyText is what gets displayed (escaped, never rendered).
const COMMS_BODY_LIMIT = 20000;
function commsToJson(c, brief) {
  const text = htmlToText(c.body);
  return {
    id: c.id, at: c.sent_at, kind: c.kind, label: commsKindLabel(c.kind), cadenceDay: c.cadence_day,
    recipientRole: c.recipient_role, recipientEmail: c.recipient_email, subject: c.subject,
    status: c.status, error: c.error,
    // The company-wide log carries a trimmed body (enough to show the message
    // at once); the per-account message view returns it in full.
    body: brief ? text.slice(0, 1200) : text, preview: text.slice(0, 160), hasBody: !!text,
    source: c.cadence_day ? 'automation' : 'manual',
    // What rode along (recorded from Dec 2026; older rows have no record).
    attachments: Array.isArray(c.attachments) ? c.attachments : (c.attachments ? [] : null)
  };
}
// Who sent a manual message. invoice_comms has no sender column, but every
// manual send is also logged in user_activity (same account, same moment,
// actor name), so manual rows are matched to the nearest send activity.
async function commsAttachSenders(env, tenantId, comms) {
  const manual = (comms || []).filter(function (c) { return c && c.source === 'manual' && c.at; });
  if (!manual.length) return comms;
  const ids = Array.from(new Set(manual.map(function (c) { return c.accountId; }).filter(function (v) { return v !== undefined && v !== null; })));
  if (!ids.length) return comms;
  let acts = [];
  try {
    acts = await pgSelect(env, 'user_activity', 'tenant_id=' + pgEq(tenantId) +
      '&type=in.(followup,demand,noil)&account_id=in.(' + ids.slice(0, 900).join(',') + ')' +
      '&select=account_id,actor_name,created_at&order=created_at.desc&limit=1000') || [];
  } catch (e) { acts = []; }
  if (!acts.length) return comms;
  const byAccount = {};
  acts.forEach(function (a) { (byAccount[String(a.account_id)] = byAccount[String(a.account_id)] || []).push(a); });
  manual.forEach(function (c) {
    const list = byAccount[String(c.accountId)] || [];
    const t = new Date(c.at).getTime();
    if (!isFinite(t)) return;
    let best = null, bestGap = 120000; // within two minutes of the send
    list.forEach(function (a) {
      const gap = Math.abs(new Date(a.created_at).getTime() - t);
      if (isFinite(gap) && gap < bestGap) { best = a; bestGap = gap; }
    });
    if (best && best.actor_name) c.sentBy = String(best.actor_name);
  });
  return comms;
}
function commsKindLabel(kind) {
  const k = String(kind || '').toLowerCase();
  if (k.indexOf('statement') !== -1) return 'Account Statement';
  if (k.indexOf('noil') !== -1) return 'NOIL';
  if (k.indexOf('demand') !== -1) return 'Demand letter';
  if (k.indexOf('payment') !== -1) return 'Payment email';
  return 'Follow-up';
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE } });
}

function redirectTo(target) {
  const location = target.indexOf('http') === 0 ? target : (SITE_URL + target);
  return new Response(null, { status: 302, headers: { 'Location': location, 'Cache-Control': NO_STORE } });
}

async function injectHelpWidget(response, opts) {
  opts = opts || {};
  const contentType = response.headers.get('Content-Type') || '';
  if (contentType.indexOf('text/html') === -1) return response;
  return new HTMLRewriter()
    .on('body', {
      element: function(el) {
        el.append(HELP_WIDGET_HTML, { html: true });
        el.append(RESET_PASSWORD_SCRIPT, { html: true });
        el.append(DEMO_FIX_SCRIPT, { html: true });
        el.append(CONTACT_FORM_SCRIPT, { html: true });
        el.append(GET_STARTED_FORM_SCRIPT, { html: true });
        el.append(PRICING_LINKS_SCRIPT, { html: true });
        el.append(COMPARE_COPY_SCRIPT, { html: true });
        el.append(ROI_CALC_SCRIPT, { html: true });
        if (!opts.skipDemoPopup) { el.append(DEMO_POPUP_SCRIPT, { html: true }); }
      }
    })
    .on('#tiersRow', {
      element: function(el) {
        el.before(PROCESS_EXPLAINER_HTML, { html: true });
      }
    })
    .transform(response);
}

async function handleDemoDashboard(request, env) {
const assetResponse = await env.ASSETS.fetch(new URL('/dashboard.html', request.url));
let html = await assetResponse.text();
html = html.indexOf('<head>') !== -1
? html.replace('<head>', '<head>' + DEMO_FETCH_ISOLATION_SCRIPT)
: DEMO_FETCH_ISOLATION_SCRIPT + html;
const injected = html.indexOf('</body>') !== -1
? html.replace('</body>', DEMO_ACCOUNT_OVERLAY_SCRIPT + DEMO_TOUR_SCRIPT + DEMO_INTEGRATIONS_SEED_SCRIPT + '</body>')
: html + DEMO_ACCOUNT_OVERLAY_SCRIPT + DEMO_TOUR_SCRIPT + DEMO_INTEGRATIONS_SEED_SCRIPT;
return new Response(injected, {
status: assetResponse.status,
headers: { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': 'public, max-age=300' }
});
}

async function uniqueSlug(env, base) {
// 'base' is the operator's own billing-exempt tenant; no signup may claim it.
if (base === 'base') base = 'base-co';
let slug = base;
let n = 1;
while (true) {
const row = await pgSelectOne(env, 'tenants', 'slug=' + pgEq(slug) + '&select=id');
if (!row) return slug;
n++;
slug = base + '-' + n;
}
}

// ---------------------------------------------------------------------------
// Email branding
// Every message sent from a @claims-collection.net address carries the clAIms
// logo, injected here centrally so all templates get it. The logo is served
// by this worker at /email-logo.png as a stable public URL for mail clients.
// Mail sent through a user's own connected Gmail/Outlook mailbox is genuinely
// from them, so it is intentionally left unbranded.
// ---------------------------------------------------------------------------
const EMAIL_LOGO_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAQgAAADNCAMAAABzeh5+AAAAwFBMVEX///////7+///+//7//v///v7+/v/+/v7+/v39/v3//f/+/f7+/f39/f79/f39/fz9/fv8/fz9/Pz8/P38/Pz8/Pv8+/r7/Pv7+/z7+/v6+/v7+/r6+vr59/Xz8vDv6+Lq38rh3NPf1cLezKrLx7/Lt5KztLPIpmnDnVrAnmGlpaXBm1fAmFG9lU2rlm+UiXRWVlYrLCwcHBwaGhoZGRkYGBgYFxcXGBcXFxgXFxcXFxYWFxYUFRQODg4JCQkDAwNVYQKVAABDrklEQVR42p29CXcaudI/XFgCNWksZkgnE95h8YKNYzvHgE08jsF8/2/1ryptJXX7vuc83LmOzdatUqmWX21gDPB/6V8DwH+BsUb75+Nr/IwRb4s/3FMgXsO31v619Ab8UmP9V9J31eFV/qy7EP6w9KrW/nLW+Hdr/oXf735afkbFm9L0SX85zc/7G4bwq9YQFitvLf0OrafFovma4K6n+H4gLk4+BCFU8fHsssqvj6+iJPkzsqXlybsk8tga/Mf9qyq/TusvQS6Q6wx/xM0Mu5luBbT4zvCb5qvW2fOQLxXaawksJplL8xUcz/FraQ/ETWnzyQI9AUDjvdR1uDCYYWRL/Cd8WgNElkJ6AChBgUAIEFe28SK1+5gm5o7bj9us3IsQqem+yoblxI2FjKEgW6PcDu34y90FCFqCIAWt9ku4S63pwIHbEvFdwAtQ7khr3izindp/h3Kngz8LUN6Yhg4WCsTFb9WOBSA+W9danAJ343gIVPwem7FZzlbyiyBnILkdfk8hrC+wRR3uULtVEQ37A837BZqP4jBIAy2Emk6bxkziBFjaG3FI5H1C3E7PweBuBDQf/C9+E8PN43/Kv88WZOaVKHE5yEQF5PfRdTv+dSXEFq9b+xeJb60NrKcFP8e7jM+679FuMTbbJ/xvCDoS3jruhuIQRvHrT5vOpVcuBqTAVAricQDBC36b04HiK+ffJkgKkRe01xhhq/mrtbWFdIfIE4EqyrFC2AIdaBQW5ySiikdTcHspAfHrhvRh62mN36uHcufcAm3Sw5CkJkCSSOEbe8Y0dlRVk8l4VI3sKAlRfyrlx92Nen0hHnXkSqapNoIAcbVaG7nueHR0WAgrxEw4geRhZYL8s+Xu20IZguRoOj9txUoL67k34erHk1EFxWNgxmOkiPVvLoV3kN38a63TE2LbancUdWBbk6QiCtgh6Wl3zLV2S67pCtbrjCQL/YI6ZFthBERhnqRb1IjyTVbIfzAD/DnBxfqFf58vlsvlBT3w38V87l8Y2vG4D9BxTLys7Au+CLuaZI1JYkWLgw66sCXEXibzMR0Hbbr2MskQLW0QKzQMQGF75aK4B6ayI8srnS8vrq5vbtbrnz/vHh7p8fBwd/dzvb65ub5YLv6i9/Srsc2keTifOi6/w5zTbMTpJEfSUQelIRkVzvj0wp2oEw+zMAghP8vhDCppRnkTFzIeSluTBB/9O0BxUI3HjgZIgvXd46/0QDrIv+6QHtcXC+IOPCeVKYicaKKVO/tfMj7QXhSqxKj4caWFZQJxY8F6aZTbcF3skiuDoAx1st/5ORuMCSjMbG9p9UkSwvwCafDgVo3Lpf2/vr66wpNxdYW/MY94Ej2s19dXCyLAqDLSL6h1MgZ0JgaTCmATUulMFXufRoMSog4Aknpm2yBX3zaXDBmlVPARbGlcB2NDqEL3007wwI+XV0gEt0ZcPx6AObQfQ3do1ndMjZ8318sJPjsaSSGgpXtRWK+8JD4BWhgQ9OeQTQ/yAbVWufxNRqApvUOQ9g6fFQiSwtvEtfycLSwAG+nYM+fjEVHhmtdGNLhaBgpUVTWqUHWOUX7iYzIajwZeii6Jdx75E9fLb3RGMvHrD2YghcoEO1nQ3j1wBySJvchOEAlYB0/CPf9FDxNxglq2LQHoxWNNxIVMpcZ/hb81QG05waeW1zdIhcefazz5vM4RrbliA0Y7qvbD7lSj0Wg8PHPS5PrmJ8uMa/yYGeP7ByDcE7Gj2jsq6QTr6GWBX2Ndem6ggzXnjpER1pZNZrXpcBxK1smMPzCQKY++wX08g+8XNw8oDn/eOCKgyByNSrsR8OhEjwdPsamrETESwOKCGQM/jZpkbAfBSmNhKMSDADICv7o//dfWtQVkFK3TEQOVO7FKyuToQEJp8huhSwoTKkdi3Avn52g14VIW17SO9c0FHYdqMuKF9gv7QJMbKdwB/+uwom9ACUu0eFxf4VeMTS9+UPGC/bnPxDzLAKjlOpk22vthNa9FkXgkrZmYCxJNBN4EGQhlnG4Q9pPOrZdkGDObntsxnQlk7Ycbkv6DSRXuvpfJ5oQb1PEQ+91FglnWuYsrJuc1kUIYcHREa6+0nDBIArWWjkmBntgEVolDFnzkKCIBWgYd5AZ07fyMSMC0nYlRxmeODCjrWOxXpQ+VUBp/w/JlqYn6RIvxxc1PR4qzcTC6a7eoWjtpF4xyFbfXekun5A9/lQgCZraR8J+T1oDCuIBw4ArLo86sVtzKsYEFioZfzM9VxZdS3gABBxgagcLowtM16ajiOyr+Pk/Xq29A3tlZ3C4dHWIJ5UQnrLDzhMXodUkwRKAD/xLMpKMBLpi5NglCUYRXBROcuB76A1vB/HpNd/0dYDJpwT467bmVd+oXFl08Z/a5V6oxCxz80gtksEFvIDElXWf+jjbDYG6DBFO6EEQ6XBA9hcJfCRLRiVlhvCaPKjMy0k2QKLOo9i/Wvx5vLuhM2Dbko7W7sKMxFEdCC4ljo4mMPyqWvXf4xUv847wELgWKA8EPRYlDmjEzM5SR4KjRAXMMx8KWiK5WtXBWPZLrFJPKjC+votmlwH9GNSxvaOMqqCeGoUMIXB75KGqnKPGTI6skjwi1RNY2HhA0SdZXFXxPe0s2YwF/g8k5rU0z8MBnVBHCPxNKMDl4wbIU+DVIhAXy/e6P4a/rB7zVvyC4n+EQQBEKCVqn9iooQzy1uD/p+0yIFI+/kCnw/EHAVKADT+eAA680YLwaWmEZpUIUJPiOkHlfoJnMzFoCeffBnhZ87R94LtBVJHZAS3AwKu5NQxA5/lKO5Zz4lBEYO4zinA55ab0hV1ytfz1coxAe+POkQSDo7AvV3vwegq4dYw+duZJsDa8tPWzREpb8ZYqJUAtIyhZxF6bhUBcePCr5Hh5i3C4mgwUBT0MuH/3dSCDLRqBPOQ8gj67Fa49II/36dbPAy2WGrROKUQOpoGGTwxwEXwKwQ2gFcheb94nIoHysLsoS97IV2HY7ltQb0R3eXY+8iISg3G2CMCUgmeFfWXgnckTUibVOL8KEmQLVB3pDttR6dXS1PI7vXQmI6L8P2AQIOsQ8QIIO4F9SQxPili2YwrYOhXuhqkhZsEjvm9wfA7lgaYprI7Ft/zTdtoqYK7rmYXlR5tgJMwUeD+Hwp6OvM+wAZDSwFdQJvKMS9hhvt442v/I3kCGTpnS53f5WA7h+fLyuYELodNhkG0MkEZW2EHmE/L/ACukWVbA0NS00fn4oNA5JiuvHX9d/ofcBXjYOta2dI2Uzp4VdD6ckyOQZCp+i1pJ4tTs5bhdsPFdFABhsWJk84gnyHsP3G+LWoYUcxDdZqKiIfEBul0e9xqHJzAHWQWl7D7dfwXL9SIIivW0otyoyytDpDu2i8pC7Yk5qqoQj1e7E6E/ci+TpGkhxBPH8GBZ4LOYwsXk0t8DjTYrpZEGP7hivzpAObbLAI9ptcyT9EiZ56N4m8AZkaCx3vNA9AmGwMJl1sFNt6RYNM4PUGiMMwdz7GOP20JEdlRoz+XHgA7RBQFiOWreCrqzjrLuSVtGhDUELSakRnF0zJUYQQ2EeQAzCmgFKMgJCeDgQxOG+YIt4hNbtFIcSrgTpjgnMwvItLe8eLgCNYBnezQKWADLW18K2gjegW1kW/kIRFRZnc2Th6u7uwqvRGOgxUKSuEOCkdDrQ0OFaaRGlsMZ0RWGtsKXTxgpynY/h4gF3Zpz56iaFNlkCioyF/ExLe1YHorQhQuFQeJBQ9ZATL34+XjAj5qEV6CKoj2d8EQEzaawksa216YCmWtBEMoz59/NvcPG4XsBIGunytkAEzYvvHJpWck5npgZk7/BfqFg2LYkSfxm5Tf9L7jCK4I64yuM4UpSr4D6l+45BLoDC6HCP87MRXPy6+ZelN2T5VFHbWe9ZyMycIlFE5zJSF2I0nGVviIqXSTo9XHjgKjgfkMVVWjetWoFJXDjyGQRZg8LJGgEWuKCN1gWsBJnCmxAdRmfjrmCpEZkaNQjZAR545YuBR0512J3Mlcw0lJeWtU67+Q311eOSTgeEjJJa506YyCKo04GPapKdieiG8L6o2ms2pZLYAOjArONjAsvHGzSnCrzDdqQ5gAi4pxCMFHR1nnmUSQitk4lTG5HEMIb5+m5J9qcIjuoYpSrCsiC2NjGEj95DTJ2ILKOlQDFFuhFIM2txdwOV1a1XWkyRPZTMVgAn1Iu1a1Med+1SPVQemB1USIn13KOSKgvwFYkrMhyhBV6tjcSfyAQNyUoSjvXckXKXtA6HvDcy8583hCrGuI7UjVAuxabndeH31pkdqyEgEikJRIfkqJBVGfLKgKy59d/o6bkAEK2PDkiUhsrITDUVb1QX4cJo8aQQEMRIUC56IEtLRcOhWq//MlUri8AWChDKc6VcOqB43kEf2TZ2JCjk8RN/BDW6veubYM15hEFLJ7SAbgBCmFYpRhNypC/ZZOzKg8hFcQZeFgC0lo7n9XpmKhBWTgl8O5pAqY7V0NYdsbMYgtSd+htszmpR86HuuLt25oQW4IvRMXxZ5oJCzDZLWBhAmRETHR6QmUQSbOO1T+AKz6bNNCuU+YlZKCxcz3qTXoRKVZIM4DxQ4QsM4/FPkWwP9nm0Bm0ZNqwgwO8O4Q/XTpFjK1KjO3KFITcooTO1OAVReCdQYdyxPZmL0mFYDBhhWRoZqYg+i80dXS3svLpteRqZPFlk9uCm/Fz0w8HTWV5TsmFUcnu9Wqglr+Vp6DqZ/LrDRAvM3DPVd3S7x/I0+7wz1eJq+CzLR2oE762Dh0JaXyH4MWC7Wkd7awI3N54llKqFMEoODEM8ngWVDWaJLhKnk9yUucOFCSg4ozeCm2v4ZqDlimZoVgfYGaIOWosLi/wmvyUpg/RLnpwuRIj0FqtqfQ1VmafvjQFUIjYip50eRA4vwKc+RuuFMVyFHcgiHYGENmYn6ToRyhbK1WeKiuyWKJaC7SnSlKyM4YcPDp0+PLO9xc+l41DNEe9MG9e+WsCqiJjVJE2H2U7GyKDH1uRZbecD02u9qr9cLwhRVjqmMkVOFIJP6cyyzIWPgizjubA6lKvEqE2K8Lrbdu5jrSBoL3dnKDDX38fBfVUE6QeJGwRo8vQ5j0iLY6MzC6LbkITchbTOnLshKU1fVesaQuoWxdlcllVIltZRn0FH5UF0z2oXFNNpV3ApDruuA8jrtYHK0qzrJE9GcH3thRapnWQVciJFDNFYWQOipakJUK69qNAxMb2QmLNivXyFerufFGc8HHWKJ9l2QrXQBErcQ5YmBjFxhuHlWoAQ4D6m645cbaLEXzdLqGQaXebu6/B5qBNkJNUWqEKgQZFgT4ebzMWQ1t+rzOJmPupB+OYW1ht9cCUd75qSr/xGDUPKnb8B1UrOCdmj0YLzpIz8KzBot6QRLG/GlahOCQZDbbI0XWNKQlgODAonE0qfoCxlcD8ruGbNyRLZffJLukz9ibQlzVzXoVpCF5ALZClfLoFBy0AYpBC5eIJlVHAY0dS9ch55nYwTl4Ys8tSZUTQfOhajdXSXawEH5lUlWT1N0lSwjIfR5GF9ley98FktEjYUwCf6OXiAKmRCa1E5leX0QAbgu/I3PCyWFjv6frPopSRIkXIMznbQbaRc5FDpDELJQuR5kph/pppcL0ajjsKfT5LuvKS0vlIPjFSq8SKhFIj9Me2D9kPDxLMxhyuFEvH1oVcJUS5auHDGhHLWh3Pddds0deVY/o5seqvLBmKOrVt2hrFFcRJcXEDT4WSxDpG2gsSDSc/ZzKKuZWAdHGfWecmSA5B8ZomzTWyI+CCV6i8+ZSNcS1m4ZnmZhAxIYCWhgs4700owgG7FWWyB89kEOTGnfL+qKtsCkjI5A11JEU6rfgnSzeaQfv0lZKGEYgzw9SVKmSzJwiXUZXZBWGwFi6uzSskNMCKQ7d9uExAsXBLj0QpyjJVUSC383asCuFiecZqGbZrG+h82A5EBOiwRSDlcEdtPiAnlqDlvi3E8VTszPCj52tYir9SypcCuPPGyjekFFs0qZAniIsYi3QFLxVQB8PCmiY7SDDgXo9Z5hjtkIIzQNJayZOcXLjhbZpSbTlQi/lX1eo6pdUuGQNQZOuCzRIUasmS7OrODNCGrSog8yhIwX/r9+dWoIqdQS1cEEljl7kFnqTiQxzF1lswkPRQhMfqwnIOlL1qsVqvL+Jj0JNzvk1PrVLk2cJntQ9wkq5NVLe087ZOIRBhDB7FRZ5V5dLaCDUc0U3TWLCdsoTGxdAJSgUQ6HG5V10ITQWk5wjBzy4qa3FaY4F++e2uW90/bj5fd7u1w2B+2C7C54gSJ+qPGvYjGYQp/2AKRyFFbDzHRUmth3mUlbCTmJaoEffP9wiK3pLRbyKo8i0KEEJIWdc8gyp46EpDDH7Zi6BwlOe7xYnPcvbzs35kQXLJVpoN4AwP9gPWw4fxDKIvicvgrlWXoTwFLypbwxfJtbxnl5QKEGQ8gCupb6J9I6FfQquIWUS4twsiZCLR2PJ3BfHt4wcczc0QL89ceMMRtmlMYpuoN/JkBkwfnbBZrzMqo6tyzgGGWdSWw1xjYGc1FFUc0CX1eGasFbdvBiVDKDO2dNALQFWI0OAb4+xSeTs/7fU6IApoiQTSBi8cHdtOMLAMFWeBgM6BIC+OvIz1cps+YDFETMXPnzKZgYy0rqgvfQX0WwyLxLf31rgJqrafm/vTy9uoI8fVcbpXy+pvzzBq4ebhbzz1kqTtRH5EDznCtM3lq2aMCGUdHBRjAH2EFFA0uiqy7uuOyWTl/u8ISZLhbJHF5NZMMrBncfjy/vb28BI4AGYmKDwrV3t39umIHxUppJKo+pLYCbmsQonxl7afve9DOHAAt7FrVjrqB54qgPOo68+ShSzqCzKAQVkWwzoa86VO4Pe72r29MiPMIukAWKKIMq+vHu7vHm6pSRgjmCIl1WCyy24Mspc6qbmXWopQVtU8F0qLpgDF5p42wMJD4sYUybU5Jd1+KiXDa3O17QvwOhHBksibmMvmv+75+vHu4u1v6cFRqkVIk+9l4CM/PjbM4IoikkOVsOi45ozujWcdUsNrXeWW1s0NdSJy47Jr88TrCcCI1SPmk8ZQ+ok0smayJp/gjUzoar54Q7d4ZHput4OLh7uHh7vEaJucmlAmmtTizxNoRVbaNJ9/Go6pn2TxKcVjpP2tfAiZ2mxSl62vhXe9hR0waQGcpl5DlqOcKNss6KRz2jmY7DREiHA3j66CVKmL6FdzgyUBa/Fy4QGlArTMMedBhrxfgl2oFy6Wa0XWHzsm/BTL9EL81pL21al9Mq4JH1rYp76tbJsTxef/2lixL9ISzEBWxxdni5+MDPpy4TNSsbdTDFZUJiwfVgZmyqtEn2CdYdliHmu64mypV9Ui0TGYYauZ0RutbsgZsAdtbJ5ec86a17FMSAu30CxPi7e1P4IicHf05nMDVww0R4gHFZbSedGzZ4o7HeL68+cVV4lSGsJhICImcsQi+B2hAmRzvrR1wx+LDgnCdgqpl6I+LWSQipVXhVxXFOTqgZtpVPEAXoNnjo/E7cEQmhB0hevTfaL1erJ2UuICR8CF1Xr7FJwi1y9o5+RCznWpvcItcF53bXDLSLs6C1aajA1Tw4pyYCAkTtF7yaDs6RmkXY5G4Akhg0WmN57f96/4Y1adQyq6qB42IXzdw/QsJ8fCLomMiJTY1vKH64F5808QdW7FFKqs7VZHpNWiZtAE25vTbMpUysA9y1zA1ATM6fjsw/qdzCWVTG5c6TwWVjqgjxJtzus4h2bcC70R/69dysOSz8bBe+Lz08LJOYXs8Qo9euXxLzcMok0dn2dzOrRyG0I3yEUMLKedOJ/CidqqLUYhQqiFC6R7c1LIpTCveC6XeglKeOvWJNnbkiKLnAi15vr5BQXrzyy9ynMCp3L8fwdUvUi6/OLisU+QvZcvqMpkrGcZpvUk7a+3jnr4gVuSvZUaMFb+BMKhBlNi0kmAyLGfqTOw/fDRsK4UMOG//6tcF/IVeF53/X+tJFnjTJvWfoHeS2YWEGPVSd4J2SCsiqUObWS3ZcaiTKqXQ4RdTpgglf1XHjZGCKLZhSq4fdNkZfJ3vTIj399egPkV/L0eKwQhu7sjbmrO4fEBxWVF9qPX55jYx44QJwRwxGuTp3+2mIjItmvFWaFXzDIU0iy5mdHPZKyItIyuBa8jqR2J8Z6hSrV4o08x8Ys8RTmsk7rWh3IxTY+k42G9OXKLDgQQbtLJKwQSOQGF5zfnMUGYH27SZIP+yeI9WRbfQBUyDZLVUkaFyAC5s7lDY+xBbvqmWVRmLrwBaCYv+b+KIlz9JfZZmGRkRKCpRLlhY/rzjxxLqQSS7BL9HiRATmQrt32kLxCxvChXPm/Ci2mlk4kujOtBGFm7YPFvCf6oX4wnAB7KE6J2J/RYJAaLIw22NGcx/rsc9KoUkSOKOJcC4xIT5vvQ4HY1x4X0POkq3rcdflGqhZwCf5NI7MvVyFM2YPNiXp9GHVoDTpvnqqnin02ljTV4R0ARhSYSg8JwLxqVirjFcoF1NBlLF4hKFxPp7P0vaimxbJY4YJ18eiTgYDEI2ng+nTCmWUoKrPQ60NBObJXX49ZBJC+fN9waX8e+0scmfrutags4g4i1ekpnmh39mvpjPXAcpM5slxWK9jHh9Z60xUZmG47pP5IO7Bbgt+OZ88ceQgsbnN22NoqPx4AnBJ4FWPP1nOpvhD2uIGhbsDxvcsunXXNs30/hKYwUHBFo0TebVTb9HM5OiYbUK5gWoDEg1dMXp5e3TZrPlx2bzdHs5w6/4ZkNVEjAh9t6OCBWUEXu35xUsUDpyCmJ/TPYSWdA3qeRJa3EeBSFG7B3k7ugZapIpPbe8vL29XS1xWdMfsaedJSosLlf4yuUcYDY1Z1k3rEGDPxar+yd63OPH6Tsbfolr28DGXngibZT9SrCrp83hdNw83eODfv142203t+gX/h0q6tjpehXCsujYQ6Lywnmc0FeLuwcvLsdCR4WsY7Y4HryMoN03q/v0uDTn5gdyKN7T7vjxcdxvt08rXErf8X9jYXG/2R6OhwO+xK/IuArx0vx2s9vhbuLO7k/H7eZpNfOQVLC7WBBqWeNhxg3M7zfH02l7vwxbsrzfHg9H/IqnS/IFWORMAyGOAcWGTGKdf1ujSKjcqRsHpwq1AsQmo7VJBQdJWNKdnC1XT8fTx+n0cfw43cPsxwBWG7wlfByOuz3eyuYSGv6iKdin/064Tdu3DyTFB73yjzF98LbauYbb7enwtAxL2Xx8nA4b/JuMB+V6K2jf30VYkchmvOrdPXLZjxkKl+kMn1s8HQ+73fvH8d5MnThiQvx+9XYEpMTysA0Xv1JKCWVMO+9yPogneziMAnuUCDEZeJG1et49P+92uw8kBCw2p8395WI2X642R4qn4A3Cj6G1M7jcHje3yx9msXo64D3ujrtbmEXnoTHzzeFjg2SwKHVIlszobYeP3cqMY8JZ7QhRxz4Nvf8PLjen447Iaik6pYNjAbe7w+55d3qCaS9ils//vb0GQkgQgDG6m8cFbZo/cNXNHTsTGT4TM7sER0wcQ03nsEFC79/fPm4NLna7IuJ8pTu9P76/PO9eiEBmBqt3WiV1iUTabfd4j3t8ZRqrDJCEh80cJYd1xgXKmtX2P6TvbaygrdGsHDrQIxwNPPjbjz8vH5sFElUU+4OdE+Wfn5EQjTvi3vt0HFFlCa/cO3V+d9OrqnBiKnYviSVGfdaIuTNb5YSgG56Zp4/d2+93WtbqsDEw+5fATPP3DCmxe0Ehfbg0/8Lq4wk3eVYhD87msHrZPe9fju+XwTpqBpvT/nhJhAnuFS5ltXt/OazApkR88LiAZ6QGr4H7/oFLayBPSUf2vESuw7tq3LP/OKjuNRJCIIbUVePKbT44td3vzZ0GRXFZBftZ64DmSDvCm0C4XvZlnj9uF4cn9G2omyG1t2hmxCvvSKGNaZb40tQ6AJju8em441egqSzL/fuPHf41FYazxb/uP/ZIiK+ppCilb7u13R/3Ly9/dpdu2yP4zy3bZoTfHx0hgE1skhFOfdpWmOiv9Xreq5JdN2GHA0/HNVQtPLQ/zpwup/pRPe/f39+ej7ebDR4C52OQ2cavvL2+Pb9ewpZeGoRGX41ZHd7f3n/vcJWzISnxxfaw+3gyM2l+KlzK5oMWaUL7bMgKcEkh7p7xynT4Mi/FnQ6i9+HWc4T6HsDbEo9wKP7yMbenR7B0CvTnIiY6JYWbyQiW9nQ3H6+HP/v9brudj5sIENEnl9vjy/5ld7q/382aSQrMwmS2/Xh52+PacbE9PL73p2favKnNEmunk+XWEcLKRtFOFgzGcPny/rxHQflPk5kENrbyW2xRxPxwTzs74tURwu9tKFI6+xuuqRBRVoNOzqTDUXTmygnBN8T7fkCvbne6daUAwUIa0tnYISWO2919TG1zxi9Fpn/TK3M8jfgdm9MLUaXJinNJwD0dltDYcHO1zHNq5hs8lEiIWy8gZG2tB67v8aam7pUmCMtjin2GKmuL/tZNNYI8p//igfWGczjy1tjSjrDOOiPL9eX9Dx142/RgIEiBy0U5+v7+QlJC5L3XlgTLDtn0gPtNXzPc4Fk/buDvPL0JiKnwHahIoOb8KeFksVxBQXPcNLbIGInJyMPFjjmCDTokxMt/6WjEpjLgSmNRVA763u9w/ee+O3zml4ez5SUEVDfxtPRO3fsLGVR0hocR8ORb/YOEcIc4BmjYATrskA4kCht832x7QLIcV/S2c7m5yCtICB0DA7Jobokfwi9HBfmtA1zwHufmPnAE7xiKLBaWE7m96G8p9LcGo8FZSlGicpeIz4xLGNQR4u4hHI2Ikr++v7BVAHK5P7xC2R+JP0G80qCm3TOv4CvIWvPt4Xn/fNgunTWQIi7NaLUE0eEuxXinxG7vSMzDJWHS0BF2Zh9gZb66F70d8Sowy0CyEaP447wzywAF6MMjiYmfy1Qb6I/lRKhPj1k2DhxG9cm0T9kE3t/78+cNNasXEQGFtXD5isfJf8j+aLaU37Q74jnAd/ZEJ4vG8W5t5IwPvqsFMwQua2bzehrIOrtC6G3xgwnxLmVEoFzloakiCPA3wdnO4RjnUpwEyGOA6jz04o7GH8cRJt2vl6MknnjfMwwGCYFH4f2PJwSryZf9/vfH8z06jNMmhRxCAZEr6EiqH3mKloWXZQOlbJ0s0qcGILQG3U0W6eIkGZQG63FVwL2mPzlz4vJhPTfnWT5ZjllCOnp/aLXuNArExTNLIIQofqvhEm/pDxNiRt+BRuj+7Q/KjOOWSNHMBHQjcb14Ajgj6u3PG4mmaVFRLbNpE/T/I0B1zBFWOL4jJypF2SpL2r6xYxKXnD8zyuMkArMMccEfrDX2b+FoBJcIDHhMSHBExIvgEm2w1/2OPwTE5+8vuL+/0WFE33mFb5xOU+2jTcn8MUZiNseX99ffrDwHZc6l6FEXwUx3N/nRcMBon6Ep0UIYP3NOZ3js4lkPv276KV0DTO59hv7PvO3vr0yIJrbYYi3po42/X6SM4C9jQry+OUIM+oC28gm1CJrLL7sdASz3lyQfTKy3Izyi1mmrLaCIeP3zun9+J1/EbbCWBd9Z0WyS6m8OqrMJFRuhy/1wQ9ajNaT+OQHGDDgTU83XhF06h0Ngxr0qA2+9NCOJ+BY4QmYKeEKUR4OlxyXe0X7/7BxQ0I3dnHb7PVpfexQ3b8eP3eYWlfHMel2jB65/NDte3Pnjcod6Z79/9ZYIR4BFhazIj/RWhpMReNHohocy4bPrXxf2e4VeD/5/NLGjkaUJCqPx+K9einBkrVyqZEeMPHLq1PPb7+fk5wXLw10a3RwiBEi3hYXlfv+289QDS2biDklBSvXPHn3044EQJ914RaOqMGLEdfRC/fv6im9/D4RArlAgeh6ArNaMeARxnReWIZ+3Rz0d4LPHkvgBV7yQ7YQzN3zkRZcjxP41EEJ0oWWn6L/fTIgfIMNejSCE85empnk6kNuOp/jt9+uej8j2acFnKiurc7EjVBovv2l795feOw3Ygm0X5UCMhu89IUR/P8Lu1zefPdaM2PkFg1CfKfaZpSYlYSnsfYcSvjoZIduGkIx4Iy4lQvwIVhZBdR/7Z5QT+MpvlLEvx9N25ZVjqP5LV0U9gyr4z3EFtl1RWDTWhSQjXj1HRCVbwc3Pm3XngyYFrJkhHtffe1q4G1WOWXqMiFDypDViMrR1WUu/988sI2TOsCPEmzsaA0+jKczuN8ePtx2ZFHhC0FraHQ7on/Zdk0ediiPNN1i97fa/UQd8rBiLCEyTUieLbhCQWZbJZkD78e4GPn/8lTscJlOfkhBOK/15K2REFJbIjJ4QIkTr1KegHr80/Qpmtdl+HJ93qEvR8Hx72THWZs6yTpbghCWeI2dH/ANnRfl7V614JITjCBszbVFU9v8ajUZVVfVNv1/hf/x/lJij6q+YP9OvRO7QKEOohHr2RyMpLCuSdYgQ32TsE38l9ek+9CNyEZqphvFrVKAvaKTtSRi+40qbvkim5YNC6hO1C1n2T/BPr6vFtC+4g+S/sUG1DwiV+8a+ma3XDCf1qKiob1wP71i6U50tf9KKSYMKu3wsCSGOBtI5qs/UHM4djf1rMKhyGYF2xG9JPbdMjnWtnran4zNKCzwhb3+2S0pyZMxWJ3HVoOdO9Efn3Q5azRBETUp48ru3c4Md4V4feRQfZEUyV9z5WsMxOhwPIn8mtP67EHYEX2zq8zhpTd/kiD3lTiVbC059pjw2crrQ5Nw/n+6D9Igaz06RFguUFiwN3/8QYDPNbGinmrnoYP/8hi7r18F5VTY8E00gXLC7yUxsfmkAqAtufsleI61DRZQihnj4uehZkbp+IdMCaG+nLmtv77g84WQmZD+no5G8ACTEbzTLvfcZy6qiTqAA1+0WHTE0KqisIHxraitJy9qRgtl93Pam5+c9dxSgu6ogAjOv0Q13lvSImnQ5TBK6cn64hNapUJkjwOQRvoblgCYR+nciRKxe9urTEWKapYkyIYLvfh4zvEWeAUqL+dPxjQTFy3HlxbA1oXMsY1eHZ1QvzyfGhc2g1fLNE+4HB1M0NAHOT75Gzwc8R9CRbhRueBICwutZr5c4IiWKeInoXMz9PimAeFqZI/57S0cjCrO/SUYErTHgkJXpS1d6MKBI3dMH2ucvHJvwPfqTT8UhATzyb2hSnduBKmuTAvJpvy7mpteDM3ejrykI7CTHev0dsjSLVo5zzzkcpEErEztheEJc5QbVmyNE00roo6PBhGhAdjpEjiDt+B58jfkKt+dMSBjyGe2cQKh9EiSp0TLlI5jL3TMqFY/V9UxX2xF64+JpcR6OhiCET664CP4jGIDOduJU7OZ90ITu5d6nSdn/niNsdjuNJITM+HFOF9kJzsSGxWYhUs4D7jBrCIVykAMD2X0dIzPWiUuyNg67EDATlW0B1v4Xnp44duINfm9ie/CWgt6uPls0PchqEvnX5d2D16CNl/giLaDynBTUs8dYoteuo/r0BlUiA6VtESH+vLvNxtvf3oagtdxPgsEpgHMLoYsA1DqgCJVdbI/PSIgdatBpbdq1Nezmrl4ugWFup8N+//fi4xrs+y3WN+x952W1dWg/475m5DUoOusTl/QLgiMqiCg5+Rq/k68BoZ2uVJ9NBhmN0OkiG5o/VKHtsKVw30CGPhj0NPfo0L08c2qBz2rVcZziFD1QPBx7FiKzc9OR9DmFJX6z5UgjRbp2IcDDwrn3zYlK10HaCAwBOjXo3d2i1++V4G2GYu/3f4SJbZKtRQGe38HEjumTFmXES8QsK9M025OLP2T1PH0iMrpem5mLcYVOBCFdk2KjL+TwHfACc0rM6gmu0D3DaQq4CWcwsJWTWD4aPnTnb7S+m7s4ZCockrUEIZnmW9Sgo55MFHlwvgaE1T7v//vzwoSQnVODQfXbcYTseNA48Pbdaw3bbD62i7/pKINo/W+II57d8cl6ktlYpoXSlEJIhwPyRNM/62WTaGbIDyc0QrJEkQDMANUJM4qv47iPlKGlU+0gWPuNNShl2c36WX5EyKFKquH3W7CNhMjyWUv7F0+IlELngBmnNWaoFO3m/WNDMY2er+xn9NCh28jJNuSp6qLfdwP3h+Mz4ZCUdfD9b3N+zp03YEAfhtWW8nh8ghoHx9+YENxk1NoJnv0Lz9o+jGbigJg6Sm7uOrBmcfl4BQ2Ns+q508KEqHoSzn/1wlJ4wGxr4akkrPrWwS8RtbSweidQzgMz2m6OpAXx1qRl09jlbv8czCkdq1RFue93XOzp7fn9gISkmMhs+sNa6hNhKXto97ElU25gzlB2T83Tabd//W+/Ry3zFb9jNFii3UxFGYEPlWx7AJDGlFI6DYvL9fzrxHhh6bRGb+ShfiqwfaZgOEX1B31pHc6Mi3Dics0shbmYt1fHl/c/v3enJ0N2RLP9eH45UipJzDo0Q5Shmw+K+U+L7g0CiDn7Acunw+nwvNsdnzcrMXxweb89HTZLYMIQSxF7oSlKiDFKlMZUfbX+dbeoRiMjx8npVi9fVBvfHSFw4TfwD52FSQAzr+G7Sydlq8cRAnm7slbwrjeI9pTIhC8l1wo/hNRDjt6RfWyHzeTp+PHCiVAw/TamXFM7RdbGZw9OBNu6zNKOIAaegM2fDyTFf5RFd8ttIiix73TccOYe6qKK0yBv3192/CC1QY/rh5/I6wDnBvzsCsiqA8X0ETYuvbyklIRQynS3HsFg6Kwxsvkpm4zyVpzfY/1IBvcSXplOZQj1OyHQbCjTa7cj7BXMV1T3BMicnl1SXZ/fd7k5fWyDm6HjkKKWy42kuHzaHk6n4+F4PL7vn3fvp9OJExh/VM6APF9c3lL6Hz5O9Njer5YX61800fV6uRinNp2tqkW66zm9Nz7WF4t/FzS1xk1BXV8sZxSYuUQODA/6+sDCdrhc4UsfJ3dtfGnhL4SS55LQydOJX9nxKzS552nz8nHaUVLefI43vvk4be5/4LlQsSZQDIWSjU0p/Xi2uqe0293r4fBMibcr3PSvPwJKhAflKX/c38ZyxYvvEGsPwVeIQKogok5W+eNifpWXO6ISWRUXCEgqicOn7pcMXOYful8Bu/NAL2x2x3efRkwBL/RCY66tjv2kay1KjLhGqhkSNy6Wl9RBZcF52dNGBL3gfz6ihIQ0fjTWSNf/Px8O2qWri42zLLs+Ybs+wy/Uk9mEp0XSYlYrHjlqG6+MVdF0oSwfNspOpk385vPptCma5VG6+HQ6m9JPynmf2vG3SUXTPMdDX2z1pRYjYbQvRKOkX0uhnvG4Go8nf01o9KU24wl9cjQeTcYVl+RM+Hubxl+n8dWunAVDeaP0pL8Fm051w09NZ/+627JaU2MnULaZpuxu/L0WKleVANKwqJOg+0a9+ffEWm79VBdlDdQx0kPcVnB/PxWOmFpW4kI+vDUW7XN7SUopqcNh5faHtahIS920s5Il3zRSvJhGOjqqa9G5n62AiW3NCZHz54dF4b4vGLZO/Q25lLZj2KGjpp/W44pIIJ000e/TF3OkJo409kSJxuA8P2kYPwbhj/BtdS27Rug0BkXXMsvVtwvRqSGiK7xWomVG7Qtftet2JxoRqXDnCl1RK8up6lA6al2LD4htSayslrDDUOlg87RBLRuUiSGtfpArzwNyxbixHanWpph6nk4wQF1UJRnRKiRgltq/MRWEK+GnKGp9qmtRrM/yvBZ1xK4hY226H1plzqj9tC0udHRvyyiRVQKEjpi6PQQhYI1ZiaVsW6yh1SVFUs/oTxoH+AlEOmuhUgu7svbdTLLWfQXWrazsXtHV06joYdOuOU0iKi/b/GxmQzbcWKUl69SgU8nmneHNYrBAMVdTd1zLQhpBE1rKm1okTfoL61Tokw+/k/lV5dRKWWsGRcInZGe0zEhuladZ05pVq4VQ1lL/ufLhokWbv7aKY0F9szOtspY7vjiSj20qgOQGXyowiLC4rCw5DCi7FRkw1tiiVBPac4DzFoFp+k7W2AJalbcmzXdyTb79IDrIq/2D16sz0e4mkYQuLMz8KhVBu64KkPcD07GNMvVeHPKcb9B62DoOLr9GTLj1oUErKqjb5YcxGA9n+UgH2eatGOJpOwdL5vo+yEC8W3errJvEbJpY4qf91JFUyAaiQZyO4YfauI4dfiYnU6mW7dyzW7LFnYNsJwRFN6c87BqNCuhuyRY7Q1ivZv3A3FQGVfPQc1fi7Dr2ScXl1q5yAeIaaehOIQdFN41MKNqs2VeWXBpbJUF3Y5Z0um3MQfIhNIBKn1F0UKtUtZ2N6I3dfmuSXLo2RVMCm1rn1N6yUl0ck/ZFp0GXOmvaGx2OLLAlO1GJ0QI2T1X3IEu/Go2srcZVNR7ZsR3jo8Lf0YIeT6ox2szjyWhCKVTf0Iae8KsjH/+Fv+auCgndxAkNmq/I7h7zP/gHfWI05mfwL+pL1AzHlj4+MlVl+iPjx69bbk+emgua0MWsNkUTdNeGo5a9i6JZDJ3aLxgcFnRbXaez34P/24PLvMxyvb4Ctsr/r1+jiomc2VgvbUzRLiWBcdGalKcQ0oB12ZlE8wR6cVZmFDLLRsJWZr4Mj4uOx9UnDxp6Z0dw87im7v92cra8/uydF/T//BEvuTiTo83ors4ciKmT+SExWepQokUDNvZWeOptluXX1zpry6dzxMbCZezFljIS5p9RIV/P9dW1WOr1hXPybh7uHpZg6xEQIRwakf4tCNJFCtHI1y9vcdmzmfjN51NFxibNan2n4WFtsoErfaN1ZgxC3i3BLFZDGQS05v/O04RKjPrL9R2VeNX/96MhWpO4/6j6wKfoxPmvkA2fB1q4887qllIPpnacAyCGQIkMnBXnHkLWTnA49tKSfpCopN9INlaVZSFHIANKSJR2KPRI9E3wdw9WfV+ACyORBCQxOh4P6aPjb/R2lrf0PH/RiE4TXgN/2nNO0apGJk63cgEaWN5SlE2HSIXOMuDCPNjUS1eRiaS00Gp5wyFqPqVU0bOB+O5+Zo2Y2smdfYamd6YHaY6F8+fqzPEPvVnRDuzbkWM29PlGA7DD1LTaiXq8P0rVxoPad89wbhse+aFDKoY8rj00Dhdl/4Qh3lO1Sd/HD/y3RigvdsT84pWodg2YossdnKQ0qnvIAllJrsKjY+H2NqWAMWsOua3TGaUR1GFAXd9drheGjRsWUmHwifH9cbXAcSKQEFS9SFjwo521NsMYTfXtLgd5/35KCkjJqeyQ1NL3sdGAKCOzHQ2toT2XSZgZzexpUXXZfroPHT5p0fktmrCKxpv7LoMgct8jhgJZr0nf8XQYEQPwWfVBqIc3T839MlxHi3Ohc61q4jiNuvQXwHQ1O9Vlrku/gdW9T80o7MizPF1Kt5qrqg67+RM0Ix9xGdwAXXq5nr3VF9FP8d7notWpQ5fKXaj2VmuZzyKTYlIXNW4NmM0RauDpEmY2a9pmO5Iy8yqHNNo3EqoWiCE1maEWrDpvMJSbSLZOjqeEyYUzM1k8LVx0VLv+72GDtYkfrVsNDdNVbJaNCHnLmgDJhw68g8vNdHoeM4WEiJXHdSi5ECREKmZdJqBAjBXJHVbtu5Rxrzg/WcHfScAHdJRsuEkuF0LLTnhtpFaL+XQyQCCaNxYdr6JxppNPhFfjMkyQeQ/ZGZQd0bKeXrpMb9cg8PShG0pEKIgfKVyHFs5+GptsTR2+Pms0erlpptY5oq6fXxiJnk/z03Fkjk7GJ4jhjpC7lWVQ1LuQ0wVVjg66gKQQzbGpL4fvIMkhXC08Pp2VnUKsOkwtwgJEbdt9MkHlvZOYre3UblbIEHYIoU0kQxFQCivOlkqgP8R20u0sQGXg02Z9wyncIuHb/pm8El/I1lbL9trOU9bJc1dprnYth4z5jvjBNqw11F0IrTVahlRnlOU2tbFvUDHnElJTLe07f+swRlxINA7EaV1kPEVBkXQ850hvnlJtXdbQSgpkHm8RuiInPGBossIZ01FwrEO3yzCBpS6oDWJ0jw5JP3C5XfwdHArf0UgHkMy3hMz6WNLxVWnsyDAP3etWv8TW7dpmsb3lpOBW+3Thh4BUIzZrxZjtajIATUcooW6bNCnoobUo4m1meFP/8PhXtECV5ik9+RhIXY5E1wAiLV9L75342rZ2yUqLgnN6tgvbBL0qh/FxhlT3pEwjkRMTkiecBFC1kWrEuC7fjp+y2rWsl6xUS3gwNjDVohMwg1V1YEPdyk/wXALKKcYwkSUNljN1ige4pSq/huhlTOmqM8kytmiz4Osl43xPP6S91roN5tqyVMr13o6gu+/NHmtIZTJsMBSmtDfN1yTQ6qBbeHqJF94gNKvzM0CbNkDnWA3f80ULD9yGXv6iGM4iH6KY6BvfZ1Z3RHIgmzUCQePRCu0wpnd67ehtYt/rLw1nqnWMpELHMIgUPoDL5xXJLV30FtXJ5wTZtVXpuMbaN5bNZui5CCjoZFWFWhUrxnrzhQ/3iSfc51Q24SkGKtvHxOpscp8p+3cSjKrIrKi1zgWLG8eUFSdzYovbmEzXaYhpv2DSuFSTRrbETF6R7yXvS0GW7A6FDAsJmfcfK5chDal3aC5Vh4L5lfSrNM9ubEVX41vqkKaghcOWxs7kSUku23CzjRnXzhKvdeqWq8PQuqALmJ4hOqVqP50S6jjeTHDPp1Fc/xsKp8MlNAPIgXcxPEbmU3D4zD+lQcuYehnKcuKzTspTjH/lqV1uTaH5hQXKB356X/bzkSha6oJaoI/KZwXU6QySxFAxzGVNu2F4OWZBeFW8CwuwAB0IcVkyqkQoUul2DBuK0x9nqmnTHdGWszoHjjubgmrKZAP9ZOprdHm0gwR0BuMlntB5bV9HiJaT0s1iu5mZJlfw8czZLyU/0ZxL1T2BGkrh5w0WH49OXlqEB1NM9HwGK2obV7gDDsqBVBEg8oRU6PVaJha0q0tsCkLLdWZl8yQwN/bHj7IJi9HQMhpFHEU8a7OpqRBbUyew3Q+mVNx4UoOf45fmtfYGeC4uj5tYz2FSZCzKBvWJSRaTI7TJXW8QHbdL0Cb8YlMVNVU1nDbUTDKHy7zlDr77OIjA2VCbImbXsQ8gR/7EwdYxh6CWsoMMqcvnzZTSmLWf8KdS8oT2xZYgGlXIeU0So8qn4Mi2uPp/4UihWOC0ATss0T6Tkm4LsnqBXSghSD3iRKDRmb/a1DI3RRdiewqXO1+zyJMgQUMxlLZo4JxDU96e8ByeQh5ymreWMwlB5KnIRmdwf9pYI9uYcRRdt3oLhMGvutRAoGKYMsO2kgFh828XBOsNqI/gbuktiDoT8DrqWlVYYiJpiZZsRZP4QlnqVnyckyOd+pEt6KnB4Akl5o/iCObd4wttpHXe+TsbDQS+LalfsKI71UrVCdkR8HaP6PBK1Uh1ayYVMOwggdvE89onmIFL2qlFRY1/fZj7oXVHJbAPp4R0C2rRs3HtO205X8h2zJJV0j1Rse0/lCHmbLifjqXVOUcxP5DijHkw0i+DmAIBPEAItJLZLXUY8Ca9CUhlPjrVo8Xbsi2/LWW2UPe67VI0uvB3qwR2DeZ/pYol/7jAPTkVcMgVMAxastYcxj6FqDdv39nDAAHaQZaJRYzszKXMi5HQNbTD4XnHDB36XdpMugzFYGO+AaYEA9v5V6o8Ex1ApMjYdplwQhmCmokDIQoJ6ffPUpu2HXtaxo0DhzR8WQ7LTByNLOFzj0Wgu45HAYocrYQ5Z7HxxKtKZyNYqOfV8y00MawGHh6y7GNmHdzl4JQ6N9LCAFwlJHmdwChvlkdaTAEP5fbStUbInA8l+47HmDiANvJsBAjV+RfcGUaOzrEyKgzSBAgp1x2j+JBFf6NtJ0oSwwfqYWcIx7aAjPZ5UVnMQWudC3QuN0Q6fPOTMiDMkMmSIdiUgWxIuZIYUXAzVTvZqwOtNbkKjjLT//KF2mOttiffLbjd7T/YqEXto87TWfN4sb99L621KnJu0dG5dFf0DpoX4dqHArPz4ZOQIe9kxTnGxHs2aQVxv+aTyd9x+io4GEa0+6tdGeSG2vg0XwflaORkTRcTA0GO8osAXYxDyYxn8EOHQsjtH4D759Nmjjw4ZNDapzrEUIfKJaaJlBWqv/ZBJT9dvoY4crNIsoGo5oOOS7tsIxYdSzTnT6fjkwllc7YYFWJbQsKWBdcQga5Q5mG7E5zxYounE51FG0O9QvXo1hzfImVTOpBaRZQin+cO5rPsSMgiMiZk87nwgqbuFPeHE3Vxn5634rygBV5B77a2szmHN3pNK8UxNS6EQXNOB3GH0vl84ASEiuiTiha6XEtL+oTshHJmiZUno24BvbltCj7OBEW2r6VyutP2HmCqCl3jIyjhiloIGFvMBSGFBHXHwYxPzKjhO1F8FksiFGSj4ON0znLIdVeeA5h8DlMLLwthNRCpzxDD7GGIXsq0AEB7d/50PHGBpaw2cF3T87JHW0hjKKcNaSgyE9xtWi7FPH08zUKAyYlGB7aEAeiaRSB4Dx/ykfXlGYlD7UAa2a5kw2sU9bnkzNwHN4qBmzpQK7TdEwqxxoZZXClHNeV3usaJ+RYpiQVpmd4epwZT8+YF0np7SyV6Q3fAdQKi3OxBsqR1VDrJlRJdPbLogUt9oPQiazNn1dZt/QcdxgC0YrMkM5fuRlMbOKH0EiyRV42I4IKofiokFp49HvOAInnB7GD9GVAcock9HRIStYkDGAE6MUT3P9Ye4GKvVjRgCJaY/cSyADGyOpx7G8OrU2aKD6oYDqNuoMhS9+PhhxwXDeBgCHKo3OWyCRlu+FR8OCor51GlSilXWQEym3LoT3GhrQq83SNZbMuqOEUgOW/ye8XQc+iGHIfZKV484fkgUTFrumBACOUQkIszyOALKzwRDlwQGZDZ8NxNh7JIESWDm4shR4+VVneH8kwVYU6T6Qw2SB3b4iaCs2a4DCoIR7ScsyGIoH3YznWVgMvNn9OepebMiO7dIC7jp+ckNx2yiWKOQX3zZjNlMjzzkBXuQhnr14ipGcPykTztlVRywDPF0DrcCSX3OVdDEbqOplSc6edTHgDKxDBf+Uy3IsSnZ+IdHRCYfW3p8jQw3UJ7TFrw+20oipn26fsOrkR/Gi1PDsfo1uAfPya5u0AqA028p5/VZBFzg5ETwss0IqV8ZUjAU5NI8YUMaUWaWm7cbmhMzu0c2MTqZaoyhhPFyMuiMizIhtkPgMXt5gXlDgqHxjclrQUcqb3nrnQIIKuIeRZVXcGLVCoLmvgsKmu/6DaQbKLrmMnMkI9iQ6E3QFBYif8oSNx4UtDwIlzAD1tFdmuh17JUybj2cvy1DR0J6lvwQSRF871x8dRYpxXSbZJzFUtKdZht6dvVyRZQMccuGkzKdEzxhBQiKY0IAIBuWLsuouBBvO1O1K2AOjf84HFr1CfiE/fWNSFwYQByZ6ZTN0GJvwK5oZrGAHE8mylsN9QxuzbTd3WecB5VjPbFx/yLzbt8QIGepTm1pmMquPSfbfkU058CHridNObK0cJ8b1iPnMdzpWRcO5q6VTPjMWzL2w0ywwczVdOAjHMn+DSbeibyAB2OKWEMb9uRZ6JApvnVkEzoz3SjbYeCITTPlzipMy5K0IY2FQ/4jlazuV9x15Gvs39/UH+TvlSBEJJF0GpquKp/dnm/IRoiPy2ibHDAI0nJOh/JCYwsdKFGOprvhSviS6/jvPNCMEA7Ulcma0M+ICR6oCFHDgR72a8zbmJB/H06EDH80DBL3Q4aPC2N5Z/IA0iCsXtxsUIiEPV23NY89qlLjm+SywmGEb3xWn6BzV0wnSr82gcV8rUBiCTS0Aoe0pusCB11sVLahcY19OD95eFx96vLhe2uQllcru6fmAjMQ5eu14PA+0O2m89vqLMwqgjOQdGsF8oIv86qv1RmPhYWh4IyV1z0vcoNcMgbUkCRdm2Z2xerJ0eMj+OOWrU83d/erriRD/X5uL2nMXvb3fuHJ9ct8c7X2LRQ18qrBDFOvq5NEUyVTfRTFDyUDYfQgPTTIYvjQYbQf2aWhgQSaa8UB7BO1ZsZhuE0ISx5w1+O3EDn43g8vO52u+ffz8+Ho+vZ83HYBiKAdQNwoAxFu5B/SrgoJ4e60ERZvFim45cRua5kyXwYb35eks/ceRgIEFW6CBc6WyM0N2mWl7j93MdnfzgeqW/R4f39mSZp8rHhzleGT0Rk3VrGC6PyCB2o40x6CYKJtOoIRkIEo6CtHET7TSh8gtJzYyuy1qIqsigmABGDL2tB+N8hCsnaiYOvi+UlDeikx4ob+sxjB5jGSsGstRJJmlq67iwsa62LjEXhiw61gCy1iCe0YLx2DgR0pAGFKS3UD6WGNrhvMyygVb4BMm3I8pDFDnFJQ27tUGYZcNRSt8wXJxc5Ml2H0F2s50nh1ToUI2gp2U0XJNy2pqA1BF3wkkvDqDkeBdCR5VDWWbaypRxE4CLrRBAadzt1o3xtUMKR0V2kTLuP+ZD1lxAI1o41Le65VyVsJyvZL9Ll9EqcW6RI2iJJhRFFiejKUTcW2mmQWndUf0Gys0weUfIWm8oL/2UTGhdk6PndVPBJ8nKA0bXozOojeaIPgAq56KK8oWVYQJcm6AB3C9Mi7/CiQfRVMtAdf+hwU0xZLFa7sJ7Po4EUnxZfKNtkaRVDoIIkmRtedNEQJZyeyvZ/5NpT6y1bZLF3Kw4rM18KvwNKByoykU/J1vKdVmapCdMXTAl4OCDP+iCCbxLBZfuQFRyImpAvwe2s81BXbmfLIH/G77mFmrc1se34pA4DkmW6hNa6yMQWyfYiZzbCCLH5UZIzof5Lg86yrYrxPw4pkqlesWUXhBZotYgUgGllBZZsmrLN28HOhGAXYYysl09XlhYURALdwhRpEiTUfDhqcSfQNntylheNqiC0zdEioyaesxK6gizYW54RC0UXoXb2U+Zpddhqsq9rJF3h8IGofAuQdap19N5T9hgarxVSkzYG331jMA7fQOyYAj57vdYhaxd0xk7eFK0zn0OgciCaC5g26gLSPov34w/oMOaI2iI+BUGiWJCljkUo2fj+RjrUKplacKePaGvzuWAPYzG0MP9lQj+Ydnajy0UDaEcp/h9ll37vJ6VxCAAAAABJRU5ErkJggg==';
function emailLogoBytes() {
  const bin = atob(EMAIL_LOGO_PNG_B64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function brandEmailHtml(html) {
  const body = String(html || '');
  if (body.indexOf('/email-logo.png') !== -1) return body;
  return '<div style="padding:0 0 18px;">' +
    '<img src="' + SITE_URL + '/email-logo.png" width="132" alt="clAIms" style="display:block;border:0;outline:none;text-decoration:none;max-width:132px;height:auto;">' +
    '</div>' + body;
}

async function sendEmail(env, opts) {
const toAll = Array.isArray(opts.to) ? opts.to.filter(Boolean) : [opts.to];
const to = toAll.join(', '), subject = opts.subject, html = opts.html, kind = opts.kind, tenantId = opts.tenantId, userId = opts.userId, replyTo = opts.replyTo;
const fromAddr = opts.from || FROM_EMAIL;
if (!env.RESEND_API_KEY) {
try {
await pgInsert(env, 'email_log', { to_email: to, subject: subject, kind: kind, tenant_id: tenantId || null, user_id: userId || null, status: 'skipped', error: 'RESEND_API_KEY not configured' });
} catch (e) {}
return { ok: false, skipped: true };
}
try {
const payload = { from: fromAddr, to: toAll, subject: subject, html: brandEmailHtml(html) };
const platformMessageId = newMessageId(String(fromAddr).replace(/^.*</, '').replace(/>$/, ''));
payload.headers = { 'Message-ID': platformMessageId };
if (opts.thread && opts.thread.inReplyTo) { payload.headers['In-Reply-To'] = opts.thread.inReplyTo; payload.headers['References'] = (opts.thread.references || []).concat([opts.thread.inReplyTo]).filter(function (v, i, a) { return v && a.indexOf(v) === i; }).join(' '); }
if (opts.cc && opts.cc.length) payload.cc = opts.cc;
if (opts.attachments && opts.attachments.length) payload.attachments = opts.attachments.map(function (a) { return { filename: a.filename, content: a.base64 }; });
// Replies to anything sent from the clAIms address land in the one inbox we read.
payload.reply_to = replyTo || SUPPORT_EMAIL;
const res = await fetch('https://api.resend.com/emails', {
method: 'POST',
headers: {
'Authorization': 'Bearer ' + env.RESEND_API_KEY,
'Content-Type': 'application/json'
},
body: JSON.stringify(payload)
});
const ok = res.ok;
let errText = '';
if (!ok) errText = await res.text();
await pgInsert(env, 'email_log', { to_email: to, subject: subject, kind: kind, tenant_id: tenantId || null, user_id: userId || null, status: ok ? 'sent' : 'failed', error: ok ? null : errText.slice(0, 500) });
return { ok: ok, messageId: ok ? platformMessageId : null };
} catch (e) {
try {
await pgInsert(env, 'email_log', { to_email: to, subject: subject, kind: kind, tenant_id: tenantId || null, user_id: userId || null, status: 'failed', error: String(e).slice(0, 500) });
} catch (e2) {}
return { ok: false, error: String(e) };
}
}

async function getSessionUser(request, env) {
const cookies = parseCookies(request);
const token = cookies[SESSION_COOKIE];
if (!token) return null;
const row = await pgSelectOne(env, 'sessions',
'token=' + pgEq(token) +
'&select=expires_at,users(id,email,full_name,created_at,role,tenant_id,office,offices,departments,customer_scope,status,email_verified,tenants!users_tenant_id_fkey(slug,company_name,status,integration_status,selected_plan,recommended_plan,stripe_customer_id,offices,departments,integration_mode,settings))'
);
if (!row || !row.users) return null;
if (new Date(row.expires_at) < new Date()) return null;
const u = row.users;
// A removed (disabled) or declined user keeps no access, even with a live cookie.
if (u.status && u.status !== 'active' && u.status !== 'pending_verification' && u.status !== 'pending_payment') return null;
const t = u.tenants || {};
return {
id: u.id,
email: u.email,
full_name: u.full_name,
created_at: u.created_at,
role: u.role,
tenant_id: u.tenant_id,
office: u.office,
// The access limits set in Team settings. These were read from the users
// table but never copied onto the session user, so every request made from
// a live login was filtered by office only: a teammate's customer list and
// multi-office / business limits did not apply (Revolve, Dec 10).
offices: u.offices,
departments: u.departments,
customer_scope: u.customer_scope,
user_status: u.status,
email_verified: u.email_verified,
tenant_slug: t.slug,
company_name: t.company_name,
tenant_status: t.status,
integration_status: t.integration_status,
tenant_offices: t.offices,
tenant_departments: t.departments,
tenant_integration_mode: t.integration_mode || null,
tenant_settings: t.settings || null,
selected_plan: t.selected_plan,
recommended_plan: t.recommended_plan,
stripe_customer_id: t.stripe_customer_id,
expires_at: row.expires_at
};
}

async function handleSupportRequest(request, env) {
  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }

  const name = (body.name || '').trim();
  const email = (body.email || '').trim().toLowerCase();
  const message = (body.message || '').trim();
  const page = String(body.page || '').slice(0, 300);

  if (!name || !email || !message) {
    return json({ ok: false, error: 'Please fill out your name, email, and message.' }, 400);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ ok: false, error: 'Please enter a valid email address.' }, 400);
  }
  if (name.length > 200 || message.length > 4000) {
    return json({ ok: false, error: 'That message is too long.' }, 400);
  }

  const user = await getSessionUser(request, env);

  const notifyHtml =
    '<div style="font-family:sans-serif;max-width:560px;margin:0 auto;">' +
    '<h2>New support request</h2>' +
    '<table style="border-collapse:collapse;width:100%;">' +
    '<tr><td style="padding:4px 8px;font-weight:600;">Name</td><td style="padding:4px 8px;">' + escapeHtml(name) + '</td></tr>' +
    '<tr><td style="padding:4px 8px;font-weight:600;">Email</td><td style="padding:4px 8px;">' + escapeHtml(email) + '</td></tr>' +
    '<tr><td style="padding:4px 8px;font-weight:600;">Page</td><td style="padding:4px 8px;">' + escapeHtml(page) + '</td></tr>' +
    (user ? '<tr><td style="padding:4px 8px;font-weight:600;">Logged in as</td><td style="padding:4px 8px;">' + escapeHtml(user.email) + ' (' + escapeHtml(user.company_name || '') + ')</td></tr>' : '') +
    '</table>' +
    '<p style="white-space:pre-wrap;padding:14px 16px;background:#F5F2EA;border-radius:8px;margin-top:14px;">' + escapeHtml(message) + '</p>' +
    '</div>';
  await sendEmail(env, {
    to: SUPPORT_EMAIL,
    subject: 'Support request from ' + name,
    html: notifyHtml,
    kind: 'support_request',
    replyTo: email,
    tenantId: user ? user.tenant_id : null,
    userId: user ? user.id : null
  });

  const confirmHtml =
    '<div style="font-family:sans-serif;max-width:480px;margin:0 auto;">' +
    '<h2 style="color:#171717;">We got your message</h2>' +
    '<p>Hi ' + escapeHtml(name) + ',</p>' +
    '<p>Thanks for reaching out to clAIms support. A member of our team will reply to this email within one business day.</p>' +
    '<p style="color:#666;font-size:13px;">Your message: &ldquo;' + escapeHtml(message.slice(0, 300)) + '&rdquo;</p>' +
    '</div>';
  await sendEmail(env, { to: email, subject: 'We got your message — clAIms support', html: confirmHtml, kind: 'support_confirmation' });

  return json({ ok: true, message: 'Thanks — we got your message.' });
}

// ILIKE treats % and _ as wildcards, so an address like "%@%.%" would match an
// arbitrary account. Escape them so the value is compared literally.
function likeEscape(value) {
return String(value).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

async function handleForgotPassword(request, env) {
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }

const email = (body.email || '').trim().toLowerCase();
const genericMessage = "If an account exists for that email, we've sent a reset link.";

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
return json({ ok: false, error: 'Please enter a valid email address.' }, 400);
}

const user = await pgSelectOne(env, 'users', 'email=ilike.' + encodeURIComponent(likeEscape(email)) + '&select=*');
if (user) {
// At most one reset email per account per minute, so this cannot be used to
// flood an inbox. The response stays generic either way.
// Invite tokens expire in 7 days, so their inferred issue time is in the future;
// only a reset issued within the last minute counts as a throttle hit.
const issuedAt = user.reset_expires ? (new Date(user.reset_expires).getTime() - RESET_TTL_SECONDS * 1000) : 0;
const sinceIssued = Date.now() - issuedAt;
if (issuedAt && sinceIssued >= 0 && sinceIssued < 60000) {
return json({ ok: true, message: genericMessage });
}
const token = randomToken();
const expires = new Date(Date.now() + RESET_TTL_SECONDS * 1000).toISOString();
await pgUpdate(env, 'users', 'id=' + pgEq(user.id), { reset_token: token, reset_expires: expires });

const resetUrl = SITE_URL + '/?reset_token=' + token + '#login';
const resetHtml =
'<div style="font-family:sans-serif;max-width:480px;margin:0 auto;">' +
'<h2 style="color:#171717;">Reset your password</h2>' +
'<p>Hi ' + escapeHtml(user.full_name || '') + ',</p>' +
'<p>We received a request to reset the password for your clAIms account. Click below to choose a new password.</p>' +
'<p style="margin:28px 0;"><a href="' + resetUrl + '" style="background:#171717;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Reset password</a></p>' +
'<p style="color:#666;font-size:13px;">This link expires in 1 hour. If you did not request this, you can safely ignore this email — your password will not be changed.</p>' +
'</div>';
await sendEmail(env, {
to: user.email,
subject: 'Reset your clAIms password',
html: resetHtml,
kind: 'password_reset',
tenantId: user.tenant_id,
userId: user.id
});
}

return json({ ok: true, message: genericMessage });
}

async function handleMagicLinkRequest(request, env) {
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const email = (body.email || '').trim().toLowerCase();
if (!email) return json({ ok: false, error: 'Email is required' }, 400);
try {
const user = await pgSelectOne(env, 'users', 'email=ilike.' + encodeURIComponent(likeEscape(email)) + '&select=*');
if (user && user.email_verified && user.status !== 'pending_approval' && user.status !== 'rejected' && user.status !== 'disabled') {
const token = randomToken();
const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
await pgInsert(env, 'magic_links', { user_id: user.id, token: token, expires_at: expiresAt });
const link = SITE_URL + '/magic-link?token=' + token;
const magicHtml = '<div style="font-family:Arial,sans-serif;color:#171717;max-width:520px;">' +
'<h2 style="margin:0 0 12px;">Sign in to clAIms</h2>' +
'<p>Click the button below to sign in instantly. This link expires in 15 minutes and can only be used once.</p>' +
'<p style="margin:24px 0;"><a href="' + link + '" style="background:#171717;color:#EDEFF1;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block;">Sign in to clAIms</a></p>' +
'<p style="color:#5B6B73;font-size:13px;">If you did not request this, you can safely ignore this email.</p>' +
'</div>';
await sendEmail(env, { to: user.email, subject: 'Your clAIms sign-in link', html: magicHtml, kind: 'magic_link', tenantId: user.tenant_id, userId: user.id, from: OPERATIONS_FROM_EMAIL });
}
} catch (e) {}
return json({ ok: true, message: "If that email has an account, we've sent a sign-in link." });
}

const MAGIC_LINK_ERROR_HTML = '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign-in link expired — clAIms</title>' + BRAND_FONTS_HEAD + '<style>' + BRAND_BASE_CSS +
'body{margin:0;font-family:' + BRAND_FONT_BODY + ';background:#F5F2EA;color:#171717;display:flex;align-items:center;justify-content:center;min-height:100vh;}' +
'.card{background:#fff;border-radius:12px;padding:40px;max-width:420px;text-align:center;box-shadow:0 10px 30px -8px rgba(23,23,23,0.15);}' +
'h1{font-family:' + BRAND_FONT_DISPLAY + ';font-size:22px;margin:0 0 12px;}' +
'p{color:#5B6B73;font-size:14px;line-height:1.5;}' +
'a{color:#C29B57;font-weight:600;text-decoration:none;}' +
'</style></head><body><div class="card"><h1>This sign-in link has expired</h1><p>Sign-in links are one-time use and expire after 15 minutes. Head back and request a new one.</p><p><a href="/?login=1">Return to clAIms</a></p></div></body></html>';



async function handleMagicLinkVerify(request, env) {
const url = new URL(request.url);
const token = url.searchParams.get('token') || '';
const errResp = function(status) {
return new Response(MAGIC_LINK_ERROR_HTML, { status: status, headers: { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': NO_STORE } });
};
if (!token) return errResp(400);
try {
const row = await pgSelectOne(env, 'magic_links', 'token=' + pgEq(token) + '&select=*');
if (!row || row.used_at || new Date(row.expires_at) < new Date()) return errResp(400);
const user = await pgSelectOne(env, 'users', 'id=' + pgEq(row.user_id) + '&select=*');
if (!user) return errResp(400);
await pgUpdate(env, 'magic_links', 'id=' + pgEq(row.id), { used_at: new Date().toISOString() });
const sessionToken = randomToken();
const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
await pgInsert(env, 'sessions', { token: sessionToken, user_id: user.id, expires_at: expiresAt });
const cookie = SESSION_COOKIE + '=' + sessionToken + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + SESSION_TTL_SECONDS;
return new Response(null, {
status: 302,
headers: { 'Location': '/dashboard', 'Set-Cookie': cookie, 'Cache-Control': NO_STORE }
});
} catch (e) {
return errResp(500);
}
}

async function handleResetPasswordPage(request, env) {
const url = new URL(request.url);
const token = url.searchParams.get('token') || '';
let userEmail = '';
let valid = false;
if (token) {
try {
const row = await pgSelectOne(env, 'users', 'reset_token=' + pgEq(token) + '&select=email,reset_expires');
if (row && (!row.reset_expires || new Date(row.reset_expires) > new Date())) {
userEmail = row.email;
valid = true;
}
} catch (e) {}
}
const escToken = token.replace(/[^a-zA-Z0-9]/g, '');
const escEmail = String(userEmail || '').replace(/"/g, '&quot;');
const body = valid ? (
'<div class="card">' +
'<h1>Set Up Your Password</h1>' +
'<p class="sub">Create a password for your clAIms account.</p>' +
'<div class="row"><label>Email</label><input id="rp-email" type="email" value="' + escEmail + '" readonly></div>' +
'<div class="row"><label>Password</label><input id="rp-password" type="password" placeholder="At least 8 characters"></div>' +
'<div class="row"><label>Confirm Password</label><input id="rp-confirm" type="password" placeholder="Re-enter password"></div>' +
'<button id="rp-submit" onclick="clmsSubmitReset()">Set Password</button>' +
'<div id="rp-msg" class="msg"></div>' +
'<script>' +
'const CLMS_TOKEN = "' + escToken + '";' +
'async function clmsSubmitReset(){' +
' const email = document.getElementById("rp-email").value.trim();' +
' const password = document.getElementById("rp-password").value;' +
' const confirmPassword = document.getElementById("rp-confirm").value;' +
' const msg = document.getElementById("rp-msg");' +
' const btn = document.getElementById("rp-submit");' +
' if(!password || password.length < 8){ msg.textContent = "Password must be at least 8 characters."; msg.className = "msg err"; return; }' +
' if(password !== confirmPassword){ msg.textContent = "Passwords do not match."; msg.className = "msg err"; return; }' +
' btn.disabled = true; btn.textContent = "Saving...";' +
' try {' +
' const res = await fetch("/api/reset-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: CLMS_TOKEN, email: email, password: password, confirmPassword: confirmPassword }) });' +
' const data = await res.json();' +
' if(!data.ok){ msg.textContent = data.error || "Unable to set password."; msg.className = "msg err"; btn.disabled = false; btn.textContent = "Set Password"; return; }' +
' msg.textContent = "Password set! Redirecting to login..."; msg.className = "msg ok";' +
' setTimeout(function(){ window.location.href = "/?login=1"; }, 1800);' +
' } catch(err) { msg.textContent = "Unable to set password."; msg.className = "msg err"; btn.disabled = false; btn.textContent = "Set Password"; }' +
'}' +
'<' + '/script>'
) : (
'<div class="card">' +
'<h1>Link invalid or expired</h1>' +
'<p class="sub">This password setup link is no longer valid. Ask an admin to resend your invite, or use Forgot Password on the login page.</p>' +
'<a class="btn-link" href="/">Return to clAIms</a>' +
'</div>'
);
const html = '<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
'<title>Set Your Password &middot; clAIms</title>' + BRAND_FONTS_HEAD +
'<style>' + BRAND_BASE_CSS +
'body{margin:0;font-family:' + BRAND_FONT_BODY + ';background:#F5F2EA;color:#171717;display:flex;align-items:center;justify-content:center;min-height:100vh;}' +
'.card{background:#fff;max-width:400px;width:calc(100% - 48px);padding:32px;border-radius:12px;box-shadow:0 10px 30px rgba(23,23,23,0.12);}' +
'h1{font-family:' + BRAND_FONT_DISPLAY + ';font-size:20px;margin:0 0 6px;}' +
'.sub{color:#5B6B73;font-size:13px;margin:0 0 20px;}' +
'.row{margin-bottom:14px;}' +
'label{display:block;font-size:12px;font-weight:600;color:#5B6B73;margin-bottom:4px;text-transform:uppercase;letter-spacing:0.04em;}' +
'input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #DCE2E0;border-radius:8px;font-size:14px;}' +
'input[readonly]{background:#F5F6F5;color:#5B6B73;}' +
'button{width:100%;padding:12px;background:#171717;color:#EDEFF1;border:none;border-radius:8px;font-weight:700;font-size:14px;cursor:pointer;margin-top:6px;}' +
'button:disabled{opacity:0.6;cursor:default;}' +
'.msg{margin-top:14px;font-size:13px;}' +
'.msg.err{color:#B23A2E;}' +
'.msg.ok{color:#2F7A6B;}' +
'.btn-link{display:inline-block;margin-top:16px;color:#C29B57;font-weight:600;text-decoration:none;}' +
'</style></head><body>' + body + '</body></html>';
return new Response(html, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
}

async function handleResetPassword(request, env) {
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }

const token = (body.token || '').trim();
const password = body.password || '';
const confirmPassword = body.confirmPassword || '';

if (!token) {
return json({ ok: false, error: 'Missing reset token.' }, 400);
}
if (!password || password.length < 8) {
return json({ ok: false, error: 'Password must be at least 8 characters.' }, 400);
}
if (password !== confirmPassword) {
return json({ ok: false, error: 'Passwords do not match.' }, 400);
}

const user = await pgSelectOne(env, 'users', 'reset_token=' + pgEq(token) + '&select=*');
if (!user) {
return json({ ok: false, error: 'That reset link is invalid or has already been used.' }, 400);
}
if (!user.reset_expires || new Date(user.reset_expires) < new Date()) {
return json({ ok: false, error: 'That reset link has expired. Please request a new one.' }, 400);
}

const providedEmail = (body.email || '').trim().toLowerCase();
if (providedEmail && user.email && providedEmail !== String(user.email).toLowerCase()) {
return json({ ok: false, error: 'Email does not match this invite link.' }, 400);
}

const salt = randomSalt();
const passwordHash = await hashPassword(password, salt);
// Using the emailed link proves control of the mailbox, so it doubles as verification.
await pgUpdate(env, 'users', 'id=' + pgEq(user.id), { password_hash: passwordHash, salt: salt, reset_token: null, reset_expires: null, email_verified: true });
await pgDelete(env, 'sessions', 'user_id=' + pgEq(user.id));
// A password change does not grant access an account does not have.
if (user.status === 'pending_approval' || user.status === 'rejected' || user.status === 'disabled') {
const why = user.status === 'pending_approval'
? "Your password is set. Your access is still pending approval from your company's admin."
: (user.status === 'rejected' ? 'Your password is set, but your access request was declined. Contact your company admin.' : 'Your password is set, but this account has been removed from its team. Contact your company admin.');
return json({ ok: true, message: why, redirect: '/?login=1' });
}

try {
if (user.invited_by && !user.invite_completed_at) {
const nowIso = new Date().toISOString();
await pgUpdate(env, 'users', 'id=' + pgEq(user.id), { invite_completed_at: nowIso });
const inviter = await pgSelectOne(env, 'users', 'id=' + pgEq(user.invited_by) + '&select=email');
if (inviter && inviter.email) {
const notifyHtml = '<div style="font-family:Arial,sans-serif;color:#171717;max-width:520px;">' +
'<h2 style="margin:0 0 12px;">New user added</h2>' +
'<p>' + escapeHtml(user.full_name || user.email) + ' (' + escapeHtml(user.email) + ') has finished setting up their clAIms account as a ' + escapeHtml(user.role) + (user.office ? (' on the ' + escapeHtml(OFFICE_LABELS[user.office] || user.office) + ' team') : '') + '.</p>' +
'</div>';
await sendEmail(env, { to: inviter.email, subject: 'NEW USER ADDED - clAIms', html: notifyHtml, kind: 'new_user_added', tenantId: user.tenant_id, userId: user.invited_by, from: OPERATIONS_FROM_EMAIL });
}
}
} catch (notifyErr) {}

// The token proved control of the mailbox and every prior session was just
// cleared, so issue a fresh one and drop them straight into the dashboard.
const newSessionToken = randomToken();
const newSessionExpires = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
await pgInsert(env, 'sessions', { token: newSessionToken, user_id: user.id, expires_at: newSessionExpires });
const newSessionCookie = SESSION_COOKIE + '=' + newSessionToken + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + SESSION_TTL_SECONDS;
return new Response(JSON.stringify({ ok: true, message: 'Password updated successfully.', redirect: '/dashboard' }), {
status: 200,
headers: { 'Content-Type': 'application/json', 'Set-Cookie': newSessionCookie, 'Cache-Control': NO_STORE }
});
}

async function handleSignup(request, env) {
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }

const fullName = (body.fullName || '').trim();
const email = (body.email || '').trim().toLowerCase();
const password = body.password || '';
const confirmPassword = body.confirmPassword || '';
const companyName = (body.companyName || '').trim();
const address = (body.address || '').trim();
const city = (body.city || '').trim();
const state = (body.state || '').trim();
const zip = (body.zip || '').trim();
const companySize = (body.companySize || '').trim();
const currentCrm = (body.currentCrm || '').trim().slice(0, 60);
const currentAccounting = (body.currentAccounting || '').trim().slice(0, 60);
const currentSoftwareOther = (body.currentSoftwareOther || '').trim().slice(0, 200);

if (!fullName || !email || !password || !companyName || !companySize) {
return json({ ok: false, error: 'Please fill out all required fields.' }, 400);
}
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
return json({ ok: false, error: 'Please enter a valid email address.' }, 400);
}
if (password.length < 8) {
return json({ ok: false, error: 'Password must be at least 8 characters.' }, 400);
}
if (password !== confirmPassword) {
return json({ ok: false, error: 'Passwords do not match.' }, 400);
}
if (!body.agreeToTerms) {
return json({ ok: false, error: 'You must agree to the Terms & Conditions to create an account.' }, 400);
}

const existingUser = await pgSelectOne(env, 'users', 'email=ilike.' + encodeURIComponent(likeEscape(email)) + '&select=id,email,full_name,email_verified,verification_expires,tenant_id');
if (existingUser) {
// An unverified account whose link has lapsed gets a fresh verification email
// instead of being locked out forever behind "already exists".
if (!existingUser.email_verified) {
const freshToken = randomToken();
const freshExpires = new Date(Date.now() + VERIFICATION_TTL_SECONDS * 1000).toISOString();
await pgUpdate(env, 'users', 'id=' + pgEq(existingUser.id), { verification_token: freshToken, verification_expires: freshExpires });
const reVerifyUrl = SITE_URL + '/api/verify-email?token=' + freshToken;
await sendEmail(env, { to: existingUser.email, subject: 'Verify your email for clAIms', kind: 'verify_email', tenantId: existingUser.tenant_id, userId: existingUser.id,
html: '<div style="font-family:sans-serif;max-width:480px;margin:0 auto;"><h2 style="color:#171717;">Verify your email</h2>' +
'<p>Hi ' + escapeHtml(existingUser.full_name || '') + ',</p><p>Here is a fresh verification link for your clAIms account.</p>' +
'<p style="margin:28px 0;"><a href="' + reVerifyUrl + '" style="background:#171717;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Verify email</a></p>' +
'<p style="color:#666;font-size:13px;">This link expires in 24 hours.</p></div>' });
return json({ ok: true, message: 'That email is already registered but not yet verified - we just sent a new verification link.', resent: true });
}
return json({ ok: false, error: 'An account with this email already exists.' }, 409);
}

const domain = emailDomain(email);
const isPersonalDomain = PERSONAL_EMAIL_DOMAINS.has(domain);

const salt = randomSalt();
const passwordHash = await hashPassword(password, salt);
const verificationToken = randomToken();
const verificationExpires = new Date(Date.now() + VERIFICATION_TTL_SECONDS * 1000).toISOString();

let tenant = null;
let isNewTenant = false;
let userRole = 'admin';
let userStatus = 'pending_verification';

if (!isPersonalDomain) {
tenant = await pgSelectOne(env, 'tenants', 'domain=' + pgEq(domain) + '&select=*');
}

if (tenant) {
userRole = 'user';
userStatus = 'pending_approval';
} else {
isNewTenant = true;
const recommendedPlan = planForSize(companySize);
const slug = await uniqueSlug(env, slugify(companyName));
tenant = await pgInsert(env, 'tenants', {
slug: slug, company_name: companyName, domain: isPersonalDomain ? null : domain,
address: address, city: city, state: state, zip: zip, company_size: companySize,
recommended_plan: recommendedPlan, status: 'pending_verification',
current_crm: currentCrm || null, current_accounting: currentAccounting || null,
current_software_other: currentSoftwareOther || null
});
}

const acceptedAt = new Date().toISOString();
const acceptedIp = request.headers.get('CF-Connecting-IP') || '';
let insertedUser;
try {
insertedUser = await pgInsert(env, 'users', {
tenant_id: tenant.id, email: email, password_hash: passwordHash, salt: salt,
role: userRole, status: userStatus, email_verified: false,
verification_token: verificationToken, verification_expires: verificationExpires,
full_name: fullName, terms_accepted_at: acceptedAt, terms_accepted_ip: acceptedIp, terms_version: 'v4'
});
} catch (insertErr) {
// Never leave a company record with no admin behind a failed signup.
if (isNewTenant) { try { await pgDelete(env, 'tenants', 'id=' + pgEq(tenant.id)); } catch (e2) {} }
throw insertErr;
}
const userId = insertedUser.id;

if (isNewTenant) {
await pgUpdate(env, 'tenants', 'id=' + pgEq(tenant.id), { admin_user_id: userId });
}

const verifyUrl = SITE_URL + '/api/verify-email?token=' + verificationToken;
const verifyHtml =
'<div style="font-family:sans-serif;max-width:480px;margin:0 auto;">' +
'<h2 style="color:#171717;">Verify your email</h2>' +
'<p>Hi ' + escapeHtml(fullName) + ',</p>' +
'<p>Thanks for signing up for clAIms' + (isNewTenant ? '' : ' — ' + escapeHtml(tenant.company_name)) + '. Click below to verify your email and continue setup.</p>' +
'<p style="margin:28px 0;"><a href="' + verifyUrl + '" style="background:#171717;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Verify email</a></p>' +
'<p style="color:#666;font-size:13px;">This link expires in 24 hours. If you did not request this, you can ignore this email.</p>' +
'</div>';
await sendEmail(env, { to: email, subject: 'Verify your email for clAIms', html: verifyHtml, kind: 'verify_email', tenantId: tenant.id, userId: userId });

const notifyHtml =
'<div style="font-family:sans-serif;max-width:560px;margin:0 auto;">' +
'<h2>New Create Account submission</h2>' +
'<table style="border-collapse:collapse;width:100%;">' +
'<tr><td style="padding:4px 8px;font-weight:600;">Full name</td><td style="padding:4px 8px;">' + escapeHtml(fullName) + '</td></tr>' +
'<tr><td style="padding:4px 8px;font-weight:600;">Email</td><td style="padding:4px 8px;">' + escapeHtml(email) + '</td></tr>' +
'<tr><td style="padding:4px 8px;font-weight:600;">Company</td><td style="padding:4px 8px;">' + escapeHtml(companyName) + '</td></tr>' +
'<tr><td style="padding:4px 8px;font-weight:600;">Address</td><td style="padding:4px 8px;">' + escapeHtml(address) + ', ' + escapeHtml(city) + ', ' + escapeHtml(state) + ' ' + escapeHtml(zip) + '</td></tr>' +
'<tr><td style="padding:4px 8px;font-weight:600;">Company size</td><td style="padding:4px 8px;">' + escapeHtml(companySize) + '</td></tr>' +
'<tr><td style="padding:4px 8px;font-weight:600;">Recommended plan</td><td style="padding:4px 8px;">' + escapeHtml(tenant.recommended_plan || 'n/a') + '</td></tr>' +
'<tr><td style="padding:4px 8px;font-weight:600;">Current CRM</td><td style="padding:4px 8px;">' + escapeHtml(currentCrm || 'not provided') + '</td></tr>' +
'<tr><td style="padding:4px 8px;font-weight:600;">Current accounting</td><td style="padding:4px 8px;">' + escapeHtml(currentAccounting || 'not provided') + '</td></tr>' +
(currentSoftwareOther ? ('<tr><td style="padding:4px 8px;font-weight:600;">Software detail</td><td style="padding:4px 8px;">' + escapeHtml(currentSoftwareOther) + '</td></tr>') : '') +
'<tr><td style="padding:4px 8px;font-weight:600;">Signup type</td><td style="padding:4px 8px;">' + (isNewTenant ? 'New company (' + escapeHtml(tenant.slug) + ')' : 'Joined existing company: ' + escapeHtml(tenant.company_name) + ' (pending admin approval)') + '</td></tr>' +
'</table>' +
'</div>';
await sendEmail(env, { to: NOTIFY_EMAIL, subject: 'New signup: ' + companyName + ' (' + email + ')', html: notifyHtml, kind: 'signup_notification', tenantId: tenant.id, userId: userId });

return json({ ok: true, message: 'Check your email to verify your account.', joinedExisting: !isNewTenant });
}

async function handleGetStarted(request, env) {
  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }

  const fullName = (body.fullName || '').trim();
  const email = (body.email || '').trim().toLowerCase();
  const companyName = (body.companyName || '').trim();
  const address = (body.address || '').trim();
  const city = (body.city || '').trim();
  const state = (body.state || '').trim();
  const zip = (body.zip || '').trim();
  const companySize = (body.companySize || '').trim();
const currentCrm = (body.currentCrm || '').trim().slice(0, 60);
const currentAccounting = (body.currentAccounting || '').trim().slice(0, 60);
const currentSoftwareOther = (body.currentSoftwareOther || '').trim().slice(0, 200);
  const desiredPlan = (body.desiredPlan || '').trim();
  const topicLabel = (body.topicLabel || '').trim();
  const details = (body.details || '').trim();
  const message = (body.message || '').trim();

  // The marketing contact form sends name/email only; the fuller Get Started
  // payload also carries company, plan and terms. Accept both shapes.
  if (!fullName || !email) {
    return json({ ok: false, error: 'Please enter your name and work email.' }, 400);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ ok: false, error: 'Please enter a valid email address.' }, 400);
  }
  if (desiredPlan && ['starter', 'growth', 'enterprise'].indexOf(desiredPlan) === -1) {
    return json({ ok: false, error: 'Please select a valid plan.' }, 400);
  }
  // Terms only apply to the plan-selecting flow, not a general enquiry.
  if (desiredPlan && !body.agreeToTerms) {
    return json({ ok: false, error: 'You must agree to the Terms & Conditions to continue.' }, 400);
  }

  const notifyHtml =
    '<div style="font-family:sans-serif;max-width:560px;margin:0 auto;">' +
    '<h2>New Get Started submission</h2>' +
    '<table style="border-collapse:collapse;width:100%;">' +
    '<tr><td style="padding:4px 8px;font-weight:600;">Full name</td><td style="padding:4px 8px;">' + escapeHtml(fullName) + '</td></tr>' +
    '<tr><td style="padding:4px 8px;font-weight:600;">Email</td><td style="padding:4px 8px;">' + escapeHtml(email) + '</td></tr>' +
    '<tr><td style="padding:4px 8px;font-weight:600;">Company</td><td style="padding:4px 8px;">' + escapeHtml(companyName) + '</td></tr>' +
    '<tr><td style="padding:4px 8px;font-weight:600;">Address</td><td style="padding:4px 8px;">' + escapeHtml(address) + ', ' + escapeHtml(city) + ', ' + escapeHtml(state) + ' ' + escapeHtml(zip) + '</td></tr>' +
    '<tr><td style="padding:4px 8px;font-weight:600;">Company size</td><td style="padding:4px 8px;">' + escapeHtml(companySize) + '</td></tr>' +
    '<tr><td style="padding:4px 8px;font-weight:600;">Desired plan</td><td style="padding:4px 8px;">' + escapeHtml(desiredPlan) + '</td></tr>' +
    '</table>' +
    '</div>';
  const softwareRow = function (label, value) {
    return value ? ('<tr><td style="padding:4px 8px;font-weight:600;">' + label + '</td><td style="padding:4px 8px;">' + escapeHtml(value) + '</td></tr>') : '';
  };
  const softwareRows = softwareRow('Current CRM', currentCrm) +
    softwareRow('Current accounting', currentAccounting) +
    softwareRow('Other systems', currentSoftwareOther);
  const extraRows = softwareRows +
    (topicLabel ? '<tr><td style="padding:4px 8px;font-weight:600;">Asking about</td><td style="padding:4px 8px;">' + escapeHtml(topicLabel) + '</td></tr>' : '') +
    (details ? '<tr><td style="padding:4px 8px;font-weight:600;">Details</td><td style="padding:4px 8px;">' + escapeHtml(details) + '</td></tr>' : '') +
    (message ? '<tr><td style="padding:4px 8px;font-weight:600;">Message</td><td style="padding:4px 8px;">' + escapeHtml(message) + '</td></tr>' : '');
  const leadHtml = extraRows ? notifyHtml.replace('</table>', extraRows + '</table>') : notifyHtml;
  const result = await sendEmail(env, {
    to: SALES_EMAIL,
    subject: 'NEW LEAD ' + (companyName || fullName),
    html: leadHtml,
    kind: 'get_started_lead'
  });

  return json({ ok: true, message: 'Thanks — our team will be in touch shortly.', emailSent: !!result.ok });
}

async function handleThankYou(request, env) {
  return injectHelpWidget(new Response(THANK_YOU_HTML, { headers: { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': NO_STORE } }));
}

async function handleAccountPage(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) {
    return new Response(null, {
      status: 302,
      headers: { 'Location': new URL('/', request.url).toString() + '?login=1', 'Cache-Control': NO_STORE }
    });
  }
  const accountHtml = withTenantTheme(ACCOUNT_PAGE_HTML, user);
  return injectHelpWidget(new Response(accountHtml, { headers: { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': NO_STORE } }), { skipDemoPopup: true });
}

const SUBSCRIPTION_PAGE_HTML = `<!doctype html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Manage Subscription — clAIms</title>
<link rel="icon" href="/favicon.ico">${BRAND_FONTS_HEAD}
<style>
${BRAND_BASE_CSS}
*{box-sizing:border-box;}
body{margin:0;font-family:${BRAND_FONT_BODY};background:#F5F2EA;color:#171717;}
.sub-topbar{background:#171717;color:#fff;padding:16px 28px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;}
.sub-brand{font-weight:700;font-size:18px;letter-spacing:.02em;}
.sub-back{color:#D8D4C8;text-decoration:none;font-size:13.5px;font-weight:600;}
.sub-back:hover{color:#fff;}
.sub-wrap{max-width:760px;margin:0 auto;padding:32px 24px 80px;}
.sub-wrap h1{font-size:22px;margin:0 0 6px;}
.sub-wrap .sub-lede{color:#615D53;font-size:13.5px;margin:0 0 24px;}
.sub-card{background:#fff;border:1px solid #E5E0D2;border-radius:14px;padding:22px 24px;margin-bottom:18px;box-shadow:0 12px 30px -18px rgba(23,23,23,0.15);}
.sub-card h3{margin:0 0 4px;font-size:16px;}
.sub-card .sub-card-sub{font-size:12.5px;color:#615D53;margin-bottom:16px;}
.plan-banner{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;background:#171717;color:#fff;border-radius:14px;padding:20px 24px;margin-bottom:18px;}
.plan-label{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#B7BCD4;font-weight:700;}
.plan-name{font-size:22px;font-weight:700;margin-top:4px;}
.plan-feature-list{margin:0;padding-left:20px;}
.plan-feature-list li{font-size:13.5px;color:#3B3A35;margin-bottom:7px;line-height:1.5;}
.btn-dark{background:#171717;color:#fff;border:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:8px;cursor:pointer;}
.btn-dark:hover{opacity:.88;}
.btn-dark:disabled{opacity:.5;cursor:default;}
.btn-outline{background:none;color:#171717;border:1.5px solid #E5E0D2;font-weight:600;font-size:13px;padding:9px 17px;border-radius:8px;cursor:pointer;}
.btn-outline:hover{border-color:#C29B57;color:#C29B57;}
.btn-rust{background:#B23A2E;color:#fff;border:none;font-weight:600;font-size:13px;padding:10px 18px;border-radius:8px;cursor:pointer;}
.btn-rust:hover{opacity:.88;}
.sub-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:6px;}
.sub-banner{border-radius:12px;padding:16px 18px;font-size:13.5px;line-height:1.6;margin-bottom:18px;}
.sub-banner.warn{background:#FCEFD9;color:#7A4E12;border:1px solid #EEDDB6;}
.sub-banner.info{background:#EFE7F6;color:#4A2E70;border:1px solid #DFD0F0;}
.sub-banner.err{background:#F7E2DF;color:#6E3B3B;border:1px solid #EBC7C0;}
.sub-restricted{background:#FBFAF6;border:1px dashed #E5E0D2;border-radius:12px;padding:32px 24px;text-align:center;color:#8A8578;font-size:13.5px;line-height:1.6;}
.sub-modal-backdrop{position:fixed;inset:0;background:rgba(23,23,23,0.55);display:none;align-items:center;justify-content:center;z-index:999;padding:20px;}
.sub-modal-backdrop.open{display:flex;}
.sub-modal{background:#fff;border-radius:14px;padding:26px;max-width:420px;width:100%;}
.sub-modal h4{margin:0 0 10px;}
.sub-modal p{font-size:13.5px;color:#3B3A35;line-height:1.6;margin:0 0 16px;}
.sub-modal-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:6px;}
.sub-note{font-size:11.5px;color:#8A8578;margin-top:10px;line-height:1.5;}
.sub-loading{color:#8A8578;font-size:13.5px;padding:40px 0;text-align:center;}
</style></head><body>
<div class="sub-topbar">
<div class="sub-brand">clAIms</div>
<a class="sub-back" href="/account">&larr; Back to Account</a>
</div>
<div class="sub-wrap" id="subWrap">
<div class="sub-loading">Loading your subscription…</div>
</div>

<div class="sub-modal-backdrop" id="cancelModalBackdrop">
<div class="sub-modal">
<h4>Cancel subscription?</h4>
<p id="cancelModalText">Your plan will stay active through the end of the current billing period. After that, it will not renew and your team will lose access to clAIms.</p>
<div class="sub-modal-actions">
<button class="btn-outline" id="cancelModalNo">Never mind</button>
<button class="btn-rust" id="cancelModalYes">Cancel subscription</button>
</div>
</div>
</div>

<div class="sub-modal-backdrop" id="upgradeModalBackdrop">
<div class="sub-modal">
<h4>Request an upgrade</h4>
<p id="upgradeModalText">We'll notify your clAIms account team to upgrade your plan and handle proration on your next invoice. They'll follow up by email shortly.</p>
<div class="sub-modal-actions">
<button class="btn-outline" id="upgradeModalNo">Never mind</button>
<button class="btn-dark" id="upgradeModalYes">Send request</button>
</div>
</div>
</div>

<script>
(function(){
function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}
var PLAN_FEATURES={
  starter:{name:"Starter",next:"growth",features:["2–3 user seats","1 integration","Autonomous cadence & AI drafting","Accounts Receivable & aging reports","Email support"]},
  growth:{name:"Growth",next:"enterprise",features:["5–8 user seats","QuickBooks, Dash, Salesforce, NetSuite, and more","Everything in Starter","Invoiced MTD & Collected reporting by office","Priority support"]},
  enterprise:{name:"Enterprise",next:null,features:["Unlimited seats","All integrations","Everything in Growth","Multi-office & multi-entity support","Dedicated account manager"]}
};
function fmtDate(iso){
  if(!iso) return null;
  try{ var d=new Date(iso); return d.toLocaleDateString("en-US",{month:"long",day:"numeric",year:"numeric"}); }catch(e){ return null; }
}
ready(function(){
  var wrap=document.getElementById("subWrap");
  var me=null, subInfo=null;

  fetch("/api/me",{credentials:"same-origin"}).then(function(r){return r.json();}).then(function(data){
    if(!data||!data.ok){ window.location.href="/?login=1"; return; }
    if(data.role!=="admin"){ window.location.href="/account"; return; }
    me=data;
    return fetch("/api/subscription",{credentials:"same-origin"}).then(function(r){return r.json();});
  }).then(function(info){
    if(!info) return;
    if(!info.ok){ wrap.innerHTML="<div class=\\"sub-banner err\\">We couldn't load your subscription right now. Please refresh, or contact us if this keeps happening.</div>"; return; }
    subInfo=info;
    render();
  }).catch(function(){
    wrap.innerHTML="<div class=\\"sub-banner err\\">We couldn't load your subscription right now. Please refresh, or contact us if this keeps happening.</div>";
  });

  function render(){
    var plan=subInfo.plan||"growth";
    var info=PLAN_FEATURES[plan]||PLAN_FEATURES.growth;
    var isEnterprise=(plan==="enterprise");
    var sub=subInfo.subscription;
    var html="";

    html+="<h1>Manage Subscription</h1><p class=\\"sub-lede\\">Review your plan, update it, or cancel future billing.</p>";

    if(sub&&sub.cancelAtPeriodEnd){
      var d=fmtDate(sub.currentPeriodEnd);
      html+="<div class=\\"sub-banner warn\\">Your subscription is set to cancel"+(d?(" on <b>"+d+"</b>"):"")+". You'll keep access until then. Changed your mind? <button class=\\"btn-outline\\" id=\\"reactivateBtn\\" style=\\"margin-left:8px;\\">Keep my subscription</button></div>";
    }

    html+="<div class=\\"plan-banner\\"><div><div class=\\"plan-label\\">Current plan</div><div class=\\"plan-name\\">"+info.name+"</div></div></div>";

    html+="<div class=\\"sub-card\\"><h3>Plan features</h3><ul class=\\"plan-feature-list\\">"+info.features.map(function(f){return "<li>"+f+"</li>";}).join("")+"</ul></div>";

    if(subInfo.hasBilling){
      var status=(sub&&sub.status)?String(sub.status).replace(/_/g," "):null;
      var renew=sub?fmtDate(sub.currentPeriodEnd):null;
      html+="<div class=\\"sub-card\\"><h3>Billing</h3><div style=\\"font-size:13.5px;color:#3B3A35;line-height:1.7;\\">"+(status?("Status: <b style=\\"text-transform:capitalize;\\">"+status+"</b><br>"):"")+(renew?((sub&&sub.cancelAtPeriodEnd?"Access ends ":"Next renewal ")+"<b>"+renew+"</b><br>"):"")+"Card and invoices are managed securely through Stripe.</div><div style=\\"margin-top:12px;\\"><button class=\\"btn-outline\\" id=\\"updatePaymentBtn\\">Update payment method</button></div><div id=\\"portalMsg\\" style=\\"display:none;font-size:12.5px;color:#B3261E;margin-top:8px;\\"></div></div>";
    }

    if(!subInfo.hasBilling){
      html+="<div class=\\"sub-banner info\\">No billing account is on file for this company yet, so there's nothing to cancel. Once you complete checkout, you'll be able to manage your subscription here.</div>";
    } else if(isEnterprise){
      html+="<div class=\\"sub-restricted\\">Enterprise plans are managed by your dedicated account team. <a href=\\"mailto:info@claims-collection.net\\">Contact us</a> to make changes to your plan.</div>";
    } else {
      html+="<div class=\\"sub-actions\\">";
      if(info.next){
        html+="<button class=\\"btn-dark\\" id=\\"upgradeBtn\\">Upgrade to "+(PLAN_FEATURES[info.next]?PLAN_FEATURES[info.next].name:"the next plan")+"</button>";
      }
      if(sub&&!sub.cancelAtPeriodEnd){
        html+="<button class=\\"btn-outline\\" id=\\"cancelBtn\\">Cancel subscription</button>";
      }
      html+="</div>";
      html+="<div class=\\"sub-note\\">Cancelling stops your next automatic payment. Your plan stays active through the end of the current billing period.</div>";
    }

    wrap.innerHTML=html;
    wireActions();
  }

  function openUpdatePaymentMethod(){
    var btn=document.getElementById("updatePaymentBtn");
    var msg=document.getElementById("portalMsg");
    if(btn){ btn.disabled=true; btn.textContent="Opening Stripe…"; }
    if(msg){ msg.style.display="none"; }
    fetch("/api/billing-portal",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:"{}"})
      .then(function(r){ return r.json(); })
      .then(function(d){
        if(d&&d.ok&&d.url){ window.location.href=d.url; return; }
        if(btn){ btn.disabled=false; btn.textContent="Update payment method"; }
        if(msg){ msg.textContent=(d&&d.error)||"Unable to open the billing portal right now."; msg.style.display="block"; }
      })
      .catch(function(){
        if(btn){ btn.disabled=false; btn.textContent="Update payment method"; }
        if(msg){ msg.textContent="Unable to open the billing portal right now."; msg.style.display="block"; }
      });
  }

  function wireActions(){
    var cancelBtn=document.getElementById("cancelBtn");
    var upgradeBtn=document.getElementById("upgradeBtn");
    var reactivateBtn=document.getElementById("reactivateBtn");
    var payBtn=document.getElementById("updatePaymentBtn");
    if(payBtn){ payBtn.addEventListener("click",openUpdatePaymentMethod); }
    if(cancelBtn){ cancelBtn.addEventListener("click",function(){ openModal("cancelModalBackdrop"); }); }
    if(upgradeBtn){ upgradeBtn.addEventListener("click",function(){ openModal("upgradeModalBackdrop"); }); }
    if(reactivateBtn){ reactivateBtn.addEventListener("click",function(){ doReactivate(reactivateBtn); }); }
  }

  function openModal(id){ document.getElementById(id).classList.add("open"); }
  function closeModal(id){ document.getElementById(id).classList.remove("open"); }

  document.getElementById("cancelModalNo").addEventListener("click",function(){ closeModal("cancelModalBackdrop"); });
  document.getElementById("upgradeModalNo").addEventListener("click",function(){ closeModal("upgradeModalBackdrop"); });

  document.getElementById("cancelModalYes").addEventListener("click",function(){
    var btn=document.getElementById("cancelModalYes");
    btn.disabled=true; btn.textContent="Cancelling…";
    fetch("/api/subscription/cancel",{method:"POST",credentials:"same-origin"}).then(function(r){return r.json();}).then(function(res){
      btn.disabled=false; btn.textContent="Cancel subscription";
      closeModal("cancelModalBackdrop");
      if(res&&res.ok){
        subInfo.subscription=subInfo.subscription||{};
        subInfo.subscription.cancelAtPeriodEnd=true;
        subInfo.subscription.currentPeriodEnd=res.cancelAt;
        render();
      } else {
        alert((res&&res.error)||"We couldn't cancel your subscription. Please try again or contact us.");
      }
    }).catch(function(){
      btn.disabled=false; btn.textContent="Cancel subscription";
      alert("We couldn't cancel your subscription. Please try again or contact us.");
    });
  });

  document.getElementById("upgradeModalYes").addEventListener("click",function(){
    var btn=document.getElementById("upgradeModalYes");
    btn.disabled=true; btn.textContent="Sending…";
    fetch("/api/subscription/upgrade-request",{method:"POST",credentials:"same-origin"}).then(function(r){return r.json();}).then(function(res){
      btn.disabled=false; btn.textContent="Send request";
      closeModal("upgradeModalBackdrop");
      if(res&&res.ok){
        alert("Request sent — our team will follow up by email to complete your upgrade.");
      } else {
        alert((res&&res.error)||"We couldn't send your upgrade request. Please email us directly.");
      }
    }).catch(function(){
      btn.disabled=false; btn.textContent="Send request";
      alert("We couldn't send your upgrade request. Please email us directly.");
    });
  });

  function doReactivate(btn){
    btn.disabled=true; btn.textContent="Restoring…";
    fetch("/api/subscription/reactivate",{method:"POST",credentials:"same-origin"}).then(function(r){return r.json();}).then(function(res){
      if(res&&res.ok){
        subInfo.subscription.cancelAtPeriodEnd=false;
        render();
      } else {
        btn.disabled=false; btn.textContent="Keep my subscription";
        alert((res&&res.error)||"We couldn't undo the cancellation. Please contact us.");
      }
    }).catch(function(){
      btn.disabled=false; btn.textContent="Keep my subscription";
      alert("We couldn't undo the cancellation. Please contact us.");
    });
  }
});
})();
<\/script>
</body></html>`;

async function stripeRequest(env, method, path, params) {
  if (!env.STRIPE_SECRET_KEY) return { ok: false, error: 'Stripe is not configured for this environment.' };
  const opts = { method: method, headers: { 'Authorization': 'Bearer ' + env.STRIPE_SECRET_KEY } };
  // Accept paths with or without a leading slash ('invoices' and '/invoices').
  let url = 'https://api.stripe.com/v1' + (String(path).charAt(0) === '/' ? path : '/' + path);
  if (params) {
    const form = new URLSearchParams();
    Object.keys(params).forEach(function (k) { if (params[k] !== undefined && params[k] !== null) form.append(k, params[k]); });
    if (method === 'GET') {
      url += '?' + form.toString();
    } else {
      opts.headers['Content-Type'] = 'application/x-www-form-urlencoded';
      opts.body = form.toString();
    }
  }
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) return { ok: false, error: (data && data.error && data.error.message) || 'Stripe request failed.', status: res.status };
  return { ok: true, data: data };
}

async function getActiveStripeSubscription(env, customerId) {
  const active = await stripeRequest(env, 'GET', '/subscriptions', { customer: customerId, status: 'active', limit: 1 });
  if (!active.ok) return active;
  if (active.data.data && active.data.data[0]) return { ok: true, data: active.data.data[0] };
  const trialing = await stripeRequest(env, 'GET', '/subscriptions', { customer: customerId, status: 'trialing', limit: 1 });
  if (trialing.ok && trialing.data.data && trialing.data.data[0]) return { ok: true, data: trialing.data.data[0] };
  return { ok: true, data: null };
}

async function handleTransactions(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false }, 401);
  if (!user.stripe_customer_id) return json({ ok: true, transactions: [] });
  const result = await stripeRequest(env, 'GET', 'invoices', { customer: user.stripe_customer_id, limit: '24' });
  if (!result || !result.ok || !result.data || !result.data.data) {
    return json({ ok: true, transactions: [] });
  }
  const transactions = result.data.data.map(function (inv) {
    let dateLabel = '';
    try {
      const ts = (inv.status_transitions && inv.status_transitions.paid_at) || inv.created;
      dateLabel = new Date(ts * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (e) {}
    const firstLine = inv.lines && inv.lines.data && inv.lines.data[0];
    return {
      dateLabel,
      desc: (firstLine && firstLine.description) || inv.description || 'Subscription',
      amount: (inv.amount_paid != null ? inv.amount_paid : inv.total) / 100,
      status: inv.status,
      url: inv.hosted_invoice_url || null
    };
  });
  return json({ ok: true, transactions });
}


function officeScopeClause(user) {
  return (user.role === 'admin') ? '1=1' : 'office = ?';
}

async function handleIntegrationsList(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
const rows = await pgSelect(env, 'integrations', 'tenant_id=' + pgEq(user.tenant_id) + '&select=id,provider,status,connected_at,last_synced_at,config_json&order=id.desc');
const departments = resolveDepartments(user.tenant_departments);
const list = (rows || []).map(function (r) {
const out = { id: r.id, provider: r.provider, status: r.status, connected_at: r.connected_at, last_synced_at: r.last_synced_at };
const cfg = r.provider === QBO_PROVIDER ? qboParseConfig(r.config_json) : null;
if (cfg && cfg.oauth) {
out.quickbooks = true; out.realmId = cfg.realmId || null; out.companyName = cfg.companyName || null; out.environment = cfg.environment || null;
out.department = cfg.department || null; out.departmentLabel = cfg.department && departments[cfg.department] ? departments[cfg.department] : null;
out.importing = !!(r.status === 'connected' && cfg.import && cfg.import.phase !== 'done'); out.imported = (cfg.import && cfg.import.imported) || 0;
out.needsReconnect = !!(cfg.needsReconnect || (r.status === 'connected' && cfg.environment && cfg.environment !== (qboSandbox(env) ? 'sandbox' : 'production')));
out.lastError = r.status === 'connected' ? (cfg.lastError || null) : null;
out.disconnectedSince = r.status === 'connected' ? null : (r.last_synced_at || r.connected_at || null);
out.tieout = cfg.tieout || null;
}
return out;
});
return json({ ok: true, integrations: list, departments: departments });
}

async function handleIntegrationConnect(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
if (!canSelfServeIntegrations(user)) return json({ ok: false, code: 'concierge', error: CONCIERGE_INTEGRATION_MSG }, 403);
let body;
try { body = await request.json(); } catch (e) { body = {}; }
const mode = selfServeIntegrationMode(user);
// A QuickBooks-only company always connects the one provider; the company's
// own QuickBooks credential travels with the row so the sync agent can pull
// with nothing but the clAIms key.
const provider = mode ? SELF_SERVE_INTEGRATION_MODES[mode] : (body.provider || 'accounting').toString().slice(0, 60);
const credential = String(body.credential == null ? '' : body.credential).trim().slice(0, 500);
const realmId = String(body.realmId == null ? '' : body.realmId).trim().slice(0, 80);
if (mode && !credential) return json({ ok: false, error: 'Paste your ' + provider + ' API key to connect.' }, 400);
const apiKey = randomToken();
const existing = await pgSelectOne(env, 'integrations', 'tenant_id=' + pgEq(user.tenant_id) + '&provider=' + pgEq(provider) + '&select=id,status');
const connLimits = planLimitsFor(user);
if (user.tenant_slug !== 'base' && connLimits.integrations != null && (!existing || existing.status !== 'connected')) {
const connectedCount = await countIntegrationsConnected(env, user.tenant_id);
if (connectedCount >= connLimits.integrations) {
return json({ ok: false, error: 'Your ' + connLimits.name + ' plan includes ' + connLimits.integrations + ' integration' + (connLimits.integrations === 1 ? '' : 's') + '. Disconnect one or upgrade your plan to connect more.', code: 'plan_limit' }, 403);
}
}
const nowIso = new Date().toISOString();
const rowPatch = { status: 'connected', api_key: apiKey, connected_at: nowIso };
if (mode) {
// Sealed with the same envelope encryption as connected-mailbox tokens when
// the master key is configured; otherwise stored as pasted.
let storedCredential = credential;
if (encryptionReady(env)) { try { storedCredential = await encryptSecret(env, credential); } catch (e) { storedCredential = credential; } }
rowPatch.config_json = JSON.stringify({ provider: mode, credential: storedCredential, encrypted: storedCredential !== credential, realmId: realmId || null, updatedAt: nowIso, updatedBy: user.email });
}
if (existing) {
await pgUpdate(env, 'integrations', 'id=' + pgEq(existing.id), rowPatch);
} else {
await pgInsert(env, 'integrations', Object.assign({ tenant_id: user.tenant_id, provider: provider }, rowPatch));
}
if (mode) {
try { await pgUpdate(env, 'tenants', 'id=' + pgEq(user.tenant_id) + '&or=(integration_status.is.null,integration_status.eq.not_started)', { integration_status: 'in_progress' }); } catch (e) {}
}
return json({ ok: true, provider, apiKey, syncUrl: SITE_URL + '/api/integrations/accounting/sync', sourceUrl: SITE_URL + '/api/integrations/source', mode: mode || null });
}

// What a sync agent needs to pull from the company's accounting system, in
// exchange for the clAIms integration key alone: the credential the admin
// pasted on the dashboard plus the vocabulary (offices, departments) to map
// records into. Never served to a browser session - bearer key only.
async function handleIntegrationSource(request, env) {
const authHeader = request.headers.get('Authorization') || '';
const match = authHeader.match(/^Bearer\s+(.+)$/i);
if (!match) return json({ ok: false, error: 'Missing bearer token' }, 401);
const integration = await pgSelectOne(env, 'integrations', 'api_key=' + pgEq(match[1].trim()) + '&status=' + pgEq('connected') + '&select=id,tenant_id,provider,config_json,last_synced_at');
if (!integration) return json({ ok: false, error: 'Invalid or inactive integration key' }, 401);
const hold = await integrationBillingHold(env, integration.tenant_id);
if (hold) return hold;
const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(integration.tenant_id) + '&select=id,company_name,offices,departments,integration_mode');
let cfg = {};
try { cfg = integration.config_json ? JSON.parse(integration.config_json) : {}; } catch (e) { cfg = {}; }
if (!cfg || typeof cfg !== 'object') cfg = {};
let credential = cfg.credential || null;
if (credential) { const opened = await decryptSecret(env, credential); if (opened === null) return json({ ok: false, error: 'Stored credential cannot be decrypted on this deployment' }, 500); credential = opened; }
return json({
ok: true,
provider: integration.provider,
mode: selfServeIntegrationMode(tenant) || null,
company: tenant ? tenant.company_name : null,
credential: credential,
realmId: cfg.realmId || null,
offices: resolveOffices(tenant ? tenant.offices : null),
departments: resolveDepartments(tenant ? tenant.departments : null),
syncUrl: SITE_URL + '/api/integrations/accounting/sync',
lastSyncedAt: integration.last_synced_at || null
});
}

async function handleIntegrationDisconnect(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
if (!canSelfServeIntegrations(user)) return json({ ok: false, code: 'concierge', error: CONCIERGE_INTEGRATION_MSG }, 403);
let body;
try { body = await request.json(); } catch (e) { body = {}; }
const id = parseInt(body.id, 10);
if (!id) return json({ ok: false, error: 'Missing id' }, 400);
const qboConn = (await qboLoadConns(env, 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id)))[0];
if (qboConn) { await qboDisconnect(env, qboConn); return json({ ok: true }); }
await pgUpdate(env, 'integrations', 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id), { status: 'disconnected' });
return json({ ok: true });
}

async function handleIntegrationRequest(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { body = {}; }
const provider = String((body && body.provider) || '').trim().slice(0, 80);
const note = String((body && body.note) || '').trim().slice(0, 500);
if (!provider) return json({ ok: false, error: 'Tell us which system you would like connected.' }, 400);
const html = '<div style="font-family:sans-serif;max-width:540px;">' +
'<h2>Integration request</h2>' +
'<p><b>' + escapeHtml(user.company_name || user.tenant_slug || 'Unknown company') + '</b> asked for <b>' + escapeHtml(provider) + '</b> to be connected.</p>' +
'<p>Requested by ' + escapeHtml(user.full_name || user.email) + ' (' + escapeHtml(user.email) + '), role ' + escapeHtml(user.role || '') + '.</p>' +
(note ? '<p>Note: ' + escapeHtml(note) + '</p>' : '') +
'<p style="font-size:12px;color:#666;">Set it up at ' + SITE_URL + '/admin/onboarding</p>' +
'</div>';
await sendEmail(env, { to: SUPPORT_EMAIL, subject: 'Integration request: ' + provider + (user.company_name ? (' - ' + user.company_name) : ''), html: html, kind: 'integration_request', tenantId: user.tenant_id, userId: user.id, replyTo: user.email });
return json({ ok: true });
}

// Turns what an accounting/CRM sync says about payments into invoice_payments
// rows and keeps the account's paid_amount / status / paid_at in step with them.
//
// Accepts either or both of:
//   raw.payments      - itemised list [{ id|externalId, amount, date|depositedOn|paidAt, method, reference, payerName, bankName, memo }]
//   raw.paidAmount    - the running total applied to the invoice
// Itemised rows are de-duplicated on external_id; a running total that is ahead
// of everything itemised is recorded as one synced payment for the difference.
// An account the CRM marks paid with no amounts at all is treated as paid in
// full. A running total lower than before is accepted (refund/reversal) but no
// negative row is written.
function round2(n) { return Math.round(Number(n || 0) * 100) / 100; }
async function applySyncedPayments(env, tenantId, accountId, raw, ctx) {
const nowIso = ctx.nowIso || new Date().toISOString();
const invoiceTotal = round2(ctx.invoiceTotal);
let paid = round2(ctx.prevPaid);
let recorded = 0;
const list = Array.isArray(raw.payments) ? raw.payments.slice(0, 50) : [];
for (const p of list) {
if (!p) continue;
const amt = round2(p.amount);
if (!(amt > 0)) continue;
const ext = p.id || p.externalId || p.paymentId || null;
if (ext) {
const dup = await pgSelectOne(env, 'invoice_payments', 'tenant_id=' + pgEq(tenantId) + '&external_id=' + pgEq(String(ext).slice(0, 120)) + '&select=id,amount,kind,item_name');
if (dup) {
// Same QuickBooks line seen again: keep one row, but let its amount and kind
// follow the source (a payment that used to include an applied credit memo
// shrinks to the cash part once credits are tracked on their own).
const wantKind = p.kind === 'credit' ? 'credit' : 'payment';
const wantItem = p.itemName ? String(p.itemName).slice(0, 160) : null;
if (Math.abs(round2(dup.amount) - amt) > 0.005 || (dup.kind || 'payment') !== wantKind || (dup.item_name || null) !== wantItem) {
await pgUpdate(env, 'invoice_payments', 'id=' + pgEq(dup.id), { amount: amt, kind: wantKind, item_name: wantItem,
method: p.method ? String(p.method).slice(0, 40) : 'integration', memo: p.memo ? String(p.memo).slice(0, 500) : 'Synced from accounting integration' });
}
continue;
}
}
await pgInsert(env, 'invoice_payments', {
tenant_id: tenantId, account_id: accountId, amount: amt,
method: p.method ? String(p.method).slice(0, 40) : 'integration',
deposited_on: normalizeDateOnly(p.date || p.depositedOn || p.paidAt || p.paidOn || nowIso),
payer_name: p.payerName ? String(p.payerName).slice(0, 160) : (raw.customerName ? String(raw.customerName).slice(0, 160) : null),
reference: p.reference ? String(p.reference).slice(0, 80) : null,
bank_name: p.bankName ? String(p.bankName).slice(0, 120) : null,
memo: p.memo ? String(p.memo).slice(0, 500) : 'Synced from accounting integration',
source: 'integration',
external_id: ext ? String(ext).slice(0, 120) : null,
kind: p.kind === 'credit' ? 'credit' : 'payment',
item_name: p.itemName ? String(p.itemName).slice(0, 160) : null
});
recorded = round2(recorded + amt);
}
paid = round2(paid + recorded);
const crmTotal = ctx.rawPaidAmount;
// QuickBooks reports the complete set of payments applied to this invoice.
// A row we hold that QuickBooks no longer reports is a payment that was
// reversed, voided, deleted or unapplied: it comes off the ledger and the
// account gets a note, so the balance reopens instead of staying "paid".
if (raw.paymentsAuthoritative) {
try {
const keep = {};
for (const p of list) { const ext = p && (p.id || p.externalId || p.paymentId); if (ext && round2(p.amount) > 0) keep[String(ext).slice(0, 120)] = true; }
const held = await pgSelect(env, 'invoice_payments', 'tenant_id=' + pgEq(tenantId) + '&account_id=' + pgEq(accountId) + '&source=eq.integration&select=id,amount,external_id,deposited_on,reference,kind');
let heldTotal = 0; for (const h of held) heldTotal = round2(heldTotal + Number(h.amount || 0));
const stale = [];
for (const h of held) {
if (h.external_id && !keep[h.external_id]) stale.push(h);
}
// Placeholder rows ("marked paid in the accounting system") with no QuickBooks
// id go too when QuickBooks now says less was paid than we hold.
if (crmTotal !== null && crmTotal !== undefined && heldTotal - crmTotal > 0.005) {
for (const h of held) if (!h.external_id) stale.push(h);
}
// A payment reversed in QuickBooks can keep its line on the payment while the
// invoice balance reopens, so the lines we still hold can add up to more than
// QuickBooks says was applied. The invoice balance is the truth: the newest
// lines come off until what we hold fits it.
if (crmTotal !== null && crmTotal !== undefined) {
const staleIds = {}; for (const h of stale) staleIds[h.id] = true;
let remaining = held.filter(function (h) { return !staleIds[h.id]; });
let remainingTotal = 0; for (const h of remaining) remainingTotal = round2(remainingTotal + Number(h.amount || 0));
remaining.sort(function (x, y) { return String(y.deposited_on || '').localeCompare(String(x.deposited_on || '')) || (Number(y.id) - Number(x.id)); });
for (const h of remaining) { if (remainingTotal - crmTotal <= 0.005) break; stale.push(h); remainingTotal = round2(remainingTotal - Number(h.amount || 0)); }
}
for (const h of stale) {
await pgDelete(env, 'invoice_payments', 'id=' + pgEq(h.id));
paid = round2(Math.max(0, paid - Number(h.amount || 0)));
const when = h.deposited_on ? String(h.deposited_on).slice(0, 10) : '';
try { await pgInsert(env, 'account_notes', { occurred_at: nowIso, tenant_id: tenantId, account_id: accountId, author_name: 'QuickBooks sync', source: 'sync',
body: (h.kind === 'credit' ? 'Credit of $' : 'Payment of $') + Number(h.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 }) + (when ? ' dated ' + when : '') + (h.reference ? ' (ref ' + h.reference + ')' : '') + ' was reversed, voided or unapplied in QuickBooks; the balance is open again.' }); } catch (e) {}
}
} catch (e) { console.log('QBO_PAYMENT_PRUNE_FAILED account=' + accountId + ' ' + (e && e.message)); }
}
if (crmTotal !== null && crmTotal !== undefined) {
if (crmTotal - paid > 0.005) {
await pgInsert(env, 'invoice_payments', {
tenant_id: tenantId, account_id: accountId, amount: round2(crmTotal - paid),
method: raw.paymentMethod ? String(raw.paymentMethod).slice(0, 40) : (raw.lastPaymentMethod ? String(raw.lastPaymentMethod).slice(0, 40) : 'integration'),
deposited_on: normalizeDateOnly(raw.paymentDate || raw.lastPaymentDate || ctx.rawPaidAt || nowIso),
payer_name: raw.payerName ? String(raw.payerName).slice(0, 160) : (raw.customerName ? String(raw.customerName).slice(0, 160) : null),
reference: raw.paymentReference ? String(raw.paymentReference).slice(0, 80) : null,
bank_name: null,
memo: 'Synced from accounting integration',
source: 'integration',
external_id: raw.paymentId ? String(raw.paymentId).slice(0, 120) : null
});
}
paid = round2(crmTotal);
}
// The CRM says paid with no amounts: the whole invoice was collected.
if (ctx.status === 'paid' && invoiceTotal > 0 && paid + 0.005 < invoiceTotal) {
await pgInsert(env, 'invoice_payments', {
tenant_id: tenantId, account_id: accountId, amount: round2(invoiceTotal - paid),
method: raw.paymentMethod ? String(raw.paymentMethod).slice(0, 40) : 'integration',
deposited_on: normalizeDateOnly(ctx.rawPaidAt || raw.paymentDate || nowIso),
payer_name: raw.customerName ? String(raw.customerName).slice(0, 160) : null,
reference: null, bank_name: null,
memo: 'Marked paid in the accounting system',
source: 'integration', external_id: null
});
paid = invoiceTotal;
}
const fullyPaid = invoiceTotal > 0 && paid + 0.005 >= invoiceTotal;
const patch = {};
if (Math.abs(paid - round2(ctx.prevPaid)) > 0.005 || (crmTotal !== null && crmTotal !== undefined)) patch.paid_amount = paid;
if (fullyPaid && ctx.status !== 'paid') { patch.status = 'paid'; }
if (fullyPaid && !ctx.existingPaidAt && !ctx.rawPaidAt) { patch.paid_at = nowIso; }
// Reopened (a payment reversed or unapplied): the old paid date goes, so
// nothing reads the invoice as paid in full.
if (!fullyPaid && ctx.existingPaidAt && invoiceTotal > 0) { patch.paid_at = null; }
if (Object.keys(patch).length) {
patch.updated_at = nowIso;
await pgUpdate(env, 'accounts', 'id=' + pgEq(accountId), patch);
}
return paid;
}

// True when any field in `patch` (other than updated_at) would change `row`.
// Dates compare by instant, numbers by value, everything else as strings;
// null, undefined and '' are the same "empty".
function rowDiffers(row, patch) {
for (const k in patch) {
if (k === 'updated_at') continue;
const a = row[k], b = patch[k];
const ea = (a === null || a === undefined || a === ''), eb = (b === null || b === undefined || b === '');
if (ea && eb) continue;
if (ea !== eb) return true;
if (typeof a === 'number' || typeof b === 'number') { if (Math.abs(Number(a) - Number(b)) > 0.005) return true; continue; }
if (typeof a === 'boolean' || typeof b === 'boolean') { if (!!a !== !!b) return true; continue; }
const sa = String(a), sb = String(b);
if (sa === sb) continue;
const da = Date.parse(sa), db = Date.parse(sb);
if (isFinite(da) && isFinite(db) && /\d{4}-\d{2}-\d{2}/.test(sa) && /\d{4}-\d{2}-\d{2}/.test(sb)) { if (da !== db) return true; continue; }
return true;
}
return false;
}
// Writes accounting/CRM records into accounts (and their payments, notes, files
// and activity). Shared by the push API and the native QuickBooks sync.
async function ingestAccountingItems(env, integration, items) {
const syncTenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(integration.tenant_id) + '&select=id,offices,integration_mode');
let syncOffices = resolveOffices(syncTenant ? syncTenant.offices : null);
// Self-serve companies (QuickBooks-only) are not pre-configured by us: a city
// the sync sends that we have not seen yet becomes an office on the spot, so
// "A1 Valet Trash - Nashville" shows up without anyone editing settings.
const autoOffices = !!(syncTenant && selfServeIntegrationMode(syncTenant));
let officesDirty = false;
let processed = 0;
for (const raw of items) {
if (!raw || !raw.externalId || !raw.customerName) continue;
let status = (raw.status || 'in_ar').toString();
if (status === 'paid_in_full') status = 'paid';
const officeRaw = raw.office != null && String(raw.office).trim() ? raw.office : (raw.city != null ? raw.city : (raw.location != null ? raw.location : ''));
const officeSlug = String(officeRaw == null ? '' : officeRaw).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
let office = syncOffices[officeSlug] ? officeSlug : (syncOffices[officeSlug.replace(/_/g, '')] ? officeSlug.replace(/_/g, '') : null);
if (!office && officeSlug && autoOffices && Object.keys(syncOffices).length < MAX_OFFICES) {
const label = String(officeRaw).trim().slice(0, 40);
if (syncOffices === OFFICE_LABELS) syncOffices = {}; // never grow the built-in defaults
syncOffices[officeSlug] = label;
office = officeSlug;
officesDirty = true;
}
const escalated = !!raw.escalated;
const waSent = !!raw.waSent;
try {
const existing = await pgSelectOne(env, 'accounts', 'tenant_id=' + pgEq(integration.tenant_id) + '&external_id=' + pgEq(String(raw.externalId)) + '&select=*');
const nowIso = new Date().toISOString();
const rawPaidAt = raw.paidAt ? String(raw.paidAt) : null;
// What the accounting system says has been applied so far. Only trusted when
// it is actually sent - a sync that omits it must never wipe a balance we
// already track from manual payments.
const rawPaidAmount = (raw.paidAmount !== undefined && raw.paidAmount !== null && raw.paidAmount !== '' && isFinite(Number(raw.paidAmount))) ? Math.max(0, Number(raw.paidAmount)) : null;
const invoiceTotalRaw = Number(raw.amount) || 0;
// Paid in full by amount counts as paid even if the CRM has not flipped the status yet.
if (rawPaidAmount !== null && invoiceTotalRaw > 0 && rawPaidAmount + 0.005 >= invoiceTotalRaw) status = 'paid';
const rawNoilSentAt = raw.noilSentAt ? String(raw.noilSentAt) : null;
const rawDemandLetterSentAt = raw.demandLetterSentAt ? String(raw.demandLetterSentAt) : null;
const rawWaSignedAt = raw.waSignedAt ? String(raw.waSignedAt) : null;
const commonFields = {
office: office, customer_name: String(raw.customerName).slice(0,200),
meta: raw.meta ? String(raw.meta).slice(0,300) : null,
payer: raw.payer ? String(raw.payer).slice(0,40) : null,
contact: raw.contact ? String(raw.contact).slice(0,120) : null,
contact_email: raw.contactEmail ? String(raw.contactEmail).trim().slice(0,200) : null,

claim_number: raw.claimNumber ? String(raw.claimNumber).slice(0,80) : null,
invoice_number: raw.invoiceNumber ? String(raw.invoiceNumber).slice(0,60) : null,
po_number: raw.poNumber ? String(raw.poNumber).slice(0,80) : null,
unit_number: raw.unitNumber ? String(raw.unitNumber).slice(0,80) : null,
work_description: raw.workDescription ? String(raw.workDescription).slice(0,2000) : null,
amount: Number(raw.amount) || 0,
invoiced_at: raw.invoicedAt ? String(raw.invoicedAt) : null,
status: status,
department: raw.department ? String(raw.department).slice(0,40) : null,
category: raw.category ? String(raw.category).slice(0,40) : null,
escalated: escalated,
wa_sent: waSent,
follow_up_count: parseInt(raw.followUpCount,10) || 0,
updated_at: nowIso
};
// Notes and the point of contact are only written when the push carries
// them: a sync that omits them must not wipe what the team typed in.
const rawNotes = raw.note || raw.notes || raw.qbNotes || raw.quickbooksNotes;
if (rawNotes !== undefined && rawNotes !== null) commonFields.note = String(rawNotes).slice(0, 4000) || null;
else if (!existing) commonFields.note = null;
// Point of contact as free text: whatever the accounting system knows
// (name, email, phone, role) - sent as one block or assembled from parts.
if (raw.contactInfo !== undefined && raw.contactInfo !== null) commonFields.contact_info = String(raw.contactInfo).slice(0, 1000) || null;
else {
const parts = [raw.contact, raw.contactEmail, raw.contactPhone || raw.phone, raw.contactRole || raw.contactTitle].filter(function (v) { return v != null && String(v).trim(); }).map(function (v) { return String(v).trim(); });
if (parts.length && (!existing || !existing.contact_info)) commonFields.contact_info = parts.join(' \u00b7 ').slice(0, 1000);
}
// Tracker columns the sync (or the agent reading the user's mailbox) may fill:
// a reply it saw, the projected collection date, how they will pay, who was
// last followed up with and by whom, and an account handed to collections.
if (raw.responseSummary) { commonFields.response_summary = String(raw.responseSummary).slice(0, 2000); commonFields.responded = 'replied'; }
if (raw.responded && ['replied', 'opened', 'sent', 'none'].indexOf(String(raw.responded)) !== -1) commonFields.responded = String(raw.responded);
if (raw.lastContact) commonFields.last_contact = normalizeDateOnly(raw.lastContact);
if (raw.projectedPaymentDate || raw.projectedCollectionDate) commonFields.projected_payment_date = normalizeDateOnly(raw.projectedPaymentDate || raw.projectedCollectionDate);
if (raw.paymentType) commonFields.payment_type = String(raw.paymentType).slice(0, 40);
if (raw.lastFollowUpAt) { const lf = new Date(raw.lastFollowUpAt); if (!isNaN(lf.getTime())) { commonFields.last_follow_up_at = lf.toISOString(); if (raw.lastFollowUpBy) commonFields.last_follow_up_by = String(raw.lastFollowUpBy).slice(0, 160); if (raw.lastFollowUpKind) commonFields.last_follow_up_kind = String(raw.lastFollowUpKind).slice(0, 40); } }
if (raw.sentToCollections !== undefined && raw.sentToCollections !== null) {
commonFields.do_not_contact = !!raw.sentToCollections;
if (raw.sentToCollections) { commonFields.do_not_contact_at = nowIso; commonFields.do_not_contact_by = 'Accounting sync'; }
else { commonFields.do_not_contact_at = null; commonFields.do_not_contact_by = null; }
}
if (raw.pa !== undefined) commonFields.pa = !!raw.pa;
// Top-level QuickBooks customer (sub-customer roll-up); only a sync that
// knows it writes it, null meaning "this customer is top-level itself".
if (raw.qboParent !== undefined) commonFields.qbo_parent = raw.qboParent ? String(raw.qboParent).slice(0, 200) : null;
// Credits and write-offs from the accounting system (QuickBooks credit memos).
if (raw.creditAmount !== undefined && raw.creditAmount !== null) commonFields.credit_amount = round2(raw.creditAmount);
if (raw.badDebt !== undefined && raw.badDebt !== null) {
commonFields.bad_debt = !!raw.badDebt;
commonFields.bad_debt_at = raw.badDebt ? (normalizeDateOnly(raw.badDebtAt) || (existing && existing.bad_debt_at) || nowIso.slice(0, 10)) : null;
}
// A customer the team marked Sensitive (whole customer): every new invoice
// that arrives for that customer inherits the flag.
if (!existing && raw.customerName) {
try {
const sens = await pgSelectOne(env, 'accounts', 'tenant_id=' + pgEq(integration.tenant_id) + '&customer_name=' + pgEq(String(raw.customerName).slice(0, 200)) + '&sensitive=is.true&sensitive_scope=' + pgEq('customer') + '&select=id,sensitive_by');
if (sens) { commonFields.sensitive = true; commonFields.sensitive_scope = 'customer'; commonFields.sensitive_at = nowIso; commonFields.sensitive_by = sens.sensitive_by || 'Inherited from customer'; }
} catch (e) {}
}
// Vendor-portal mark from the accounting system (IES "Upload Status").
// IES marks an invoice uploaded when the team has not; it never overrides a
// mark a teammate made in clAIms, and "Not Uploaded" only clears a mark that
// came from IES in the first place.
if (raw.portalUploaded === true || raw.portalUploaded === false) {
const fromIes = !!(existing && /^IES\b/i.test(String(existing.portal_uploaded_by || '')));
if (raw.portalUploaded) {
if (!existing || !existing.portal_uploaded_at) { commonFields.portal_uploaded_at = nowIso; commonFields.portal_uploaded_by = 'IES (Upload Status)'; }
} else if (existing && existing.portal_uploaded_at && fromIes) {
commonFields.portal_uploaded_at = null; commonFields.portal_uploaded_by = null;
}
}
// Last day crews were on the job - drives lien deadlines. Accept the common
// field names CRMs use for it.
const rawLastDay = raw.lastDayOnSite || raw.last_day_on_site || raw.lastOnSiteDate || raw.lastOnSite || raw.completionDate || raw.jobCompletedAt || raw.completedAt || null;
if (rawLastDay) commonFields.last_day_on_site = normalizeDateOnly(String(rawLastDay));
let acctId;
if (existing) {
let paidAt;
if (status === 'paid' && existing.status !== 'paid' && rawPaidAt === null) {
paidAt = nowIso;
} else {
paidAt = rawPaidAt !== null ? rawPaidAt : existing.paid_at;
}
// A contact a person set (dashboard edit, or an admin's customer contact
// list) stays put; the accounting system's billing email never replaces it.
if (existing.contact_locked) { delete commonFields.contact; delete commonFields.contact_email; }
const updateFields = Object.assign({}, commonFields, {
paid_at: paidAt,
noil_sent_at: rawNoilSentAt !== null ? rawNoilSentAt : existing.noil_sent_at,
demand_letter_sent_at: rawDemandLetterSentAt !== null ? rawDemandLetterSentAt : existing.demand_letter_sent_at,
wa_signed_at: rawWaSignedAt !== null ? rawWaSignedAt : existing.wa_signed_at
});
// Only write when something actually differs. A sync pass that re-reads an
// unchanged invoice used to rewrite the row (and its updated_at) anyway,
// which moved the dashboard's change stamp every few seconds, threw away
// the cached account list and made every open dashboard reload 47k rows.
if (rowDiffers(existing, updateFields)) await pgUpdate(env, 'accounts', 'id=' + pgEq(existing.id), updateFields);
acctId = existing.id;
} else {
// A new invoice for a customer whose contact a person has set inherits that
// contact, so the customer list stays whole as invoices arrive.
try {
const sib = await pgSelectOne(env, 'accounts', 'tenant_id=' + pgEq(integration.tenant_id) + '&customer_name=' + pgEq(commonFields.customer_name) + '&contact_locked=is.true&select=contact,contact_email,contact_info&order=updated_at.desc');
if (sib) { commonFields.contact = sib.contact || null; commonFields.contact_email = sib.contact_email || null; if (sib.contact_info) commonFields.contact_info = sib.contact_info; commonFields.contact_locked = true; }
} catch (e) {}
const inserted = await pgInsert(env, 'accounts', Object.assign({
tenant_id: integration.tenant_id, integration_id: integration.id, external_id: String(raw.externalId)
}, commonFields, {
paid_at: rawPaidAt,
noil_sent_at: rawNoilSentAt,
demand_letter_sent_at: rawDemandLetterSentAt,
wa_signed_at: rawWaSignedAt
}));
acctId = inserted ? inserted.id : null;
}
// Payments the accounting system reports become real payment records, so the
// amount received lands in Collected the same day while any balance stays
// open in the queue.
if (acctId) {
try {
await applySyncedPayments(env, integration.tenant_id, acctId, raw, {
prevPaid: existing ? Number(existing.paid_amount || 0) : 0,
invoiceTotal: invoiceTotalRaw,
status: status,
existingStatus: existing ? existing.status : null,
existingPaidAt: existing ? existing.paid_at : null,
rawPaidAmount: rawPaidAmount,
rawPaidAt: rawPaidAt,
nowIso: nowIso
});
} catch (e) {}
}
// Pull any CRM-side notes and files attached to this account.
if (raw.notes) { await ingestCrmNotes(env, integration.tenant_id, acctId, raw.notes); }
if (raw.documents) { await ingestCrmDocuments(env, integration.tenant_id, acctId, raw.documents); }
processed++;
if (Array.isArray(raw.activities) && raw.activities.length && acctId) {
for (const act of raw.activities.slice(0, 25)) {
if (!act || !act.type) continue;
await pgInsert(env, 'account_activity', {
tenant_id: integration.tenant_id, account_id: acctId, type: String(act.type).slice(0,40),
sent_at: act.sentAt ? String(act.sentAt) : new Date().toISOString(),
recipient: act.recipient ? String(act.recipient).slice(0,120) : null,
source: act.source ? String(act.source).slice(0,20) : 'automation',
subject: act.subject ? String(act.subject).slice(0,200) : null,
status: act.status ? String(act.status).slice(0,40) : null
});
}
}
} catch (e) {}
}
if (officesDirty && syncTenant) {
try { await pgUpdate(env, 'tenants', 'id=' + pgEq(syncTenant.id), { offices: Object.keys(syncOffices).map(function (k) { return [k, syncOffices[k]]; }) }); } catch (e) {}
}
return { processed: processed, offices: syncOffices };
}

async function handleAccountingSync(request, env) {
const authHeader = request.headers.get('Authorization') || '';
const match = authHeader.match(/^Bearer\s+(.+)$/i);
if (!match) return json({ ok: false, error: 'Missing bearer token' }, 401);
const apiKey = match[1].trim();
const integration = await pgSelectOne(env, 'integrations', 'api_key=' + pgEq(apiKey) + '&status=' + pgEq('connected') + '&select=id,tenant_id');
if (!integration) return json({ ok: false, error: 'Invalid or inactive integration key' }, 401);
const syncHold = await integrationBillingHold(env, integration.tenant_id);
if (syncHold) return syncHold;
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid JSON body' }, 400); }
const items = Array.isArray(body) ? body : (Array.isArray(body.accounts) ? body.accounts : [body]);
const ingested = await ingestAccountingItems(env, integration, items);
const processed = ingested.processed;
const syncOffices = ingested.offices;
// Every authenticated push from the external system counts as a sync.
try { await pgUpdate(env, 'integrations', 'id=' + pgEq(integration.id), { last_synced_at: new Date().toISOString() }); } catch (e) {}
return json({ ok: true, processed, offices: Object.keys(syncOffices) });
}

// Manual "Sync now" from the dashboard or account page: verifies the
// integration is live for this tenant, stamps the sync checkpoint, and
// tells the client how many accounts its mirror now covers.
async function handleIntegrationSyncNow(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
let body;
try { body = await request.json(); } catch (e) { body = {}; }
const id = parseInt(body.id, 10);
if (!id) return json({ ok: false, error: 'Missing integration id' }, 400);
const integration = await pgSelectOne(env, 'integrations', 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=id,provider,status');
if (!integration) return json({ ok: false, error: 'Integration not found' }, 404);
if (integration.status !== 'connected') return json({ ok: false, error: 'That integration is disconnected. Reconnect it first.' }, 400);
// Native QuickBooks connection: actually pull from QuickBooks now.
const qboConn = (await qboLoadConns(env, 'id=' + pgEq(integration.id)))[0];
if (qboConn) {
const run = await qboRunStep(env, qboConn, { force: true });
const fresh = (await qboLoadConns(env, 'id=' + pgEq(integration.id)))[0] || qboConn;
if (fresh.cfg.needsReconnect) return json({ ok: false, error: fresh.cfg.lastError || 'QuickBooks needs to be reconnected.' }, 409);
if (run.held) return json({ ok: false, error: 'Access on hold due to no payment.' }, 402);
if (run.error && fresh.cfg.throttledUntil) return json({ ok: false, error: fresh.cfg.lastError || 'QuickBooks has blocked reads for this month; syncing resumes when the limit resets.' }, 429);
const qbCount = await pgCount(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id));
const stillImporting = !!(fresh.cfg.import && fresh.cfg.import.phase !== 'done');
return json({ ok: true, provider: integration.provider, lastSyncedAt: fresh.last_synced_at, accountsInSync: qbCount,
importing: stillImporting, busy: !!run.busy, message: stillImporting ? 'Still importing from QuickBooks \u2014 more invoices will keep appearing.' : null });
}
const lastSyncedAt = new Date().toISOString();
await pgUpdate(env, 'integrations', 'id=' + pgEq(integration.id), { last_synced_at: lastSyncedAt });
const accountCount = await pgCount(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id));
return json({ ok: true, provider: integration.provider, lastSyncedAt: lastSyncedAt, accountsInSync: accountCount });
}


/* ---------------------------------------------------------------------------
   QuickBooks Online - native one-click connection
   An admin clicks "Connect to QuickBooks", approves read-only access on
   Intuit's own screen, and clAIms pulls open invoices, customers and payments
   itself. Nothing is ever written back to the company's books.
   - Tokens are sealed with the same envelope encryption as connected
     mailboxes and live only in integrations.config_json, which no browser
     route returns.
   - Access tokens last ~1 hour and are refreshed automatically. Intuit rotates
     refresh tokens, so the newest one is saved on every refresh.
   - The first import runs in small steps (Worker subrequest limits), carried
     forward by the dashboard's status poll and the hourly cron.
   - After that, Intuit webhooks trigger a Change Data Capture pull within
     minutes, "Sync Now" does the same on demand, and a nightly CDC sweep is
     the safety net (it also keeps the refresh token alive).
   - Requests run one at a time per company, with backoff on HTTP 429, so the
     500 req/min per-company and 10-concurrent per-app limits are respected.
   - Multi-company: a workspace can hold several connections, one per
     QuickBooks company file (realmId), each mapped to a clAIms department
     (business). Mirrored rows carry a per-connection external-id prefix:
     the first connection keeps the original "qbo-" ids, every later one uses
     "qbo-<realmId>-", so companies never collide and can be purged alone.
   Secrets: QBO_CLIENT_ID, QBO_CLIENT_SECRET, QBO_WEBHOOK_VERIFIER.
   Var: QBO_ENV = "sandbox" (development keys) or "production" (live keys).
   --------------------------------------------------------------------------- */
const QBO_PROVIDER = SELF_SERVE_INTEGRATION_MODES.quickbooks;
const QBO_AUTH_URL = 'https://appcenter.intuit.com/connect/oauth2';
const QBO_TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const QBO_REVOKE_URL = 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke';
const QBO_SCOPE = 'com.intuit.quickbooks.accounting';
const QBO_MINOR_VERSION = '75';
const QBO_EXTERNAL_PREFIX = 'qbo-';
const QBO_PAYMENT_PREFIX = 'qbo-pay-';
const QBO_CDC_MAX_DAYS = 29;            // Intuit keeps 30 days of change history
const QBO_NIGHTLY_HOUR_CENTRAL = 3;     // nightly safety-net sweep, 3 AM Texas time
// Intuit app credentials. Accepts QBO_CLIENT_ID / QBO_CLIENT_SECRET /
// QBO_WEBHOOK_VERIFIER, or the QBO_REV_INT_* spelling they were saved under.
function qboSecret(env, name) { return String(env['QBO_' + name] || env['QBO_REV_INT_' + name] || '').trim(); }
function qboConfigured(env) { return !!(qboSecret(env, 'CLIENT_ID') && qboSecret(env, 'CLIENT_SECRET')); }
function qboSandbox(env) { return String(env.QBO_ENV || 'sandbox').trim().toLowerCase() !== 'production'; }
function qboApiBase(env) { return qboSandbox(env) ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com'; }
function qboRedirectUri() { return SITE_URL + '/api/quickbooks/callback'; }
function qboBasicAuth(env) { return 'Basic ' + btoa(qboSecret(env, 'CLIENT_ID') + ':' + qboSecret(env, 'CLIENT_SECRET')); }
// Invoices handled per run. Each one costs several database calls and a Worker
// invocation on the free plan allows 50 outbound requests in total, so steps
// stay small and chain themselves (see qboContinue) until the import is done.
function qboPageSize(env) { const n = parseInt(env.QBO_PAGE_SIZE, 10); return n > 0 && n <= 200 ? n : 8; }
function qboSleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function qboChunks(list, size) { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; }
function qboQuote(id) { return "'" + String(id).replace(/[^0-9A-Za-z_-]/g, '') + "'"; }

function qboParseConfig(raw) {
let cfg = raw;
if (typeof cfg === 'string') { try { cfg = JSON.parse(cfg); } catch (e) { cfg = {}; } }
if (typeof cfg === 'string') { try { cfg = JSON.parse(cfg); } catch (e) { cfg = {}; } }
return (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) ? cfg : {};
}
function qboConnFromRow(row) {
const cfg = qboParseConfig(row.config_json);
if (!cfg.oauth) return null;
return { id: row.id, tenant_id: row.tenant_id, status: row.status, connected_at: row.connected_at, last_synced_at: row.last_synced_at, api_key: row.api_key || null, cfg: cfg };
}
async function qboLoadConns(env, query) {
const rows = await pgSelect(env, 'integrations', query + '&provider=' + pgEq(QBO_PROVIDER) + '&select=id,tenant_id,status,connected_at,last_synced_at,api_key,config_json&order=id.asc');
return (rows || []).map(qboConnFromRow).filter(Boolean);
}
// Per-connection external-id prefixes (see the header note on multi-company).
function qboExtPrefix(conn) { return (conn && conn.cfg && conn.cfg.idPrefix) || QBO_EXTERNAL_PREFIX; }
// The "city" every invoice from a QuickBooks company file is filed under is
// the file itself - "Total Apartment Solutions (Atlanta)" files as Atlanta -
// not the customer's billing-address city (a management company billed in
// Dallas for an Atlanta property is still Atlanta's work). An admin can
// override the label per connection (cfg.office).
function qboConnOfficeLabel(conn) {
const cfg = (conn && conn.cfg) || {};
if (cfg.office && String(cfg.office).trim()) return String(cfg.office).trim().slice(0, 40);
const name = String(cfg.companyName || '').trim();
if (!name) return null;
const m = /\(([^)]+)\)\s*$/.exec(name);
if (m && m[1].trim()) return m[1].trim().slice(0, 40);
return name.replace(/[,\s]+(llc|l\.l\.c\.|inc\.?|corp\.?|co\.?)\s*$/i, '').trim().slice(0, 40) || null;
}
function officeSlugOf(label) { return String(label == null ? '' : label).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40); }
// Today's date (YYYY-MM-DD) in the tenant's working time zone. QuickBooks
// allows invoices dated in the future; they are not receivable yet and stay
// out of every list, total and cadence until their date arrives.
function todayCentral() {
const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
const get = function (t) { return (parts.find(function (p) { return p.type === t; }) || {}).value; };
return get('year') + '-' + get('month') + '-' + get('day');
}
function invoiceDateOnly(v) { const s = String(v || ''); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null; }
function isFutureDated(row, today) { const d = invoiceDateOnly(row && row.invoiced_at); return !!(d && d > (today || todayCentral())); }
function qboPayPrefix(conn) { return (conn && conn.cfg && conn.cfg.payPrefix) || QBO_PAYMENT_PREFIX; }
function qboRealmPrefixes(realmId) { return { idPrefix: QBO_EXTERNAL_PREFIX + String(realmId) + '-', payPrefix: QBO_PAYMENT_PREFIX + String(realmId) + '-' }; }
// PostgREST filter for "rows mirrored from this connection": its own prefix,
// minus every sibling connection's prefix (the legacy "qbo-" prefix would
// otherwise also match "qbo-<realm>-" rows of a company connected later).
async function qboOwnRowsFilter(env, conn, column, prefixOf) {
const own = prefixOf(conn);
let filter = column + '=like.' + encodeURIComponent(own + '*');
const siblings = await qboLoadConns(env, 'tenant_id=' + pgEq(conn.tenant_id) + '&id=neq.' + encodeURIComponent(conn.id));
for (const sib of siblings) {
const other = prefixOf(sib);
if (other !== own && other.indexOf(own) === 0) filter += '&' + column + '=not.like.' + encodeURIComponent(other + '*');
}
return filter;
}
// Which clAIms department (business) a connection's invoices belong to:
// the mapping chosen on the Integrations tab, else QuickBooks' own
// Department / Class on the invoice.
function qboConnDepartment(conn, departments) {
const key = conn && conn.cfg && conn.cfg.department ? String(conn.cfg.department) : '';
return key && departments && departments[key] ? key : null;
}
// Read-merge-write so a token refresh and a progress update never erase each other.
async function qboSaveConfig(env, conn, patch, rowPatch) {
const row = await pgSelectOne(env, 'integrations', 'id=' + pgEq(conn.id) + '&select=config_json');
const cfg = Object.assign(qboParseConfig(row && row.config_json), patch || {});
await pgUpdate(env, 'integrations', 'id=' + pgEq(conn.id), Object.assign({ config_json: JSON.stringify(cfg) }, rowPatch || {}));
conn.cfg = cfg;
if (rowPatch && rowPatch.status) conn.status = rowPatch.status;
return cfg;
}

/* ---- OAuth tokens ---- */
async function qboTokenRequest(env, params) {
const res = await fetch(QBO_TOKEN_URL, { method: 'POST',
headers: { 'Authorization': qboBasicAuth(env), 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
body: new URLSearchParams(params).toString() });
const text = await res.text();
let data = null; try { data = JSON.parse(text); } catch (e) {}
if (!res.ok || !data || !data.access_token) {
const err = new Error('QBO_TOKEN_FAILED status=' + res.status + ' error=' + ((data && (data.error_description || data.error)) || text.slice(0, 200)));
err.code = data && data.error;
throw err;
}
return data;
}
async function qboTokenFields(env, t) {
return {
accessToken: await encryptSecret(env, t.access_token),
// Intuit rotates refresh tokens: always keep the newest one it hands back.
refreshToken: await encryptSecret(env, t.refresh_token),
accessExpiresAt: new Date(Date.now() + (Number(t.expires_in) || 3600) * 1000).toISOString(),
refreshExpiresAt: new Date(Date.now() + (Number(t.x_refresh_token_expires_in) || 8726400) * 1000).toISOString()
};
}
async function qboMarkNeedsReconnect(env, conn, why) {
await qboSaveConfig(env, conn, { needsReconnect: true, lastError: why }, { status: 'disconnected' });
}
async function qboAccessToken(env, conn) {
if (conn._access && conn._accessUntil - Date.now() > 60000) return conn._access;
const cfg = conn.cfg;
if (cfg.accessToken && cfg.accessExpiresAt && new Date(cfg.accessExpiresAt).getTime() - Date.now() > 300000) {
const current = await decryptSecret(env, cfg.accessToken);
if (current) { conn._access = current; conn._accessUntil = new Date(cfg.accessExpiresAt).getTime(); return current; }
}
const usedRefresh = cfg.refreshToken;
const refreshToken = await decryptSecret(env, usedRefresh);
if (!refreshToken) {
await qboMarkNeedsReconnect(env, conn, 'The saved QuickBooks connection could not be read. Reconnect QuickBooks under Integrations.');
const e0 = new Error('QBO_NEEDS_RECONNECT'); e0.qboAuth = true; throw e0;
}
let t;
try { t = await qboTokenRequest(env, { grant_type: 'refresh_token', refresh_token: refreshToken }); }
catch (e) {
if (e.code === 'invalid_grant') {
// Another run may have rotated the token a moment ago - use the newer one if so.
const latest = (await qboLoadConns(env, 'id=' + pgEq(conn.id)))[0];
if (latest && latest.cfg.refreshToken && latest.cfg.refreshToken !== usedRefresh && !latest.cfg.needsReconnect) {
conn.cfg = latest.cfg; conn._access = null;
return qboAccessToken(env, conn);
}
await qboMarkNeedsReconnect(env, conn, 'QuickBooks access expired or was revoked. Reconnect QuickBooks under Integrations.');
const e1 = new Error('QBO_NEEDS_RECONNECT'); e1.qboAuth = true; throw e1;
}
throw e;
}
await qboSaveConfig(env, conn, Object.assign(await qboTokenFields(env, t), { needsReconnect: false }));
conn._access = t.access_token;
conn._accessUntil = Date.now() + (Number(t.expires_in) || 3600) * 1000;
return t.access_token;
}

/* ---- API calls (sequential, with retry and rate-limit backoff) ---- */
// QuickBooks Advanced ("enhanced") custom fields - IES's Upload Status among
// them - only come back when the read asks for them. Queries, the change feed
// and single-invoice reads ask; if Intuit ever rejects the option the read is
// repeated without it so the sync never stalls on it.
const QBO_ENHANCED_INCLUDE = 'include=enhancedAllCustomFields';
function qboWantsEnhanced(path) { return /^(query\?|cdc\?|invoice\/\d+(\?|$))/.test(path); }
async function qboGet(env, conn, path, attempt, opts) {
attempt = attempt || 0; opts = opts || {};
const token = await qboAccessToken(env, conn);
const enhanced = !opts.plain && qboWantsEnhanced(path);
const url = qboApiBase(env) + '/v3/company/' + encodeURIComponent(conn.cfg.realmId) + '/' + path +
(path.indexOf('?') === -1 ? '?' : '&') + 'minorversion=' + QBO_MINOR_VERSION + (enhanced ? '&' + QBO_ENHANCED_INCLUDE : '');
const res = await fetch(url, { headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' } });
if (res.status === 401 && attempt === 0) {
conn._access = null; conn.cfg.accessExpiresAt = null; // force a refresh, then retry once
return qboGet(env, conn, path, 1, opts);
}
if ((res.status === 429 || res.status >= 500) && attempt < 3) {
await qboSleep(800 * Math.pow(2, attempt) + Math.floor(Math.random() * 300));
return qboGet(env, conn, path, attempt + 1, opts);
}
if (res.status === 400 && enhanced) {
console.log('QBO_ENHANCED_REJECTED integration=' + conn.id + ' path=' + path.split('?')[0]);
return qboGet(env, conn, path, attempt, { plain: true });
}
const text = await res.text();
if (!res.ok) {
// intuit_tid identifies the request on Intuit's side; keep it with every error for their support.
const tid = res.headers.get('intuit_tid') || '';
console.log('QBO_API_ERROR status=' + res.status + ' intuit_tid=' + tid + ' path=' + path.split('?')[0] + ' body=' + text.slice(0, 200).replace(/\s+/g, ' '));
const err = new Error('QBO_API status=' + res.status + (tid ? ' intuit_tid=' + tid : '') + ' ' + text.slice(0, 300)); err.status = res.status; err.body = text; err.intuitTid = tid; throw err;
}
return text ? JSON.parse(text) : {};
}
async function qboQuery(env, conn, entity, where, start, max) {
const q = 'select * from ' + entity + (where ? ' where ' + where : '') + ' orderby Id startposition ' + (start || 1) + ' maxresults ' + (max || 100);
const data = await qboGet(env, conn, 'query?query=' + encodeURIComponent(q));
return (data.QueryResponse && data.QueryResponse[entity]) || [];
}
async function qboFetchByIds(env, conn, entity, ids) {
const out = [];
const unique = Array.from(new Set((ids || []).map(String))).filter(Boolean);
for (const chunk of qboChunks(unique, 30)) {
const rows = await qboQuery(env, conn, entity, 'Id in (' + chunk.map(qboQuote).join(',') + ')', 1, 100);
for (const r of rows) out.push(r);
}
return out;
}

/* ---- QuickBooks records -> the accounting ingest format ---- */
function qboNorm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ''); }
function qboClaimNumber(inv) {
const fields = (inv.CustomField || []).filter(function (f) { return f && f.StringValue && String(f.StringValue).trim(); });
function pick(re) { const f = fields.find(function (x) { return re.test(String(x.Name || '')); }); return f ? String(f.StringValue).trim() : null; }
return pick(/claim/i) || pick(/\bp\.?\s?o\b|purchase\s*order|work\s*order/i) || null;
}
// The invoice's PO number, unit / apartment number and the work it bills,
// straight from the IES (QuickBooks) invoice: custom fields first, then the
// line items. Revolve's payers want all three on every invoice touch.
function qboCustomField(inv, re) {
const f = (inv.CustomField || []).find(function (x) { return x && x.StringValue && String(x.StringValue).trim() && re.test(String(x.Name || '')); });
return f ? String(f.StringValue).trim() : null;
}
// IES's "Upload Status" custom field (Uploaded / Not Uploaded): the team's
// vendor-portal mark. true / false when the field carries a value, undefined
// when the invoice has no such field or it is blank.
// Revolve's field is a QuickBooks Advanced dropdown (Uploaded / Not Uploaded);
// the API returns the chosen option's id, "1" for Uploaded and "2" for Not
// Uploaded (confirmed on 8 Dec 2026 against 65 invoices the team had marked
// by hand in clAIms). A text field with the words themselves is read too.
function qboUploadStatus(inv) {
const f = (inv.CustomField || []).find(function (x) { return x && /upload/i.test(String(x.Name || '')); });
if (!f) return undefined;
const v = String(f.StringValue || '').trim().toLowerCase();
if (!v) return undefined;
if (v === '1') return true;
if (v === '2') return false;
if (/^(not|no|un|never|pending)\b/.test(v) || /not\s*upload/.test(v)) return false;
if (/upload|^yes$|^y$|^done$|^complete/.test(v)) return true;
return undefined;
}
function qboInvoiceLines(inv) {
return (inv.Line || []).filter(function (l) { return l && l.DetailType === 'SalesItemLineDetail'; }).map(function (l) {
const d = l.SalesItemLineDetail || {};
return { item: (d.ItemRef && d.ItemRef.name) || '', description: String(l.Description || '').trim(), qty: d.Qty, rate: d.UnitPrice, amount: l.Amount };
});
}
// "N/A", "none", "-" and the like are not values.
function qboBlankish(v) { return !v || /^\s*(?:p\.?o\.?\s*#?\s*)?(?:n\/?a|none|null|tbd|-+|\?+)\s*$/i.test(String(v)); }
function qboPoNumber(inv) {
let v = qboCustomField(inv, /\bp\.?\s?o\.?\b|purchase\s*order/i) || (inv.PONumber ? String(inv.PONumber).trim() : null) || null;
if (qboBlankish(v)) return null;
v = String(v).replace(/^\s*p\.?o\.?\s*(?:#|:|\s)\s*/i, '').trim();
return v && !qboBlankish(v) ? v.slice(0, 80) : null;
}
function qboUnitNumber(inv) {
const cf = qboCustomField(inv, /\bunit\b|\bapt\b|apartment|\bsuite\b|\bbldg\b|building/i);
// Revolve types "1335: Trash" (unit, then the service) into the field: keep
// the unit itself.
if (cf && !qboBlankish(cf)) { const m = cf.match(/^\s*(?:unit|apt\.?|#)?\s*#?\s*([A-Za-z0-9][A-Za-z0-9\-\/]{0,11})\s*(?::|$|\s-)/i); return (m ? m[1] : cf).slice(0, 80); }
const hay = [inv.CustomerMemo && inv.CustomerMemo.value].concat(qboInvoiceLines(inv).map(function (l) { return l.description; })).filter(Boolean).join(' \n ');
// "Unit 1204", "Apt #3B", "Suite 200" - never the "units" in "454 units".
const m = hay.match(/\b(?:unit|apt\.?|apartment|suite|ste\.?)\b\s*#?\s*([A-Za-z0-9][A-Za-z0-9\-\/]{0,11})\b/i);
// A unit has a digit in it (204, 12B, D25, 1-305) - "Unit Repair" is not one.
return m && /\d/.test(m[1]) && !qboBlankish(m[1]) ? m[1] : null;
}
function qboWorkDescription(inv) {
const lines = qboInvoiceLines(inv).map(function (l) {
const head = [l.item, l.description].filter(Boolean).filter(function (v, i, arr) { return arr.indexOf(v) === i; }).join(' - ');
if (!head) return '';
const qty = Number(l.qty); const amt = Number(l.amount);
const tail = (isFinite(qty) && qty && qty !== 1 ? ' (x' + qty + ')' : '') + (isFinite(amt) && amt ? ' $' + amt.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
return head + tail;
}).filter(Boolean);
return lines.length ? lines.join('\n').slice(0, 2000) : null;
}
// The company's departments may be its operating companies (Revolve). Match the
// invoice's QuickBooks Location (API: Department) or Class to one of them.
// Which department a whole QuickBooks company belongs to, judged by its name.
function qboGuessDepartment(companyName, departments) {
const target = qboNorm(companyName);
if (!target) return null;
let best = null, bestLen = 0;
for (const k of Object.keys(departments || {})) {
const label = qboNorm(departments[k]);
if (!label || label.length < 4) continue;
if ((target.indexOf(label) !== -1 || label.indexOf(target) !== -1) && label.length > bestLen) { best = k; bestLen = label.length; }
}
return best;
}
function qboDepartmentKey(inv, departments) {
const lineClass = (inv.Line || []).map(function (l) { return l && l.SalesItemLineDetail && l.SalesItemLineDetail.ClassRef && l.SalesItemLineDetail.ClassRef.name; }).find(Boolean);
const names = [inv.DepartmentRef && inv.DepartmentRef.name, inv.ClassRef && inv.ClassRef.name, lineClass].filter(Boolean);
const keys = Object.keys(departments || {});
for (const n of names) {
const target = qboNorm(n);
if (!target) continue;
for (const k of keys) {
const label = qboNorm(departments[k]);
if (qboNorm(k) === target || label === target) return k;
if (label && label.length >= 4 && (target.indexOf(label) === 0 || label.indexOf(target) === 0)) return k;
}
}
return null;
}
// Service items on a credit memo ("Bad Debt", "Discount", ...), as one label.
function qboCreditItems(cm) {
const names = [];
for (const l of ((cm && cm.Line) || [])) {
const d = l && l.SalesItemLineDetail;
const n = d && d.ItemRef && d.ItemRef.name;
if (n && names.indexOf(n) === -1) names.push(String(n));
}
return names;
}
// A sub-customer ("job") in QuickBooks carries its parents in
// FullyQualifiedName as "Parent:Child:Grandchild". QuickBooks' A/R aging
// summary reports the top-level customer with every sub-customer rolled up,
// and nets unapplied payments and credit memos at that level, so clAIms keeps
// the top-level name beside each invoice and credit. A top-level customer
// has no parent (null).
function qboTopLevelCustomer(customer) {
if (!customer) return null;
const fq = String(customer.FullyQualifiedName || '').trim();
const own = String(customer.DisplayName || '').trim();
if (!fq || fq.indexOf(':') === -1) return null;
const top = fq.split(':')[0].trim();
if (!top || top === own) return null;
return top.slice(0, 200);
}
const BAD_DEBT_RE = /bad\s*debt|write[\s-]*off|uncollect/i;
function qboCreditIsBadDebt(cm) {
if (!cm) return false;
if (qboCreditItems(cm).some(function (n) { return BAD_DEBT_RE.test(n); })) return true;
return BAD_DEBT_RE.test(String(cm.PrivateNote || '')) || BAD_DEBT_RE.test(String((cm.CustomerMemo && cm.CustomerMemo.value) || ''));
}
// Every payment line QuickBooks applied to this invoice. A credit memo is
// applied through a zero-dollar Payment whose line links both the invoice and
// the CreditMemo, so each line is either real money (kind 'payment') or a
// credit (kind 'credit'); the dashboard keeps the two apart.
function qboPaymentsForInvoice(inv, paymentsById, conn, creditsById) {
const out = [];
creditsById = creditsById || {};
for (const link of (inv.LinkedTxn || [])) {
if (!link || link.TxnType !== 'Payment') continue;
const p = paymentsById[String(link.TxnId)];
if (!p) continue;
let cash = 0;
const credits = [];
for (const line of (p.Line || [])) {
const links = line.LinkedTxn || [];
const hitsInvoice = links.some(function (lt) { return lt && lt.TxnType === 'Invoice' && String(lt.TxnId) === String(inv.Id); });
if (!hitsInvoice) continue;
const cmLink = links.find(function (lt) { return lt && lt.TxnType === 'CreditMemo'; });
const amt = Number(line.Amount) || 0;
if (cmLink) credits.push({ id: String(cmLink.TxnId), amount: amt, cm: creditsById[String(cmLink.TxnId)] || null });
else cash += amt;
}
if (cash > 0) {
out.push({
id: qboPayPrefix(conn) + p.Id + '-' + inv.Id,
kind: 'payment',
amount: round2(cash),
date: p.TxnDate || null,
method: (p.PaymentMethodRef && p.PaymentMethodRef.name) || 'QuickBooks',
reference: p.PaymentRefNum || null,
payerName: (p.CustomerRef && p.CustomerRef.name) || null,
memo: 'Payment recorded in QuickBooks'
});
}
for (const c of credits) {
if (!(c.amount > 0)) continue;
const items = qboCreditItems(c.cm);
const bad = qboCreditIsBadDebt(c.cm);
out.push({
id: qboPayPrefix(conn) + p.Id + '-' + inv.Id + '-cm' + c.id,
kind: 'credit',
amount: round2(c.amount),
date: (c.cm && c.cm.TxnDate) || p.TxnDate || null,
method: bad ? 'Bad debt write-off' : 'Credit memo',
reference: (c.cm && c.cm.DocNumber) || null,
payerName: (p.CustomerRef && p.CustomerRef.name) || null,
itemName: items.join(', ').slice(0, 160) || null,
badDebt: bad,
memo: (bad ? 'Written off as bad debt in QuickBooks' : 'Credit memo applied in QuickBooks') + (items.length ? ' (' + items.join(', ') + ')' : '')
});
}
}
return out;
}
function qboInvoiceToItem(inv, customer, departments, paymentsById, conn, creditsById) {
const total = round2(inv.TotalAmt);
const balance = round2(inv.Balance);
const voided = total === 0 && /voided/i.test(String(inv.PrivateNote || ''));
const addr = inv.BillAddr || inv.ShipAddr || (customer && (customer.BillAddr || customer.ShipAddr)) || {};
const notes = [inv.PrivateNote, inv.CustomerMemo && inv.CustomerMemo.value].filter(function (v) { return v && String(v).trim(); }).join('\n\n');
const person = customer ? ([customer.GivenName, customer.FamilyName].filter(Boolean).join(' ') || customer.DisplayName || null) : null;
const payments = qboPaymentsForInvoice(inv, paymentsById || {}, conn, creditsById);
const fullyPaid = balance <= 0.005;
let lastPaidOn = null;
for (const p of payments) { if (p.kind !== 'credit' && p.date && (!lastPaidOn || p.date > lastPaidOn)) lastPaidOn = p.date; }
let creditAmount = 0, badDebtAt = null, badDebt = false;
for (const p of payments) {
if (p.kind !== 'credit') continue;
creditAmount = round2(creditAmount + p.amount);
if (p.badDebt) { badDebt = true; if (p.date && (!badDebtAt || p.date > badDebtAt)) badDebtAt = p.date; }
}
const item = {
externalId: qboExtPrefix(conn) + inv.Id,
customerName: (inv.CustomerRef && inv.CustomerRef.name) || (customer && customer.DisplayName) || 'QuickBooks customer',
// The top-level QuickBooks customer this job / sub-customer belongs to, so
// the dashboard can roll invoices up the way QuickBooks' A/R aging does.
qboParent: qboTopLevelCustomer(customer),
invoiceNumber: inv.DocNumber || null,
amount: total,
paidAmount: Math.max(0, round2(total - balance)),
status: fullyPaid ? 'paid' : 'in_ar',
invoicedAt: inv.TxnDate || null,
contact: person,
contactEmail: (inv.BillEmail && inv.BillEmail.Address) || (customer && customer.PrimaryEmailAddr && customer.PrimaryEmailAddr.Address) || null,
contactPhone: (customer && customer.PrimaryPhone && customer.PrimaryPhone.FreeFormNumber) || null,
claimNumber: qboClaimNumber(inv),
poNumber: qboPoNumber(inv),
unitNumber: qboUnitNumber(inv),
workDescription: qboWorkDescription(inv),
portalUploaded: qboUploadStatus(inv),
office: qboConnOfficeLabel(conn) || addr.City || null,
department: qboConnDepartment(conn, departments) || qboDepartmentKey(inv, departments),
meta: inv.DueDate ? ('Due ' + inv.DueDate) : null,
payments: payments,
paymentsAuthoritative: true,
creditAmount: creditAmount,
badDebt: badDebt,
badDebtAt: badDebtAt
};
if (voided) item.note = 'Voided in QuickBooks' + (notes ? '\n\n' + notes : '');
else if (notes) item.note = notes;
if (fullyPaid && total > 0 && lastPaidOn) item.paidAt = lastPaidOn;
return item;
}
// Pulls the customers and payments a batch of invoices refers to, then writes
// everything through the same ingest the push API uses.
async function qboIngestInvoices(env, conn, invoices) {
if (!invoices.length) return 0;
const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(conn.tenant_id) + '&select=departments');
const departments = resolveDepartments(tenant ? tenant.departments : null);
const customerIds = invoices.map(function (i) { return i.CustomerRef && i.CustomerRef.value; }).filter(Boolean);
const paymentIds = [];
for (const inv of invoices) for (const l of (inv.LinkedTxn || [])) if (l && l.TxnType === 'Payment') paymentIds.push(l.TxnId);
const customersById = {};
for (const c of await qboFetchByIds(env, conn, 'Customer', customerIds)) customersById[String(c.Id)] = c;
const paymentsById = {};
for (const p of await qboFetchByIds(env, conn, 'Payment', paymentIds)) paymentsById[String(p.Id)] = p;
// Credit memos those payments applied (a $100 invoice with a $25 credit memo
// shows a $25 credit, not an anonymous $25 "payment"; a "Bad Debt" credit
// marks the invoice written off).
const creditIds = [];
Object.keys(paymentsById).forEach(function (k) {
for (const line of (paymentsById[k].Line || [])) for (const lt of (line.LinkedTxn || [])) if (lt && lt.TxnType === 'CreditMemo') creditIds.push(lt.TxnId);
});
const creditsById = {};
if (creditIds.length) { try { for (const c of await qboFetchByIds(env, conn, 'CreditMemo', creditIds)) creditsById[String(c.Id)] = c; } catch (e) { console.log('QBO_CREDITMEMO_FETCH_FAILED ' + (e && e.message)); } }
const items = invoices.map(function (inv) {
return qboInvoiceToItem(inv, customersById[String(inv.CustomerRef && inv.CustomerRef.value)], departments, paymentsById, conn, creditsById);
});
// Which custom fields QuickBooks returns on this file (names only), kept on
// the connection so the Integrations tab can say whether "Upload Status" is
// visible through the API.
try {
const names = {}; invoices.forEach(function (inv) { (inv.CustomField || []).forEach(function (f) { if (f && f.Name) names[String(f.Name).slice(0, 60)] = (names[String(f.Name).slice(0, 60)] || 0) + (f.StringValue && String(f.StringValue).trim() ? 1 : 0); }); });
const seen = Object.keys(names).sort();
const prev = (conn.cfg && conn.cfg.customFields && conn.cfg.customFields.names) || [];
if (seen.length && seen.join('|') !== prev.join('|')) await qboSaveConfig(env, conn, { customFields: { names: seen, withValues: names, at: new Date().toISOString() } });
} catch (e) {}
const result = await ingestAccountingItems(env, { id: conn.id, tenant_id: conn.tenant_id }, items);
return result.processed;
}
// An invoice deleted in QuickBooks: keep the record for history but take it
// out of the queue so no follow-up goes out for it.
async function qboMarkInvoicesDeleted(env, conn, invoiceIds) {
for (const id of invoiceIds) {
const acct = await pgSelectOne(env, 'accounts', 'tenant_id=' + pgEq(conn.tenant_id) + '&external_id=' + pgEq(qboExtPrefix(conn) + id) + '&select=id,note');
if (!acct) continue;
await pgUpdate(env, 'accounts', 'id=' + pgEq(acct.id), { status: 'paid', amount: 0, paid_amount: 0,
note: ('Deleted in QuickBooks' + (acct.note ? '\n\n' + acct.note : '')).slice(0, 4000), updated_at: new Date().toISOString() });
}
}
// A payment deleted in QuickBooks: drop the mirrored payment rows; the invoices
// it paid are re-read so their balance reopens.
async function qboRemovePayments(env, conn, paymentIds) {
const reopen = [];
for (const pid of paymentIds) {
const prefix = qboPayPrefix(conn) + pid + '-';
const rows = await pgSelect(env, 'invoice_payments', 'tenant_id=' + pgEq(conn.tenant_id) + '&external_id=like.' + encodeURIComponent(prefix + '*') + '&select=id,external_id');
for (const r of rows) { reopen.push(String(r.external_id).slice(prefix.length)); }
if (rows.length) await pgDelete(env, 'invoice_payments', 'tenant_id=' + pgEq(conn.tenant_id) + '&external_id=like.' + encodeURIComponent(prefix + '*'));
}
return reopen;
}

/* ---- Sync engine ---- */
// One run at a time per company: a short-lived row in oauth_states is the lock
// (its primary key makes the insert atomic).
async function qboAcquireLock(env, conn) {
const state = 'qbo-lock-' + conn.id;
const row = { state: state, user_id: conn.cfg.connectedBy, provider: 'qbo_lock', redirect_to: '', expires_at: new Date(Date.now() + 120000).toISOString() };
try { await pgInsert(env, 'oauth_states', row); return true; }
catch (e) {
const held = await pgSelectOne(env, 'oauth_states', 'state=' + pgEq(state) + '&select=expires_at');
if (held && new Date(held.expires_at).getTime() > Date.now()) return false;
try { await pgDelete(env, 'oauth_states', 'state=' + pgEq(state)); await pgInsert(env, 'oauth_states', row); return true; } catch (e2) { return false; }
}
}
async function qboReleaseLock(env, conn) {
try { await pgDelete(env, 'oauth_states', 'state=' + pgEq('qbo-lock-' + conn.id)); } catch (e) {}
}
// How far back the first import reaches for paid invoices (and their
// payments), so Collected and the monthly reports have history from day one.
// Open invoices are always imported regardless of age.
const QBO_HISTORY_MONTHS = 24;
function qboHistoryCutoff(env) {
const months = parseInt(env.QBO_HISTORY_MONTHS, 10);
const d = new Date(); d.setUTCMonth(d.getUTCMonth() - (months > 0 ? months : QBO_HISTORY_MONTHS)); d.setUTCDate(1);
return d.toISOString().slice(0, 10);
}
// withHistory: the connect-time import also pulls the last QBO_HISTORY_MONTHS
// of paid invoices; the CDC fallback re-import only needs the open book.
function qboStartImport(cfg, withHistory) {
return { import: { phase: 'open', start: 1, startedAt: new Date().toISOString(), imported: 0, reconcileAfter: 0, history: !!withHistory } };
}
// One import step: a page of open invoices, then a reconcile pass over invoices
// clAIms still has open that QuickBooks no longer lists as open.
async function qboImportStep(env, conn) {
const page = qboPageSize(env);
const imp = Object.assign({}, conn.cfg.import);
if (imp.phase === 'open') {
const invoices = await qboQuery(env, conn, 'Invoice', "Balance > '0'", imp.start, page);
const n = await qboIngestInvoices(env, conn, invoices);
imp.imported = (imp.imported || 0) + n;
if (invoices.length < page) { imp.phase = imp.history ? 'history' : 'reconcile'; imp.start = 1; imp.reconcileAfter = 0; } else { imp.start += page; }
await qboSaveConfig(env, conn, { import: imp, lastError: null });
return;
}
if (imp.phase === 'history') {
// Paid invoices back to the cutoff (open ones were already handled above).
const since = imp.historySince || qboHistoryCutoff(env);
const rows = await qboQuery(env, conn, 'Invoice', "TxnDate >= '" + since + "'", imp.start, page);
const paid = rows.filter(function (inv) { return !(Number(inv.Balance) > 0); });
const n = await qboIngestInvoices(env, conn, paid);
imp.imported = (imp.imported || 0) + n;
imp.historySince = since;
if (rows.length < page) { imp.phase = 'reconcile'; imp.reconcileAfter = 0; } else { imp.start += page; }
await qboSaveConfig(env, conn, { import: imp, lastError: null });
return;
}
if (imp.phase === 'reconcile') {
const stale = await pgSelect(env, 'accounts', 'tenant_id=' + pgEq(conn.tenant_id) + '&' + (await qboOwnRowsFilter(env, conn, 'external_id', qboExtPrefix)) +
'&status=neq.paid&updated_at=lt.' + encodeURIComponent(imp.startedAt) + '&id=gt.' + (imp.reconcileAfter || 0) + '&select=id,external_id&order=id.asc&limit=' + page);
if (stale.length) {
const ids = stale.map(function (a) { return String(a.external_id).slice(qboExtPrefix(conn).length); });
const found = await qboFetchByIds(env, conn, 'Invoice', ids);
await qboIngestInvoices(env, conn, found);
const foundIds = {}; for (const f of found) foundIds[String(f.Id)] = true;
await qboMarkInvoicesDeleted(env, conn, ids.filter(function (id) { return !foundIds[id]; }));
imp.reconcileAfter = stale[stale.length - 1].id;
}
if (stale.length < page) {
imp.phase = 'done';
await qboSaveConfig(env, conn, { import: imp, cdcAt: imp.startedAt, lastFullSyncAt: new Date().toISOString(), lastError: null }, { last_synced_at: new Date().toISOString() });
return;
}
await qboSaveConfig(env, conn, { import: imp });
}
}
// Everything that changed since the last pull, in one call.
// How often the change feed is polled per company file. Intuit's webhook
// already triggers a pull the moment an invoice, payment or customer
// changes, so the poll is a safety net, not the delivery path - and every
// poll is a metered read against the app's monthly allowance (10 files
// polled every minute burned the Builder tier's 500,000 calls by Nov 30).
// Revolve asked for a two-minute safety net on top of the webhooks (about
// 7,200 CDC calls a day across 10 files - watch the monthly allowance).
const QBO_CDC_POLL_MS = 2 * 60000;
async function qboCdcStep(env, conn, opts) {
opts = opts || {};
// A change batch too big for one step is worked through across steps.
if (conn.cfg.cdcPending) return qboCdcDrain(env, conn);
const startedAt = new Date().toISOString();
const since = conn.cfg.cdcAt ? new Date(conn.cfg.cdcAt) : null;
if (!since || Date.now() - since.getTime() > QBO_CDC_MAX_DAYS * 86400000) {
await qboSaveConfig(env, conn, qboStartImport(conn.cfg));
return qboImportStep(env, conn);
}
if (!opts.force && Date.now() - since.getTime() < QBO_CDC_POLL_MS) {
// Not due yet: only the self-timed housekeeping (hourly credits, daily
// sweep and parent tags), which costs nothing when nothing is due.
if (conn.cfg.throttledUntil) await qboSaveConfig(env, conn, { throttledUntil: null });
try { await qboUnappliedRefresh(env, conn); } catch (e) { console.log('QBO_UNAPPLIED_FAILED integration=' + conn.id + ' ' + (e && e.message)); }
try { await qboAgingRefresh(env, conn); } catch (e) { console.log('QBO_AGING_FAILED integration=' + conn.id + ' ' + (e && e.message)); if (e && e.status === 429) throw e; }
try { await qboParentRefresh(env, conn); } catch (e) { console.log('QBO_PARENTS_FAILED integration=' + conn.id + ' ' + (e && e.message)); }
try { await qboBalanceSweepStep(env, conn); } catch (e) { console.log('QBO_SWEEP_FAILED integration=' + conn.id + ' ' + (e && e.message)); }
return;
}
// Two minutes of overlap so nothing slips between runs; re-reading is harmless.
const changedSince = new Date(since.getTime() - 120000).toISOString();
const data = await qboGet(env, conn, 'cdc?entities=Invoice,Payment,Customer&changedSince=' + encodeURIComponent(changedSince));
const groups = (data.CDCResponse && data.CDCResponse[0] && data.CDCResponse[0].QueryResponse) || [];
const liveInvoices = {}; const deletedInvoices = []; const livePayments = []; const deletedPayments = []; const changedCustomers = [];
for (const g of groups) {
for (const inv of (g.Invoice || [])) { if (inv.status === 'Deleted') deletedInvoices.push(String(inv.Id)); else liveInvoices[String(inv.Id)] = inv; }
for (const p of (g.Payment || [])) { if (p.status === 'Deleted') deletedPayments.push(String(p.Id)); else livePayments.push(p); }
for (const c of (g.Customer || [])) { if (c.status !== 'Deleted') changedCustomers.push(String(c.Id)); }
}
// A customer whose contact details changed: re-read their open invoices so the
// point of contact on the dashboard follows the edit.
for (const cid of changedCustomers.slice(0, 20)) {
const open = await qboQuery(env, conn, 'Invoice', "CustomerRef = " + qboQuote(cid) + " AND Balance > '0'", 1, 100);
for (const inv of open) if (!liveInvoices[String(inv.Id)]) liveInvoices[String(inv.Id)] = inv;
}
const toRead = {};
for (const p of livePayments) for (const line of (p.Line || [])) for (const lt of (line.LinkedTxn || [])) {
if (lt && lt.TxnType === 'Invoice' && !liveInvoices[String(lt.TxnId)]) toRead[String(lt.TxnId)] = true;
}
// A payment that was unapplied or reversed no longer names the invoice it
// used to pay, so that invoice is found from our own ledger and re-read.
for (const p of livePayments.slice(0, 50)) {
try {
const prefix = qboPayPrefix(conn) + p.Id + '-';
const rows = await pgSelect(env, 'invoice_payments', 'tenant_id=' + pgEq(conn.tenant_id) + '&external_id=like.' + encodeURIComponent(prefix + '*') + '&select=external_id');
for (const r of rows) { const invId = String(r.external_id).slice(prefix.length).split('-')[0]; if (invId && !liveInvoices[invId]) toRead[invId] = true; }
} catch (e) {}
}
for (const id of await qboRemovePayments(env, conn, deletedPayments)) { if (!liveInvoices[id]) toRead[id] = true; }
const count = Object.keys(liveInvoices).length + Object.keys(toRead).length;
// A burst bigger than one step can carry (a bulk edit, a long outage) is
// queued and worked through a page at a time by the following steps. Only
// an absurd burst falls back to re-importing the book.
if (count > qboPageSize(env)) {
const ids = Object.keys(liveInvoices).concat(Object.keys(toRead));
if (ids.length > 5000) { await qboSaveConfig(env, conn, qboStartImport(conn.cfg)); return qboImportStep(env, conn); }
await qboSaveConfig(env, conn, { cdcPending: { ids: ids, deleted: deletedInvoices, startedAt: startedAt, total: ids.length } });
return qboCdcDrain(env, conn);
}
const invoices = Object.keys(liveInvoices).map(function (k) { return liveInvoices[k]; });
const fetched = await qboFetchByIds(env, conn, 'Invoice', Object.keys(toRead));
await qboIngestInvoices(env, conn, invoices.concat(fetched));
await qboMarkInvoicesDeleted(env, conn, deletedInvoices);
await qboSaveConfig(env, conn, { cdcAt: startedAt, lastError: null, throttledUntil: null }, { last_synced_at: new Date().toISOString() });
// Housekeeping that does not depend on change notifications: unapplied
// payments and credit memos (hourly) and the open-balance sweep (daily).
try { await qboUnappliedRefresh(env, conn); } catch (e) { console.log('QBO_UNAPPLIED_FAILED integration=' + conn.id + ' ' + (e && e.message)); }
try { await qboAgingRefresh(env, conn); } catch (e) { console.log('QBO_AGING_FAILED integration=' + conn.id + ' ' + (e && e.message)); }
try { await qboParentRefresh(env, conn); } catch (e) { console.log('QBO_PARENTS_FAILED integration=' + conn.id + ' ' + (e && e.message)); }
try { await qboBalanceSweepStep(env, conn); } catch (e) { console.log('QBO_SWEEP_FAILED integration=' + conn.id + ' ' + (e && e.message)); }
}
// Every open invoice in QuickBooks, compared with what we hold, once a day.
// Catches what change notifications can miss: a payment reversed or deleted
// without the invoice itself being touched, an invoice we never received, a
// balance that drifted. One page of 1,000 per step, then fixes in batches.
const QBO_SWEEP_EVERY_MS = 24 * 3600000;
async function qboBalanceSweepStep(env, conn) {
const cfg = conn.cfg || {};
let sweep = cfg.sweep || null;
if (!sweep) {
const last = cfg.sweepAt ? new Date(cfg.sweepAt).getTime() : 0;
// uploadSweepAt: the first sweep after IES Upload Status started flowing
// runs straight away so existing open invoices pick up their marks.
if (Date.now() - last < QBO_SWEEP_EVERY_MS && cfg.uploadSweepAt) return;
sweep = { phase: 'scan', start: 1, fix: [], startedAt: new Date().toISOString(), scanned: 0, found: 0, marks: 0 };
}
if (sweep.phase === 'scan') {
const page = await qboQuery(env, conn, 'Invoice', "Balance > '0'", sweep.start, 1000);
const prefix = qboExtPrefix(conn);
const byExt = {};
for (const chunk of qboChunks(page.map(function (inv) { return prefix + inv.Id; }), 100)) {
const rows = await pgSelect(env, 'accounts', 'tenant_id=' + pgEq(conn.tenant_id) + '&external_id=in.(' + chunk.map(function (x) { return '"' + String(x).replace(/"/g, '') + '"'; }).join(',') + ')&select=external_id,status,amount,paid_amount,portal_uploaded_at,portal_uploaded_by');
for (const r of rows) byExt[r.external_id] = r;
}
for (const inv of page) {
const ours = byExt[prefix + inv.Id];
const qboBal = round2(inv.Balance);
const ourBal = ours ? round2(Number(ours.amount || 0) - Number(ours.paid_amount || 0)) : null;
// IES says uploaded but we show no mark, or IES's own mark was withdrawn:
// re-read the invoice so the ingest applies the same rules as a live change.
const ies = qboUploadStatus(inv);
const markMismatch = !!ours && ((ies === true && !ours.portal_uploaded_at) || (ies === false && ours.portal_uploaded_at && /^IES\b/i.test(String(ours.portal_uploaded_by || ''))));
if (markMismatch) sweep.marks = (sweep.marks || 0) + 1;
if (!ours || ours.status === 'paid' || Math.abs(ourBal - qboBal) > 0.005 || markMismatch) { if (sweep.fix.length < 2000) sweep.fix.push(String(inv.Id)); sweep.found++; }
}
sweep.scanned += page.length;
if (page.length < 1000) sweep.phase = 'fix'; else sweep.start += 1000;
await qboSaveConfig(env, conn, { sweep: sweep });
return;
}
if (sweep.phase === 'fix') {
const batch = sweep.fix.splice(0, 60);
if (batch.length) {
const fetched = await qboFetchByIds(env, conn, 'Invoice', batch);
await qboIngestInvoices(env, conn, fetched);
}
if (sweep.fix.length) { await qboSaveConfig(env, conn, { sweep: sweep }); return; }
console.log('QBO_SWEEP_DONE integration=' + conn.id + ' scanned=' + sweep.scanned + ' fixed=' + sweep.found + ' uploadMarks=' + (sweep.marks || 0));
const doneAt = new Date().toISOString();
await qboSaveConfig(env, conn, { sweep: null, sweepAt: doneAt, uploadSweepAt: cfg.uploadSweepAt || doneAt, sweepLast: { scanned: sweep.scanned, fixed: sweep.found, uploadMarks: sweep.marks || 0, at: doneAt } });
}
}
// Money QuickBooks holds for a customer that is not applied to any invoice:
// payments with an unapplied amount and credit memos with a balance. Kept in
// unapplied_credits, replaced wholesale for the company every hour, and shown
// on the account so the team knows a balance may already be covered.
const QBO_UNAPPLIED_EVERY_MS = 25 * 60000;
async function qboQueryAll(env, conn, entity, where, maxPages) {
const out = []; let start = 1;
for (let i = 0; i < (maxPages || 5); i++) {
const page = await qboQuery(env, conn, entity, where, start, 1000);
for (const r of page) out.push(r);
if (page.length < 1000) break;
start += 1000;
}
return out;
}
async function qboUnappliedRefresh(env, conn) {
const cfg = conn.cfg || {};
const last = cfg.unappliedAt ? new Date(cfg.unappliedAt).getTime() : 0;
if (Date.now() - last < QBO_UNAPPLIED_EVERY_MS) return;
let payments = [];
try { payments = await qboQueryAll(env, conn, 'Payment', "UnappliedAmt > '0'"); }
catch (e) {
// Not every realm lets UnappliedAmt be filtered: scan the last 18 months.
const since = new Date(Date.now() - 548 * 86400000).toISOString().slice(0, 10);
payments = (await qboQueryAll(env, conn, 'Payment', "TxnDate >= '" + since + "'", 8)).filter(function (p) { return Number(p.UnappliedAmt) > 0.005; });
}
const memos = await qboQueryAll(env, conn, 'CreditMemo', "Balance > '0'");
const rows = [];
const prefix = qboExtPrefix(conn);
// The top-level customer of every credit, so a credit sitting on one
// sub-customer nets against invoices on its siblings the way the QuickBooks
// aging does (an unapplied payment on "IG 001" offsets "IG008" under the same
// parent).
const parentOf = {};
try {
const custIds = payments.concat(memos).map(function (t) { return t.CustomerRef && t.CustomerRef.value; }).filter(Boolean);
for (const c of await qboFetchByIds(env, conn, 'Customer', custIds)) parentOf[String(c.Id)] = qboTopLevelCustomer(c);
} catch (e) { console.log('QBO_UNAPPLIED_PARENTS_FAILED integration=' + conn.id + ' ' + (e && e.message)); }
for (const p of payments) {
const amt = round2(p.UnappliedAmt);
if (!(amt > 0)) continue;
rows.push({ tenant_id: conn.tenant_id, integration_id: conn.id, external_id: prefix + 'UP' + p.Id, kind: 'payment', customer_name: String((p.CustomerRef && p.CustomerRef.name) || '').slice(0, 200), parent_name: parentOf[String(p.CustomerRef && p.CustomerRef.value)] || null, amount: amt,
txn_date: p.TxnDate || null, reference: p.PaymentRefNum ? String(p.PaymentRefNum).slice(0, 80) : null, memo: p.PrivateNote ? String(p.PrivateNote).slice(0, 300) : null, total_amount: round2(p.TotalAmt), updated_at: new Date().toISOString() });
}
for (const cm of memos) {
const amt = round2(cm.Balance);
if (!(amt > 0)) continue;
rows.push({ tenant_id: conn.tenant_id, integration_id: conn.id, external_id: prefix + 'UC' + cm.Id, kind: 'credit_memo', customer_name: String((cm.CustomerRef && cm.CustomerRef.name) || '').slice(0, 200), parent_name: parentOf[String(cm.CustomerRef && cm.CustomerRef.value)] || null, amount: amt,
txn_date: cm.TxnDate || null, reference: cm.DocNumber ? String(cm.DocNumber).slice(0, 80) : null, memo: ((cm.CustomerMemo && cm.CustomerMemo.value) || cm.PrivateNote) ? String((cm.CustomerMemo && cm.CustomerMemo.value) || cm.PrivateNote).slice(0, 300) : null, total_amount: round2(cm.TotalAmt), updated_at: new Date().toISOString() });
}
await pgDelete(env, 'unapplied_credits', 'tenant_id=' + pgEq(conn.tenant_id) + '&integration_id=' + pgEq(conn.id) + '&kind=neq.journal');
for (const r of rows.slice(0, 2000)) { try { await pgInsert(env, 'unapplied_credits', r); } catch (e) {} }
await qboSaveConfig(env, conn, { unappliedAt: new Date().toISOString(), unappliedCount: rows.length });
}

/* ---- The IES / QuickBooks A/R aging itself, hourly ----
   One report call per company file (AgedReceivableDetail as of today) gives
   every open item the way the IES aging shows it: invoices, unapplied
   payments, credit memos AND the journal entries, deposits and other A/R
   charges that are not invoices and that nothing else syncs. From it:
   1. "other" A/R items are stored as kind 'journal' credits (signed: a credit
      to A/R nets like a credit memo, a debit adds to the customer's A/R), so
      the dashboard matches the aging for customers like Galen Terrace and
      Willow Pointe;
   2. every sub-customer on the report is tagged with its top-level customer
      (the report prints "Parent:Child"), so roll-ups are right without the
      customer-list backfill;
   3. a tie-out: per top-level customer, the aging total vs what clAIms holds
      (open invoices less credits), plus invoice-level differences. Saved on
      the connection (cfg.tieout) and shown on the Integrations tab. */
const QBO_AGING_EVERY_MS = 25 * 60000;
const QBO_AGING_LIST_MAX = 60;
function qboReportColumns(rep) {
const cols = (rep && rep.Columns && rep.Columns.Column) || [];
const idx = {};
cols.forEach(function (c, i) {
const t = String(c.ColTitle || '').toLowerCase(), ty = String(c.ColType || '').toLowerCase();
if (idx.date == null && (ty === 'tx_date' || t === 'date')) idx.date = i;
if (idx.type == null && (ty === 'txn_type' || t === 'transaction type')) idx.type = i;
if (idx.num == null && (ty === 'doc_num' || t === 'num')) idx.num = i;
if (idx.customer == null && (ty === 'cust_name' || t === 'customer' || t === 'name')) idx.customer = i;
if (idx.open == null && (/open_bal/.test(ty) || t === 'open balance')) idx.open = i;
if (idx.amount == null && (ty === 'subt_amount' || ty === 'amount' || t === 'amount')) idx.amount = i;
});
return idx;
}
function qboReportDataRows(rep) {
const out = [];
(function walk(rows) {
for (const r of ((rows && rows.Row) || [])) {
if (r.ColData && (r.type === 'Data' || !r.type) && !r.Header) out.push(r.ColData);
if (r.Rows) walk(r.Rows);
}
})(rep && rep.Rows);
return out;
}
function qboAgingItems(rep) {
const idx = qboReportColumns(rep);
if (idx.customer == null || idx.open == null) throw new Error('AgedReceivableDetail: unexpected columns ' + JSON.stringify((rep.Columns && rep.Columns.Column || []).map(function (c) { return c.ColTitle; })));
const items = [];
for (const cd of qboReportDataRows(rep)) {
const get = function (i) { return i == null || !cd[i] ? '' : String(cd[i].value == null ? '' : cd[i].value).trim(); };
const full = get(idx.customer); if (!full) continue;
const open = round2(parseFloat(get(idx.open).replace(/[^0-9.\-]/g, '')) || 0);
const segs = full.split(':').map(function (x) { return x.trim(); }).filter(Boolean);
let id = null; for (const c of cd) { if (c && c.id) { id = String(c.id); break; } }
items.push({ full: full, customer: segs[segs.length - 1] || full, parent: segs.length > 1 ? segs[0] : null, type: get(idx.type), num: get(idx.num), date: get(idx.date), amount: round2(parseFloat(get(idx.amount).replace(/[^0-9.\-]/g, '')) || 0), open: open, id: id });
}
return items;
}
function qboTopOf(parent, name) { return String(parent || name || '').trim(); }
function qboKey(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
// Invoice numbers: IES prints "5" where clAIms stores "0005", so compare without leading zeros.
function qboNumKey(s) { return qboKey(s).replace(/^0+(?=\d)/, ''); }
// One invoice number can appear twice in IES (two QBO invoices with the same
// DocNumber), so the invoice-level tie-out sums open balances per number.
function qboInvAdd(map, k, num, customer, open, date) {
if (!map[k]) { map[k] = { num: num, customer: customer, open: 0, date: date, count: 0 }; }
map[k].open = round2(map[k].open + open); map[k].count += 1;
if (map[k].count > 1 && map[k].customer !== customer) map[k].customer = map[k].customer + ' / ' + customer;
}
async function qboAgingRefresh(env, conn, opts) {
opts = opts || {};
const cfg = conn.cfg || {};
const last = cfg.agingAt ? new Date(cfg.agingAt).getTime() : 0;
if (!opts.force && Date.now() - last < QBO_AGING_EVERY_MS) return null;
const asOf = todayCentral();
const rep = await qboGet(env, conn, 'reports/AgedReceivableDetail?report_date=' + asOf + '&aging_method=Report_Date');
const items = qboAgingItems(rep);
const now = new Date().toISOString();
const prefix = qboExtPrefix(conn);
// 1. A/R items that are not invoices, credit memos or unapplied payments.
const others = items.filter(function (it) { return !/^(invoice|credit memo|payment)$/i.test(it.type) && Math.abs(it.open) > 0.005; });
const rows = others.map(function (it) {
return { tenant_id: conn.tenant_id, integration_id: conn.id, external_id: prefix + 'UJ' + (it.id || (it.type + '-' + it.num + '-' + it.date + '-' + it.open).replace(/[^A-Za-z0-9.\-]+/g, '_').slice(0, 60)),
kind: 'journal', customer_name: it.customer.slice(0, 200), parent_name: it.parent ? it.parent.slice(0, 200) : null, amount: round2(-it.open), txn_date: qboReportDate(it.date),
reference: (it.num ? it.num + ' ' : '') + it.type, memo: it.type + ' on the IES A/R aging' + (it.open > 0 ? ' (adds to the balance)' : ' (credit)'), total_amount: round2(Math.abs(it.amount || it.open)), updated_at: now };
});
await pgDelete(env, 'unapplied_credits', 'tenant_id=' + pgEq(conn.tenant_id) + '&integration_id=' + pgEq(conn.id) + '&kind=eq.journal');
for (const r of rows.slice(0, 500)) { try { await pgInsert(env, 'unapplied_credits', r); } catch (e) {} }
// 2. Top-level customer for every sub-customer the report names.
const byParent = {}; const parentOfChild = {};
for (const it of items) { if (it.parent) { parentOfChild[qboKey(it.customer)] = it.parent; (byParent[it.parent] = byParent[it.parent] || {})[it.customer] = 1; } }
for (const parent of Object.keys(byParent)) {
for (const chunk of qboChunks(Object.keys(byParent[parent]), 40)) {
const names = chunk.map(function (n) { return '"' + String(n).replace(/"/g, '').replace(/\\/g, '') + '"'; }).join(',');
try { await pgUpdate(env, 'accounts', 'tenant_id=' + pgEq(conn.tenant_id) + '&integration_id=' + pgEq(conn.id) + '&customer_name=in.(' + encodeURIComponent(names) + ')&or=(qbo_parent.is.null,qbo_parent.neq.' + encodeURIComponent('"' + parent.replace(/"/g, '') + '"') + ')', { qbo_parent: parent.slice(0, 200), updated_at: now }); } catch (e) { console.log('QBO_AGING_PARENT_FAILED integration=' + conn.id + ' ' + (e && e.message)); }
try { await pgUpdate(env, 'unapplied_credits', 'tenant_id=' + pgEq(conn.tenant_id) + '&integration_id=' + pgEq(conn.id) + '&customer_name=in.(' + encodeURIComponent(names) + ')&parent_name=is.null', { parent_name: parent.slice(0, 200) }); } catch (e) {}
}
}
// 3. Tie-out: IES per top-level customer vs clAIms (open invoices less credits).
const qbo = {}; const qboInv = {};
for (const it of items) {
const k = qboKey(qboTopOf(it.parent, it.customer)); if (!qbo[k]) qbo[k] = { name: qboTopOf(it.parent, it.customer), total: 0 };
qbo[k].total = round2(qbo[k].total + it.open);
if (/^invoice$/i.test(it.type) && it.num) qboInvAdd(qboInv, qboNumKey(it.num), it.num, it.full, it.open, it.date);
}
const accts = await pgSelectAll(env, 'accounts', 'tenant_id=' + pgEq(conn.tenant_id) + '&integration_id=' + pgEq(conn.id) + '&status=neq.paid&select=customer_name,qbo_parent,invoice_number,amount,paid_amount,credit_amount,invoiced_at');
const credits = await pgSelectAll(env, 'unapplied_credits', 'tenant_id=' + pgEq(conn.tenant_id) + '&integration_id=' + pgEq(conn.id) + '&select=customer_name,parent_name,kind,amount');
const claims = {}; const claimsInv = {};
const topFor = function (name, parent) { return qboTopOf(parent || parentOfChild[qboKey(name)], name); };
for (const a of (accts || [])) {
const bal = round2(Number(a.amount || 0) - Number(a.paid_amount || 0) - Number(a.credit_amount || 0));
const day = a.invoiced_at ? String(a.invoiced_at).slice(0, 10) : '';
if (!(bal > 0.005) || !day || day > asOf) continue;
const top = topFor(a.customer_name, a.qbo_parent); const k = qboKey(top);
if (!claims[k]) claims[k] = { name: top, total: 0 };
claims[k].total = round2(claims[k].total + bal);
if (a.invoice_number) qboInvAdd(claimsInv, qboNumKey(a.invoice_number), a.invoice_number, a.customer_name, bal, day);
}
for (const c of (credits || [])) {
const top = topFor(c.customer_name, c.parent_name); const k = qboKey(top);
if (!claims[k]) claims[k] = { name: top, total: 0 };
claims[k].total = round2(claims[k].total - Number(c.amount || 0));
}
const keys = {}; Object.keys(qbo).forEach(function (k) { keys[k] = 1; }); Object.keys(claims).forEach(function (k) { keys[k] = 1; });
const mismatches = []; let matched = 0, customerCount = 0, qboTotal = 0, claimsTotal = 0;
for (const k of Object.keys(keys)) {
const q = qbo[k] ? qbo[k].total : 0, c = claims[k] ? claims[k].total : 0;
qboTotal = round2(qboTotal + q); claimsTotal = round2(claimsTotal + c);
// A customer whose open invoices and credits net to $0.00 on both sides
// (e.g. an unapplied payment the size of the open invoice) ties, and is
// not a customer with a balance, so it is left out of the count entirely.
if (Math.abs(q - c) <= 0.005) { if (Math.abs(q) > 0.005 || Math.abs(c) > 0.005) { matched++; customerCount++; } continue; }
customerCount++;
mismatches.push({ customer: (qbo[k] || claims[k]).name, ies: q, claims: c, diff: round2(c - q) });
}
mismatches.sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
const missingInClaims = [], missingInIes = [], balanceDiffers = [];
for (const k of Object.keys(qboInv)) { const q = qboInv[k], c = claimsInv[k]; if (!c) missingInClaims.push(q); else if (Math.abs(q.open - c.open) > 0.005) balanceDiffers.push({ num: q.num, customer: q.customer, ies: q.open, claims: c.open }); }
for (const k of Object.keys(claimsInv)) { if (!qboInv[k]) missingInIes.push(claimsInv[k]); }
// An invoice "open in IES, not in clAIms" is usually one clAIms already has
// as paid by a payment dated after the aging date (a payment entered today
// for tomorrow): the aging as of today still shows it open. Say so, and
// mark the customer's line the same way, so nobody chases it.
try {
if (missingInClaims.length) {
const nums = missingInClaims.slice(0, 60).map(function (q) { return '"' + String(q.num).replace(/"/g, '') + '"'; }).join(',');
const paidRows = await pgSelect(env, 'accounts', 'tenant_id=' + pgEq(conn.tenant_id) + '&integration_id=' + pgEq(conn.id) + '&status=eq.paid&invoice_number=in.(' + encodeURIComponent(nums) + ')&select=id,invoice_number,customer_name,qbo_parent') || [];
if (paidRows.length) {
const pays = await pgSelect(env, 'invoice_payments', 'tenant_id=' + pgEq(conn.tenant_id) + '&account_id=in.(' + paidRows.map(function (r) { return r.id; }).join(',') + ')&deposited_on=gt.' + asOf + '&select=account_id,deposited_on,amount,reference') || [];
const payByAcct = {}; pays.forEach(function (pm) { payByAcct[pm.account_id] = pm; });
const postDatedCustomers = {};
paidRows.forEach(function (r) {
const pm = payByAcct[r.id]; if (!pm) return;
const q = missingInClaims.find(function (x) { return qboNumKey(x.num) === qboNumKey(r.invoice_number); }); if (!q) return;
q.postDated = true; q.paidOn = pm.deposited_on; q.paidRef = pm.reference || null;
postDatedCustomers[qboKey(topFor(r.customer_name, r.qbo_parent))] = pm.deposited_on;
});
mismatches.forEach(function (m) { const d = postDatedCustomers[qboKey(m.customer)]; if (d && Math.abs(Math.abs(m.diff) - Math.abs(m.ies - m.claims)) < 0.01) m.postDated = true, m.paidOn = d; });
}
}
} catch (e) {}
const tieout = { at: now, asOf: asOf, iesTotal: qboTotal, claimsTotal: claimsTotal, customers: customerCount, matched: matched, mismatchCount: mismatches.length, postDatedCount: missingInClaims.filter(function (x) { return x.postDated; }).length,
mismatches: mismatches.slice(0, QBO_AGING_LIST_MAX), otherItems: others.length, otherItemsTotal: round2(others.reduce(function (s, it) { return s + it.open; }, 0)),
invoices: { missingInClaimsCount: missingInClaims.length, missingInClaims: missingInClaims.slice(0, QBO_AGING_LIST_MAX), missingInIesCount: missingInIes.length, missingInIes: missingInIes.slice(0, QBO_AGING_LIST_MAX), balanceDiffersCount: balanceDiffers.length, balanceDiffers: balanceDiffers.slice(0, QBO_AGING_LIST_MAX) } };
await qboSaveConfig(env, conn, { agingAt: now, tieout: tieout });
return tieout;
}
function qboReportDate(s) {
const m = String(s || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
if (m) return m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
return /^\d{4}-\d{2}-\d{2}/.test(String(s || '')) ? String(s).slice(0, 10) : null;
}
// POST /api/quickbooks/tieout { id } - admin: pull the aging now and tie out.
async function handleQuickBooksTieout(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
let body; try { body = await request.json(); } catch (e) { body = {}; }
const conns = await qboLoadConns(env, 'tenant_id=' + pgEq(user.tenant_id) + (body.id ? '&id=' + pgEq(body.id) : ''));
const out = [];
for (const conn of conns) {
if (conn.status !== 'connected') continue;
try { const t = await qboAgingRefresh(env, conn, { force: true }); out.push({ id: conn.id, companyName: conn.cfg.companyName || null, ok: true, tieout: t }); }
catch (e) {
const monthlyCap = e && e.status === 429 && /monthly limit|ThrottleExceeded/i.test(String(e.body || e.message || ''));
out.push({ id: conn.id, companyName: conn.cfg.companyName || null, ok: false, error: monthlyCap ? 'QuickBooks has blocked reads for this month (Intuit app plan limit). The tie-out runs on its own once the limit resets.' : ('Could not pull the aging: ' + String(e && e.message || '').slice(0, 160)) });
}
}
return json({ ok: true, results: out });
}
// GET /api/reports/ies-reconciliation - the reconciliation Michele does by
// hand, as one CSV: for every IES file, every top-level customer with a
// balance on either side, clAIms (open invoices less unapplied payments,
// credit memos and other A/R items - NOT floored at zero, so a customer whose
// credits exceed their invoices shows the same negative balance the IES
// aging shows) beside the IES aging total pulled live, the difference, and
// why. Customers that only hold a credit (nothing open) are included, which
// is the main reason the Accounts tab total and the IES aging total differ.
function csvCell(v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function money2s(n) { return (Math.round(Number(n || 0) * 100) / 100).toFixed(2); }
async function handleIesReconciliation(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin' && user.role !== 'manager') return json({ ok: false, error: 'Admins and managers only' }, 403);
if (!claimsOpsOn(user)) return json({ ok: false, error: 'Not available for this company' }, 404);
const asOf = todayCentral();
const conns = await qboLoadConns(env, 'tenant_id=' + pgEq(user.tenant_id));
const summary = []; const detail = [];
for (const conn of conns) {
const cfg = conn.cfg || {};
const file = cfg.companyName || ('File ' + conn.id);
// clAIms side, per top-level customer.
const accts = await pgSelectAll(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + '&integration_id=' + pgEq(conn.id) + '&status=neq.paid&select=customer_name,qbo_parent,amount,paid_amount,credit_amount,invoiced_at');
const credits = await pgSelectAll(env, 'unapplied_credits', 'tenant_id=' + pgEq(user.tenant_id) + '&integration_id=' + pgEq(conn.id) + '&select=customer_name,parent_name,kind,amount');
// IES side: the aging, live, when the file is connected.
let items = null, iesNote = '';
if (conn.status === 'connected' && !cfg.needsReconnect) {
try { items = qboAgingItems(await qboGet(env, conn, 'reports/AgedReceivableDetail?report_date=' + asOf + '&aging_method=Report_Date')); }
catch (e) { iesNote = (e && e.status === 429) ? 'IES not read: QuickBooks read limit reached - try again later' : ('IES not read: ' + String(e && e.message || e).slice(0, 120)); }
} else {
const since = conn.last_synced_at ? String(conn.last_synced_at).slice(0, 10) : 'unknown date';
iesNote = 'IES not read: QuickBooks connection ' + (conn.status === 'connected' ? 'needs to be reconnected' : 'disconnected') + ' since ' + since + ' - clAIms has not received this file\'s invoices or payments since then. Reconnect under Integrations.';
}
const parentOfChild = {};
if (items) for (const it of items) { if (it.parent) parentOfChild[qboKey(it.customer)] = it.parent; }
const topFor = function (name, parent) { return qboTopOf(parent || parentOfChild[qboKey(name)], name); };
const rows = {};
const rowFor = function (top) { const k = qboKey(top); return rows[k] || (rows[k] = { customer: top, openCount: 0, open: 0, pay: 0, memo: 0, other: 0, ies: null }); };
for (const a of (accts || [])) {
const bal = round2(Number(a.amount || 0) - Number(a.paid_amount || 0) - Number(a.credit_amount || 0));
const day = a.invoiced_at ? String(a.invoiced_at).slice(0, 10) : '';
if (!(bal > 0.005) || !day || day > asOf) continue;
const r = rowFor(topFor(a.customer_name, a.qbo_parent)); r.openCount++; r.open = round2(r.open + bal);
}
for (const c of (credits || [])) {
const r = rowFor(topFor(c.customer_name, c.parent_name)); const amt = Number(c.amount || 0);
if (c.kind === 'payment') r.pay = round2(r.pay + amt); else if (c.kind === 'journal') r.other = round2(r.other + amt); else r.memo = round2(r.memo + amt);
}
if (items) for (const it of items) { const r = rowFor(qboTopOf(it.parent, it.customer)); r.ies = round2((r.ies || 0) + it.open); }
let fileClaims = 0, fileIes = 0, ties = 0, differs = 0, creditOnly = 0;
const list = Object.keys(rows).map(function (k) { return rows[k]; }).sort(function (a, b) { return a.customer.localeCompare(b.customer); });
for (const r of list) {
const net = round2(r.open - r.pay - r.memo - r.other);
const onAging = r.ies != null;
// The aging was read and this customer is not on it: IES says $0.00.
const ies = items ? (onAging ? r.ies : 0) : null;
if (!(Math.abs(net) > 0.005) && !(onAging && Math.abs(r.ies) > 0.005)) continue; // nets to zero on both sides
const diff = items ? round2(net - ies) : null;
let why;
if (!items) why = iesNote;
else if (Math.abs(diff) <= 0.005) { why = net < -0.005 ? 'Ties - credit balance only, nothing open (not shown as A/R on the dashboard)' : 'Ties'; }
else if (!onAging && net > 0) why = 'Open in clAIms, not on the IES aging - usually paid in IES by a payment dated after ' + asOf + '; ties on that day';
else if (!onAging) why = 'Credit or A/R item still in clAIms, customer no longer on the IES aging - applied or cleared in IES; the next credit refresh (every 25 minutes) clears it here';
else if (!r.openCount && !r.pay && !r.memo && !r.other) why = 'On the IES aging, not in clAIms - run Pull from QuickBooks / IES, or the customer is new since the last sync';
else why = 'Differs - see the IES tie-out on the Integrations tab for the invoice-level detail';
if (diff != null) { if (Math.abs(diff) <= 0.005) ties++; else differs++; }
if (net < -0.005 && !r.openCount) creditOnly++;
fileClaims = round2(fileClaims + net); if (onAging) fileIes = round2(fileIes + r.ies);
detail.push([file, r.customer, r.openCount, money2s(r.open), money2s(r.pay), money2s(r.memo), money2s(r.other), money2s(net), items ? money2s(ies) : '', diff != null ? money2s(diff) : '', why]);
}
summary.push([file, conn.status === 'connected' && !cfg.needsReconnect ? 'connected' : 'DISCONNECTED', conn.last_synced_at ? String(conn.last_synced_at).replace('T', ' ').slice(0, 16) : '', items ? money2s(fileIes) : '', money2s(fileClaims), items ? money2s(round2(fileClaims - fileIes)) : '', items ? (ties + ' tie, ' + differs + ' differ, ' + creditOnly + ' credit-balance only') : iesNote]);
}
const lines = [];
lines.push(['clAIms vs IES A/R reconciliation', 'as of ' + asOf, 'run ' + new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC by ' + (user.full_name || user.email)].map(csvCell).join(','));
lines.push('');
lines.push(['IES file', 'QuickBooks connection', 'clAIms last synced (UTC)', 'IES aging total ($)', 'clAIms net A/R incl. credit balances ($)', 'Difference, clAIms - IES ($)', 'Result'].map(csvCell).join(','));
let totIes = 0, totClaims = 0;
for (const srow of summary) { lines.push(srow.map(csvCell).join(',')); totIes += Number(srow[3] || 0); totClaims += Number(srow[4] || 0); }
lines.push(['TOTAL (connected files)', '', '', money2s(totIes), money2s(totClaims), money2s(totClaims - totIes), ''].map(csvCell).join(','));
lines.push('');
lines.push(['How to read this', 'clAIms net A/R = open invoices - unapplied payments - credit memos - other A/R items (journal entries etc.), per top-level QuickBooks customer, NOT floored at $0. That is the same arithmetic as the IES A/R aging, so the two totals tie when the sync is current. The Accounts tab shows collectible A/R instead: it floors each account at $0 and leaves out customers that only hold a credit, which is why its total is higher than the aging.'].map(csvCell).join(','));
lines.push('');
lines.push(['IES file', 'Customer (top level)', 'Open invoices (#)', 'Open invoices ($)', 'Unapplied payments ($)', 'Credit memos ($)', 'Other A/R items ($)', 'clAIms net A/R ($)', 'IES aging ($)', 'Difference, clAIms - IES ($)', 'Why'].map(csvCell).join(','));
for (const d of detail) lines.push(d.map(csvCell).join(','));
try { await logUserActivity(env, user, null, 'report', 'Downloaded the clAIms vs IES reconciliation (' + conns.length + ' files)'); } catch (e) {}
return new Response('\ufeff' + lines.join('\n'), { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="ies-reconciliation-' + asOf + '.csv"', 'Cache-Control': 'no-store' } });
}
// Daily: tag every invoice of a sub-customer with its top-level QuickBooks
// customer (accounts.qbo_parent). New invoices get it on ingest; this covers
// the ones imported before the column existed and customers re-parented in
// QuickBooks. One PATCH per parent, in slices so a file with thousands of
// jobs spreads over a few runs (cfg.parentsCursor carries the position).
const QBO_PARENTS_EVERY_MS = 24 * 3600000;
const QBO_PARENTS_PER_RUN = 120;
async function qboParentRefresh(env, conn) {
const cfg = conn.cfg || {};
const cursor = cfg.parentsCursor || null;
if (!cursor) {
const last = cfg.parentsAt ? new Date(cfg.parentsAt).getTime() : 0;
if (Date.now() - last < QBO_PARENTS_EVERY_MS) return;
}
const jobs = await qboQueryAll(env, conn, 'Customer', 'Job = true', 12);
const byParent = {};
for (const c of jobs) {
const top = qboTopLevelCustomer(c);
const own = String(c.DisplayName || '').trim();
if (!top || !own) continue;
(byParent[top] = byParent[top] || []).push(own);
}
const parents = Object.keys(byParent).sort();
let i = cursor ? Math.max(0, parents.indexOf(cursor.parent)) : 0;
let done = 0;
const now = new Date().toISOString();
for (; i < parents.length && done < QBO_PARENTS_PER_RUN; i++) {
const parent = parents[i];
for (const chunk of qboChunks(byParent[parent], 40)) {
const names = chunk.map(function (n) { return '"' + String(n).replace(/"/g, '').replace(/\\/g, '') + '"'; }).join(',');
try {
await pgUpdate(env, 'accounts', 'tenant_id=' + pgEq(conn.tenant_id) + '&integration_id=' + pgEq(conn.id) + '&customer_name=in.(' + encodeURIComponent(names) + ')&or=(qbo_parent.is.null,qbo_parent.neq.' + encodeURIComponent('"' + parent.replace(/"/g, '') + '"') + ')', { qbo_parent: parent.slice(0, 200), updated_at: now });
} catch (e) { console.log('QBO_PARENT_PATCH_FAILED integration=' + conn.id + ' ' + (e && e.message)); }
done++;
}
}
if (i < parents.length) await qboSaveConfig(env, conn, { parentsCursor: { parent: parents[i], at: now } });
else await qboSaveConfig(env, conn, { parentsCursor: null, parentsAt: now, parentsCount: jobs.length });
}
// GET /api/accounts/unapplied - every unapplied payment and credit memo in
// the company's QuickBooks files, by customer, for the accounts the user can see.
async function handleAccountsUnapplied(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const allRows = await pgSelectAll(env, 'unapplied_credits', 'tenant_id=' + pgEq(user.tenant_id) + '&select=*&order=customer_name.asc,txn_date.desc') || [];
const conns = await qboLoadConns(env, 'tenant_id=' + pgEq(user.tenant_id));
const byConn = {}; for (const c of conns) byConn[String(c.id)] = c;
// A teammate limited to certain IES files only gets the credits held in those files.
const rows = user.role === 'admin' ? allRows : allRows.filter(function (r) { const c = byConn[String(r.integration_id)]; return c && connInScope(user, c) && customerInScope(user, { customer_name: r.customer_name, qbo_parent: r.parent_name, contact_email: '' }); });
const departments = resolveDepartments(user.tenant_departments);
return json({ ok: true, rows: rows.map(function (r) {
const c = byConn[String(r.integration_id)];
return { id: r.id, customerName: r.customer_name, parentName: r.parent_name || null, kind: r.kind, amount: Number(r.amount || 0), totalAmount: r.total_amount == null ? null : Number(r.total_amount), date: r.txn_date, reference: r.reference, memo: r.memo,
file: c ? qboConnOfficeLabel(c) : null, office: c ? officeSlugOf(qboConnOfficeLabel(c)) : null, department: c ? (c.cfg.department || null) : null, departmentLabel: c && c.cfg.department ? (departments[c.cfg.department] || null) : null, company: c ? (c.cfg.companyName || null) : null };
}) });
}
// One page of a queued change batch per step; the last page marks deletions
// and moves the change cursor forward.
async function qboCdcDrain(env, conn) {
const pend = conn.cfg.cdcPending;
if (!pend) return;
const ids = (pend.ids || []).slice();
const page = ids.splice(0, qboPageSize(env));
if (page.length) {
const fetched = await qboFetchByIds(env, conn, 'Invoice', page);
await qboIngestInvoices(env, conn, fetched);
}
if (ids.length) {
await qboSaveConfig(env, conn, { cdcPending: Object.assign({}, pend, { ids: ids }) }, { last_synced_at: new Date().toISOString() });
return;
}
await qboMarkInvoicesDeleted(env, conn, pend.deleted || []);
await qboSaveConfig(env, conn, { cdcPending: null, cdcAt: pend.startedAt, lastError: null }, { last_synced_at: new Date().toISOString() });
}
// Run whatever this connection needs next. Safe to call from anywhere: it
// skips quietly when another run holds the lock or the company is on hold.
// A connection made against the other Intuit environment (sandbox tokens after
// the switch to production, or the reverse) can never work: it is reported as
// needing a reconnect instead of failing on every sync.
function qboEnvMismatch(env, conn) {
const current = qboSandbox(env) ? 'sandbox' : 'production';
return !!(conn && conn.cfg && conn.cfg.environment && conn.cfg.environment !== current);
}
async function qboRunStep(env, conn, opts) {
opts = opts || {};
if (!conn || conn.status !== 'connected' || conn.cfg.needsReconnect || !qboConfigured(env) || qboEnvMismatch(env, conn)) return { ran: false };
const hold = await integrationBillingHold(env, conn.tenant_id);
if (hold) return { ran: false, held: true };
// Intuit's monthly read cap (Builder tier: 500,000 CorePlus calls) blocks
// every read with a 429 until the month rolls over. Once we have seen that,
// no step runs until the back-off passes - the calls would only fail.
if (!opts.force && conn.cfg.throttledUntil && new Date(conn.cfg.throttledUntil).getTime() > Date.now()) return { ran: false, throttled: true };
if (!(await qboAcquireLock(env, conn))) return { ran: false, busy: true };
try {
// Housekeeping left by the connect step (demo rows, the previous company's
// rows) runs here, in its own invocation, before any import touches the book.
if (conn.cfg.cleanup) {
const more = await qboCleanupStep(env, conn);
if (opts.chain !== false) qboContinue(env, conn, opts.ctx);
return { ran: true, cleanup: true, more: more };
}
const importing = conn.cfg.import && conn.cfg.import.phase !== 'done';
if (importing) {
await qboImportStep(env, conn);
} else if (opts.cdc !== false) {
await qboCdcStep(env, conn, { force: !!opts.force });
}
// More to do? Hand the next step to a fresh invocation (its own request budget).
if (conn.cfg.import && conn.cfg.import.phase !== 'done' && opts.chain !== false) qboContinue(env, conn, opts.ctx);
return { ran: true };
} catch (e) {
if (!e.qboAuth) {
console.log('QBO_SYNC_FAILED integration=' + conn.id + ' ' + (e && e.message));
const monthlyCap = e && e.status === 429 && /monthly limit|ThrottleExceeded/i.test(String(e.body || e.message || ''));
try {
if (monthlyCap) {
// Reads are blocked until Intuit's monthly counter resets: stop polling
// for an hour at a time (the next hour's attempt notices when it clears)
// and say so on the Integrations tab instead of "a problem".
await qboSaveConfig(env, conn, { throttledUntil: new Date(Date.now() + 3600000).toISOString(), lastError: 'QuickBooks has blocked reads for this month (Intuit app plan limit reached). Syncing resumes automatically when the limit resets.' });
} else {
await qboSaveConfig(env, conn, { lastError: 'Last sync hit a problem talking to QuickBooks; it will retry automatically.' });
}
} catch (e2) {}
}
return { ran: false, error: true };
} finally {
await qboReleaseLock(env, conn);
}
}

// Self-chaining: after a step, call our own /api/quickbooks/continue so the next
// step runs in a new Worker invocation. The integration's api_key is the bearer.
function qboContinue(env, conn, ctx, opts) {
opts = opts || {};
const run = (async function () {
try {
let key = conn.api_key || null;
if (!key) { const row = await pgSelectOne(env, 'integrations', 'id=' + pgEq(conn.id) + '&select=api_key'); key = row && row.api_key; }
if (!key) return null;
const res = await fetch(SITE_URL + '/api/quickbooks/continue', { method: 'POST', headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(opts.wait ? { wait: true } : {}) });
// Only a JSON reply means the step actually ran in a fresh invocation; a
// self-call Cloudflare short-circuited comes back as the site's HTML.
const ct = res.headers.get('content-type') || '';
if (!res.ok || ct.indexOf('application/json') === -1) { console.log('QBO_CONTINUE_SKIPPED status=' + res.status + ' type=' + ct.slice(0, 40)); return null; }
return await res.json();
} catch (e) { console.log('QBO_CONTINUE_FAILED ' + (e && e.message)); return null; }
})();
if (ctx && ctx.waitUntil) ctx.waitUntil(run);
return run;
}
// Housekeeping deferred from the connect step. cfg.cleanup = { demo: bool,
// purge: { idPrefix, payPrefix, realmId } | null }. Each call does a bounded
// amount of work (so it fits one invocation) and returns true while more
// remains; the caller chains another invocation.
async function qboCleanupStep(env, conn) {
const job = Object.assign({}, conn.cfg.cleanup || {});
if (job.demo) {
try { await demoRemove(env, conn.tenant_id); } catch (e) { console.log('DEMO_REMOVE_FAILED ' + (e && e.message)); }
job.demo = false;
await qboSaveConfig(env, conn, { cleanup: job });
return true;
}
if (job.purge) {
const prevConn = { id: conn.id, tenant_id: conn.tenant_id, cfg: { idPrefix: job.purge.idPrefix || null, payPrefix: job.purge.payPrefix || null } };
const r = await qboPurgeCompanyRows(env, prevConn, { limit: 300 });
console.log('QBO_PREVIOUS_COMPANY_PURGED rows=' + r.deleted + ' more=' + r.more + ' realm=' + job.purge.realmId);
if (r.more) return true;
job.purge = null;
}
await qboSaveConfig(env, conn, { cleanup: null });
return false;
}
async function handleQuickBooksContinue(request, env, ctx) {
const authHeader = request.headers.get('Authorization') || '';
const match = authHeader.match(/^Bearer\s+(.+)$/i);
if (!match) return json({ ok: false }, 401);
const conn = (await qboLoadConns(env, 'api_key=' + pgEq(match[1].trim())))[0];
if (!conn) return json({ ok: false }, 401);
let body; try { body = await request.json(); } catch (e) { body = {}; }
// The step never chains itself: a Worker's call to its own URL is only
// honoured from the cron handler, which drives the next step instead.
const work = qboRunStep(env, conn, { ctx: ctx, chain: false });
// wait=1 (the cron sweep): answer once the step is done, with what is left.
if (body && body.wait) {
const r = await work;
const importing = !!(conn.status === 'connected' && ((conn.cfg.import && conn.cfg.import.phase !== 'done') || conn.cfg.cleanup || conn.cfg.cdcPending));
return json({ ok: true, ran: !!(r && r.ran), busy: !!(r && r.busy), error: !!(r && r.error), importing: importing });
}
if (ctx && ctx.waitUntil) ctx.waitUntil(work); else await work;
return json({ ok: true });
}

/* ---- Routes ---- */
async function handleQuickBooksConnect(request, env) {
const user = await getSessionUser(request, env);
if (!user) return redirectTo('/?login=1');
if (user.role !== 'admin' || !canSelfServeIntegrations(user)) return redirectTo('/dashboard?qbo=not_allowed');
if (!qboConfigured(env)) return redirectTo('/dashboard?qbo=not_configured');
if (!(await importMasterKey(env))) return redirectTo('/dashboard?qbo=not_configured');
const url = new URL(request.url);
// Optional: which clAIms department (business) the company being connected
// belongs to, and which existing connection (if any) is being reconnected.
const departments = resolveDepartments(user.tenant_departments);
const deptParam = String(url.searchParams.get('department') || '').trim();
const department = departments[deptParam] ? deptParam : '';
const reconnectId = parseInt(url.searchParams.get('reconnect'), 10) || 0;
// chain=1: "Connect all companies" - after each company is authorized the
// admin is sent straight back to Intuit's company picker for the next one
// (one sign-in; Intuit keeps the session). Cancelling the picker ends it.
const chain = url.searchParams.get('chain') === '1';
const chainCount = Math.min(parseInt(url.searchParams.get('n'), 10) || 0, 50);
const conns = await qboLoadConns(env, 'tenant_id=' + pgEq(user.tenant_id));
const reconnecting = conns.find(function (c) { return c.id === reconnectId; }) || null;
const limits = planLimitsFor(user);
if (user.tenant_slug !== 'base' && limits.integrations != null && !(reconnecting && reconnecting.status === 'connected')) {
if ((await countIntegrationsConnected(env, user.tenant_id)) >= limits.integrations) return redirectTo('/dashboard?qbo=plan_limit');
}
const state = randomToken();
const redirectParams = new URLSearchParams();
if (department) redirectParams.set('qbo_dept', department);
if (reconnecting) redirectParams.set('qbo_reconnect', String(reconnecting.id));
if (chain) { redirectParams.set('qbo_chain', '1'); redirectParams.set('qbo_n', String(chainCount)); }
await pgInsert(env, 'oauth_states', { state: state, user_id: user.id, provider: 'quickbooks', redirect_to: '/dashboard' + (redirectParams.toString() ? '?' + redirectParams.toString() : ''),
expires_at: new Date(Date.now() + 900000).toISOString() });
const params = new URLSearchParams({ client_id: qboSecret(env, 'CLIENT_ID'), response_type: 'code', scope: QBO_SCOPE,
redirect_uri: qboRedirectUri(), state: state });
return redirectTo(QBO_AUTH_URL + '?' + params.toString());
}

async function handleQuickBooksCallback(request, env, ctx) {
const url = new URL(request.url);
if (url.searchParams.get('error')) {
// Cancelling Intuit's company picker is how "Connect all companies" ends.
const st0 = url.searchParams.get('state') ? await pgSelectOne(env, 'oauth_states', 'state=' + pgEq(url.searchParams.get('state')) + '&provider=' + pgEq('quickbooks') + '&select=state,redirect_to') : null;
if (st0) { try { await pgDelete(env, 'oauth_states', 'state=' + pgEq(st0.state)); } catch (e) {} }
let p0 = new URLSearchParams(); try { p0 = new URL(String((st0 && st0.redirect_to) || '/dashboard'), SITE_URL).searchParams; } catch (e) {}
if (p0.get('qbo_chain') === '1') return redirectTo('/dashboard?qbo=chain_done&n=' + (parseInt(p0.get('qbo_n'), 10) || 0));
return redirectTo('/dashboard?qbo=declined');
}
const code = url.searchParams.get('code'); const state = url.searchParams.get('state'); const realmId = url.searchParams.get('realmId');
if (!code || !state || !realmId) return redirectTo('/dashboard?qbo=failed');
const st = await pgSelectOne(env, 'oauth_states', 'state=' + pgEq(state) + '&provider=' + pgEq('quickbooks') + '&select=*');
if (!st) return redirectTo('/dashboard?qbo=failed');
await pgDelete(env, 'oauth_states', 'state=' + pgEq(state));
if (new Date(st.expires_at) < new Date()) return redirectTo('/dashboard?qbo=expired');
const owner = await pgSelectOne(env, 'users', 'id=' + pgEq(st.user_id) + '&select=id,tenant_id,email,role');
if (!owner || owner.role !== 'admin') return redirectTo('/dashboard?qbo=failed');
// One QuickBooks company feeds one clAIms workspace.
const others = await qboLoadConns(env, 'tenant_id=neq.' + encodeURIComponent(owner.tenant_id) + '&status=' + pgEq('connected'));
if (others.some(function (c) { return String(c.cfg.realmId) === String(realmId); })) return redirectTo('/dashboard?qbo=realm_in_use');
// What the admin chose before signing in (department, which row to reconnect).
let wanted = new URLSearchParams();
try { wanted = new URL(String(st.redirect_to || '/dashboard'), SITE_URL).searchParams; } catch (e) {}
const tenantRow = await pgSelectOne(env, 'tenants', 'id=' + pgEq(owner.tenant_id) + '&select=departments');
const tenantDepartments = resolveDepartments(tenantRow ? tenantRow.departments : null);
const chosenDept = tenantDepartments[String(wanted.get('qbo_dept') || '')] ? String(wanted.get('qbo_dept')) : null;
const reconnectId = parseInt(wanted.get('qbo_reconnect'), 10) || 0;
const chain = wanted.get('qbo_chain') === '1';
const chainCount = (parseInt(wanted.get('qbo_n'), 10) || 0) + 1;
let tokens;
try { tokens = await qboTokenRequest(env, { grant_type: 'authorization_code', code: code, redirect_uri: qboRedirectUri() }); }
catch (e) {
console.log('QBO_TOKEN_EXCHANGE_FAILED ' + (e && e.message) + ' redirect_uri=' + qboRedirectUri() + ' client_id_tail=' + qboSecret(env, 'CLIENT_ID').slice(-6) + ' sandbox=' + qboSandbox(env));
return redirectTo('/dashboard?qbo=token_failed');
}
const nowIso = new Date().toISOString();
// Which row this company lands in: the one already holding this realm, else
// the row the admin asked to reconnect, else a row left behind by the
// previous environment (sandbox -> live), else a brand-new connection.
const mine = await qboLoadConns(env, 'tenant_id=' + pgEq(owner.tenant_id));
const existing = mine.find(function (c) { return String(c.cfg.realmId) === String(realmId); })
|| mine.find(function (c) { return c.id === reconnectId; })
|| mine.find(function (c) { return qboEnvMismatch(env, c); })
|| null;
const prev = existing ? existing.cfg : {};
const sameCompany = !!(prev.oauth && String(prev.realmId) === String(realmId) && prev.cdcAt);
// The first connection in a workspace keeps the original "qbo-" ids; every
// later company gets ids scoped to its realm so the two never collide.
const prefixes = existing ? { idPrefix: prev.idPrefix || null, payPrefix: prev.payPrefix || null } : (mine.length ? qboRealmPrefixes(realmId) : { idPrefix: null, payPrefix: null });
// Housekeeping is handed to the first sync step (its own invocation) rather
// than done here: real books arriving clear any demo invoices/employees, and
// a different company than before (the sandbox company replaced by the real
// one) has its mirrored rows removed before the new import starts. Doing it
// inline blew the per-invocation request budget and left sandbox rows behind.
const cleanup = { demo: !qboSandbox(env),
purge: (existing && prev.realmId && !sameCompany) ? { idPrefix: prev.idPrefix || null, payPrefix: prev.payPrefix || null, realmId: String(prev.realmId) } : null };
const cfg = Object.assign({ provider: 'quickbooks', oauth: true, realmId: String(realmId), environment: qboSandbox(env) ? 'sandbox' : 'production',
connectedBy: owner.id, connectedByEmail: owner.email, connectedAt: nowIso, needsReconnect: false, lastError: null,
department: chosenDept || (sameCompany ? (prev.department || null) : (prev.department || null)),
cdcAt: sameCompany ? prev.cdcAt : null, lastFullSyncAt: sameCompany ? (prev.lastFullSyncAt || null) : null,
import: sameCompany ? (prev.import || null) : qboStartImport(prev, true).import,
cleanup: (cleanup.demo || cleanup.purge) ? cleanup : null }, prefixes,
await qboTokenFields(env, tokens));
const apiKey = randomToken();
const rowPatch = { status: 'connected', api_key: apiKey, connected_at: nowIso, realm_id: String(realmId), config_json: JSON.stringify(cfg) };
let integrationId;
if (existing) { await pgUpdate(env, 'integrations', 'id=' + pgEq(existing.id), rowPatch); integrationId = existing.id; }
else { const ins = await pgInsert(env, 'integrations', Object.assign({ tenant_id: owner.tenant_id, provider: QBO_PROVIDER }, rowPatch)); integrationId = ins && ins.id; }
try { await pgUpdate(env, 'tenants', 'id=' + pgEq(owner.tenant_id), { integration_status: 'complete' }); } catch (e) {}
const conn = { id: integrationId, tenant_id: owner.tenant_id, status: 'connected', api_key: apiKey, cfg: cfg, _access: tokens.access_token, _accessUntil: Date.now() + 3000000 };
try {
const info = await qboGet(env, conn, 'companyinfo/' + encodeURIComponent(realmId));
const name = info && info.CompanyInfo && info.CompanyInfo.CompanyName;
if (name) {
const patch = { companyName: String(name).slice(0, 160) };
// No business chosen up front: match the QuickBooks company name to one
// of the workspace's departments (e.g. "A1 Valet Trash LLC" -> A1 Valet Trash).
if (!cfg.department) { const guess = qboGuessDepartment(name, tenantDepartments); if (guess) patch.department = guess; }
await qboSaveConfig(env, conn, patch);
}
} catch (e) { console.log('QBO_COMPANYINFO_FAILED ' + (e && e.message)); }
// Cleanup, then the first import, are carried forward by the every-minute
// sync sweep (a web request cannot start a fresh invocation of this Worker).
if (chain && chainCount < 50) return redirectTo('/api/quickbooks/connect?chain=1&n=' + chainCount);
return redirectTo('/dashboard?qbo=connected');
}

// One-time backfill of PO number / unit / work description onto invoices that
// were synced before those fields existed. Open invoices only (paid ones are
// not contacted), by IES file, in batches; call again until done:true.
async function handleQuickBooksBackfillDetails(request, env) {
const user = await getSessionUser(request, env);
if (!user || user.role !== 'admin') return json({ ok: false }, 401);
let body = {}; try { body = await request.json(); } catch (e) {}
const limit = Math.min(2000, Math.max(50, parseInt(body.limit, 10) || 600));
const conns = (await qboLoadConns(env, 'tenant_id=' + pgEq(user.tenant_id) + '&status=' + pgEq('connected')));
const todo = await pgSelectAll(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + '&status=neq.paid&work_description=is.null&po_number=is.null&external_id=like.qbo*&select=id,external_id,integration_id&order=id.asc&limit=' + limit) || [];
let updated = 0, missing = 0, calls = 0;
const byConn = {};
todo.forEach(function (a) { (byConn[String(a.integration_id)] = byConn[String(a.integration_id)] || []).push(a); });
for (const conn of conns) {
const rows = byConn[String(conn.id)] || [];
if (!rows.length) continue;
const prefix = qboExtPrefix(conn);
const ids = rows.map(function (a) { return String(a.external_id || '').slice(prefix.length); }).filter(Boolean);
let invoices = [];
try { invoices = await qboFetchByIds(env, conn, 'Invoice', ids); calls += Math.ceil(ids.length / 30); } catch (e) { continue; }
const byId = {}; invoices.forEach(function (inv) { byId[String(inv.Id)] = inv; });
for (const a of rows) {
const inv = byId[String(a.external_id).slice(prefix.length)];
const patch = inv ? { po_number: qboPoNumber(inv), unit_number: qboUnitNumber(inv), work_description: qboWorkDescription(inv) } : null;
if (!patch || (!patch.po_number && !patch.unit_number && !patch.work_description)) { missing++; await pgUpdate(env, 'accounts', 'id=' + pgEq(a.id), { work_description: inv ? '' : null }).catch(function () {}); continue; }
await pgUpdate(env, 'accounts', 'id=' + pgEq(a.id), patch).catch(function () {});
updated++;
}
}
const left = await pgSelect(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + '&status=neq.paid&work_description=is.null&po_number=is.null&external_id=like.qbo*&select=id&limit=1') || [];
return json({ ok: true, considered: todo.length, updated: updated, noDetails: missing, apiCalls: calls, done: left.length === 0 });
}
async function handleQuickBooksStatus(request, env, ctx) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const conns = (await qboLoadConns(env, 'tenant_id=' + pgEq(user.tenant_id))).filter(function (c) { return connInScope(user, c); });
const departments = resolveDepartments(user.tenant_departments);
const canManage = user.role === 'admin' && canSelfServeIntegrations(user);
const envNote = 'clAIms has switched to ' + (qboSandbox(env) ? 'sandbox' : 'live') + ' QuickBooks. Reconnect to link your ' + (qboSandbox(env) ? 'sandbox' : 'real') + ' QuickBooks company.';
const connections = conns.map(function (conn) {
const cfg = conn.cfg;
const envSwitched = qboEnvMismatch(env, conn);
const connected = !!(conn.status === 'connected' && !cfg.needsReconnect && !envSwitched);
const importing = !!(connected && cfg.import && cfg.import.phase !== 'done');
// Unfinished first imports are carried forward by the every-minute sweep.
const needsReconnect = !!(cfg.needsReconnect || (envSwitched && conn.status === 'connected'));
return { id: conn.id, status: conn.status, realmId: cfg.realmId || null, companyName: cfg.companyName || null,
environment: cfg.environment || null, department: cfg.department || null, departmentLabel: cfg.department && departments[cfg.department] ? departments[cfg.department] : null,
office: officeSlugOf(qboConnOfficeLabel(conn)) || null, officeLabel: qboConnOfficeLabel(conn), officeOverride: !!(cfg.office && String(cfg.office).trim()),
connected: connected, needsReconnect: needsReconnect, importing: importing, imported: (cfg.import && cfg.import.imported) || 0,
connectedAt: conn.connected_at || cfg.connectedAt || null, lastSyncedAt: conn.last_synced_at || null, lastError: connected ? (cfg.lastError || null) : null,
reconnectReason: canManage && needsReconnect ? ((envSwitched && conn.status === 'connected') ? envNote : (cfg.lastError || null)) : null };
});
const live = connections.filter(function (c) { return c.connected; });
const first = live[0] || connections[0] || null;
const out = { ok: true, configured: qboConfigured(env), sandbox: qboSandbox(env), connected: live.length > 0,
needsReconnect: connections.some(function (c) { return c.needsReconnect; }), companyName: first ? first.companyName : null,
importing: live.some(function (c) { return c.importing; }), imported: live.reduce(function (n, c) { return n + (c.imported || 0); }, 0),
lastSyncedAt: live.reduce(function (m, c) { return (c.lastSyncedAt && (!m || c.lastSyncedAt > m)) ? c.lastSyncedAt : m; }, null),
lastError: (live.find(function (c) { return c.lastError; }) || {}).lastError || null,
canManage: canManage, connections: connections, departments: departments };
const rr = connections.find(function (c) { return c.reconnectReason; });
if (rr) out.reconnectReason = rr.reconnectReason;
return json(out);
}

// GET /api/quickbooks/diagnose - clAIms operators only. Confirms the live
// Intuit credentials without connecting anything: a token exchange with a
// dummy code is answered "invalid_grant" when the client id/secret pair is
// accepted and "invalid_client" when it is not. No secret values are returned.
async function handleQuickBooksDiagnose(request, env) {
const user = await getSessionUser(request, env);
if (!user || user.role !== 'admin' || user.tenant_slug !== 'base') return json({ ok: false }, 403);
const out = { ok: true, environment: qboSandbox(env) ? 'sandbox' : 'production', apiBase: qboApiBase(env), redirectUri: qboRedirectUri(),
configured: qboConfigured(env), clientIdLength: qboSecret(env, 'CLIENT_ID').length, clientSecretLength: qboSecret(env, 'CLIENT_SECRET').length,
webhookVerifierSet: !!qboSecret(env, 'WEBHOOK_VERIFIER'), webhookVerifierLength: qboSecret(env, 'WEBHOOK_VERIFIER').length };
try {
await qboTokenRequest(env, { grant_type: 'authorization_code', code: 'claims-diagnostic', redirect_uri: qboRedirectUri() });
out.credentials = 'unexpected_success';
} catch (e) {
const msg = String(e && e.message || '');
out.tokenEndpoint = msg.slice(0, 200);
// Intuit answers a dummy code with 400 invalid_grant / "Invalid authorization code"
// once the client id + secret pair has been accepted; a bad pair is 401 invalid_client.
out.credentials = /invalid_grant|invalid authorization code|status=400/i.test(msg) ? 'accepted' : (/invalid_client|unauthorized|status=401/i.test(msg) ? 'rejected' : 'unknown');
}
return json(out);
}

// GET /api/quickbooks/custom-fields-probe?tenant=N - read-only. Asks Intuit's
// Custom Fields (GraphQL) API, with each connection's existing token, for the
// company's custom-field definitions. Tells us whether the token already
// carries enough scope to see QuickBooks Advanced fields such as IES's
// "Upload Status" (an insufficient-scope error means a reconnect with the
// app-foundations.custom-field-definitions.read scope is required). It also
// re-reads one open invoice through the REST API at a recent minor version
// to see whether Advanced fields come back there. Platform admin only; the
// token never leaves the worker.
async function handleQuickBooksCustomFieldsProbe(request, env) {
const user = await getSessionUser(request, env);
if (!user || user.role !== 'admin') return json({ ok: false }, 403);
const url = new URL(request.url);
const tenantParam = parseInt(url.searchParams.get('tenant'), 10);
const tenantId = (user.tenant_slug === 'base' && tenantParam) ? tenantParam : user.tenant_id;
const conns = await qboLoadConns(env, 'tenant_id=' + pgEq(tenantId));
const out = { ok: true, tenantId: tenantId, connections: [] };
for (const conn of conns) {
const r = { id: conn.id, company: (conn.cfg && (conn.cfg.companyName || conn.cfg.realmId)) || String(conn.id), status: conn.status };
if (conn.status !== 'connected') { r.error = 'not connected'; out.connections.push(r); continue; }
try {
const token = await qboAccessToken(env, conn);
const gq = await fetch('https://qb.api.intuit.com/graphql', { method: 'POST', headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'Accept': 'application/json' },
body: JSON.stringify({ query: '{ appFoundationsCustomFieldDefinitions { edges { node { id legacyIDV2 label active associations { associatedEntity active } dataType dropDownOptions { id value active } } } } }' }) });
const txt = await gq.text();
r.graphqlStatus = gq.status;
let parsed = null; try { parsed = JSON.parse(txt); } catch (e) { parsed = null; }
if (parsed && parsed.data && parsed.data.appFoundationsCustomFieldDefinitions) {
const edges = parsed.data.appFoundationsCustomFieldDefinitions.edges || [];
r.definitions = edges.map(function (e) { const n = e.node || {}; return { id: n.id, legacyIDV2: n.legacyIDV2, label: n.label, active: n.active, dataType: n.dataType, options: (n.dropDownOptions || []).map(function (o) { return o.value; }), entities: (n.associations || []).map(function (a) { return a.associatedEntity; }) }; });
} else {
r.graphqlBody = txt.slice(0, 600);
if (parsed && parsed.errors) r.graphqlErrors = parsed.errors.map(function (e) { return (e.message || '') + (e.extensions ? ' ' + JSON.stringify(e.extensions).slice(0, 200) : ''); }).slice(0, 3);
}
} catch (e) { r.graphqlError = String(e && e.message || e).slice(0, 300); }
// Three open invoices through REST at the current minor version: which
// custom fields come back there, with their DefinitionIds?
// Then the same query with include=enhancedAllCustomFields, which is how
// Intuit returns QuickBooks Advanced ("enhanced") custom fields through
// REST. ?doc=<invoice number> targets one specific invoice instead.
try {
const token = await qboAccessToken(env, conn);
const doc = String(url.searchParams.get('doc') || '').replace(/[^0-9A-Za-z_-]/g, '').slice(0, 30);
const sql = doc ? "select * from Invoice where DocNumber = '" + doc + "'" : "select * from Invoice where Balance > '0' maxresults 3";
const shape = function (inv) { return { doc: inv.DocNumber, customFields: (inv.CustomField || []).map(function (f) { return { DefinitionId: f.DefinitionId, Name: f.Name, Type: f.Type, value: f.StringValue == null ? null : String(f.StringValue).slice(0, 40) }; }) }; };
for (const variant of [{ key: 'restMinor' + QBO_MINOR_VERSION, extra: '' }, { key: 'restEnhanced', extra: '&include=enhancedAllCustomFields' }]) {
const q = qboApiBase(env) + '/v3/company/' + encodeURIComponent(conn.cfg.realmId) + '/query?query=' + encodeURIComponent(sql) + '&minorversion=' + QBO_MINOR_VERSION + variant.extra;
const res = await fetch(q, { headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' } });
const body = await res.json().catch(function () { return {}; });
const invs = (body.QueryResponse && body.QueryResponse.Invoice) || [];
r[variant.key] = { status: res.status, invoices: invs.map(shape) };
if (res.status !== 200) r[variant.key].error = JSON.stringify(body).slice(0, 300);
}
// ?scan=N: tally every enhanced custom field across up to N recent
// invoices (name -> value -> count, with sample invoice numbers), plus
// what Preferences says about custom fields with the same include.
const scan = Math.min(1000, parseInt(url.searchParams.get('scan'), 10) || 0);
if (scan > 0) {
const q = qboApiBase(env) + '/v3/company/' + encodeURIComponent(conn.cfg.realmId) + '/query?query=' + encodeURIComponent('select * from Invoice orderby TxnDate desc maxresults ' + scan) + '&minorversion=' + QBO_MINOR_VERSION + '&include=enhancedAllCustomFields';
const res = await fetch(q, { headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' } });
const body = await res.json().catch(function () { return {}; });
const invs = (body.QueryResponse && body.QueryResponse.Invoice) || [];
const tally = {};
const sampleCap = /upload/i.test(url.searchParams.get('full') || '') ? 2000 : 5; // ?full=upload keeps every invoice number for the Upload Status field
invs.forEach(function (inv) { (inv.CustomField || []).forEach(function (f) { const name = (f.DefinitionId || '?') + ' ' + (f.Name || '?') + ' (' + (f.Type || '?') + ')'; const val = f.StringValue == null ? '(empty)' : String(f.StringValue).slice(0, 40); tally[name] = tally[name] || {}; tally[name][val] = tally[name][val] || { count: 0, docs: [] }; tally[name][val].count++; if (tally[name][val].docs.length < (/upload/i.test(name) ? sampleCap : 5)) tally[name][val].docs.push(inv.DocNumber); }); });
r.scan = { status: res.status, scanned: invs.length, fields: tally };
const pq = qboApiBase(env) + '/v3/company/' + encodeURIComponent(conn.cfg.realmId) + '/query?query=' + encodeURIComponent('select * from Preferences') + '&minorversion=' + QBO_MINOR_VERSION + '&include=enhancedAllCustomFields';
const pres = await fetch(pq, { headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' } });
const pbody = await pres.json().catch(function () { return {}; });
const prefs = (pbody.QueryResponse && pbody.QueryResponse.Preferences && pbody.QueryResponse.Preferences[0]) || {};
r.preferencesCustomFields = JSON.stringify((prefs.SalesFormsPrefs && prefs.SalesFormsPrefs.CustomField) || null).slice(0, 1500);
}
} catch (e) { r.restError = String(e && e.message || e).slice(0, 300); }
// ?cdc=<days>: does the change feed honour include=enhancedAllCustomFields?
// Both shapes are read so the plain feed is confirmed unaffected.
const cdcDays = Math.min(30, parseInt(url.searchParams.get('cdc'), 10) || 0);
if (cdcDays > 0) {
try {
const token = await qboAccessToken(env, conn);
const since = new Date(Date.now() - cdcDays * 86400000).toISOString();
const tallyOf = function (data) { const groups = (data.CDCResponse && data.CDCResponse[0] && data.CDCResponse[0].QueryResponse) || []; let n = 0; const names = {}; for (const g of groups) for (const inv of (g.Invoice || [])) { n++; (inv.CustomField || []).forEach(function (f) { const k = (f.DefinitionId || '?') + ' ' + (f.Name || '?'); names[k] = (names[k] || 0) + (f.StringValue == null ? 0 : 1); }); } return { invoices: n, fieldsWithValue: names }; };
r.cdc = {};
for (const variant of [{ key: 'plain', extra: '' }, { key: 'enhanced', extra: '&include=enhancedAllCustomFields' }]) {
const q = qboApiBase(env) + '/v3/company/' + encodeURIComponent(conn.cfg.realmId) + '/cdc?entities=Invoice&changedSince=' + encodeURIComponent(since) + '&minorversion=' + QBO_MINOR_VERSION + variant.extra;
const res = await fetch(q, { headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' } });
const body = await res.json().catch(function () { return {}; });
r.cdc[variant.key] = res.status === 200 ? tallyOf(body) : { status: res.status, error: JSON.stringify(body).slice(0, 300) };
}
} catch (e) { r.cdcError = String(e && e.message || e).slice(0, 300); }
}
out.connections.push(r);
}
return json(out);
}

// GET /api/quickbooks/line-audit - read-only. For each of the company's
// QuickBooks connections, how many open invoices carry usable line data
// (a real Product/Service name, a description, a service date), so we know
// what an AI draft could cite before storing lines. Admins of the company
// only; reads QuickBooks, writes nothing.
const QBO_GENERIC_ITEM_RE = /^(services?|sales|hours?|labou?r|misc(ellaneous)?|item|invoice|balance|other|fee)$/i;
async function handleQuickBooksLineAudit(request, env) {
const user = await getSessionUser(request, env);
if (!user || user.role !== 'admin') return json({ ok: false }, 403);
const url = new URL(request.url);
const cap = Math.min(Math.max(parseInt(url.searchParams.get('max'), 10) || 600, 100), 2000);
// The platform admin (base workspace) may audit another company by id; everyone else sees their own.
const tenantParam = parseInt(url.searchParams.get('tenant'), 10);
const tenantId = (user.tenant_slug === 'base' && tenantParam) ? tenantParam : user.tenant_id;
const conns = await qboLoadConns(env, 'tenant_id=' + pgEq(tenantId));
const out = { ok: true, tenantId: tenantId, connections: [] };
for (const conn of conns) {
const r = { id: conn.id, company: (conn.cfg && (conn.cfg.companyName || conn.cfg.realmId)) || String(conn.id), status: conn.status,
open: 0, withRealItem: 0, withDescription: 0, withServiceDate: 0, multiLine: 0, genericOnly: 0, nothingUsable: 0, items: {}, classes: {}, customFields: {}, uploadStatus: { uploaded: 0, notUploaded: 0, blank: 0, noField: 0, uploadedSamples: [] }, samples: [], truncated: false };
if (conn.status !== 'connected') { r.error = 'not connected'; out.connections.push(r); continue; }
try {
let start = 1;
while (r.open < cap) {
const page = await qboQuery(env, conn, 'Invoice', "Balance > '0'", start, 100);
if (!page.length) break;
for (const inv of page) {
r.open++;
const lines = (inv.Line || []).filter(function (l) { return l && l.DetailType === 'SalesItemLineDetail'; });
const names = lines.map(function (l) { return l.SalesItemLineDetail && l.SalesItemLineDetail.ItemRef && l.SalesItemLineDetail.ItemRef.name; }).filter(Boolean);
const real = names.filter(function (n) { return !QBO_GENERIC_ITEM_RE.test(String(n).trim()); });
const descs = lines.map(function (l) { return String(l.Description || '').trim(); }).filter(Boolean);
const dates = lines.map(function (l) { return l.SalesItemLineDetail && l.SalesItemLineDetail.ServiceDate; }).filter(Boolean);
if (real.length) r.withRealItem++;
if (descs.length) r.withDescription++;
if (dates.length) r.withServiceDate++;
if (lines.length > 1) r.multiLine++;
if (!real.length && names.length && !descs.length) r.genericOnly++;
if (!real.length && !descs.length) r.nothingUsable++;
real.forEach(function (n) { r.items[n] = (r.items[n] || 0) + 1; });
// Class / Department (location) on the invoice or its lines - the signal a
// business inside a shared company file would carry.
const cls = [inv.ClassRef && inv.ClassRef.name ? 'class:' + inv.ClassRef.name : '', inv.DepartmentRef && inv.DepartmentRef.name ? 'location:' + inv.DepartmentRef.name : ''].concat(lines.map(function (l) { const d = l.SalesItemLineDetail || {}; return d.ClassRef && d.ClassRef.name ? 'lineclass:' + d.ClassRef.name : ''; }));
Array.from(new Set(cls.filter(Boolean))).forEach(function (c) { r.classes[c] = (r.classes[c] || 0) + 1; });
// Custom fields as the API returns them, and the IES "Upload Status" mark.
(inv.CustomField || []).forEach(function (f) { if (f && f.Name) { const k = String(f.Name).slice(0, 60); r.customFields[k] = r.customFields[k] || { withValue: 0, blank: 0, values: {} }; if (f.StringValue && String(f.StringValue).trim()) { r.customFields[k].withValue++; const v = String(f.StringValue).trim().slice(0, 40); if (Object.keys(r.customFields[k].values).length < 12) r.customFields[k].values[v] = (r.customFields[k].values[v] || 0) + 1; } else r.customFields[k].blank++; } });
const us = qboUploadStatus(inv); const hasUs = (inv.CustomField || []).some(function (f) { return f && /upload/i.test(String(f.Name || '')); });
if (!hasUs) r.uploadStatus.noField++; else if (us === true) { r.uploadStatus.uploaded++; if (r.uploadStatus.uploadedSamples.length < 10) r.uploadStatus.uploadedSamples.push(inv.DocNumber || inv.Id); } else if (us === false) r.uploadStatus.notUploaded++; else r.uploadStatus.blank++;
if (r.samples.length < 6) r.samples.push({ invoice: inv.DocNumber || inv.Id, date: inv.TxnDate || null, total: inv.TotalAmt, lines: lines.slice(0, 6).map(function (l) {
const d = l.SalesItemLineDetail || {};
return { item: (d.ItemRef && d.ItemRef.name) || null, description: String(l.Description || '').slice(0, 120) || null, serviceDate: d.ServiceDate || null, qty: d.Qty == null ? null : d.Qty, amount: l.Amount == null ? null : l.Amount };
}), moreLines: Math.max(0, lines.length - 6) });
}
if (page.length < 100) break;
start += 100;
}
if (r.open >= cap) r.truncated = true;
} catch (e) { r.error = String(e && e.message || e).slice(0, 200); }
// Top items by frequency, as a list.
r.topItems = Object.keys(r.items).map(function (k) { return { item: k, invoices: r.items[k] }; }).sort(function (a, b) { return b.invoices - a.invoices; }).slice(0, 15);
delete r.items;
r.classes = Object.keys(r.classes).map(function (k) { return { name: k, invoices: r.classes[k] }; }).sort(function (a, b) { return b.invoices - a.invoices; }).slice(0, 25);
out.connections.push(r);
}
return json(out);
}

// POST /api/quickbooks/department { id, department } - map a connected
// company file to a clAIms department (business). An explicit choice re-tags
// every invoice already mirrored from it; "auto" (empty) re-reads the open
// invoices so QuickBooks' own Department / Class decides again.
async function handleQuickBooksDepartment(request, env, ctx) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin' || !canSelfServeIntegrations(user)) return json({ ok: false, error: 'Admins only' }, 403);
let body; try { body = await request.json(); } catch (e) { body = {}; }
const id = parseInt(body.id, 10);
const conn = id ? (await qboLoadConns(env, 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id)))[0] : null;
if (!conn) return json({ ok: false, error: 'Connection not found' }, 404);
let departments = resolveDepartments(user.tenant_departments);
// { id, office } alone: rename the city (file label) this company files under
// and re-file its invoices; the business mapping is left as it is.
if (body.office !== undefined && body.department === undefined && !body.newDepartmentLabel) {
const label = String(body.office || '').trim().slice(0, 40);
await qboSaveConfig(env, conn, { office: label || null });
const slug = await qboRetagOffice(env, Object.assign({}, conn, { cfg: Object.assign({}, conn.cfg, { office: label || null }) }), qboConnOfficeLabel(Object.assign({}, conn, { cfg: Object.assign({}, conn.cfg, { office: label || null }) })));
try { await logUserActivity(env, user, null, 'integration', (conn.cfg.companyName || 'QuickBooks company') + ' now files under ' + (label || qboConnOfficeLabel(conn) || 'its file name')); } catch (e) {}
return json({ ok: true, office: slug, officeLabel: qboConnOfficeLabel(Object.assign({}, conn, { cfg: Object.assign({}, conn.cfg, { office: label || null }) })) });
}
let key = String(body.department || '').trim();
// "Add a business..." from the card: a new department is created on the
// company and the connection mapped to it in one go.
if (body.newDepartmentLabel) {
if (!claimsOpsOn(user)) return json({ ok: false, error: 'Adding businesses from the dashboard is not enabled for this company.' }, 403);
const label = String(body.newDepartmentLabel).trim().slice(0, 40);
const newKey = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
if (!label || !newKey) return json({ ok: false, error: 'Enter a business name.' }, 400);
if (!departments[newKey]) {
if (Object.keys(departments).length >= MAX_DEPARTMENTS) return json({ ok: false, error: 'This company already has the maximum of ' + MAX_DEPARTMENTS + ' businesses.' }, 400);
const pairs = Object.keys(departments).map(function (k) { return [k, departments[k]]; }).concat([[newKey, label]]);
await pgUpdate(env, 'tenants', 'id=' + pgEq(user.tenant_id), { departments: pairs });
departments = resolveDepartments(pairs);
try { await logUserActivity(env, user, null, 'integration', 'Added the business "' + label + '"'); } catch (e) {}
}
key = newKey;
}
if (key && !departments[key]) return json({ ok: false, error: 'Pick one of your businesses.' }, 400);
const patch = { department: key || null };
if (!key && conn.status === 'connected' && !(conn.cfg.import && conn.cfg.import.phase !== 'done')) Object.assign(patch, qboStartImport(conn.cfg, false));
await qboSaveConfig(env, conn, patch);
if (key) { try { await qboRetagDepartment(env, conn, key); } catch (e) { console.log('QBO_RETAG_FAILED ' + (e && e.message)); } }
// (A restarted import is picked up by the every-minute sweep.)
try { await logUserActivity(env, user, null, 'integration', (conn.cfg.companyName || 'QuickBooks company') + ' mapped to ' + (key ? departments[key] : 'automatic (QuickBooks class/department)')); } catch (e) {}
return json({ ok: true, department: key || null, departmentLabel: key ? departments[key] : null, departments: departments });
}

// Intuit's change notifications. Verified with the webhook verifier token,
// answered immediately, and turned into a CDC pull for each company named.
async function handleQuickBooksWebhook(request, env, ctx) {
const raw = await request.text();
const verifier = qboSecret(env, 'WEBHOOK_VERIFIER');
if (!verifier) return new Response('webhooks not configured', { status: 503 });
const signature = request.headers.get('intuit-signature') || '';
const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(verifier), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
const expected = bytesToB64(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
let diff = expected.length === signature.length ? 0 : 1;
for (let i = 0; i < Math.min(expected.length, signature.length); i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
if (diff !== 0) return new Response('invalid signature', { status: 401 });
let body; try { body = JSON.parse(raw); } catch (e) { return new Response('bad payload', { status: 400 }); }
const realms = {};
const realmOf = function (ev) { if (!ev) return null; return ev.intuitaccountid || ev.intuitAccountId || ev.realmId || ev.realmid || (ev.data && (ev.data.realmId || ev.data.realmid || ev.data.intuitaccountid)) || null; };
if (Array.isArray(body)) { for (const ev of body) { const r = realmOf(ev); if (r) realms[String(r)] = true; } } // CloudEvents format
else if (body.eventNotifications) { for (const n of body.eventNotifications) { const r = realmOf(n); if (r) realms[String(r)] = true; } } // classic format
else { const r = realmOf(body); if (r) realms[String(r)] = true; } // single event
const work = (async function () {
const conns = await qboLoadConns(env, 'status=' + pgEq('connected'));
// Pull the changed company's updates now (one or two companies fit one
// invocation's request budget); a bigger burst is left to the minute sweep.
const hit = conns.filter(function (conn) { return !!realms[String(conn.cfg.realmId)]; }).slice(0, 2);
for (const conn of hit) { await qboRunStep(env, conn, { ctx: ctx, chain: false, force: true }); }
})();
if (ctx && ctx.waitUntil) ctx.waitUntil(work); else await work;
return new Response('ok', { status: 200 });
}

// A different QuickBooks company is being connected (sandbox -> production,
// or a new file): everything mirrored from the previous company is removed
// so its invoices, payments and notes never show beside the new books.
async function qboPurgeCompanyRows(env, conn, opts) {
opts = opts || {};
const tid = pgEq(conn.tenant_id);
// Bounded per call so it fits one invocation's request budget; the caller
// runs it again while `more` is true.
const limit = opts.limit > 0 ? opts.limit : 0;
const rows = await pgSelect(env, 'accounts', 'tenant_id=' + tid + '&' + (await qboOwnRowsFilter(env, conn, 'external_id', qboExtPrefix)) + '&select=id&order=id.asc' + (limit ? '&limit=' + (limit + 1) : '')) || [];
const more = !!(limit && rows.length > limit);
const ids = (more ? rows.slice(0, limit) : rows).map(function (a) { return a.id; });
await purgeAccountRows(env, conn.tenant_id, ids);
if (!more) { try { await pgDelete(env, 'invoice_payments', 'tenant_id=' + tid + '&' + (await qboOwnRowsFilter(env, conn, 'external_id', qboPayPrefix))); } catch (e) {} }
return { deleted: ids.length, more: more };
}
// Delete these accounts and everything hanging off them.
async function purgeAccountRows(env, tenantId, ids) {
const tid = pgEq(tenantId);
if (!ids.length) return 0;
await purgeAccountExtras(env, tenantId, ids);
for (const chunk of qboChunks(ids, 100)) {
const inList = 'in.(' + chunk.join(',') + ')';
for (const t of ['user_activity', 'account_activity', 'account_notes', 'invoice_payments', 'invoice_comms', 'documents']) {
try { await pgDelete(env, t, 'tenant_id=' + tid + '&account_id=' + inList); } catch (e) {}
}
await pgDelete(env, 'accounts', 'tenant_id=' + tid + '&id=' + inList);
}
return ids.length;
}
// Intuit's sandbox company ships with a fixed cast of sample customers. Rows
// mirrored from it before a workspace went live are recognisable by that cast
// and by the sample contact addresses, so they can be cleared without touching
// a single real invoice (which never carries an @intuit.com sample contact).
const QBO_SANDBOX_CUSTOMERS = ["amy's bird sanctuary", "bill's windsurf shop", 'cool cars', 'diego rodriguez', 'dukes basketball camp', 'dylan sollfrank', 'freeman sporting goods', '55 twin lane', '0969 ocean view road', 'geeta kalapatapu', 'gevelber photography', "jeff's jalopies", 'john melton', 'kate whelan', 'kookies by kathy', 'mark cho', 'paulsen medical supplies', "pye's cakes", 'rago travel agency', 'red rock diner', 'rondonuwu fruit and vegi', 'shara barnett', 'barnett design', 'sonnenschein family store', 'sushi by katsuyuki', 'travis waldron', 'video games by dan', 'wedding planning by whitney', 'weiskopf consulting'];
function qboLooksSandboxRow(a) {
const email = String(a.contact_email || '').trim().toLowerCase();
const name = String(a.customer_name || '').trim().toLowerCase();
const sampleEmail = /@intuit\.com$/.test(email) || email === 'qbwebsamplecompany@yahoo.com';
const sampleName = QBO_SANDBOX_CUSTOMERS.indexOf(name) !== -1;
return sampleEmail || sampleName;
}
// Rows left behind by a sandbox company (legacy "qbo-<n>" ids, sample cast).
async function qboFindSandboxRows(env, tenantId) {
const rows = await pgSelectAll(env, 'accounts', 'tenant_id=' + pgEq(tenantId) + '&external_id=like.' + encodeURIComponent(QBO_EXTERNAL_PREFIX + '*') + '&select=id,external_id,invoice_number,customer_name,contact_email,amount,invoiced_at&order=id.asc') || [];
return rows.filter(function (a) { return /^qbo-\d+$/.test(String(a.external_id || '')) && qboLooksSandboxRow(a); });
}
// Admin: list (dry run) or clear the sandbox sample rows in their own workspace.
async function handleQuickBooksSandboxCleanup(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
let body; try { body = await request.json(); } catch (e) { body = {}; }
const rows = await qboFindSandboxRows(env, user.tenant_id);
const listed = rows.map(function (a) { return { id: a.id, invoiceNumber: a.invoice_number, customer: a.customer_name, contactEmail: a.contact_email, amount: Number(a.amount || 0), invoicedAt: a.invoiced_at }; });
if (!body.apply) return json({ ok: true, applied: false, count: listed.length, rows: listed });
const ids = rows.map(function (a) { return a.id; });
const n = await purgeAccountRows(env, user.tenant_id, ids);
try { await logUserActivity(env, user, null, 'integration', 'Cleared ' + n + ' QuickBooks sandbox sample invoice' + (n === 1 ? '' : 's') + ' left over from testing'); } catch (e) {}
return json({ ok: true, applied: true, count: n, rows: listed });
}
// Re-tag every invoice mirrored from a connection with its (new) department.
// Re-file every invoice of a company file under its office (city) label, and
// make sure the tenant's office list carries that label.
async function qboRetagOffice(env, conn, label) {
const slug = officeSlugOf(label);
if (!slug) return null;
const t = await pgSelectOne(env, 'tenants', 'id=' + pgEq(conn.tenant_id) + '&select=id,offices,integration_mode');
let offices = resolveOffices(t ? t.offices : null);
if (offices === OFFICE_LABELS) offices = {};
if (!offices[slug]) {
offices = Object.assign({}, offices); offices[slug] = String(label).trim().slice(0, 40);
await pgUpdate(env, 'tenants', 'id=' + pgEq(conn.tenant_id), { offices: offices });
}
const filter = 'tenant_id=' + pgEq(conn.tenant_id) + '&' + (await qboOwnRowsFilter(env, conn, 'external_id', qboExtPrefix));
await pgUpdate(env, 'accounts', filter, { office: slug, updated_at: new Date().toISOString() });
return slug;
}
async function qboRetagDepartment(env, conn, department) {
const filter = 'tenant_id=' + pgEq(conn.tenant_id) + '&' + (await qboOwnRowsFilter(env, conn, 'external_id', qboExtPrefix));
await pgUpdate(env, 'accounts', filter, { department: department || null, updated_at: new Date().toISOString() });
}
async function qboDisconnect(env, conn) {
const cfg = conn.cfg;
const token = await decryptSecret(env, cfg.refreshToken);
if (token && qboConfigured(env)) {
try { await fetch(QBO_REVOKE_URL, { method: 'POST', headers: { 'Authorization': qboBasicAuth(env), 'Accept': 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token }) }); }
catch (e) { console.log('QBO_REVOKE_FAILED ' + (e && e.message)); }
}
await qboSaveConfig(env, conn, { accessToken: null, refreshToken: null, accessExpiresAt: null, refreshExpiresAt: null, needsReconnect: false, lastError: null }, { status: 'disconnected' });
}

// Hourly cron: carry unfinished first imports forward every hour, and once a
// night pull every company's changes (which also keeps refresh tokens alive).
async function runQuickBooksSweep(env, centralHour) {
if (!qboConfigured(env)) return;
const conns = (await qboLoadConns(env, 'status=' + pgEq('connected'))).filter(function (c) { return !qboEnvMismatch(env, c); });
if (!conns.length) return;
// Each company's step runs in its own invocation (/api/quickbooks/continue,
// called with wait=1 so the call returns when the step is done). A Worker
// may only call its own URL from here, the cron handler - from a web
// request Cloudflare's loop protection swallows the call - so this sweep is
// what carries first imports forward: several rounds per firing, as many as
// the invocation's request budget allows, until nothing is left importing.
let pending = conns.slice();
const budget = Math.max(10, parseInt(env.QBO_SWEEP_BUDGET || '45', 10) || 45);
let used = 0;
for (let round = 0; round < 20 && pending.length && used + pending.length <= budget; round++) {
used += pending.length;
const results = await Promise.all(pending.map(function (conn) { return qboContinue(env, conn, null, { wait: true }); }));
pending = pending.filter(function (conn, i) { const r = results[i]; return !!(r && r.ran && r.importing); });
}
}

/* ---------------------------------------------------------------------------
   Documents
   Real uploads to Supabase Storage (private bucket). Every read and write is
   scoped to the caller's tenant, and downloads go out as short-lived signed
   URLs so the bucket never has to be public.
   --------------------------------------------------------------------------- */
const DOC_BUCKET = 'documents';
const DOC_MAX_BYTES = 25 * 1024 * 1024;
const DOC_KINDS = ['Estimate','Photos','Invoice','Contract','WorkAuth','COS','MoistureLog','COI','W9','Other'];

function safeFileName(name) {
const base = String(name || 'file').split('/').pop().split('\\').pop();
const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^[._-]+/, '');
return (cleaned || 'file').slice(0, 120);
}

async function storageUpload(env, path, body, contentType) {
const res = await fetch(env.SUPABASE_URL + '/storage/v1/object/' + DOC_BUCKET + '/' + path, {
method: 'POST',
headers: {
'apikey': env.SUPABASE_SERVICE_KEY,
'Authorization': 'Bearer ' + env.SUPABASE_SERVICE_KEY,
'Content-Type': contentType || 'application/octet-stream',
'x-upsert': 'false'
},
body: body
});
if (!res.ok) {
const text = await res.text();
return { ok: false, error: 'Storage upload failed: ' + res.status + ' ' + text };
}
return { ok: true };
}

async function storageSignedUrl(env, path, expiresIn) {
const res = await fetch(env.SUPABASE_URL + '/storage/v1/object/sign/' + DOC_BUCKET + '/' + path, {
method: 'POST',
headers: {
'apikey': env.SUPABASE_SERVICE_KEY,
'Authorization': 'Bearer ' + env.SUPABASE_SERVICE_KEY,
'Content-Type': 'application/json'
},
body: JSON.stringify({ expiresIn: expiresIn || 300 })
});
if (!res.ok) return null;
const data = await res.json();
if (!data || !data.signedURL) return null;
return env.SUPABASE_URL + '/storage/v1' + data.signedURL;
}

async function storageDelete(env, path) {
await fetch(env.SUPABASE_URL + '/storage/v1/object/' + DOC_BUCKET + '/' + path, {
method: 'DELETE',
headers: { 'apikey': env.SUPABASE_SERVICE_KEY, 'Authorization': 'Bearer ' + env.SUPABASE_SERVICE_KEY }
});
}

function documentToJson(row) {
return {
id: row.id,
accountId: row.account_id,
name: row.file_name,
kind: row.doc_kind,
label: row.doc_label || null,
contentType: row.content_type,
size: row.size_bytes,
createdAt: row.created_at,
auto: false
};
}

// Confirms the account belongs to the caller's company before anything is
// written or read, so a guessed account id cannot reach another tenant.
async function accountForUser(env, user, accountId) {
if (!accountId) return null;
let q = 'id=' + pgEq(accountId) + '&tenant_id=' + pgEq(user.tenant_id);
// Mirror the visibility rules used by /api/accounts so a guessed id cannot
// reach another company, or another office within the same company.
q += accountScopeQuery(user);
// Enough columns to label an activity row without a second lookup.
return await pgSelectOne(env, 'accounts', q + '&select=id,customer_name,invoice_number,external_id,office');
}

async function handleDocumentList(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const url = new URL(request.url);
const accountId = url.searchParams.get('accountId');
if (!accountId) return json({ ok: false, error: 'accountId is required' }, 400);
const account = await accountForUser(env, user, accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
// Stored uploads and the invoice's IES attachments, fetched side by side.
const full = await pgSelectOne(env, 'accounts', 'id=' + pgEq(account.id) + '&select=id,tenant_id,integration_id,external_id');
let iesError = null;
const results = await Promise.all([
pgSelect(env, 'documents', 'account_id=' + pgEq(accountId) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=*&order=created_at.asc'),
qboInvoiceAttachments(env, full).catch(function (e) { iesError = String(e && e.message || e).slice(0, 200); return []; })
]);
return json({ ok: true, documents: (results[1] || []).concat((results[0] || []).map(documentToJson)), iesError: iesError });
}

// Bookkeeping that nobody waits for (outbox, activity, the change probe)
// runs after the response has gone out, so an upload is answered as soon as
// the file is stored and its row is written.
function afterResponse(ctx, work) {
const p = Promise.resolve().then(work).catch(function () {});
if (ctx && ctx.waitUntil) { ctx.waitUntil(p); return Promise.resolve(); }
return p;
}
async function handleDocumentUpload(request, env, ctx) {
// The session lookup and the form parse do not depend on each other.
const [user, formOrErr] = await Promise.all([
getSessionUser(request, env),
request.formData().then(function (f) { return { form: f }; }, function () { return { error: true }; })
]);
if (!user) return json({ ok: false }, 401);
if (formOrErr.error) return json({ ok: false, error: 'Expected a file upload.' }, 400);
const form = formOrErr.form;
const file = form.get('file');
if (!file || typeof file === 'string' || !file.arrayBuffer) return json({ ok: false, error: 'Please choose a file to upload.' }, 400);
const accountId = String(form.get('accountId') || '').trim();
const account = await accountForUser(env, user, accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
let kind = String(form.get('kind') || 'Other').trim();
if (DOC_KINDS.indexOf(kind) === -1) kind = 'Other';
const label = String(form.get('label') || '').trim().slice(0, 120);
if (kind === 'Other' && !label) return json({ ok: false, error: 'Please name the document.' }, 400);
const size = file.size || 0;
if (size <= 0) return json({ ok: false, error: 'That file appears to be empty.' }, 400);
if (size > DOC_MAX_BYTES) return json({ ok: false, error: 'Files must be 25 MB or smaller.' }, 413);
const cleanName = safeFileName(file.name);
const path = 'tenant_' + user.tenant_id + '/account_' + accountId + '/' + Date.now() + '_' + randomToken().slice(0, 8) + '_' + cleanName;
const bytes = await file.arrayBuffer();
const up = await storageUpload(env, path, bytes, file.type || 'application/octet-stream');
if (!up.ok) return json({ ok: false, error: up.error }, 502);
let row;
try {
row = await pgInsert(env, 'documents', {
tenant_id: user.tenant_id,
account_id: accountId,
storage_path: path,
file_name: cleanName,
doc_kind: kind,
doc_label: label || null,
content_type: file.type || null,
size_bytes: size,
uploaded_by: user.id
});
} catch (e) {
// Do not leave an orphaned object behind if the row insert fails.
await storageDelete(env, path);
return json({ ok: false, error: 'Could not save that document.' }, 500);
}
await afterResponse(ctx, function () {
return Promise.all([
enqueueOutbox(env, user.tenant_id, account.id, 'document', row && row.id, { name: cleanName, kind: kind, label: label || null, contentType: file.type || null, size: size }),
logUserActivity(env, user, account, 'document', 'Uploaded ' + kind + (label ? ' (' + label + ')' : '') + ': ' + cleanName),
touchAccount(env, accountId)
]);
});
return json({ ok: true, document: documentToJson(row) });
}

async function handleDocumentDownload(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const url = new URL(request.url);
const id = url.searchParams.get('id');
if (!id) return json({ ok: false, error: 'id is required' }, 400);
const ies = parseIesDocId(id);
if (ies) {
// An IES attachment: the caller names the invoice it is on, which must be
// theirs to see and must live in that company file.
const accountId = url.searchParams.get('accountId');
const account = accountId ? await accountForUser(env, user, accountId) : null;
if (!account) return json({ ok: false, error: 'Document not found' }, 404);
const full = await pgSelectOne(env, 'accounts', 'id=' + pgEq(account.id) + '&select=id,tenant_id,integration_id,external_id');
if (!full || String(full.integration_id) !== String(ies.integrationId)) return json({ ok: false, error: 'Document not found' }, 404);
let doc = null;
try { doc = (await qboInvoiceAttachments(env, full)).find(function (d) { return d.id === id; }) || null; } catch (e) { doc = null; }
if (!doc) return json({ ok: false, error: 'That attachment is no longer on the invoice in IES.' }, 404);
let link = null;
try { link = await qboAttachmentDownloadUrl(env, user.tenant_id, ies.integrationId, ies.attachableId); } catch (e) { link = null; }
if (!link) return json({ ok: false, error: 'Could not open that attachment from IES just now.' }, 502);
return json({ ok: true, url: link, name: doc.name });
}
const row = await pgSelectOne(env, 'documents', 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=*');
if (!row) return json({ ok: false, error: 'Document not found' }, 404);
const signed = await storageSignedUrl(env, row.storage_path, 300);
if (!signed) return json({ ok: false, error: 'Could not open that document.' }, 502);
return json({ ok: true, url: signed, name: row.file_name });
}

async function handleDocumentDelete(request, env, ctx) {
const [user, bodyOrErr] = await Promise.all([
getSessionUser(request, env),
request.json().then(function (b) { return { body: b }; }, function () { return { error: true }; })
]);
if (!user) return json({ ok: false }, 401);
if (bodyOrErr.error) return json({ ok: false, error: 'Invalid request body' }, 400);
const body = bodyOrErr.body;
const row = await pgSelectOne(env, 'documents', 'id=' + pgEq(body.id) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=*');
if (!row) return json({ ok: false, error: 'Document not found' }, 404);
// The row goes first (the list is right at once); the object and the change
// probe follow after the response.
await pgDelete(env, 'documents', 'id=' + pgEq(row.id));
await afterResponse(ctx, function () { return Promise.all([storageDelete(env, row.storage_path), touchAccount(env, row.account_id)]); });
return json({ ok: true });
}


/* ---------------------------------------------------------------------------
   Invoice edits and payments
   The dashboard used to hold these purely in memory, so a refresh threw them
   away. Everything a user changes now round-trips through Supabase, scoped to
   their tenant and office by accountForUser().
   --------------------------------------------------------------------------- */
// Where a claim stands with the payer, set by the team on the invoice drawer
// or the ledger. Separate from the job status that comes from the books.
const CLAIM_STATUSES = ['under_review', 'approved', 'denied', 'pending_documentation', 'resolved'];
const INVOICE_EDITABLE = {
claimStatus: 'claim_status',
noilSent: 'noil_sent_at',
lienFiled: 'lien_filed',
pa: 'pa',
waSent: 'wa_sent',
cosSent: 'cos_sent',
docsComplete: 'docs_complete',
waSignedDate: 'wa_signed_at',
cosSignedDate: 'cos_signed_at',
projectedPaymentDate: 'projected_payment_date',
paymentType: 'payment_type',
currentlyWith: 'currently_with',
lastContact: 'last_contact',
responded: 'responded',
responseSummary: 'response_summary',
note: 'note',
followups: 'follow_up_count',
escalated: 'escalated',
notifiedName: 'notified_name',
notifiedAt: 'notified_at',
cadenceSent: 'cadence_sent',
lastDayOnSite: 'last_day_on_site',
doNotContact: 'do_not_contact',
contact: 'contact',
contactEmail: 'contact_email',
contactInfo: 'contact_info',
payer: 'payer',
demandLetterSentAt: 'demand_letter_sent_at',
lastFollowUpAt: 'last_follow_up_at',
lastFollowUpBy: 'last_follow_up_by',
lastFollowUpKind: 'last_follow_up_kind', portalUploaded: 'portal_uploaded_at', cadenceProfile: 'cadence_profile', cadenceDays: 'cadence_days', statementEmail: 'statement_email', poNumber: 'po_number', unitNumber: 'unit_number', workDescription: 'work_description'
};

// A day typed into a date box becomes noon UTC, so it reads as that same
// calendar day in every US time zone; a full timestamp is kept as given.
function dayOrTimestamp(value) {
if (value === null || value === undefined || value === '') return null;
const s = String(value).trim();
if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + 'T12:00:00.000Z';
const d = new Date(s);
return isNaN(d.getTime()) ? null : d.toISOString();
}
const PAYER_KEYS = ['insurance', 'pm', 'private'];

// DO NOT CONTACT ("Sent to Collections Agency", or "Sent to Legal" for
// companies on the claims-operations pack - see dncLabelFor). Once an account
// carries this flag nothing goes out to the customer from clAIms: the cadence
// skips it and manual sends are refused. Reads its own columns so callers can
// pass any row.
function isDoNotContact(account) { return !!(account && account.do_not_contact); }
function dncErrorFor(user) { return 'This account is marked "' + dncLabelFor(user) + '". Nothing can be sent to this customer while that flag is on. Clear the flag on the account first if contact should resume.'; }

function normalizeDateOnly(v) {
if (v === null || v === undefined || v === '') return null;
const s = String(v);
return s.length > 10 ? s.slice(0, 10) : s;
}

// Sensitive customers. Anyone on the team may flag one; the flag covers
// either this invoice alone or every invoice of that customer (and new ones
// as they arrive, see ingestAccountingItems). Automated cadences skip
// sensitive accounts; manual sends still work, with a warning in the drawer.
async function handleSensitiveFlag(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const account = await accountForUser(env, user, body.accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
const on = !!body.on;
const scope = body.scope === 'customer' ? 'customer' : 'invoice';
const who = String(user.full_name || user.email || '').slice(0, 160);
const now = new Date().toISOString();
const patch = on ? { sensitive: true, sensitive_scope: scope, sensitive_at: now, sensitive_by: who, updated_at: now }
: { sensitive: false, sensitive_scope: null, sensitive_at: null, sensitive_by: null, updated_at: now };
let ids = [account.id];
if (scope === 'customer' && account.customer_name) {
const rows = await pgSelectAll(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + '&customer_name=' + pgEq(account.customer_name) + '&select=id') || [];
ids = rows.map(function (r) { return r.id; });
if (ids.indexOf(account.id) === -1) ids.push(account.id);
await pgUpdate(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + '&customer_name=' + pgEq(account.customer_name), patch);
} else {
await pgUpdate(env, 'accounts', 'id=' + pgEq(account.id), patch);
}
const text = on
? ('Marked as a Sensitive customer' + (scope === 'customer' ? ' (every invoice for ' + (account.customer_name || 'this customer') + ')' : ' (this invoice only)') + '. Automated follow-ups are paused; contact by hand only.')
: ('Sensitive customer flag cleared' + (scope === 'customer' ? ' for every invoice of ' + (account.customer_name || 'this customer') : ' on this invoice') + '. Automated follow-ups may resume.');
await logUserActivity(env, user, account, 'escalation', text);
try { await pgInsert(env, 'account_notes', { occurred_at: now, tenant_id: user.tenant_id, account_id: account.id, body: text, author_name: who || 'Team member', source: 'dashboard' }); } catch (e) {}
return json({ ok: true, ids: ids, sensitive: on, scope: on ? scope : null, by: who, at: now });
}

// The company's own demand-letter template (tenants.settings.demandLetterTemplate):
// a subject line and a body with merge fields such as {{customer_name}},
// {{invoice_number}}, {{balance}}. Used by the drawer's "Draft Demand Letter"
// and by the Day-30 cadence in place of the AI draft.
const DEMAND_MERGE_FIELDS = ['customer_name', 'contact_name', 'invoice_number', 'invoice_date', 'amount', 'paid', 'balance', 'days_outstanding', 'due_date', 'claim_number', 'business', 'city', 'company', 'sender_name', 'sender_email', 'sender_phone', 'today'];
function demandTemplateOf(t) {
const v = tenantSettingsOf(t).demandLetterTemplate;
if (!v || typeof v !== 'object') return null;
const body = String(v.body || '').trim();
if (!body) return null;
return { subject: String(v.subject || '').trim().slice(0, 200), body: body.slice(0, 12000), updatedAt: v.updatedAt || null, updatedBy: v.updatedBy || null };
}
function mergeDemandTemplate(text, vals) {
return String(text || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, function (m, k) {
const key = String(k).toLowerCase();
return Object.prototype.hasOwnProperty.call(vals, key) && vals[key] != null ? String(vals[key]) : '';
});
}
function demandMergeValues(account, balance, tenant, sig, offices, departments) {
const money = function (n) { return '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const day = function (v) { if (!v) return ''; const d = new Date(String(v).length > 10 ? v : v + 'T12:00:00'); return isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }); };
let days = '';
if (account.invoiced_at) { const t = new Date(String(account.invoiced_at).slice(0, 10) + 'T12:00:00'); if (!isNaN(t.getTime())) days = String(Math.max(0, Math.round((Date.now() - t.getTime()) / 86400000))); }
const meta = String(account.meta || '');
const due = /^Due\s+(\d{4}-\d{2}-\d{2})/.exec(meta);
return {
customer_name: account.customer_name || '', contact_name: account.contact || '',
invoice_number: account.invoice_number || ('INV-' + (10000 + account.id)), invoice_date: day(account.invoiced_at),
amount: money(account.amount), paid: money(account.paid_amount), balance: money(balance != null ? balance : (Number(account.amount || 0) - Number(account.paid_amount || 0))),
days_outstanding: days, due_date: due ? day(due[1]) : '', claim_number: account.claim_number || '',
business: (departments && departments[account.department]) || account.department || '', city: (offices && offices[account.office]) || account.office || '',
company: (tenant && tenant.company_name) || '', sender_name: (sig && sig.name) || '', sender_email: (sig && sig.email) || '', sender_phone: (sig && sig.phone) || '',
today: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
};
}
async function handleDemandTemplateSave(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin' && user.role !== 'manager') return json({ ok: false, error: 'Only admins and managers can change the demand letter template.' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(user.tenant_id) + '&select=id,settings');
if (!tenant) return json({ ok: false, error: 'Company not found' }, 404);
const settings = tenantSettingsOf(tenant);
const text = String(body.body || '').trim();
if (body.clear || !text) { delete settings.demandLetterTemplate; }
else {
settings.demandLetterTemplate = { subject: String(body.subject || '').trim().slice(0, 200), body: text.slice(0, 12000), updatedAt: new Date().toISOString(), updatedBy: String(user.full_name || user.email || '').slice(0, 160) };
}
await pgUpdate(env, 'tenants', 'id=' + pgEq(tenant.id), { settings: settings });
return json({ ok: true, template: demandTemplateOf({ settings: settings }) });
}

// Account-wide settings in one request: the dashboard sends every invoice id
// of the customer (its own grouping) and the fields to set, and the rows are
// patched in chunks - instead of one PATCH per invoice, which froze the page
// on customers with a few hundred invoices. Only the per-account settings are
// accepted here; everything else still goes through /api/invoices/update.
async function handleAccountBulkUpdate(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const ids = (Array.isArray(body.accountIds) ? body.accountIds : []).map(function (v) { return String(v); }).filter(function (v) { return /^[0-9]+$/.test(v); }).slice(0, 5000);
if (!ids.length) return json({ ok: false, error: 'No invoices given' }, 400);
const patch = {};
if (Object.prototype.hasOwnProperty.call(body, 'statementEmail')) {
const v = String(body.statementEmail || '').trim().slice(0, 200);
if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return json({ ok: false, error: 'Enter a valid email address.' }, 400);
patch.statement_email = v || null;
}
// The two contacts belong to the customer account, not one invoice: the
// generic outreach contact (invoice email, first follow-up) and the point of
// contact (one real person, every follow-up after that).
if (Object.prototype.hasOwnProperty.call(body, 'contact')) patch.contact = String(body.contact || '').trim().slice(0, 120) || null;
if (Object.prototype.hasOwnProperty.call(body, 'contactEmail')) {
const v = String(body.contactEmail || '').trim().slice(0, 200);
if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return json({ ok: false, error: 'Enter a valid email address.' }, 400);
patch.contact_email = v || null;
}
if ('contact' in patch || 'contact_email' in patch) patch.contact_locked = !!(patch.contact || patch.contact_email);
if (Object.prototype.hasOwnProperty.call(body, 'contactInfo')) patch.contact_info = String(body.contactInfo || '').trim().slice(0, 1000) || null;
if (Object.prototype.hasOwnProperty.call(body, 'cadenceProfile')) { const v = String(body.cadenceProfile || '').trim().toLowerCase(); patch.cadence_profile = CADENCE_PROFILES[v] ? v : null; }
if (Object.prototype.hasOwnProperty.call(body, 'cadenceDays')) { const n = Math.round(Number(body.cadenceDays)); patch.cadence_days = isFinite(n) && n >= 1 && n <= 365 ? n : null; }
if (!Object.keys(patch).length) return json({ ok: false, error: 'Nothing to update' }, 400);
patch.updated_at = new Date().toISOString();
let updated = 0;
for (let i = 0; i < ids.length; i += 150) {
const chunk = ids.slice(i, i + 150);
// Same visibility rules as a single update: tenant plus the user's scope.
const q = 'tenant_id=' + pgEq(user.tenant_id) + '&id=in.(' + chunk.join(',') + ')' + accountScopeQuery(user);
const rows = await pgSelect(env, 'accounts', q + '&select=id') || [];
if (!rows.length) continue;
await pgUpdate(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + '&id=in.(' + rows.map(function (r) { return r.id; }).join(',') + ')', patch);
updated += rows.length;
}
if (updated) {
try {
const first = await accountForUser(env, user, ids[0]);
const what = [];
if ('statement_email' in patch) what.push(patch.statement_email ? 'statement email set to ' + patch.statement_email : 'statement email cleared');
if ('contact' in patch || 'contact_email' in patch) { const gc = [patch.contact, patch.contact_email].filter(Boolean).join(' '); what.push(gc ? 'generic outreach contact set to ' + gc : 'generic outreach contact cleared'); }
if ('contact_info' in patch) what.push(patch.contact_info ? 'point of contact (follow-ups) set to ' + patch.contact_info.split(/\n/)[0].slice(0, 80) : 'point of contact cleared');
if ('cadence_profile' in patch) what.push('cadence set to ' + (patch.cadence_profile || 'my cadence (the owner\'s own)') + (patch.cadence_profile === 'custom' && patch.cadence_days ? ' (every ' + patch.cadence_days + ' days)' : ''));
if (first && what.length) await logUserActivity(env, user, first, 'settings', 'Account settings for ' + (first.customer_name || 'this customer') + ': ' + what.join('; ') + ' - ' + updated + ' invoice' + (updated === 1 ? '' : 's') + '.');
} catch (e) {}
}
return json({ ok: true, updated: updated });
}
// POST /api/accounts/portal-marks { invoiceNumbers: [...], file?, clear? }
// Marks every matching invoice as uploaded to the vendor portal in one go -
// the way to bring across the "uploaded" marks a team made in IES, which the
// IES API does not expose. Matched by invoice number (case-insensitive, with
// or without an "INV" prefix) within the invoices the user can see; `file`
// narrows to one IES file when the same number exists in two. Managers and
// admins; the mark says who imported it.
async function handlePortalMarksImport(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin' && user.role !== 'manager') return json({ ok: false, error: 'Managers and admins import portal marks.' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const norm = function (v) { return String(v == null ? '' : v).trim().toUpperCase().replace(/^(?:INV(?:OICE)?)[\s#:-]*/, '').replace(/^#/, '').replace(/\s+/g, ''); };
const wanted = {};
(Array.isArray(body.invoiceNumbers) ? body.invoiceNumbers : []).forEach(function (v) { const k = norm(v); if (k && k.length <= 60) wanted[k] = String(v).trim(); });
const keys = Object.keys(wanted).slice(0, 5000);
if (!keys.length) return json({ ok: false, error: 'No invoice numbers found in what you pasted.' }, 400);
const file = body.file ? String(body.file).trim().toLowerCase() : '';
const clear = body.clear === true;
// Every open invoice the user can see (closed ones are left alone), then
// matched in memory so odd spellings still line up.
let q = 'tenant_id=' + pgEq(user.tenant_id) + '&status=in.(' + CADENCE_OPEN_STATUSES.join(',') + ')' + accountScopeQuery(user) + '&select=id,invoice_number,customer_name,office,portal_uploaded_at';
if (file) q += '&office=' + pgEq(file);
const rows = await pgSelectAll(env, 'accounts', q) || [];
const byKey = {};
rows.forEach(function (r) { const k = norm(r.invoice_number); if (!k) return; (byKey[k] = byKey[k] || []).push(r); });
const ids = []; const matched = []; const unmatched = []; const ambiguous = [];
keys.forEach(function (k) {
const hits = byKey[k] || [];
if (!hits.length) { unmatched.push(wanted[k]); return; }
if (hits.length > 1 && !file) { ambiguous.push({ number: wanted[k], files: hits.map(function (h) { return h.office; }) }); }
hits.forEach(function (h) { ids.push(h.id); matched.push({ id: h.id, number: h.invoice_number, customer: h.customer_name, file: h.office, already: !!h.portal_uploaded_at }); });
});
const now = new Date().toISOString();
const by = clear ? null : ('Imported from IES by ' + String(user.full_name || user.email || '').slice(0, 120));
let updated = 0;
for (let i = 0; i < ids.length; i += 150) {
const chunk = ids.slice(i, i + 150);
await pgUpdate(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + '&id=in.(' + chunk.join(',') + ')', { portal_uploaded_at: clear ? null : now, portal_uploaded_by: by, updated_at: now });
updated += chunk.length;
}
if (updated) { try { await logUserActivity(env, user, null, 'update', (clear ? 'Cleared the vendor-portal mark on ' : 'Imported vendor-portal marks from IES for ') + updated + ' invoice' + (updated === 1 ? '' : 's') + (file ? ' (' + file + ')' : '') + '.'); } catch (e) {} }
return json({ ok: true, updated: updated, matched: matched.length, alreadyMarked: matched.filter(function (m) { return m.already; }).length, unmatched: unmatched, ambiguous: ambiguous, sample: matched.slice(0, 8) });
}
async function handleInvoiceUpdate(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const account = await accountForUser(env, user, body.accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
// Handing an account to legal / collections (DO NOT CONTACT) is a manager or
// admin call, whatever page the request comes from.
if (Object.prototype.hasOwnProperty.call(body, 'doNotContact') && !!body.doNotContact !== !!account.do_not_contact && user.role !== 'admin' && user.role !== 'manager') {
return json({ ok: false, error: 'Only managers and admins can mark an account as Sent to Legal / DO NOT CONTACT.' }, 403);
}
const patch = {};
Object.keys(INVOICE_EDITABLE).forEach(function (key) {
if (!Object.prototype.hasOwnProperty.call(body, key)) return;
const column = INVOICE_EDITABLE[key];
let value = body[key];
if (column === 'noil_sent_at') { patch[column] = value ? (normalizeDateOnly(body.noilSentAt) || new Date().toISOString()) : null; return; }
if (column === 'wa_signed_at' || column === 'cos_signed_at' || column === 'projected_payment_date' || column === 'last_contact' || column === 'last_day_on_site') { patch[column] = normalizeDateOnly(value); return; }
if (column === 'follow_up_count') { patch[column] = parseInt(value, 10) || 0; return; }
if (column === 'demand_letter_sent_at' || column === 'last_follow_up_at') { patch[column] = dayOrTimestamp(value); return; }
if (column === 'payer') { const p = String(value || '').trim().toLowerCase(); patch[column] = PAYER_KEYS.indexOf(p) === -1 ? null : p; return; }
if (column === 'cadence_sent') { patch[column] = (value && typeof value === 'object') ? value : {}; return; }
if (column === 'lien_filed' || column === 'wa_sent' || column === 'cos_sent' || column === 'docs_complete' || column === 'escalated' || column === 'pa') { patch[column] = !!value; return; }
if (column === 'claim_status') { if (!claimsOpsOn(user)) return; const v = String(value || '').trim().toLowerCase(); patch[column] = CLAIM_STATUSES.indexOf(v) === -1 ? null : v; return; }
if (column === 'portal_uploaded_at') {
patch[column] = value ? new Date().toISOString() : null;
patch.portal_uploaded_by = value ? String(user.full_name || user.email || '').slice(0, 160) : null;
return;
}
if (column === 'cadence_profile') { const v = String(value || '').trim().toLowerCase(); patch[column] = CADENCE_PROFILES[v] ? v : null; return; }
if (column === 'cadence_days') { const n = Math.round(Number(value)); patch[column] = isFinite(n) && n >= 1 && n <= 365 ? n : null; return; }
if (column === 'do_not_contact') {
patch[column] = !!value;
patch.do_not_contact_at = value ? new Date().toISOString() : null;
patch.do_not_contact_by = value ? String(user.full_name || user.email || '').slice(0, 160) : null;
return;
}
if (value === '' || value === null || value === undefined) { patch[column] = null; return; }
if (typeof value === 'object') return;   // never write objects/arrays into text columns
const LIMITS = { po_number: 80, unit_number: 80, work_description: 2000, statement_email: 200, note: 4000, response_summary: 2000, responded: 40, payment_type: 40, currently_with: 40, notified_name: 160, contact: 120, contact_email: 200, contact_info: 1000, last_follow_up_by: 160, last_follow_up_kind: 40 };
if (column === 'notified_at') { const d = new Date(value); patch[column] = isNaN(d.getTime()) ? null : d.toISOString(); return; }
patch[column] = String(value).trim().slice(0, LIMITS[column] || 500) || null;
});
if (user.role === 'employee' && ['demand_letter_sent_at', 'noil_sent_at'].some(function (c) { return Object.prototype.hasOwnProperty.call(patch, c); })) return json({ ok: false, error: 'Demand letter and NOIL records are kept by a manager or admin.' }, 403);
if (!Object.keys(patch).length) return json({ ok: false, error: 'Nothing to update' }, 400);
// A response typed by hand is about this invoice, not the account statement.
if (Object.prototype.hasOwnProperty.call(patch, 'response_summary')) patch.response_kind = patch.response_summary ? 'invoice' : null;
patch.updated_at = new Date().toISOString();
await pgUpdate(env, 'accounts', 'id=' + pgEq(account.id), patch);
// Flagging (or clearing) DO NOT CONTACT is a decision worth an audit trail:
// it lands in Employees Activity and in the account's own notes.
if (Object.prototype.hasOwnProperty.call(patch, 'do_not_contact')) {
const flagged = !!patch.do_not_contact;
const text = flagged
? 'Marked "' + dncLabelFor(user) + '". All automated cadences, follow-ups and manual sends to this customer are stopped.'
: 'Cleared "' + dncLabelFor(user) + '". Automated cadences and follow-ups may resume.';
await logUserActivity(env, user, account, 'escalation', text);
try {
await pgInsert(env, 'account_notes', { occurred_at: new Date().toISOString(),
tenant_id: user.tenant_id, account_id: account.id, body: text,
author_name: user.full_name || user.email || 'Team member', source: 'dashboard'
});
} catch (e) {}
}
// A response being logged is the one edit the dashboard does not also send
// as a note, so it is recorded here against whoever logged it.
if (Object.prototype.hasOwnProperty.call(patch, 'response_summary') && patch.response_summary) {
await logUserActivity(env, user, account, 'response',
'Logged a response' + (patch.responded ? ' (' + String(patch.responded) + ')' : '') + ': "' + String(patch.response_summary).slice(0, 400) + '"');
}
return json({ ok: true, updated: Object.keys(patch).length - 1 });
}

async function handleInvoicePayment(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
// Same rule the dashboard enforces in the UI, restated here so it holds
// even if the request does not come from our own page.
if (user.role !== 'admin' && user.role !== 'manager') {
return json({ ok: false, error: 'Only managers and admins can record payments.' }, 403);
}
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const account = await accountForUser(env, user, body.accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
const amount = Math.round(Number(body.amount) * 100) / 100;
if (!isFinite(amount) || amount <= 0) return json({ ok: false, error: 'Enter a valid payment amount.' }, 400);
const full = await pgSelectOne(env, 'accounts', 'id=' + pgEq(account.id) + '&select=amount,paid_amount');
const invoiceTotal = Number((full && full.amount) || 0);
const alreadyPaid = Number((full && full.paid_amount) || 0);
const newPaid = Math.round((alreadyPaid + amount) * 100) / 100;
const stillDue = Math.max(0, Math.round((invoiceTotal - alreadyPaid) * 100) / 100);
if (invoiceTotal > 0 && amount > stillDue + 0.005) {
return json({ ok: false, error: 'That is more than the $' + stillDue.toFixed(2) + ' still due on this invoice.' }, 400);
}
const depositedOn = normalizeDateOnly(body.depositedOn) || normalizeDateOnly(new Date().toISOString());
if (!/^\d{4}-\d{2}-\d{2}$/.test(depositedOn) || !isFinite(Date.parse(depositedOn + 'T12:00:00Z'))) {
return json({ ok: false, error: 'Enter the deposit date as YYYY-MM-DD.' }, 400);
}
if (depositedOn > new Date().toISOString().slice(0, 10)) {
return json({ ok: false, error: 'The deposit date cannot be in the future.' }, 400);
}
await pgInsert(env, 'invoice_payments', {
tenant_id: user.tenant_id,
account_id: account.id,
amount: amount,
method: body.method ? String(body.method).slice(0, 40) : null,
deposited_on: depositedOn,
payer_name: body.payerName ? String(body.payerName).slice(0, 160) : null,
reference: body.reference ? String(body.reference).slice(0, 80) : null,
bank_name: body.bankName ? String(body.bankName).slice(0, 120) : null,
memo: body.memo ? String(body.memo).slice(0, 500) : null,
recorded_by: user.id,
source: 'manual'
});
// A partial payment leaves the invoice open with the balance tracked; it only
// moves to paid once the full amount has been received.
const fullyPaid = invoiceTotal > 0 && newPaid + 0.005 >= invoiceTotal;
const patch = { paid_amount: newPaid, updated_at: new Date().toISOString() };
if (fullyPaid) { patch.status = 'paid'; patch.paid_at = new Date(depositedOn + 'T12:00:00Z').toISOString(); }
if (body.paymentType) patch.payment_type = String(body.paymentType).slice(0, 40);
await pgUpdate(env, 'accounts', 'id=' + pgEq(account.id), patch);
await logUserActivity(env, user, account, 'payment',
'Recorded a payment of $' + amount.toFixed(2) + (body.method ? ' via ' + String(body.method).slice(0, 40) : '') +
(body.payerName ? ' from ' + String(body.payerName).slice(0, 160) : '') + (body.reference ? ' (ref ' + String(body.reference).slice(0, 80) + ')' : '') +
(fullyPaid ? ' - invoice paid in full' : ' - $' + Math.max(0, Math.round((invoiceTotal - newPaid) * 100) / 100).toFixed(2) + ' still due'));
return json({ ok: true, paidAmount: newPaid, remaining: Math.max(0, Math.round((invoiceTotal - newPaid) * 100) / 100), fullyPaid: fullyPaid });
}

// Only the columns the dashboard and the reports read (external_id and
// tenant_id alone were a third of the old 12 MB answer for 35k payments).
const PAYMENT_LIST_COLS = 'id,account_id,amount,deposited_on,created_at,method,source,reference,recorded_by,payer_name,bank_name,memo,kind,item_name';
// Cheap "has anything changed?" stamp for the payments list: the newest row's
// id and the row count. Payments are appended (and occasionally deleted), so
// the pair moves whenever the list would read differently.
async function paymentsVersion(env, tenantId) {
const [top, count] = await Promise.all([
pgSelect(env, 'invoice_payments', 'tenant_id=' + pgEq(tenantId) + '&select=id&order=id.desc&limit=1'),
pgCount(env, 'invoice_payments', 'tenant_id=' + pgEq(tenantId))
]);
return ((top && top[0] && top[0].id) || 0) + ':' + (count == null ? 'x' : count);
}
async function handleInvoicePaymentList(request, env, ctx) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const url = new URL(request.url);
const accountId = url.searchParams.get('accountId');
const q = 'tenant_id=' + pgEq(user.tenant_id) + '&select=' + PAYMENT_LIST_COLS;
const newestFirst = function (x, y) { return descNullsFirst(x.deposited_on, y.deposited_on) || (Number(y.id) - Number(x.id)); };
if (accountId) {
const account = await accountForUser(env, user, accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
const one = await pgSelectAll(env, 'invoice_payments', 'account_id=' + pgEq(account.id) + '&' + q + '&order=deposited_on.desc,id.desc');
return json({ ok: true, payments: one || [] });
}
// The whole company's list is the slow part of every dashboard load (35k
// rows for a large tenant), so like /api/accounts it is kept at the edge
// under a stamp that changes when the list does, and the browser's copy is
// revalidated with an ETag.
const scope = accountScopeQuery(user);
let etag = null; let cacheKey = null; let cache = null;
try {
const version = await paymentsVersion(env, user.tenant_id);
etag = 'W/"' + (await sha1Hex('pay-gz2|' + user.tenant_id + '|' + scope + '|' + version)).slice(0, 32) + '"';
if (request.headers.get('if-none-match') === etag) {
return new Response(null, { status: 304, headers: { 'ETag': etag, 'Cache-Control': 'no-cache' } });
}
cache = caches.default;
cacheKey = new Request(SITE_URL + '/__cache/payments/' + etag.replace(/\W/g, ''), { method: 'GET' });
const hit = await cache.match(cacheKey);
if (hit) return gzipJsonResponse(hit.body, etag, 'hit');
} catch (e) { cacheKey = null; etag = null; }
let rows = await pgSelectAllById(env, 'invoice_payments', q);
rows.sort(newestFirst);
// Managers and employees only see payments on accounts in their own office.
if (user.role !== 'admin') {
const mine = await pgSelectAllById(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + scope + '&select=id');
const allowed = {}; (mine || []).forEach(function (a) { allowed[String(a.id)] = true; });
rows = (rows || []).filter(function (r) { return allowed[String(r.account_id)]; });
}
const gz = await gzipText(JSON.stringify({ ok: true, payments: (rows || []).map(compactRow) }));
if (cacheKey && cache) {
try { const p = cache.put(cacheKey, gzipCacheEntry(gz.slice(0))); if (ctx && ctx.waitUntil) ctx.waitUntil(p); else await p; } catch (e) {}
}
return gzipJsonResponse(gz, etag, 'miss');
}


/* ---------------------------------------------------------------------------
   Autonomous follow-up cadence
   This used to run in the browser, so follow-ups only advanced while someone
   had a tab open and nothing was ever actually sent. It now runs on the Worker
   cron: every hour it walks each tenant's open invoices, works out which
   cadence checkpoints are due, and sends through Resend.

   Safety: cadence_settings.enabled defaults to FALSE for every tenant, and
   require_review defaults to TRUE. A company has to deliberately switch both
   before a single automated email reaches one of their customers.
   --------------------------------------------------------------------------- */
const CADENCE_OPEN_STATUSES = ['in_ar', 'in_progress', 'work_completed', 'pending_start'];

function cadenceCheckpointsFor(settings) {
const list = [];
(settings.contact_days || []).forEach(function (day) {
list.push({ day: Number(day), kind: day === 1 ? 'first_contact' : 'followup' });
});
if (settings.demand_letter_day) list.push({ day: Number(settings.demand_letter_day), kind: 'demand_letter' });
if (settings.noil_day) list.push({ day: Number(settings.noil_day), kind: 'noil' });
return list.filter(function (c) { return isFinite(c.day) && c.day > 0; }).sort(function (a, b) { return a.day - b.day; });
}

// Quiet hours can wrap midnight (e.g. 20:00 to 08:00), so compare in minutes.
function withinQuietHours(settings, now) {
const tz = settings.time_zone || 'America/Chicago';
let hh = 0, mm = 0;
try {
const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12: false, hour: '2-digit', minute: '2-digit' }).formatToParts(now);
hh = parseInt((parts.find(function (p) { return p.type === 'hour'; }) || {}).value, 10) || 0;
mm = parseInt((parts.find(function (p) { return p.type === 'minute'; }) || {}).value, 10) || 0;
} catch (e) {}
const cur = hh * 60 + mm;
function toMin(t) { const s = String(t || '00:00').split(':'); return (parseInt(s[0], 10) || 0) * 60 + (parseInt(s[1], 10) || 0); }
const start = toMin(settings.quiet_start);
const end = toMin(settings.quiet_end);
if (start === end) return false;
return start < end ? (cur >= start && cur < end) : (cur >= start || cur < end);
}

function cadenceRecipient(account) {
const role = (account.currently_with || '').toLowerCase();
if (role === 'adjuster') return { role: 'adjuster', label: 'Adjuster' };
if (role === 'pm') return { role: 'pm', label: 'Property Manager' };
if (role === 'homeowner') return { role: 'homeowner', label: 'Homeowner' };
const payer = (account.payer || '').toLowerCase();
if (payer === 'insurance') return { role: 'adjuster', label: 'Adjuster' };
if (payer === 'pm') return { role: 'pm', label: 'Property Manager' };
return { role: 'homeowner', label: 'Homeowner' };
}


// ---- Reply-aware automated outreach ---------------------------------------
// When the customer has answered (a reply read from the inbox or logged by
// the team), the next automated email is written around what they said rather
// than as a generic reminder: the opening acknowledges the reply, the closing
// asks for the next concrete step, and a promised payment date still ahead
// holds the touch until two days after it. Without an AI key a plain template
// sentence carries the reply instead.
function cadenceLatestReply(accounts, now) {
const replied = (accounts || []).filter(function (a) { return a.responded === 'replied' && a.response_summary; });
if (!replied.length) return null;
replied.sort(function (x, y) { return String(y.last_contact || '').localeCompare(String(x.last_contact || '')); });
const a = replied[0];
const day = String(a.last_contact || '').slice(0, 10);
const daysAgo = day ? Math.max(0, Math.round((now.getTime() - new Date(day + 'T12:00:00Z').getTime()) / 86400000)) : null;
return { summary: String(a.response_summary).slice(0, 600), day: day, daysAgo: daysAgo, invoiceNumber: a.invoice_number || null, viaStatement: a.response_kind === 'statement' };
}
async function cadenceReplyLines(env, reply, ctx) {
if (!reply) return null;
const when = reply.day ? (reply.daysAgo === 0 ? 'today' : reply.daysAgo === 1 ? 'yesterday' : reply.daysAgo + ' days ago (' + reply.day + ')') : 'recently';
const fallback = {
opening: 'Thank you for your reply ' + when + ' - you let us know: "' + reply.summary.replace(/\s+/g, ' ') + '". We are checking in on where that stands.',
closing: 'Could you confirm the current status, or let us know if anything is still needed from us?',
holdUntil: null
};
const apiKey = anthropicKey(env);
if (!apiKey) return fallback;
const prompt = 'You write the opening and closing sentences of an automated accounts-receivable email from a vendor to a customer. The email body in between lists ' + (ctx.count === 1 ? 'one open invoice' : ctx.count + ' open invoices') + ' for ' + ctx.customerName + ' totalling ' + ctx.total + '.\n' +
'Today is ' + ctx.today + '. The customer last replied ' + when + ' and the reply was summarized as: "' + reply.summary.replace(/\s+/g, ' ') + '".\n\n' +
'Return ONLY JSON: {"opening": "...", "closing": "...", "holdUntil": null | "YYYY-MM-DD"}.\n' +
'- opening: one or two sentences (max 45 words) that acknowledge specifically what they said. If they gave a payment date or week that has now passed, ask politely whether the payment went out. If the date is still ahead, say you will look for it then and that this is just the current statement for their records. If they asked for something (a W-9, PO, lien waiver, portal upload, a copy of an invoice), say it is attached or being sent, or ask exactly what they need. If they disputed something, acknowledge it and ask what would resolve it. Never say "as per", never use "the customer".\n' +
'- closing: one sentence asking for the next concrete step (a date, a confirmation, or the missing item). No greeting, no sign-off, no invoice numbers you were not given.\n' +
'- holdUntil: if they committed to paying by a specific date or week that is still in the future, the date two days after that commitment (YYYY-MM-DD); otherwise null.';
try {
const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
body: JSON.stringify({ model: AI_MODEL, max_tokens: 300, messages: [{ role: 'user', content: prompt }] }) });
const data = await res.json();
const out = res.ok ? (data.content || []).map(function (b) { return b.type === 'text' ? b.text : ''; }).join(' ').trim() : '';
const m = out.match(/\{[\s\S]*\}/); if (!m) return fallback;
const j = JSON.parse(m[0]);
const opening = String(j.opening || '').replace(/\s+/g, ' ').trim().slice(0, 500);
const closing = String(j.closing || '').replace(/\s+/g, ' ').trim().slice(0, 300);
const hold = /^\d{4}-\d{2}-\d{2}$/.test(String(j.holdUntil || '')) ? String(j.holdUntil) : null;
return { opening: opening || fallback.opening, closing: closing || fallback.closing, holdUntil: hold && hold > ctx.today ? hold : null };
} catch (e) { return fallback; }
}
function cadenceEmailBody(account, checkpoint, recipient, settings, balance, sig, reply) {
const money = '$' + Number(balance || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const who = escapeHtml(recipient.label);
const name = account.customer_name || 'your account';
const invoiceRef = account.invoice_number || ('INV-' + (10000 + account.id));
const row = function (label, value, pre) { return value ? ('<tr><td style="padding:4px 10px 4px 0;color:#615D53;vertical-align:top;">' + label + '</td><td style="padding:4px 0;font-weight:600;' + (pre ? 'white-space:pre-line;font-weight:400;' : '') + '">' + escapeHtml(String(value)) + '</td></tr>') : ''; };
const acctLabel = account.qbo_parent && customerKey(account.qbo_parent) !== customerKey(account.customer_name) ? (account.customer_name + ' (' + account.qbo_parent + ')') : account.customer_name;
const claimBit = row('Account', acctLabel) +
row('PO #', account.po_number) +
row('Unit #', account.unit_number) +
(account.claim_number && account.claim_number !== account.po_number ? row('Claim', account.claim_number) : '') +
row('Invoice date', account.invoiced_at ? String(account.invoiced_at).slice(0, 10) : null) +
row('Work completed', account.work_description, true);
let opening;
if (checkpoint.kind === 'first_contact') {
opening = 'Please find attached invoice ' + invoiceRef + ' for ' + name + '. The details are below for your records; the invoice PDF is attached.';
} else if (checkpoint.kind === 'demand_letter') {
opening = 'This is a formal demand for payment on the past-due invoice below for ' + name + '.';
} else if (checkpoint.kind === 'noil') {
opening = 'This is a Notice of Intent to Lien regarding the past-due invoice below for ' + name + '.';
} else {
opening = 'Following up again on the outstanding invoice below for ' + name + '.';
}
const replyAware = !!(reply && reply.opening && checkpoint.kind !== 'first_contact' && checkpoint.kind !== 'demand_letter' && checkpoint.kind !== 'noil');
if (replyAware) opening = reply.opening + ' The invoice is below for reference.';
const closingLine = replyAware && reply.closing ? reply.closing : 'If payment has already been sent, please reply with the details and we will reconcile it.';
return '<div style="font-family:Arial,sans-serif;color:#171717;max-width:560px;">' +
'<p>Hello ' + who + ',</p>' +
'<p>' + escapeHtml(opening) + '</p>' +
'<table style="border-collapse:collapse;margin:12px 0;">' +
'<tr><td style="padding:4px 10px 4px 0;color:#615D53;">Invoice</td><td style="padding:4px 0;font-weight:600;">' + escapeHtml(invoiceRef) + '</td></tr>' +
'<tr><td style="padding:4px 10px 4px 0;color:#615D53;">Balance due</td><td style="padding:4px 0;font-weight:600;">' + escapeHtml(money) + '</td></tr>' +
claimBit +
'</table>' +
'<p>' + escapeHtml(closingLine) + '</p>' +
'<p style="margin-top:18px;margin-bottom:0;">Thank you,</p>' +
(sig ? sig.html : '<p style="margin-top:4px;">' + escapeHtml(settings.sender_name || 'Accounts Receivable') + '</p>') +
'</div>';
}

// One automated voice per account. When several teammates with automation on
// can see the same account (two people on one IES file, or an admin whose
// row covers the whole company), only one cadence runs for it: a teammate
// scoped to that file beats an unscoped/admin row, and between equals the
// row that was created first wins. The others yield, so a customer never
// hears from two people on two different schedules.
function cadenceScoped(owner) { return !!(owner && owner.role !== 'admin' && (userOffices(owner) || userDepartments(owner))); }
function cadenceYieldsTo(settings, me, peers, account) {
  if (!peers || !peers.rows) return false;
  const meScoped = cadenceScoped(me);
  for (const r of peers.rows) {
    if (!r.enabled || String(r.tenant_id) !== String(settings.tenant_id) || String(r.id) === String(settings.id)) continue;
    const o = peers.owners[String(r.id)];
    if (!o || !accountInScope(o, account)) continue;
    const rivalScoped = cadenceScoped(o);
    if (rivalScoped && !meScoped) return true;
    if (rivalScoped === meScoped && Number(r.id) < Number(settings.id)) return true;
  }
  return false;
}
async function runCadenceForTenant(env, settings, now, peers) {
const summary = { tenantId: settings.tenant_id, considered: 0, sent: 0, held: 0, skipped: 0, failed: 0, yielded: 0 };
if (!settings.enabled) { summary.skipped = -1; return summary; }
// Strict enforcement: a company on billing hold sends nothing, manual or automated.
const cadenceTenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(settings.tenant_id) + '&select=id,status,slug,access_until,company_name,settings');
if (tenantLockState(cadenceTenant, Date.now()) === 'locked') { summary.skipped = -3; return summary; }
if (withinQuietHours(settings, now)) { summary.skipped = -2; return summary; }
// Who the automated sends go out as: the owner of this cadence row, through
// their connected mailbox when they have one, otherwise from their address on
// a verified domain, otherwise from the clAIms address carrying their name.
// Own-sender companies stop at that last step and hold the send instead.
const ownSenderRequired = requiresOwnSender(cadenceTenant);
let cadenceOwner = null, ownerMailbox = null, ownerSender = null;
if (settings.user_id) {
cadenceOwner = await pgSelectOne(env, 'users', 'id=' + pgEq(settings.user_id) + '&select=id,email,full_name,role,office,status,tenant_id');
if (cadenceOwner) {
cadenceOwner.company_name = cadenceTenant ? cadenceTenant.company_name : null;
ownerMailbox = await mailboxForUser(env, cadenceOwner);
if (!ownerMailbox) { try { ownerSender = await resolveSender(env, Object.assign({}, cadenceOwner, { full_name: settings.sender_name || cadenceOwner.full_name })); } catch (e) { ownerSender = null; } }
}
}
const ownerHasOwnAddress = !!(ownerMailbox || (ownerSender && ownerSender.ownDomain));
// The cadence owner's own signature goes on every automated email they send.
const ownerSig = buildSignature(settings, cadenceOwner || {}, cadenceTenant && cadenceTenant.company_name, ownerMailbox && ownerMailbox.email);
if (ownSenderRequired && !ownerHasOwnAddress) { summary.skipped = -4; summary.reason = 'no_own_sender'; }

// Accounts marked SENT TO LEGAL - DO NOT CONTACT are never
// even considered: the cadence must not touch them. `not.is.true` also
// covers rows that predate the column.
const statusFilter = 'status=in.(' + CADENCE_OPEN_STATUSES.join(',') + ')&do_not_contact=not.is.true';
// A per-user settings row only automates accounts its owner can already see:
// admins cover the whole tenant, everyone else their office and/or businesses.
let officeFilter = '';
let scopeOwner = null;
if (settings.user_id) {
scopeOwner = await pgSelectOne(env, 'users', 'id=' + pgEq(settings.user_id) + '&select=role,office,offices,departments,customer_scope');
if (scopeOwner) officeFilter = accountScopeQuery(scopeOwner);
}
// Every open account the owner can see - a company with thousands of open
// invoices must not have the cadence stop at the first page.
const accounts = await pgSelectAll(env, 'accounts',
'tenant_id=' + pgEq(settings.tenant_id) + '&' + statusFilter + officeFilter + '&select=*&order=id.asc'
) || [];
// An employee's cadence stops at follow-ups: demand letters and NOILs are a
// manager's step, whatever their settings row holds.
if (scopeOwner && scopeOwner.role === 'employee') settings = Object.assign({}, settings, { demand_letter_day: null, noil_day: null });
const checkpoints = cadenceCheckpointsFor(settings);
const cadenceToday = todayCentral();
const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString();

// ---- Pass 1: which open invoices may be contacted at all -----------------
// Everything that disqualifies an invoice is decided here, once, so the
// grouping below only ever sees invoices the cadence is allowed to touch.
const eligible = [];
for (const account of accounts) {
// Another teammate's cadence owns this account (see cadenceYieldsTo).
if (cadenceYieldsTo(settings, scopeOwner, peers, account)) { summary.yielded++; continue; }
// Filtered out above already; restated so the rule holds even if the query changes.
if (isDoNotContact(account)) { summary.skipped++; continue; }
// Sensitive customers: the team contacts them by hand, never on a cadence.
if (account.sensitive) { summary.skipped++; continue; }
if (account.escalated) { summary.skipped++; continue; }
// Cadence profile "Paused" on the invoice (or set for the whole account).
if (cadenceProfileOf(account) === 'paused') { summary.skipped++; continue; }
if (!account.invoiced_at) { summary.skipped++; continue; }
if (isFutureDated(account, cadenceToday)) { summary.skipped++; continue; }
const balance = Number(account.amount || 0) - Number(account.paid_amount || 0);
if (balance <= 0) { summary.skipped++; continue; }
const ageDays = Math.floor((now.getTime() - new Date(account.invoiced_at).getTime()) / 86400000);
if (ageDays < 1) { summary.skipped++; continue; }
summary.considered++;
// The highest checkpoint that is due. Older ones are treated as already
// past so a new invoice does not fire a burst of emails.
const due = checkpoints.filter(function (c) { return c.day <= ageDays; }).pop() || null;
eligible.push({ account: account, balance: balance, ageDays: ageDays, due: due });
}

// ---- Pass 2: one email per customer ---------------------------------------
// Invoices are grouped by the person who will receive the email (the contact
// address) under the QuickBooks customer (sub-customers roll up to their
// parent). A customer with one open invoice gets the usual single-invoice
// follow-up; a customer with several gets ONE email carrying their whole
// account statement - every open invoice, dated, aged and totalled - never a
// separate email per invoice. Every open invoice is touched at least weekly:
// a group is due when any of its invoices has reached a new checkpoint or has
// not been included in a sent email for seven days, and it is sent at most
// once in any seven days, so the rhythm is one statement a week per customer.
// Demand letters and Notices of Intent to Lien stay per invoice (they are
// formal letters about one invoice) and count toward the same weekly limit.
// Revolve-style outreach (clAIms-ops companies): the FIRST touch on an
// invoice is that invoice on its own - its IES PDF attached - to the invoice's
// contact (usually a generic AP inbox). Every touch after that is the account
// statement, sent to the account's statement email (the property manager or
// client contact) when one is set, and it is logged on every invoice it
// covers as "Outreach via Accounts with account statement".
const opsFlow = claimsOpsOn(cadenceTenant);
const groups = {};
for (const item of eligible) {
const a = item.account;
const statementTo = opsFlow ? String(a.statement_email || a.contact_email || '').trim() : String(a.contact_email || '').trim();
const to = statementTo.toLowerCase();
const custName = (a.qbo_parent || a.customer_name || '').trim();
// Each IES file is its own QuickBooks company, so the same property under
// two files gets two statements - never one list mixing G&H and TAS invoices.
const fileKey = opsFlow ? String(a.integration_id || a.office || '') : '';
const key = customerKey(custName) + '|' + to + (fileKey ? '|' + fileKey : '');
if (!groups[key]) groups[key] = { key: key, name: custName || (a.customer_name || 'your account'), to: statementTo, office: a.office || null, items: [] };
groups[key].items.push(item);
}
const weeklyCap = (settings.max_per_week === null || settings.max_per_week === undefined) ? 2 : Number(settings.max_per_week);
const noOwnSender = ownSenderRequired && !ownerHasOwnAddress;
const ownerLabel = (cadenceOwner ? String(cadenceOwner.full_name || cadenceOwner.email).slice(0, 140) + ' (automated)' : 'clAIms automation');
const money = function (v) { return '$' + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };

// Sends one email (statement or single-invoice letter) and logs it against
// every invoice it covers, so each invoice's ledger shows the touch and the
// weekly rule can see it.
async function cadenceDeliver(group, items, kind, cadenceDayOf, subject, html, threadKey, recipient, noteFor, activityKind, activityText, opts) {
opts = opts || {};
const to = opts.to || group.to;
const viaAccounts = !!opts.viaAccounts;
const primary = items[0].account;
const thread = await threadLoad(env, settings.tenant_id, threadKey);
const join = threadJoin(thread, ownerMailbox, subject);
// A statement carries the Account Statement PDF and nothing else: the newest
// saved statement for exactly these invoices (the one the dashboard would
// pre-select), or one built and saved now. A single-invoice email (first
// contact, demand letter, NOIL) carries that invoice's IES PDF.
let attachments = []; let stmtRow = null;
if (kind === 'statement') {
try {
const st = await statementForAccounts(env, cadenceTenant, group.name, items.map(function (it) { return it.account; }), 'clAIms (auto - built for the automated statement)');
if (st) { stmtRow = st.row; attachments = [{ filename: st.fileName, contentType: 'application/pdf', base64: bytesToBase64(st.bytes), source: 'statement', statementId: st.row ? st.row.id : null }]; }
} catch (e) { attachments = []; }
// The IES PDF of each invoice on the statement rides along too (up to ten,
// largest open balances first, within the size limit): payers ask for the
// invoice copies, not just the statement (Revolve, Dec 8).
try { const ies = await qboInvoicePdfAttachments(env, items.map(function (it) { return it.account; }), items.length, attachments.reduce(function (n, a) { return n + Math.floor(String(a.base64 || '').length * 3 / 4); }, 0), { all: true }); ies.forEach(function (x) { attachments.push(x); }); if (ies.skipped && ies.skipped.length) { const note = '<p style="margin:12px 0 0;">' + escapeHtml(iesSkippedLine(ies.skipped)) + '</p>'; html = /<\/div>\s*$/.test(html) ? html.replace(/<\/div>\s*$/, note + '</div>') : html + note; } } catch (e) {}
} else {
try { attachments = await qboInvoicePdfAttachments(env, items.map(function (it) { return it.account; }), 1, 0); } catch (e) { attachments = []; }
}
let result = null;
try {
if (ownerMailbox) {
result = await sendViaMailbox(env, ownerMailbox, { to: to, subject: join.subject, html: html, fromName: quoteDisplayName(ownerSig.name || cadenceOwner.full_name || ownerMailbox.email), thread: join.thread, attachments: attachments });
if (result && !result.ok && result.needsReconnect) result = { ok: false, error: 'Connected mailbox needs to be reconnected' };
} else {
result = await sendEmail(env, {
to: to, subject: join.subject, html: html, kind: 'cadence_' + kind,
tenantId: settings.tenant_id, userId: cadenceOwner ? cadenceOwner.id : undefined,
from: ownerSender ? ownerSender.from : OPERATIONS_FROM_EMAIL,
replyTo: settings.reply_to || (ownerSender ? ownerSender.replyTo : undefined) || undefined,
thread: join.thread, attachments: attachments
});
}
} catch (e) { result = { ok: false, error: String(e) }; }
const ok = !!(result && result.ok);
if (ok) await threadRecord(env, settings.tenant_id, threadKey, ownerMailbox, result, join.subject, thread);
if (ok && stmtRow && stmtRow.id) { try { await pgUpdate(env, 'account_statements', 'id=' + pgEq(stmtRow.id), { sent_at: now.toISOString(), sent_to: to }); } catch (e) {} }
for (const it of items) {
const a = it.account;
const commRow = {
tenant_id: settings.tenant_id, account_id: a.id, cadence_day: cadenceDayOf(it),
kind: kind, recipient_role: recipient.role, recipient_email: to,
subject: join.subject, status: ok ? 'sent' : 'failed',
body: a.id === primary.id ? String(html || '').slice(0, COMMS_BODY_LIMIT) : null,
error: ok ? null : String((result && result.error) || 'Send failed'),
attachments: attachmentManifest(attachments)
};
if (it.retryRowId) { commRow.sent_at = now.toISOString(); await pgUpdate(env, 'invoice_comms', 'id=' + pgEq(it.retryRowId), commRow); }
else { await pgInsert(env, 'invoice_comms', commRow); }
if (!ok) continue;
const patch = {
follow_up_count: (parseInt(a.follow_up_count, 10) || 0) + 1,
last_contact: now.toISOString().slice(0, 10),
responded: a.responded || 'sent',
last_follow_up_at: now.toISOString(),
last_follow_up_by: viaAccounts ? (ownerLabel + ' (Accounts tab)').slice(0, 160) : ownerLabel,
last_follow_up_kind: kind,
updated_at: now.toISOString()
};
if (kind === 'noil') patch.noil_sent_at = now.toISOString();
if (kind === 'demand_letter') patch.demand_letter_sent_at = now.toISOString();
if (it.due && cadenceDayOf(it) === it.due.day) { const marks = Object.assign({}, a.cadence_sent || {}); marks[String(it.due.day)] = true; patch.cadence_sent = marks; }
await pgUpdate(env, 'accounts', 'id=' + pgEq(a.id), patch);
await pgInsert(env, 'account_notes', { occurred_at: new Date().toISOString(),
tenant_id: settings.tenant_id, account_id: a.id,
body: noteFor(it), author_name: 'clAIms automation', source: 'automation'
}).catch(function () {});
}
if (ok) {
summary.sent++;
await logAutomationActivity(env, settings.tenant_id, primary, activityKind, activityText + ' - "' + join.subject + '"');
} else {
summary.failed++;
}
return ok;
}

// A send that cannot go out right now (held for review, no address, no
// connected mailbox): logged once per invoice and surfaced on the account.
async function cadenceHold(group, items, kind, cadenceDayOf, recipient, what) {
const to = group.to;
const holdStatus = settings.require_review ? 'held_for_review' : (!to ? 'no_recipient' : 'no_sender');
const holdWhy = settings.require_review ? 'held for review before sending.' : (!to ? 'no contact email on file.' : 'waiting for ' + ((cadenceOwner && (cadenceOwner.full_name || cadenceOwner.email)) || 'the account owner') + ' to connect their email so it sends from their own address.');
let logged = 0;
for (const it of items) {
if (it.retryRowId || it.heldRecently) continue; // still blocked, already logged
await pgInsert(env, 'invoice_comms', {
tenant_id: settings.tenant_id, account_id: it.account.id, cadence_day: cadenceDayOf(it),
kind: kind, recipient_role: recipient.role, recipient_email: to || null,
subject: null, status: holdStatus,
error: settings.require_review ? null : (!to ? 'No contact email on the account' : 'No connected mailbox for the sending user')
});
await pgInsert(env, 'account_notes', { occurred_at: new Date().toISOString(),
tenant_id: settings.tenant_id, account_id: it.account.id,
body: what + ' - ' + holdWhy,
author_name: 'clAIms automation', source: 'automation'
}).catch(function () {});
logged++;
}
if (logged) summary.held++; else summary.skipped++;
}

for (const gk of Object.keys(groups)) {
const group = groups[gk];
group.items.sort(function (x, y) { return String(x.account.invoiced_at).localeCompare(String(y.account.invoiced_at)) || (Number(x.account.id) - Number(y.account.id)); });
const to = group.to;
const recipient = cadenceRecipient(group.items[0].account);
// How often this customer's regular touch repeats: the tightest cadence
// profile among their open invoices (weekly unless someone picked another).
const intervalDays = group.items.reduce(function (m, it) { return Math.min(m, cadenceIntervalDays(it.account, settings)); }, 365);
const sinceIso = new Date(now.getTime() - intervalDays * 86400000).toISOString();
const touchWord = intervalDays === 7 ? 'Weekly' : (intervalDays === 1 ? 'Daily' : 'Every ' + intervalDays + ' days');

// What this customer has already had from the cadence in the last seven
// days (any invoice, any teammate), and per invoice.
let sentToCustomer = 0, regularThisWeek = false, statementsSoFar = 0;
if (to) {
const rows = await pgSelect(env, 'invoice_comms',
'tenant_id=' + pgEq(settings.tenant_id) + '&recipient_email=' + pgEq(to) + '&sent_at=gte.' + encodeURIComponent(weekAgo) + '&status=' + pgEq('sent') + '&select=account_id,kind,sent_at&limit=200'
) || [];
// Count emails, not rows: a statement logs one row per invoice it covered.
const stamps = {}; rows.forEach(function (r) { stamps[String(r.sent_at).slice(0, 16) + '|' + r.kind] = 1; });
sentToCustomer = Object.keys(stamps).length;
// Any regular cadence email inside the interval (statement, follow-up or a
// formal letter) is the customer's touch for it; the next waits a full interval.
const inInterval = await pgSelect(env, 'invoice_comms',
'tenant_id=' + pgEq(settings.tenant_id) + '&recipient_email=' + pgEq(to) + '&sent_at=gte.' + encodeURIComponent(sinceIso) + '&status=' + pgEq('sent') + '&kind=neq.first_contact&select=id&limit=1'
) || [];
regularThisWeek = inInterval.length > 0;
// How many statements this recipient has already had: the wording moves
// from "here is your statement" to firmer reminders instead of repeating.
const past = await pgSelect(env, 'invoice_comms',
'tenant_id=' + pgEq(settings.tenant_id) + '&recipient_email=' + pgEq(to) + '&status=' + pgEq('sent') + '&kind=in.(statement,manual_statement)&select=sent_at&limit=500'
) || [];
const pstamps = {}; past.forEach(function (r) { pstamps[String(r.sent_at).slice(0, 16)] = 1; });
statementsSoFar = Object.keys(pstamps).length;
}
for (const it of group.items) {
const recent = await pgSelect(env, 'invoice_comms',
'account_id=' + pgEq(it.account.id) + '&sent_at=gte.' + encodeURIComponent(sinceIso) + '&select=id,status,kind,cadence_day'
) || [];
it.touchedThisWeek = recent.some(function (r) { return r.status === 'sent'; });
it.heldRecently = recent.some(function (r) { return r.status === 'held_for_review' || r.status === 'no_recipient' || r.status === 'no_sender'; });
// Has this invoice had ANY outreach yet (its own first-contact email or a
// manual send)? Until it has, the ops flow introduces it on its own rather
// than folding it into a statement.
const ever = await pgSelect(env, 'invoice_comms', 'account_id=' + pgEq(it.account.id) + '&status=' + pgEq('sent') + '&select=id&limit=1') || [];
it.everSent = ever.length > 0 || (parseInt(it.account.follow_up_count, 10) || 0) > 0 || !!it.account.last_follow_up_at;
it.retryRowId = null;
if (it.due) {
const already = await pgSelectOne(env, 'invoice_comms', 'account_id=' + pgEq(it.account.id) + '&cadence_day=' + pgEq(it.due.day) + '&select=id,status');
const retryable = !!(already && (already.status === 'no_sender' || already.status === 'no_recipient'));
it.dueLogged = !!(already && !retryable);
it.retryRowId = retryable ? already.id : null;
} else { it.dueLogged = true; }
}

// Formal letters first, one invoice each: a demand letter or NOIL whose day
// has come and has not been logged.
for (const it of group.items) {
if (!it.due || it.dueLogged) continue;
if (it.due.kind !== 'demand_letter' && it.due.kind !== 'noil') continue;
if (sentToCustomer >= weeklyCap) { summary.skipped++; continue; }
const a = it.account; const due = it.due;
const dayOf = function () { return due.day; };
if (settings.require_review || !to || noOwnSender) {
await cadenceHold(group, [it], due.kind, dayOf, recipient, 'Day ' + due.day + ' cadence checkpoint reached (' + due.kind + ')');
continue;
}
let subject = due.kind === 'noil' ? 'Notice of Intent to Lien - ' + (a.customer_name || 'Invoice') : 'Demand for payment - ' + (a.customer_name || 'Invoice');
let html = cadenceEmailBody(a, due, recipient, settings, it.balance, ownerSig);
if (due.kind === 'demand_letter') {
const tpl = demandTemplateOf(cadenceTenant);
if (tpl) {
const vals = demandMergeValues(a, it.balance, cadenceTenant, ownerSig, resolveOffices(cadenceTenant && cadenceTenant.offices), resolveDepartments(cadenceTenant && cadenceTenant.departments));
html = '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#171717;max-width:600px;">' + emailTextToHtml(mergeDemandTemplate(tpl.body, vals)) + '</div>';
if (tpl.subject) subject = mergeDemandTemplate(tpl.subject, vals);
}
}
const ok = await cadenceDeliver(group, [it], due.kind, dayOf, subject, html, threadKeyInvoice(a.id), recipient,
function () { return 'Day ' + due.day + ' ' + (due.kind === 'noil' ? 'NOIL' : 'demand letter') + ' sent to ' + recipient.label + ' (' + to + ').'; },
due.kind === 'noil' ? 'noil' : 'demand',
'Day ' + due.day + ' ' + (due.kind === 'noil' ? 'NOIL' : 'demand letter') + ' sent automatically to ' + recipient.label + ' (' + to + ')');
// A formal letter is this customer's touch for the week: the statement
// resumes on the next weekly turn, with this invoice listed alongside the rest.
if (ok) { sentToCustomer++; it.touchedThisWeek = true; regularThisWeek = true; }
}

// Ops flow, step one: an invoice that has never been contacted goes out on
// its own - the invoice email with its IES PDF - to the invoice's own contact
// (the generic AP address), once its day-1 checkpoint is reached. It does not
// use up the customer's weekly statement.
if (opsFlow) {
for (const it of group.items) {
if (it.everSent || it.touchedThisWeek) continue;
if (!it.due || (it.due.kind !== 'first_contact' && it.due.kind !== 'followup')) continue;
if (it.dueLogged && it.due.kind === 'first_contact') continue;
const a = it.account;
const invTo = String(a.contact_email || '').trim();
const ck = { day: it.due.day, kind: 'first_contact' };
const dayOf = function () { return ck.day; };
if (settings.require_review || !invTo || noOwnSender) {
await cadenceHold({ to: invTo, name: group.name }, [it], 'first_contact', dayOf, recipient, 'First contact due - invoice ' + (a.invoice_number || ('INV-' + (10000 + a.id))) + ' on its own (IES PDF attached)');
continue;
}
const subject = 'Invoice ' + (a.invoice_number || ('INV-' + (10000 + a.id))) + ' - ' + (a.customer_name || 'your account');
const html = cadenceEmailBody(a, ck, recipient, settings, it.balance, ownerSig);
const ok = await cadenceDeliver(group, [it], 'first_contact', dayOf, subject, html, threadKeyInvoice(a.id), recipient,
function () { return 'First outreach: invoice ' + (a.invoice_number || ('INV-' + (10000 + a.id))) + ' sent on its own to ' + recipient.label + ' (' + invTo + ') with the IES invoice PDF attached. Follow-ups continue via the account statement.'; },
'followup', 'First outreach - invoice sent on its own with the IES PDF to ' + recipient.label + ' (' + invTo + ')', { to: invTo });
// The invoice has had its introduction today: it joins the account statement
// on the next regular turn, not in the same run.
if (ok) { it.everSent = true; it.touchedThisWeek = true; it.dueLogged = true; }
}
}

// The regular touch: due when any invoice reached a new checkpoint or has
// gone seven days without being included in an email; at most one in any
// seven days per customer.
const regular = group.items.filter(function (it) { return !(it.due && (it.due.kind === 'demand_letter' || it.due.kind === 'noil') && !it.dueLogged) && (!opsFlow || it.everSent); });
if (!regular.length) continue;
const needs = regular.filter(function (it) { return (it.due && !it.dueLogged && it.due.kind !== 'demand_letter' && it.due.kind !== 'noil') || !it.touchedThisWeek; });
if (!needs.length) { summary.skipped++; continue; }
// One regular touch (statement or follow-up) in any seven days, and none
// in a week that already carried a formal letter.
if (regularThisWeek || sentToCustomer >= weeklyCap) { summary.skipped++; continue; }
// Each invoice is logged under its checkpoint day when it reached one, or
// under its age in days for a weekly touch (unique per day, so a held
// weekly touch is not re-logged daily - see heldRecently).
const dayOf = function (it) { return (it.due && !it.dueLogged && it.due.kind !== 'demand_letter' && it.due.kind !== 'noil') ? it.due.day : it.ageDays; };
// What the customer last said shapes this touch (or holds it, when they
// promised a payment date that has not arrived yet).
const latestReply = cadenceLatestReply(regular.map(function (it) { return it.account; }), now);
const replyLines = latestReply ? await cadenceReplyLines(env, latestReply, { count: regular.length, customerName: group.name, total: money(regular.reduce(function (s, it) { return s + it.balance; }, 0)), today: todayCentral() }) : null;
if (replyLines && replyLines.holdUntil) { summary.skipped++; continue; }
if (opsFlow) {
// Every touch after the invoice's own introduction is the account statement
// (one invoice or twenty), to the account's statement email, logged on each
// invoice as outreach via Accounts. Wording steps up with each statement.
const total = regular.reduce(function (s, it) { return s + it.balance; }, 0);
if (settings.require_review || !to || noOwnSender) {
await cadenceHold(group, regular, 'statement', dayOf, recipient, touchWord + ' account statement due (' + regular.length + ' open invoice' + (regular.length === 1 ? '' : 's') + ', ' + money(total) + ')');
continue;
}
// The unapplied-credit sentence is off unless the company switched it on
// (Automations -> Mention unapplied credit): it prompted questions from payers.
const credit = creditInEmailsFor(settings, cadenceTenant) ? await customerUnappliedCredit(env, settings.tenant_id, regular.map(function (it) { return it.account; })) : 0;
const touchNo = statementsSoFar + 1;
const subject = (touchNo >= 3 ? 'Reminder ' + touchNo + ': account statement - ' : 'Account statement - ') + group.name + ' (' + regular.length + ' open invoice' + (regular.length === 1 ? '' : 's') + ')';
const html = cadenceStatementBody(group.name, regular, recipient, settings, ownerSig, now, { touchNo: touchNo, credit: credit, intervalDays: intervalDays, reply: replyLines });
await cadenceDeliver(group, regular, 'statement', dayOf, subject, html, threadKeyAccount(group.name, group.office), recipient,
function (it) { return 'Outreach via Accounts with account statement (#' + touchNo + ') sent to ' + recipient.label + ' (' + to + ') covering ' + regular.length + ' open invoice' + (regular.length === 1 ? '' : 's') + ', ' + money(total) + '.'; },
'followup', 'Outreach via Accounts - account statement #' + touchNo + ' (' + regular.length + ' open invoice' + (regular.length === 1 ? '' : 's') + ', ' + money(total) + ') sent automatically to ' + recipient.label + ' (' + to + ')', { viaAccounts: true });
continue;
}
if (regular.length === 1) {
const it = regular[0]; const a = it.account;
const kind = (it.due && !it.dueLogged) ? it.due.kind : 'followup';
const ck = (it.due && !it.dueLogged) ? it.due : { day: it.ageDays, kind: 'followup' };
if (settings.require_review || !to || noOwnSender) {
await cadenceHold(group, [it], kind, dayOf, recipient, (ck.kind === 'first_contact' ? 'Day ' + ck.day + ' first contact due' : 'Weekly follow-up due (day ' + it.ageDays + ')'));
continue;
}
const subject = 'Outstanding invoice - ' + (a.customer_name || 'Invoice');
const html = cadenceEmailBody(a, ck, recipient, settings, it.balance, ownerSig, replyLines);
await cadenceDeliver(group, [it], kind, dayOf, subject, html, threadKeyInvoice(a.id), recipient,
function () { return 'Day ' + it.ageDays + ' follow-up sent to ' + recipient.label + ' (' + to + ').'; },
'followup', 'Day ' + it.ageDays + ' follow-up sent automatically to ' + recipient.label + ' (' + to + ')');
continue;
}
// Several open invoices: one account statement email.
const total = regular.reduce(function (s, it) { return s + it.balance; }, 0);
if (settings.require_review || !to || noOwnSender) {
await cadenceHold(group, regular, 'statement', dayOf, recipient, 'Weekly account statement due (' + regular.length + ' open invoices, ' + money(total) + ')');
continue;
}
const subject = 'Account statement - ' + group.name + ' (' + regular.length + ' open invoices)';
const html = cadenceStatementBody(group.name, regular, recipient, settings, ownerSig, now, { reply: replyLines });
await cadenceDeliver(group, regular, 'statement', dayOf, subject, html, threadKeyAccount(group.name, group.office), recipient,
function (it) { return 'Account statement sent to ' + recipient.label + ' (' + to + ') covering ' + regular.length + ' open invoices, ' + money(total) + '.'; },
'followup', 'Account statement (' + regular.length + ' open invoices, ' + money(total) + ') sent automatically to ' + recipient.label + ' (' + to + ')');
}
return summary;
}

// Unapplied payments / credit memos QuickBooks holds for a customer (and the
// sub-customers under the same parent). Mentioned in the email body when the
// customer also has open invoices - never on the statement PDF itself.
async function customerUnappliedCredit(env, tenantId, accounts) {
try {
const names = {}; const integrations = {};
(accounts || []).forEach(function (a) { [a.customer_name, a.qbo_parent].forEach(function (n) { if (n) names[String(n).trim()] = 1; }); if (a.integration_id) integrations[String(a.integration_id)] = 1; });
const list = Object.keys(names);
if (!list.length) return 0;
// Credit is money held by one QuickBooks company: only the file these
// invoices are on counts.
const fileFilter = Object.keys(integrations).length ? '&integration_id=in.(' + Object.keys(integrations).join(',') + ')' : '';
const rows = await pgSelect(env, 'unapplied_credits', 'tenant_id=' + pgEq(tenantId) + fileFilter + '&or=(customer_name.' + pgInList(list) + ',parent_name.' + pgInList(list) + ')&select=amount,kind&limit=500') || [];
let total = 0;
rows.forEach(function (r) { const v = Number(r.amount || 0); if (v > 0) total += v; });
return Math.round(total * 100) / 100;
} catch (e) { return 0; }
}
function unappliedCreditSentence(credit, openTotal) {
if (!(credit > 0.005)) return '';
const money = function (v) { return '$' + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const remaining = Math.max(0, Number(openTotal || 0) - credit);
return 'Our records also show ' + money(credit) + ' in unapplied payments or credits on your account. Once that is applied, the remaining balance is ' + money(remaining) + '. If you would like it applied to a specific invoice, reply and let us know.';
}

// The account statement email: every open invoice for the customer, oldest
// first, with its date, PO number (when the invoices carry one), age and
// balance, and the total. opts.touchNo steps the wording up with each
// statement so repeat reminders do not read as copies of the first one.
function cadenceStatementBody(customerName, items, recipient, settings, sig, now, opts) {
opts = opts || {};
const money = function (v) { return '$' + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const fmtDate = function (d) { try { return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }); } catch (e) { return String(d || '').slice(0, 10); } };
const who = escapeHtml(recipient.label);
const name = escapeHtml(customerName || 'your account');
const total = items.reduce(function (s, it) { return s + Number(it.balance || 0); }, 0);
const oldest = items.reduce(function (m, it) { return Math.max(m, it.ageDays || 0); }, 0);
const th = function (t, right) { return '<th style="text-align:' + (right ? 'right' : 'left') + ';padding:6px 10px;border-bottom:1px solid #D9D4C7;font-size:12px;color:#615D53;font-weight:600;">' + t + '</th>'; };
const td = function (t, right, bold) { return '<td style="text-align:' + (right ? 'right' : 'left') + ';padding:6px 10px;border-bottom:1px solid #EEEBE3;font-size:13px;' + (bold ? 'font-weight:600;' : '') + '">' + t + '</td>'; };
const hasPo = items.some(function (it) { return it.account.po_number; });
const rows = items.map(function (it) {
const a = it.account;
const ref = escapeHtml(a.invoice_number || ('INV-' + (10000 + a.id)));
const job = a.customer_name && a.qbo_parent && customerKey(a.customer_name) !== customerKey(a.qbo_parent) ? '<div style="font-size:11px;color:#615D53;">' + escapeHtml(a.customer_name) + '</div>' : '';
const claim = a.claim_number && a.claim_number !== a.po_number ? '<div style="font-size:11px;color:#615D53;">Claim ' + escapeHtml(a.claim_number) + '</div>' : '';
const unit = a.unit_number ? '<div style="font-size:11px;color:#615D53;">Unit ' + escapeHtml(a.unit_number) + '</div>' : '';
return '<tr>' + td(ref + job + claim + unit) + (hasPo ? td(escapeHtml(a.po_number || '-')) : '') + td(escapeHtml(fmtDate(a.invoiced_at))) + td(String(it.ageDays) + ' days', true) + td(escapeHtml(money(it.balance)), true, true) + '</tr>';
}).join('');
const touchNo = Number(opts.touchNo || 1);
const n = items.length + ' open invoice' + (items.length === 1 ? '' : 's');
let opening, closing;
if (touchNo <= 1) {
opening = 'Below is the current account statement for ' + name + ': ' + n + ' totalling ' + escapeHtml(money(total)) + (oldest >= 30 ? ', the oldest ' + oldest + ' days past the invoice date' : '') + '.';
closing = 'If any of these have already been paid, please reply with the payment details and we will reconcile them. Otherwise, please let us know when we can expect payment.';
} else if (touchNo === 2) {
opening = 'Following up on the statement we sent previously for ' + name + '. The ' + n + ' below ' + (items.length === 1 ? 'remains' : 'remain') + ' open, totalling ' + escapeHtml(money(total)) + '.';
closing = 'Could you let us know where these stand on your end, or when payment is scheduled? If something is holding one up (a missing PO, W-9 or lien waiver), tell us and we will get it over right away.';
} else if (touchNo === 3) {
opening = 'This is our third statement for ' + name + '. The ' + n + ' below ' + (items.length === 1 ? 'is' : 'are') + ' still unpaid, totalling ' + escapeHtml(money(total)) + (oldest >= 30 ? ', with the oldest now ' + oldest + ' days past the invoice date' : '') + '.';
closing = 'We would appreciate a payment date by return email. If any invoice is in dispute or has been paid, please reply with the details so we can reconcile it today.';
} else {
opening = 'Despite several reminders, the ' + n + ' below for ' + name + ' ' + (items.length === 1 ? 'remains' : 'remain') + ' unpaid, totalling ' + escapeHtml(money(total)) + (oldest >= 30 ? ' (oldest ' + oldest + ' days)' : '') + '.';
closing = 'Please reply with a payment date or the reason payment is being held. If we do not hear back, this account will be escalated for further action.';
}
if (opts.reply && opts.reply.opening) {
opening = escapeHtml(opts.reply.opening) + ' The ' + n + ' below ' + (items.length === 1 ? 'remains' : 'remain') + ' open, totalling ' + escapeHtml(money(total)) + '.';
if (opts.reply.closing) closing = opts.reply.closing;
}
const creditNote = unappliedCreditSentence(opts.credit, total);
return '<div style="font-family:Arial,sans-serif;color:#171717;max-width:620px;">' +
'<p>Hello ' + who + ',</p>' +
'<p>' + opening + '</p>' +
'<table style="border-collapse:collapse;width:100%;margin:12px 0;">' +
'<tr>' + th('Invoice') + (hasPo ? th('PO #') : '') + th('Invoice date') + th('Age', true) + th('Balance due', true) + '</tr>' +
rows +
'<tr><td colspan="' + (hasPo ? 4 : 3) + '" style="padding:8px 10px;text-align:right;font-weight:600;">Total due</td><td style="padding:8px 10px;text-align:right;font-weight:700;">' + escapeHtml(money(total)) + '</td></tr>' +
'</table>' +
'<p>' + escapeHtml(closing) + '</p>' +
(creditNote ? '<p>' + escapeHtml(creditNote) + '</p>' : '') +
'<p style="margin-top:18px;margin-bottom:0;">Thank you,</p>' +
(sig ? sig.html : '<p style="margin-top:4px;">' + escapeHtml(settings.sender_name || 'Accounts Receivable') + '</p>') +
'</div>';
}

// ---- Per-user automation settings ------------------------------------------
// Each user owns one cadence_settings row (tenant_id, user_id). Turning
// automation on only covers accounts that user can already see: admins run
// tenant-wide, managers and employees are scoped to their office by the sweep.
// Mirrors the cadence the dashboard describes: touches on days 1/3/5/7/10/15/25,
// a demand letter at day 30 and a Notice of Intent to Lien at day 40.
// Per-invoice / per-account cadence profiles, picked from a select on the
// Invoice Queue or the Accounts tab. The profile sets how often the regular
// touch (statement or follow-up) repeats; 'paused' takes the invoice out of
// automation entirely. Null means the owner's team cadence (weekly).
const CADENCE_PROFILES = {
standard: { label: 'Standard (weekly)', days: 7 },
firm: { label: 'Firm (every 3 days)', days: 3 },
gentle: { label: 'Gentle (every 2 weeks)', days: 14 },
monthly: { label: 'Monthly', days: 30 },
custom: { label: 'Custom (every N days)', days: null },
paused: { label: 'Paused (no automated outreach)', days: 0 }
};
function cadenceProfileOf(account) { const k = String((account && account.cadence_profile) || '').toLowerCase(); return CADENCE_PROFILES[k] ? k : 'standard'; }
// 'custom' repeats every cadence_days days (1-365); without a usable number
// it behaves like Standard.
// The owner's own interval ("My cadence", My Account -> Follow-up cadence):
// what every account on their files uses unless the account picks its own.
function ownIntervalDays(settings) { const n = Math.round(Number(settings && settings.interval_days)); return isFinite(n) && n >= 1 && n <= 365 ? n : 7; }
function cadenceIntervalDays(account, settings) {
const raw = String((account && account.cadence_profile) || '').toLowerCase();
if (!CADENCE_PROFILES[raw]) return ownIntervalDays(settings);
if (raw === 'custom') { const n = Math.round(Number(account && account.cadence_days)); return isFinite(n) && n >= 1 && n <= 365 ? n : ownIntervalDays(settings); }
return CADENCE_PROFILES[raw].days || ownIntervalDays(settings);
}
const CADENCE_DEFAULTS = { enabled: false, require_review: true, max_per_week: 2, interval_days: 7, contact_days: [1, 3, 5, 7, 10, 15, 25], demand_letter_day: 30, noil_day: 40, quiet_start: '20:00', quiet_end: '08:00', time_zone: 'America/Chicago', sender_name: null, reply_to: null };
async function handleCadenceSettingsGet(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const row = await pgSelectOne(env, 'cadence_settings',
'tenant_id=' + pgEq(user.tenant_id) + '&user_id=' + pgEq(user.id) + '&select=*');
const settings = row || Object.assign({ tenant_id: user.tenant_id, user_id: user.id }, CADENCE_DEFAULTS);
const sig = buildSignature(settings, user, user.company_name, null);
return json({ ok: true, settings: settings, signature: sig.text, signatureHtml: sig.html, image: sig.image });
}

// ---- Per-user messaging identity (signature) --------------------------------
// Every user has their own: name, title, phone and reply-to live on their own
// cadence_settings row. The signature goes on every email sent from their
// account - manual sends from the dashboard and their automated cadence - so a
// customer always sees who wrote to them. Blank fields fall back to the user's
// own name and login email, so there is always a signature.
function buildSignature(settings, user, companyName, mailboxEmail) {
settings = settings || {}; user = user || {};
const clean = function (v, max) { return String(v || '').replace(/[\r\n]+/g, ' ').trim().slice(0, max || 120); };
const email = clean(user.email, 200);
// Never the mailbox's local part ("info", "gnelson") as a sign-off: with no
// name on file the email signs as the company's Accounts Receivable.
const name = clean(settings.sender_name) || clean(user.full_name) || 'Accounts Receivable';
const lines = [name];
const title = clean(settings.sender_title); if (title) lines.push(title);
const company = clean(companyName); if (company && company.toLowerCase() !== name.toLowerCase()) lines.push(company);
const contact = [];
const phone = clean(settings.sender_phone, 40); if (phone) contact.push(phone);
const replyEmail = clean(settings.reply_to, 200) || clean(mailboxEmail, 200) || email; if (replyEmail) contact.push(replyEmail);
if (contact.length) lines.push(contact.join('  |  '));
const textHtml = '<div style="margin:0;line-height:1.5;color:#171717;font-family:Arial,Helvetica,sans-serif;font-size:14px;">' +
'<strong>' + escapeHtml(lines[0]) + '</strong>' +
lines.slice(1).map(function (l) { return '<br><span style="color:#615D53;">' + escapeHtml(l) + '</span>'; }).join('') + '</div>';
// An uploaded signature (their real one, as an image) replaces the typed
// lines in the email; the lines stay as the plain-text form and the alt text.
const img = signatureImageOf(settings);
const html = img
? '<div style="margin:0;"><img src="' + img.url + '" alt="' + escapeHtml(lines.join(' | ')) + '" width="' + img.width + '"' + (img.height ? ' height="' + img.height + '"' : '') + ' style="display:block;border:0;max-width:100%;height:auto;"></div>'
: textHtml;
return { name: name, lines: lines, text: lines.join('\n'), html: html, textHtml: textHtml, image: img, email: replyEmail || '', phone: phone || '' };
}
// The uploaded signature image on a cadence_settings row: served publicly at
// /sig/<token>.png (mail clients fetch it without a session), stored under
// the documents bucket. Shown at most 520px wide so it sits like a normal
// signature; taller uploads keep their proportions.
const SIG_MAX_WIDTH = 520;
function signatureImageOf(settings) {
if (!settings || !settings.signature_token || !settings.signature_image_path) return null;
const w0 = Number(settings.signature_image_w || 0), h0 = Number(settings.signature_image_h || 0);
// Uploads are stored at 2x for sharp rendering, so they display at half size.
let width = w0 > 0 ? Math.round(w0 / 2) : SIG_MAX_WIDTH;
if (width > SIG_MAX_WIDTH) width = SIG_MAX_WIDTH;
if (width < 120) width = Math.min(SIG_MAX_WIDTH, Math.max(120, w0 || 120));
const height = (w0 > 0 && h0 > 0) ? Math.round(h0 * width / w0) : null;
return { url: SITE_URL + '/sig/' + settings.signature_token + '.png', width: width, height: height, path: settings.signature_image_path };
}
// POST /api/signature-image (multipart: file) stores the user's own signature
// image; DELETE removes it. The browser trims and flattens the picture before
// sending, so what arrives is a clean PNG.
const SIG_MAX_BYTES = 3 * 1024 * 1024;
async function handleSignatureImageUpload(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let form;
try { form = await request.formData(); } catch (e) { return json({ ok: false, error: 'Expected an image upload.' }, 400); }
const file = form.get('file');
if (!file || typeof file === 'string' || !file.arrayBuffer) return json({ ok: false, error: 'Choose an image of your signature.' }, 400);
const type = String(file.type || '').toLowerCase();
if (type !== 'image/png' && type !== 'image/jpeg') return json({ ok: false, error: 'Upload a PNG or JPEG image.' }, 400);
if (!(file.size > 0)) return json({ ok: false, error: 'That file appears to be empty.' }, 400);
if (file.size > SIG_MAX_BYTES) return json({ ok: false, error: 'Signature images must be 3 MB or smaller.' }, 413);
const w = parseInt(form.get('width'), 10) || 0, h = parseInt(form.get('height'), 10) || 0;
const bytes = await file.arrayBuffer();
const path = 'signatures/tenant_' + user.tenant_id + '/user_' + user.id + '_' + Date.now() + '.png';
const up = await storageUpload(env, path, bytes, 'image/png');
if (!up.ok) return json({ ok: false, error: up.error }, 502);
const existing = await pgSelectOne(env, 'cadence_settings', 'tenant_id=' + pgEq(user.tenant_id) + '&user_id=' + pgEq(user.id) + '&select=id,signature_image_path,signature_token');
const patch = { signature_image_path: path, signature_token: existing && existing.signature_token ? existing.signature_token : randomToken(), signature_image_w: w || null, signature_image_h: h || null };
if (existing) await pgUpdate(env, 'cadence_settings', 'id=' + pgEq(existing.id), patch);
else await pgInsert(env, 'cadence_settings', Object.assign({}, CADENCE_DEFAULTS, patch, { tenant_id: user.tenant_id, user_id: user.id }));
if (existing && existing.signature_image_path && existing.signature_image_path !== path) { try { await storageDelete(env, existing.signature_image_path); } catch (e) {} }
const row = await pgSelectOne(env, 'cadence_settings', 'tenant_id=' + pgEq(user.tenant_id) + '&user_id=' + pgEq(user.id) + '&select=*');
const sig = buildSignature(row, user, user.company_name, null);
return json({ ok: true, settings: row, signature: sig.text, signatureHtml: sig.html, image: sig.image });
}
async function handleSignatureImageDelete(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const existing = await pgSelectOne(env, 'cadence_settings', 'tenant_id=' + pgEq(user.tenant_id) + '&user_id=' + pgEq(user.id) + '&select=id,signature_image_path');
if (existing) {
await pgUpdate(env, 'cadence_settings', 'id=' + pgEq(existing.id), { signature_image_path: null, signature_image_w: null, signature_image_h: null });
if (existing.signature_image_path) { try { await storageDelete(env, existing.signature_image_path); } catch (e) {} }
}
const row = await pgSelectOne(env, 'cadence_settings', 'tenant_id=' + pgEq(user.tenant_id) + '&user_id=' + pgEq(user.id) + '&select=*');
const sig = buildSignature(row || Object.assign({ tenant_id: user.tenant_id, user_id: user.id }, CADENCE_DEFAULTS), user, user.company_name, null);
return json({ ok: true, settings: row, signature: sig.text, signatureHtml: sig.html, image: null });
}
// GET /sig/<token>.png - the image itself, for mail clients. The token is a
// 64-hex secret per user; nothing else about the account is exposed.
async function handleSignatureImageServe(request, env, token) {
if (!/^[0-9a-f]{32,128}$/.test(String(token || ''))) return new Response('Not found', { status: 404 });
const row = await pgSelectOne(env, 'cadence_settings', 'signature_token=' + pgEq(token) + '&select=signature_image_path');
if (!row || !row.signature_image_path) return new Response('Not found', { status: 404 });
const res = await fetch(env.SUPABASE_URL + '/storage/v1/object/' + DOC_BUCKET + '/' + row.signature_image_path, {
headers: { 'apikey': env.SUPABASE_SERVICE_KEY, 'Authorization': 'Bearer ' + env.SUPABASE_SERVICE_KEY } });
if (!res.ok) return new Response('Not found', { status: 404 });
const bytes = await res.arrayBuffer();
return new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', 'Content-Disposition': 'inline; filename="signature.png"' } });
}
// Plain text the user approved (an AI draft, a hand-written message, a merged
// template) rendered as real email HTML: one <p> per paragraph, <br> for a
// single line break. Mail clients strip or ignore white-space:pre-wrap and
// Exchange re-wraps the HTML source, so a pre-wrap block arrives with its
// paragraph breaks lost and stray breaks mid-sentence; explicit paragraphs
// survive every client. A draft that came back as one block with no blank
// lines is broken into paragraphs: greeting, body in two- or three-sentence
// paragraphs, closing.
const EMAIL_P_STYLE = 'margin:0 0 14px;line-height:1.55;';
function emailParagraphs(text) {
let t = String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').trim();
if (!t) return [];
let paras = t.split(/\n{2,}/);
const hasBlankLines = paras.length > 1;
if (!hasBlankLines) {
// No blank lines at all: every line break is a paragraph break, and any
// paragraph still too long is split at sentence boundaries.
paras = t.split('\n').map(function (p) { return p.trim(); }).filter(Boolean);
}
const out = [];
paras.forEach(function (p) {
if (hasBlankLines) { out.push(p); return; }
const words = p.split(/\s+/).length;
if (words <= 45) { out.push(p); return; }
// Greeting at the start ("Hello Dana," / "Dear Accounts Payable Team,") and
// closing at the end ("Thank you,") stand alone; the rest is grouped by
// sentence, three to a paragraph.
let rest = p;
const g = /^((?:hello|hi|hey|dear|good (?:morning|afternoon|evening)|to the)[^.!?\n]{0,60}?[,:])\s+/i.exec(rest);
if (g) { out.push(g[1]); rest = rest.slice(g[0].length); }
let closing = '';
const c = /\s*((?:thank you|thanks|many thanks|sincerely|best regards|kind regards|warm regards|regards|respectfully|best)(?: (?:again|in advance))?[,.]?)$/i.exec(rest);
if (c) { closing = c[1]; rest = rest.slice(0, rest.length - c[0].length); }
// A sentence ends at . ! or ? followed by a space and a capital (so
// "$15,897.00" and "e.g. this" stay whole).
const sentences = rest.split(/(?<=[.!?]["')\]]*)\s+(?=[A-Z"'(])/);
let group = [];
sentences.map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (s) {
group.push(s);
const len = group.join(' ').split(/\s+/).length;
if (group.length >= 3 || len > 60) { out.push(group.join(' ')); group = []; }
});
if (group.length) out.push(group.join(' '));
if (closing) out.push(closing);
});
return out;
}
function emailTextToHtml(text) {
return emailParagraphs(text).map(function (p) {
return '<p style="' + EMAIL_P_STYLE + '">' + escapeHtml(p).replace(/\n/g, '<br>') + '</p>';
}).join('');
}
// The body a user approved, plus their signature (once - a body that already
// carries it is left alone).
function bodyWithSignature(text, sig) {
const flat = function (v) { return String(v || '').replace(/\s+/g, ' ').trim().toLowerCase(); };
let already = flat(text).indexOf(flat(sig.text)) !== -1;
// With an uploaded signature image, the typed lines at the end of the body
// (name, title, company, phone | email) come out so the image signs instead
// of a text signature followed by a picture of the same thing.
if (already && sig.image) {
const want = {}; (sig.lines || []).forEach(function (l) { want[flat(l)] = 1; });
const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
let end = lines.length;
while (end > 0 && (!lines[end - 1].trim() || want[flat(lines[end - 1])])) end--;
if (end < lines.length) { text = lines.slice(0, end).join('\n'); already = flat(text).indexOf(flat(sig.text)) !== -1; }
}
return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#171717;max-width:600px;">' +
emailTextToHtml(text) + (already ? '' : sig.html) + '</div>';
}
async function senderSettingsFor(env, user) {
try { return await pgSelectOne(env, 'cadence_settings', 'tenant_id=' + pgEq(user.tenant_id) + '&user_id=' + pgEq(user.id) + '&select=*'); }
catch (e) { return null; }
}
// Every teammate's cadence side by side, with the part of the company each
// one covers, so the team can compare and learn from each other. Read-only
// here; edits go through POST /api/cadence-settings (own row, or any row for
// an admin).
async function handleCadenceSettingsTeam(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (!claimsOpsOn(user)) return json({ ok: false, error: 'Team cadences are not enabled for this company.' }, 403);
let users = await pgSelect(env, 'users', 'tenant_id=' + pgEq(user.tenant_id) + '&status=in.(active,pending)&select=id,email,full_name,role,office,offices,departments,customer_scope&order=id.asc') || [];
// Same visibility as the Team tab: admins see the whole company; a manager
// or employee sees the teammates who work their city (and the company-wide
// people), never another city's team.
if (user.role !== 'admin') {
users = users.filter(function (u) { return String(u.id) === String(user.id) || u.role === 'admin' || officesOverlap(user, u); });
}
const rows = await pgSelect(env, 'cadence_settings', 'tenant_id=' + pgEq(user.tenant_id) + '&select=*') || [];
const byUser = {}; rows.forEach(function (r) { byUser[String(r.user_id)] = r; });
const offices = resolveOffices(user.tenant_offices);
const departments = resolveDepartments(user.tenant_departments);
const team = users.map(function (u) {
const r = byUser[String(u.id)] || Object.assign({}, CADENCE_DEFAULTS);
const depts = userDepartments(u);
return {
userId: u.id, name: u.full_name || u.email, email: u.email, role: u.role,
office: u.role === 'admin' ? null : (u.office || null), offices: u.role === 'admin' ? null : userOffices(u), officeLabel: (u.role === 'admin' || !userOffices(u)) ? 'All cities' : userOffices(u).map(function (k) { return offices[k] || k; }).join(', '),
departments: u.role === 'admin' ? null : depts, departmentLabels: (u.role === 'admin' || !depts) ? ['All businesses'] : depts.map(function (k) { return departments[k] || k; }),
customerScope: u.role === 'admin' ? null : (u.customer_scope || null),
enabled: !!r.enabled, requireReview: r.require_review !== false, maxPerWeek: r.max_per_week, intervalDays: ownIntervalDays(r), contactDays: r.contact_days || [], demandLetterDay: r.demand_letter_day || null, noilDay: r.noil_day || null,
quietStart: r.quiet_start, quietEnd: r.quiet_end, timeZone: r.time_zone, configured: !!byUser[String(u.id)],
canEdit: user.role === 'admin' || String(u.id) === String(user.id), isSelf: String(u.id) === String(user.id)
};
});
return json({ ok: true, team: team });
}
async function handleCadenceSettingsSave(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const patch = {};
if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
if (typeof body.requireReview === 'boolean') patch.require_review = body.requireReview;
if (body.maxPerWeek !== undefined) {
const n = parseInt(body.maxPerWeek, 10);
if (!isNaN(n) && n >= 1 && n <= 7) patch.max_per_week = n;
}
// My cadence: how often this teammate's automated follow-ups repeat on every
// account that has no cadence of its own (1-365 days).
if (body.intervalDays !== undefined) {
const n = parseInt(body.intervalDays, 10);
if (!isNaN(n) && n >= 1 && n <= 365) patch.interval_days = n;
}
// Schedule and guardrails, validated so the sweep never reads a bad row.
const dayNum = function (v, max) { const n = parseInt(v, 10); return (!isNaN(n) && n >= 1 && n <= (max || 365)) ? n : null; };
if (Array.isArray(body.contactDays)) {
const days = body.contactDays.map(function (d) { return dayNum(d, 365); }).filter(function (d) { return d !== null; });
patch.contact_days = Array.from(new Set(days)).sort(function (a, b) { return a - b; }).slice(0, 20);
}
if (body.demandLetterDay !== undefined) patch.demand_letter_day = body.demandLetterDay === null || body.demandLetterDay === '' ? null : dayNum(body.demandLetterDay, 365);
if (body.noilDay !== undefined) patch.noil_day = body.noilDay === null || body.noilDay === '' ? null : dayNum(body.noilDay, 365);
const hhmm = function (v) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : null; };
if (body.quietStart !== undefined) patch.quiet_start = hhmm(body.quietStart);
if (body.quietEnd !== undefined) patch.quiet_end = hhmm(body.quietEnd);
if (body.timeZone !== undefined) {
const tz = String(body.timeZone || '').slice(0, 64);
let okTz = false; try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); okTz = !!tz; } catch (e) { okTz = false; }
if (okTz) patch.time_zone = tz;
}
if (body.senderName !== undefined) patch.sender_name = String(body.senderName || '').replace(/[\r\n]/g, ' ').trim().slice(0, 120) || null;
if (body.senderTitle !== undefined) patch.sender_title = String(body.senderTitle || '').replace(/[\r\n]/g, ' ').trim().slice(0, 120) || null;
if (body.senderPhone !== undefined) patch.sender_phone = String(body.senderPhone || '').replace(/[\r\n]/g, ' ').replace(/[^0-9+()\-.\sxX#]/g, '').trim().slice(0, 40) || null;
if (body.replyTo !== undefined) {
const rt = String(body.replyTo || '').trim().toLowerCase();
patch.reply_to = rt && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rt) ? rt : null;
}
// Anyone may switch their own cadence on or off - it only ever runs on the
// invoices they cover (their IES files and customer access). The review
// setting (drafts wait for approval) stays with the admin.
if (user.role !== 'admin' && patch.require_review !== undefined) {
return json({ ok: false, error: 'Only an admin can change the review setting.' }, 403);
}
// Whose cadence: a user edits their own; an admin may edit any teammate's.
// Everyone can see every cadence (GET /api/cadence-settings/team) but only
// change the ones for the accounts they oversee - which is their own row.
let targetUserId = user.id;
if (body.userId !== undefined && String(body.userId) !== String(user.id)) {
if (!claimsOpsOn(user)) return json({ ok: false, error: 'Editing a teammate\'s cadence is not enabled for this company.' }, 403);
if (user.role !== 'admin') return json({ ok: false, error: 'You can only change your own cadence. Ask an admin to change a teammate\'s.' }, 403);
const target = await pgSelectOne(env, 'users', 'id=' + pgEq(parseInt(body.userId, 10) || 0) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=id');
if (!target) return json({ ok: false, error: 'Teammate not found' }, 404);
targetUserId = target.id;
}
// Demand letters and NOILs are a manager's step: an employee's own cadence
// never schedules them, whatever the request says.
if (String(targetUserId) === String(user.id) && user.role === 'employee') { patch.noil_day = null; patch.demand_letter_day = null; }
const existing = await pgSelectOne(env, 'cadence_settings',
'tenant_id=' + pgEq(user.tenant_id) + '&user_id=' + pgEq(targetUserId) + '&select=id');
const write = async function (p) {
if (existing) await pgUpdate(env, 'cadence_settings', 'id=' + pgEq(existing.id), p);
else await pgInsert(env, 'cadence_settings', Object.assign({}, CADENCE_DEFAULTS, p, { tenant_id: user.tenant_id, user_id: targetUserId }));
};
let warning = null;
try { await write(patch); }
catch (e) {
// Title and phone need two columns on cadence_settings. Until they exist the
// rest of the identity still saves, and the person is told what did not.
if (!/sender_title|sender_phone/.test(String(e && e.message))) throw e;
const rest = Object.assign({}, patch); delete rest.sender_title; delete rest.sender_phone;
await write(rest);
warning = 'Saved your name and reply-to address. Title and phone could not be saved yet - the database needs a quick update (sender_title, sender_phone columns).';
}
const row = await pgSelectOne(env, 'cadence_settings',
'tenant_id=' + pgEq(user.tenant_id) + '&user_id=' + pgEq(user.id) + '&select=*');
return json({ ok: true, settings: row, warning: warning, signature: buildSignature(row, user, user.company_name, null).text });
}

async function runCadenceSweep(env) {
const now = new Date();
const settingsRows = await pgSelect(env, 'cadence_settings', 'select=*&enabled=is.true&order=id.asc') || [];
// Owners of every enabled row, so each run can tell which accounts another
// teammate's cadence already covers.
const owners = {};
for (const r of settingsRows) {
if (!r.user_id) continue;
try { const o = await pgSelectOne(env, 'users', 'id=' + pgEq(r.user_id) + '&select=id,role,office,offices,departments,customer_scope'); if (o) owners[String(r.id)] = o; } catch (e) {}
}
const peers = { rows: settingsRows, owners: owners };
const results = [];
for (const settings of settingsRows) {
try { results.push(await runCadenceForTenant(env, settings, now, peers)); }
catch (e) { results.push({ tenantId: settings.tenant_id, error: String(e) }); }
}
return results;
}


/* ---------------------------------------------------------------------------
   CRM note and document sync
   Notes and files flow both ways. Anything the CRM pushes in shows up in the
   A/R Spreadsheet 'Recent Update' column; anything created here is queued in
   integration_outbox for the connector to pull and write back to the CRM.
   External ids make both directions idempotent, so replays cannot duplicate.
   --------------------------------------------------------------------------- */
async function enqueueOutbox(env, tenantId, accountId, entityType, entityId, payload) {
try {
await pgInsert(env, 'integration_outbox', {
tenant_id: tenantId, account_id: accountId || null,
entity_type: entityType, entity_id: entityId || null,
payload: payload || {}
});
} catch (e) { /* never block the user's action on queueing */ }
}

function noteToJson(row) {
return {
id: row.id,
accountId: row.account_id,
text: row.body,
author: row.author_name || null,
source: row.source,
url: row.external_url || null,
ts: row.occurred_at
};
}

// Called by the integration sync for each account in the payload.
async function ingestCrmNotes(env, tenantId, accountId, notes) {
let added = 0;
for (const raw of (notes || [])) {
if (!raw || !raw.body) continue;
const externalId = raw.externalId ? String(raw.externalId).slice(0, 120) : null;
if (externalId) {
const existing = await pgSelectOne(env, 'account_notes',
'tenant_id=' + pgEq(tenantId) + '&external_id=' + pgEq(externalId) + '&select=id');
if (existing) continue;
}
await pgInsert(env, 'account_notes', {
tenant_id: tenantId, account_id: accountId,
body: String(raw.body).slice(0, 4000),
author_name: raw.author ? String(raw.author).slice(0, 120) : null,
source: 'crm',
external_id: externalId,
external_url: raw.url ? String(raw.url).slice(0, 500) : null,
occurred_at: raw.occurredAt ? String(raw.occurredAt) : new Date().toISOString()
});
added++;
}
return added;
}

// CRM-hosted files are referenced by URL rather than copied into our bucket.
async function ingestCrmDocuments(env, tenantId, accountId, docs) {
let added = 0;
for (const raw of (docs || [])) {
if (!raw || !raw.name) continue;
const externalId = raw.externalId ? String(raw.externalId).slice(0, 120) : null;
if (externalId) {
const existing = await pgSelectOne(env, 'documents',
'tenant_id=' + pgEq(tenantId) + '&external_id=' + pgEq(externalId) + '&select=id');
if (existing) continue;
}
let kind = raw.kind ? String(raw.kind) : 'Other';
if (DOC_KINDS.indexOf(kind) === -1) kind = 'Other';
await pgInsert(env, 'documents', {
tenant_id: tenantId, account_id: accountId,
storage_path: null,
file_name: safeFileName(raw.name),
doc_kind: kind,
doc_label: raw.label ? String(raw.label).slice(0, 120) : null,
content_type: raw.contentType || null,
size_bytes: raw.size ? Number(raw.size) : null,
source: 'crm',
external_id: externalId,
external_url: raw.url ? String(raw.url).slice(0, 500) : null
});
added++;
}
return added;
}

async function handleAccountNotesList(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const url = new URL(request.url);
const accountId = url.searchParams.get('accountId');
// ?all=1: every account's recent notes in one answer (the dashboard used to
// ask once per invoice on every refresh). Office-scoped like /api/accounts.
if (!accountId && url.searchParams.get('all')) {
// Notes first: a company with none (or few) must not pay for a scan of
// every account id - that read alone was 3 seconds on a 47k-invoice tenant.
// Read by id ranges in parallel lanes, never by OFFSET: at 17k+ notes the
// offset pages were the slowest reads on the database.
// Last 90 days only: this answer feeds every open dashboard on every
// refresh, and the table grows by thousands of rows a day. Older notes
// still show on demand - Account History reads its account in full.
const since = new Date(Date.now() - 90 * 86400000).toISOString();
const rows = await pgSelectAllById(env, 'account_notes', 'tenant_id=' + pgEq(user.tenant_id) + '&occurred_at=gte.' + encodeURIComponent(since) + '&select=*');
rows.sort(function (a, b) { return String(b.occurred_at || '').localeCompare(String(a.occurred_at || '')) || (Number(b.id) - Number(a.id)); });
if (!rows || !rows.length) return json({ ok: true, notesByAccount: {} });
let allowed = null;
if (user.role !== 'admin') {
// Only the accounts that actually carry notes are checked against the
// user's city/business access, in chunks the URL can hold.
const ids = Object.keys(rows.reduce(function (m, n) { m[String(n.account_id)] = 1; return m; }, {}));
allowed = {};
for (let i = 0; i < ids.length; i += 200) {
const part = await pgSelectAll(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + accountScopeQuery(user) + '&id=in.(' + ids.slice(i, i + 200).join(',') + ')&select=id&order=id.asc');
(part || []).forEach(function (a) { allowed[String(a.id)] = true; });
}
}
const byAccount = {}; const perAccount = 50;
rows.forEach(function (n) {
const k = String(n.account_id);
if (allowed && !allowed[k]) return;
const list = byAccount[k] || (byAccount[k] = []);
if (list.length < perAccount) list.push(noteToJson(n));
});
return json({ ok: true, notesByAccount: byAccount });
}
if (!accountId) return json({ ok: false, error: 'accountId is required' }, 400);
const account = await accountForUser(env, user, accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
const rows = await pgSelect(env, 'account_notes',
'account_id=' + pgEq(account.id) + '&select=*&order=occurred_at.desc&limit=50');
return json({ ok: true, notes: (rows || []).map(noteToJson) });
}

// ---- Account note ------------------------------------------------------
// One free-text note per account (the customer, or customer + IES file on a
// Revolve-style company), separate from the per-invoice Notes. It lives in
// customer_notes and is shown on the Account panel, the Accounts list, the
// invoice drawers and Account History. Anyone who can see the account can
// read and edit it; every edit is logged to Employees Activity.
function customerNoteToJson(n) {
return { customerKey: n.customer_key, office: n.office || '', customerName: n.customer_name || '', accountId: n.account_id || null, body: n.body || '', updatedBy: n.updated_by_name || null, updatedAt: n.updated_at || null };
}
async function handleCustomerNotesList(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let rows = [];
try { rows = await pgSelectAll(env, 'customer_notes', 'tenant_id=' + pgEq(user.tenant_id) + '&select=*&order=updated_at.desc') || []; }
catch (e) { return json({ ok: true, notes: [] }); }
rows = rows.filter(function (n) { return String(n.body || '').trim(); });
if (user.role !== 'admin' && user.role !== 'manager' && rows.length) {
// Employees see the notes of the accounts they can see: the note's anchor
// invoice is checked against the same access rules as /api/accounts.
const ids = rows.map(function (n) { return n.account_id; }).filter(Boolean);
const allowed = {};
for (let i = 0; i < ids.length; i += 200) {
const part = await pgSelectAll(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + accountScopeQuery(user) + '&id=in.(' + ids.slice(i, i + 200).join(',') + ')&select=id&order=id.asc');
(part || []).forEach(function (a) { allowed[String(a.id)] = true; });
}
rows = rows.filter(function (n) { return n.account_id && allowed[String(n.account_id)]; });
}
return json({ ok: true, notes: rows.map(customerNoteToJson) });
}
async function handleCustomerNoteSave(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
// The anchor invoice proves the user can see this account and ties the note
// to the Employees Activity row.
const account = await accountForUser(env, user, body.accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
const customerName = String(body.customerName || account.customer_name || '').trim().slice(0, 300);
const key = customerKey(customerName);
if (!key) return json({ ok: false, error: 'Customer name is required' }, 400);
const office = String(body.office || '').trim().slice(0, 80);
if (office && office !== String(account.office || '')) return json({ ok: false, error: 'That invoice is not on this account' }, 400);
const text = String(body.body || '').replace(/\r\n/g, '\n').trim().slice(0, 4000);
const who = String(user.full_name || user.email || 'Team member').slice(0, 160);
const now = new Date().toISOString();
const row = { tenant_id: user.tenant_id, customer_key: key, office: office, customer_name: customerName, account_id: account.id, body: text, updated_by: user.id || null, updated_by_name: who, updated_at: now };
try { await pgUpsert(env, 'customer_notes', row, 'tenant_id,customer_key,office'); }
catch (e) { return json({ ok: false, error: 'Could not save the account note.' }, 500); }
const summary = text ? ('Account note for ' + customerName + ': ' + text) : ('Account note for ' + customerName + ' cleared.');
await logUserActivity(env, user, Object.assign({}, account, { customer_name: customerName }), 'note', summary);
return json({ ok: true, note: customerNoteToJson(row) });
}

async function handleAccountNoteCreate(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const account = await accountForUser(env, user, body.accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
const text = String(body.body || '').trim();
if (!text) return json({ ok: false, error: 'Note cannot be empty.' }, 400);
const row = await pgInsert(env, 'account_notes', {
tenant_id: user.tenant_id, account_id: account.id,
body: text.slice(0, 4000),
author_name: user.full_name || user.email,
source: 'dashboard',
occurred_at: new Date().toISOString()
});
await enqueueOutbox(env, user.tenant_id, account.id, 'note', row && row.id, {
body: text.slice(0, 4000),
author: user.full_name || user.email,
occurredAt: new Date().toISOString(),
externalAccountId: account.external_id || null
});
// The dashboard tags each note with what kind of action it records
// ('escalation', 'site', 'update', ...). Sends, payments and uploads are
// logged by their own handlers, so the dashboard passes 'skip' for those.
const kind = String(body.activity || 'note');
if (kind !== 'skip') {
await logUserActivity(env, user, account, kind, text.slice(0, 600));
}
await touchAccount(env, account.id);
return json({ ok: true, note: noteToJson(row) });
}

// The CRM connector polls this with its integration key and acknowledges what
// it wrote back, so delivery survives connector downtime.
async function integrationFromKey(request, env) {
const authHeader = request.headers.get('Authorization') || '';
const match = authHeader.match(/^Bearer\s+(.+)$/i);
if (!match) return null;
return await pgSelectOne(env, 'integrations',
'api_key=' + pgEq(match[1].trim()) + '&status=' + pgEq('connected') + '&select=id,tenant_id');
}
// Integration keys get the same billing rule as people: a company that has
// not paid, or whose payment lapsed past its grace window, is served nothing
// (no CRM sync in, no outbox out) until a payment goes through. Returns the
// 402 response to send, or null when the company is in good standing.
async function integrationBillingHold(env, tenantId) {
let tenant = null;
try { tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(tenantId) + '&select=id,slug,status,access_until'); } catch (e) {}
if (!tenant) return null;
if (tenantLockState(tenant, Date.now()) !== 'locked') return null;
return json({ ok: false, locked: true, code: tenantNeverPaid(tenant) ? 'payment_required' : 'billing_hold',
error: tenantNeverPaid(tenant)
? 'This company\'s clAIms account is not active yet. Its admin needs to finish payment before the integration can sync.'
: 'Access on hold due to no payment. The company admin needs to add or edit the payment method before the integration can sync.' }, 402);
}

async function handleOutboxPull(request, env) {
const integration = await integrationFromKey(request, env);
if (!integration) return json({ ok: false, error: 'Invalid or inactive integration key' }, 401);
const outboxHold = await integrationBillingHold(env, integration.tenant_id);
if (outboxHold) return outboxHold;
const url = new URL(request.url);
const limit = Math.min(parseInt(url.searchParams.get('limit'), 10) || 50, 200);
const rows = await pgSelect(env, 'integration_outbox',
'tenant_id=' + pgEq(integration.tenant_id) + '&status=' + pgEq('pending') +
'&select=*&order=created_at.asc&limit=' + limit) || [];
const items = [];
for (const row of rows) {
let externalAccountId = null;
if (row.account_id) {
const acct = await pgSelectOne(env, 'accounts', 'id=' + pgEq(row.account_id) + '&select=external_id');
externalAccountId = acct ? acct.external_id : null;
}
items.push({
id: row.id,
entityType: row.entity_type,
entityId: row.entity_id,
accountId: row.account_id,
externalAccountId: externalAccountId,
payload: row.payload,
createdAt: row.created_at
});
}
return json({ ok: true, items: items });
}

async function handleOutboxAck(request, env) {
const integration = await integrationFromKey(request, env);
if (!integration) return json({ ok: false, error: 'Invalid or inactive integration key' }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const ids = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
if (!ids.length) return json({ ok: false, error: 'No ids supplied' }, 400);
const failed = !!body.failed;
let updated = 0;
for (const id of ids) {
const row = await pgSelectOne(env, 'integration_outbox',
'id=' + pgEq(id) + '&tenant_id=' + pgEq(integration.tenant_id) + '&select=id,attempts');
if (!row) continue;
await pgUpdate(env, 'integration_outbox', 'id=' + pgEq(row.id), failed ? {
status: 'pending',
attempts: (row.attempts || 0) + 1,
last_error: body.error ? String(body.error).slice(0, 500) : 'Connector reported failure'
} : {
status: 'delivered',
attempts: (row.attempts || 0) + 1,
delivered_at: new Date().toISOString(),
last_error: null
});
updated++;
}
return json({ ok: true, updated: updated });
}


/* ---------------------------------------------------------------------------
   Outbound customer email
   A company's mail can only carry their own from-address once they have
   verified their domain (Resend requires it: unverified senders are rejected
   or fail SPF/DKIM and land in spam). Until then we send from operations with
   their name in the display, and always set reply-to to the actual user so the
   customer's reply reaches that person rather than us.
   --------------------------------------------------------------------------- */
function emailDomainOf(address) {
const s = String(address || '');
const at = s.lastIndexOf('@');
return at === -1 ? '' : s.slice(at + 1).trim().toLowerCase();
}

function quoteDisplayName(name) {
return String(name || '').replace(/["\\]/g, '').replace(/[\r\n]/g, ' ').trim();
}

// Returns the From header to use plus whether it is genuinely the user's own address.
async function resolveSender(env, user) {
const userEmail = String(user.email || '').trim();
const display = quoteDisplayName(user.full_name || userEmail.split('@')[0]);
const company = quoteDisplayName(user.company_name || '');
const label = company ? (display + ' (' + company + ')') : display;
const fallback = { from: '"' + label + '" <' + OPERATIONS_FROM_EMAIL.replace(/^.*</, '').replace(/>$/, '') + '>', replyTo: userEmail, ownDomain: false };
const domain = emailDomainOf(userEmail);
if (!domain) return fallback;
const row = await pgSelectOne(env, 'sending_domains',
'tenant_id=' + pgEq(user.tenant_id) + '&status=' + pgEq('verified') + '&select=domain');
if (!row || !row.domain) return fallback;
const verified = String(row.domain).trim().toLowerCase();
// Allow the exact domain or a subdomain of it.
const matches = (domain === verified) || domain.endsWith('.' + verified);
if (!matches) return fallback;
return { from: '"' + label + '" <' + userEmail + '>', replyTo: userEmail, ownDomain: true };
}

// How this user's outbound mail leaves today, for the dashboard banner and
// the send dialog: through their own connected mailbox, from their address on
// a verified company domain, or from the clAIms address with their name.
async function senderStatusFor(env, user) {
  let mailbox = null;
  try { mailbox = await pgSelectOne(env, 'user_mailboxes', 'user_id=' + pgEq(user.id) + '&select=email,status,provider'); } catch (e) { mailbox = null; }
  const connected = !!(mailbox && mailbox.status === 'connected');
  let own = connected;
  if (!own) { try { own = (await resolveSender(env, user)).ownDomain; } catch (e) { own = false; } }
  return {
    mode: connected ? 'mailbox' : (own ? 'domain' : 'platform'),
    ownAddress: own,
    mailboxEmail: mailbox ? mailbox.email : null,
    mailboxStatus: mailbox ? mailbox.status : null,
    required: requiresOwnSender(user),
    available: { google: providerConfigured(env, 'google'), microsoft: providerConfigured(env, 'microsoft') }
  };
}
const CONNECT_EMAIL_MSG = 'Your company sends every email from its own people. Connect your email under My Account \u2192 Email (one click with Google or Outlook) and this will go out from your address.';

async function handleInvoiceSend(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const account = await accountForUser(env, user, body.accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
const full = await pgSelectOne(env, 'accounts', 'id=' + pgEq(account.id) + '&select=*');
if (!full) return json({ ok: false, error: 'Account not found' }, 404);
if (isDoNotContact(full)) return json({ ok: false, code: 'do_not_contact', error: dncErrorFor(user) }, 409);
// An escalated account is out of the cadence and in a manager's hands: only a
// manager or admin sends to it manually.
if (full.escalated && user.role !== 'admin' && user.role !== 'manager') {
return json({ ok: false, code: 'escalated', error: 'This account is escalated to a manager. Ask them before sending anything further.' }, 409);
}

// "To" is editable in the send dialog: one or several addresses (comma or
// semicolon separated). The first is the primary recipient for the log and
// status; the rest are added as further recipients.
const toList = parseCcList(body.to !== undefined && String(body.to).trim() ? body.to : (full.contact_email || ''), '');
const to = toList[0] || '';
if (!to || to.indexOf('@') === -1) {
return json({ ok: false, error: body.to !== undefined ? 'Enter at least one valid email address in To.' : 'No contact email on this account. Add one before sending.' }, 400);
}
// Optional manual CC, entered by the user in the send dialog.
const ccList = parseCcList(body.cc, to).filter(function (a) { return toList.map(function (t) { return t.toLowerCase(); }).indexOf(a.toLowerCase()) === -1; });
const text = String(body.body || '').trim();
if (!text) return json({ ok: false, error: 'The message is empty.' }, 400);
const subject = String(body.subject || ('Outstanding invoice - ' + (full.customer_name || ''))).slice(0, 200);
const draftType = String(body.draftType || 'followup').slice(0, 40);
// Demand letters and NOILs are a manager's call: employees draft follow-ups
// and escalate instead.
if ((draftType === 'demand' || draftType === 'noil') && user.role === 'employee') return json({ ok: false, error: (draftType === 'noil' ? 'NOILs' : 'Demand letters') + ' are sent by a manager or admin. Escalate the invoice instead.' }, 403);

// The sender's own messaging identity: their display name on the From line and
// their signature under the message, on every email sent from their account.
const idSettings = await senderSettingsFor(env, user) || {};
const idUser = Object.assign({}, user, { full_name: idSettings.sender_name || user.full_name });
const sender = await resolveSender(env, idUser);
if (idSettings.reply_to) sender.replyTo = idSettings.reply_to;
const mailbox = await mailboxForUser(env, user);
const sig = buildSignature(idSettings, user, user.company_name, mailbox && mailbox.email);
const html = bodyWithSignature(text, sig);
// Every email about this invoice goes on one thread.
const threadRow = await threadLoad(env, user.tenant_id, threadKeyInvoice(account.id));
const joined = threadJoin(threadRow, mailbox, subject);
const subjectUsed = joined.subject;

let result = null;
let sentVia = 'platform';
const attach = await loadSendAttachments(env, user, account.id, body.documentIds);
// The invoice itself, as IES renders it, rides along with every manual
// send about an invoice unless the sender unticks it in the drawer.
if (body.attachInvoicePdf !== false && full.integration_id && full.external_id) {
try {
const existing = attach.attachments.reduce(function (n, a) { return n + Math.floor(String(a.base64 || '').length * 3 / 4); }, 0);
const pdfs = await qboInvoicePdfAttachments(env, [full], 1, existing);
pdfs.forEach(function (a) { attach.attachments.push(a); });
} catch (e) {}
}
// Own-sender companies never send from the clAIms address, not even with the
// user's name on it: the user connects their mailbox first.
if (!mailbox && !sender.ownDomain && requiresOwnSender(user)) {
return json({ ok: false, code: 'connect_email', error: CONNECT_EMAIL_MSG, accountUrl: '/account' }, 409);
}
if (mailbox) {
// Goes out through the user's own mailbox: genuinely from them, and a copy
// lands in their Sent folder.
result = await sendViaMailbox(env, mailbox, {
to: toList, cc: ccList, subject: subjectUsed, html: html, fromName: quoteDisplayName(sig.name || user.full_name || mailbox.email), attachments: attach.attachments, thread: joined.thread
});
if (result && result.ok) { sentVia = 'mailbox'; }
else {
// Do not silently fall back when the connection has lapsed.
if (result && result.needsReconnect) {
return json({ ok: false, error: 'Your connected email needs to be reconnected in Account settings.', needsReconnect: true }, 400);
}
// The user expects this to leave from their own address. Surfacing the
// failure beats silently sending from a clAIms address instead.
console.log('MAILBOX_SEND_REFUSED detail=' + String((result && result.error) || 'unknown').slice(0, 300));
return json({ ok: false, error: (result && result.error) || 'Your connected email refused this message. Nothing was sent.' }, 502);
}
}
if (!result) {
try {
result = await sendEmail(env, {
to: toList, cc: ccList, subject: subjectUsed, html: html,
kind: 'manual_' + draftType,
tenantId: user.tenant_id, userId: user.id,
from: sender.from, replyTo: sender.replyTo, attachments: attach.attachments, thread: joined.thread
});
} catch (e) { result = { ok: false, error: String(e) }; }
}

const okSent = !!(result && result.ok);
if (okSent) await threadRecord(env, user.tenant_id, threadKeyInvoice(account.id), mailbox, result, subjectUsed, threadRow);
await pgInsert(env, 'invoice_comms', {
tenant_id: user.tenant_id, account_id: account.id, cadence_day: null,
kind: 'manual_' + draftType, recipient_role: body.recipient || null, recipient_email: to,
subject: subjectUsed, status: okSent ? 'sent' : 'failed',
body: String(html || '').slice(0, COMMS_BODY_LIMIT),
error: okSent ? null : String((result && result.error) || 'Send failed'),
attachments: attachmentManifest(attach.attachments)
});

if (!okSent) {
return json({ ok: false, error: (result && result.error) || 'The email could not be sent.' }, 502);
}

const now = new Date();
await pgUpdate(env, 'accounts', 'id=' + pgEq(account.id), {
follow_up_count: (parseInt(full.follow_up_count, 10) || 0) + 1,
last_contact: clientDay(body.localDate, now),
responded: full.responded && full.responded !== 'none' ? full.responded : 'sent',
last_follow_up_at: now.toISOString(),
last_follow_up_by: String(user.full_name || user.email || '').slice(0, 160),
last_follow_up_kind: draftType,
updated_at: now.toISOString()
});
await pgInsert(env, 'account_notes', { occurred_at: new Date().toISOString(),
tenant_id: user.tenant_id, account_id: account.id,
body: (draftType === 'noil' ? 'NOIL' : draftType === 'demand' ? 'Demand letter' : 'Follow-up') +
' sent to ' + to + ' by ' + (user.full_name || user.email) + '.',
author_name: user.full_name || user.email, source: 'dashboard'
}).catch(function () {});
await logUserActivity(env, user, full,
draftType === 'noil' ? 'noil' : (draftType === 'demand' ? 'demand' : 'followup'),
(draftType === 'noil' ? 'NOIL' : draftType === 'demand' ? 'Demand letter' : 'Follow-up') + ' sent to ' + to +
(body.recipient ? ' (' + String(body.recipient) + ')' : '') + ' - "' + subjectUsed + '"' + (sentVia === 'mailbox' ? ' from their own mailbox' : '') + (joined.joined ? ' (reply on the existing thread)' : ''));

const usedMailbox = sentVia === 'mailbox';
return json({ ok: true, via: sentVia, subject: subjectUsed, threaded: joined.joined,
sentFrom: usedMailbox ? (mailbox && mailbox.email) : sender.from,
ownAddress: usedMailbox || sender.ownDomain,
replyTo: usedMailbox ? (mailbox && mailbox.email) : sender.replyTo, to: to,
attached: attach.attachments.map(function (a) { return a.filename; }), attachmentsSkipped: attach.skipped });
}

/* ---------------------------------------------------------------------------
   Accounts tab - account statements
   An "account" here is a customer: every invoice that shares a customer name.
   A statement is a PDF the dashboard builds from the invoices the user ticked.
   It is stored on its own (account_statements + the documents bucket), never
   as a document on an individual invoice, so it only ever shows on the
   Accounts tab. Sending one logs a comm on every invoice it covers, tagged
   as sent from the Accounts tab.
   --------------------------------------------------------------------------- */
const STATEMENT_MAX_BYTES = 8 * 1024 * 1024;
const STATEMENT_MAX_INVOICES = 200;
function customerKey(name) { return String(name || '').trim().toLowerCase().replace(/\s+/g, ' '); }
function b64ToBytesStrict(b64) {
const clean = String(b64 || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) return null;
try { const bin = atob(clean); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; } catch (e) { return null; }
}
function statementToJson(row) {
return {
id: row.id, customerName: row.customer_name, fileName: row.file_name, size: row.size_bytes,
invoiceCount: row.invoice_count, total: Number(row.total_amount || 0), accountIds: row.account_ids || [],
createdAt: row.created_at, createdBy: row.created_by_name || null, sentAt: row.sent_at || null, sentTo: row.sent_to || null
};
}
// The invoices this user may act on for one customer: same visibility rules as
// /api/accounts, and only ids the dashboard actually asked for.
async function statementAccountsFor(env, user, customerName, accountIds) {
const ids = (Array.isArray(accountIds) ? accountIds : []).map(function (v) { return String(v); }).filter(function (v) { return /^[0-9]+$/.test(v); }).slice(0, STATEMENT_MAX_INVOICES);
if (!ids.length) return [];
let q = 'tenant_id=' + pgEq(user.tenant_id) + '&id=in.(' + ids.join(',') + ')&select=*';
q += accountScopeQuery(user);
const rows = await pgSelect(env, 'accounts', q) || [];
const key = customerKey(customerName);
return key ? rows.filter(function (a) { return customerKey(a.customer_name) === key; }) : rows;
}
async function handleStatementList(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const url = new URL(request.url);
const customer = String(url.searchParams.get('customer') || '').trim();
let q = 'tenant_id=' + pgEq(user.tenant_id) + '&select=*&order=created_at.desc&limit=500';
if (customer) q += '&customer_key=' + pgEq(customerKey(customer));
let rows = [];
try { rows = await pgSelect(env, 'account_statements', q) || []; }
catch (e) { return json({ ok: false, error: 'Account statements are not set up yet (account_statements table).', code: 'no_table' }, 500); }
return json({ ok: true, statements: rows.map(statementToJson) });
}
// ---- Statement PDF, built on the server --------------------------------
// The same layout the dashboard draws with jsPDF (buildStatementPdf), written
// as a plain PDF 1.4 file with the base-14 Helvetica fonts, so a statement can
// be rebuilt without a browser - the auto-refresh below uses it when an invoice
// on a saved statement gets paid.
const HELV_W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HELV_BW = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
function pdfTextWidth(s, size, bold) {
const w = bold ? HELV_BW : HELV_W; let t = 0;
for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); t += (c >= 32 && c <= 126) ? w[c - 32] : 556; }
return t * size / 1000;
}
// WinAnsi: keep Latin-1, map the common typographic characters, drop the rest.
function pdfSafe(s) {
return String(s == null ? '' : s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/–/g, '-').replace(/—/g, '-').replace(/•/g, '*').replace(/·/g, '-').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');
}
function pdfEsc(s) { return pdfSafe(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'); }
function pdfWrap(s, size, bold, maxW) {
const out = []; const paras = pdfSafe(s).split(/\r?\n/);
paras.forEach(function (p) {
const words = p.split(/\s+/).filter(Boolean); let line = '';
if (!words.length) { out.push(''); return; }
words.forEach(function (wd) {
const cand = line ? line + ' ' + wd : wd;
if (pdfTextWidth(cand, size, bold) <= maxW) { line = cand; return; }
if (line) out.push(line);
// A single word longer than the cell is cut hard.
let piece = wd; while (pdfTextWidth(piece, size, bold) > maxW && piece.length > 1) { let k = piece.length; while (k > 1 && pdfTextWidth(piece.slice(0, k), size, bold) > maxW) k--; out.push(piece.slice(0, k)); piece = piece.slice(k); }
line = piece;
});
out.push(line);
});
return out;
}
function MiniPdf() { this.pages = []; this.cur = null; }
MiniPdf.prototype.addPage = function () { this.cur = []; this.pages.push(this.cur); return this; };
MiniPdf.prototype.fill = function (r, g, b) { this.cur.push((r / 255).toFixed(3) + ' ' + (g / 255).toFixed(3) + ' ' + (b / 255).toFixed(3) + ' rg'); };
MiniPdf.prototype.stroke = function (r, g, b) { this.cur.push((r / 255).toFixed(3) + ' ' + (g / 255).toFixed(3) + ' ' + (b / 255).toFixed(3) + ' RG'); };
MiniPdf.prototype.rect = function (x, y, w, h) { this.cur.push(x.toFixed(2) + ' ' + (792 - y - h).toFixed(2) + ' ' + w.toFixed(2) + ' ' + h.toFixed(2) + ' re f'); };
MiniPdf.prototype.line = function (x1, y1, x2, y2, w) { this.cur.push((w || 0.5) + ' w ' + x1.toFixed(2) + ' ' + (792 - y1).toFixed(2) + ' m ' + x2.toFixed(2) + ' ' + (792 - y2).toFixed(2) + ' l S'); };
// y is the text baseline measured from the top of the page, like jsPDF.
MiniPdf.prototype.text = function (x, y, s, size, bold, align) {
const str = pdfSafe(s); if (!str) return;
let tx = x; const w = pdfTextWidth(str, size, bold);
if (align === 'right') tx = x - w; else if (align === 'center') tx = x - w / 2;
this.cur.push('BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + tx.toFixed(2) + ' ' + (792 - y).toFixed(2) + ' Td (' + pdfEsc(str) + ') Tj ET');
};
MiniPdf.prototype.bytes = function () {
const objs = []; const add = function (s) { objs.push(s); return objs.length; };
const fontR = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
const fontB = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
const pagesId = objs.length + 1 + this.pages.length * 2; // placed after the page + content pairs
const pageIds = [];
this.pages.forEach(function (ops) {
const content = ops.join('\n');
const cid = add('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
const pid = add('<< /Type /Page /Parent ' + pagesId + ' 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ' + fontR + ' 0 R /F2 ' + fontB + ' 0 R >> >> /Contents ' + cid + ' 0 R >>');
pageIds.push(pid);
});
const pagesReal = add('<< /Type /Pages /Kids [' + pageIds.map(function (id) { return id + ' 0 R'; }).join(' ') + '] /Count ' + pageIds.length + ' >>');
if (pagesReal !== pagesId) throw new Error('pdf object order');
const catalog = add('<< /Type /Catalog /Pages ' + pagesId + ' 0 R >>');
let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'; const offsets = [];
objs.forEach(function (o, i) { offsets.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
const xref = out.length;
out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
offsets.forEach(function (off) { out += String(off).padStart(10, '0') + ' 00000 n \n'; });
out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root ' + catalog + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
const bytes = new Uint8Array(out.length);
for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xFF;
return bytes;
};
function stmtMoney(n) { return '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function stmtDate(iso) { if (!iso) return ''; const d = new Date(String(iso).length === 10 ? iso + 'T12:00:00Z' : iso); return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); }
function stmtAgeDays(iso, asOf) { if (!iso) return 0; const a = new Date(String(iso).slice(0, 10) + 'T12:00:00Z').getTime(), b = new Date(asOf + 'T12:00:00Z').getTime(); return Math.max(0, Math.round((b - a) / 86400000)); }
// opts: { companyName, customerName, contact, contactEmail, fileCol ('IES file'|'Business'), asOf (YYYY-MM-DD),
//         rows: [{ invoiceNumber, unitNumber, poNumber, invoiceDate, fileLabel, description, amount, paid }] }
function buildStatementPdfBytes(opts) {
const pdf = new MiniPdf(); pdf.addPage();
const asOf = opts.asOf || todayCentral();
const rows = (opts.rows || []).slice().sort(function (a, b) { return String(a.invoiceDate || '').localeCompare(String(b.invoiceDate || '')); });
const bal = function (r) { return Math.max(0, round2(Number(r.amount || 0) - Number(r.paid || 0))); };
const total = rows.reduce(function (s, r) { return s + Number(r.amount || 0); }, 0);
const paid = rows.reduce(function (s, r) { return s + Number(r.paid || 0); }, 0);
const due = rows.reduce(function (s, r) { return s + bal(r); }, 0);
const ages = rows.filter(function (r) { return bal(r) > 0; }).map(function (r) { return stmtAgeDays(r.invoiceDate, asOf); });
const avgAge = ages.length ? Math.round(ages.reduce(function (a, b) { return a + b; }, 0) / ages.length) : 0;
pdf.fill(20, 20, 20); pdf.text(40, 52, 'Account Statement', 18, true);
pdf.fill(90, 90, 90); pdf.text(40, 68, opts.companyName || '', 10, false);
pdf.text(572, 52, 'Statement date: ' + stmtDate(asOf), 10, false, 'right');
pdf.fill(20, 20, 20); pdf.text(40, 96, opts.customerName || '', 12, true);
pdf.fill(90, 90, 90);
const who = [opts.contact, opts.contactEmail].filter(Boolean).join('  |  '); if (who) pdf.text(40, 110, who, 10, false);
pdf.text(40, who ? 124 : 110, rows.length + ' invoice' + (rows.length === 1 ? '' : 's') + '  |  Balance due ' + stmtMoney(due) + (ages.length ? '  |  Average age ' + avgAge + ' days' : ''), 10, false);
// Table: same columns as the dashboard's statement.
const cols = [
{ h: 'Invoice #', w: 64 }, { h: 'PO #', w: 56 }, { h: 'Invoice date', w: 64 }, { h: 'Age', w: 32 }, { h: opts.fileCol || 'IES file', w: 72 },
{ h: 'Description', w: 112 }, { h: 'Amount', w: 44, r: true }, { h: 'Paid', w: 44, r: true }, { h: 'Balance', w: 44, r: true }];
const FS = 8.5, PAD = 4, LH = 10, X0 = 40;
const headH = LH + PAD * 2;
let y = who ? 140 : 126;
const drawHead = function () {
pdf.fill(23, 23, 23); pdf.rect(X0, y, 532, headH);
pdf.fill(255, 255, 255); let x = X0;
cols.forEach(function (c) { pdf.text(c.r ? x + c.w - PAD : x + PAD, y + PAD + LH - 2.5, c.h, FS, true, c.r ? 'right' : 'left'); x += c.w; });
y += headH;
};
const footer = function (pageNo) { pdf.fill(140, 140, 140); pdf.text(306, 770, (opts.companyName || '') + '  -  Account Statement  -  ' + (opts.customerName || '') + '  -  page ' + pageNo + ' of {N}', 8, false, 'center'); };
drawHead();
let pageNo = 1;
rows.forEach(function (r) {
const cells = [
(r.invoiceNumber || '') + (r.unitNumber ? '\nUnit ' + r.unitNumber : ''), r.poNumber || '', stmtDate(r.invoiceDate), stmtAgeDays(r.invoiceDate, asOf) + 'd', r.fileLabel || '',
String(r.description || '').replace(/\s+/g, ' ').slice(0, 300), stmtMoney(r.amount), stmtMoney(r.paid), stmtMoney(bal(r))];
const lines = cells.map(function (c, i) { return pdfWrap(c, FS, false, cols[i].w - PAD * 2); });
const n = Math.max.apply(null, lines.map(function (l) { return l.length; }));
const rowH = n * LH + PAD * 2;
if (y + rowH > 730) { footer(pageNo); pdf.addPage(); pageNo++; y = 50; drawHead(); }
let x = X0; pdf.fill(20, 20, 20);
lines.forEach(function (l, i) { l.forEach(function (t, j) { pdf.text(cols[i].r ? x + cols[i].w - PAD : x + PAD, y + PAD + LH * (j + 1) - 2.5, t, FS, false, cols[i].r ? 'right' : 'left'); }); x += cols[i].w; });
y += rowH; pdf.stroke(220, 220, 220); pdf.line(X0, y, X0 + 532, y, 0.5);
});
// Total row
if (y + headH > 730) { footer(pageNo); pdf.addPage(); pageNo++; y = 50; drawHead(); }
pdf.fill(243, 233, 216); pdf.rect(X0, y, 532, headH); pdf.fill(20, 20, 20);
(function () { let x = X0; const vals = ['', '', '', '', '', 'Total', stmtMoney(total), stmtMoney(paid), stmtMoney(due)]; vals.forEach(function (v, i) { if (v) pdf.text(cols[i].r ? x + cols[i].w - PAD : x + PAD, y + PAD + LH - 2.5, v, FS, true, cols[i].r ? 'right' : 'left'); x += cols[i].w; }); })();
y += headH + 22;
if (y > 740) { footer(pageNo); pdf.addPage(); pageNo++; y = 60; }
pdf.fill(90, 90, 90);
pdfWrap('Please remit payment for the balance due. If any invoice has already been paid, reply with the payment details and we will reconcile it right away.', 9, false, 532).forEach(function (t, i) { pdf.text(40, y + i * 11, t, 9, false); });
footer(pageNo);
// Page count into every footer.
const N = pdf.pages.length;
pdf.pages.forEach(function (ops) { for (let i = 0; i < ops.length; i++) ops[i] = ops[i].replace(/\{N\}/, String(N)); });
return { bytes: pdf.bytes(), total: round2(due), count: rows.length };
}

// ---- Auto-refreshed statements -----------------------------------------
// A saved statement is a snapshot. When an invoice on the newest statement of
// a customer account gets paid, a fresh statement of what is still open is
// built here and saved on the account as "Customer, Invoice Statement,
// MM-DD-YYYY.pdf" (created by "clAIms - auto"), whether or not the automated
// cadence is on - so nobody has to regenerate statements by hand after a
// payment. The older statements stay as the record of what was sent.
const STATEMENT_AUTO_MAX_PER_RUN = 12;
function statementFileNameFor(customerName, asOf) {
const mdy = asOf.slice(5, 7) + '-' + asOf.slice(8, 10) + '-' + asOf.slice(0, 4);
return (mdy + ', ' + String(customerName || 'Customer') + ', Invoice Statement').replace(/[^A-Za-z0-9 ,._&()-]+/g, '_').replace(/\s+/g, ' ').slice(0, 140) + '.pdf';
}
async function statementIesFileLabel(env, account) {
if (!account || !account.integration_id) return '';
try { const conn = (await qboLoadConns(env, 'id=' + pgEq(account.integration_id)))[0]; return conn ? (conn.cfg.companyName || qboConnOfficeLabel(conn) || '') : ''; } catch (e) { return ''; }
}
// Builds the statement PDF for these open invoices and saves it on the account.
async function statementBuildAndSave(env, tenant, customerName, accounts, who) {
const ops = claimsOpsOn(tenant);
const fileLabel = ops ? await statementIesFileLabel(env, accounts[0]) : '';
const asOf = todayCentral();
const built = buildStatementPdfBytes({
companyName: tenant.company_name || 'clAIms', customerName: customerName, contact: accounts[0].contact || '', contactEmail: accounts[0].contact_email || '',
fileCol: ops ? 'IES file' : 'Business', asOf: asOf,
rows: accounts.map(function (a) { return { invoiceNumber: a.invoice_number || ('#' + a.id), unitNumber: a.unit_number, poNumber: a.po_number, invoiceDate: a.invoiced_at ? String(a.invoiced_at).slice(0, 10) : '', fileLabel: ops ? fileLabel : (a.department || ''), description: a.work_description || '', amount: Number(a.amount || 0), paid: Number(a.paid_amount || 0) }; })
});
const fileName = statementFileNameFor(customerName, asOf);
const path = 'tenant_' + tenant.id + '/statements/auto_' + Date.now() + '_' + randomToken().slice(0, 8) + '_' + safeFileName(fileName);
const up = await storageUpload(env, path, built.bytes, 'application/pdf');
if (!up.ok) return null;
let row = null;
try {
row = await pgInsert(env, 'account_statements', {
tenant_id: tenant.id, customer_key: customerKey(customerName), customer_name: customerName,
account_ids: accounts.map(function (a) { return a.id; }), invoice_count: accounts.length, total_amount: built.total,
storage_path: path, file_name: fileName, size_bytes: built.bytes.length,
created_by: null, created_by_name: who || 'clAIms (auto)'
});
} catch (e) { row = null; }
return { row: row, bytes: built.bytes, fileName: fileName, reused: false };
}
// The newest saved statement that lists exactly these invoices - the one the
// dashboard would pre-select - or a freshly built and saved one.
async function statementForAccounts(env, tenant, customerName, accounts, who) {
const ids = accounts.map(function (a) { return String(a.id); }).sort().join(',');
const rows = await pgSelect(env, 'account_statements', 'tenant_id=' + pgEq(tenant.id) + '&customer_key=' + pgEq(customerKey(customerName)) + '&select=id,account_ids,storage_path,file_name,size_bytes,created_at&order=created_at.desc&limit=10') || [];
const match = rows.find(function (r) { return (Array.isArray(r.account_ids) ? r.account_ids : []).map(String).sort().join(',') === ids; });
if (match) {
try {
const res = await fetch(env.SUPABASE_URL + '/storage/v1/object/' + DOC_BUCKET + '/' + match.storage_path, { headers: { 'apikey': env.SUPABASE_SERVICE_KEY, 'Authorization': 'Bearer ' + env.SUPABASE_SERVICE_KEY } });
if (res.ok) return { row: match, bytes: new Uint8Array(await res.arrayBuffer()), fileName: match.file_name, reused: true };
} catch (e) {}
}
return statementBuildAndSave(env, tenant, customerName, accounts, who);
}
// Open invoices of this customer on the same IES file as `like` (an account row).
async function statementOpenAccounts(env, tenantId, customerName, like) {
let q = 'tenant_id=' + pgEq(tenantId) + '&status=neq.paid&select=id,invoice_number,unit_number,po_number,invoiced_at,office,integration_id,department,work_description,amount,paid_amount,customer_name,qbo_parent,contact,contact_email,do_not_contact';
if (like && like.integration_id) q += '&integration_id=' + pgEq(like.integration_id); else if (like && like.office) q += '&office=' + pgEq(like.office);
const ck = customerKey(customerName);
const all = await pgSelectAll(env, 'accounts', q) || [];
return all.filter(function (a) { return customerKey(a.qbo_parent || a.customer_name) === ck || customerKey(a.customer_name) === ck; })
.filter(function (a) { return round2(Number(a.amount || 0) - Number(a.paid_amount || 0)) > 0.005; });
}
async function runStatementAutoRefresh(env) {
let made = 0;
try {
const stmts = await pgSelectAll(env, 'account_statements', 'select=id,tenant_id,customer_key,customer_name,account_ids,created_at,created_by_name&order=created_at.desc') || [];
const seen = {}; const perCustomer = {};
const tenants = {};
for (const st of stmts) {
const ids = (Array.isArray(st.account_ids) ? st.account_ids : []).map(function (v) { return String(v); }).filter(function (v) { return /^[0-9]+$/.test(v); });
if (!ids.length) continue;
// Only the newest few statements of a customer are looked at (one per IES
// file in practice), so the sweep stays cheap as the list grows.
const ck = st.tenant_id + '|' + st.customer_key;
perCustomer[ck] = (perCustomer[ck] || 0) + 1; if (perCustomer[ck] > 3) continue;
const onStmt = await pgSelect(env, 'accounts', 'tenant_id=' + pgEq(st.tenant_id) + '&id=in.(' + ids.slice(0, 400).join(',') + ')&select=id,status,amount,paid_amount,integration_id,office') || [];
if (!onStmt.length) continue;
const fileKey = String(onStmt[0].integration_id || onStmt[0].office || '');
const key = st.tenant_id + '|' + st.customer_key + '|' + fileKey;
if (seen[key]) continue; seen[key] = 1;
const paidSince = onStmt.some(function (a) { return a.status === 'paid' || round2(Number(a.amount || 0) - Number(a.paid_amount || 0)) <= 0.005; });
if (!paidSince) continue;
const open = await statementOpenAccounts(env, st.tenant_id, st.customer_name, onStmt[0]);
if (!open.length) continue;
// Already current? (the newest statement lists exactly what is open)
if (open.map(function (a) { return String(a.id); }).sort().join(',') === ids.slice().sort().join(',')) continue;
if (!tenants[st.tenant_id]) tenants[st.tenant_id] = await pgSelectOne(env, 'tenants', 'id=' + pgEq(st.tenant_id) + '&select=id,company_name,settings,plan');
const tenant = tenants[st.tenant_id]; if (!tenant) continue;
const r = await statementBuildAndSave(env, tenant, st.customer_name, open, 'clAIms (auto - an invoice on the previous statement was paid)');
if (r) made++;
if (made >= STATEMENT_AUTO_MAX_PER_RUN) break;
}
} catch (e) { console.log('statement auto-refresh: ' + String(e && e.message || e)); }
return made;
}
async function handleStatementCreate(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const customerName = String(body.customerName || '').trim().slice(0, 200);
if (!customerName) return json({ ok: false, error: 'Missing customer name' }, 400);
const accounts = await statementAccountsFor(env, user, customerName, body.accountIds);
if (!accounts.length) return json({ ok: false, error: 'None of those invoices belong to this customer.' }, 400);
const bytes = b64ToBytesStrict(body.pdfBase64);
if (!bytes || bytes.length < 100) return json({ ok: false, error: 'The statement PDF is missing.' }, 400);
if (bytes.length > STATEMENT_MAX_BYTES) return json({ ok: false, error: 'That statement is too large (8 MB max).' }, 413);
const fileName = safeFileName(body.fileName || ('Account Statement - ' + customerName + '.pdf'));
const path = 'tenant_' + user.tenant_id + '/statements/' + Date.now() + '_' + randomToken().slice(0, 8) + '_' + fileName;
const up = await storageUpload(env, path, bytes, 'application/pdf');
if (!up.ok) return json({ ok: false, error: up.error }, 502);
const total = accounts.reduce(function (s, a) { return s + Math.max(0, Number(a.amount || 0) - Number(a.paid_amount || 0)); }, 0);
let row;
try {
row = await pgInsert(env, 'account_statements', {
tenant_id: user.tenant_id, customer_key: customerKey(customerName), customer_name: customerName,
account_ids: accounts.map(function (a) { return a.id; }), invoice_count: accounts.length, total_amount: Math.round(total * 100) / 100,
storage_path: path, file_name: fileName, size_bytes: bytes.length,
created_by: user.id, created_by_name: String(user.full_name || user.email || '').slice(0, 160)
});
} catch (e) {
await storageDelete(env, path);
return json({ ok: false, error: 'Could not save the statement' + (/account_statements/.test(String(e && e.message)) ? ' - the account_statements table is missing.' : '.') }, 500);
}
await logUserActivity(env, user, accounts[0], 'document', 'Account Statement created from the Accounts tab for ' + customerName + ' (' + accounts.length + ' invoice' + (accounts.length === 1 ? '' : 's') + ')');
return json({ ok: true, statement: statementToJson(row) });
}
async function handleStatementDownload(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const id = new URL(request.url).searchParams.get('id');
if (!id) return json({ ok: false, error: 'id is required' }, 400);
const row = await pgSelectOne(env, 'account_statements', 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=*');
if (!row) return json({ ok: false, error: 'Statement not found' }, 404);
const signed = await storageSignedUrl(env, row.storage_path, 300);
if (!signed) return json({ ok: false, error: 'Could not open that statement.' }, 502);
return json({ ok: true, url: signed, name: row.file_name });
}
async function handleStatementDelete(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const row = await pgSelectOne(env, 'account_statements', 'id=' + pgEq(body.id) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=*');
if (!row) return json({ ok: false, error: 'Statement not found' }, 404);
if (user.role !== 'admin' && user.role !== 'manager' && String(row.created_by) !== String(user.id)) return json({ ok: false, error: 'Only the person who created it, a manager or an admin can remove a statement.' }, 403);
await pgDelete(env, 'account_statements', 'id=' + pgEq(row.id));
await storageDelete(env, row.storage_path);
return json({ ok: true });
}
// Draft Now on the Accounts tab: one email to the customer covering every
// ticked invoice, with the statement PDF attached. Logged on each invoice.
async function handleStatementSend(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const customerName = String(body.customerName || '').trim().slice(0, 200);
const accounts = await statementAccountsFor(env, user, customerName, body.accountIds);
if (!accounts.length) return json({ ok: false, error: 'Pick at least one invoice for this customer.' }, 400);
if (claimsOpsOn(user)) {
// Each IES file is its own company with its own remit-to details, so one
// statement never lists invoices from two files.
const files = {}; accounts.forEach(function (a) { files[String(a.integration_id || a.office || '')] = 1; });
if (Object.keys(files).length > 1) return json({ ok: false, error: 'These invoices are on more than one IES file. Send one statement per file.' }, 400);
}
const blocked = accounts.filter(isDoNotContact);
if (blocked.length) return json({ ok: false, code: 'do_not_contact', error: dncErrorFor(user) }, 409);
if (user.role !== 'admin' && user.role !== 'manager' && accounts.some(function (a) { return a.escalated; })) {
return json({ ok: false, code: 'escalated', error: 'One of these invoices is escalated to a manager. Ask them before sending anything further, or leave it out of the statement.' }, 409);
}
const toList = parseCcList(body.to !== undefined && String(body.to).trim() ? body.to : (accounts[0].contact_email || ''), '');
const to = toList[0] || '';
if (!to || to.indexOf('@') === -1) return json({ ok: false, error: 'Enter at least one valid email address in To.' }, 400);
const ccList = parseCcList(body.cc, to).filter(function (a) { return toList.map(function (t) { return t.toLowerCase(); }).indexOf(a.toLowerCase()) === -1; });
const text = String(body.body || '').trim();
if (!text) return json({ ok: false, error: 'The message is empty.' }, 400);
const subject = String(body.subject || ('Account Statement - ' + customerName)).slice(0, 200);

// The statement itself: either one already saved on the account, or the PDF
// the dashboard just built (which is then saved too, so the record exists).
let statementRow = null; let pdfBytes = null; let fileName = '';
// The statement PDF goes unless the sender unticked it in the draft (on by default).
const attachStatement = body.attachStatement !== false;
if (!attachStatement) {
// nothing to load: the email carries only the invoice PDFs and documents ticked below
} else if (body.statementId) {
statementRow = await pgSelectOne(env, 'account_statements', 'id=' + pgEq(body.statementId) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=*');
if (!statementRow) return json({ ok: false, error: 'That saved statement could not be found.' }, 404);
const res = await fetch(env.SUPABASE_URL + '/storage/v1/object/' + DOC_BUCKET + '/' + statementRow.storage_path, { headers: { 'apikey': env.SUPABASE_SERVICE_KEY, 'Authorization': 'Bearer ' + env.SUPABASE_SERVICE_KEY } });
if (!res.ok) return json({ ok: false, error: 'The saved statement could not be read.' }, 502);
pdfBytes = new Uint8Array(await res.arrayBuffer()); fileName = statementRow.file_name;
} else {
pdfBytes = b64ToBytesStrict(body.pdfBase64);
if (!pdfBytes || pdfBytes.length < 100) return json({ ok: false, error: 'The statement PDF is missing.' }, 400);
if (pdfBytes.length > STATEMENT_MAX_BYTES) return json({ ok: false, error: 'That statement is too large (8 MB max).' }, 413);
fileName = safeFileName(body.fileName || ('Account Statement - ' + customerName + '.pdf'));
}

const idSettings = await senderSettingsFor(env, user) || {};
const idUser = Object.assign({}, user, { full_name: idSettings.sender_name || user.full_name });
const sender = await resolveSender(env, idUser);
if (idSettings.reply_to) sender.replyTo = idSettings.reply_to;
const mailbox = await mailboxForUser(env, user);
const sig = buildSignature(idSettings, user, user.company_name, mailbox && mailbox.email);
const attachments = attachStatement ? [{ filename: fileName, contentType: 'application/pdf', base64: bytesToBase64(pdfBytes), source: 'statement', statementId: statementRow ? statementRow.id : null }] : [];
// The IES PDF of every open invoice on the statement rides along too, in
// statement order, within the email size limit; any that do not fit are named
// in the email and in the send result. The sender can untick "Invoice PDFs
// from IES" in the draft. Revolve asked for the invoice copies (Dec 8).
let iesSkipped = [];
if (body.attachInvoicePdf !== false) {
// The draft lists one box per invoice; only the ticked ones are sent for.
const wanted = Array.isArray(body.invoicePdfIds) ? body.invoicePdfIds.map(function (v) { return String(v); }) : null;
const pdfAccounts = wanted ? accounts.filter(function (a) { return wanted.indexOf(String(a.id)) !== -1; }) : accounts;
try { const ies = await qboInvoicePdfAttachments(env, pdfAccounts, pdfAccounts.length, pdfBytes ? pdfBytes.byteLength : 0, { all: true }); ies.forEach(function (x) { attachments.push(x); }); iesSkipped = ies.skipped || []; } catch (e) {}
}
const html = bodyWithSignature(iesSkipped.length ? text + '\n\n' + iesSkippedLine(iesSkipped) : text, sig);
// Documents stored on any invoice of the statement, ticked in the draft.
let skippedDocs = [];
if (Array.isArray(body.documentIds) && body.documentIds.length) {
const soFar = attachments.reduce(function (n, a) { return n + Math.floor(String(a.base64 || '').length * 3 / 4); }, 0);
const docAtt = await loadSendAttachments(env, user, accounts.map(function (a) { return a.id; }), body.documentIds, soFar);
docAtt.attachments.forEach(function (x) { attachments.push(x); });
skippedDocs = docAtt.skipped;
}
// Every statement email to this customer account goes on one thread, per
// IES file: a statement never mixes two QuickBooks companies.
const stmtOffice = accounts[0] ? (accounts[0].office || null) : null;
const acctThreadRow = await threadLoad(env, user.tenant_id, threadKeyAccount(customerName, stmtOffice));
const acctJoin = threadJoin(acctThreadRow, mailbox, subject);
const subjectUsed = acctJoin.subject;

let result = null; let sentVia = 'platform';
if (!mailbox && !sender.ownDomain && requiresOwnSender(user)) {
return json({ ok: false, code: 'connect_email', error: CONNECT_EMAIL_MSG, accountUrl: '/account' }, 409);
}
if (mailbox) {
result = await sendViaMailbox(env, mailbox, { to: toList, cc: ccList, subject: subjectUsed, html: html, fromName: quoteDisplayName(sig.name || user.full_name || mailbox.email), attachments: attachments, thread: acctJoin.thread });
if (result && result.ok) sentVia = 'mailbox';
else {
if (result && result.needsReconnect) return json({ ok: false, error: 'Your connected email needs to be reconnected in Account settings.', needsReconnect: true }, 400);
return json({ ok: false, error: (result && result.error) || 'Your connected email refused this message. Nothing was sent.' }, 502);
}
}
if (!result) {
try {
result = await sendEmail(env, { to: toList, cc: ccList, subject: subjectUsed, html: html, kind: 'manual_statement', tenantId: user.tenant_id, userId: user.id, from: sender.from, replyTo: sender.replyTo, attachments: attachments, thread: acctJoin.thread });
} catch (e) { result = { ok: false, error: String(e) }; }
}
const okSent = !!(result && result.ok);
if (okSent) await threadRecord(env, user.tenant_id, threadKeyAccount(customerName, stmtOffice), mailbox, result, subjectUsed, acctThreadRow);
const now = new Date();
const who = String(user.full_name || user.email || '').slice(0, 130);
// One comm row per invoice, so the Comms Log, Last Follow-Up and every
// account history show the statement - tagged as sent from the Accounts tab.
const commIds = [];
for (const a of accounts) {
const row = await pgInsert(env, 'invoice_comms', {
tenant_id: user.tenant_id, account_id: a.id, cadence_day: null,
kind: 'manual_statement', recipient_role: body.recipient || 'contact', recipient_email: to,
subject: subjectUsed, status: okSent ? 'sent' : 'failed',
body: String(html || '').slice(0, COMMS_BODY_LIMIT),
error: okSent ? null : String((result && result.error) || 'Send failed'),
attachments: attachmentManifest(attachments)
}).catch(function () { return null; });
if (row && row.id) commIds.push(row.id);
}
if (!okSent) return json({ ok: false, error: (result && result.error) || 'The email could not be sent.' }, 502);

// Save a freshly built statement on the account so it is on record.
if (!attachStatement) {
// no statement went out, so there is nothing to put on record
} else if (!statementRow) {
const path = 'tenant_' + user.tenant_id + '/statements/' + Date.now() + '_' + randomToken().slice(0, 8) + '_' + fileName;
const up = await storageUpload(env, path, pdfBytes, 'application/pdf');
if (up.ok) {
const total = accounts.reduce(function (s2, a) { return s2 + Math.max(0, Number(a.amount || 0) - Number(a.paid_amount || 0)); }, 0);
try {
statementRow = await pgInsert(env, 'account_statements', {
tenant_id: user.tenant_id, customer_key: customerKey(customerName), customer_name: customerName,
account_ids: accounts.map(function (a) { return a.id; }), invoice_count: accounts.length, total_amount: Math.round(total * 100) / 100,
storage_path: path, file_name: fileName, size_bytes: pdfBytes.length,
created_by: user.id, created_by_name: who, sent_at: now.toISOString(), sent_to: to
});
} catch (e) { statementRow = null; }
// The comm rows were written before the statement had an id: point them at it.
if (statementRow && statementRow.id && commIds.length) {
try {
const manifest = attachmentManifest(attachments).map(function (m) { return m.kind === 'statement' ? Object.assign({}, m, { statementId: statementRow.id }) : m; });
await pgUpdate(env, 'invoice_comms', 'tenant_id=' + pgEq(user.tenant_id) + '&id=in.(' + commIds.join(',') + ')', { attachments: manifest });
} catch (e) {}
}
}
} else {
try { await pgUpdate(env, 'account_statements', 'id=' + pgEq(statementRow.id), { sent_at: now.toISOString(), sent_to: to }); } catch (e) {}
}

for (const a of accounts) {
await pgUpdate(env, 'accounts', 'id=' + pgEq(a.id), {
follow_up_count: (parseInt(a.follow_up_count, 10) || 0) + 1,
last_contact: clientDay(body.localDate, now),
responded: a.responded && a.responded !== 'none' ? a.responded : 'sent',
last_follow_up_at: now.toISOString(),
last_follow_up_by: (who + ' (Accounts tab)').slice(0, 160),
last_follow_up_kind: 'statement',
updated_at: now.toISOString()
}).catch(function () {});
await pgInsert(env, 'account_notes', { occurred_at: now.toISOString(),
tenant_id: user.tenant_id, account_id: a.id,
body: 'Outreach via Accounts with account statement (' + accounts.length + ' invoice' + (accounts.length === 1 ? '' : 's') + ') sent to ' + to + ' by ' + who + '.',
author_name: who, source: 'dashboard'
}).catch(function () {});
await logUserActivity(env, user, a, 'followup', 'Outreach via Accounts - account statement sent to ' + to + ' - "' + subjectUsed + '" (' + accounts.length + ' invoice' + (accounts.length === 1 ? '' : 's') + ' for ' + customerName + ')' + (sentVia === 'mailbox' ? ' from their own mailbox' : ''));
}
return json({ ok: true, via: sentVia, to: to, subject: subjectUsed, threaded: acctJoin.joined, sentFrom: sentVia === 'mailbox' ? (mailbox && mailbox.email) : sender.from, invoices: accounts.length, attached: attachments.map(function (a) { return a.filename; }), skipped: skippedDocs, invoicePdfsSkipped: iesSkipped, statement: statementRow ? statementToJson(statementRow) : null });
}

// Admins register their company's sending domain, get the DNS records to add,
// and re-check until Resend reports it verified.
async function resendDomainRequest(env, method, path, payload) {
if (!env.RESEND_API_KEY) return { ok: false, error: 'Email sending is not configured.' };
try {
const res = await fetch('https://api.resend.com/domains' + (path || ''), {
method: method,
headers: { 'Authorization': 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
body: payload ? JSON.stringify(payload) : undefined
});
const data = await res.json().catch(function () { return null; });
if (!res.ok) return { ok: false, error: (data && (data.message || data.error)) || ('Resend returned ' + res.status) };
return { ok: true, data: data };
} catch (e) { return { ok: false, error: String(e) }; }
}

async function handleSendingDomainGet(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const row = await pgSelectOne(env, 'sending_domains', 'tenant_id=' + pgEq(user.tenant_id) + '&select=*');
if (!row) return json({ ok: true, domain: null });
return json({ ok: true, domain: { domain: row.domain, status: row.status, dnsRecords: row.dns_records || [], verifiedAt: row.verified_at } });
}

async function handleSendingDomainCreate(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const domain = String(body.domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
if (!domain || domain.indexOf('.') === -1) return json({ ok: false, error: 'Enter a valid domain, for example mail.yourcompany.com' }, 400);
const created = await resendDomainRequest(env, 'POST', '', { name: domain });
if (!created.ok) return json({ ok: false, error: created.error }, 502);
const d = created.data || {};
const existing = await pgSelectOne(env, 'sending_domains', 'tenant_id=' + pgEq(user.tenant_id) + '&select=id');
const record = {
tenant_id: user.tenant_id, domain: domain,
status: d.status === 'verified' ? 'verified' : 'pending',
resend_domain_id: d.id || null,
dns_records: d.records || [],
last_checked_at: new Date().toISOString()
};
if (existing) { await pgUpdate(env, 'sending_domains', 'id=' + pgEq(existing.id), record); }
else { await pgInsert(env, 'sending_domains', record); }
return json({ ok: true, domain: domain, status: record.status, dnsRecords: record.dns_records });
}

async function handleSendingDomainVerify(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
const row = await pgSelectOne(env, 'sending_domains', 'tenant_id=' + pgEq(user.tenant_id) + '&select=*');
if (!row || !row.resend_domain_id) return json({ ok: false, error: 'No sending domain registered yet.' }, 404);
await resendDomainRequest(env, 'POST', '/' + row.resend_domain_id + '/verify', null);
const check = await resendDomainRequest(env, 'GET', '/' + row.resend_domain_id, null);
if (!check.ok) return json({ ok: false, error: check.error }, 502);
const status = (check.data && check.data.status) === 'verified' ? 'verified' : 'pending';
await pgUpdate(env, 'sending_domains', 'id=' + pgEq(row.id), {
status: status,
dns_records: (check.data && check.data.records) || row.dns_records,
last_checked_at: new Date().toISOString(),
verified_at: status === 'verified' ? new Date().toISOString() : null
});
return json({ ok: true, status: status, dnsRecords: (check.data && check.data.records) || row.dns_records });
}


/* ---------------------------------------------------------------------------
   Connected mailboxes
   A user connects their own Google or Microsoft mailbox in one click; the
   dashboard then sends through it. Mail genuinely comes from them, lands in
   their Sent folder, and replies go back to them. No DNS, no IT.
   --------------------------------------------------------------------------- */
const MAILBOX_PROVIDERS = {
google: { authUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token',
scope: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly openid email', clientIdVar: 'GOOGLE_CLIENT_ID', clientSecretVar: 'GOOGLE_CLIENT_SECRET' },
microsoft: { authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
// Mail.ReadWrite is needed because sending builds a draft first (POST /me/messages,
// so the message id and conversation id are known for reply tracking and attachments
// can be added) and then calls /send; Mail.Send alone only allows /me/sendMail.
scope: 'offline_access openid email Mail.Send Mail.ReadWrite', clientIdVar: 'MS_CLIENT_ID', clientSecretVar: 'MS_CLIENT_SECRET' }
};
function mailboxRedirectUri() { return SITE_URL + '/api/mailbox/callback'; }
function providerConfigured(env, key) { const p = MAILBOX_PROVIDERS[key]; return !!(p && env[p.clientIdVar] && env[p.clientSecretVar]); }
function base64UrlEncode(bytes) {
let binary = ''; const arr = new Uint8Array(bytes);
for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// Decode the id_token payload only to learn which address was connected.
function emailFromIdToken(idToken) {
try {
const part = String(idToken).split('.')[1]; if (!part) return null;
const pad = part.replace(/-/g, '+').replace(/_/g, '/');
const data = JSON.parse(atob(pad + '==='.slice((pad.length + 3) % 4)));
return data.email || data.preferred_username || data.upn || null;
} catch (e) { return null; }
}

/* ---------------------------------------------------------------------------
   Envelope encryption for stored credentials
   Every secret gets its own random data key. That key is itself encrypted with
   a master key held only as a Worker secret, so the database on its own never
   contains anything usable. Per-record keys limit the blast radius of any one
   leak, and the master key can be rotated by re-wrapping data keys without
   touching the ciphertext.
   --------------------------------------------------------------------------- */
const ENVELOPE_PREFIX = 'v1';

function bytesToB64(buf) {
const arr = new Uint8Array(buf);
let s = '';
for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
return btoa(s);
}
function b64ToBytes(str) {
const bin = atob(String(str));
const arr = new Uint8Array(bin.length);
for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
return arr;
}

async function importMasterKey(env) {
const raw = env.TOKEN_ENCRYPTION_KEY;
if (!raw) return null;
// Tolerate line wrapping, stray whitespace, base64url and missing padding -
// all normal when a key is copied out of a terminal.
let cleaned = String(raw).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
while (cleaned.length % 4 !== 0) cleaned += '=';
let bytes;
try { bytes = b64ToBytes(cleaned); }
catch (e) {
console.log('TOKEN_ENCRYPTION_KEY_BAD reason=not_base64 rawLen=' + String(raw).length + ' startsWith=' + String(raw).slice(0, 7));
return null;
}
if (bytes.length !== 32) {
console.log('TOKEN_ENCRYPTION_KEY_BAD reason=wrong_size rawLen=' + String(raw).length + ' cleanedLen=' + cleaned.length + ' decodedBytes=' + bytes.length + ' needBytes=32 startsWith=' + String(raw).slice(0, 7));
return null;
}
try {
return await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
} catch (e) { console.log('TOKEN_ENCRYPTION_KEY_BAD reason=import_failed ' + (e && e.message)); return null; }
}

function encryptionReady(env) { return !!env.TOKEN_ENCRYPTION_KEY; }

async function encryptSecret(env, plaintext) {
if (plaintext === null || plaintext === undefined || plaintext === '') return null;
const master = await importMasterKey(env);
if (!master) throw new Error('TOKEN_ENCRYPTION_KEY is missing or not a 32-byte base64 value');
const dekBytes = crypto.getRandomValues(new Uint8Array(32));
const dek = await crypto.subtle.importKey('raw', dekBytes, { name: 'AES-GCM' }, false, ['encrypt']);
const dataIv = crypto.getRandomValues(new Uint8Array(12));
const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: dataIv }, dek, new TextEncoder().encode(String(plaintext)));
const keyIv = crypto.getRandomValues(new Uint8Array(12));
const wrappedDek = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: keyIv }, master, dekBytes);
return [ENVELOPE_PREFIX, bytesToB64(keyIv), bytesToB64(wrappedDek), bytesToB64(dataIv), bytesToB64(ciphertext)].join(':');
}

async function decryptSecret(env, payload) {
if (!payload) return null;
const parts = String(payload).split(':');
// Anything not in envelope form predates this change and is still plaintext.
if (parts.length !== 5 || parts[0] !== ENVELOPE_PREFIX) return String(payload);
const master = await importMasterKey(env);
if (!master) return null;
try {
const dekBytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(parts[1]) }, master, b64ToBytes(parts[2]));
const dek = await crypto.subtle.importKey('raw', dekBytes, { name: 'AES-GCM' }, false, ['decrypt']);
const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(parts[3]) }, dek, b64ToBytes(parts[4]));
return new TextDecoder().decode(plain);
} catch (e) { return null; }
}

async function handleMailboxStatus(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const row = await pgSelectOne(env, 'user_mailboxes', 'user_id=' + pgEq(user.id) + '&select=*');
return json({ ok: true,
available: { google: providerConfigured(env, 'google'), microsoft: providerConfigured(env, 'microsoft') },
mailbox: row ? { provider: row.provider, email: row.email, status: row.status, connectedAt: row.connected_at, canRead: mailboxCanRead(row) } : null });
}
async function handleMailboxConnect(request, env) {
const user = await getSessionUser(request, env);
if (!user) return redirectTo('/?login=1');
const url = new URL(request.url);
const key = (url.searchParams.get('provider') || 'google').toLowerCase();
const provider = MAILBOX_PROVIDERS[key];
if (!provider) return redirectTo('/account?mailbox=failed');
if (!providerConfigured(env, key)) return redirectTo('/account?mailbox=not_configured');
// Fail before consent rather than storing a credential we cannot encrypt.
if (!encryptionReady(env)) return redirectTo('/account?mailbox=no_encryption_key');
const state = randomToken();
await pgInsert(env, 'oauth_states', { state: state, user_id: user.id, provider: key, redirect_to: '/account',
expires_at: new Date(Date.now() + 600000).toISOString() });
const params = new URLSearchParams({ client_id: env[provider.clientIdVar], redirect_uri: mailboxRedirectUri(),
response_type: 'code', scope: provider.scope, state: state });
if (key === 'google') { params.set('access_type', 'offline'); params.set('prompt', 'consent'); params.set('login_hint', user.email || ''); }
// Microsoft: land on the right work account even when the browser is signed
// into a personal one, and name the user so Entra pre-fills the sign-in.
if (key === 'microsoft') { params.set('prompt', 'select_account'); params.set('login_hint', user.email || ''); }
return redirectTo(provider.authUrl + '?' + params.toString());
}
// Some Microsoft 365 tenants let no one but an IT admin approve a new app.
// This sends an admin to Microsoft's consent page for clAIms; once approved,
// the user clicks Connect Outlook as normal.
async function handleMailboxAdminConsent(request, env) {
const user = await getSessionUser(request, env);
if (!user) return redirectTo('/?login=1');
if (!providerConfigured(env, 'microsoft')) return redirectTo('/account?mailbox=not_configured');
const state = randomToken();
await pgInsert(env, 'oauth_states', { state: state, user_id: user.id, provider: 'microsoft', redirect_to: '/account',
expires_at: new Date(Date.now() + 600000).toISOString() });
const params = new URLSearchParams({ client_id: env.MS_CLIENT_ID, redirect_uri: mailboxRedirectUri(),
scope: MAILBOX_PROVIDERS.microsoft.scope, state: state });
return redirectTo('https://login.microsoftonline.com/organizations/v2.0/adminconsent?' + params.toString());
}
// Entra error codes that mean "an admin has to approve this app first".
function msNeedsAdminConsent(error, description) {
const d = String(description || '');
return /AADSTS65001|AADSTS90094|AADSTS650052|admin consent|administrator/i.test(d) || error === 'consent_required';
}
async function handleMailboxCallback(request, env) {
const url = new URL(request.url);
const code = url.searchParams.get('code'); const state = url.searchParams.get('state');
// Return leg of the Microsoft admin-consent page: no code, just the verdict.
if (url.searchParams.has('admin_consent')) {
if (state) { try { await pgDelete(env, 'oauth_states', 'state=' + pgEq(state)); } catch (e) {} }
return redirectTo('/account?mailbox=' + (String(url.searchParams.get('admin_consent')).toLowerCase() === 'true' ? 'admin_ok' : 'admin_declined'));
}
const oauthError = url.searchParams.get('error');
if (oauthError) {
const desc = url.searchParams.get('error_description') || '';
console.log('MAILBOX_CONSENT_ERROR error=' + oauthError + ' description=' + desc.slice(0, 200));
if (msNeedsAdminConsent(oauthError, desc)) return redirectTo('/account?mailbox=admin_consent');
return redirectTo('/account?mailbox=declined');
}
if (!code || !state) return redirectTo('/account?mailbox=failed');
const st = await pgSelectOne(env, 'oauth_states', 'state=' + pgEq(state) + '&select=*');
if (!st) return redirectTo('/account?mailbox=failed');
await pgDelete(env, 'oauth_states', 'state=' + pgEq(state));
if (new Date(st.expires_at) < new Date()) return redirectTo('/account?mailbox=expired');
const provider = MAILBOX_PROVIDERS[st.provider];
if (!provider) return redirectTo('/account?mailbox=failed');
let tokens;
try {
const res = await fetch(provider.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
body: new URLSearchParams({ code: code, client_id: env[provider.clientIdVar], client_secret: env[provider.clientSecretVar],
redirect_uri: mailboxRedirectUri(), grant_type: 'authorization_code' }).toString() });
const raw = await res.text();
try { tokens = JSON.parse(raw); } catch (e) { tokens = null; }
if (!res.ok || !tokens) {
// Log the provider's own error - never the tokens themselves.
console.log('MAILBOX_TOKEN_EXCHANGE_FAILED status=' + res.status
+ ' error=' + ((tokens && tokens.error) || 'unparseable')
+ ' description=' + ((tokens && tokens.error_description) || raw.slice(0, 300))
+ ' redirect_uri=' + mailboxRedirectUri()
+ ' client_id_tail=' + String(env[provider.clientIdVar] || '').slice(-14)
+ ' secret_len=' + String(env[provider.clientSecretVar] || '').length);
return redirectTo('/account?mailbox=token_failed');
}
} catch (e) {
console.log('MAILBOX_TOKEN_EXCHANGE_THREW ' + (e && e.message));
return redirectTo('/account?mailbox=token_failed');
}
const owner = await pgSelectOne(env, 'users', 'id=' + pgEq(st.user_id) + '&select=id,tenant_id,email');
if (!owner) return redirectTo('/account?mailbox=failed');
// Validate the key before encrypting so a bad value is a message, not a 500.
if (!(await importMasterKey(env))) return redirectTo('/account?mailbox=no_encryption_key');
const record = { user_id: owner.id, tenant_id: owner.tenant_id, provider: st.provider,
email: emailFromIdToken(tokens.id_token) || owner.email,
access_token: await encryptSecret(env, tokens.access_token), refresh_token: await encryptSecret(env, tokens.refresh_token),
expires_at: new Date(Date.now() + ((Number(tokens.expires_in) || 3600) * 1000)).toISOString(),
scope: tokens.scope || provider.scope, status: 'connected', last_error: null, updated_at: new Date().toISOString() };
const existing = await pgSelectOne(env, 'user_mailboxes', 'user_id=' + pgEq(owner.id) + '&select=id,refresh_token');
if (existing) {
// Re-consent may omit the refresh token; keep the one already held.
if (!record.refresh_token) record.refresh_token = existing.refresh_token;
await pgUpdate(env, 'user_mailboxes', 'id=' + pgEq(existing.id), record);
} else { await pgInsert(env, 'user_mailboxes', record); }
return redirectTo('/account?mailbox=connected');
}
async function handleMailboxDisconnect(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
await pgDelete(env, 'user_mailboxes', 'user_id=' + pgEq(user.id));
return json({ ok: true });
}

// Refresh the access token when it is close to expiry.
async function mailboxAccessToken(env, mailbox) {
const provider = MAILBOX_PROVIDERS[mailbox.provider];
if (!provider) return null;
const currentAccess = await decryptSecret(env, mailbox.access_token);
if (currentAccess && mailbox.expires_at && (new Date(mailbox.expires_at).getTime() - Date.now() > 120000)) return currentAccess;
const refreshToken = await decryptSecret(env, mailbox.refresh_token);
if (!refreshToken) return null;
try {
const res = await fetch(provider.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
body: new URLSearchParams({ refresh_token: refreshToken, client_id: env[provider.clientIdVar],
client_secret: env[provider.clientSecretVar], grant_type: 'refresh_token' }).toString() });
const data = await res.json();
if (!res.ok || !data.access_token) {
await pgUpdate(env, 'user_mailboxes', 'id=' + pgEq(mailbox.id), { status: 'needs_reconnect',
last_error: (data && (data.error_description || data.error)) || 'Token refresh failed', updated_at: new Date().toISOString() });
return null;
}
await pgUpdate(env, 'user_mailboxes', 'id=' + pgEq(mailbox.id), { access_token: await encryptSecret(env, data.access_token),
expires_at: new Date(Date.now() + ((Number(data.expires_in) || 3600) * 1000)).toISOString(),
status: 'connected', last_error: null, updated_at: new Date().toISOString() });
return data.access_token;
} catch (e) { return null; }
}
// RFC 2822 message for the Gmail API.
// Normalises a CC value (string or array) into a clean, de-duplicated list.
// Anything without an "@" is dropped, the To address is never duplicated into
// CC, and the list is capped so one request cannot fan out to a mailing list.
function parseCcList(raw, excludeTo) {
const parts = Array.isArray(raw) ? raw : String(raw || '').split(/[,;]/);
const skip = String(excludeTo || '').trim().toLowerCase();
const seen = {};
const out = [];
for (let i = 0; i < parts.length; i++) {
const addr = String(parts[i] || '').trim();
if (!addr || addr.indexOf('@') === -1) continue;
const key = addr.toLowerCase();
if (key === skip || seen[key]) continue;
seen[key] = true;
out.push(addr);
if (out.length >= 10) break;
}
return out;
}
function mimeHeaderSafe(v) { return String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim(); }
function mimeEncodeSubject(v) {
const clean = mimeHeaderSafe(v);
if (/^[\x20-\x7E]*$/.test(clean)) return clean;
const bytes = new TextEncoder().encode(clean);
let bin = ''; for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
return '=?UTF-8?B?' + btoa(bin) + '?=';
}
function bytesToBase64(bytes) {
const arr = new Uint8Array(bytes); let binary = '';
for (let i = 0; i < arr.length; i += 0x8000) binary += String.fromCharCode.apply(null, arr.subarray(i, i + 0x8000));
return btoa(binary);
}
// Files the team chose to send with a message: the account's stored documents,
// pulled from storage and handed to whichever sender carries the email.
// Capped at 20MB in total so Gmail (25MB raw) and Resend (40MB) both accept it.
const ATTACH_TOTAL_LIMIT = 20 * 1024 * 1024;
// The invoice as IES / QuickBooks renders it, as a PDF. Fetched live from the
// company file the invoice came from (accounts.integration_id + external_id),
// so it is always the current copy and nothing is stored twice. Used for the
// "Invoice PDF (IES)" row on every invoice and attached to every email that
// goes out about the invoice, manual or automated.
async function qboInvoicePdf(env, account) {
if (!account || !account.integration_id || !account.external_id) return null;
let conn = null;
try { conn = (await qboLoadConns(env, 'tenant_id=' + pgEq(account.tenant_id) + '&id=' + pgEq(account.integration_id)))[0] || null; } catch (e) { conn = null; }
if (!conn || !conn.cfg || !conn.cfg.realmId) return null;
const prefix = qboExtPrefix(conn);
const ext = String(account.external_id);
if (ext.indexOf(prefix) !== 0) return null;
const qboId = ext.slice(prefix.length).replace(/[^0-9]/g, '');
if (!qboId) return null;
let bytes = null;
for (let attempt = 0; attempt < 2 && !bytes; attempt++) {
const token = await qboAccessToken(env, conn);
const url = qboApiBase(env) + '/v3/company/' + encodeURIComponent(conn.cfg.realmId) + '/invoice/' + encodeURIComponent(qboId) + '/pdf?minorversion=' + QBO_MINOR_VERSION;
const res = await fetch(url, { headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/pdf' } });
if (res.status === 401 && attempt === 0) { conn._access = null; conn.cfg.accessExpiresAt = null; continue; }
if (!res.ok) return null;
bytes = new Uint8Array(await res.arrayBuffer());
}
if (!bytes || !bytes.length) return null;
const num = account.invoice_number || ('INV-' + (10000 + Number(account.id)));
const filename = ('Invoice ' + num + ' - ' + String(account.customer_name || 'customer')).replace(/[^A-Za-z0-9 ._()-]+/g, '_').slice(0, 120) + '.pdf';
return { bytes: bytes, filename: filename, contentType: 'application/pdf' };
}
// The IES / QuickBooks company file an invoice lives in, and its id there.
async function qboInvoiceLink(env, account) {
if (!account || !account.integration_id || !account.external_id) return null;
let conn = null;
try { conn = (await qboLoadConns(env, 'tenant_id=' + pgEq(account.tenant_id) + '&id=' + pgEq(account.integration_id)))[0] || null; } catch (e) { conn = null; }
if (!conn || !conn.cfg || !conn.cfg.realmId) return null;
const prefix = qboExtPrefix(conn);
const ext = String(account.external_id);
if (ext.indexOf(prefix) !== 0) return null;
const qboId = ext.slice(prefix.length).replace(/[^0-9]/g, '');
return qboId ? { conn: conn, qboId: qboId } : null;
}
// Files the team attached to the invoice inside IES (the Attachments box on
// the invoice in QuickBooks). Listed live from the company file so what was
// uploaded there is on the invoice here too - read-only: they are managed in
// IES, and clAIms' own uploads sit beside them. Ids are "ies-<file>-<id>".
function iesDocId(integrationId, attachableId) { return 'ies-' + integrationId + '-' + attachableId; }
function parseIesDocId(id) { const m = /^ies-([0-9]+)-([0-9]+)$/.exec(String(id || '')); return m ? { integrationId: m[1], attachableId: m[2] } : null; }
function isIesDocId(id) { return !!parseIesDocId(id); }
async function qboInvoiceAttachments(env, account) {
const link = await qboInvoiceLink(env, account);
if (!link) return [];
const rows = await qboQuery(env, link.conn, 'Attachable', "AttachableRef.EntityRef.Type = 'Invoice' AND AttachableRef.EntityRef.value = " + qboQuote(link.qboId), 1, 100);
return (rows || []).filter(function (r) { return r && r.Id && r.FileName; }).map(function (r) {
return {
id: iesDocId(link.conn.id, r.Id), accountId: account.id, name: String(r.FileName).slice(0, 200), kind: 'IES attachment', label: r.Note ? String(r.Note).slice(0, 120) : null,
contentType: r.ContentType || null, size: r.Size || null, createdAt: (r.MetaData && r.MetaData.CreateTime) || null, auto: true, source: 'ies', readonly: true
};
});
}
// A fresh, short-lived download link for one IES attachment (the token on the
// company file authorises it; the link itself needs no sign-in).
async function qboAttachmentDownloadUrl(env, tenantId, integrationId, attachableId) {
const conn = (await qboLoadConns(env, 'tenant_id=' + pgEq(tenantId) + '&id=' + pgEq(integrationId)))[0] || null;
if (!conn || !conn.cfg || !conn.cfg.realmId) return null;
for (let attempt = 0; attempt < 2; attempt++) {
const token = await qboAccessToken(env, conn);
const url = qboApiBase(env) + '/v3/company/' + encodeURIComponent(conn.cfg.realmId) + '/download/' + encodeURIComponent(String(attachableId).replace(/[^0-9]/g, '')) + '?minorversion=' + QBO_MINOR_VERSION;
const res = await fetch(url, { headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'text/plain' } });
if (res.status === 401 && attempt === 0) { conn._access = null; conn.cfg.accessExpiresAt = null; continue; }
if (!res.ok) return null;
const text = (await res.text()).trim().replace(/^"|"$/g, '');
return /^https:\/\//i.test(text) ? text : null;
}
return null;
}
// Attachment entries for the IES attachments the sender ticked, each checked
// against the accounts the message is about so an id from another file or
// invoice can never ride along.
async function iesSendAttachments(env, user, accounts, documentIds, alreadyBytes) {
const wanted = (Array.isArray(documentIds) ? documentIds : []).map(parseIesDocId).filter(Boolean).slice(0, 10);
const attachments = []; const skipped = []; let total = Number(alreadyBytes || 0);
if (!wanted.length) return { attachments: attachments, skipped: skipped, bytes: total };
const byFile = {};
for (const a of (accounts || [])) {
if (!a || !a.integration_id) continue;
if (!byFile[String(a.integration_id)]) { try { byFile[String(a.integration_id)] = await qboInvoiceAttachments(env, a); } catch (e) { byFile[String(a.integration_id)] = []; } }
else { try { (await qboInvoiceAttachments(env, a)).forEach(function (d) { byFile[String(a.integration_id)].push(d); }); } catch (e) {} }
}
for (const w of wanted) {
const doc = (byFile[w.integrationId] || []).find(function (d) { return d.id === iesDocId(w.integrationId, w.attachableId); });
if (!doc) { skipped.push('IES attachment ' + w.attachableId); continue; }
try {
const url = await qboAttachmentDownloadUrl(env, user.tenant_id, w.integrationId, w.attachableId);
if (!url) { skipped.push(doc.name); continue; }
const res = await fetch(url);
if (!res.ok) { skipped.push(doc.name); continue; }
const bytes = await res.arrayBuffer();
if (total + bytes.byteLength > ATTACH_TOTAL_LIMIT) { skipped.push(doc.name); continue; }
total += bytes.byteLength;
attachments.push({ filename: doc.name, contentType: doc.contentType || 'application/octet-stream', base64: bytesToBase64(bytes), source: 'ies', documentId: doc.id, accountId: doc.accountId });
} catch (e) { skipped.push(doc.name); }
}
return { attachments: attachments, skipped: skipped, bytes: total };
}
// GET /api/accounts/ies-raw?id=<account id> (admins): the invoice exactly as
// IES / QuickBooks returns it, for support - which custom fields, memos and
// flags the company file actually carries.
async function handleInvoiceIesRaw(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
const id = new URL(request.url).searchParams.get('id');
const account = await accountForUser(env, user, id);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
const full = await pgSelectOne(env, 'accounts', 'id=' + pgEq(account.id) + '&select=id,tenant_id,integration_id,external_id');
const link = await qboInvoiceLink(env, full);
if (!link) return json({ ok: false, error: 'Not an IES invoice' }, 404);
const data = await qboGet(env, link.conn, 'invoice/' + encodeURIComponent(link.qboId));
return json({ ok: true, invoice: data.Invoice || data });
}
// GET /api/accounts/invoice-pdf?id=<account id>: streams the IES PDF to the
// browser (inline, so it opens in a tab). Scoped like every other account read.
async function handleInvoicePdf(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const id = new URL(request.url).searchParams.get('id');
const account = await accountForUser(env, user, id);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
const full = await pgSelectOne(env, 'accounts', 'id=' + pgEq(account.id) + '&select=id,tenant_id,integration_id,external_id,invoice_number,customer_name');
let pdf = null;
try { pdf = await qboInvoicePdf(env, full); } catch (e) { pdf = null; }
if (!pdf) return json({ ok: false, error: 'This invoice has no PDF in IES (it may have been entered by hand, or the IES connection needs attention).' }, 404);
return new Response(pdf.bytes, { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="' + pdf.filename.replace(/"/g, '') + '"', 'Cache-Control': 'private, max-age=300' } });
}
// Attachment entries (filename/base64) for the IES PDFs of the given accounts,
// kept within the email size limit; up to `max` invoices.
// opts.all: every invoice given, in statement order (oldest first), and an
// invoice whose PDF would push the email past the size limit is skipped so
// the smaller ones after it still ride along; the skipped invoice numbers
// come back on the array as .skipped. Without opts.all: the `max` largest
// open balances, stopping at the limit.
async function qboInvoicePdfAttachments(env, accounts, max, existingBytes, opts) {
const out = []; out.skipped = []; let total = existingBytes || 0;
const bal = function (a) { return Number(a.amount || 0) - Number(a.paid_amount || 0); };
const all = !!(opts && opts.all);
const list = all
? (accounts || []).slice().sort(function (x, y) { return String(x.invoiced_at || '').localeCompare(String(y.invoiced_at || '')) || String(x.invoice_number || '').localeCompare(String(y.invoice_number || ''), undefined, { numeric: true }); })
: (accounts || []).slice().sort(function (x, y) { return bal(y) - bal(x); }).slice(0, max || 10);
for (const a of list) {
let pdf = null;
try { pdf = await qboInvoicePdf(env, a); } catch (e) { pdf = null; }
if (!pdf) continue;
if (total + pdf.bytes.byteLength > ATTACH_TOTAL_LIMIT) {
if (all) { out.skipped.push(String(a.invoice_number || a.id)); continue; }
break;
}
total += pdf.bytes.byteLength;
out.push({ filename: pdf.filename, contentType: 'application/pdf', base64: bytesToBase64(pdf.bytes), source: 'ies_pdf', accountId: a.id });
}
return out;
}
// One line for the email when invoice copies had to be left off for size.
function iesSkippedLine(skipped) {
if (!skipped || !skipped.length) return '';
return 'Invoice ' + (skipped.length === 1 ? 'copy' : 'copies') + ' for ' + skipped.map(function (n) { return '#' + n; }).join(', ') + ' could not be attached because of the email size limit. Reply to this email and we will send ' + (skipped.length === 1 ? 'it' : 'them') + ' separately.';
}
// What rode along with a message, kept on its comm row so "Messages sent"
// can list it: name, size, where it came from, and an id to open it again.
function attachmentManifest(attachments) {
return (attachments || []).map(function (a) {
const size = a.bytes != null ? Number(a.bytes) : Math.floor(String(a.base64 || '').length * 3 / 4);
const m = { name: String(a.filename || 'attachment').slice(0, 200), size: size, kind: a.source || 'file' };
if (a.documentId) m.documentId = a.documentId;
if (a.statementId) m.statementId = a.statementId;
if (a.accountId) m.accountId = a.accountId;
return m;
});
}
// accountId may be one id or a list (a statement covers several invoices);
// alreadyBytes counts attachments added before these so the total stays
// under the limit.
async function loadSendAttachments(env, user, accountId, documentIds, alreadyBytes) {
const all = (Array.isArray(documentIds) ? documentIds : []).map(function (v) { return String(v); });
const ids = all.filter(function (v) { return /^[0-9]+$/.test(v); }).slice(0, 10);
const iesIds = all.filter(isIesDocId);
if (!ids.length && !iesIds.length) return { attachments: [], skipped: [] };
const acctIds = (Array.isArray(accountId) ? accountId : [accountId]).map(function (v) { return String(v); }).filter(function (v) { return /^[0-9]+$/.test(v); });
if (!acctIds.length) return { attachments: [], skipped: [] };
const acctFilter = acctIds.length === 1 ? '&account_id=' + pgEq(acctIds[0]) : '&account_id=in.(' + acctIds.join(',') + ')';
const rows = ids.length ? (await pgSelect(env, 'documents', 'tenant_id=' + pgEq(user.tenant_id) + acctFilter + '&id=in.(' + ids.join(',') + ')&select=id,account_id,file_name,content_type,size_bytes,storage_path') || []) : [];
const attachments = []; const skipped = []; let total = Number(alreadyBytes || 0);
if (iesIds.length) {
// IES attachments ticked in the draft, checked against these invoices.
const accts = await pgSelect(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + '&id=in.(' + acctIds.join(',') + ')&select=id,tenant_id,integration_id,external_id') || [];
const ies = await iesSendAttachments(env, user, accts, iesIds, total);
ies.attachments.forEach(function (a) { attachments.push(a); }); ies.skipped.forEach(function (n) { skipped.push(n); }); total = ies.bytes;
}
for (const row of rows) {
const size = Number(row.size_bytes || 0);
if (total + size > ATTACH_TOTAL_LIMIT) { skipped.push(row.file_name); continue; }
try {
const res = await fetch(env.SUPABASE_URL + '/storage/v1/object/' + DOC_BUCKET + '/' + row.storage_path, {
headers: { 'apikey': env.SUPABASE_SERVICE_KEY, 'Authorization': 'Bearer ' + env.SUPABASE_SERVICE_KEY } });
if (!res.ok) { skipped.push(row.file_name); continue; }
const bytes = await res.arrayBuffer();
if (total + bytes.byteLength > ATTACH_TOTAL_LIMIT) { skipped.push(row.file_name); continue; }
total += bytes.byteLength;
attachments.push({ filename: row.file_name || ('document-' + row.id), contentType: row.content_type || 'application/octet-stream', base64: bytesToBase64(bytes), source: 'document', documentId: row.id, accountId: row.account_id });
} catch (e) { skipped.push(row.file_name); }
}
return { attachments: attachments, skipped: skipped };
}
function buildMimeMessage(fromName, fromEmail, to, subject, html, cc, attachments, headers) {
const CRLF = String.fromCharCode(13) + String.fromCharCode(10);
const lines = [
'From: "' + mimeHeaderSafe(fromName).replace(/"/g, '') + '" <' + mimeHeaderSafe(fromEmail) + '>',
'To: ' + (Array.isArray(to) ? to.map(mimeHeaderSafe).join(', ') : mimeHeaderSafe(to))
];
if (cc && cc.length) lines.push('Cc: ' + cc.map(mimeHeaderSafe).join(', '));
lines.push('Subject: ' + mimeEncodeSubject(subject));
// Threading headers (Message-ID, In-Reply-To, References) so every later
// email on the same invoice or account lands in the same conversation.
Object.keys(headers || {}).forEach(function (k) { if (headers[k]) lines.push(k + ': ' + mimeHeaderSafe(headers[k])); });
lines.push('MIME-Version: 1.0');
if (!attachments || !attachments.length) {
lines.push('Content-Type: text/html; charset=UTF-8');
return lines.join(CRLF) + CRLF + CRLF + html;
}
const boundary = 'clms_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
lines.push('Content-Type: multipart/mixed; boundary="' + boundary + '"');
const parts = [
'--' + boundary, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: 8bit', '', html
];
attachments.forEach(function (a) {
const name = String(a.filename || 'attachment').replace(/[\r\n"]/g, '_');
parts.push('--' + boundary);
parts.push('Content-Type: ' + a.contentType + '; name="' + name + '"');
parts.push('Content-Disposition: attachment; filename="' + name + '"');
parts.push('Content-Transfer-Encoding: base64');
parts.push('');
parts.push((a.base64.match(/.{1,76}/g) || []).join(CRLF));
});
parts.push('--' + boundary + '--');
return lines.join(CRLF) + CRLF + CRLF + parts.join(CRLF);
}
/* ---------------------------------------------------------------------------
   Inbound replies
   Every 5 minutes, each connected mailbox that granted read access is checked
   for new inbox messages. A message is a reply to clAIms when it sits on a
   thread clAIms started (Gmail thread / Outlook conversation of the mailbox
   that sent it) or its References / In-Reply-To cite one of our Message-IDs.
   The reply is logged on the invoice (or every open invoice on the customer
   account for statement threads): Response Summary (AI), Responded, Last
   Contact, a note with the full text, and the activity feed - with nobody
   pasting anything. Processed messages are recorded in inbound_replies so
   each one is handled once.
   --------------------------------------------------------------------------- */
function mailboxCanRead(mb) {
const sc = String((mb && mb.scope) || '');
return mb && mb.provider === 'google' ? sc.indexOf('gmail.readonly') !== -1 || sc.indexOf('gmail.modify') !== -1 : sc.indexOf('Mail.Read') !== -1;
}
// The new part of a reply: quoted history and signatures stripped.
// A reply note is: lead line ("Reply received from <who> - "<subject>" ..."),
// an optional "Summary: ..." line, a blank line, then the email itself.
function replyNoteParts(body) {
const t = String(body || '').replace(/\r/g, '');
const cut = t.indexOf('\n\n');
const head = (cut !== -1 ? t.slice(0, cut) : t).split('\n');
let lead = head[0] || '', summary = '';
head.slice(1).forEach(function (l) { const m = l.match(/^Summary:\s*(.*)$/); if (m) summary = m[1].trim(); });
if (lead.slice(-1) === ':') lead = lead.slice(0, -1);
const text = (cut !== -1 ? t.slice(cut + 2) : '').replace(/^\s*\[image:[^\]]*\]\s*$/gim, '').replace(/\n{3,}/g, '\n\n').trim();
const fm = lead.match(/\bfrom\s+(.+?)\s+-\s+"/) || lead.match(/\bfrom\s+(.+?)(?:\s+-\s+covers|$)/);
const sender = fm ? fm[1].replace(/\s*<[^>]*>\s*/g, ' ').trim() : '';
return { lead: lead, summary: summary, text: text, sender: sender, viaStatement: /^reply to account statement/i.test(lead) };
}
function replyBodyClean(text) {
const lines = String(text || '').replace(/\r/g, '').split('\n');
const out = [];
for (const ln of lines) {
if (/^\s*>/.test(ln)) continue;
if (/^\s*On .{4,120} wrote:\s*$/.test(ln) || /^-{2,}\s*Original Message\s*-{2,}/i.test(ln) || /^\s*From:(\s.+)?$/.test(ln) && out.length > 0 || /^_{10,}$/.test(ln)) break;
if (/^\s*\[image:[^\]]*\]\s*$/i.test(ln)) continue;
out.push(ln);
}
return out.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 6000);
}
function b64UrlDecodeText(v) {
try { const b = String(v || '').replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(b + '==='.slice(0, (4 - b.length % 4) % 4)); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return new TextDecoder().decode(bytes); } catch (e) { return ''; }
}
function gmailHeader(msg, name) {
const hs = (msg && msg.payload && msg.payload.headers) || [];
const h = hs.find(function (x) { return String(x.name || '').toLowerCase() === name.toLowerCase(); });
return h ? String(h.value || '') : '';
}
function gmailBodyText(msg) {
let plain = '', html = '';
const walk = function (part) {
if (!part) return;
const mime = String(part.mimeType || '');
if (part.body && part.body.data) {
if (mime === 'text/plain' && !plain) plain = b64UrlDecodeText(part.body.data);
else if (mime === 'text/html' && !html) html = b64UrlDecodeText(part.body.data);
}
(part.parts || []).forEach(walk);
};
walk(msg && msg.payload);
return plain || htmlToText(html);
}
function messageIdsIn(text) { return (String(text || '').match(/<[^<>\s]+>/g) || []); }
async function inboundAlreadySeen(env, mb, providerMessageId) {
try { return !!(await pgSelectOne(env, 'inbound_replies', 'mailbox_email=' + pgEq(mb.email) + '&provider_message_id=' + pgEq(providerMessageId) + '&select=id')); } catch (e) { return true; }
}
async function inboundSince(env, mb) {
try {
const last = await pgSelectOne(env, 'inbound_replies', 'mailbox_email=' + pgEq(mb.email) + '&select=received_at&order=received_at.desc&limit=1');
if (last && last.received_at) return new Date(new Date(last.received_at).getTime() - 2 * 3600000);
} catch (e) {}
return new Date(Date.now() - 2 * 86400000);
}
// A message clAIms sent itself (its own <clms-...> Message-ID, or one
// recorded on a thread as ours) is never a customer reply - even when it
// landed in this inbox because the user sent it to their own address.
function inboundIsOurs(threads, messageId, info) {
const id = String(messageId || '').trim();
if (id) {
if (/^<clms-/i.test(id)) return true;
for (const t of threads) { if (t.first_message_id === id || t.last_message_id === id) return true; }
}
if (!info) return false;
// Gmail and Outlook replace the Message-ID on mail sent through their APIs,
// so clAIms' own send can come back under an id it never generated. It is
// still recognisable: the mailbox's provider id for it was recorded on the
// thread; and when it came from the mailbox's own address, a real reply
// always carries an In-Reply-To (a first follow-up has none), and a reply
// written by a person never points at a clAIms-generated <clms-...> id,
// because the provider rewrote that id before anyone else saw it.
if (info.claimsSent) return true;
if (info.providerMessageId) { for (const t of threads) { if (t.last_provider_message_id && String(t.last_provider_message_id) === String(info.providerMessageId)) return true; } }
const fromSelf = !!(info.from && info.mailboxEmail && String(info.from).toLowerCase().indexOf(String(info.mailboxEmail).toLowerCase()) !== -1);
if (fromSelf) {
const inReplyTo = String(info.inReplyTo || '').trim();
if (!inReplyTo && !String(info.references || '').trim()) return true;
if (/^<clms-/i.test(inReplyTo)) return true;
// A clAIms send replies to the id clAIms itself recorded as the thread's
// latest message (its own <clms-...> id or a logged customer reply), and
// every such id is in references_list. A person replying to a clAIms send
// from the same mailbox replies to the provider-rewritten id instead,
// which clAIms never recorded.
for (const t of threads) { if (Array.isArray(t.references_list) && t.references_list.indexOf(inReplyTo) !== -1) return true; }
}
return false;
}
// Which clAIms thread (if any) an inbox message belongs to.
function inboundMatch(threads, mb, providerThreadId, headerIds) {
const ids = {}; (headerIds || []).forEach(function (id) { ids[id] = true; });
for (const t of threads) {
if (providerThreadId && t.provider_thread_id && t.mailbox_email && String(t.mailbox_email).toLowerCase() === String(mb.email).toLowerCase() && String(t.provider_thread_id) === String(providerThreadId)) return t;
const known = [t.first_message_id, t.last_message_id].concat(Array.isArray(t.references_list) ? t.references_list : []);
if (known.some(function (id) { return id && ids[id]; })) return t;
}
return null;
}
async function inboundAccountsFor(env, thread) {
const key = String(thread.thread_key || '');
if (key.indexOf('inv:') === 0) {
const a = await pgSelectOne(env, 'accounts', 'id=' + pgEq(key.slice(4)) + '&tenant_id=' + pgEq(thread.tenant_id) + '&select=*');
return a ? [a] : [];
}
if (key.indexOf('acct:') === 0) {
// A reply on the account-statement thread belongs to every invoice that
// was on a statement to this customer; if none is on record (older data),
// every open invoice of the customer.
const parts = key.slice(5).split('|');
const ck = parts[0]; const office = parts[1] || '';
const rows = await pgSelectAll(env, 'accounts', 'tenant_id=' + pgEq(thread.tenant_id) + '&status=in.(' + CADENCE_OPEN_STATUSES.join(',') + ')&select=*') || [];
const mine = rows.filter(function (a) { return customerKey(a.customer_name) === ck && (!office || String(a.office || '').toLowerCase() === office); });
if (!mine.length) return [];
try {
const ids = mine.map(function (a) { return a.id; });
const onStmt = {}; let got = 0;
for (let i = 0; i < ids.length; i += 200) {
const comms = await pgSelect(env, 'invoice_comms', 'tenant_id=' + pgEq(thread.tenant_id) + '&kind=in.(manual_statement,statement)&status=eq.sent&account_id=in.(' + ids.slice(i, i + 200).join(',') + ')&select=account_id') || [];
comms.forEach(function (c) { onStmt[String(c.account_id)] = 1; got++; });
}
if (got) return mine.filter(function (a) { return onStmt[String(a.id)]; });
} catch (e) {}
return mine;
}
return [];
}
async function inboundRecord(env, mb, thread, msg) {
// msg: { providerMessageId, messageId, from, subject, receivedAt, text }
const accounts = await inboundAccountsFor(env, thread);
if (!accounts.length) return false;
// The same reply lands in every connected mailbox that was on the thread
// (the manager's and a coordinator's, say). Its Message-ID is the same in
// each, so a reply already recorded from another mailbox is not recorded again.
if (msg.messageId) {
try {
const dup = await pgSelectOne(env, 'inbound_replies', 'tenant_id=' + pgEq(thread.tenant_id) + '&message_id=' + pgEq(String(msg.messageId).slice(0, 300)) + '&select=id');
if (dup) return false;
} catch (e) {}
}
try {
await pgInsert(env, 'inbound_replies', { tenant_id: thread.tenant_id, mailbox_email: mb.email, provider: mb.provider, provider_message_id: msg.providerMessageId, message_id: msg.messageId || null, thread_key: thread.thread_key, from_email: String(msg.from || '').slice(0, 200), subject: String(msg.subject || '').slice(0, 300), received_at: msg.receivedAt, body_text: String(msg.text || '').slice(0, 6000), account_ids: accounts.map(function (a) { return a.id; }) });
} catch (e) { return false; } // already recorded (unique) or table missing
const text = replyBodyClean(msg.text) || String(msg.subject || '').trim();
const when = new Date(msg.receivedAt);
const day = isNaN(when.getTime()) ? new Date().toISOString().slice(0, 10) : when.toISOString().slice(0, 10);
const result = await summarizeReplyText(env, text, accounts[0]);
const fromLabel = String(msg.from || '').replace(/[<>]/g, '').trim();
// A reply on the account thread answers the account-statement outreach
// (Accounts tab); it is written on every invoice that statement covered,
// each one individually, and flagged so the dashboard can show it as such.
const viaStatement = String(thread.thread_key || '').indexOf('acct:') === 0;
const invNos = accounts.map(function (a) { return a.invoice_number || ('#' + a.id); });
const lead = viaStatement
? 'Reply to account statement outreach (Accounts)' + (fromLabel ? ' from ' + fromLabel : '') + (msg.subject ? ' - "' + String(msg.subject).slice(0, 120) + '"' : '') + ' - covers ' + accounts.length + ' invoice' + (accounts.length === 1 ? '' : 's') + (accounts.length <= 12 ? ' (' + invNos.join(', ') + ')' : '')
: 'Reply received' + (fromLabel ? ' from ' + fromLabel : '') + (msg.subject ? ' - "' + String(msg.subject).slice(0, 120) + '"' : '');
for (const a of accounts) {
await pgUpdate(env, 'accounts', 'id=' + pgEq(a.id), { response_summary: result.summary, responded: 'replied', response_kind: viaStatement ? 'statement' : 'invoice', last_contact: day, updated_at: new Date().toISOString() }).catch(function () {});
await pgInsert(env, 'account_notes', { occurred_at: isNaN(when.getTime()) ? new Date().toISOString() : when.toISOString(), tenant_id: thread.tenant_id, account_id: a.id,
body: (lead + '\nSummary: ' + String(result.summary || '').replace(/\s+/g, ' ').trim() + '\n\n' + text).slice(0, 4000), author_name: 'clAIms inbox', source: 'reply' }).catch(function () {});
await logAutomationActivity(env, thread.tenant_id, a, 'response', (viaStatement ? 'Reply to account statement outreach received' : 'Reply received automatically') + (fromLabel ? ' from ' + fromLabel : '') + ' (' + mb.email + ' inbox): ' + result.summary);
}
// The customer's message is now the latest on the thread, so the next send
// replies to it and stays in the same conversation.
if (msg.messageId) {
const refs = (Array.isArray(thread.references_list) ? thread.references_list : []).concat([msg.messageId]).slice(-25);
try { await pgUpdate(env, 'email_threads', 'id=' + pgEq(thread.id), { last_message_id: msg.messageId, references_list: refs, updated_at: new Date().toISOString() }); } catch (e) {}
}
return true;
}
async function inboundSweepGmail(env, mb, token, threads) {
const since = await inboundSince(env, mb);
// Every inbox message on a clAIms thread counts, including ones the user
// sent to themselves (a customer contact that is their own address, or a
// test): only messages clAIms itself sent are left out, by their Message-ID.
const q = 'in:inbox after:' + Math.floor(since.getTime() / 1000);
const lr = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=60&q=' + encodeURIComponent(q), { headers: { 'Authorization': 'Bearer ' + token } });
if (!lr.ok) { console.log('INBOUND_LIST_FAILED google ' + lr.status); return 0; }
const list = (await lr.json()).messages || [];
let handled = 0;
for (const m of list) {
if (await inboundAlreadySeen(env, mb, m.id)) continue;
const mr = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/' + m.id + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=In-Reply-To&metadataHeaders=References&metadataHeaders=X-Claims-Sent', { headers: { 'Authorization': 'Bearer ' + token } });
if (!mr.ok) continue;
const meta = await mr.json();
const ownId = messageIdsIn(gmailHeader(meta, 'Message-ID'))[0] || null;
if (inboundIsOurs(threads, ownId, { providerMessageId: m.id, claimsSent: !!gmailHeader(meta, 'X-Claims-Sent'), from: gmailHeader(meta, 'From'), mailboxEmail: mb.email, inReplyTo: messageIdsIn(gmailHeader(meta, 'In-Reply-To'))[0] || '', references: gmailHeader(meta, 'References') })) continue;
const headerIds = messageIdsIn(gmailHeader(meta, 'In-Reply-To') + ' ' + gmailHeader(meta, 'References'));
const thread = inboundMatch(threads, mb, meta.threadId, headerIds);
if (!thread) continue;
const fr = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/' + m.id + '?format=full', { headers: { 'Authorization': 'Bearer ' + token } });
if (!fr.ok) continue;
const full = await fr.json();
const ok = await inboundRecord(env, mb, thread, {
providerMessageId: m.id, messageId: (messageIdsIn(gmailHeader(full, 'Message-ID'))[0] || null),
from: gmailHeader(full, 'From'), subject: gmailHeader(full, 'Subject'),
receivedAt: full.internalDate ? new Date(Number(full.internalDate)).toISOString() : new Date().toISOString(),
text: gmailBodyText(full)
});
if (ok) handled++;
}
return handled;
}
async function inboundSweepOutlook(env, mb, token, threads) {
const since = await inboundSince(env, mb);
const gh = { 'Authorization': 'Bearer ' + token };
const url = 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=60&$orderby=receivedDateTime desc&$filter=' + encodeURIComponent('receivedDateTime ge ' + since.toISOString()) + '&$select=id,conversationId,internetMessageId,from,subject,receivedDateTime,internetMessageHeaders';
const lr = await fetch(url, { headers: gh });
if (!lr.ok) { console.log('INBOUND_LIST_FAILED microsoft ' + lr.status); return 0; }
const list = (await lr.json()).value || [];
let handled = 0;
for (const m of list) {
const fromAddr = m.from && m.from.emailAddress ? String(m.from.emailAddress.address || '') : '';
const hdrOf = function (name) { return (m.internetMessageHeaders || []).filter(function (h) { return String(h.name || '').toLowerCase() === name; }).map(function (h) { return h.value; }).join(' '); };
if (inboundIsOurs(threads, m.internetMessageId, { providerMessageId: m.id, claimsSent: !!hdrOf('x-claims-sent'), from: fromAddr, mailboxEmail: mb.email, inReplyTo: messageIdsIn(hdrOf('in-reply-to'))[0] || '', references: hdrOf('references') })) continue;
if (await inboundAlreadySeen(env, mb, m.id)) continue;
const hdrs = (m.internetMessageHeaders || []).filter(function (h) { return /^(in-reply-to|references)$/i.test(h.name || ''); }).map(function (h) { return h.value; }).join(' ');
const thread = inboundMatch(threads, mb, m.conversationId, messageIdsIn(hdrs));
if (!thread) continue;
const br = await fetch('https://graph.microsoft.com/v1.0/me/messages/' + encodeURIComponent(m.id) + '?$select=uniqueBody,body', { headers: Object.assign({ 'Prefer': 'outlook.body-content-type="text"' }, gh) });
let text = '';
if (br.ok) { const b = await br.json(); text = (b.uniqueBody && b.uniqueBody.content) || (b.body && b.body.content) || ''; if (/<[a-z][\s\S]*>/i.test(text)) text = htmlToText(text); }
const ok = await inboundRecord(env, mb, thread, {
providerMessageId: m.id, messageId: m.internetMessageId || null,
from: (m.from && m.from.emailAddress) ? ((m.from.emailAddress.name ? m.from.emailAddress.name + ' ' : '') + '<' + fromAddr + '>') : fromAddr,
subject: m.subject || '', receivedAt: m.receivedDateTime || new Date().toISOString(), text: text
});
if (ok) handled++;
}
return handled;
}
async function runInboundReplySweep(env) {
let mailboxes = [];
try { mailboxes = await pgSelect(env, 'user_mailboxes', 'status=' + pgEq('connected') + '&select=*') || []; } catch (e) { return; }
for (const mb of mailboxes) {
if (!mailboxCanRead(mb) || !mb.tenant_id) continue;
let threads = [];
try { threads = await pgSelect(env, 'email_threads', 'tenant_id=' + pgEq(mb.tenant_id) + '&select=*&order=updated_at.desc&limit=2000') || []; } catch (e) { threads = []; }
if (!threads.length) continue;
let token = null;
try { token = await mailboxAccessToken(env, mb); } catch (e) { token = null; }
if (!token) continue;
try {
const n = mb.provider === 'google' ? await inboundSweepGmail(env, mb, token, threads) : (mb.provider === 'microsoft' ? await inboundSweepOutlook(env, mb, token, threads) : 0);
if (n) console.log('INBOUND_REPLIES mailbox=' + mb.email + ' logged=' + n);
} catch (e) { console.log('INBOUND_SWEEP_FAILED mailbox=' + mb.email + ' ' + String(e && e.message).slice(0, 200)); }
}
}
// Manual "check now" for the signed-in user's own mailbox.
async function handleInboundCheckNow(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const mb = await mailboxForUser(env, user);
if (!mb) return json({ ok: false, error: 'Connect your email first.' }, 400);
if (!mailboxCanRead(mb)) return json({ ok: false, code: 'reconnect', error: 'Reconnect your email once to let clAIms read replies.' }, 409);
let threads = [];
try { threads = await pgSelect(env, 'email_threads', 'tenant_id=' + pgEq(user.tenant_id) + '&select=*&order=updated_at.desc&limit=2000') || []; } catch (e) { threads = []; }
const token = await mailboxAccessToken(env, mb);
if (!token) return json({ ok: false, error: 'Your connected email needs to be reconnected.', needsReconnect: true }, 400);
const n = mb.provider === 'google' ? await inboundSweepGmail(env, mb, token, threads) : await inboundSweepOutlook(env, mb, token, threads);
return json({ ok: true, logged: n });
}

/* ---------------------------------------------------------------------------
   Email threads
   One conversation per invoice (Invoice Queue follow-ups, demand letters,
   NOILs and the automated cadence) and one per customer account (Accounts
   tab statements). The first email starts the thread; every later email is
   sent as a reply to it - same subject, In-Reply-To / References headers,
   and the mailbox's own thread when the same mailbox sent the earlier one -
   so the customer and the sender both see one running conversation.
   Rows live in email_threads; if that table is missing, sends still work,
   just without threading.
   --------------------------------------------------------------------------- */
function newMessageId(fromEmail) {
const dom = (String(fromEmail || '').split('@')[1] || 'claims-collection.net').replace(/[^A-Za-z0-9.-]/g, '');
return '<clms-' + Date.now().toString(36) + '-' + randomToken().slice(0, 14) + '@' + dom + '>';
}
function threadKeyInvoice(accountId) { return 'inv:' + String(accountId); }
// One account thread per customer per IES file ('acct:<customer>|<office>');
// older threads without the office part keep working.
function threadKeyAccount(customerName, office) { return 'acct:' + customerKey(customerName) + (office ? '|' + String(office).toLowerCase() : ''); }
async function threadLoad(env, tenantId, key) {
try { return await pgSelectOne(env, 'email_threads', 'tenant_id=' + pgEq(tenantId) + '&thread_key=' + pgEq(key) + '&select=*'); }
catch (e) { return null; }
}
// What this send needs to join the thread: the subject that keeps it in the
// conversation and the ids for the headers (plus the mailbox's own thread id
// when the same connected mailbox sent the earlier email).
function threadJoin(thread, mailbox, subject) {
if (!thread || !thread.last_message_id) return { subject: subject, thread: null, joined: false };
const sameMailbox = !!(mailbox && thread.mailbox_email && mailbox.provider === thread.provider && String(mailbox.email).toLowerCase() === String(thread.mailbox_email).toLowerCase());
const base = String(thread.subject || subject || '').replace(/^\s*(re|fw|fwd)\s*:\s*/i, '').trim();
return {
subject: 'Re: ' + base,
joined: true,
thread: { inReplyTo: thread.last_message_id, references: Array.isArray(thread.references_list) ? thread.references_list : [], providerThreadId: sameMailbox ? thread.provider_thread_id : null, providerMessageId: sameMailbox ? thread.last_provider_message_id : null }
};
}
async function threadRecord(env, tenantId, key, mailbox, result, subject, existing) {
if (!result || !result.ok || !result.messageId) return;
const refs = (existing && Array.isArray(existing.references_list) ? existing.references_list : []).filter(Boolean).concat([result.messageId]).slice(-25);
const row = {
tenant_id: tenantId, thread_key: key,
subject: existing && existing.subject ? existing.subject : String(subject || '').replace(/^\s*(re|fw|fwd)\s*:\s*/i, '').trim(),
provider: mailbox ? mailbox.provider : 'platform', mailbox_email: mailbox ? mailbox.email : null,
provider_thread_id: result.threadId || null, last_provider_message_id: result.providerMessageId || null,
first_message_id: existing && existing.first_message_id ? existing.first_message_id : result.messageId,
last_message_id: result.messageId, references_list: refs, message_count: ((existing && existing.message_count) || 0) + 1,
updated_at: new Date().toISOString()
};
try {
if (existing) await pgUpdate(env, 'email_threads', 'id=' + pgEq(existing.id), row);
else await pgInsert(env, 'email_threads', row);
} catch (e) { console.log('THREAD_SAVE_FAILED ' + String(e && e.message).slice(0, 200)); }
}

async function sendViaMailbox(env, mailbox, opts) {
const token = await mailboxAccessToken(env, mailbox);
if (!token) return { ok: false, error: 'Your connected email needs to be reconnected.', needsReconnect: true };
try {
const th = opts.thread || null;
if (mailbox.provider === 'google') {
// Sent through the Gmail API as the user, so it lands in their Sent folder.
// Our own Message-ID plus In-Reply-To / References (and Gmail's threadId
// when this mailbox started the thread) keep follow-ups in one conversation.
const messageId = newMessageId(mailbox.email);
// Gmail replaces Message-ID on API sends, so the inbox sweep cannot rely on
// it to recognise this message as clAIms' own. X-Claims-Sent survives.
const headers = { 'Message-ID': messageId, 'X-Claims-Sent': messageId };
if (th && th.inReplyTo) { headers['In-Reply-To'] = th.inReplyTo; headers['References'] = (th.references || []).concat([th.inReplyTo]).filter(function (v, i, a) { return v && a.indexOf(v) === i; }).join(' '); }
const mime = buildMimeMessage(opts.fromName || mailbox.email, mailbox.email, opts.to, opts.subject, opts.html, opts.cc, opts.attachments, headers);
const payload = { raw: base64UrlEncode(new TextEncoder().encode(mime)) };
if (th && th.providerThreadId) payload.threadId = th.providerThreadId;
const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
method: 'POST', headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
body: JSON.stringify(payload) });
if (!res.ok) {
const t = await res.text();
console.log('MAILBOX_SEND_FAILED provider=google status=' + res.status + ' body=' + t.slice(0, 300));
return { ok: false, error: 'Gmail rejected the message: ' + res.status + ' ' + t.slice(0, 200) };
}
let sent = {}; try { sent = await res.json(); } catch (e) { sent = {}; }
return { ok: true, via: 'google', messageId: messageId, threadId: sent.threadId || null, providerMessageId: sent.id || null };
}
if (mailbox.provider === 'microsoft') {
// Outlook: a draft is created (as a reply to the previous message on the
// thread when this mailbox sent it), attachments are added, then it is sent
// - so it threads in Outlook and sits in Sent Items.
const gh = { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' };
const toRecipients = (Array.isArray(opts.to) ? opts.to : [opts.to]).map(function (a) { return { emailAddress: { address: a } }; });
const ccRecipients = (opts.cc || []).map(function (a) { return { emailAddress: { address: a } }; });
// x-claims-sent lets the inbox sweep recognise this message as clAIms' own
// even when the owner later replies to it from the same mailbox.
const fields = { subject: opts.subject, body: { contentType: 'HTML', content: opts.html }, toRecipients: toRecipients, ccRecipients: ccRecipients, internetMessageHeaders: [{ name: 'x-claims-sent', value: newMessageId(mailbox.email) }] };
let draft = null;
if (th && th.providerMessageId) {
const rr = await fetch('https://graph.microsoft.com/v1.0/me/messages/' + encodeURIComponent(th.providerMessageId) + '/createReply', { method: 'POST', headers: gh, body: '{}' });
if (rr.ok) { draft = await rr.json(); const pr = await fetch('https://graph.microsoft.com/v1.0/me/messages/' + encodeURIComponent(draft.id), { method: 'PATCH', headers: gh, body: JSON.stringify(fields) }); if (!pr.ok) draft = null; }
}
if (!draft) {
const cr = await fetch('https://graph.microsoft.com/v1.0/me/messages', { method: 'POST', headers: gh, body: JSON.stringify(fields) });
if (!cr.ok) { const t = await cr.text(); console.log('MAILBOX_SEND_FAILED provider=microsoft status=' + cr.status + ' body=' + t.slice(0, 300)); return { ok: false, error: 'Outlook rejected the message: ' + cr.status + ' ' + t.slice(0, 200) }; }
draft = await cr.json();
}
for (const a of (opts.attachments || [])) {
const ar = await fetch('https://graph.microsoft.com/v1.0/me/messages/' + encodeURIComponent(draft.id) + '/attachments', { method: 'POST', headers: gh, body: JSON.stringify({ '@odata.type': '#microsoft.graph.fileAttachment', name: a.filename, contentType: a.contentType, contentBytes: a.base64 }) });
if (!ar.ok) { const t = await ar.text(); return { ok: false, error: 'Outlook refused the attachment ' + a.filename + ': ' + ar.status + ' ' + t.slice(0, 160) }; }
}
let meta = {}; try { const mr = await fetch('https://graph.microsoft.com/v1.0/me/messages/' + encodeURIComponent(draft.id) + '?$select=id,internetMessageId,conversationId', { headers: gh }); if (mr.ok) meta = await mr.json(); } catch (e) { meta = {}; }
const sr = await fetch('https://graph.microsoft.com/v1.0/me/messages/' + encodeURIComponent(draft.id) + '/send', { method: 'POST', headers: gh });
if (!sr.ok) {
const t = await sr.text();
console.log('MAILBOX_SEND_FAILED provider=microsoft status=' + sr.status + ' body=' + t.slice(0, 300));
return { ok: false, error: 'Outlook rejected the message: ' + sr.status + ' ' + t.slice(0, 200) };
}
return { ok: true, via: 'microsoft', messageId: meta.internetMessageId || null, threadId: meta.conversationId || draft.conversationId || null, providerMessageId: draft.id || null };
}
return { ok: false, error: 'Unsupported mail provider.' };
} catch (e) { return { ok: false, error: String(e) }; }
}
// The calendar day a dashboard action happened where the user is: the page
// sends its local date, which is used when it is within a day of the server's
// clock (otherwise the UTC day). Last Contact then reads as the day the person
// actually sent or logged something, not tomorrow's date for an evening send.
function clientDay(localDate, now) {
const base = (now || new Date());
const utcDay = base.toISOString().slice(0, 10);
const v = String(localDate || '').trim();
if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return utcDay;
const diff = Math.abs(new Date(v + 'T00:00:00Z').getTime() - new Date(utcDay + 'T00:00:00Z').getTime());
return diff <= 86400000 ? v : utcDay;
}
async function mailboxForUser(env, user) {
return await pgSelectOne(env, 'user_mailboxes', 'user_id=' + pgEq(user.id) + '&status=' + pgEq('connected') + '&select=*') || null;
}

// Anything written about an account that lives outside the accounts row
// (a note, a document) still bumps the row's updated_at, so every open
// dashboard's change probe sees it within seconds.
async function touchAccount(env, accountId) {
try { await pgUpdate(env, 'accounts', 'id=' + pgEq(accountId), { updated_at: new Date().toISOString() }); } catch (e) {}
}
async function handleAccountsPing(request, env, ctx) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const ver = await accountsVersion(env, user.tenant_id);
const maxId = ver.maxId;
await warmAccountsCache(env, ctx, user, ver);
// Plan and billing state ride along so an open dashboard notices a plan
// change (or a hold) within seconds, without a reload.
const planKey = planKeyFor(user);
return json({ ok: true, v: ver.v, maxId: maxId, plan: planKey, planName: PLAN_LIMITS[planKey].name, tenantStatus: user.tenant_status || null });
}

/* ---------------------------------------------------------------------------
   EMPLOYEE ACTIVITY LOG
   One row per thing a person (or the cadence automation) did on a company's
   account: follow-ups, demand letters, NOILs, responses logged, payments
   recorded, documents uploaded, spreadsheet edits, escalations, team changes.
   Feeds the admin-only "Employees Activity" tab. Logging is best-effort and
   never fails the action it describes.
   --------------------------------------------------------------------------- */
const AUTOMATION_ACTOR = 'Automated Reach Outs';
const ACTIVITY_TYPES = ['followup', 'demand', 'noil', 'response', 'payment', 'document', 'note', 'update', 'escalation', 'site', 'handoff', 'invoice', 'team', 'settings'];

function activitySummaryFor(account) {
return {
account_id: account ? (account.id || null) : null,
customer_name: account ? (account.customer_name || null) : null,
invoice_number: account ? (account.invoice_number || (account.id ? ('INV-' + (10000 + account.id)) : null)) : null
};
}

async function logUserActivity(env, user, account, type, summary) {
if (!user || !user.tenant_id) return null;
const t = ACTIVITY_TYPES.indexOf(String(type || '')) === -1 ? 'note' : String(type);
try {
return await pgInsert(env, 'user_activity', Object.assign({
tenant_id: user.tenant_id,
user_id: user.id || null,
actor_name: user.full_name || user.email || 'Team member',
actor_role: user.role || null,
actor_office: user.office || null,
type: t,
summary: summary ? String(summary).slice(0, 600) : null
}, activitySummaryFor(account)));
} catch (e) { return null; }
}

async function logAutomationActivity(env, tenantId, account, type, summary) {
if (!tenantId) return null;
const t = ACTIVITY_TYPES.indexOf(String(type || '')) === -1 ? 'note' : String(type);
try {
return await pgInsert(env, 'user_activity', Object.assign({
tenant_id: tenantId,
user_id: null,
actor_name: AUTOMATION_ACTOR,
actor_role: 'automation',
actor_office: null,
type: t,
summary: summary ? String(summary).slice(0, 600) : null
}, activitySummaryFor(account)));
} catch (e) { return null; }
}

// GET /api/team/activity?days=30 - company admins only. Returns every person
// on the account (so the filter and the per-person tiles include people with
// nothing logged yet) plus the activity rows in the window, newest first.
async function handleTeamActivity(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
// Admins and managers: a manager runs the team day to day and needs the same
// view of who did what (Revolve, Dec 16). Team settings stay admin-only.
if (user.role !== 'admin' && user.role !== 'manager') return json({ ok: false, error: 'Admins and managers only' }, 403);
const url = new URL(request.url);
let days = parseInt(url.searchParams.get('days') || '30', 10);
if (!isFinite(days) || days < 0) days = 30;
if (days > 3650) days = 3650;
const since = days ? new Date(Date.now() - days * 86400000).toISOString() : null;
// Supabase answers at most 1,000 rows per request, so the feed is read in
// pages (newest first) up to 5,000 events for the range.
const readActivity = async function () {
let out = [];
for (let offset = 0; offset < 5000; offset += 1000) {
const page = await pgSelect(env, 'user_activity', 'tenant_id=' + pgEq(user.tenant_id) + (since ? ('&created_at=gte.' + encodeURIComponent(since)) : '') + '&select=id,user_id,actor_name,actor_role,actor_office,account_id,customer_name,invoice_number,type,summary,created_at&order=created_at.desc,id.desc&limit=1000&offset=' + offset) || [];
out = out.concat(page);
if (page.length < 1000) break;
}
return out;
};
const [people, rows] = await Promise.all([
pgSelect(env, 'users', 'tenant_id=' + pgEq(user.tenant_id) + '&select=id,email,full_name,role,office,status&order=id.asc'),
readActivity()
]);
const peopleOut = (people || []).map(function (p) {
return { id: p.id, name: p.full_name || p.email, email: p.email, role: p.role, office: p.office || null, status: p.status };
});
const activity = (rows || []).map(function (r) {
return {
id: r.id, at: r.created_at, userId: r.user_id, actor: r.actor_name || (r.user_id ? 'Team member' : AUTOMATION_ACTOR),
role: r.actor_role, office: r.actor_office, accountId: r.account_id, customer: r.customer_name,
invoiceNumber: r.invoice_number, type: r.type, summary: r.summary
};
});
return json({ ok: true, days: days, automationActor: AUTOMATION_ACTOR, people: peopleOut, activity: activity });
}

// GET /api/team/access-check?userId=N[&compareUserId=M] - company admins only.
// What one teammate's login can see, read through the same filter the
// dashboard uses for them, so an admin can confirm an access limit before
// (or after) a teammate reports what they see. With compareUserId, also the
// invoices BOTH teammates can see - zero when their access is meant to split.
async function handleTeamAccessCheck(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
const url = new URL(request.url);
const cols = '&select=id,customer_name,status,office';
const describe = async function (id) {
const t = await pgSelectOne(env, 'users', 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=id,email,full_name,role,office,offices,departments,customer_scope');
if (!t) return null;
const rows = await pgSelectAllById(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + accountScopeQuery(t) + cols) || [];
const byCustomer = {};
rows.forEach(function (r) { const k = r.customer_name || '(no name)'; byCustomer[k] = (byCustomer[k] || 0) + 1; });
const top = Object.keys(byCustomer).map(function (k) { return { customer: k, invoices: byCustomer[k] }; }).sort(function (a, b) { return b.invoices - a.invoices; }).slice(0, 15);
return { user: { id: t.id, name: t.full_name, email: t.email, role: t.role, offices: userOffices(t), customerScope: t.customer_scope || null }, invoices: rows.length, open: rows.filter(function (r) { return r.status !== 'paid'; }).length, customers: Object.keys(byCustomer).length, topCustomers: top, _ids: rows };
};
const a = await describe(url.searchParams.get('userId'));
if (!a) return json({ ok: false, error: 'User not found' }, 404);
const out = { ok: true, sees: Object.assign({}, a, { _ids: undefined }) };
const cmp = url.searchParams.get('compareUserId');
if (cmp) {
const b = await describe(cmp);
if (!b) return json({ ok: false, error: 'Compare user not found' }, 404);
const inB = {}; b._ids.forEach(function (r) { inB[String(r.id)] = true; });
const both = a._ids.filter(function (r) { return inB[String(r.id)]; });
const names = {}; both.forEach(function (r) { names[r.customer_name || '(no name)'] = true; });
out.compare = Object.assign({}, b, { _ids: undefined });
out.overlap = { invoices: both.length, customers: Object.keys(names).sort().slice(0, 40) };
}
return json(out);
}

// Everything that has ever happened on one account, in one call: the account
// itself, every communication (cadence and manual), external activity pushed
// by the CRM, payments, documents, notes, other invoices for the same
// customer, and a merged timeline of all of it, newest first.
// Every message sent for one account - cadence and manual, plus anything the
// CRM pushed - newest first, with the body of each. Backs the "See messages
// sent" button on the Comms Log; deliberately lighter than the full history.
async function handleInvoiceMessages(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const url = new URL(request.url);
const accountId = url.searchParams.get('accountId');
if (!accountId) return json({ ok: false, error: 'accountId is required' }, 400);
const account = await accountForUser(env, user, accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
const limit = Math.min(parseInt(url.searchParams.get('limit'), 10) || 50, 200);
const tid = pgEq(user.tenant_id);
const aid = pgEq(account.id);
const safe = async function (p) { try { return (await p) || []; } catch (e) { return []; } };
const both = await Promise.all([
safe(pgSelect(env, 'invoice_comms', 'account_id=' + aid + '&tenant_id=' + tid + '&select=*&order=sent_at.desc.nullslast&limit=' + limit)),
safe(pgSelect(env, 'account_activity', 'account_id=' + aid + '&tenant_id=' + tid + '&select=*&order=sent_at.desc.nullslast&limit=' + limit))
]);
const messages = both[0].map(commsToJson);
// Sends the CRM made outside clAIms belong in the same list; they carry no
// body, so they are shown as a record of the send rather than a message.
both[1].forEach(function (x) {
const type = String(x.type || '');
if (type && type.indexOf('email') === -1 && type.indexOf('letter') === -1 && type.indexOf('noil') === -1 && type.indexOf('follow') === -1) return;
messages.push({
id: 'crm-' + x.id, at: x.sent_at, kind: x.type, label: commsKindLabel(x.type), cadenceDay: null,
recipientRole: null, recipientEmail: x.recipient || null, subject: x.subject || null,
status: x.status || 'sent', error: null, body: '', preview: '', hasBody: false,
source: x.source || 'crm'
});
});
messages.sort(function (a, b) { return new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime(); });
return json({
ok: true,
account: { id: account.id, customerName: account.customer_name, invoiceNumber: account.invoice_number || ('INV-' + (10000 + account.id)) },
messages: messages.slice(0, limit)
});
}

// The Comms Log needs every message this user can see, not just the ones their
// own browser happened to send. Cadence follow-ups go out from the scheduled
// sweep on the server, so without this they were invisible to everyone.
async function handleInvoiceCommsList(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const url = new URL(request.url);
let limit = parseInt(url.searchParams.get('limit'), 10);
if (!isFinite(limit) || limit < 1) limit = 3000;
if (limit > 5000) limit = 5000;
// Newest messages first, then only the invoices they refer to - never the
// whole invoice table. Visibility follows /api/accounts: an invoice outside
// the user's office or businesses is not returned by the scoped lookup, so
// its messages fall out of the list.
const scope = accountScopeQuery(user);
// A limited user sees a subset of the company's messages, so read extra rows
// before scoping and trim to the limit afterwards.
const readLimit = scope ? Math.min(limit * 3, 9000) : limit;
let rows = [];
for (let offset = 0; offset < readLimit; offset += 1000) {
const page = await pgSelect(env, 'invoice_comms',
'tenant_id=' + pgEq(user.tenant_id) + '&select=*&order=sent_at.desc.nullslast,id.desc&limit=' + Math.min(1000, readLimit - offset) + '&offset=' + offset) || [];
rows = rows.concat(page);
if (page.length < 1000) break;
}
if (!rows.length) return json({ ok: true, comms: [] });
const idList = Array.from(new Set(rows.map(function (c) { return c.account_id; }).filter(function (v) { return v !== null && v !== undefined; })));
const byId = {};
const chunks = [];
for (let i = 0; i < idList.length; i += 200) chunks.push(idList.slice(i, i + 200));
for (let i = 0; i < chunks.length; i += PG_PARALLEL) {
const got = await Promise.all(chunks.slice(i, i + PG_PARALLEL).map(function (ids) {
return pgSelect(env, 'accounts', 'tenant_id=' + pgEq(user.tenant_id) + scope + '&id=in.(' + ids.join(',') + ')&select=id,customer_name,invoice_number,amount,office,department');
}));
got.forEach(function (list) { (list || []).forEach(function (a) { byId[a.id] = a; }); });
}
const comms = [];
rows.forEach(function (c) {
if (comms.length >= limit) return;
const a = byId[c.account_id];
if (!a) return; // outside this user's office or businesses
comms.push(Object.assign(commsToJson(c, true), {
accountId: c.account_id,
accountName: a.customer_name || null,
invoiceNumber: a.invoice_number || ('INV-' + (10000 + a.id)),
amount: a.amount == null ? null : Number(a.amount),
office: a.office || null,
department: a.department || null
}));
});
await commsAttachSenders(env, user.tenant_id, comms);
return json({ ok: true, comms: comms });
}

async function handleAccountHistory(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const url = new URL(request.url);
const accountId = url.searchParams.get('accountId');
if (!accountId) return json({ ok: false, error: 'accountId is required' }, 400);
const scoped = await accountForUser(env, user, accountId);
if (!scoped) return json({ ok: false, error: 'Account not found' }, 404);
const a = await pgSelectOne(env, 'accounts', 'id=' + pgEq(accountId) + '&select=*');
if (!a) return json({ ok: false, error: 'Account not found' }, 404);
const tid = pgEq(user.tenant_id);
const aid = pgEq(a.id);
const safe = async function (p) { try { return (await p) || []; } catch (e) { return []; } };
const results = await Promise.all([
safe(pgSelect(env, 'invoice_comms', 'account_id=' + aid + '&tenant_id=' + tid + '&select=*&order=sent_at.desc.nullslast&limit=200')),
safe(pgSelect(env, 'account_notes', 'account_id=' + aid + '&tenant_id=' + tid + '&select=*&order=occurred_at.desc.nullslast&limit=200')),
safe(pgSelect(env, 'invoice_payments', 'account_id=' + aid + '&tenant_id=' + tid + '&select=*&order=deposited_on.desc.nullslast&limit=200')),
safe(pgSelect(env, 'documents', 'account_id=' + aid + '&tenant_id=' + tid + '&select=*&order=created_at.desc.nullslast&limit=200')),
safe(pgSelect(env, 'account_activity', 'account_id=' + aid + '&tenant_id=' + tid + '&select=*&order=sent_at.desc.nullslast&limit=200')),
safe(qboInvoiceAttachments(env, a))
]);
const comms = results[0], notes = results[1], payments = results[2], docs = results[3], activity = results[4], iesDocs = results[5];
let related = [];
if (a.customer_name) {
let relQ = 'tenant_id=' + tid + '&customer_name=' + pgEq(a.customer_name) + '&id=neq.' + encodeURIComponent(a.id) + '&select=id,invoice_number,amount,paid_amount,status,invoiced_at,paid_at,office,department,category,claim_number&order=invoiced_at.desc.nullslast&limit=50';
relQ += accountScopeQuery(user);
related = await safe(pgSelect(env, 'accounts', relQ));
}
const kindLabel = commsKindLabel;
const timeline = [];
const push = function (at, type, title, detail, source) { if (!at) return; timeline.push({ at: at, type: type, title: title, detail: detail || null, source: source || null }); };
push(a.invoiced_at, 'invoice', 'Invoice ' + (a.invoice_number || ('INV-' + (10000 + a.id))) + ' created for $' + Number(a.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 }), null, 'system');
push(a.last_day_on_site ? (a.last_day_on_site + 'T12:00:00Z') : null, 'site', 'Last day on site', null, 'crm');
push(a.wa_signed_at, 'document', 'Work Authorization signed', null, 'system');
push(a.cos_signed_at, 'document', 'Certificate of Satisfaction signed', null, 'system');
push(a.demand_letter_sent_at, 'demand', 'Demand letter sent', null, 'system');
push(a.noil_sent_at, 'noil', 'Notice of Intent to Lien sent', null, 'system');
push(a.notified_at, 'escalation', 'Escalated' + (a.notified_name ? (' - ' + a.notified_name + ' notified') : ''), null, 'dashboard');
if (a.do_not_contact) push(a.do_not_contact_at || a.updated_at, 'escalation', dncLabelFor(user), a.do_not_contact_by ? ('flagged by ' + a.do_not_contact_by) : null, 'dashboard');
if (a.status === 'paid') push(a.paid_at, 'payment', 'Paid in full', null, 'system');
const commsJson = comms.map(function (c) { return Object.assign(commsToJson(c), { accountId: c.account_id }); });
await commsAttachSenders(env, user.tenant_id, commsJson);
const senderById = {};
commsJson.forEach(function (c) { if (c.sentBy) senderById[String(c.id)] = c.sentBy; });
comms.forEach(function (c) {
const who = [c.recipient_role, c.recipient_email].filter(Boolean).join(' - ');
const st = String(c.status || '');
const by = senderById[String(c.id)];
push(c.sent_at, kindLabel(c.kind) === 'NOIL' ? 'noil' : (kindLabel(c.kind) === 'Demand letter' ? 'demand' : 'followup'),
kindLabel(c.kind) + (st === 'sent' ? ' sent' : (st ? (' - ' + st.replace(/_/g, ' ')) : '')) + (c.cadence_day ? (' (Day ' + c.cadence_day + ')') : '') + (by ? (' by ' + by) : ''),
[who, c.subject].filter(Boolean).join(' | '), c.cadence_day ? 'automation' : 'dashboard');
});
activity.forEach(function (x) {
push(x.sent_at, 'crm', String(x.type || 'activity').replace(/_/g, ' ') + (x.status ? (' - ' + x.status) : ''), [x.recipient, x.subject].filter(Boolean).join(' | '), x.source || 'crm');
});
// A credit memo or write-off is named as such, never as a payment; a payment
// dated after today is post-dated and is shown as entered, not received.
const histToday = todayCentral();
payments.forEach(function (p) {
const amt = '$' + Number(p.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 });
const day = p.deposited_on ? String(p.deposited_on).slice(0, 10) : null;
const title = p.kind === 'credit' ? ((/bad debt/i.test(String(p.method || '')) ? 'Written off as bad debt: ' : 'Credit memo applied: ') + amt)
: (day && day > histToday ? ('Payment post-dated ' + day + ': ' + amt + ' (counts as received on that day)') : ('Payment received: ' + amt));
push(p.deposited_on ? (p.deposited_on + 'T12:00:00Z') : p.created_at, 'payment', title, [p.method, p.reference ? ('ref ' + p.reference) : null, p.payer_name, p.bank_name].filter(Boolean).join(' - '), 'dashboard');
});
docs.forEach(function (d) {
push(d.created_at, 'document', 'Document added: ' + (d.doc_kind || 'File'), (d.doc_label ? (d.doc_label + ' - ') : '') + (d.file_name || ''), 'dashboard');
});
// A reply is one timeline line - who it came from, then its one-line
// summary - not the whole email. The same reply recorded twice (two
// mailboxes on the thread) is shown once.
const seenReply = {};
// A send is already on the timeline from the comms log (with who sent it
// and the subject); the dashboard notes that describe the same send -
// "Account Statement ... sent to ..." and "Outreach via Accounts with
// account statement ..." - would say it a second and third time, so they
// are left out when a comms entry sits in the same minute.
const sentMinutes = {};
comms.forEach(function (c) { if (c.sent_at) sentMinutes[String(new Date(c.sent_at).toISOString()).slice(0, 16)] = true; });
notes.forEach(function (n) {
if (n.source === 'dashboard' && /^(Account Statement\b.*\bsent to\b|Outreach via Accounts\b.*\bsent to\b|Follow-up sent to\b)/i.test(String(n.body || '')) && n.occurred_at && sentMinutes[String(new Date(n.occurred_at).toISOString()).slice(0, 16)]) return;
if (n.source === 'reply') {
const r = replyNoteParts(n.body);
const key = String(n.occurred_at || '').slice(0, 16) + '|' + r.text.slice(0, 400);
if (seenReply[key]) return; seenReply[key] = true;
const gist = r.summary || (r.text.replace(/\s+/g, ' ').slice(0, 180) + (r.text.length > 180 ? '\u2026' : ''));
push(n.occurred_at, 'reply', (r.viaStatement ? 'Reply to account statement' : 'Reply received') + (r.sender ? ' from ' + r.sender : ''), gist, 'reply');
return;
}
push(n.occurred_at, 'note', n.body || '', n.author_name ? ('by ' + n.author_name) : null, n.source || null);
});
timeline.sort(function (x, y) { return new Date(y.at).getTime() - new Date(x.at).getTime(); });
const money = function (n) { return n == null ? null : Number(n); };
return json({
ok: true,
account: {
id: a.id, customerName: a.customer_name, invoiceNumber: a.invoice_number || ('INV-' + (10000 + a.id)), claimNumber: a.claim_number, poNumber: a.po_number || null, unitNumber: a.unit_number || null, workDescription: a.work_description || null, portalUploadedAt: a.portal_uploaded_at || null, portalUploadedBy: a.portal_uploaded_by || null, cadenceProfile: a.cadence_profile || null, statementEmail: a.statement_email || null, qboParent: a.qbo_parent || null,
amount: money(a.amount), paidAmount: money(a.paid_amount), paidAt: a.paid_at, status: a.status, invoicedAt: a.invoiced_at,
payer: a.payer, contact: a.contact, contactEmail: a.contact_email, office: a.office, department: a.department, category: a.category,
followUpCount: a.follow_up_count || 0, lastContact: a.last_contact, currentlyWith: a.currently_with, responded: a.responded, responseSummary: a.response_summary, responseKind: a.response_kind || null, cadenceDays: a.cadence_days || null,
waSent: !!a.wa_sent, waSignedAt: a.wa_signed_at, cosSent: !!a.cos_sent, cosSignedAt: a.cos_signed_at,
demandLetterSentAt: a.demand_letter_sent_at, noilSentAt: a.noil_sent_at, lienFiled: !!a.lien_filed, pa: !!a.pa,
escalated: !!a.escalated, notifiedName: a.notified_name, notifiedAt: a.notified_at,
doNotContact: !!a.do_not_contact, doNotContactAt: a.do_not_contact_at || null, doNotContactBy: a.do_not_contact_by || null,
claimStatus: a.claim_status || null,
sensitive: !!a.sensitive, sensitiveScope: a.sensitive_scope || null, sensitiveAt: a.sensitive_at || null, sensitiveBy: a.sensitive_by || null,
badDebt: !!a.bad_debt, badDebtAt: a.bad_debt_at || null, creditAmount: money(a.credit_amount) || 0,
projectedPaymentDate: a.projected_payment_date, paymentType: a.payment_type, lastDayOnSite: a.last_day_on_site || null,
note: a.note, externalId: a.external_id, createdAt: a.created_at, updatedAt: a.updated_at,
contactInfo: a.contact_info || null, lastFollowUpAt: a.last_follow_up_at || null, lastFollowUpBy: a.last_follow_up_by || null, lastFollowUpKind: a.last_follow_up_kind || null
},
comms: commsJson,
activity: activity.map(function (x) { return { id: x.id, at: x.sent_at, type: x.type, recipient: x.recipient, subject: x.subject, status: x.status, source: x.source }; }),
payments: payments.map(function (p) { return { id: p.id, at: p.deposited_on, amount: money(p.amount), method: p.method, payerName: p.payer_name, reference: p.reference, bankName: p.bank_name, memo: p.memo, kind: p.kind || 'payment', itemName: p.item_name || null }; }),
documents: iesDocs.concat(docs.map(documentToJson)),
notes: notes.map(noteToJson),
related: related.map(function (r) { return { id: r.id, invoiceNumber: r.invoice_number || ('INV-' + (10000 + r.id)), amount: money(r.amount), paidAmount: money(r.paid_amount), status: r.status, invoicedAt: r.invoiced_at, paidAt: r.paid_at, office: r.office, department: r.department, category: r.category, claimNumber: r.claim_number }; }),
timeline: timeline
});
}

// The change stamp the dashboard's 5-second ping uses: latest updated_at plus
// the highest id. Anything that touches an account moves it.
async function accountsVersion(env, tenantId) {
const [latest, top] = await Promise.all([
pgSelect(env, 'accounts', 'tenant_id=' + pgEq(tenantId) + '&select=updated_at&order=updated_at.desc.nullslast&limit=1'),
pgSelect(env, 'accounts', 'tenant_id=' + pgEq(tenantId) + '&select=id&order=id.desc&limit=1')
]);
const stamp = (latest && latest[0] && latest[0].updated_at) || '';
const maxId = (top && top[0] && top[0].id) || 0;
return { v: stamp + ':' + maxId, maxId: maxId };
}
// Big JSON answers are kept at the edge and sent to the browser gzip-compressed
// by the Worker itself: a 50 MB /api/accounts body would not stay in the edge
// cache at all, while the 2 MB compressed form does, and a cache hit then
// streams 2 MB instead of 50. Stored as opaque bytes so the cache never
// re-encodes them; the encoding header is put back when they are served.
async function gzipText(text) {
const cs = new CompressionStream('gzip');
const writer = cs.writable.getWriter();
writer.write(new TextEncoder().encode(text));
writer.close();
return new Response(cs.readable).arrayBuffer();
}
function gzipJsonResponse(body, etag, cacheState) {
const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-cache', 'X-Accounts-Cache': cacheState, 'Vary': 'Accept-Encoding' };
if (etag) headers['ETag'] = etag;
// encodeBody 'manual': the bytes are already gzip - without this the runtime
// compresses them a second time and the browser ends up with raw gzip.
return new Response(body, { status: 200, headers: headers, encodeBody: 'manual' });
}
function gzipCacheEntry(bytes, etag) {
const headers = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=' + (etag ? 86400 : 3600) };
// The "latest built" entry remembers which stamp it was built under (and
// lives a day, so a quiet weekend still has something to serve at once).
if (etag) headers['X-Accounts-Etag'] = etag;
return new Response(bytes, { status: 200, headers: headers });
}
// Drop the fields that carry nothing (null, empty string, false, {}) from an
// API row. Every reader already treats a missing field like an empty one, and
// for a large tenant these were well over half of the bytes.
function compactRow(o) {
const out = {};
for (const k in o) {
const v = o[k];
if (v === null || v === undefined || v === '' || v === false) continue;
if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue;
out[k] = v;
}
return out;
}
async function sha1Hex(text) {
const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}
// GET /api/accounts: every invoice the user may see. Building it means
// reading the whole table, so the finished JSON is kept in Cloudflare's edge
// cache under the company, the user's scope and the change stamp above. A
// second teammate (or the same dashboard after a change elsewhere) gets the
// cached copy in well under a second; a dashboard that already holds the
// current version gets a 304 and downloads nothing. Any edit changes the
// stamp, so a stale copy is never served.
// One cache identity for /api/accounts, shared by the request path and the
// background warm-up so both read and write the same entry: company, access
// scope, change stamp and the Central date (future-dated invoices roll in at
// midnight).
async function accountsCacheEtag(tenantId, scope, version) {
return 'W/"' + (await sha1Hex('gz3|' + tenantId + '|' + scope + '|' + version.v + '|' + todayCentral())).slice(0, 32) + '"';
}
function accountsCacheKey(etag) { return new Request(SITE_URL + '/__cache/accounts/' + etag.replace(/\W/g, ''), { method: 'GET' }); }
// The most recent body built for a company and scope, whatever stamp it was
// built under. When the stamp has moved on and the fresh copy is not built
// yet, this is served straight away (marked stale) while the fresh one is
// built in the background, so a first load after a sync never waits on a
// 50,000-row rebuild.
function accountsLatestKey(tenantId, scope) { return new Request(SITE_URL + '/__cache/accounts-latest/' + tenantId + '/' + (scope ? scope.replace(/\W/g, '_').slice(0, 160) : 'all'), { method: 'GET' }); }
async function buildAndCacheAccounts(env, cache, tenantId, scope, etag) {
const gz = await gzipText(await buildAccountsBody(env, tenantId, scope));
if (cache) {
try { await cache.put(accountsCacheKey(etag), gzipCacheEntry(gz.slice(0))); } catch (e) {}
try { await cache.put(accountsLatestKey(tenantId, scope), gzipCacheEntry(gz.slice(0), etag)); } catch (e) {}
}
return gz;
}
async function handleAccounts(request, env, ctx) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
const scope = accountScopeQuery(user);
let version = null; let cache = null; let etag = null;
try {
version = await accountsVersion(env, user.tenant_id);
etag = await accountsCacheEtag(user.tenant_id, scope, version);
if (request.headers.get('if-none-match') === etag) {
return new Response(null, { status: 304, headers: { 'ETag': etag, 'Cache-Control': 'no-cache' } });
}
cache = caches.default;
const hit = await cache.match(accountsCacheKey(etag));
if (hit) return gzipJsonResponse(hit.body, etag, 'hit');
// Fresh copy not built yet: serve the last one built for this scope now and
// rebuild behind the scenes. The dashboard sees the stale marker and asks
// again shortly, by which time the fresh copy is in the cache.
const stale = await cache.match(accountsLatestKey(user.tenant_id, scope));
if (stale && stale.headers.get('x-accounts-etag') && stale.headers.get('x-accounts-etag') !== etag && request.headers.get('x-accounts-stale-ok') !== '0') {
const job = buildAndCacheAccounts(env, cache, user.tenant_id, scope, etag).catch(function () {});
if (ctx && ctx.waitUntil) ctx.waitUntil(job);
return gzipJsonResponse(stale.body, stale.headers.get('x-accounts-etag'), 'stale');
}
} catch (e) { cache = null; }
if (!etag) {
const gz = await gzipText(await buildAccountsBody(env, user.tenant_id, scope));
return gzipJsonResponse(gz, null, 'miss');
}
const gz = await buildAndCacheAccounts(env, cache, user.tenant_id, scope, etag);
return gzipJsonResponse(gz, etag, 'miss');
}
// The /api/accounts answer for one tenant and access scope, as JSON text.
async function buildAccountsBody(env, tenantId, scope) {
const today = todayCentral();
// Invoices dated after today are not receivable yet: they appear on the day
// they are dated (the cache key carries the date, so the list rolls over).
const list = (await pgSelectAllById(env, 'accounts', 'tenant_id=' + pgEq(tenantId) + scope + '&select=*')).filter(function (a) { return a.status === 'paid' || !isFutureDated(a, today); });
list.sort(function (x, y) { return descNullsFirst(x.invoiced_at, y.invoiced_at) || (Number(y.id) - Number(x.id)); });
const accounts = list.map(function (a) {
let days = null;
if (a.invoiced_at) {
try { days = Math.max(0, Math.floor((Date.now() - new Date(a.invoiced_at).getTime()) / 86400000)); } catch (e) {}
}
return {
id: a.id,
invoiceNumber: a.invoice_number || ('INV-' + (10000 + a.id)),
pa: !!a.pa,
lastDayOnSite: a.last_day_on_site || null,
externalId: a.external_id,
name: a.customer_name,
qboParent: a.qbo_parent || null,
meta: a.meta,
payer: a.payer,
contact: a.contact,
contactEmail: a.contact_email,
claimNumber: a.claim_number,
poNumber: a.po_number || null,
unitNumber: a.unit_number || null,
workDescription: a.work_description || null,
portalUploadedAt: a.portal_uploaded_at || null,
portalUploadedBy: a.portal_uploaded_by || null,
cadenceProfile: a.cadence_profile || null,
cadenceDays: a.cadence_days || null,
statementEmail: a.statement_email || null,
amount: a.amount,
invoicedDate: a.invoiced_at,
days: days,
jobStatus: a.status,
department: a.department,
category: a.category,
officeLocation: a.office,
escalated: !!a.escalated,
doNotContact: !!a.do_not_contact,
doNotContactAt: a.do_not_contact_at || null,
doNotContactBy: a.do_not_contact_by || null,
notifiedName: a.notified_name,
notifiedAt: a.notified_at,
noilSentAt: a.noil_sent_at,
demandLetterSentAt: a.demand_letter_sent_at,
waSent: !!a.wa_sent,
waSignedDate: a.wa_signed_at,
followups: a.follow_up_count,
note: a.note,
paidAmount: a.paid_amount,
lienFiled: !!a.lien_filed,
cosSent: !!a.cos_sent,
cosSignedDate: a.cos_signed_at,
paymentType: a.payment_type,
projectedPaymentDate: a.projected_payment_date,
currentlyWith: a.currently_with,
lastContact: a.last_contact,
responded: a.responded,
responseSummary: a.response_summary,
responseKind: a.response_kind || null,
docsComplete: !!a.docs_complete,
cadenceSent: a.cadence_sent || {},
contactInfo: a.contact_info || null,
lastFollowUpAt: a.last_follow_up_at || null,
lastFollowUpBy: a.last_follow_up_by || null,
lastFollowUpKind: a.last_follow_up_kind || null,
sensitive: !!a.sensitive,
sensitiveScope: a.sensitive_scope || null,
badDebt: !!a.bad_debt,
badDebtAt: a.bad_debt_at || null,
creditAmount: a.credit_amount || 0,
paidDate: a.paid_at
};
});
return JSON.stringify({ ok: true, accounts: accounts.map(compactRow) });
}
// Called from the 5-second change probe: when the list has changed and the
// edge has no copy for the new stamp yet, build it now (in the background)
// so the dashboard's follow-up read is a hit instead of a cold 47k-row read.
async function warmAccountsCache(env, ctx, user, version) {
try {
const scope = accountScopeQuery(user);
const etag = await accountsCacheEtag(user.tenant_id, scope, version);
const cache = caches.default;
const cacheKey = accountsCacheKey(etag);
if (await cache.match(cacheKey)) return;
// While an import is adding rows every few seconds the stamp keeps moving;
// one background rebuild per company every 45 s is plenty (the dashboard
// itself refreshes at most every 20 s and will take a hit or a miss then).
const lockKey = new Request(SITE_URL + '/__cache/accounts-warm-lock/' + user.tenant_id, { method: 'GET' });
if (await cache.match(lockKey)) return;
await cache.put(lockKey, new Response('1', { status: 200, headers: { 'Cache-Control': 'public, max-age=45' } }));
const job = buildAndCacheAccounts(env, cache, user.tenant_id, scope, etag);
if (ctx && ctx.waitUntil) ctx.waitUntil(job.catch(function () {})); else await job;
} catch (e) {}
}

// Manual invoice entry from the dashboard. Most accounts arrive through the
// accounting/CRM integration, but not every job does, so "+ Add Invoice" has to
// create a real row rather than a browser-only one. Without this the invoice
// lived in one tab, vanished on the next refresh, and - because its id looked
// like a real account id - later edits were written to whatever account already
// held that id.
async function handleAccountCreate(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const name = String(body.name || '').trim();
if (!name) return json({ ok: false, error: 'Customer or property name is required.' }, 400);
const amount = Number(body.amount);
if (!isFinite(amount) || amount <= 0) return json({ ok: false, error: 'Enter an invoice amount greater than zero.' }, 400);
// Employees and managers can only file an invoice against their own office.
let office = body.office ? String(body.office).slice(0, 60) : (user.office || null);
if (user.role !== 'admin') office = user.office || null;
if (office) {
const known = resolveOffices(user.tenant_offices);
const key = String(office).trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
if (known[key]) office = key;
else if (known[key.replace(/_/g, '')]) office = key.replace(/_/g, '');
else return json({ ok: false, error: 'Choose one of your company\'s offices for this invoice.' }, 400);
}
// "Days outstanding" from the form becomes a real invoice date, so the age the
// dashboard shows keeps counting on its own from here.
let days = parseInt(body.days, 10);
if (!isFinite(days) || days < 0) days = 0;
if (days > 3650) days = 3650;
const invoicedAt = new Date(Date.now() - days * 86400000).toISOString();
const row = await pgInsert(env, 'accounts', {
tenant_id: user.tenant_id,
office: office,
customer_name: name.slice(0, 200),
meta: body.meta ? String(body.meta).slice(0, 300) : null,
payer: body.payer ? String(body.payer).slice(0, 40) : null,
contact: body.contact ? String(body.contact).slice(0, 120) : null,
contact_email: body.contactEmail ? String(body.contactEmail).trim().slice(0, 200) : null,
claim_number: body.claimNumber ? String(body.claimNumber).slice(0, 80) : null,
invoice_number: body.invoiceNumber ? String(body.invoiceNumber).slice(0, 60) : null,
amount: amount,
invoiced_at: invoicedAt,
status: CADENCE_OPEN_STATUSES.indexOf(String(body.jobStatus || '')) === -1 ? 'in_ar' : String(body.jobStatus),
department: body.department ? String(body.department).slice(0, 40) : null,
category: body.category ? String(body.category).slice(0, 40) : null,
note: body.note ? String(body.note).slice(0, 500) : null,
follow_up_count: 0,
paid_amount: 0
});
if (!row || !row.id) return json({ ok: false, error: 'The invoice could not be saved. Please try again.' }, 500);
await logUserActivity(env, user, row, 'invoice', 'Invoice added manually for ' + name + '.');
await pgInsert(env, 'account_notes', {
tenant_id: user.tenant_id, account_id: row.id,
body: 'Invoice added manually from the dashboard.',
author_name: user.full_name || user.email, source: 'dashboard',
occurred_at: new Date().toISOString()
}).catch(function () {});
return json({ ok: true, accountId: row.id });
}

async function handleTeamList(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let rows;
if (user.role === 'admin') {
rows = await pgSelect(env, 'users', 'tenant_id=' + pgEq(user.tenant_id) + '&select=id,email,full_name,role,office,offices,departments,customer_scope,status&order=id.asc');
} else {
// Managers and employees see only teammates at their own office; admins
// (handled above) see everyone in the company. A user always sees their
// own row, even if no office is set on their profile.
const all = await pgSelect(env, 'users', 'tenant_id=' + pgEq(user.tenant_id) + '&select=id,email,full_name,role,office,offices,departments,customer_scope,status&order=id.asc') || [];
rows = all.filter(function (u) { return String(u.id) === String(user.id) || officesOverlap(user, u); });
}
return json({ ok: true, team: (rows || []).map(function (r) { return Object.assign({}, r, { departments: userDepartments(r), offices: r.role === 'admin' ? null : userOffices(r), customerScope: r.role === 'admin' ? null : (r.customer_scope || null) }); }) });
}

// Business access for a teammate: null (all) or a list of valid department keys.
// Free-text customer access patterns ("billingsley, thousand oaks"): kept
// as typed (trimmed, de-duplicated), null when empty = every customer.
function parseCustomerScope(v) {
if (v === undefined || v === null) return null;
const list = String(v).split(/[,;\n]+/).map(function (x) { return x.trim().replace(/[(),*%"\\]/g, '').replace(/^!/, '-'); }).filter(function (x) { return x.replace(/^-/, '').trim().length >= 2; });
const seen = {}; const out = [];
list.forEach(function (x) { const k = x.toLowerCase(); if (!seen[k]) { seen[k] = 1; out.push(x); } });
return out.length ? out.slice(0, 20).join(', ').slice(0, 500) : null;
}
function parseDepartmentAccess(raw, departments) {
if (raw === undefined || raw === null || raw === '' || raw === 'all') return { value: null };
const list = Array.isArray(raw) ? raw : String(raw).split(',');
const keys = []; const bad = [];
list.forEach(function (k) { k = String(k || '').trim(); if (!k) return; if (departments[k]) { if (keys.indexOf(k) === -1) keys.push(k); } else bad.push(k); });
if (bad.length) return { error: 'Unknown business: ' + bad.join(', ') };
if (!keys.length) return { value: null };
if (keys.length >= Object.keys(departments).length) return { value: null };
return { value: keys };
}
// City access for a teammate: null (all) or a list of valid office keys.
function parseOfficeAccess(raw, offices) {
if (raw === undefined || raw === null || raw === '' || raw === 'all') return { value: null };
const list = Array.isArray(raw) ? raw : String(raw).split(',');
const keys = []; const bad = [];
list.forEach(function (k) { k = String(k || '').trim(); if (!k) return; if (offices[k]) { if (keys.indexOf(k) === -1) keys.push(k); } else bad.push(k); });
if (bad.length) return { error: 'Unknown city: ' + bad.join(', ') };
if (!keys.length) return { value: null };
if (keys.length >= Object.keys(offices).length) return { value: null };
return { value: keys };
}
function describeAccess(office, departments, offices, deptLabels) {
const parts = [];
const cityList = Array.isArray(office) ? office : (office ? [office] : null);
if (cityList && cityList.length) parts.push('at ' + cityList.map(function (k) { return offices[k] || k; }).join(', '));
if (departments && departments.length) parts.push('for ' + departments.map(function (k) { return deptLabels[k] || k; }).join(', '));
return parts.length ? ' ' + parts.join(' ') : ' (all offices and businesses)';
}
async function handleTeamInvite(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const email = (body.email || '').toString().trim().toLowerCase();
const fullName = (body.fullName || '').toString().slice(0, 120);
const role = (body.role || '').toString();
const office = (body.office || '').toString();
const inviteOffices = resolveOffices(user.tenant_offices);
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ ok: false, error: 'Enter a valid email address, e.g. name@company.com' }, 400);
if (role !== 'admin' && role !== 'manager' && role !== 'employee') return json({ ok: false, error: "Role must be 'admin', 'manager' or 'employee'." }, 400);
// Admins see every office and business. Managers and employees can be
// limited to one office (city) and/or to a set of businesses; leaving a
// limit off means "all" on that axis.
// Without the pack (standard companies) the office stays required and no
// business limit applies, exactly as before.
const scopedAccess = claimsOpsOn(user);
if (office && !inviteOffices[office]) return json({ ok: false, error: 'Unknown office.' }, 400);
if (!scopedAccess && role !== 'admin' && !inviteOffices[office]) return json({ ok: false, error: 'A valid office is required for manager and employee accounts.' }, 400);
// Pack companies may hand a teammate several cities (body.offices); the
// first one is also kept in users.office.
const cityCheck = scopedAccess ? parseOfficeAccess(body.offices !== undefined ? body.offices : office, inviteOffices) : { value: office ? [office] : null };
if (cityCheck.error) return json({ ok: false, error: cityCheck.error }, 400);
const officesValue = role === 'admin' ? null : cityCheck.value;
const officeValue = role === 'admin' ? (inviteOffices[office] ? office : (user.office || Object.keys(inviteOffices)[0] || null)) : (officesValue ? officesValue[0] : null);
const deptCheck = scopedAccess ? parseDepartmentAccess(body.departments, resolveDepartments(user.tenant_departments)) : { value: null };
if (deptCheck.error) return json({ ok: false, error: deptCheck.error }, 400);
const departmentsValue = role === 'admin' ? null : deptCheck.value;
// sendInvite: false adds the teammate with the invite held; an admin sends it
// later from the Team tab (POST /api/team/send-invite). Held accounts sit in
// status 'pending' - they take a seat but cannot sign in until invited.
const sendNow = body.sendInvite !== false;
const seatErr = await seatLimitError(env, user);
if (seatErr) return json({ ok: false, error: seatErr, code: 'seat_limit' }, 403);
const existing = await pgSelectOne(env, 'users', 'email=' + pgEq(email) + '&select=id');
if (existing) return json({ ok: false, error: 'That email is already associated with an account.' }, 409);
const throwawaySalt = randomSalt();
const throwawayHash = await hashPassword(randomToken(), throwawaySalt);
const resetToken = sendNow ? randomToken() : null;
const resetExpires = sendNow ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString() : null;
const insertedUser = await pgInsert(env, 'users', {
tenant_id: user.tenant_id, email: email, password_hash: throwawayHash, salt: throwawaySalt, role: role,
email_verified: true, status: sendNow ? 'active' : 'pending', full_name: fullName || null, office: officeValue, offices: officesValue, departments: departmentsValue, customer_scope: role === 'admin' ? null : parseCustomerScope(body.customerScope),
reset_token: resetToken, reset_expires: resetExpires, invited_by: user.id
});
const newUserId = insertedUser ? insertedUser.id : null;
const where = role === 'admin' ? '' : describeAccess(officesValue, departmentsValue, inviteOffices, resolveDepartments(user.tenant_departments));
if (sendNow) {
await sendEmail(env, Object.assign({ to: email, tenantId: user.tenant_id, userId: newUserId, from: OPERATIONS_FROM_EMAIL },
teamInviteEmail(user, { email: email, full_name: fullName, role: role, office: officeValue }, inviteOffices, resetToken)));
await logUserActivity(env, user, null, 'team', 'Invited ' + (fullName || email) + ' (' + email + ') as ' + role + where);
} else {
await logUserActivity(env, user, null, 'team', 'Added ' + (fullName || email) + ' (' + email + ') as ' + role + where + ' - invite not sent yet');
}
return json({ ok: true, id: newUserId, invited: sendNow });
}

// The set-your-password email a new teammate receives.
function teamInviteEmail(admin, target, offices, resetToken) {
const setPasswordUrl = SITE_URL + '/reset-password?token=' + resetToken;
const role = String(target.role || 'employee');
const companyName = escapeHtml(admin.company_name || 'your company');
const adminName = escapeHtml(admin.full_name || admin.email || 'your administrator');
const adminEmail = escapeHtml(admin.email || '');
const html = '<div style="font-family:Arial,sans-serif;color:#171717;max-width:520px;line-height:1.5;">' +
'<h2 style="margin:0 0 12px;">You\'ve been added to clAIms</h2>' +
'<p style="margin:0 0 12px;">' + escapeHtml(target.full_name || target.email) + (role === 'admin' ? ', you have been added as an administrator for ' + companyName + '.' : ', you have been added as a ' + escapeHtml(role) + ' on the ' + escapeHtml((offices && offices[target.office]) || target.office || '') + ' team.') + '</p>' +
'<p style="margin:0 0 12px;">' + adminName + ' invited you to the ' + companyName + ' workspace, where your team tracks open invoices and sends collection follow-ups.</p>' +
'<p style="margin:0 0 12px;">Once you set your password, connect your email from <strong>My Account</strong> so every follow-up you send goes out from your own address and lands in your Sent folder.</p>' +
'<p style="margin-top:20px;"><a href="' + setPasswordUrl + '" style="background:#C29B57;color:#171717;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:700;">Set Your Password</a></p>' +
'<p style="margin-top:24px;font-size:12px;color:#8a8a8a;">This link expires in 7 days. Questions? Contact ' + adminName + (adminEmail ? ' at <a href="mailto:' + adminEmail + '" style="color:#8a8a8a;">' + adminEmail + '</a>' : '') + '.</p>' +
'</div>';
return { subject: "You've been added to clAIms", html: html, kind: 'team_invite' };
}

// POST /api/team/send-invite { id } - admins only. Sends (or re-sends) the
// set-your-password email with a fresh 7-day link; a held account becomes
// active at this point.
async function handleTeamSendInvite(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
let body; try { body = await request.json(); } catch (e) { body = {}; }
const id = parseInt(body.id, 10);
if (!id) return json({ ok: false, error: 'Missing id' }, 400);
const target = await pgSelectOne(env, 'users', 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=id,email,full_name,role,office,status');
if (!target) return json({ ok: false, error: 'Team member not found' }, 404);
if (target.status === 'disabled') return json({ ok: false, error: 'That account was removed. Invite them again from + Invite Team Member.' }, 400);
if (String(target.id) === String(user.id)) return json({ ok: false, error: "That's you." }, 400);
if (target.status === 'pending') { const seatErr = await seatLimitError(env, user); if (seatErr) return json({ ok: false, error: seatErr, code: 'seat_limit' }, 403); }
const resetToken = randomToken();
const resetExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
await pgUpdate(env, 'users', 'id=' + pgEq(target.id), { reset_token: resetToken, reset_expires: resetExpires, status: target.status === 'pending' ? 'active' : target.status });
const offices = resolveOffices(user.tenant_offices);
await sendEmail(env, Object.assign({ to: target.email, tenantId: user.tenant_id, userId: target.id, from: OPERATIONS_FROM_EMAIL }, teamInviteEmail(user, target, offices, resetToken)));
await logUserActivity(env, user, null, 'team', (target.status === 'pending' ? 'Sent the invite to ' : 'Re-sent the invite to ') + (target.full_name || target.email) + ' (' + target.email + ')');
return json({ ok: true, id: target.id, status: target.status === 'pending' ? 'active' : target.status });
}

async function handleTeamUpdate(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
let body;
try { body = await request.json(); } catch (e) { body = {}; }
const id = parseInt(body.id, 10);
if (!id) return json({ ok: false, error: 'Missing id' }, 400);
const target = await pgSelectOne(env, 'users', 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=id,email,full_name,role,office,offices,departments,customer_scope,status');
if (!target) return json({ ok: false, error: 'User not found' }, 404);
if (String(target.id) === String(user.id)) return json({ ok: false, error: 'Change your own details from the profile card on My Account.' }, 400);
const patch = {};
if (body.role !== undefined) {
const role = String(body.role || '');
if (role !== 'admin' && role !== 'manager' && role !== 'employee') return json({ ok: false, error: "Role must be 'admin', 'manager' or 'employee'." }, 400);
if (target.role === 'admin' && role !== 'admin' && (await countActiveAdmins(env, user.tenant_id)) <= 1) return json({ ok: false, error: 'That is the only admin on this company. Make someone else an admin first.' }, 400);
patch.role = role;
}
const newRole = patch.role || target.role;
if (body.offices !== undefined && claimsOpsOn(user)) {
// Several cities at once (pack companies). null = every city.
const cityCheck = parseOfficeAccess(body.offices, resolveOffices(user.tenant_offices));
if (cityCheck.error) return json({ ok: false, error: cityCheck.error }, 400);
patch.offices = cityCheck.value;
patch.office = cityCheck.value ? cityCheck.value[0] : null;
} else if (body.office !== undefined) {
const offices = resolveOffices(user.tenant_offices);
const office = String(body.office || '');
if (office && !offices[office]) return json({ ok: false, error: 'Unknown office.' }, 400);
if (!claimsOpsOn(user) && newRole !== 'admin' && !offices[office]) return json({ ok: false, error: 'A valid office is required.' }, 400);
patch.office = office || null; // null = every office (city)
patch.offices = office ? [office] : null;
}
if (!claimsOpsOn(user) && newRole !== 'admin' && !(patch.office || target.office)) return json({ ok: false, error: 'Managers and employees need an office.' }, 400);
if (body.departments !== undefined && claimsOpsOn(user)) {
const deptCheck = parseDepartmentAccess(body.departments, resolveDepartments(user.tenant_departments));
if (deptCheck.error) return json({ ok: false, error: deptCheck.error }, 400);
patch.departments = deptCheck.value; // null = every business
}
if (body.customerScope !== undefined) patch.customer_scope = parseCustomerScope(body.customerScope);
if (newRole === 'admin') { patch.departments = null; patch.offices = null; patch.customer_scope = null; }
if (!Object.keys(patch).length) return json({ ok: false, error: 'Nothing to change.' }, 400);
await pgUpdate(env, 'users', 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id), patch);
const offices2 = resolveOffices(user.tenant_offices);
const deptLabels2 = resolveDepartments(user.tenant_departments);
await logUserActivity(env, user, null, 'team', 'Updated ' + (target.full_name || target.email) + ' (' + target.email + ')' +
(patch.role ? ' to ' + patch.role : '') +
((patch.office !== undefined || patch.departments !== undefined) && newRole !== 'admin' ? ' - access' + describeAccess(patch.offices !== undefined ? patch.offices : userOffices(target), patch.departments !== undefined ? patch.departments : userDepartments(target), offices2, deptLabels2) : ''));
return json({ ok: true });
}

async function handleTeamRemove(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
let body;
try { body = await request.json(); } catch (e) { body = {}; }
const id = parseInt(body.id, 10);
if (!id) return json({ ok: false, error: 'Missing id' }, 400);
if (String(id) === String(user.id)) return json({ ok: false, error: 'You cannot remove your own account.' }, 400);
const removed = await pgSelectOne(env, 'users', 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id) + '&select=email,full_name,role,status');
if (!removed) return json({ ok: false, error: 'Team member not found' }, 404);
if (removed.role === 'admin' && removed.status !== 'disabled' && (await countActiveAdmins(env, user.tenant_id)) <= 1) return json({ ok: false, error: 'That is the only admin on this company. Make someone else an admin first.' }, 400);
await pgUpdate(env, 'users', 'id=' + pgEq(id) + '&tenant_id=' + pgEq(user.tenant_id), { status: 'disabled' });
// Their open sessions end now, not when the cookie expires.
try { await pgDelete(env, 'sessions', 'user_id=' + pgEq(id)); } catch (e) {}
await logUserActivity(env, user, null, 'team', 'Removed ' + (removed.full_name || removed.email) + ' (' + removed.email + ')' + (removed.role === 'admin' ? ' (admin)' : '') + ' from the team');
return json({ ok: true });
}

async function handleChangePassword(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const currentPassword = (body.currentPassword || '').toString();
const newPassword = (body.newPassword || '').toString();
if (!currentPassword || !newPassword) return json({ ok: false, error: 'Both current and new password are required.' }, 400);
if (newPassword.length < 8) return json({ ok: false, error: 'New password must be at least 8 characters.' }, 400);
const row = await pgSelectOne(env, 'users', 'id=' + pgEq(user.id) + '&select=password_hash,salt');
if (!row) return json({ ok: false, error: 'Account not found.' }, 404);
const computedHash = await hashPassword(currentPassword, row.salt);
if (computedHash !== row.password_hash) return json({ ok: false, error: 'Current password is incorrect.' }, 401);
const newSalt = randomSalt();
const newHash = await hashPassword(newPassword, newSalt);
await pgUpdate(env, 'users', 'id=' + pgEq(user.id), { password_hash: newHash, salt: newSalt });
return json({ ok: true });
}

async function handleBillingPortal(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false }, 401);
  if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
  if (!user.stripe_customer_id) return json({ ok: false, error: 'This account is not connected to Stripe yet. Contact support to set up billing.' });
  const result = await stripeRequest(env, 'POST', 'billing_portal/sessions', {
    customer: user.stripe_customer_id,
    return_url: SITE_URL + '/dashboard'
  });
  if (!result || !result.ok || !result.data || !result.data.url) {
    return json({ ok: false, error: (result && result.error) || 'Unable to open billing portal right now.' });
  }
  return json({ ok: true, url: result.data.url });
}

async function handleSubscriptionInfo(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false }, 401);
  if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
  const plan = user.selected_plan || user.recommended_plan || 'growth';
  if (!user.stripe_customer_id) {
    return json({ ok: true, plan: plan, hasBilling: false, subscription: null });
  }
  const subResult = await getActiveStripeSubscription(env, user.stripe_customer_id);
  if (!subResult.ok) return json({ ok: true, plan: plan, hasBilling: true, subscription: null, stripeError: subResult.error });
  const sub = subResult.data;
  return json({
    ok: true,
    plan: plan,
    hasBilling: true,
    subscription: sub ? {
      status: sub.status,
      cancelAtPeriodEnd: !!sub.cancel_at_period_end,
      currentPeriodEnd: sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : null
    } : null
  });
}

async function handleSubscriptionCancel(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false }, 401);
  if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
  const plan = user.selected_plan || user.recommended_plan || 'growth';
  if (plan === 'enterprise') return json({ ok: false, error: 'Enterprise plans are managed by your account team. Please contact us to make changes.' }, 400);
  if (!user.stripe_customer_id) return json({ ok: false, error: 'No billing account on file for this company yet.' }, 400);
  const subResult = await getActiveStripeSubscription(env, user.stripe_customer_id);
  if (!subResult.ok) return json({ ok: false, error: subResult.error }, 502);
  if (!subResult.data) return json({ ok: false, error: 'No active subscription found to cancel.' }, 404);
  const upd = await stripeRequest(env, 'POST', '/subscriptions/' + subResult.data.id, { cancel_at_period_end: 'true' });
  if (!upd.ok) return json({ ok: false, error: upd.error }, 502);
  const cancelAt = upd.data.current_period_end ? new Date(upd.data.current_period_end * 1000).toISOString() : null;
  try {
    await sendEmail(env, {
      to: NOTIFY_EMAIL,
      subject: 'Subscription cancellation requested: ' + (user.company_name || ''),
      html: '<p>' + escapeHtml(user.company_name || '') + ' (' + escapeHtml(user.email) + ') scheduled their subscription to cancel at the end of the current billing period' + (cancelAt ? (' (' + escapeHtml(cancelAt) + ')') : '') + '.</p>',
      kind: 'subscription_cancel',
      tenantId: user.tenant_id,
      userId: user.id
    });
  } catch (e) {}
  return json({ ok: true, cancelAt: cancelAt });
}

async function handleSubscriptionReactivate(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false }, 401);
  if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
  if (!user.stripe_customer_id) return json({ ok: false, error: 'No billing account on file for this company yet.' }, 400);
  const subResult = await getActiveStripeSubscription(env, user.stripe_customer_id);
  if (!subResult.ok) return json({ ok: false, error: subResult.error }, 502);
  if (!subResult.data) return json({ ok: false, error: 'No active subscription found.' }, 404);
  const upd = await stripeRequest(env, 'POST', '/subscriptions/' + subResult.data.id, { cancel_at_period_end: 'false' });
  if (!upd.ok) return json({ ok: false, error: upd.error }, 502);
  return json({ ok: true });
}

async function handleSubscriptionUpgradeRequest(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false }, 401);
  if (user.role !== 'admin') return json({ ok: false, error: 'Admins only' }, 403);
  const plan = user.selected_plan || user.recommended_plan || 'growth';
  if (plan === 'enterprise') return json({ ok: false, error: 'You are already on the Enterprise plan.' }, 400);
  try {
    await sendEmail(env, {
      to: NOTIFY_EMAIL,
      subject: 'Upgrade requested: ' + (user.company_name || ''),
      html: '<p>' + escapeHtml(user.company_name || '') + ' (' + escapeHtml(user.email) + ') requested an upgrade from their current plan (' + escapeHtml(plan) + ') via the account portal.</p>',
      kind: 'subscription_upgrade_request',
      tenantId: user.tenant_id,
      userId: user.id,
      replyTo: user.email
    });
  } catch (e) {
    return json({ ok: false, error: 'Could not send upgrade request. Please email us directly.' }, 502);
  }
  return json({ ok: true });
}

async function handleSubscriptionPage(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) {
    return new Response(null, {
      status: 302,
      headers: { 'Location': new URL('/', request.url).toString() + '?login=1', 'Cache-Control': NO_STORE }
    });
  }
  const subHtml = withTenantTheme(SUBSCRIPTION_PAGE_HTML, user);
  return injectHelpWidget(new Response(subHtml, { headers: { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': NO_STORE } }), { skipDemoPopup: true });
}

async function handleVerifyEmail(request, env) {
const url = new URL(request.url);
const token = url.searchParams.get('token') || '';
if (!token) return redirectTo('/?verify=missing');

const user = await pgSelectOne(env, 'users', 'verification_token=' + pgEq(token) + '&select=*');
if (!user) return redirectTo('/?verify=invalid');
if (user.verification_expires && new Date(user.verification_expires) < new Date()) {
return redirectTo('/?verify=expired');
}

await pgUpdate(env, 'users', 'id=' + pgEq(user.id), { email_verified: true, verification_token: null });

const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(user.tenant_id) + '&select=*');

if (tenant && user.role === 'admin' && tenant.admin_user_id === user.id) {
// Every company pays before it gets in; the exempt workspace and a company
// that already paid just go to the login.
if (isBillingExempt(tenant) || String(tenant.status || '') === 'active') return redirectTo('/?login=1');
const paymentUrl = checkoutUrlFor(tenant, user.email);
if (!paymentUrl) {
await pgUpdate(env, 'tenants', 'id=' + pgEq(tenant.id), { status: 'verified' });
return redirectTo('/?verify=enterprise');
}
await pgUpdate(env, 'tenants', 'id=' + pgEq(tenant.id), { status: 'payment_pending' });
return redirectTo(paymentUrl);
}

return redirectTo('/?verify=pending-approval');
}

async function handlePendingApprovals(request, env) {
const admin = await getSessionUser(request, env);
if (!admin || admin.role !== 'admin') return json({ ok: false, error: 'Not authorized' }, 403);
const pending = await pgSelect(env, 'users', 'tenant_id=' + pgEq(admin.tenant_id) + '&status=' + pgEq('pending_approval') + '&select=id,email,full_name,status,created_at');
return json({ ok: true, pending: pending });
}

async function handleApproveUser(request, env) {
const admin = await getSessionUser(request, env);
if (!admin || admin.role !== 'admin') return json({ ok: false, error: 'Not authorized' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid body' }, 400); }
const targetId = body.userId;
const target = await pgSelectOne(env, 'users', 'id=' + pgEq(targetId) + '&tenant_id=' + pgEq(admin.tenant_id) + '&select=*');
if (!target) return json({ ok: false, error: 'User not found' }, 404);
if (target.status !== 'pending_approval') return json({ ok: false, error: 'Only pending requests can be approved.' }, 400);
{
const seatErr = await seatLimitError(env, admin);
if (seatErr) return json({ ok: false, error: seatErr, code: 'seat_limit' }, 403);
}
const approvePatch = { status: 'active' };
const wantRole = String(body.role || '').toLowerCase();
approvePatch.role = (wantRole === 'manager' || wantRole === 'employee') ? wantRole : ((target.role === 'manager' || target.role === 'employee') ? target.role : 'employee');
const wantOffice = String(body.office || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
if (wantOffice) approvePatch.office = wantOffice;
else if (!target.office) approvePatch.office = admin.office || Object.keys(resolveOffices(admin.tenant_offices) || {})[0] || null;
await pgUpdate(env, 'users', 'id=' + pgEq(targetId), approvePatch);
await logUserActivity(env, admin, null, 'team', 'Approved ' + (target.full_name || target.email) + ' (' + target.email + ') to join the team');
return json({ ok: true });
}

async function handleRejectUser(request, env) {
const admin = await getSessionUser(request, env);
if (!admin || admin.role !== 'admin') return json({ ok: false, error: 'Not authorized' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid body' }, 400); }
const targetId = body.userId;
const target = await pgSelectOne(env, 'users', 'id=' + pgEq(targetId) + '&tenant_id=' + pgEq(admin.tenant_id) + '&select=*');
if (!target) return json({ ok: false, error: 'User not found' }, 404);
if (String(target.id) === String(admin.id) || target.role === 'admin') return json({ ok: false, error: 'Admins cannot be declined here.' }, 400);
if (target.status !== 'pending_approval') return json({ ok: false, error: 'Only pending requests can be declined.' }, 400);
await pgUpdate(env, 'users', 'id=' + pgEq(targetId), { status: 'rejected' });
try { await pgDelete(env, 'sessions', 'user_id=' + pgEq(targetId)); } catch (e) {}
await logUserActivity(env, admin, null, 'team', 'Declined ' + (target.full_name || target.email) + ' (' + target.email + ')\'s request to join');
return json({ ok: true });
}

async function verifyStripeSignature(env, sigHeader, rawBody) {
  if (!env.STRIPE_WEBHOOK_SECRET) return false;
  const parts = {};
  sigHeader.split(',').forEach(function(p) {
    const idx = p.indexOf('=');
    if (idx === -1) return;
    parts[p.slice(0, idx)] = p.slice(idx + 1);
  });
  const timestamp = parts.t;
  const v1 = parts.v1;
  if (!timestamp || !v1) return false;
  // Stripe's recommended replay window: reject events signed more than 5 minutes ago.
  const ts = Number(timestamp);
  if (!isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const signedPayload = timestamp + '.' + rawBody;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(signedPayload));
  const expected = toHex(sigBuf);
  // Constant-time compare so timing cannot leak the expected signature.
  if (expected.length !== v1.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ v1.charCodeAt(i);
  return diff === 0;
}


/* ---------------------------------------------------------------------------
   Billing mirror
   Stripe stays the source of truth for money. These helpers keep a read-only
   copy in Supabase so the app can gate on plan and status, and so billing can
   be reported across every company without a Stripe round trip per request.
   --------------------------------------------------------------------------- */
const PLAN_KEYS = ['starter', 'growth', 'enterprise'];

// Membership limits, enforced server-side. Seat caps use the top of each
// plan's advertised range; null means unlimited. The base tenant is exempt.
const PLAN_LIMITS = {
  starter:    { name: 'Starter',    seats: 3,    integrations: 1 },
  growth:     { name: 'Growth',     seats: 8,    integrations: null },
  enterprise: { name: 'Enterprise', seats: null, integrations: null }
};
function planKeyFor(userOrTenant) {
  const key = (userOrTenant && (userOrTenant.selected_plan || userOrTenant.recommended_plan)) || 'starter';
  return PLAN_LIMITS[key] ? key : 'starter';
}
function planLimitsFor(userOrTenant) { return PLAN_LIMITS[planKeyFor(userOrTenant)]; }
// Admins who can still sign in (held invites don't count). A company is
// never left without one.
async function countActiveAdmins(env, tenantId) {
  const rows = await pgSelect(env, 'users', 'tenant_id=' + pgEq(tenantId) + '&role=' + pgEq('admin') + '&status=' + pgEq('active') + '&select=id') || [];
  return rows.length;
}
async function countSeatsUsed(env, tenantId) {
  // Demo teammates (the sample roster) never take up a paid seat.
  const rows = await pgSelect(env, 'users', 'tenant_id=' + pgEq(tenantId) + '&status=in.(active,pending)&email=not.like.' + encodeURIComponent('*@' + DEMO_EMAIL_DOMAIN) + '&select=id') || [];
  return rows.length;
}
async function countIntegrationsConnected(env, tenantId) {
  const rows = await pgSelect(env, 'integrations', 'tenant_id=' + pgEq(tenantId) + '&status=' + pgEq('connected') + '&select=id') || [];
  return rows.length;
}
// Returns an error string when the tenant has no free seat, else null.
async function seatLimitError(env, user) {
  if (isBillingExempt(user)) return null;
  const limits = planLimitsFor(user);
  if (!limits.seats) return null;
  const used = await countSeatsUsed(env, user.tenant_id);
  if (used < limits.seats) return null;
  return 'Your ' + limits.name + ' plan includes up to ' + limits.seats + ' user seats and all of them are in use. Remove a teammate or upgrade your plan to add more.';
}

async function pgUpsert(env, table, data, conflictColumn) {
return await pgFetch(env, 'POST', table, 'on_conflict=' + encodeURIComponent(conflictColumn), data, 'resolution=merge-duplicates');
}

function isoFromUnix(ts) {
return ts ? new Date(ts * 1000).toISOString() : null;
}

// Derive our plan key from whatever Stripe gives us, checking lookup key,
// nickname, metadata, product name and finally the price id.
function planFromStripePrice(price) {
if (!price) return null;
const product = price.product && typeof price.product === 'object' ? price.product : null;
const haystack = [
price.lookup_key,
price.nickname,
price.metadata && price.metadata.plan,
product && product.name,
product && product.metadata && product.metadata.plan,
price.id
].filter(Boolean).join(' ').toLowerCase();
for (let i = 0; i < PLAN_KEYS.length; i++) {
if (haystack.indexOf(PLAN_KEYS[i]) !== -1) return PLAN_KEYS[i];
}
return null;
}

// Non-payment locks a company; it is never deleted. Every record stays in
// place and access resumes the moment a payment succeeds.
// Rule: a company keeps access through the end of the period it has already
// paid for (tenants.paid_through, taken from the last paid invoice), and is
// frozen after that - whether it cancelled or its payment was declined.
// Lock states:
//   past_due -> 'grace' until access_until (= paid_through), then 'locked'.
//               A declined renewal has paid_through in the past, so it locks
//               immediately; a declined mid-cycle charge keeps access until
//               the paid period ends.
//   canceled -> 'grace' until access_until (= paid_through, or 30 days after
//               the last successful payment when paid_through is unknown),
//               then 'locked'.
//   anything that is not 'active' and has never paid (pending_verification,
//               verified, payment_pending) -> 'locked' (see 'payment_required'
//               in fetch()/lockedPageHtml). A company only becomes active
//               through a successful Stripe payment.
// The platform's own exempt workspace (info@claims-collection.net) is never
// locked; it is the only company exempt from payment.
const CANCELED_GRACE_DAYS = 30;
function tenantLockState(tenant, now) {
  if (!tenant) return 'ok';
  if (isBillingExempt(tenant)) return 'ok';
  const status = String(tenant.status || '');
  if (status === 'active') return 'ok';
  if (status === 'past_due' || status === 'canceled') {
    const until = tenant.access_until ? new Date(tenant.access_until).getTime() : 0;
    return (until && (now || Date.now()) < until) ? 'grace' : 'locked';
  }
  return 'locked';
}
// True for a company that has never completed a payment (as opposed to one
// that paid before and lapsed). Drives the wording and the call to action.
function tenantNeverPaid(tenant) {
  const status = String((tenant && tenant.status) || '');
  return status !== 'active' && status !== 'past_due' && status !== 'canceled';
}
// End of the service period a paid invoice covers: the latest line-item
// period end (line periods are the service window; the invoice's own
// period_start/end describe the usage window that preceded it).
function invoicePaidThrough(invoice) {
  let latest = 0;
  const lines = (invoice && invoice.lines && invoice.lines.data) || [];
  for (let i = 0; i < lines.length; i++) {
    const p = lines[i] && lines[i].period;
    if (p && p.end && p.end > latest) latest = p.end;
  }
  if (!latest && invoice && invoice.period_end) latest = invoice.period_end;
  return latest ? new Date(latest * 1000).toISOString() : null;
}
// The date access should end for a tenant that cancelled or failed to pay:
// the end of what it already paid for, if that is still in the future.
function accessEndFromPaidThrough(tenant) {
  const pt = tenant && tenant.paid_through ? new Date(tenant.paid_through).getTime() : 0;
  return (pt && pt > Date.now()) ? new Date(pt).toISOString() : null;
}
function isTenantLocked(tenant) { return tenantLockState(tenant, Date.now()) === 'locked'; }
// Paths a company still needs in order to pay its way back out of a lock:
// identity, logout, and every billing/payment surface.
function allowedWhileLocked(pathname) {
return pathname === '/api/me' ||
pathname === '/api/logout' ||
pathname === '/api/login' ||
pathname === '/api/login/verify' ||
pathname === '/api/billing-portal' ||
pathname === '/api/subscription' ||
pathname === '/api/subscription/reactivate' ||
pathname === '/api/transactions' ||
pathname === '/api/stripe-webhook';
}
async function lockedTenantFor(request, env) {
const user = await getSessionUser(request, env);
if (!user) return null;
const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(user.tenant_id) + '&select=id,status,company_name,slug,access_until,selected_plan,recommended_plan');
if (!tenant || !isTenantLocked(tenant)) return null;
return { user: user, tenant: tenant };
}
// JSON body for a request from a company without access: one that never paid
// (payment_required - admins get the Stripe checkout link) or one that paid
// before and lapsed (billing_hold - admins fix it in the billing portal).
function lockedApiBody(info) {
const isAdmin = info.user.role === 'admin';
if (tenantNeverPaid(info.tenant)) {
const url = checkoutUrlFor(info.tenant, info.user.email);
return { ok: false, locked: true, code: 'payment_required', role: info.user.role, redirect: isAdmin ? url : null,
error: isAdmin
? (url ? 'Your company account is not active yet. Finish payment to activate it.' : 'Your plan requires a custom quote. Our team will reach out shortly, or contact info@claims-collection.net.')
: "Your company's account is not active yet. Ask your company admin to finish payment." };
}
return { ok: false, locked: true, code: 'billing_hold', role: info.user.role,
error: isAdmin
? 'Access on hold due to no payment. Add or edit your payment method, or submit payment promptly, to be granted access.'
: 'Access on hold due to no payment. Ask your company admin to add or edit the payment method.' };
}
// Sign-in policy for a company that is not paid up (the exempt workspace is
// never gated). Never paid: the admin is sent to Stripe to pay (or told a
// quote is coming) and everyone else waits for the admin. Paid before and
// lapsed: admins may sign in to fix billing - the hold page takes over from
// there - while everyone else is told access is on hold. During a grace
// window everyone still gets in. Returns the JSON body to refuse with, or null.
function loginPaymentGate(tenant, user) {
if (!tenant || isBillingExempt(tenant)) return null;
const state = tenantLockState(tenant, Date.now());
if (state === 'ok' || state === 'grace') return null;
const isAdmin = user.role === 'admin';
if (tenantNeverPaid(tenant)) {
if (!isAdmin) return { ok: false, code: 'payment_required', error: "Your company's account is not active yet. Ask your company admin to finish payment." };
const url = checkoutUrlFor(tenant, user.email);
if (url) return { ok: false, code: 'payment_required', error: 'Your company account is verified — finish payment to activate it.', redirect: url };
return { ok: false, code: 'custom_quote', error: 'Your plan requires a custom quote. Our team will reach out shortly, or contact info@claims-collection.net.' };
}
if (isAdmin) return null;
return { ok: false, code: 'billing_hold', error: 'Access on hold due to no payment. Ask your company admin to add or edit the payment method.' };
}
function lockedPageHtml(info) {
const isAdmin = info.user.role === 'admin';
const company = escapeHtml(info.tenant.company_name || 'Your company');
if (tenantNeverPaid(info.tenant)) {
const url = checkoutUrlFor(info.tenant, info.user.email);
const payAction = isAdmin
? (url
? '<p style="margin:28px 0;display:flex;gap:10px;flex-wrap:wrap;">' +
'<a href="' + escapeHtml(url) + '" style="background:#171717;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Complete payment</a>' +
'<a href="/dashboard" style="border:1px solid #DCC393;color:#171717;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">I\'ve paid &mdash; re-check</a></p>'
: '<p style="color:#615D53;">Your plan requires a custom quote. Our team will reach out shortly, or contact <a href="mailto:info@claims-collection.net" style="color:#171717;">info@claims-collection.net</a>.</p>')
: '<p style="color:#615D53;">Ask an admin at your company to finish payment. Access starts automatically the moment the subscription payment goes through.</p>';
return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">' +
'<meta name="viewport" content="width=device-width, initial-scale=1.0">' +
'<title>Payment required - clAIms</title>' + BRAND_FONTS_HEAD + '<style>' + BRAND_BASE_CSS + '</style></head>' +
'<body style="margin:0;background:#F5F2EA;font-family:' + BRAND_FONT_BODY + ';color:#171717;">' +
'<div style="max-width:560px;margin:14vh auto;background:#fff;border:1px solid #E5E0D2;border-radius:14px;padding:36px 40px;">' +
'<div style="font-size:12px;letter-spacing:.08em;color:#C29B57;font-weight:700;">PAYMENT REQUIRED</div>' +
'<h1 style="font-size:24px;margin:10px 0 14px;">Finish payment to activate ' + company + '</h1>' +
'<p style="color:#2B2A27;line-height:1.6;">' + company + '\'s clAIms account has not been activated yet. Access for every user starts the moment the subscription payment goes through.</p>' +
payAction +
'<p style="color:#9C978A;font-size:12.5px;">Questions? Email info@claims-collection.net</p>' +
'</div></body></html>';
}
const action = isAdmin
? '<p style="margin:28px 0;display:flex;gap:10px;flex-wrap:wrap;">' +
'<a href="/account/subscription" style="background:#171717;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Add or edit payment method</a>' +
'<a href="/dashboard" style="border:1px solid #DCC393;color:#171717;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">I\'ve submitted payment &mdash; re-check</a></p>'
: '<p style="color:#615D53;">Ask an admin at your company to add or edit the payment method. Access returns automatically once payment is received.</p>';
return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">' +
'<meta name="viewport" content="width=device-width, initial-scale=1.0">' +
'<title>Access on hold - clAIms</title>' + BRAND_FONTS_HEAD + '<style>' + BRAND_BASE_CSS + '</style></head>' +
'<body style="margin:0;background:#F5F2EA;font-family:' + BRAND_FONT_BODY + ';color:#171717;">' +
'<div style="max-width:560px;margin:14vh auto;background:#fff;border:1px solid #E5E0D2;border-radius:14px;padding:36px 40px;">' +
'<div style="font-size:12px;letter-spacing:.08em;color:#C29B57;font-weight:700;">ACCESS ON HOLD</div>' +
'<h1 style="font-size:24px;margin:10px 0 14px;">Access on hold due to no payment</h1>' +
'<p style="color:#2B2A27;line-height:1.6;">' + company + '\'s subscription payment has not come through, so access is on hold for every user. ' +
'Add or edit your payment method, or submit payment promptly, to be granted access. ' +
'<strong>Nothing has been deleted.</strong> Your accounts, notes, documents and payment history are all still here, and access is restored the moment a payment goes through.</p>' +
action +
'<p style="color:#9C978A;font-size:12.5px;">Questions? Email info@claims-collection.net</p>' +
'</div></body></html>';
}

// Map a Stripe subscription status onto the company's access status. Only a
// subscription Stripe itself reports as 'active' (i.e. paid) activates a
// company. A trial, a subscription whose first payment has not gone through
// ('incomplete') or any status we do not know never grants access on its own:
// a company that has not paid stays waiting for payment, and a company with a
// payment history keeps whatever state that history earned it (its grace
// window is not extended or cut short by a courtesy trial).
function subscriptionStatusToTenantStatus(status, currentStatus) {
const s = String(status || '');
if (s === 'active') return 'active';
if (s === 'past_due' || s === 'unpaid' || s === 'paused') return 'past_due';
if (s === 'canceled' || s === 'incomplete_expired') return 'canceled';
const cur = String(currentStatus || '');
if (cur === 'active' || cur === 'past_due' || cur === 'canceled') return cur;
return 'payment_pending';
}

async function tenantIdForStripeCustomer(env, customerId, fallbackTenantId) {
if (fallbackTenantId) return fallbackTenantId;
if (!customerId) return null;
const row = await pgSelectOne(env, 'tenants', 'stripe_customer_id=' + pgEq(customerId) + '&select=id');
return row ? row.id : null;
}

async function mirrorSubscription(env, sub, tenantIdHint) {
if (!sub || !sub.id) return null;
const tenantId = await tenantIdForStripeCustomer(env, sub.customer, tenantIdHint);
if (!tenantId) return null;
const item = sub.items && sub.items.data && sub.items.data[0];
const price = item && item.price;
const plan = planFromStripePrice(price);
const productId = price ? (typeof price.product === 'string' ? price.product : (price.product && price.product.id) || null) : null;
await pgUpsert(env, 'subscriptions', {
tenant_id: tenantId,
stripe_subscription_id: sub.id,
stripe_customer_id: sub.customer || null,
stripe_price_id: price ? price.id : null,
stripe_product_id: productId,
plan: plan,
status: sub.status || 'unknown',
quantity: item ? item.quantity : null,
unit_amount: price && price.unit_amount != null ? price.unit_amount / 100 : null,
currency: price ? price.currency : null,
billing_interval: price && price.recurring ? price.recurring.interval : null,
current_period_start: isoFromUnix(sub.current_period_start),
current_period_end: isoFromUnix(sub.current_period_end),
cancel_at_period_end: !!sub.cancel_at_period_end,
canceled_at: isoFromUnix(sub.canceled_at),
updated_at: new Date().toISOString()
}, 'stripe_subscription_id');
// Where the company stands now decides what this event may do to it.
let current = null;
try { current = await pgSelectOne(env, 'tenants', 'id=' + pgEq(tenantId) + '&select=id,slug,status,selected_plan,recommended_plan,paid_through'); } catch (e) {}
const currentStatus = current ? String(current.status || '') : '';
const previousPlan = current ? (current.selected_plan || current.recommended_plan || null) : null;
let nextStatus = null;
if (isBillingExempt(current)) {
// The exempt workspace is never activated, held or cancelled by billing.
nextStatus = null;
} else if (tenantNeverPaid(current)) {
// A company that has never paid is activated only by a confirmed payment
// (checkout paid, delayed payment confirmed, paid invoice) - never by a
// subscription object on its own, whatever its status. Until then it keeps
// waiting for payment.
nextStatus = currentStatus || 'payment_pending';
} else {
nextStatus = subscriptionStatusToTenantStatus(sub.status, currentStatus);
}
const patch = {};
if (nextStatus && nextStatus !== currentStatus) patch.status = nextStatus;
if (plan) patch.selected_plan = plan;
if (nextStatus === 'canceled' || nextStatus === 'past_due') {
// Access continues through the end of the period already paid for, then
// the company is frozen. paid_through comes from the last paid invoice; if
// it is unknown, fall back to 30 days after the last successful payment on
// record. With no successful payment on record there is nothing to honour,
// so the hold starts now.
let accessUntil = accessEndFromPaidThrough(current);
if (!accessUntil && !(current && current.paid_through)) {
let lastPaid = null;
try {
const paidRows = await pgSelect(env, 'payments', 'tenant_id=' + pgEq(tenantId) + '&status=' + pgEq('paid') + '&amount_paid=gt.0&select=paid_at&order=paid_at.desc.nullslast&limit=1');
if (paidRows && paidRows[0] && paidRows[0].paid_at) lastPaid = new Date(paidRows[0].paid_at).getTime();
} catch (e) {}
if (lastPaid) {
const candidate = lastPaid + CANCELED_GRACE_DAYS * 86400000;
if (candidate > Date.now()) accessUntil = new Date(candidate).toISOString();
}
}
patch.access_until = accessUntil;
} else if (nextStatus === 'active') {
patch.access_until = null;
}
if (Object.keys(patch).length) await pgUpdate(env, 'tenants', 'id=' + pgEq(tenantId), patch);
// The lock is enforced per-request in fetch() and handleDashboard, so it applies
// immediately without purging session rows here.
if (plan && previousPlan && plan !== previousPlan && nextStatus === 'active') {
try { await notifyPlanChange(env, tenantId, previousPlan, plan, 'stripe'); } catch (e) {}
}
return tenantId;
}

// Announce a plan change (upgrade or downgrade) to the company's admins and to
// the internal alerts inbox. The new limits are already live server-side the
// moment tenants.selected_plan changes; this makes sure people know.
async function notifyPlanChange(env, tenantId, fromPlan, toPlan, source) {
const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(tenantId) + '&select=id,company_name,selected_plan,recommended_plan');
if (!tenant) return;
const fromLimits = PLAN_LIMITS[fromPlan] || null;
const toLimits = PLAN_LIMITS[toPlan] || PLAN_LIMITS.starter;
const fromName = fromLimits ? fromLimits.name : (fromPlan || 'previous plan');
const toName = toLimits.name;
const seatsUsed = await countSeatsUsed(env, tenantId);
const overBy = (toLimits.seats && seatsUsed > toLimits.seats) ? (seatsUsed - toLimits.seats) : 0;
const upgrade = !fromLimits || (toLimits.seats === null) || (fromLimits.seats !== null && toLimits.seats !== null && toLimits.seats > fromLimits.seats);
const seatsLabel = toLimits.seats ? ('up to ' + toLimits.seats + ' user seats') : 'unlimited user seats';
const integLabel = toLimits.integrations ? (toLimits.integrations + ' accounting/CRM integration') : 'unlimited integrations';
const billingNote = source === 'stripe'
? (upgrade ? 'The prorated difference for the rest of the current billing period is charged to your card on file; your regular price applies from the next renewal.' : 'A prorated credit for the rest of the current billing period is applied to your next invoice; your new price applies from the next renewal.')
: 'Your billing has been adjusted by the clAIms team.';
const admins = await pgSelect(env, 'users', 'tenant_id=' + pgEq(tenantId) + '&role=' + pgEq('admin') + '&status=' + pgEq('active') + '&select=id,email,full_name') || [];
for (const admin of admins) {
if (!admin.email) continue;
const html = '<div style="font-family:Arial,sans-serif;color:#171717;max-width:560px;">' +
'<h2 style="margin:0 0 12px;">Your clAIms plan is now ' + escapeHtml(toName) + '</h2>' +
'<p>Hi ' + escapeHtml(admin.full_name || '') + ',</p>' +
'<p>' + escapeHtml(tenant.company_name || 'Your company') + ' has moved from the <strong>' + escapeHtml(fromName) + '</strong> plan to the <strong>' + escapeHtml(toName) + '</strong> plan. The change is live now across your whole workspace: ' + escapeHtml(seatsLabel) + ' and ' + escapeHtml(integLabel) + '.</p>' +
'<p>' + escapeHtml(billingNote) + '</p>' +
(overBy ? ('<p style="background:#FFF4E5;border:1px solid #F2C879;border-radius:8px;padding:10px 12px;"><strong>Action needed:</strong> your team currently has ' + seatsUsed + ' users but the ' + escapeHtml(toName) + ' plan includes ' + toLimits.seats + ' seats. Please remove ' + overBy + ' teammate' + (overBy === 1 ? '' : 's') + ' from the Team page; new invites are blocked until you are within the limit.</p>') : '') +
'<p><a href="' + SITE_URL + '/account" style="background:#171717;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block;">View your account</a></p>' +
'</div>';
await sendEmail(env, { to: admin.email, subject: 'Your clAIms plan is now ' + toName, html: html, kind: 'plan_changed', tenantId: tenantId, userId: admin.id, from: OPERATIONS_FROM_EMAIL });
}
const internal = '<div style="font-family:sans-serif;"><h2>Plan changed</h2><p><b>' + escapeHtml(tenant.company_name || 'A company') + '</b> moved from ' + escapeHtml(fromName) + ' to ' + escapeHtml(toName) + ' (' + escapeHtml(source) + '). Seats in use: ' + seatsUsed + (toLimits.seats ? (' of ' + toLimits.seats) : '') + (overBy ? (' - OVER LIMIT by ' + overBy) : '') + '. Admins notified: ' + admins.length + '.</p></div>';
await sendEmail(env, { to: NOTIFY_EMAIL, subject: 'Plan changed: ' + (tenant.company_name || 'Unknown company') + ' -> ' + toName, html: internal, kind: 'plan_changed_internal', tenantId: tenantId });
}

// Admin action: move a company to a different plan. When the company has a live
// Stripe subscription the change is made in Stripe (with proration) and the
// webhook then updates our records and emails the admins; otherwise the plan is
// set directly and the same notifications go out.
async function handleAdminOnboardingPlan(request, env) {
if (!adminKeyOk(request, env)) return json({ ok: false, error: 'Not authorized' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const tenantId = parseInt(body.tenantId, 10);
const plan = String(body.plan || '').toLowerCase();
if (!tenantId || !PLAN_LIMITS[plan]) return json({ ok: false, error: 'tenantId and a valid plan (starter, growth, enterprise) are required' }, 400);
const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(tenantId) + '&select=id,slug,company_name,selected_plan,recommended_plan,stripe_customer_id');
if (!tenant) return json({ ok: false, error: 'Company not found' }, 404);
if (tenant.slug === 'base') return json({ ok: false, error: 'The internal workspace has no plan to change' }, 400);
const previousPlan = tenant.selected_plan || tenant.recommended_plan || null;
if (previousPlan === plan) return json({ ok: true, unchanged: true, plan: plan });
// Try Stripe first.
if (tenant.stripe_customer_id) {
const subResult = await getActiveStripeSubscription(env, tenant.stripe_customer_id);
if (subResult && subResult.ok && subResult.data && subResult.data.id) {
const sub = subResult.data;
const item = sub.items && sub.items.data && sub.items.data[0];
const prices = await stripeRequest(env, 'GET', '/prices', { active: 'true', limit: '100', 'expand[]': 'data.product' });
let target = null;
if (prices && prices.ok && prices.data && prices.data.data) {
for (const p of prices.data.data) {
if (p.type !== 'recurring') continue;
if (planFromStripePrice(p) === plan) { target = p; break; }
}
}
if (!target) return json({ ok: false, error: 'No active recurring Stripe price is named for the ' + PLAN_LIMITS[plan].name + ' plan. Create one in Stripe (product or price name containing "' + plan + '") and try again, or contact support to set the plan without changing billing.' }, 400);
if (item && item.price && item.price.id === target.id) {
await pgUpdate(env, 'tenants', 'id=' + pgEq(tenantId), { selected_plan: plan });
await notifyPlanChange(env, tenantId, previousPlan, plan, 'manual');
return json({ ok: true, via: 'database', plan: plan, note: 'Stripe was already on this price; records updated.' });
}
const params = { 'items[0][id]': item ? item.id : '', 'items[0][price]': target.id, proration_behavior: 'create_prorations' };
const upd = await stripeRequest(env, 'POST', '/subscriptions/' + sub.id, params);
if (!upd || !upd.ok) return json({ ok: false, error: (upd && upd.error) || 'Stripe rejected the plan change' }, 502);
// The customer.subscription.updated webhook normally lands within a second or
// two and does the record update + admin emails. Give it a moment; if it has
// not arrived, do the same work here so the change is never left half-done.
await new Promise(function (resolve) { setTimeout(resolve, 2500); });
const nowRow = await pgSelectOne(env, 'tenants', 'id=' + pgEq(tenantId) + '&select=selected_plan');
if (!nowRow || nowRow.selected_plan !== plan) {
await pgUpdate(env, 'tenants', 'id=' + pgEq(tenantId), { selected_plan: plan });
await notifyPlanChange(env, tenantId, previousPlan, plan, 'stripe');
}
return json({ ok: true, via: 'stripe', plan: plan, priceId: target.id });
}
}
// No live Stripe subscription (enterprise / manual billing): set the plan directly.
await pgUpdate(env, 'tenants', 'id=' + pgEq(tenantId), { selected_plan: plan });
await notifyPlanChange(env, tenantId, previousPlan, plan, 'manual');
return json({ ok: true, via: 'database', plan: plan, note: 'No Stripe subscription on file - plan set directly; adjust their billing manually.' });
}

async function mirrorInvoice(env, invoice, statusOverride) {
if (!invoice || !invoice.id) return null;
const tenantId = await tenantIdForStripeCustomer(env, invoice.customer, null);
const line = invoice.lines && invoice.lines.data && invoice.lines.data[0];
await pgUpsert(env, 'payments', {
tenant_id: tenantId,
stripe_invoice_id: invoice.id,
stripe_customer_id: invoice.customer || null,
stripe_subscription_id: invoice.subscription || null,
stripe_payment_intent_id: typeof invoice.payment_intent === 'string' ? invoice.payment_intent : null,
description: (line && line.description) || invoice.description || 'Subscription',
amount_due: invoice.amount_due != null ? invoice.amount_due / 100 : null,
amount_paid: invoice.amount_paid != null ? invoice.amount_paid / 100 : null,
currency: invoice.currency || null,
status: statusOverride || invoice.status || 'open',
failure_reason: (invoice.last_finalization_error && invoice.last_finalization_error.message) || null,
period_start: isoFromUnix(invoice.period_start),
period_end: isoFromUnix(invoice.period_end),
paid_at: isoFromUnix(invoice.status_transitions && invoice.status_transitions.paid_at),
hosted_invoice_url: invoice.hosted_invoice_url || null,
invoice_pdf: invoice.invoice_pdf || null,
updated_at: new Date().toISOString()
}, 'stripe_invoice_id');
return tenantId;
}

// The one way a company becomes active: a confirmed Stripe payment. Called
// from checkout.session.completed (payment_status 'paid'),
// checkout.session.async_payment_succeeded (delayed payment methods) and
// invoice.paid with a non-zero amount. Idempotent - a company that is already
// active just has its Stripe customer and paid-through date kept current.
// Returns 'activated' | 'restored' | 'unchanged' | null (unknown tenant).
async function activateTenantAfterPayment(env, tenantId, opts) {
opts = opts || {};
const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(tenantId) + '&select=*');
if (!tenant) return null;
if (isBillingExempt(tenant)) return 'unchanged';
const firstActivation = tenantNeverPaid(tenant);
const restored = !firstActivation && String(tenant.status || '') !== 'active';
const patch = {};
if (opts.customerId && tenant.stripe_customer_id !== opts.customerId) patch.stripe_customer_id = opts.customerId;
if (opts.paidThrough && (!tenant.paid_through || new Date(opts.paidThrough).getTime() > new Date(tenant.paid_through).getTime())) patch.paid_through = opts.paidThrough;
if (firstActivation || restored) { patch.status = 'active'; patch.access_until = null; }
// Only seed integration_status on first activation - a re-checkout or plan
// change must not wipe out a company's onboarding progress.
if (firstActivation && !tenant.integration_status) patch.integration_status = 'not_started';
if (Object.keys(patch).length) await pgUpdate(env, 'tenants', 'id=' + pgEq(tenantId), patch);
if (firstActivation) {
// The admin who signed the company up has been waiting in pending_verification.
await pgUpdate(env, 'users', 'tenant_id=' + pgEq(tenantId) + '&role=' + pgEq('admin') + '&status=' + pgEq('pending_verification'), { status: 'active' });
try {
const notifyHtml = '<div style="font-family:sans-serif;"><h2>Payment received</h2><p>' + escapeHtml(tenant.company_name || ('Tenant ' + tenantId)) + ' has completed payment and is now active. Plan: ' + escapeHtml(tenant.selected_plan || tenant.recommended_plan || 'n/a') + '. Confirmed via ' + escapeHtml(opts.source || 'stripe') + '.</p></div>';
await sendEmail(env, { to: NOTIFY_EMAIL, subject: 'Payment received: ' + (tenant.company_name || ('Tenant ' + tenantId)), html: notifyHtml, kind: 'payment_received', tenantId: tenant.id });
} catch (e) {}
return 'activated';
}
return restored ? 'restored' : 'unchanged';
}

// Tell the internal inbox about a checkout that finished without money
// changing hands (a trial, a 100% discount, or a delayed payment method still
// clearing). The company is not activated until a payment actually lands.
async function notifyCheckoutWithoutPayment(env, tenant, session, reason) {
try {
const name = tenant ? (tenant.company_name || ('Tenant ' + tenant.id)) : ('Tenant ' + (session.client_reference_id || '?'));
const html = '<div style="font-family:sans-serif;"><h2>Checkout completed without payment</h2>' +
'<p><b>' + escapeHtml(name) + '</b> completed Stripe checkout with payment status <b>' + escapeHtml(String(session.payment_status || 'unknown')) + '</b> (' + escapeHtml(reason) + ').</p>' +
'<p>Per the billing policy, only the ' + escapeHtml(BILLING_EXEMPT_ADMIN_EMAIL) + ' workspace is exempt from payment, so this company stays inactive until a real payment goes through. ' +
'It will activate automatically on the first paid invoice (for example when a trial ends and the first charge succeeds, or when a bank debit clears).</p>' +
(session.customer ? '<p>Stripe customer: ' + escapeHtml(String(session.customer)) + '</p>' : '') +
'</div>';
await sendEmail(env, { to: NOTIFY_EMAIL, subject: 'Checkout without payment: ' + name, html: html, kind: 'checkout_unpaid', tenantId: tenant ? tenant.id : null });
} catch (e) {}
}


// Internal billing roll-up. Reads only from the Supabase mirror, so it is fast
// and works even if Stripe is unreachable. Gated on the same export key as the
// accounts export rather than a customer session.
async function handleAdminBillingData(request, env) {
const url = new URL(request.url);
const key = url.searchParams.get('key') || request.headers.get('X-Export-Key') || '';
if (!env.ADMIN_EXPORT_KEY || key !== env.ADMIN_EXPORT_KEY) {
return json({ ok: false, error: 'Not authorized' }, 401);
}
const tenants = await pgSelect(env, 'tenants', 'select=id,slug,company_name,status,selected_plan,recommended_plan,integration_status,stripe_customer_id,created_at&order=id.asc');
const subs = await pgSelect(env, 'subscriptions', 'select=*&order=updated_at.desc');
const pays = await pgSelect(env, 'payments', 'select=*&order=paid_at.desc.nullslast&limit=500');
const subsByTenant = {};
subs.forEach(function (s) { if (!subsByTenant[s.tenant_id]) subsByTenant[s.tenant_id] = s; });
const paysByTenant = {};
pays.forEach(function (p) { if (!paysByTenant[p.tenant_id]) paysByTenant[p.tenant_id] = []; paysByTenant[p.tenant_id].push(p); });
const rows = tenants.map(function (t) {
const sub = subsByTenant[t.id] || null;
const list = paysByTenant[t.id] || [];
const paid = list.filter(function (p) { return p.status === 'paid'; });
const failed = list.filter(function (p) { return p.status === 'payment_failed'; });
const lastPaid = paid[0] || null;
let mrr = 0;
if (sub && (sub.status === 'active' || sub.status === 'trialing') && sub.unit_amount != null) {
const qty = sub.quantity || 1;
mrr = Number(sub.unit_amount) * qty;
if (sub.billing_interval === 'year') mrr = mrr / 12;
}
return {
tenantId: t.id,
company: t.company_name,
slug: t.slug,
tenantStatus: t.status,
plan: (sub && sub.plan) || t.selected_plan || t.recommended_plan || null,
subscriptionStatus: sub ? sub.status : null,
cancelAtPeriodEnd: sub ? !!sub.cancel_at_period_end : false,
currentPeriodEnd: sub ? sub.current_period_end : null,
mrr: Math.round(mrr * 100) / 100,
lastPaymentAt: lastPaid ? lastPaid.paid_at : null,
lastPaymentAmount: lastPaid ? Number(lastPaid.amount_paid || 0) : null,
lifetimePaid: Math.round(paid.reduce(function (sum, p) { return sum + Number(p.amount_paid || 0); }, 0) * 100) / 100,
failedCount: failed.length,
hasBilling: !!t.stripe_customer_id,
createdAt: t.created_at
};
});
const totals = {
companies: rows.length,
paying: rows.filter(function (r) { return r.subscriptionStatus === 'active' || r.subscriptionStatus === 'trialing'; }).length,
pastDue: rows.filter(function (r) { return r.tenantStatus === 'past_due' || r.subscriptionStatus === 'past_due'; }).length,
canceling: rows.filter(function (r) { return r.cancelAtPeriodEnd; }).length,
mrr: Math.round(rows.reduce(function (s, r) { return s + r.mrr; }, 0) * 100) / 100,
lifetime: Math.round(rows.reduce(function (s, r) { return s + r.lifetimePaid; }, 0) * 100) / 100
};
return json({ ok: true, totals: totals, companies: rows, recentPayments: pays.slice(0, 50) });
}


const ADMIN_BILLING_PAGE_HTML = '<!DOCTYPE html><html><head><meta charset="UTF-8">' +
'<meta name="viewport" content="width=device-width,initial-scale=1">' +
'<meta name="robots" content="noindex,nofollow">' +
'<title>Billing - Internal</title>' +
'<style>' +
'body{margin:0;background:#F5F2EA;color:#171717;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif;}' +
'.wrap{max-width:1180px;margin:0 auto;padding:28px 20px 60px;}' +
'h1{font-size:22px;margin:0 0 4px;}' +
'.sub{color:#615D53;font-size:13px;margin:0 0 22px;}' +
'.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:22px;}' +
'.card{background:#fff;border:1px solid #E5E0D2;border-radius:10px;padding:14px 16px;}' +
'.card .k{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#8a8378;}' +
'.card .v{font-size:22px;font-weight:600;margin-top:4px;}' +
'table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #E5E0D2;border-radius:10px;overflow:hidden;}' +
'th{text-align:left;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#8a8378;padding:10px 12px;border-bottom:1px solid #E5E0D2;}' +
'td{padding:10px 12px;border-bottom:1px solid #F0EDE3;font-size:13px;}' +
'tr:last-child td{border-bottom:none;}' +
'.pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;}' +
'.ok{background:#DFEEE9;color:#1F5346;}.warn{background:#FBE9D8;color:#8A4B18;}.bad{background:#FADBD8;color:#8A1C13;}.mut{background:#EFEDE6;color:#615D53;}' +
'.gate{max-width:340px;margin:80px auto;background:#fff;border:1px solid #E5E0D2;border-radius:10px;padding:22px;}' +
'input{width:100%;padding:9px;border:1px solid #E5E0D2;border-radius:6px;font-size:14px;box-sizing:border-box;}' +
'button{margin-top:10px;width:100%;padding:9px;border:none;border-radius:6px;background:#171717;color:#fff;font-size:14px;cursor:pointer;}' +
'h2{font-size:15px;margin:26px 0 10px;}' +
'</style></head><body>' +
'<div class="wrap">' +
'<div id="gate" class="gate"><div style="font-weight:600;margin-bottom:8px;">Internal billing</div>' +
'<input id="key" type="password" placeholder="Export key" autocomplete="off">' +
'<button id="go">View</button>' +
'<div id="err" style="color:#8A1C13;font-size:12px;margin-top:8px;"></div></div>' +
'<div id="view" style="display:none;">' +
'<h1>Billing</h1><p class="sub">Synced from Stripe by webhook. Stripe remains the source of truth.</p>' +
'<div class="cards" id="cards"></div>' +
'<h2>Companies</h2><table id="co"></table>' +
'<h2>Recent payments</h2><table id="pay"></table>' +
'</div></div>' +
'<scr' + 'ipt>' +
'(function(){' +
'function money(n){ return n==null ? String.fromCharCode(8212) : "$" + Number(n).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2}); }' +
'function day(s){ if(!s) return String.fromCharCode(8212); var d=new Date(s); return isNaN(d.getTime()) ? String.fromCharCode(8212) : d.toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"}); }' +
'function esc(v){ var t = String(v==null?"":v); t = t.split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;"); return t.split(String.fromCharCode(34)).join("&quot;"); }' +
'function pill(text, cls){ return "<span class=\\"pill " + cls + "\\">" + esc(text) + "</span>"; }' +
'function statusPill(r){' +
'  var s = r.subscriptionStatus || r.tenantStatus || "none";' +
'  var cls = (s==="active"||s==="trialing") ? "ok" : (s==="past_due"||s==="unpaid") ? "bad" : (s==="canceled") ? "mut" : "warn";' +
'  return pill(s, cls) + (r.cancelAtPeriodEnd ? " " + pill("canceling","warn") : "");' +
'}' +
'function load(k){' +
'  fetch("/api/admin/billing?key=" + encodeURIComponent(k)).then(function(r){return r.json();}).then(function(d){' +
'    if(!d || !d.ok){ document.getElementById("err").textContent = (d && d.error) || "Not authorized"; return; }' +
'    document.getElementById("gate").style.display = "none";' +
'    document.getElementById("view").style.display = "block";' +
'    var t = d.totals;' +
'    document.getElementById("cards").innerHTML =' +
'      card("Monthly recurring", money(t.mrr)) + card("Collected all time", money(t.lifetime)) +' +
'      card("Paying companies", t.paying + " / " + t.companies) + card("Past due", t.pastDue) + card("Canceling", t.canceling);' +
'    var co = "<tr><th>Company</th><th>Plan</th><th>Status</th><th>MRR</th><th>Renews</th><th>Last payment</th><th>Lifetime</th><th>Failed</th></tr>";' +
'    d.companies.forEach(function(r){' +
'      co += "<tr><td><b>" + esc(r.company || r.slug || ("Tenant " + r.tenantId)) + "</b></td>" +' +
'        "<td>" + esc(r.plan || String.fromCharCode(8212)) + "</td>" +' +
'        "<td>" + statusPill(r) + "</td>" +' +
'        "<td>" + money(r.mrr) + "</td>" +' +
'        "<td>" + day(r.currentPeriodEnd) + "</td>" +' +
'        "<td>" + day(r.lastPaymentAt) + (r.lastPaymentAmount ? " " + String.fromCharCode(183) + " " + money(r.lastPaymentAmount) : "") + "</td>" +' +
'        "<td>" + money(r.lifetimePaid) + "</td>" +' +
'        "<td>" + (r.failedCount ? pill(r.failedCount, "bad") : String.fromCharCode(8212)) + "</td></tr>";' +
'    });' +
'    document.getElementById("co").innerHTML = co;' +
'    var pv = "<tr><th>Date</th><th>Company</th><th>Description</th><th>Amount</th><th>Status</th><th>Invoice</th></tr>";' +
'    var names = {};' +
'    d.companies.forEach(function(r){ names[r.tenantId] = r.company || r.slug; });' +
'    d.recentPayments.forEach(function(p){' +
'      var cls = p.status === "paid" ? "ok" : (p.status === "payment_failed" ? "bad" : "warn");' +
'      pv += "<tr><td>" + day(p.paid_at || p.period_start) + "</td>" +' +
'        "<td>" + esc(names[p.tenant_id] || String.fromCharCode(8212)) + "</td>" +' +
'        "<td>" + esc(p.description) + "</td>" +' +
'        "<td>" + money(p.amount_paid != null ? p.amount_paid : p.amount_due) + "</td>" +' +
'        "<td>" + pill(p.status, cls) + "</td>" +' +
'        "<td>" + (p.hosted_invoice_url ? ("<a href=\\"" + esc(p.hosted_invoice_url) + "\\" target=\\"_blank\\" rel=\\"noopener\\">View</a>") : String.fromCharCode(8212)) + "</td></tr>";' +
'    });' +
'    document.getElementById("pay").innerHTML = pv;' +
'  }).catch(function(){ document.getElementById("err").textContent = "Could not load billing data."; });' +
'}' +
'function card(k,v){ return "<div class=\\"card\\"><div class=\\"k\\">" + k + "</div><div class=\\"v\\">" + v + "</div></div>"; }' +
'document.getElementById("go").addEventListener("click", function(){ load(document.getElementById("key").value.trim()); });' +
'document.getElementById("key").addEventListener("keydown", function(e){ if(e.key === "Enter"){ load(e.target.value.trim()); } });' +
'})();' +
'</scr' + 'ipt></body></html>';

function handleAdminBillingPage() {
return new Response(ADMIN_BILLING_PAGE_HTML, {
headers: { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }
});
}

const ADMIN_ONBOARDING_PAGE_HTML = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Onboarding - Internal</title>
<style>
body{margin:0;background:#F5F2EA;color:#171717;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif;}
.wrap{max-width:980px;margin:0 auto;padding:28px 20px 80px;}
h1{font-size:22px;margin:0 0 4px;}
.sub{color:#615D53;font-size:13px;margin:0 0 22px;}
.gate{max-width:340px;margin:80px auto;background:#fff;border:1px solid #E5E0D2;border-radius:10px;padding:22px;}
.gate input{width:100%;padding:9px;border:1px solid #E5E0D2;border-radius:6px;font-size:14px;box-sizing:border-box;}
.gate button{margin-top:10px;width:100%;padding:9px;border:none;border-radius:6px;background:#171717;color:#fff;font-size:14px;cursor:pointer;}
.co{background:#fff;border:1px solid #E5E0D2;border-radius:12px;padding:18px 20px;margin-bottom:18px;}
.co h2{font-size:16px;margin:0 0 6px;}
.meta{font-size:12px;color:#8a8378;margin-bottom:6px;line-height:1.6;}
.pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;margin-right:6px;}
.ok{background:#DFEEE9;color:#1F5346;}.warn{background:#FBE9D8;color:#8A4B18;}.bad{background:#FADBD8;color:#8A1C13;}.mut{background:#EFEDE6;color:#615D53;}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:12px;}
.box{border:1px solid #EFEDE3;border-radius:10px;padding:12px 14px;}
.box h3{font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:#8a8378;margin:0 0 8px;}
textarea{width:100%;min-height:92px;border:1px solid #E5E0D2;border-radius:6px;padding:8px;font-size:13px;font-family:inherit;box-sizing:border-box;}
input[type=text]{width:100%;padding:8px;border:1px solid #E5E0D2;border-radius:6px;font-size:13px;box-sizing:border-box;margin-bottom:6px;}
button.act{margin-top:8px;padding:8px 14px;border:none;border-radius:6px;background:#171717;color:#fff;font-size:12.5px;cursor:pointer;}
button.ghost{background:#fff;color:#171717;border:1px solid #C9C2B2;}
.note{font-size:11.5px;color:#8a8378;margin-top:6px;line-height:1.5;}
.keyout{background:#F8F6EF;border:1px dashed #C9C2B2;border-radius:8px;padding:10px;margin-top:8px;font-size:12px;word-break:break-all;display:none;line-height:1.7;}
.msg{font-size:12px;margin-top:6px;}
.integ{font-size:12.5px;margin:2px 0;}
@media (max-width:760px){.grid{grid-template-columns:1fr;}}
</style></head><body>
<div class="wrap">
<div id="gate" class="gate"><div style="font-weight:600;margin-bottom:8px;">Internal onboarding</div>
<input id="key" type="password" placeholder="Export key" autocomplete="off">
<button id="go">View</button>
<div id="err" style="color:#8A1C13;font-size:12px;margin-top:8px;"></div></div>
<div id="view" style="display:none;">
<h1>Company onboarding</h1>
<p class="sub">Configure each paying company here, then mark it live - every admin at that company is emailed automatically. Same key as the billing page.</p>
<div class="co"><h2>Users report</h2>
<div class="meta">Emails info@claims-collection.net a dated table of every user account, grouped by company. Goes out automatically every Friday at 6:00 PM Central - or send one right now.</div>
<button class="act" id="rep-send">Send report now</button> <span id="rep-msg" style="font-size:12px;"></span></div>
<div class="co"><h2>AI drafting</h2>
<div class="meta">Follow-ups are drafted by Claude Haiku 4.5; demand letters and NOIL emails by Claude Sonnet 5. This sends each model a one-word test using the ANTHROPIC_API_KEY stored in Cloudflare. If it fails, the message tells you exactly what to fix.</div>
<button class="act" id="ai-test">Test AI drafting</button> <span id="ai-msg" style="font-size:12px;"></span></div>
<div id="list"></div>
</div></div>
<script>
(function(){
var KEY = '';
var DATA = [];
function esc(v){ var t = String(v==null?'':v); t = t.split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;'); return t.split(String.fromCharCode(34)).join('&quot;'); }
function slugKey(sv){ return String(sv||'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,40); }
function pill(t,c){ return '<span class="pill '+c+'">'+esc(t)+'</span>'; }
function fmtDay(sv){ if(!sv) return ''; var d=new Date(sv); return isNaN(d.getTime())?'':d.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}); }
function statusCls(st){ return st==='complete'?'ok':(st==='in_progress'?'warn':'mut'); }
function msgEl(id){ return document.getElementById(id); }
function setMsg(id, text, good){ var m=msgEl(id); if(m){ m.textContent=text; m.style.color=good?'#1F5346':'#8A1C13'; } }
function card(c,i){
if(c.isBase){ return '<div class="co"><h2>'+esc(c.company||c.slug)+'</h2><div class="meta">'+pill('exempt from payment','ok')+' Internal clAIms workspace ('+esc(c.exemptAdminEmail||'info@claims-collection.net')+') - the only company that runs without a paid subscription. Nothing to provision here.</div></div>'; }
var pills = pill(c.status||'unknown',(c.status==='active')?'ok':((c.status==='past_due')?'bad':'warn')) + pill('setup: '+(c.integrationStatus||'not started'), statusCls(c.integrationStatus)) + (c.plan?pill(c.plan,'mut'):'');
var meta = [];
if(c.domain) meta.push(c.domain);
if(c.size) meta.push(c.size+' people');
if(c.place) meta.push(c.place);
if(c.createdAt) meta.push('signed up '+fmtDay(c.createdAt));
var admins = (c.admins||[]).map(function(a){ return a.name?(a.name+' ('+a.email+')'):a.email; }).join(', ');
var integs = (c.integrations||[]).map(function(g){ return '<div class="integ">'+esc(g.provider)+' - '+esc(g.status)+(g.last_synced_at?(' - last synced '+fmtDay(g.last_synced_at)):'')+'</div>'; }).join('');
if(!integs) integs = '<div class="integ" style="color:#8a8378;">None yet</div>';
var offText = (c.officeLabels||[]).join(String.fromCharCode(10));
var d = c.departments||{};
return '<div class="co">' +
'<h2>'+esc(c.company||c.slug)+'</h2>' +
'<div class="meta">'+pills+'</div>' +
'<div class="meta">'+esc(meta.join(' | '))+(c.uses?(' | uses: '+esc(c.uses)):'')+'</div>' +
'<div class="meta">Admin: '+esc(admins||'none')+' | '+c.userCount+' user'+(c.userCount===1?'':'s')+'</div>' +
'<div class="grid">' +
'<div class="box"><h3>Office locations</h3>' +
'<textarea id="off-'+i+'">'+esc(offText)+'</textarea>' +
'<div class="note">One office per line, in display order. '+(c.officesCustom?'Custom config saved.':'Currently on defaults - set their real offices before go-live.')+' Renaming after invoice data exists re-keys offices, so finish this first.</div>' +
'<button class="act" onclick="__saveOffices('+i+')">Save offices</button>' +
'<div class="msg" id="offmsg-'+i+'"></div>' +
'</div>' +
'<div class="box"><h3>Departments</h3>' +
'<textarea id="dep-'+i+'">'+esc(Object.keys(d).map(function(k){ return d[k]; }).join(String.fromCharCode(10)))+'</textarea>' +
'<div class="note">One department per line, in display order. Keep the three restoration pipelines, rename them, or list the company\\'s own divisions (operating companies, service lines). '+(c.departmentsCustom?'Custom config saved.':'Currently on defaults.')+'</div>' +
'<button class="act" onclick="__saveDepts('+i+')">Save departments</button>' +
'<div class="msg" id="depmsg-'+i+'"></div>' +
'</div>' +
'<div class="box"><h3>Accounting integration</h3>' +
'<div class="note" style="margin:0 0 8px;">Setup mode: <select id="mode-'+i+'" style="padding:4px 6px;border:1px solid #E5E0D2;border-radius:6px;font-size:12px;"><option value=""'+(c.integrationMode?'':' selected')+'>Concierge (clAIms team wires it)</option><option value="quickbooks"'+(c.integrationMode==='quickbooks'?' selected':'')+'>Self-serve: QuickBooks Online only</option></select> <button class="act ghost" style="margin:0;padding:4px 8px;" onclick="__setMode('+i+')">Apply</button><div class="msg" id="modemsg-'+i+'"></div></div>' +
integs +
'<input type="text" id="prov-'+i+'" placeholder="Provider, e.g. QuickBooks Online" style="margin-top:8px;">' +
'<button class="act" onclick="__createInteg('+i+')">Create integration key</button>' +
'<div class="keyout" id="keyout-'+i+'"></div>' +
'<div class="msg" id="integmsg-'+i+'"></div>' +
'<div class="note">Creating a key marks setup as in progress. Plug the key and webhook URL into their accounting system or middleware - the key is shown once.</div>' +
'</div>' +
'<div class="box"><h3>Sign-in code</h3>' +
'<div class="note">Every password login asks for a 6-digit code by email. Waive it for one user for a short window (e.g. a demo while their inbox is slow).</div>' +
'<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;"><input type="text" id="mfaemail-'+i+'" placeholder="user@company.com" style="margin:0;max-width:260px;"> <input type="number" id="mfamin-'+i+'" value="30" min="1" max="240" style="margin:0;width:70px;"> min ' +
'<button class="act" onclick="__mfaSkip('+i+',\\'skip\\')">Skip code</button> <button class="act ghost" onclick="__mfaSkip('+i+',\\'clear\\')">Re-enable</button></div>' +
'<div class="msg" id="mfamsg-'+i+'"></div>' +
'</div>' +
'<div class="box"><h3>Change a user\\'s email</h3>' +
'<div class="note">The address they sign in with and receive sign-in codes, reports and replies at. Their password, role, office and history stay as they are.</div>' +
'<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;"><input type="text" id="uefrom-'+i+'" placeholder="current@company.com" style="margin:0;max-width:240px;"> &rarr; <input type="text" id="ueto-'+i+'" placeholder="new@company.com" style="margin:0;max-width:240px;"> ' +
'<button class="act" onclick="__userEmail('+i+')">Change email</button></div>' +
'<div class="msg" id="uemsg-'+i+'"></div>' +
'</div>' +
'<div class="box"><h3>Demo data</h3>' +
'<div class="note">Seeds 10 invoices per department across the offices, plus 14 demo employees with a month of activity, so the workspace has something to show before the real books connect. Remove it any time; a production QuickBooks connection clears it automatically.</div>' +
'<button class="act" onclick="__demo('+i+',\\'seed\\')">Seed demo data</button> <button class="act ghost" onclick="__demo('+i+',\\'remove\\')">Remove demo data</button>' +
'<div class="msg" id="demomsg-'+i+'"></div>' +
'</div>' +
'<div class="box"><h3>Branding &amp; email policy</h3>' +
'<div class="note" style="margin:0 0 6px;">Header / sidebar colour and accent colour for this company\\'s signed-in pages (hex). Leave blank for the clAIms brand.</div>' +
'<div style="display:flex;gap:8px;align-items:center;"><input type="text" id="thn-'+i+'" placeholder="#374A5C navy" value="'+esc((c.theme&&c.theme.navy)||'')+'" style="flex:1;"><input type="text" id="tha-'+i+'" placeholder="#83B0D8 accent" value="'+esc((c.theme&&c.theme.accent)||'')+'" style="flex:1;"></div>' +
'<div class="note" style="margin:8px 0 4px;">Co-brand logo (shown beside the clAIms mark in the header; white or light artwork on a transparent PNG/SVG looks best, under 120 KB):</div>' +
'<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">'+(c.theme&&c.theme.logo?'<img src="'+esc(c.theme.logo)+'" alt="" style="height:28px;background:'+esc((c.theme&&c.theme.navy)||'#171717')+';padding:4px 8px;border-radius:6px;">':'<span class="note" style="margin:0;">none</span>')+'<input type="file" id="logo-'+i+'" accept="image/png,image/svg+xml,image/webp,image/jpeg" style="font-size:12px;">'+(c.theme&&c.theme.logo?' <button class="act ghost" style="margin:0;padding:4px 8px;" onclick="__saveBranding('+i+',true)">Remove logo</button>':'')+'</div>' +
'<label class="note" style="display:flex;gap:8px;align-items:center;margin:8px 0;"><input type="checkbox" id="own-'+i+'"'+(c.requireOwnSender?' checked':'')+'> Only send from users\\' own email (connected Google/Outlook or verified domain); never from a clAIms address</label>' +
'<button class="act" onclick="__saveBranding('+i+')">Save branding &amp; policy</button>' +
'<div class="msg" id="brandmsg-'+i+'"></div>' +
'</div>' +
'<div class="box"><h3>Plan</h3>' +
'<div class="note" style="margin:0 0 8px;">Current: <b>'+esc(c.plan||'none')+'</b> - '+c.userCount+' user'+(c.userCount===1?'':'s')+'. Changing the plan updates their Stripe subscription with proration, applies the new seat and integration limits instantly, and emails their admins.</div>' +
'<select id="plan-'+i+'" style="width:100%;padding:8px;border:1px solid #E5E0D2;border-radius:6px;font-size:13px;">' +
['starter','growth','enterprise'].map(function(p){ return '<option value="'+p+'"'+(c.plan===p?' selected':'')+'>'+p.charAt(0).toUpperCase()+p.slice(1)+'</option>'; }).join('') +
'</select>' +
'<button class="act" onclick="__setPlan('+i+')">Apply plan</button>' +
'<div class="msg" id="planmsg-'+i+'"></div>' +
'</div>' +
'<div class="box"><h3>Go live</h3>' +
'<div class="note" style="margin:0 0 8px;">Marking live emails every admin at this company that their workspace is ready.</div>' +
'<button class="act ghost" onclick="__setStatus('+i+',&quot;not_started&quot;)">Not started</button> ' +
'<button class="act ghost" onclick="__setStatus('+i+',&quot;in_progress&quot;)">In progress</button> ' +
'<button class="act" onclick="__setStatus('+i+',&quot;complete&quot;)">Mark live + email admin</button>' +
'<div class="msg" id="stmsg-'+i+'"></div>' +
'</div>' +
'</div>' +
'</div>';
}
function render(){ document.getElementById('list').innerHTML = DATA.map(card).join('') || '<div class="meta">No companies yet.</div>'; }
function post(path, bodyObj, msgId, cb){
fetch(path+'?key='+encodeURIComponent(KEY), { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(bodyObj) })
.then(function(r){ return r.json(); })
.then(function(d){ if(!d||!d.ok){ setMsg(msgId,(d&&d.error)||'Failed.',false); return; } if(cb) cb(d); })
.catch(function(){ setMsg(msgId,'Network error.',false); });
}
function reload(){ loadData(KEY, true); }
window.__saveOffices = function(i){
var c = DATA[i]; var ta = document.getElementById('off-'+i);
var lines = ta.value.split(String.fromCharCode(10)).map(function(x){ return x.trim(); }).filter(Boolean);
if(!lines.length){ setMsg('offmsg-'+i,'Enter at least one office, one per line.',false); return; }
var pairs = []; var seen = {};
for(var j=0;j<lines.length && pairs.length<24;j++){ var k = slugKey(lines[j]); if(!k||seen[k]) continue; seen[k]=1; pairs.push([k, lines[j].slice(0,40)]); }
post('/api/admin/onboarding/config', { tenantId: c.tenantId, offices: pairs }, 'offmsg-'+i, function(){ setMsg('offmsg-'+i,'Saved - keys: '+pairs.map(function(p){ return p[0]; }).join(', '),true); reload(); });
};
window.__saveDepts = function(i){
var c = DATA[i]; var ta = document.getElementById('dep-'+i);
var lines = ta.value.split(String.fromCharCode(10)).map(function(x){ return x.trim(); }).filter(Boolean);
if(!lines.length){ setMsg('depmsg-'+i,'Enter at least one department, one per line.',false); return; }
var pairs = []; var seen = {};
for(var j=0;j<lines.length && pairs.length<16;j++){ var k = slugKey(lines[j]); if(!k||seen[k]) continue; seen[k]=1; pairs.push([k, lines[j].slice(0,40)]); }
post('/api/admin/onboarding/config', { tenantId: c.tenantId, departments: pairs }, 'depmsg-'+i, function(){ setMsg('depmsg-'+i,'Saved - keys: '+pairs.map(function(p){ return p[0]; }).join(', '),true); reload(); });
};
window.__saveBranding = function(i, removeLogo){
var c = DATA[i];
var navy = document.getElementById('thn-'+i).value.trim(), accent = document.getElementById('tha-'+i).value.trim();
var fileEl = document.getElementById('logo-'+i); var file = fileEl && fileEl.files && fileEl.files[0];
function send(logo){
var theme = { navy: navy||undefined, accent: accent||undefined };
if (removeLogo) theme.logo = null; else if (logo) { theme.logo = logo; theme.logoAlt = (c.company||'') + ' logo'; }
if (!navy && !accent && !logo && !(c.theme&&c.theme.logo)) theme = null;
post('/api/admin/onboarding/config', { tenantId: c.tenantId, theme: theme, requireOwnSender: document.getElementById('own-'+i).checked }, 'brandmsg-'+i, function(){ setMsg('brandmsg-'+i,'Saved.',true); reload(); });
}
if (file && !removeLogo) { if (file.size > 120000) { setMsg('brandmsg-'+i,'Logo file is over 120 KB - export a smaller PNG/SVG.',false); return; } var rd = new FileReader(); rd.onload = function(){ send(String(rd.result)); }; rd.readAsDataURL(file); }
else send(null);
};
window.__mfaSkip = function(i, action){
var c = DATA[i]; var email = (document.getElementById('mfaemail-'+i).value||'').trim(); var minutes = parseInt(document.getElementById('mfamin-'+i).value, 10) || 30;
if(!email){ setMsg('mfamsg-'+i,'Enter the user\\'s email first.',false); return; }
post('/api/admin/onboarding/mfa-skip', { tenantId: c.tenantId, email: email, minutes: minutes, action: action }, 'mfamsg-'+i, function(d){
setMsg('mfamsg-'+i, action==='clear' ? ('Sign-in code required again for '+d.user+'.') : ('Code waived for '+d.user+' for '+d.minutes+' min (until '+new Date(d.until).toLocaleTimeString()+'). Password alone signs them in.'), true);
});
};
window.__userEmail = function(i){
var c = DATA[i]; var from = (document.getElementById('uefrom-'+i).value||'').trim(); var to = (document.getElementById('ueto-'+i).value||'').trim();
if(!from || !to){ setMsg('uemsg-'+i,'Enter the current and the new email.',false); return; }
if(!confirm('Change '+from+' to '+to+'? They will sign in with the new address from now on.')) return;
post('/api/admin/onboarding/user-email', { tenantId: c.tenantId, from: from, to: to }, 'uemsg-'+i, function(d){
setMsg('uemsg-'+i, (d.user.name||d.user.from)+' now signs in as '+d.user.to+'. Sign-in codes go to that inbox.', true);
});
};
window.__demo = function(i, action){
var c = DATA[i];
if(action==='remove' && !confirm('Remove all demo invoices, demo employees and their activity from '+(c.company||'this company')+'?')) return;
setMsg('demomsg-'+i, action==='seed'?'Seeding\u2026':'Removing\u2026', true);
post('/api/admin/onboarding/demo', { tenantId: c.tenantId, action: action }, 'demomsg-'+i, function(d){
setMsg('demomsg-'+i, action==='seed' ? ('Seeded '+d.accounts+' invoices across '+d.departments+' departments / '+d.offices+' offices, '+d.employees+' demo employees, '+d.activity+' activity entries.') : ('Removed '+d.accounts+' demo invoices and '+d.employees+' demo employees.'), true);
});
};
window.__setMode = function(i){
var c = DATA[i]; var sel = document.getElementById('mode-'+i);
post('/api/admin/onboarding/config', { tenantId: c.tenantId, integrationMode: sel.value }, 'modemsg-'+i, function(){ setMsg('modemsg-'+i,'Saved.',true); reload(); });
};
window.__createInteg = function(i){
var c = DATA[i]; var prov = document.getElementById('prov-'+i).value.trim();
if(!prov){ setMsg('integmsg-'+i,'Enter the provider name first.',false); return; }
post('/api/admin/onboarding/integration', { tenantId: c.tenantId, provider: prov }, 'integmsg-'+i, function(d){
var out = document.getElementById('keyout-'+i);
if(out){ out.style.display='block'; out.innerHTML = 'API key (shown once):<div style="user-select:all;font-weight:600;">'+esc(d.apiKey)+'</div>Webhook URL:<div style="user-select:all;">'+esc(d.syncUrl)+'</div>Header:<div style="user-select:all;">Authorization: Bearer '+esc(d.apiKey)+'</div>'; }
setMsg('integmsg-'+i, d.provider+' key created.', true);
});
};
window.__setStatus = function(i, st){
var c = DATA[i];
post('/api/admin/onboarding/status', { tenantId: c.tenantId, integrationStatus: st }, 'stmsg-'+i, function(d){
setMsg('stmsg-'+i, st==='complete'?('Live - emailed '+(d.emailed||0)+' admin(s).'):'Saved.', true);
reload();
});
};
window.__setPlan = function(i){
var c = DATA[i];
var sel = document.getElementById('plan-'+i);
var plan = sel ? sel.value : '';
if(!plan){ setMsg('planmsg-'+i,'Pick a plan.',false); return; }
if(plan === c.plan){ setMsg('planmsg-'+i,'Already on '+plan+'.',true); return; }
setMsg('planmsg-'+i,'Applying...',true);
post('/api/admin/onboarding/plan', { tenantId: c.tenantId, plan: plan }, 'planmsg-'+i, function(d){
if(d.unchanged){ setMsg('planmsg-'+i,'Already on '+plan+'.',true); return; }
setMsg('planmsg-'+i, (d.via==='stripe' ? 'Stripe subscription updated with proration - admins emailed.' : ('Plan set to '+plan+'. '+(d.note||''))), true);
setTimeout(reload, 1500);
});
};
function loadData(k, quiet){
KEY = k;
fetch('/api/admin/onboarding?key='+encodeURIComponent(k))
.then(function(r){ return r.json(); })
.then(function(d){
if(!d||!d.ok){ if(!quiet){ document.getElementById('err').textContent = (d&&d.error)||'Not authorized'; } return; }
DATA = d.companies||[];
document.getElementById('gate').style.display='none';
document.getElementById('view').style.display='block';
render();
})
.catch(function(){ if(!quiet){ document.getElementById('err').textContent='Network error'; } });
}
var repBtn = document.getElementById('rep-send');
if(repBtn){ repBtn.addEventListener('click', function(){
repBtn.disabled = true;
setMsg('rep-msg','Sending...',true);
fetch('/api/admin/reports/users?key='+encodeURIComponent(KEY))
.then(function(r){ return r.json(); })
.then(function(d){ repBtn.disabled = false; setMsg('rep-msg', (d&&d.ok)?'Sent - check the info@ inbox.':(((d&&d.error)||'Failed')+' - reload this page and try again.'), !!(d&&d.ok)); })
.catch(function(){ repBtn.disabled = false; setMsg('rep-msg','Network error - try again.',false); });
}); }
var aiBtn = document.getElementById('ai-test');
if(aiBtn){ aiBtn.addEventListener('click', function(){
aiBtn.disabled = true;
setMsg('ai-msg','Testing...',true);
fetch('/api/admin/ai-status?key='+encodeURIComponent(KEY))
.then(function(r){ return r.json(); })
.then(function(d){ aiBtn.disabled = false; if(d&&d.ok){ setMsg('ai-msg','Working - both models answered ('+(d.reply||'OK')+'). AI drafting is live for every user.',true); } else { setMsg('ai-msg','Not working'+(d&&d.failedModel?(' ('+d.failedModel+')'):'')+' - '+((d&&d.error)||'unknown error')+(d&&d.hint?(' >> '+d.hint):''),false); } })
.catch(function(){ aiBtn.disabled = false; setMsg('ai-msg','Network error - try again.',false); });
}); }
document.getElementById('go').addEventListener('click', function(){ loadData(document.getElementById('key').value.trim()); });
document.getElementById('key').addEventListener('keydown', function(e){ if(e.key==='Enter'){ loadData(e.target.value.trim()); } });
})();
</script></body></html>`;

function handleAdminOnboardingPage() {
return new Response(ADMIN_ONBOARDING_PAGE_HTML, {
headers: { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }
});
}

function adminKeyOk(request, env) {
const url = new URL(request.url);
const key = url.searchParams.get('key') || '';
return !!(env.ADMIN_EXPORT_KEY && key === env.ADMIN_EXPORT_KEY);
}

/* ---------------------------------------------------------------------------
   Demo data for a company workspace (internal onboarding page)
   Seeds 10 invoices per department (operating company), spread across the
   company's offices, plus 14 demo employees with a month of realistic activity,
   so a new workspace has something to show before the real books connect.
   Everything is tagged so "Remove demo data" takes it all out again, and a
   production QuickBooks connection clears it automatically.
   --------------------------------------------------------------------------- */
const DEMO_EMAIL_DOMAIN = 'demo.claims-collection.net';
const DEMO_EXTERNAL_PREFIX = 'demo-';
const DEMO_CUSTOMERS = [
['Cedar Ridge Apartments', 'pm', 'Marisol Vega', 'Community Manager'], ['The Reserve at Oak Hollow', 'pm', 'Dennis Ruiz', 'Property Manager'],
['Lakeshore Commons', 'pm', 'Marcus Bell', 'Regional Manager'], ['Summit Ridge Townhomes', 'pm', 'Priya Natarajan', 'Property Manager'],
['Vista Del Sol Apartments', 'pm', 'Luis Carranza', 'Property Manager'], ['Magnolia Place', 'pm', 'Jordan Pike', 'Community Manager'],
['Heritage Hills HOA', 'private', 'Carla Mendes', 'Board Treasurer'], ['Meadowbrook Senior Living', 'pm', 'Keith Mahoney', 'Facilities Director'],
['Blue Harbor Property Group', 'pm', 'Renee Okafor', 'Regional Manager'], ['Alder Creek HOA', 'private', 'Sam Whitfield', 'HOA President'],
['Pine Court Townhomes', 'pm', 'Erica Lindqvist', 'Community Manager'], ['Stonebridge at Riverside', 'pm', 'Tessa Nguyen', 'Property Manager'],
['Canyon Creek Flats', 'pm', 'Ana Solis', 'Assistant Manager'], ['Westgate Lofts', 'insurance', 'Brian Yoder', 'Adjuster'],
['Saguaro Point Apartments', 'pm', 'Nina Patel', 'Community Manager'], ['The Avenue at Northpark', 'pm', 'Owen Fitzgerald', 'Property Manager'],
['Elm Street Residences', 'pm', 'Ray Kim', 'Regional Manager'], ['Copperfield Crossing', 'insurance', 'Angela Boone', 'Adjuster'],
['Harborview Condominiums', 'private', 'Dana Harper', 'Board Secretary'], ['Grand Parkway Apartments', 'pm', 'Tom Alcott', 'Property Manager']
];
// What each Revolve business does and where, per revolveprop.com and its press
// releases (cities marked below as assumed are placements, not statements).
// Matched by name fragments against the workspace's department labels; any
// business that matches nothing gets the generic services and all offices.
const DEMO_BUSINESS_PROFILES = [
{ match: ['a1 valet'], services: 'trash', cities: ['atlanta', 'nashville', 'charleston', 'durham', 'jacksonville'] },
{ match: ['g&h', 'gh trash', 'g h trash'], services: 'trash', cities: ['dallas', 'austin', 'houston', 'atlanta'] },
{ match: ['doorside'], services: 'trash', cities: ['charleston', 'durham', 'jacksonville', 'nashville'] },
{ match: ['rent ready'], services: 'turns', cities: ['washington', 'stafford', 'seattle', 'portland'] },
{ match: ['magic make'], services: 'turns', cities: ['austin'] },
{ match: ['turn factory'], services: 'turns', cities: ['atlanta'] },
{ match: ['total apartment'], services: 'turns', cities: ['dallas', 'atlanta', 'austin', 'houston'] },
{ match: ['optimum'], services: 'turns', cities: ['houston', 'dallas', 'chicago'] },
{ match: ['total cleaning'], services: 'cleaning', cities: ['chicago', 'dallas', 'houston'] },
{ match: ['premium remodel'], services: 'renovation', cities: ['englewood', 'dallas', 'atlanta'] },
{ match: ['advantage building'], services: 'porter', cities: ['englewood', 'washington', 'stafford'] }
];
const DEMO_SERVICES_BY_TYPE = {
trash: ['Valet trash - monthly service, 240 doors', 'Valet trash + recycling - monthly service', 'Bulk haul - 3 pickups', 'Valet trash - monthly service, 312 doors', 'Compactor area cleanup', 'Valet trash - monthly service, 168 doors', 'Recycling program - quarterly', 'Bulk haul - move-out week', 'Valet trash - monthly service, 96 doors', 'Dumpster enclosure cleanup'],
turns: ['Unit turn - Apt 204 (paint, clean, carpet)', 'Make-ready - 6 units, Building C', 'Unit turn - Apt 1108', 'Paint - 4 units, Phase 2', 'Make-ready - 3 units, Building A', 'Resurfacing - tubs & counters, 2 units', 'Unit turn - Apt 312 (full)', 'Make-ready - 8 units, Building D', 'Appliance install - 5 units', 'Unit turn - Apt 1501'],
cleaning: ['Move-out clean - 5 units', 'Common area deep clean - Clubhouse', 'Housekeeping - weekly, Buildings A-C', 'Carpet clean - 4 units', 'Move-out clean - 3 units', 'Post-renovation clean - Phase 1', 'Housekeeping - weekly, leasing office', 'Garage pressure wash - Levels 1-2', 'Move-out clean - 8 units', 'Window clean - exterior, Building B'],
renovation: ['Kitchen renovation - 4 units', 'Common area renovation - Clubhouse', 'Bath renovation - 6 units', 'Flooring replacement - Building B', 'Capital project - pool deck', 'Occupied unit renovation - 3 units', 'Exterior paint - Phase 1', 'Amenity upgrade - fitness center', 'Renovation - 2 model units', 'Balcony repairs - Building C'],
porter: ['Porter staffing - monthly, 2 FTE', 'Housekeeping & porter - monthly', 'Grounds porter - monthly', 'Porter staffing - monthly, 1 FTE', 'Common area maintenance - monthly', 'Hallway & garage upkeep - monthly', 'Porter staffing - lease-up', 'Grounds & breezeways - monthly', 'Porter staffing - monthly, 3 FTE', 'Event setup & cleanup']
};
const DEMO_SERVICES = DEMO_SERVICES_BY_TYPE.turns;
function demoProfileFor(deptLabel) {
const key = String(deptLabel || '').toLowerCase().replace(/&amp;/g, '&');
return DEMO_BUSINESS_PROFILES.find(function (p) { return p.match.some(function (m) { return key.indexOf(m) !== -1; }); }) || null;
}
// Fourteen demo employees, one per office in a workspace that size (they cycle
// through the offices, so smaller workspaces get a few per city). About a third
// are managers so both the manager and the employee view have someone in them.
const DEMO_EMPLOYEES = [
['Jordan Hale', 'manager'], ['Alexis Moreno', 'user'], ['Taylor Brooks', 'user'], ['Casey Nwosu', 'user'], ['Riley Thompson', 'manager'],
['Morgan Castillo', 'user'], ['Devin Okafor', 'manager'], ['Priya Raman', 'user'], ['Sam Delgado', 'user'], ['Jamie Whitfield', 'manager'],
['Avery Lindqvist', 'user'], ['Marcus Bell', 'user'], ['Elena Petrova', 'manager'], ['Chris Yamamoto', 'user']
];
function demoRand(seed) { let x = seed % 2147483647; if (x <= 0) x += 2147483646; return function () { x = (x * 16807) % 2147483647; return (x - 1) / 2147483646; }; }
function demoEmail(name) { return 'demo.' + name.toLowerCase().replace(/[^a-z]+/g, '.') + '@' + DEMO_EMAIL_DOMAIN; }
function demoContactEmail(name, customer) { return name.toLowerCase().split(/\s+/)[0].replace(/[^a-z]/g, '') + '@' + customer.toLowerCase().replace(/[^a-z]+/g, '').slice(0, 14) + '.example.com'; }

// Every placeholder prefix a workspace may carry: this seeder's rows and the
// older sample set ('SAMPLE-*') some workspaces were set up with. Both go when
// demo data is removed or a production QuickBooks company is connected, so a
// live dashboard never mixes sample invoices with real ones.
const DEMO_EXTERNAL_PREFIXES = [DEMO_EXTERNAL_PREFIX, 'SAMPLE-', 'sample-'];
async function demoAccountIds(env, tenantId) {
let ids = [];
for (const pre of DEMO_EXTERNAL_PREFIXES) {
const rows = await pgSelectAll(env, 'accounts', 'tenant_id=' + pgEq(tenantId) + '&external_id=like.' + encodeURIComponent(pre + '*') + '&select=id&order=id.asc') || [];
ids = ids.concat(rows.map(function (a) { return a.id; }));
}
return Array.from(new Set(ids));
}
// Statements built only from the given invoices (and their PDFs) and the
// email threads that pointed at them - removed alongside the invoices when a
// demo roster or a replaced QuickBooks company is cleared out.
async function purgeAccountExtras(env, tenantId, acctIds) {
if (!acctIds || !acctIds.length) return;
try {
const gone = {}; for (const id of acctIds) gone[String(id)] = true;
const stmts = await pgSelect(env, 'account_statements', 'tenant_id=' + pgEq(tenantId) + '&select=id,storage_path,account_ids') || [];
for (const st of stmts) {
const ids = Array.isArray(st.account_ids) ? st.account_ids : [];
if (!ids.length || !ids.every(function (id) { return gone[String(id)]; })) continue;
try { await pgDelete(env, 'account_statements', 'id=' + pgEq(st.id)); } catch (e) {}
if (st.storage_path) { try { await storageDelete(env, st.storage_path); } catch (e) {} }
}
} catch (e) {}
for (const chunk of qboChunks(acctIds, 100)) {
try { await pgDelete(env, 'email_threads', 'tenant_id=' + pgEq(tenantId) + '&thread_key=in.(' + chunk.map(function (id) { return '"inv:' + id + '"'; }).join(',') + ')'); } catch (e) {}
}
}
async function demoRemove(env, tenantId) {
const users = await pgSelect(env, 'users', 'tenant_id=' + pgEq(tenantId) + '&email=like.' + encodeURIComponent('*@' + DEMO_EMAIL_DOMAIN) + '&select=id') || [];
const acctIds = await demoAccountIds(env, tenantId);
const userIds = users.map(function (u) { return u.id; });
for (const chunk of qboChunks(acctIds, 100)) {
const inList = 'in.(' + chunk.join(',') + ')';
for (const t of ['user_activity', 'account_activity', 'account_notes', 'invoice_payments', 'invoice_comms', 'documents']) {
try { await pgDelete(env, t, 'tenant_id=' + pgEq(tenantId) + '&account_id=' + inList); } catch (e) {}
}
}
if (userIds.length) { try { await pgDelete(env, 'user_activity', 'tenant_id=' + pgEq(tenantId) + '&user_id=in.(' + userIds.join(',') + ')'); } catch (e) {} }
await purgeAccountExtras(env, tenantId, acctIds);
for (const pre of DEMO_EXTERNAL_PREFIXES) {
try { await pgDelete(env, 'invoice_payments', 'tenant_id=' + pgEq(tenantId) + '&external_id=like.' + encodeURIComponent(pre + '*')); } catch (e) {}
}
for (const chunk of qboChunks(acctIds, 100)) {
await pgDelete(env, 'accounts', 'tenant_id=' + pgEq(tenantId) + '&id=in.(' + chunk.join(',') + ')');
}
if (userIds.length) {
try { await pgDelete(env, 'sessions', 'user_id=in.(' + userIds.join(',') + ')'); } catch (e) {}
await pgDelete(env, 'users', 'tenant_id=' + pgEq(tenantId) + '&email=like.' + encodeURIComponent('*@' + DEMO_EMAIL_DOMAIN));
}
return { accounts: acctIds.length, employees: userIds.length };
}

// What the follow-ups on a demo invoice left behind: last contact, whether the
// customer answered, and the one-line summary the Response Summary column shows.
const DEMO_REPLIES = [
'Confirmed receipt; invoice is approved and scheduled for the next check run on Friday.',
'Asked for a copy of the signed work authorization before releasing payment.',
'Disputes two line items; requested a revised invoice for the remaining balance.',
'Payment of the full balance was mailed yesterday - check number to follow.',
'Property manager is out until Monday; AP will process on return.',
'Says the invoice was never received; resent to the corporate AP mailbox.',
'Approved for payment; AP needs a W-9 on file before cutting the check.',
'Partial payment sent this week; the remainder after the unit-count review.'
];
function demoContactFields(paidKind, days, invoicedAt, c, k, invoiceNumber, amount) {
const followups = paidKind === 'open' ? Math.min(3, Math.floor(days / 20)) : 1;
// Bulk inserts need identical keys on every row (PostgREST PGRST102).
if (!followups) return { last_contact: null, last_follow_up_at: null, last_follow_up_kind: null, last_follow_up_by: null, responded: 'none', response_summary: null };
const last = new Date(invoicedAt.getTime() + Math.min(days, 7 + followups * 14) * 86400000);
const replied = paidKind !== 'open' || (k % 3 === 0);
return {
last_contact: last.toISOString().slice(0, 10),
last_follow_up_at: last.toISOString(), last_follow_up_kind: days > 40 && paidKind === 'open' ? 'demand' : 'followup',
last_follow_up_by: k % 2 ? 'clAIms automation' : null,
responded: replied ? 'replied' : (k % 2 ? 'opened' : 'sent'),
response_summary: replied ? DEMO_REPLIES[(k + followups) % DEMO_REPLIES.length] : null
};
}
function demoCommsRows(tenant, accounts, nowMs, employees) {
const rows = []; const activity = [];
for (const a of accounts) {
const n = parseInt(a.follow_up_count, 10) || 0;
if (!n) continue;
const invoiced = new Date(a.invoiced_at).getTime();
const contact = String(a.contact || '').replace(/\s*\(.*\)$/, '');
for (let i = 1; i <= n; i++) {
const at = new Date(Math.min(nowMs - 3600000, invoiced + (7 + (i - 1) * 14) * 86400000 + 9 * 3600000));
const demand = i === n && a.last_follow_up_kind === 'demand';
const auto = i % 2 === 1;
const subject = (demand ? 'Demand for payment - ' : (i === 1 ? 'Invoice ' : 'Follow-up ' + i + ': invoice ')) + a.invoice_number + ' - ' + a.customer_name;
const body = '<div>Hello ' + contact + ',<br><br>' + (demand
? 'Invoice ' + a.invoice_number + ' for $' + Number(a.amount).toLocaleString('en-US', { minimumFractionDigits: 2 }) + ' remains unpaid after several reminders. Please remit payment within 10 days to avoid further collection action.'
: 'This is a ' + (i === 1 ? 'friendly reminder' : 'follow-up') + ' that invoice ' + a.invoice_number + ' for $' + Number(a.amount).toLocaleString('en-US', { minimumFractionDigits: 2 }) + ' is outstanding. Please let us know if anything is needed to process payment.') +
'<br><br>Thank you,<br>Accounts Receivable</div>';
rows.push({ tenant_id: tenant.id, account_id: a.id, cadence_day: auto ? (7 + (i - 1) * 14) : null,
kind: (auto ? 'cadence_' : 'manual_') + (demand ? 'demand' : 'followup'), recipient_role: a.payer === 'insurance' ? 'adjuster' : (a.payer === 'pm' ? 'pm' : 'homeowner'),
recipient_email: a.contact_email || null, subject: subject,
status: i === n ? (a.responded === 'replied' ? 'replied' : (a.responded === 'opened' ? 'opened' : 'sent')) : 'opened',
body: body, error: null, sent_at: at.toISOString() });
// A manual send is a person's action: log it for that employee at the same
// moment, which is also how the Comms Log learns whose name to show.
if (!auto && employees && employees.length) {
const emp = employees[(a.seq + i) % employees.length];
activity.push({ tenant_id: tenant.id, user_id: emp.id, actor_name: emp.full_name, actor_role: emp.role, actor_office: emp.office,
type: demand ? 'demand' : 'followup', summary: (demand ? 'Sent demand letter for ' : 'Sent follow-up #' + i + ' to ' + contact + ' for ') + a.customer_name + ' (invoice ' + a.invoice_number + ').',
account_id: a.id, customer_name: a.customer_name, invoice_number: a.invoice_number, created_at: at.toISOString() });
}
}
}
return { rows: rows, activity: activity };
}
async function demoSeed(env, tenant) {
await demoRemove(env, tenant.id);
const rnd = demoRand(Number(tenant.id) * 7919 + 13);
const offices = resolveOffices(tenant.offices); const officeKeys = Object.keys(offices);
const departments = resolveDepartments(tenant.departments); const deptKeys = Object.keys(departments);
const nowMs = Date.now();
// Demo employees spread across the offices (status 'active' so the Team tab and
// Employees Activity list them). The stored "hash" is random bytes that no
// password derives to, so nobody can sign in as them - and skipping the key
// derivation keeps the seed fast however many employees there are.
const userRows = [];
for (let i = 0; i < DEMO_EMPLOYEES.length; i++) {
const [name, role] = DEMO_EMPLOYEES[i];
userRows.push({ tenant_id: tenant.id, email: demoEmail(name), password_hash: randomToken(), salt: randomSalt(),
role: role, email_verified: true, status: 'active', full_name: name, office: officeKeys[i % officeKeys.length] || null });
}
// Bulk inserts: one request per table keeps this well inside a single
// invocation's outbound-request budget.
const employees = (await pgInsert(env, 'users', userRows) || []).map(function (u) { return { id: u.id, full_name: u.full_name, role: u.role, office: u.office }; });
// Ten invoices per department (operating company), spread across offices and
// the aging buckets; then every office is topped up so each city shows at
// least ten as well.
let n = 0; let created = 0;
const accountRows = []; const accountMeta = []; const perOffice = {};
function addInvoice(dept, office, k, openOnly) {
const c = DEMO_CUSTOMERS[(n * 7 + k) % DEMO_CUSTOMERS.length];
const profile = demoProfileFor(departments[dept]);
const services = DEMO_SERVICES_BY_TYPE[profile ? profile.services : 'turns'] || DEMO_SERVICES;
const days = [3, 9, 17, 26, 34, 48, 61, 75, 92, 118][k % 10];
const amount = Math.round((350 + rnd() * 17800) * 100) / 100;
const paidKind = openOnly ? 'open' : (k === 2 || k === 7 ? 'paid' : (k === 5 ? 'partial' : 'open'));
const paidAmount = paidKind === 'paid' ? amount : (paidKind === 'partial' ? Math.round(amount * 0.4 * 100) / 100 : 0);
const invoicedAt = new Date(nowMs - days * 86400000);
const invoiceNumber = 'DEMO-' + String(1041 + created);
const paidAt = paidKind === 'paid' ? new Date(invoicedAt.getTime() + (4 + Math.floor(rnd() * 20)) * 86400000) : null;
accountMeta.push({ days: days, paidKind: paidKind, paidAt: paidAt, paidAmount: paidAmount, payer: c[1], customer: c[0], seq: created + 1 });
accountRows.push(Object.assign({
tenant_id: tenant.id, external_id: DEMO_EXTERNAL_PREFIX + tenant.id + '-' + (++created),
office: office, customer_name: c[0], meta: services[k % services.length], payer: c[1], contact: c[2] + ' (' + c[3] + ')',
contact_email: demoContactEmail(c[2], c[0]), contact_info: c[2] + ' · ' + demoContactEmail(c[2], c[0]) + ' · (555) 01' + String(10 + k) + '-' + String(1000 + n * 37 + k * 11).slice(-4) + ' · ' + c[3],
claim_number: c[1] === 'insurance' ? ('CLM-' + (240000 + n * 97 + k * 13)) : null,
invoice_number: invoiceNumber, amount: amount, invoiced_at: invoicedAt.toISOString(),
status: paidKind === 'paid' ? 'paid' : 'in_ar', paid_amount: paidAmount, paid_at: paidAt ? paidAt.toISOString() : null,
department: dept, category: null, follow_up_count: paidKind === 'open' ? Math.min(3, Math.floor(days / 20)) : 1,
note: 'Demo invoice — ' + departments[dept] + (office ? ' · ' + offices[office] : ''), escalated: days > 90 && paidKind === 'open', wa_sent: days > 30
}, demoContactFields(paidKind, days, invoicedAt, c, k, invoiceNumber, amount)));
if (office) perOffice[office] = (perOffice[office] || 0) + 1;
}
// Each business's invoices land in the cities it serves (matched against the
// workspace's office list); businesses with no match rotate through all offices.
function officesFor(dept) {
const profile = demoProfileFor(departments[dept]);
if (!profile) return officeKeys;
const matched = officeKeys.filter(function (ok) {
const label = String(offices[ok] || ok).toLowerCase();
return profile.cities.some(function (city) { return label.indexOf(city) !== -1 || ok.indexOf(city.replace(/\s+/g, '')) !== -1; });
});
return matched.length ? matched : officeKeys;
}
for (const dept of deptKeys) {
const pool = officesFor(dept);
for (let k = 0; k < 10; k++) addInvoice(dept, pool[(n + k) % pool.length] || null, k);
n++;
}
for (const office of officeKeys) {
// Top up with businesses that serve this city first, then any business.
const serving = deptKeys.filter(function (d) { return officesFor(d).indexOf(office) !== -1; });
const pool = serving.length ? serving : deptKeys;
let k = 0;
while ((perOffice[office] || 0) < 10 && k < 40) { addInvoice(pool[(n + k) % pool.length], office, k); k++; }
n++;
}
// Even out the open balance per city so the Aging Report's bars all read
// well: every city ends within about half of the heaviest one, topped up
// with open invoices spread across the 30 / 60 / 90 buckets.
function openBalanceByOffice() {
const by = {};
accountRows.forEach(function (r, i) { if (!r.office) return; const m = accountMeta[i]; if (m.paidKind === 'paid') return; by[r.office] = (by[r.office] || 0) + (Number(r.amount) - Number(m.paidAmount || 0)); });
return by;
}
for (const office of officeKeys) {
const serving = deptKeys.filter(function (d) { return officesFor(d).indexOf(office) !== -1; });
const pool = serving.length ? serving : deptKeys;
let guard = 0;
while (guard < 40) {
const by = openBalanceByOffice();
const top = Math.max.apply(null, officeKeys.map(function (o) { return by[o] || 0; }));
if ((by[office] || 0) >= top * 0.55) break;
addInvoice(pool[(n + guard) % pool.length], office, guard, true);
guard++;
}
n++;
}
const inserted = await pgInsert(env, 'accounts', accountRows) || [];
const accounts = inserted.map(function (row, i) { return Object.assign({}, accountMeta[i] || {}, row); });
const paymentRows = [];
for (const a of accounts) {
if (!(a.paidAmount > 0)) continue;
paymentRows.push({ tenant_id: tenant.id, account_id: a.id, amount: a.paidAmount, method: a.payer === 'insurance' ? 'ACH' : 'Check',
deposited_on: (a.paidAt || new Date(nowMs - 2 * 86400000)).toISOString().slice(0, 10), payer_name: a.customer, reference: 'DEMO' + String(5000 + a.seq),
bank_name: null, memo: 'Demo payment', source: 'integration', external_id: DEMO_EXTERNAL_PREFIX + 'pay-' + tenant.id + '-' + a.seq });
}
if (paymentRows.length) { try { await pgInsert(env, 'invoice_payments', paymentRows); } catch (e) {} }
// Every follow-up the invoices carry exists as a sent message, so the Comms
// Log, Response Received and "See messages sent" are populated too.
let commsLogged = 0;
const demoComms = demoCommsRows(tenant, accounts, nowMs, employees);
if (demoComms.rows.length) { try { commsLogged = (await pgInsert(env, 'invoice_comms', demoComms.rows) || []).length; } catch (e) { console.log('DEMO_COMMS_FAILED ' + (e && e.message)); } }
// A month of activity: follow-ups, responses, payments, notes and escalations
// by the demo employees, newest first on the Employees Activity tab.
const templates = [
['followup', 'Sent follow-up #{n} to {contact} for {customer} (invoice {inv}).'],
['response', '{contact} replied: payment for {inv} is in this week\'s check run.'],
['note', 'Called {contact} re: {inv} — left voicemail, will retry Thursday.'],
['document', 'Uploaded signed work authorization for {customer}.'],
['update', 'Updated point of contact for {customer} to {contact}.'],
['payment', 'Recorded payment on {inv} for {customer}.'],
['escalation', 'Escalated {inv} ({customer}) — {days} days outstanding, no response to two follow-ups.'],
['demand', 'Sent demand letter for {inv} to {contact} at {customer}.']
];
const activityRows = [];
for (let e = 0; e < employees.length; e++) {
const emp = employees[e];
const count = 9 + Math.floor(rnd() * 5);
for (let j = 0; j < count; j++) {
const a = accounts[Math.floor(rnd() * accounts.length)];
if (!a) break;
let t = templates[Math.floor(rnd() * templates.length)];
if (t[0] === 'payment' && a.paidKind === 'open') t = templates[0];
if (t[0] === 'escalation' && a.days < 60) t = templates[2];
const contact = String(a.contact || '').replace(/\s*\(.*\)$/, '');
const summary = t[1].replace('{n}', String(1 + Math.floor(rnd() * 3))).replace(/\{contact\}/g, contact).replace(/\{customer\}/g, a.customer_name).replace(/\{inv\}/g, a.invoice_number).replace('{days}', String(a.days));
const at = new Date(nowMs - Math.floor(rnd() * 30) * 86400000 - Math.floor(rnd() * 32400000) - 28800000);
activityRows.push({ tenant_id: tenant.id, user_id: emp.id, actor_name: emp.full_name, actor_role: emp.role, actor_office: emp.office,
type: t[0], summary: summary, account_id: a.id, customer_name: a.customer_name, invoice_number: a.invoice_number, created_at: at.toISOString() });
}
}
let logged = 0;
const allActivity = activityRows.concat(demoComms.activity);
if (allActivity.length) { try { logged = (await pgInsert(env, 'user_activity', allActivity) || []).length; } catch (e) { console.log('DEMO_ACTIVITY_FAILED ' + (e && e.message)); } }
return { accounts: accounts.length, employees: employees.length, activity: logged, comms: commsLogged, departments: deptKeys.length, offices: officeKeys.length };
}

async function handleAdminOnboardingDemo(request, env) {
if (!adminKeyOk(request, env)) return json({ ok: false, error: 'Not authorized' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid body' }, 400); }
const tenantId = parseInt(body.tenantId, 10);
if (!tenantId) return json({ ok: false, error: 'Missing tenantId' }, 400);
const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(tenantId) + '&select=id,slug,company_name,offices,departments');
if (!tenant) return json({ ok: false, error: 'Company not found' }, 404);
// Internal page: the real database error is more useful than a generic 500.
try {
if (String(body.action) === 'remove') return json(Object.assign({ ok: true, action: 'remove' }, await demoRemove(env, tenantId)));
return json(Object.assign({ ok: true, action: 'seed' }, await demoSeed(env, tenant)));
} catch (e) {
console.log('DEMO_ACTION_FAILED ' + (e && e.message));
return json({ ok: false, error: 'Demo data failed: ' + String(e && e.message || e).slice(0, 600) }, 500);
}
}

async function handleAdminOnboardingData(request, env) {
if (!adminKeyOk(request, env)) return json({ ok: false, error: 'Not authorized' }, 403);
const tenants = await pgSelect(env, 'tenants', 'select=id,slug,company_name,domain,status,integration_status,selected_plan,recommended_plan,company_size,city,state,created_at,offices,departments,integration_mode,settings,current_crm,current_accounting,current_software_other,users!users_tenant_id_fkey(id,email,full_name,role,status)&order=id.asc');
let integrationRows = [];
try { integrationRows = (await pgSelect(env, 'integrations', 'select=id,tenant_id,provider,status,connected_at,last_synced_at&order=id.asc')) || []; } catch (e) {}
const byTenant = {};
for (const g of integrationRows) {
if (!byTenant[g.tenant_id]) byTenant[g.tenant_id] = [];
byTenant[g.tenant_id].push({ id: g.id, provider: g.provider, status: g.status, connected_at: g.connected_at, last_synced_at: g.last_synced_at });
}
const companies = (tenants || []).map(function (t) {
const users = t.users || [];
const offices = resolveOffices(t.offices);
const officeKeys = Object.keys(offices);
return {
tenantId: t.id,
slug: t.slug,
isBase: isBillingExempt(t),
billingExempt: isBillingExempt(t),
exemptAdminEmail: isBillingExempt(t) ? BILLING_EXEMPT_ADMIN_EMAIL : null,
company: t.company_name,
domain: t.domain,
status: t.status,
integrationStatus: t.integration_status,
plan: t.selected_plan || t.recommended_plan || null,
size: t.company_size,
place: [t.city, t.state].filter(Boolean).join(', '),
createdAt: t.created_at,
uses: [t.current_crm, t.current_accounting, t.current_software_other].filter(Boolean).join(' / '),
admins: users.filter(function (u) { return u.role === 'admin'; }).map(function (u) { return { email: u.email, name: u.full_name }; }),
userCount: users.length,
officesCustom: !!t.offices,
officeKeys: officeKeys,
officeLabels: officeKeys.map(function (k) { return offices[k]; }),
departments: resolveDepartments(t.departments),
departmentsCustom: !!t.departments,
integrationMode: selfServeIntegrationMode(t),
theme: tenantTheme(t),
requireOwnSender: requiresOwnSender(t),
integrations: byTenant[t.id] || []
};
});
return json({ ok: true, companies: companies });
}

async function handleAdminOnboardingConfig(request, env) {
if (!adminKeyOk(request, env)) return json({ ok: false, error: 'Not authorized' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid body' }, 400); }
const tenantId = parseInt(body.tenantId, 10);
if (!tenantId) return json({ ok: false, error: 'Missing tenantId' }, 400);
const patch = {};
if (body.offices !== undefined) {
const map = normalizeConfigEntries(body.offices, MAX_OFFICES);
patch.offices = map ? Object.keys(map).map(function (k) { return [k, map[k]]; }) : null;
}
if (body.departments !== undefined) {
// Ordered [key,label] pairs; an empty list (or only the untouched defaults)
// goes back to the standard three pipelines.
const d = normalizeConfigEntries(body.departments, MAX_DEPARTMENTS) || {};
const keys = Object.keys(d);
const isDefault = keys.length === 3 && keys.every(function (k) { return DEFAULT_DEPARTMENT_LABELS[k] === d[k]; });
patch.departments = (keys.length && !isDefault) ? keys.map(function (k) { return [k, d[k]]; }) : null;
}
if (body.integrationMode !== undefined) {
const m = String(body.integrationMode || '').trim().toLowerCase();
if (m && !SELF_SERVE_INTEGRATION_MODES[m]) return json({ ok: false, error: 'Unknown integration mode' }, 400);
patch.integration_mode = m || null;
}
if (body.theme !== undefined || body.requireOwnSender !== undefined || body.features !== undefined) {
const current = await pgSelectOne(env, 'tenants', 'id=' + pgEq(tenantId) + '&select=settings');
const next = Object.assign({}, tenantSettingsOf(current || {}));
if (body.features !== undefined) {
// { claimsOps: true } turns a pack on; false/null/missing keys turn it off.
const cur = tenantFeatures(current || {});
const f = (body.features && typeof body.features === 'object') ? body.features : {};
Object.keys(f).forEach(function (k) { if (f[k]) cur[k] = true; else delete cur[k]; });
if (Object.keys(cur).length) next.features = cur; else delete next.features;
}
if (body.theme !== undefined) {
if (body.theme === null || body.theme === '') { delete next.theme; }
else {
const prev = (next.theme && typeof next.theme === 'object') ? next.theme : {};
const t = {};
THEME_KEYS.forEach(function (k) { const c = safeHexColor(body.theme && body.theme[k]); if (c) t[k] = c; });
if (body.theme.logo === undefined) { if (prev.logo) { t.logo = prev.logo; t.logoAlt = prev.logoAlt; } }
else if (body.theme.logo) {
const logo = safeLogoSrc(body.theme.logo);
if (!logo) return json({ ok: false, error: 'Logo must be a PNG/SVG/WebP/JPEG under ' + Math.round(THEME_LOGO_MAX / 1000) + ' KB, or an https URL' }, 400);
t.logo = logo; t.logoAlt = String(body.theme.logoAlt || '').replace(/[<>"]/g, '').slice(0, 80) || null;
}
if (!t.navy && !t.accent && !t.logo) return json({ ok: false, error: 'Theme needs a navy or accent colour (#RRGGBB) or a logo' }, 400);
next.theme = t;
}
}
if (body.requireOwnSender !== undefined) {
// On is the default, so only an explicit off is stored.
if (body.requireOwnSender) delete next.requireOwnSender; else next.requireOwnSender = false;
}
patch.settings = Object.keys(next).length ? next : null;
}
if (!Object.keys(patch).length) return json({ ok: false, error: 'Nothing to update' }, 400);
await pgUpdate(env, 'tenants', 'id=' + pgEq(tenantId), patch);
return json({ ok: true });
}

async function handleAdminOnboardingIntegration(request, env) {
if (!adminKeyOk(request, env)) return json({ ok: false, error: 'Not authorized' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid body' }, 400); }
const tenantId = parseInt(body.tenantId, 10);
const provider = String((body && body.provider) || '').trim().slice(0, 60);
if (!tenantId || !provider) return json({ ok: false, error: 'tenantId and provider are required' }, 400);
const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(tenantId) + '&select=id,integration_status');
if (!tenant) return json({ ok: false, error: 'No such company' }, 404);
const apiKey = randomToken();
const existing = await pgSelectOne(env, 'integrations', 'tenant_id=' + pgEq(tenantId) + '&provider=' + pgEq(provider) + '&select=id');
if (existing) {
await pgUpdate(env, 'integrations', 'id=' + pgEq(existing.id), { status: 'connected', api_key: apiKey, connected_at: new Date().toISOString() });
} else {
await pgInsert(env, 'integrations', { tenant_id: tenantId, provider: provider, status: 'connected', api_key: apiKey, connected_at: new Date().toISOString() });
}
if (!tenant.integration_status || tenant.integration_status === 'not_started') {
await pgUpdate(env, 'tenants', 'id=' + pgEq(tenantId), { integration_status: 'in_progress' });
}
return json({ ok: true, provider: provider, apiKey: apiKey, syncUrl: SITE_URL + '/api/integrations/accounting/sync' });
}

async function handleAdminOnboardingStatus(request, env) {
if (!adminKeyOk(request, env)) return json({ ok: false, error: 'Not authorized' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid body' }, 400); }
const tenantId = parseInt(body.tenantId, 10);
const status = String(body.integrationStatus || '');
if (!tenantId) return json({ ok: false, error: 'Missing tenantId' }, 400);
if (['not_started', 'in_progress', 'complete'].indexOf(status) === -1) return json({ ok: false, error: 'Invalid status' }, 400);
const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(tenantId) + '&select=id,slug,company_name,integration_status');
if (!tenant) return json({ ok: false, error: 'No such company' }, 404);
await pgUpdate(env, 'tenants', 'id=' + pgEq(tenantId), { integration_status: status });
let emailed = 0;
if (status === 'complete' && tenant.integration_status !== 'complete' && tenant.slug !== 'base') {
const adminRows = await pgSelect(env, 'users', 'tenant_id=' + pgEq(tenantId) + '&role=' + pgEq('admin') + '&status=' + pgEq('active') + '&select=id,email,full_name');
for (const adminRow of (adminRows || [])) {
const readyHtml = '<div style="font-family:Arial,sans-serif;color:#171717;max-width:540px;">' +
'<h2 style="margin:0 0 12px;">Your clAIms workspace is ready</h2>' +
'<p>' + escapeHtml(adminRow.full_name || adminRow.email) + ', the ' + escapeHtml(tenant.company_name || 'company') + ' workspace is fully set up - your offices, dashboard and accounting integration are configured and live.</p>' +
'<p style="margin-top:20px;"><a href="' + SITE_URL + '/dashboard.html" style="background:#C29B57;color:#171717;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:700;">Open your dashboard</a></p>' +
'<p style="margin-top:18px;">Invite your team any time from My Account &rarr; Team - each teammate gets their own sign-in the moment you add them.</p>' +
'<p style="margin-top:18px;font-size:12px;color:#8a8a8a;">Questions or changes? Just reply to this email - we handle integration and dashboard changes for you.</p>' +
'</div>';
await sendEmail(env, { to: adminRow.email, subject: 'Your clAIms workspace is ready', html: readyHtml, kind: 'workspace_ready', tenantId: tenant.id, userId: adminRow.id, replyTo: SUPPORT_EMAIL });
emailed++;
}
}
return json({ ok: true, integrationStatus: status, emailed: emailed });
}

async function handleStripeWebhook(request, env) {
const rawBody = await request.text();
const sigHeader = request.headers.get('Stripe-Signature') || '';
const valid = await verifyStripeSignature(env, sigHeader, rawBody);
if (!valid) {
return new Response('Invalid signature', { status: 400 });
}
let event;
try { event = JSON.parse(rawBody); } catch (e) { return new Response('Bad payload', { status: 400 }); }

// Checkout: link the Stripe customer to the company, mirror the subscription,
// and activate the company only when Stripe confirms the payment went
// through. A checkout that completes without payment (trial, 100% discount,
// or a bank debit still clearing) leaves the company waiting; it activates on
// async_payment_succeeded or the first paid invoice.
if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
const session = event.data.object;
const tenantId = session.client_reference_id;
if (tenantId) {
const checkoutTenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(tenantId) + '&select=id,slug,company_name,status,stripe_customer_id');
if (checkoutTenant && session.customer && checkoutTenant.stripe_customer_id !== session.customer) {
await pgUpdate(env, 'tenants', 'id=' + pgEq(tenantId), { stripe_customer_id: session.customer });
}
if (session.subscription) {
const subRes = await stripeRequest(env, 'GET', 'subscriptions/' + session.subscription, { 'expand[]': 'items.data.price.product' });
if (subRes && subRes.ok && subRes.data) { await mirrorSubscription(env, subRes.data, tenantId); }
}
if (session.payment_status === 'paid') {
// Record the invoice this checkout paid (its webhook may have arrived
// before the customer was linked to the company) so paid_through is right.
let paidThrough = null;
try {
const subInvoiceId = session.invoice || null;
if (subInvoiceId) {
const invRes = await stripeRequest(env, 'GET', 'invoices/' + subInvoiceId);
if (invRes && invRes.ok && invRes.data && invRes.data.status === 'paid') {
await mirrorInvoice(env, invRes.data, 'paid');
paidThrough = invoicePaidThrough(invRes.data);
}
}
} catch (e) {}
await activateTenantAfterPayment(env, tenantId, { customerId: session.customer || null, paidThrough: paidThrough, source: event.type });
} else {
await notifyCheckoutWithoutPayment(env, checkoutTenant, session,
session.payment_status === 'no_payment_required' ? 'trial or 100% discount - no charge was made' : 'delayed payment method - waiting for the funds to clear');
}
}
}
if (event.type === 'checkout.session.async_payment_failed') {
const failedSession = event.data.object;
const failedCheckoutTenant = failedSession.client_reference_id ? await pgSelectOne(env, 'tenants', 'id=' + pgEq(failedSession.client_reference_id) + '&select=id,company_name') : null;
await notifyCheckoutWithoutPayment(env, failedCheckoutTenant, failedSession, 'delayed payment failed - the company stays inactive until it pays');
}

// Plan changes and cancellations made in the Stripe billing portal only reach
// us through these events; without them tenants.selected_plan and status go stale.
if (event.type === 'customer.subscription.created' ||
event.type === 'customer.subscription.updated' ||
event.type === 'customer.subscription.deleted') {
await mirrorSubscription(env, event.data.object, null);
}

if (event.type === 'invoice.paid' || event.type === 'invoice.payment_succeeded') {
const paidInvoice = event.data.object;
const paidTenantId = await mirrorInvoice(env, paidInvoice, 'paid');
// A paid invoice with money behind it activates a company that was still
// waiting for its first payment (delayed payment methods, a trial's first
// real charge, webhook ordering), restores access for a company on hold or
// in its cancellation grace window, and records how far the company is now
// paid through (never moved backwards). A $0 invoice (trial, full discount)
// changes nothing: only a real payment grants access.
if (paidTenantId) {
const throughIso = invoicePaidThrough(paidInvoice);
if (Number(paidInvoice.amount_paid || 0) > 0) {
await activateTenantAfterPayment(env, paidTenantId, { customerId: paidInvoice.customer || null, paidThrough: throughIso, source: event.type });
} else if (throughIso) {
const paidTenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(paidTenantId) + '&select=status,paid_through');
if (paidTenant && String(paidTenant.status || '') === 'active' && (!paidTenant.paid_through || new Date(throughIso).getTime() > new Date(paidTenant.paid_through).getTime())) {
await pgUpdate(env, 'tenants', 'id=' + pgEq(paidTenantId), { paid_through: throughIso });
}
}
}
}

if (event.type === 'invoice.payment_failed') {
const invoice = event.data.object;
const failedTenantId = await mirrorInvoice(env, invoice, 'payment_failed');
if (failedTenantId) {
// Freeze at the end of what the company already paid for. A declined
// renewal has no paid time left, so that is an immediate hold; a declined
// mid-cycle charge (e.g. an upgrade proration) keeps access until the paid
// period ends.
const failedTenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(failedTenantId) + '&select=*');
const accessUntil = accessEndFromPaidThrough(failedTenant);
await pgUpdate(env, 'tenants', 'id=' + pgEq(failedTenantId), { status: 'past_due', access_until: accessUntil });
if (failedTenant) {
const amountDue = invoice.amount_due != null ? (invoice.amount_due / 100).toFixed(2) : '0.00';
const currency = escapeHtml(String(invoice.currency || 'usd').toUpperCase());
const untilLabel = accessUntil ? new Date(accessUntil).toLocaleDateString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: 'long', day: 'numeric' }) : null;
const failHtml = '<div style="font-family:sans-serif;">' +
'<h2>Payment failed</h2>' +
'<p><b>' + escapeHtml(failedTenant.company_name || 'A company') + '</b> could not be charged ' + currency + ' ' + amountDue + '.</p>' +
'<p>' + (untilLabel ? ('The account keeps access until ' + escapeHtml(untilLabel) + ' (end of the paid period), then goes on hold.') : 'The account is on hold now (no paid period remaining).') + ' Stripe will retry automatically; access is restored the moment a payment succeeds.</p>' +
'</div>';
await sendEmail(env, { to: NOTIFY_EMAIL, subject: 'Payment failed: ' + (failedTenant.company_name || 'Unknown company'), html: failHtml, kind: 'payment_failed', tenantId: failedTenant.id });
// Tell the company's admins so they can fix the card before (or as) access stops.
try {
const admins = await pgSelect(env, 'users', 'tenant_id=' + pgEq(failedTenantId) + '&role=' + pgEq('admin') + '&status=' + pgEq('active') + '&select=id,email,full_name') || [];
const payLink = invoice.hosted_invoice_url ? escapeHtml(invoice.hosted_invoice_url) : (SITE_URL + '/account/subscription');
for (const admin of admins) {
if (!admin.email) continue;
const custHtml = '<div style="font-family:Arial,sans-serif;color:#171717;max-width:560px;">' +
'<h2 style="margin:0 0 12px;">Payment failed for ' + escapeHtml(failedTenant.company_name || 'your company') + '</h2>' +
'<p>Hi ' + escapeHtml(admin.full_name || '') + ',</p>' +
'<p>We were unable to charge ' + currency + ' ' + amountDue + ' for your clAIms subscription.</p>' +
'<p>' + (untilLabel ? ('Your team keeps access until <strong>' + escapeHtml(untilLabel) + '</strong>, the end of the period you have already paid for. After that, access is placed on hold until payment is received.') : 'Your paid period has ended, so access is <strong>on hold</strong> until payment is received.') + ' Every record stays exactly as you left it; nothing is deleted.</p>' +
'<p><a href="' + payLink + '" style="background:#171717;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block;">Update payment method</a></p>' +
'<p style="font-size:12px;color:#666;">We will retry the charge automatically. Access is restored the moment a payment succeeds.</p>' +
'</div>';
await sendEmail(env, { to: admin.email, subject: 'Action needed: payment failed for your clAIms subscription', html: custHtml, kind: 'payment_failed_customer', tenantId: failedTenant.id, userId: admin.id, from: OPERATIONS_FROM_EMAIL });
}
} catch (e) {}
}
}
}

return new Response('ok', { status: 200 });
}

// Overdue follow-ups (claims-operations pack). Business days since the
// trigger: a customer reply nobody has answered, or no outreach at all since
// the last contact. Mirrors followUp() in the dashboard and the reports script.
function bizDaysBetween(fromDay, now) {
if (!fromDay) return null;
const start = new Date(String(fromDay).slice(0, 10) + 'T12:00:00');
if (isNaN(start.getTime())) return null;
const t = new Date(now || Date.now()); t.setHours(12, 0, 0, 0);
let n = 0; const d = new Date(start);
while (d < t) { d.setDate(d.getDate() + 1); const wd = d.getDay(); if (wd !== 0 && wd !== 6) n++; if (n > 400) break; }
return n;
}
function overdueOf(a, now) {
if (!a || a.status === 'paid' || a.do_not_contact) return null;
const balance = Number(a.amount || 0) - Number(a.paid_amount || 0);
if (balance <= 0.005) return null;
const dayOf = function (v) { return v ? String(v).slice(0, 10) : null; };
const fu = dayOf(a.last_follow_up_at), lc = dayOf(a.last_contact);
let since, reason;
if (a.responded === 'replied') {
if (!lc || (fu && fu >= lc)) return null;
since = lc; reason = 'reply';
} else {
since = [fu, lc].filter(Boolean).sort().pop(); reason = 'silent';
}
if (!since) return null;
const n = bizDaysBetween(since, now);
if (n == null || n < 3) return null;
return { level: n >= 5 ? 'overdue' : 'due', days: n, reason: reason, since: since, balance: balance };
}
function overdueReasonText(r, a) {
const when = r.since ? new Date(r.since + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
if (r.reason === 'reply') return 'Customer replied ' + when + ' - no follow-up since (' + r.days + ' business days)' + (a.response_summary ? ': "' + String(a.response_summary).slice(0, 140) + '"' : '');
return 'No activity since ' + when + ' (' + r.days + ' business days, ' + (a.follow_up_count || 0) + ' follow-up' + ((a.follow_up_count || 0) === 1 ? '' : 's') + ' sent, no response)';
}
async function runOverdueDigest(env) {
let tenants = [];
try { tenants = await pgSelect(env, 'tenants', 'select=id,company_name,settings,offices,departments') || []; } catch (e) { return; }
const now = new Date();
for (const tenant of tenants) {
try {
if (!claimsOpsOn(tenant)) continue;
const cfg = tenantSettingsOf(tenant).overdueDigest;
const to = cfg && (Array.isArray(cfg.to) ? cfg.to : String(cfg.to || '').split(/[,;\s]+/)).map(function (x) { return String(x || '').trim(); }).filter(function (x) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x); });
if (!to || !to.length) continue;
const accounts = await pgSelectAll(env, 'accounts', 'tenant_id=' + pgEq(tenant.id) + '&status=neq.paid&do_not_contact=not.is.true&select=id,customer_name,invoice_number,amount,paid_amount,status,invoiced_at,office,department,contact,contact_email,last_contact,last_follow_up_at,last_follow_up_by,follow_up_count,responded,response_summary,sensitive,claim_number&order=id.asc') || [];
const rows = [];
for (const a of accounts) { const r = overdueOf(a, now); if (r && r.level === 'overdue') rows.push({ a: a, r: r }); }
if (!rows.length) continue;
rows.sort(function (x, y) { return y.r.days - x.r.days || y.r.balance - x.r.balance; });
const offices = resolveOffices(tenant.offices), departments = resolveDepartments(tenant.departments);
const money = function (n) { return '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const total = rows.reduce(function (s, x) { return s + x.r.balance; }, 0);
const dateLabel = now.toLocaleDateString('en-US', { timeZone: 'America/Chicago', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const tr = rows.map(function (x) {
const a = x.a, r = x.r;
const inv = a.invoice_number || ('INV-' + (10000 + a.id));
const biz = (departments[a.department] || a.department || '') + (offices[a.office] ? ' - ' + offices[a.office] : '');
return '<tr>' +
'<td style="padding:8px 6px;border-bottom:1px solid #E5E7EB;vertical-align:top;"><b>' + escapeHtml(a.customer_name || '') + '</b>' + (a.sensitive ? ' <span style="font-size:11px;color:#8A1C13;">SENSITIVE</span>' : '') + '<br><span style="color:#615D53;font-size:12px;">' + escapeHtml(inv) + (biz ? ' &middot; ' + escapeHtml(biz) : '') + (a.claim_number ? ' &middot; ' + escapeHtml(a.claim_number) : '') + '</span></td>' +
'<td style="padding:8px 6px;border-bottom:1px solid #E5E7EB;text-align:right;white-space:nowrap;vertical-align:top;"><b>' + money(r.balance) + '</b><br><span style="color:#615D53;font-size:12px;">of ' + money(a.amount) + '</span></td>' +
'<td style="padding:8px 6px;border-bottom:1px solid #E5E7EB;vertical-align:top;font-size:13px;">' + escapeHtml(overdueReasonText(r, a)) + '<br><span style="color:#615D53;font-size:12px;">' + (a.last_follow_up_by ? 'Last follow-up by ' + escapeHtml(a.last_follow_up_by) + ' &middot; ' : '') + (a.contact ? 'Contact: ' + escapeHtml(a.contact) : '') + (a.contact_email ? ' (' + escapeHtml(a.contact_email) + ')' : '') + '</span></td>' +
'</tr>';
}).join('');
const html = '<div style="font-family:Arial,sans-serif;color:#171717;max-width:720px;">' +
'<h2 style="margin:0 0 4px 0;">Overdue follow-ups &mdash; ' + escapeHtml(tenant.company_name || '') + '</h2>' +
'<p style="margin:0 0 14px 0;color:#615D53;">' + escapeHtml(dateLabel) + ' &middot; ' + rows.length + ' invoice' + (rows.length === 1 ? '' : 's') + ' overdue (5+ business days) &middot; ' + money(total) + ' outstanding</p>' +
'<p style="margin:0 0 14px 0;font-size:13px;">An invoice is overdue when the customer replied and nobody has followed up for 5+ business days, or when nothing has gone out for 5+ business days after the last contact. Paid invoices and accounts sent to legal are excluded.</p>' +
'<table style="border-collapse:collapse;width:100%;font-size:14px;">' +
'<tr><th style="text-align:left;padding:6px;border-bottom:2px solid #171717;">Customer / invoice</th><th style="text-align:right;padding:6px;border-bottom:2px solid #171717;">Balance</th><th style="text-align:left;padding:6px;border-bottom:2px solid #171717;">Why it is overdue</th></tr>' + tr + '</table>' +
'<p style="margin:16px 0 0 0;font-size:13px;"><a href="' + SITE_URL + '/dashboard" style="color:#9A7634;font-weight:600;">Open the Invoice Queue</a> and use the "Follow-up due" chip to work the list.</p>' +
'</div>';
await sendEmail(env, { to: to, subject: 'Overdue follow-ups: ' + rows.length + ' invoice' + (rows.length === 1 ? '' : 's') + ' (' + money(total) + ') - ' + (tenant.company_name || 'clAIms'), html: html, kind: 'overdue_digest', tenantId: tenant.id });
} catch (e) { console.log('OVERDUE_DIGEST_FAILED tenant=' + tenant.id + ' ' + (e && e.message)); }
}
}

async function runWeeklyDigest(env) {
try {
const tenantList = await pgSelect(env, 'tenants', 'select=id,company_name,offices');
const weekAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
for (const tenant of tenantList) {
try {
const userList = await pgSelect(env, 'users', 'tenant_id=' + pgEq(tenant.id) + '&status=' + pgEq('active') + '&email_verified=eq.true&select=id,email,role,office,offices,departments');
if (!userList.length) continue;

const accounts = await pgSelectAll(env, 'accounts', 'tenant_id=' + pgEq(tenant.id) + '&select=*&order=id.asc');

for (const user of userList) {
try {
const scoped = accounts.filter(function (a) { return accountInScope(user, a); });

const collectedAccounts = scoped.filter(a => a.paid_at && new Date(a.paid_at).getTime() >= weekAgoMs);
const amountCollected = collectedAccounts.reduce((sum, a) => sum + (a.paid_amount || a.amount || 0), 0);

const followUps = scoped.filter(a => a.updated_at && new Date(a.updated_at).getTime() >= weekAgoMs && (a.follow_up_count || 0) > 0).length;
const noilSent = scoped.filter(a => a.noil_sent_at && new Date(a.noil_sent_at).getTime() >= weekAgoMs).length;
const demandLettersSent = scoped.filter(a => a.demand_letter_sent_at && new Date(a.demand_letter_sent_at).getTime() >= weekAgoMs).length;
const newEscalations = scoped.filter(a => a.escalated && a.updated_at && new Date(a.updated_at).getTime() >= weekAgoMs).length;
const needsAttention = scoped
.filter(a => a.escalated && !a.paid_at)
.sort((x, y) => (y.amount || 0) - (x.amount || 0))
.slice(0, 10);

const html = buildWeeklyDigestHtml({
companyName: tenant.company_name,
officeLabel: officeFilter ? (resolveOffices(tenant.offices)[officeFilter] || OFFICE_LABELS[officeFilter] || officeFilter) : 'All Offices',
amountCollected,
collectedCount: collectedAccounts.length,
followUps,
noilSent,
demandLettersSent,
escalations: newEscalations,
needsAttention
});

await sendEmail(env, {
to: user.email,
subject: 'Weekly Digest - clAIms',
html,
kind: 'weekly_digest',
tenantId: tenant.id,
userId: user.id,
from: OPERATIONS_FROM_EMAIL
});
} catch (userErr) {}
}
} catch (tenantErr) {}
}
} catch (e) {}
}

async function runWeeklyUsersReport(env) {
try {
const tenantRows = await pgSelect(env, 'tenants', 'select=id,slug,company_name,status,users!users_tenant_id_fkey(email,full_name,role,status,created_at)&order=company_name.asc');
const now = new Date();
const dateFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: 'short', day: 'numeric' });
const fullDateFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
const monthLabelFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'long', year: 'numeric' });
const monthKeyFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit' });
const currentMonthKey = monthKeyFmt.format(now);
const cell = 'padding:6px 10px;border-bottom:1px solid #E5E7EB;';
const head = 'text-align:left;padding:6px 10px;border-bottom:2px solid #171717;';
let totalUsers = 0;
let newThisMonth = 0;
let companiesShown = 0;
let sections = '';
for (const tenant of (tenantRows || [])) {
const members = (tenant.users || []).slice().sort(function(a, b) { return new Date(a.created_at || 0) - new Date(b.created_at || 0); });
if (!members.length) continue;
companiesShown++;
totalUsers += members.length;
let rows = '';
for (const u of members) {
const joined = u.created_at ? new Date(u.created_at) : null;
const joinedOk = joined && !isNaN(joined.getTime());
const joinedLabel = joinedOk ? dateFmt.format(joined) : '&mdash;';
const isNew = joinedOk && monthKeyFmt.format(joined) === currentMonthKey;
if (isNew) newThisMonth++;
rows += '<tr>' +
'<td style="' + cell + '">' + escapeHtml(u.full_name || '&mdash;') + (isNew ? ' <span style="background:#1F5346;color:#FFFFFF;border-radius:10px;padding:1px 7px;font-size:11px;">NEW</span>' : '') + '</td>' +
'<td style="' + cell + '">' + escapeHtml(u.email || '') + '</td>' +
'<td style="' + cell + '">' + escapeHtml(u.role || '') + '</td>' +
'<td style="' + cell + '">' + escapeHtml(u.status || '') + '</td>' +
'<td style="' + cell + 'white-space:nowrap;">' + joinedLabel + '</td>' +
'</tr>';
}
sections += '<h3 style="margin:22px 0 6px;">' + escapeHtml(tenant.company_name || tenant.slug || ('Company ' + tenant.id)) + ' <span style="color:#6B7280;font-weight:normal;font-size:13px;">(' + members.length + (members.length === 1 ? ' user' : ' users') + ')</span></h3>' +
'<table style="border-collapse:collapse;width:100%;font-size:14px;">' +
'<tr><th style="' + head + '">Name</th><th style="' + head + '">Email</th><th style="' + head + '">Role</th><th style="' + head + '">Status</th><th style="' + head + '">Date joined</th></tr>' +
rows +
'</table>';
}
const html = '<div style="font-family:Arial,sans-serif;color:#171717;max-width:640px;">' +
'<h2 style="margin:0 0 4px;">Users This Month &mdash; ' + monthLabelFmt.format(now) + '</h2>' +
'<p style="margin:0 0 4px;color:#6B7280;font-size:13px;">Report date: ' + fullDateFmt.format(now) + ' (Central Time)</p>' +
'<p style="margin:0 0 4px;color:#374151;">All user accounts across every company workspace, sorted by company.</p>' +
'<p style="margin:0 0 10px;color:#374151;"><strong>' + totalUsers + '</strong> total users across <strong>' + companiesShown + '</strong> ' + (companiesShown === 1 ? 'company' : 'companies') + ' &middot; <strong>' + newThisMonth + '</strong> joined this month</p>' +
(sections || '<p>No user accounts found.</p>') +
'</div>';
await sendEmail(env, { to: 'info@claims-collection.net', subject: 'USERS THIS MONTH - ' + dateFmt.format(now), html: html, kind: 'weekly_users_report', from: OPERATIONS_FROM_EMAIL });
} catch (e) {}
}

function buildWeeklyDigestHtml(d) {
  const money = (n) => '$' + Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rows = (d.needsAttention || []).map(a => {
    return '<tr><td style="padding:6px 10px;border-bottom:1px solid #E5E7EB;">' + escapeHtml(a.customer_name || 'Unknown') + '</td>' +
      '<td style="padding:6px 10px;border-bottom:1px solid #E5E7EB;">' + money(a.amount) + '</td>' +
      '<td style="padding:6px 10px;border-bottom:1px solid #E5E7EB;">' + escapeHtml(a.office || '') + '</td></tr>';
  }).join('');
  const attentionTable = (d.needsAttention && d.needsAttention.length)
    ? '<table style="width:100%;border-collapse:collapse;margin-top:8px;font-size:13px;"><thead><tr>' +
      '<th style="text-align:left;padding:6px 10px;border-bottom:2px solid #16233A;">Account</th>' +
      '<th style="text-align:left;padding:6px 10px;border-bottom:2px solid #16233A;">Amount</th>' +
      '<th style="text-align:left;padding:6px 10px;border-bottom:2px solid #16233A;">Office</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>'
    : '<p style="color:#5B6B73;font-size:13px;">No accounts currently need attention.</p>';

  return '<div style="font-family:\'IBM Plex Sans\',Arial,sans-serif;color:#16233A;max-width:640px;margin:0 auto;">' +
    '<div style="background:#171717;color:#EDEFF1;padding:18px 24px;"><span style="font-family:\'Space Grotesk\',sans-serif;font-weight:700;font-size:18px;">clAIms</span> &middot; Weekly Digest</div>' +
    '<div style="padding:24px;">' +
    '<h2 style="margin:0 0 4px;font-size:18px;">' + escapeHtml(d.companyName || 'Your Company') + '</h2>' +
    '<p style="margin:0 0 20px;color:#5B6B73;font-size:13px;">' + escapeHtml(d.officeLabel || 'All Offices') + ' &middot; Last 7 days</p>' +
    '<table style="width:100%;border-collapse:collapse;margin-bottom:20px;">' +
    '<tr><td style="padding:8px 0;border-bottom:1px solid #E5E7EB;">Amount Collected</td><td style="padding:8px 0;border-bottom:1px solid #E5E7EB;text-align:right;font-weight:600;">' + money(d.amountCollected) + ' (' + (d.collectedCount || 0) + ')</td></tr>' +
    '<tr><td style="padding:8px 0;border-bottom:1px solid #E5E7EB;">Follow-Ups Made</td><td style="padding:8px 0;border-bottom:1px solid #E5E7EB;text-align:right;font-weight:600;">' + (d.followUps || 0) + '</td></tr>' +
    '<tr><td style="padding:8px 0;border-bottom:1px solid #E5E7EB;">NOIL Sent</td><td style="padding:8px 0;border-bottom:1px solid #E5E7EB;text-align:right;font-weight:600;">' + (d.noilSent || 0) + '</td></tr>' +
    '<tr><td style="padding:8px 0;border-bottom:1px solid #E5E7EB;">Demand Letters Sent</td><td style="padding:8px 0;border-bottom:1px solid #E5E7EB;text-align:right;font-weight:600;">' + (d.demandLettersSent || 0) + '</td></tr>' +
    '<tr><td style="padding:8px 0;">Escalations</td><td style="padding:8px 0;text-align:right;font-weight:600;">' + (d.escalations || 0) + '</td></tr>' +
    '</table>' +
    '<h3 style="font-size:14px;margin:0 0 4px;">Accounts Needing Attention</h3>' +
    attentionTable +
    '<p style="margin-top:28px;font-size:12px;color:#9AA7AC;">This is an automated weekly summary from clAIms. Visit your dashboard at ' + SITE_URL + '/dashboard for full details.</p>' +
    '</div></div>';
}

async function handleLogin(request, env) {
let body;
try {
body = await request.json();
} catch (e) {
return json({ ok: false, error: 'Invalid request body' }, 400);
}
const email = (body.email || '').trim().toLowerCase();
const password = body.password || '';
if (!email || !password) {
return json({ ok: false, error: 'Email and password are required' }, 400);
}

const user = await pgSelectOne(env, 'users', 'email=ilike.' + encodeURIComponent(likeEscape(email)) + '&select=*');
if (!user) {
return json({ ok: false, error: 'Invalid email or password' }, 401);
}

const computedHash = await hashPassword(password, user.salt);
if (computedHash !== user.password_hash) {
return json({ ok: false, error: 'Invalid email or password' }, 401);
}

if (!user.email_verified) {
return json({ ok: false, error: 'Please verify your email before logging in. Check your inbox for the verification link.' }, 403);
}
if (user.status === 'pending_approval') {
return json({ ok: false, error: "Your account is pending approval from your company's admin." }, 403);
}
if (user.status === 'rejected') {
return json({ ok: false, error: 'Your access request was declined. Contact your company admin.' }, 403);
}
if (user.status === 'disabled') {
return json({ ok: false, error: 'This account has been removed from the team. Contact your company admin.' }, 403);
}

const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(user.tenant_id) + '&select=*');
const gate = loginPaymentGate(tenant, user);
if (gate) return json(gate, 403);

// Second factor: a one-time code by email, unless this browser was trusted
// within the last 30 days or the clAIms team waived the code for this user
// for a short window (internal onboarding page).
if (!(await mfaTrusted(env, request, user.id)) && !(await mfaSkipActive(env, user.id))) return mfaStartChallenge(env, user);
return issueSession(env, user, null);
}
async function mfaSkipActive(env, userId) {
try {
const rows = await pgSelect(env, 'oauth_states', 'provider=' + pgEq('mfa_skip') + '&user_id=' + pgEq(userId) + '&select=expires_at');
return (rows || []).some(function (r) { return new Date(r.expires_at).getTime() > Date.now(); });
} catch (e) { return false; }
}
// Internal: waive the sign-in code for one user for a few minutes (e.g. when
// their inbox is delayed during a demo). Key-gated; never exposed to tenants.
async function handleAdminOnboardingMfaSkip(request, env) {
if (!adminKeyOk(request, env)) return json({ ok: false, error: 'Not authorized' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid body' }, 400); }
const tenantId = parseInt(body.tenantId, 10);
const email = String(body.email || '').trim().toLowerCase();
let minutes = parseInt(body.minutes, 10); if (!isFinite(minutes) || minutes < 1) minutes = 30; if (minutes > 240) minutes = 240;
if (!tenantId || !email) return json({ ok: false, error: 'Company and user email are required.' }, 400);
const user = await pgSelectOne(env, 'users', 'tenant_id=' + pgEq(tenantId) + '&email=ilike.' + encodeURIComponent(likeEscape(email)) + '&select=id,email,full_name');
if (!user) return json({ ok: false, error: 'No user with that email in this company.' }, 404);
try { await pgDelete(env, 'oauth_states', 'provider=' + pgEq('mfa_skip') + '&user_id=' + pgEq(user.id)); } catch (e) {}
const until = new Date(Date.now() + minutes * 60000).toISOString();
if (String(body.action) !== 'clear') {
await pgInsert(env, 'oauth_states', { state: 'mfa-skip-' + user.id + '-' + randomToken(), user_id: user.id, provider: 'mfa_skip', redirect_to: '', expires_at: until });
}
return json({ ok: true, user: user.email, minutes: minutes, until: String(body.action) === 'clear' ? null : until });
}

// Change the address a user signs in with (and receives codes, reports and
// replies at). Everything else hangs off the user id, so this is the one row.
async function handleAdminOnboardingUserEmail(request, env) {
if (!adminKeyOk(request, env)) return json({ ok: false, error: 'Not authorized' }, 403);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid body' }, 400); }
const tenantId = parseInt(body.tenantId, 10);
const from = String(body.from || '').trim().toLowerCase();
const to = String(body.to || '').trim().toLowerCase();
if (!tenantId || !from || !to) return json({ ok: false, error: 'Company, current email and new email are required.' }, 400);
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return json({ ok: false, error: 'The new email address is not valid.' }, 400);
const user = await pgSelectOne(env, 'users', 'tenant_id=' + pgEq(tenantId) + '&email=ilike.' + encodeURIComponent(likeEscape(from)) + '&select=id,email,full_name,role');
if (!user) return json({ ok: false, error: 'No user with that email in this company.' }, 404);
const taken = await pgSelectOne(env, 'users', 'email=ilike.' + encodeURIComponent(likeEscape(to)) + '&select=id');
if (taken && String(taken.id) !== String(user.id)) return json({ ok: false, error: 'Another account already uses ' + to + '.' }, 409);
await pgUpdate(env, 'users', 'id=' + pgEq(user.id), { email: to, email_verified: true });
// Any one-time sign-in code already issued was addressed to the old inbox.
try { await pgDelete(env, 'oauth_states', 'user_id=' + pgEq(user.id) + '&state=like.' + encodeURIComponent('mfa-*') + '&provider=neq.mfa_skip'); } catch (e) {}
return json({ ok: true, user: { id: user.id, name: user.full_name, role: user.role, from: user.email, to: to } });
}

/* ---------------------------------------------------------------------------
   Two-step sign-in (email one-time code)
   After a correct password the user gets a six-digit code by email and must
   enter it before a session is issued. Codes live 10 minutes, allow five
   attempts, and are stored hashed. "Trust this browser" sets a signed cookie
   (no database row) that skips the code on that browser for 30 days. Magic
   links and password-reset links already prove control of the inbox, so they
   are not challenged again.
   --------------------------------------------------------------------------- */
const MFA_CODE_TTL_SECONDS = 10 * 60;
const MFA_MAX_ATTEMPTS = 5;
const MFA_TRUST_COOKIE = 'clms_trust';
const MFA_TRUST_TTL_SECONDS = 30 * 24 * 60 * 60;

async function sha256Hex(text) {
const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
return toHex(buf);
}
async function mfaHmac(env, text) {
const secret = String(env.TOKEN_ENCRYPTION_KEY || env.SUPABASE_SERVICE_KEY || '');
const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(text))));
}
function mfaMaskEmail(email) {
const parts = String(email || '').split('@');
if (parts.length !== 2) return '';
const name = parts[0];
return (name.length <= 2 ? name[0] + '\u2022' : name.slice(0, 2) + '\u2022\u2022\u2022') + '@' + parts[1];
}
async function mfaTrusted(env, request, userId) {
const raw = parseCookies(request)[MFA_TRUST_COOKIE];
if (!raw) return false;
const parts = String(raw).split('.');
if (parts.length !== 3) return false;
if (String(parts[0]) !== String(userId)) return false;
const exp = parseInt(parts[1], 10);
if (!isFinite(exp) || exp * 1000 < Date.now()) return false;
const expected = await mfaHmac(env, parts[0] + '.' + parts[1]);
if (expected.length !== parts[2].length) return false;
let diff = 0;
for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ parts[2].charCodeAt(i);
return diff === 0;
}
async function mfaTrustCookie(env, userId) {
const exp = Math.floor(Date.now() / 1000) + MFA_TRUST_TTL_SECONDS;
const sig = await mfaHmac(env, String(userId) + '.' + exp);
return MFA_TRUST_COOKIE + '=' + userId + '.' + exp + '.' + sig + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + MFA_TRUST_TTL_SECONDS;
}
async function issueSession(env, user, extraCookie) {
const token = randomToken();
const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
await pgInsert(env, 'sessions', { token: token, user_id: user.id, expires_at: expiresAt });
const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': NO_STORE });
headers.append('Set-Cookie', SESSION_COOKIE + '=' + token + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + SESSION_TTL_SECONDS);
if (extraCookie) headers.append('Set-Cookie', extraCookie);
return new Response(JSON.stringify({ ok: true, redirect: '/account' }), { status: 200, headers: headers });
}
async function mfaStartChallenge(env, user) {
const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
const challenge = randomToken();
try { await pgDelete(env, 'oauth_states', 'provider=' + pgEq('mfa') + '&user_id=' + pgEq(user.id)); } catch (e) {}
await pgInsert(env, 'oauth_states', { state: 'mfa-' + challenge, user_id: user.id, provider: 'mfa',
redirect_to: JSON.stringify({ h: await sha256Hex(code + ':' + challenge), a: 0 }),
expires_at: new Date(Date.now() + MFA_CODE_TTL_SECONDS * 1000).toISOString() });
const html = '<div style="font-family:Arial,sans-serif;color:#171717;max-width:520px;">' +
'<h2 style="margin:0 0 12px;">Your clAIms sign-in code</h2>' +
'<p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:16px 0;">' + code + '</p>' +
'<p>Enter this code to finish signing in. It expires in 10 minutes.</p>' +
'<p style="margin-top:20px;font-size:12px;color:#8a8a8a;">If you did not try to sign in, you can ignore this email; your password still protects your account, but consider changing it.</p>' +
'</div>';
await sendEmail(env, { to: user.email, subject: 'Your clAIms sign-in code: ' + code, html: html, kind: 'mfa_code', tenantId: user.tenant_id, userId: user.id });
return json({ ok: true, mfa: true, challenge: challenge, sentTo: mfaMaskEmail(user.email) });
}
async function handleLoginVerify(request, env) {
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const challenge = String(body.challenge || '').trim();
const code = String(body.code || '').replace(/\D/g, '');
if (!challenge || code.length !== 6) return json({ ok: false, error: 'Enter the 6-digit code from your email.' }, 400);
const st = await pgSelectOne(env, 'oauth_states', 'state=' + pgEq('mfa-' + challenge) + '&provider=' + pgEq('mfa') + '&select=*');
if (!st) return json({ ok: false, error: 'That code is no longer valid. Please log in again.', restart: true }, 410);
if (new Date(st.expires_at) < new Date()) {
await pgDelete(env, 'oauth_states', 'state=' + pgEq(st.state));
return json({ ok: false, error: 'That code has expired. Please log in again.', restart: true }, 410);
}
let rec = {}; try { rec = JSON.parse(st.redirect_to || '{}'); } catch (e) {}
const ok = (await sha256Hex(code + ':' + challenge)) === rec.h;
if (!ok) {
const attempts = (rec.a || 0) + 1;
if (attempts >= MFA_MAX_ATTEMPTS) {
await pgDelete(env, 'oauth_states', 'state=' + pgEq(st.state));
return json({ ok: false, error: 'Too many incorrect codes. Please log in again.', restart: true }, 429);
}
await pgUpdate(env, 'oauth_states', 'state=' + pgEq(st.state), { redirect_to: JSON.stringify({ h: rec.h, a: attempts }) });
return json({ ok: false, error: 'That code is not right. ' + (MFA_MAX_ATTEMPTS - attempts) + ' attempt' + (MFA_MAX_ATTEMPTS - attempts === 1 ? '' : 's') + ' left.' }, 401);
}
await pgDelete(env, 'oauth_states', 'state=' + pgEq(st.state));
const user = await pgSelectOne(env, 'users', 'id=' + pgEq(st.user_id) + '&select=*');
if (!user) return json({ ok: false, error: 'Please log in again.', restart: true }, 410);
return issueSession(env, user, body.trust ? await mfaTrustCookie(env, user.id) : null);
}

// Server-side proxy for AI drafting: the browser never holds an API key.
// Uses ANTHROPIC_API_KEY from the worker environment; degrades cleanly when
// it is not configured (clients fall back to their built-in templates).
// Two tiers: routine follow-ups go to the cheapest current model; demand
// letters and NOIL emails - the ones that carry legal weight and a customer's
// name - go to the current Sonnet for more consistent tone and judgment.
// Haiku 4.5: $1/M in, $5/M out. Sonnet 5: $2/M in, $10/M out.
const AI_MODEL = 'claude-haiku-4-5-20251001';
const AI_MODEL_PREMIUM = 'claude-sonnet-5';
function anthropicKey(env) { return String(env.ANTHROPIC_API_KEY || '').trim(); }
function aiModelFor(draftType) {
const t = String(draftType || '').toLowerCase();
return (t === 'demand' || t === 'noil' || t === 'premium') ? AI_MODEL_PREMIUM : AI_MODEL;
}

// The model sometimes wraps an email in markdown ("# Email Draft",
// "**Subject:** ...", "---" rules, **bold**). The textarea is plain text and the
// subject has its own field, so strip that scaffolding before it reaches the
// team.
function cleanDraftText(raw) {
let t = String(raw || '').replace(/\r/g, '');
t = t.replace(/^\s*```[a-z]*\s*\n?/i, '').replace(/\n?```\s*$/, '');
const lines = t.split('\n');
const out = [];
let atTop = true;
for (let i = 0; i < lines.length; i++) {
const line = lines[i];
const trimmed = line.trim();
if (atTop) {
if (!trimmed) continue;
if (/^#{1,6}\s/.test(trimmed)) continue;                           // "# Email Draft"
if (/^(\*\*|__)?\s*subject\s*:/i.test(trimmed)) continue;            // "**Subject:** ..."
if (/^(\*\*|__)?\s*(to|from|cc|date)\s*:/i.test(trimmed) && trimmed.length < 160) continue;
if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) continue;
atTop = false;
}
if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) continue;
out.push(line.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/^#{1,6}\s+/, ''));
}
return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
// Standing rules for every draft the dashboard asks for. The first one exists
// because apartment work orders are full of floor plans - "1/1 Vacant Clean",
// "Unit 2/2" - and a model reading them as January 1 or February 2 put wrong
// dates into emails.
const AI_DRAFT_SYSTEM = [
'You draft accounts-receivable emails for property-services and restoration companies.',
'Numbers like 1/1, 2/1, 2/2, 3/2, 1x1 or 2x2 that appear in a unit number, a work description or a line item are apartment floor plans (bedrooms/bathrooms) or unit identifiers. They are never dates. Copy them exactly as written and never turn them into a month and day.',
'The only dates are the ones the brief labels as dates (invoice date, due date, first contact date, today). Write every date in words, for example December 14, 2026 - never as numerals such as 1/1 or 12/14.',
'Copy invoice numbers, PO numbers, unit numbers, claim numbers and amounts exactly as given. Never invent a date, amount or reference that is not in the brief.',
'Mention insurance, a carrier, a claim, an adjuster or a deductible only when the brief says the payer is an insurance company. For a property-management, apartment or commercial account the email is about the work completed and the invoice to be paid - no insurance language at all.',
'When the message contains a <coordinator_instruction> block, that is a direct order from the person sending the email and it outranks every other guideline except the facts: anything it says to remove must disappear from the email in every wording, including synonyms and softer versions, and anything it asks to change must actually change. Never quietly keep what the coordinator asked you to drop.'
].join(' ');
async function handleAiDraft(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false, error: 'Not signed in' }, 401);
const apiKey = anthropicKey(env);
if (!apiKey) return json({ ok: false, error: 'AI drafting is not configured yet.', code: 'not_configured' }, 503);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const prompt = String(body.prompt || '').slice(0, 8000);
if (!prompt) return json({ ok: false, error: 'Missing prompt' }, 400);
const maxTokens = Math.min(Math.max(parseInt(body.maxTokens, 10) || 1000, 100), 1500);
const model = aiModelFor(body.draftType || body.tier);
try {
const res = await fetch('https://api.anthropic.com/v1/messages', {
method: 'POST',
headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
body: JSON.stringify({ model: model, max_tokens: maxTokens, system: AI_DRAFT_SYSTEM, messages: [{ role: 'user', content: prompt }] })
});
const data = await res.json();
if (!res.ok) {
const msg = (data && data.error && data.error.message) || 'AI request failed';
console.error('ai-draft failed', model, res.status, msg);
return json({ ok: false, error: msg }, 502);
}
const text = cleanDraftText((data.content || []).map(function (b) { return b.type === 'text' ? b.text : ''; }).filter(Boolean).join('\n'));
if (!text) return json({ ok: false, error: 'No draft returned' }, 502);
// A draft that ran out of room is cut mid-sentence (or mid-table). Say so,
// so the dashboard can refuse it instead of putting it in front of a customer.
const truncated = data.stop_reason === 'max_tokens';
if (truncated) console.warn('ai-draft truncated', model, maxTokens, body.draftType || '');
return json({ ok: true, text: text, model: model, truncated: truncated });
} catch (e) { console.error('ai-draft exception', model, String(e)); return json({ ok: false, error: 'AI request failed' }, 502); }
}

// A reply received from the customer: the team pastes (or an inbound-email hook
// posts) the email text; the model condenses it into a one- or two-sentence
// Response Summary, the raw email is kept as a note, and the account flips to
// "replied". Without an API key the summary is the opening of the email.
async function summarizeReplyText(env, text, account) {
const raw = String(text || '').replace(/\r/g, '').trim();
const fallback = raw.replace(/\s+/g, ' ').slice(0, 220) + (raw.length > 220 ? '\u2026' : '');
const apiKey = anthropicKey(env);
if (!apiKey) return { summary: fallback, model: null };
const prompt = 'You summarize customer replies for an accounts-receivable team. Invoice: ' + (account.invoice_number || ('INV-' + (10000 + account.id))) +
' for ' + (account.customer_name || 'the customer') + ', balance ' + String(Number(account.amount || 0) - Number(account.paid_amount || 0)) + '.\n' +
'Write ONE or TWO plain sentences (max 45 words) stating what the sender said and any commitment, amount, date, or request. No preamble, no quotes, no bullet points, no "the customer says". If the email is a bounce or out-of-office, say so.\n\nEMAIL:\n' + raw.slice(0, 6000);
try {
const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
body: JSON.stringify({ model: AI_MODEL, max_tokens: 160, messages: [{ role: 'user', content: prompt }] }) });
const data = await res.json();
const out = res.ok ? (data.content || []).map(function (b) { return b.type === 'text' ? b.text : ''; }).join(' ').replace(/\s+/g, ' ').trim() : '';
return { summary: (out || fallback).slice(0, 600), model: out ? AI_MODEL : null };
} catch (e) { return { summary: fallback, model: null }; }
}
async function handleInvoiceReply(request, env) {
const user = await getSessionUser(request, env);
if (!user) return json({ ok: false }, 401);
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const account = await accountForUser(env, user, body.accountId);
if (!account) return json({ ok: false, error: 'Account not found' }, 404);
const text = String(body.emailText || '').trim();
if (text.length < 5) return json({ ok: false, error: 'Paste the email you received first.' }, 400);
const from = String(body.from || '').trim().slice(0, 160);
const receivedAt = body.receivedAt ? new Date(body.receivedAt) : new Date();
const when = isNaN(receivedAt.getTime()) ? new Date() : receivedAt;
const contactDay = body.receivedAt && !isNaN(receivedAt.getTime()) ? when.toISOString().slice(0, 10) : clientDay(body.localDate, when);
const result = await summarizeReplyText(env, text, account);
await pgUpdate(env, 'accounts', 'id=' + pgEq(account.id), { response_summary: result.summary, responded: 'replied', response_kind: 'invoice', last_contact: contactDay, updated_at: new Date().toISOString() });
try {
await pgInsert(env, 'account_notes', { occurred_at: when.toISOString(), tenant_id: user.tenant_id, account_id: account.id,
body: ('Reply received' + (from ? ' from ' + from : '') + ':\n\n' + text).slice(0, 4000), author_name: user.full_name || user.email || 'Team member', source: 'reply' });
} catch (e) {}
await logUserActivity(env, user, account, 'response', 'Reply logged' + (from ? ' from ' + from : '') + ': ' + result.summary);
return json({ ok: true, summary: result.summary, responded: 'replied', lastContact: when.toISOString().slice(0, 10), ai: !!result.model });
}

// Admin-only health check for AI drafting: reports whether the key is set,
// whether it looks like an Anthropic key, and what Anthropic actually says
// when we send it a one-word request. Never returns the key itself.
async function handleAdminAiStatus(request, env) {
if (!adminKeyOk(request, env)) return json({ ok: false, error: 'Not authorized' }, 403);
const raw = String(env.ANTHROPIC_API_KEY || '');
const apiKey = raw.trim();
const info = { configured: !!apiKey, keyLength: apiKey.length, looksLikeKey: /^sk-ant-/.test(apiKey), hadWhitespace: raw !== apiKey, model: AI_MODEL, premiumModel: AI_MODEL_PREMIUM };
if (!apiKey) return json(Object.assign({ ok: false, error: 'ANTHROPIC_API_KEY is not set in Cloudflare.', hint: 'Cloudflare > Workers & Pages > 123 > Settings > Variables and Secrets > Add variable (type Secret) named ANTHROPIC_API_KEY, paste the key, Deploy.' }, info));
if (!info.looksLikeKey) return json(Object.assign({ ok: false, error: 'The stored value does not look like an Anthropic API key (they start with sk-ant-).', hint: 'Re-copy the key from console.anthropic.com > API Keys and paste it again into ANTHROPIC_API_KEY in Cloudflare, then Deploy.' }, info));
const models = [AI_MODEL, AI_MODEL_PREMIUM];
const replies = [];
for (let m = 0; m < models.length; m++) {
const model = models[m];
try {
const res = await fetch('https://api.anthropic.com/v1/messages', {
method: 'POST',
headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
body: JSON.stringify({ model: model, max_tokens: 16, messages: [{ role: 'user', content: 'Reply with the single word OK.' }] })
});
let data = {};
try { data = await res.json(); } catch (e) {}
if (!res.ok) {
const type = (data && data.error && data.error.type) || '';
const msg = (data && data.error && data.error.message) || ('HTTP ' + res.status);
const lower = (type + ' ' + msg).toLowerCase();
let hint = 'Unexpected response from Anthropic - share this message with Claude.';
if (lower.indexOf('credit') !== -1 || lower.indexOf('billing') !== -1 || lower.indexOf('purchase') !== -1) hint = 'Your Anthropic account has no API credits. Add a payment method or buy credits at console.anthropic.com > Plans & Billing. API usage is billed separately from a Claude.ai subscription.';
else if (res.status === 401 || lower.indexOf('authentication') !== -1 || lower.indexOf('x-api-key') !== -1) hint = 'Anthropic rejected the key. Re-copy it from console.anthropic.com > API Keys (create a new one if needed) and paste it again into ANTHROPIC_API_KEY in Cloudflare, then Deploy.';
else if (res.status === 403 || lower.indexOf('permission') !== -1) hint = 'The key does not have permission to use this model or workspace - check the key settings in the Anthropic console.';
else if (res.status === 404 || lower.indexOf('not_found') !== -1 || lower.indexOf('model') !== -1) hint = 'The model ' + model + ' is not available on this account - ask Claude to switch it.';
else if (res.status === 429) hint = 'Rate limited by Anthropic - wait a minute and test again.';
else if (res.status >= 500) hint = 'Anthropic is having a problem right now - test again in a few minutes.';
return json(Object.assign({ ok: false, failedModel: model, status: res.status, error: (type ? (type + ': ') : '') + msg, hint: hint, passed: replies }, info));
}
const text = (data.content || []).map(function (b) { return b.type === 'text' ? b.text : ''; }).filter(Boolean).join(' ').trim();
replies.push({ model: model, reply: text.slice(0, 40) });
} catch (e) { return json(Object.assign({ ok: false, failedModel: model, error: 'Could not reach Anthropic: ' + String(e).slice(0, 200), hint: 'Network problem between Cloudflare and Anthropic - test again in a minute.', passed: replies }, info)); }
}
return json(Object.assign({ ok: true, status: 200, reply: replies.map(function (r) { return r.model + ' -> ' + r.reply; }).join(' | '), tested: replies }, info));
}

async function handleEscalateNotify(request, env) {
const user = await getSessionUser(request, env);
if (!user) {
return json({ ok: false, error: 'Not authorized' }, 401);
}
let body;
try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Invalid request body' }, 400); }
const invoiceName = String(body.invoiceName || 'An invoice').slice(0, 200);
const amount = Number(body.amount) || 0;
const officeLabel = String(body.officeLabel || '').slice(0, 100);
const departmentLabel = String(body.departmentLabel || '').slice(0, 100);
// Who to notify is the escalating user's choice - the office manager, an
// admin, a specific teammate, or nobody - but the address is always resolved
// from the company's own user list, never taken from the browser.
const notify = ['manager', 'admin', 'user', 'none'].indexOf(String(body.notify || '')) !== -1 ? String(body.notify) : 'manager';
const note = String(body.note || '').replace(/\r/g, '').trim().slice(0, 1000);
if (notify === 'none') return json({ ok: true, sent: false, skipped: true });
const officeKey = String(body.office || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const roster = await pgSelect(env, 'users',
'tenant_id=' + pgEq(user.tenant_id) + '&status=' + pgEq('active') +
'&select=id,email,full_name,role,office&order=id.asc'
) || [];
const sameOffice = function (u) {
return String(u.office || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '') === officeKey;
};
const withEmail = roster.filter(function (u) { return u.email; });
const pick = function (role) {
return withEmail.find(function (u) { return u.role === role && sameOffice(u) && u.id !== user.id; }) ||
withEmail.find(function (u) { return u.role === role && u.id !== user.id; }) ||
withEmail.find(function (u) { return u.role === role; }) || null;
};
let recipient = null;
if (notify === 'user') {
recipient = withEmail.find(function (u) { return String(u.id) === String(body.userId); }) || null;
if (!recipient) return json({ ok: false, error: 'That teammate is not an active user on your account.' });
} else if (notify === 'admin') {
recipient = pick('admin');
if (!recipient) return json({ ok: false, error: 'No active admin is set up to receive escalations.' });
} else {
recipient = pick('manager');
if (!recipient) return json({ ok: false, error: 'No active manager is set up to receive escalations. Choose an admin or a specific teammate instead.' });
}
const assigneeEmail = recipient.email;
const assigneeName = String(recipient.full_name || recipient.email.split('@')[0]).slice(0, 100);
const amountFmt = amount.toLocaleString(undefined, { minimumFractionDigits: 2 });
const html = '<div style="font-family:Arial,sans-serif;color:#171717;max-width:520px;">' +
'<h2 style="margin:0 0 12px;">Escalated - Needs Your Attention</h2>' +
'<p style="margin:0 0 10px;">Hi ' + escapeHtml(assigneeName) + ',</p>' +
'<p style="margin:0 0 10px;"><strong>' + escapeHtml(invoiceName) + '</strong> ($' + amountFmt + ') was just escalated by ' + escapeHtml(user.full_name ? (user.full_name + ' (' + user.email + ')') : (user.email || 'a teammate')) + ' at ' + escapeHtml(user.company_name || 'your company') + ' and pulled out of the autonomous follow-up cadence.</p>' +
'<table style="border-collapse:collapse;margin:14px 0;">' +
'<tr><td style="padding:4px 10px 4px 0;color:#615D53;">Office</td><td style="padding:4px 0;font-weight:600;">' + escapeHtml(officeLabel) + '</td></tr>' +
'<tr><td style="padding:4px 10px 4px 0;color:#615D53;">Department</td><td style="padding:4px 0;font-weight:600;">' + escapeHtml(departmentLabel) + '</td></tr>' +
'</table>' +
(note ? '<p style="margin:14px 0 0;"><strong>Note from ' + escapeHtml(user.full_name || user.email || 'your teammate') + ':</strong></p><div style="margin:4px 0 0;padding:10px 12px;background:#F7F5EE;border-radius:6px;white-space:pre-wrap;">' + escapeHtml(note) + '</div>' : '') +
'<p style="margin:14px 0 0;">Please review this account and follow up directly.</p>' +
'</div>';
const result = await sendEmail(env, {
to: assigneeEmail,
subject: 'Escalated - Needs Your Attention',
html: html,
kind: 'escalation_notify',
tenantId: user.tenant_id,
userId: user.id,
from: OPERATIONS_FROM_EMAIL
});
if (!(result && result.ok)) return json({ ok: false, error: 'The notification email to ' + assigneeName + ' could not be delivered.' });
return json({ ok: true, sent: true, notifiedName: assigneeName, notifiedEmail: assigneeEmail, notifiedRole: recipient.role });
}

async function handleLogout(request, env) {
const cookies = parseCookies(request);
const token = cookies[SESSION_COOKIE];
if (token) {
await pgDelete(env, 'sessions', 'token=' + pgEq(token));
}
const cookie = SESSION_COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
return new Response(JSON.stringify({ ok: true, redirect: '/' }), {
status: 200,
headers: { 'Content-Type': 'application/json', 'Set-Cookie': cookie, 'Cache-Control': NO_STORE }
});
}

const MY_ACCOUNT_LINK_SCRIPT = '<script>' +
'window.__CLMS_REAL=true;' +
'(function(){' +
'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
'ready(function(){' +
'var wrap=document.getElementById("gh-account");' +
'if(wrap){wrap.style.display="flex";}' +
'var btn=document.getElementById("gh-logout-btn");' +
'if(btn){btn.addEventListener("click",function(){' +
'btn.disabled=true;' +
'fetch("/api/logout",{method:"POST",credentials:"same-origin"}).then(function(){window.location.href="/";}).catch(function(){window.location.href="/";});' +
'});}' +
'});' +
'})();' +
'<' + '/script>';

function dashboardRoleScript(role) {
var safeRole = (role === 'admin') ? 'admin' : (role === 'manager' ? 'manager' : 'employee');
return '<script>(function(){' +
'function ready(fn){if(document.readyState!=="loading"){fn();}else{document.addEventListener("DOMContentLoaded",fn);}}' +
'ready(function(){' +
'var isAdmin=(' + JSON.stringify(safeRole) + '==="admin");' +
'if(!isAdmin){' +
'var box=document.getElementById("officeFilterBox");' +
'if(box) box.style.display="none";' +
'if(typeof state!=="undefined"){' +
'state.officeFilter="all";' +
'if(typeof saveState==="function") saveState();' +
'if(typeof renderAll==="function") renderAll();' +
'}' +
'}' +
'});' +
'})();<' + '/script>';
}

async function handleDashboard(request, env) {
  const lockedInfo = await lockedTenantFor(request, env);
  if (lockedInfo) {
    return new Response(lockedPageHtml(lockedInfo), {
      status: 402,
      headers: { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': NO_STORE }
    });
  }
  const user = await getSessionUser(request, env);
  if (!user) {
    return new Response(null, {
      status: 302,
      headers: { 'Location': new URL('/', request.url).toString() + '?login=1', 'Cache-Control': NO_STORE }
    });
  }
  const assetResponse = await env.ASSETS.fetch(new URL('/dashboard.html', request.url));
  let html = await assetResponse.text();
  const safeName = String(user.company_name || '').replace(/"/g, '&quot;');
  html = html
    .replace(/data-company-name="[^"]*"/, 'data-company-name="' + safeName + '"')
    .replace(/data-tenant-slug="[^"]*"/, 'data-tenant-slug="' + user.tenant_slug + '"');
  const dashInject = MY_ACCOUNT_LINK_SCRIPT + dashboardRoleScript(user.role);
  // The real-dashboard flag must exist before the page's own script boots, so
  // it goes in <head>; the rest is appended (dashboard.html has no </body>).
  // The <head> also starts the API requests the dashboard needs, so they are
  // in flight while the browser is still downloading and parsing the page.
  const REAL_FLAG = '<script>window.__CLMS_REAL=true;(function(){try{var f=function(u,c){return fetch(u,{credentials:"include",cache:c}).catch(function(){return null;});};window.__clmsPrefetch={me:f("/api/me","default"),accounts:f("/api/accounts","default"),payments:f("/api/invoices/payments","default"),notes:f("/api/accounts/notes?all=1","no-store"),comms:f("/api/invoices/comms","no-store")};}catch(e){}})();</script>';
  html = html.indexOf('<head>') !== -1 ? html.replace('<head>', '<head>' + REAL_FLAG) : REAL_FLAG + html;
  html = withTenantTheme(html, user);
  html = html.indexOf('</body>') !== -1 ? html.replace('</body>', dashInject + '</body>') : html + dashInject;
  return injectHelpWidget(new Response(html, { headers: { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': NO_STORE } }), { skipDemoPopup: true });
}

async function handleMe(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) {
    return json({ ok: false }, 401);
  }
  return json({
    ok: true,
    email: user.email,
 fullName: user.full_name,
 createdAt: user.created_at,
    role: user.role,
    office: user.office,
    tenant: user.tenant_slug,
    companyName: user.company_name,
    tenantStatus: user.tenant_status,
    integrationStatus: user.integration_status,
    selectedPlan: user.selected_plan,
    recommendedPlan: user.recommended_plan,
    hasBilling: !!user.stripe_customer_id,
    // Cities / IES file keys this user works: the whole list for admins and
    // unrestricted members, otherwise only the ones on their access list, so a
    // scoped teammate's filters, charts and reports never mention other files.
    offices: (function () { const all = resolveOffices(user.tenant_offices); const mine = userOffices(user); if (user.role === 'admin' || !mine) return all; const out = {}; mine.forEach(function (k) { if (all[k]) out[k] = all[k]; }); return Object.keys(out).length ? out : all; })(),
    // Businesses this user works: the whole company list for admins and
    // unrestricted members, otherwise only the ones on their access list.
    // allDepartments always carries the full list (team views compare across it).
    departments: (function () { const all = resolveDepartments(user.tenant_departments); const mine = userDepartments(user); if (user.role === 'admin' || !mine) return all; const out = {}; mine.forEach(function (k) { if (all[k]) out[k] = all[k]; }); return Object.keys(out).length ? out : all; })(),
    allDepartments: resolveDepartments(user.tenant_departments),
    access: { office: user.role === 'admin' ? null : (user.office || null), offices: user.role === 'admin' ? null : userOffices(user), departments: user.role === 'admin' ? null : userDepartments(user), customerScope: user.role === 'admin' ? null : (user.customer_scope || null) },
    features: tenantFeatures(user),
    demandTemplate: demandTemplateOf(user),
    demandMergeFields: DEMAND_MERGE_FIELDS,
    overdueDigestTo: (function () { const c = tenantSettingsOf(user).overdueDigest; return c && c.to ? (Array.isArray(c.to) ? c.to.join(', ') : String(c.to)) : null; })(),
    creditInEmails: await (async function () { try { const r = await pgSelectOne(env, 'cadence_settings', 'tenant_id=' + pgEq(user.tenant_id) + '&user_id=' + pgEq(user.id) + '&select=credit_in_emails'); return creditInEmailsFor(r, user); } catch (e) { return creditInEmails(user); } })(),
    cadenceIntervalDays: await (async function () { try { const r = await pgSelectOne(env, 'cadence_settings', 'tenant_id=' + pgEq(user.tenant_id) + '&user_id=' + pgEq(user.id) + '&select=interval_days'); return ownIntervalDays(r); } catch (e) { return 7; } })(),
    officesConfigured: !!user.tenant_offices,
    integrationMode: selfServeIntegrationMode(user),
    integrationProvider: selfServeIntegrationMode(user) ? SELF_SERVE_INTEGRATION_MODES[selfServeIntegrationMode(user)] : null,
    selfServeIntegrations: canSelfServeIntegrations(user),
    quickbooksOAuth: qboConfigured(env),
    theme: tenantTheme(user),
    requireOwnSender: requiresOwnSender(user),
    sender: await senderStatusFor(env, user),
    integrationConnected: await tenantHasConnectedIntegration(env, user.tenant_id),
    files: await meAccountingFiles(env, user),
    billing: await meBillingInfo(env, user)
  });
}

// Every QuickBooks / IES company file connected to the workspace, with the
// city key its invoices are filed under, so the dashboard can offer a filter
// by file (Greg: "filter by IES file") instead of only by business or city.
async function meAccountingFiles(env, user) {
  try {
    const conns = await qboLoadConns(env, 'tenant_id=' + pgEq(user.tenant_id));
    const departments = resolveDepartments(user.tenant_departments);
    return conns.filter(function (c) { return (c.status === 'connected' || c.status === 'importing') && connInScope(user, c); }).map(function (c) {
      const label = qboConnOfficeLabel(c);
      return { id: c.id, key: officeSlugOf(label) || null, name: c.cfg.companyName || label || ('File ' + c.id), department: c.cfg.department || null, departmentLabel: c.cfg.department ? (departments[c.cfg.department] || null) : null };
    }).filter(function (f) { return f.key; });
  } catch (e) { return []; }
}

// Billing block for /api/me: how the dashboard knows to raise the
// access-hold popup or the cancellation-grace banner.
async function meBillingInfo(env, user) {
  try {
    const tenant = await pgSelectOne(env, 'tenants', 'id=' + pgEq(user.tenant_id) + '&select=id,status,slug,access_until,selected_plan,recommended_plan');
    const state = tenantLockState(tenant, Date.now());
    const limits = planLimitsFor(tenant || user);
    let seatsUsed = null;
    try { seatsUsed = await countSeatsUsed(env, user.tenant_id); } catch (e) {}
    return {
      state: state,
      tenantStatus: tenant ? tenant.status : (user.tenant_status || null),
      accessUntil: tenant ? (tenant.access_until || null) : null,
      plan: planKeyFor(tenant || user),
      planName: limits.name,
      seats: { used: seatsUsed, limit: limits.seats },
      integrationsLimit: limits.integrations
    };
  } catch (e) {
    return { state: 'ok' };
  }
}

async function handleAdminAccountsExport(request, env) {
const url = new URL(request.url);
const key = url.searchParams.get('key') || request.headers.get('X-Export-Key') || '';
if (!env.ADMIN_EXPORT_KEY || key !== env.ADMIN_EXPORT_KEY) {
return json({ ok: false, error: 'Not authorized' }, 401);
}
const tenantsWithUsers = await pgSelect(env, 'tenants', 'select=id,slug,company_name,created_at,domain,address,city,state,zip,country,company_size,recommended_plan,selected_plan,status,integration_status,users!users_tenant_id_fkey(id,email,full_name,role,status,email_verified,created_at)&order=id.asc');
const rows = [];
for (const t of tenantsWithUsers) {
const users = (t.users || []).slice().sort((a, b) => (a.id || 0) - (b.id || 0));
if (!users.length) {
rows.push({
tenant_id: t.id, slug: t.slug, company_name: t.company_name, company_created_at: t.created_at,
domain: t.domain, address: t.address, city: t.city, state: t.state, zip: t.zip, country: t.country,
company_size: t.company_size, recommended_plan: t.recommended_plan, selected_plan: t.selected_plan,
tenant_status: t.status, integration_status: t.integration_status,
user_id: null, email: null, full_name: null, user_role: null, user_status: null, email_verified: null, user_created_at: null
});
} else {
for (const u of users) {
rows.push({
tenant_id: t.id, slug: t.slug, company_name: t.company_name, company_created_at: t.created_at,
domain: t.domain, address: t.address, city: t.city, state: t.state, zip: t.zip, country: t.country,
company_size: t.company_size, recommended_plan: t.recommended_plan, selected_plan: t.selected_plan,
tenant_status: t.status, integration_status: t.integration_status,
user_id: u.id, email: u.email, full_name: u.full_name, user_role: u.role, user_status: u.status, email_verified: u.email_verified, user_created_at: u.created_at
});
}
}
}
return new Response(JSON.stringify({ ok: true, generated_at: new Date().toISOString(), rows: rows }), {
status: 200,
headers: { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE, 'Access-Control-Allow-Origin': '*' }
});
}


// Liveness for the uptime monitor: one tiny read against the database with a
// 3-second ceiling. No auth, never cached, nothing about the data in the
// answer - just whether the Worker and the database are answering.
async function handleHealth(env) {
const started = Date.now();
const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
try {
const probe = pgSelect(env, 'tenants', 'select=id&limit=1');
const timeout = new Promise(function (_, reject) { setTimeout(function () { reject(new Error('database did not answer within 3 s')); }, 3000); });
await Promise.race([probe, timeout]);
return new Response(JSON.stringify({ ok: true, dbMs: Date.now() - started }), { status: 200, headers: headers });
} catch (err) {
return new Response(JSON.stringify({ ok: false, dbMs: Date.now() - started, error: String(err && err.message || err).slice(0, 200) }), { status: 503, headers: headers });
}
}
// What a person sees if a page request throws before the page could be built
// (database saturated, upstream down). Branded, honest, and it retries itself.
function outagePage() {
const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
'<meta http-equiv="refresh" content="20"><title>clAIms - one moment</title><link rel="icon" href="/favicon.ico">' + BRAND_FONTS_HEAD +
'<style>:root{--navy:#171717;--gold:#C29B57;--paper:#FAF8F3;--ink:#16233A;--slate:#5B6B80;}html,body{margin:0;height:100%;background:var(--paper);font-family:"Inter",system-ui,-apple-system,Segoe UI,sans-serif;color:var(--ink);}' +
'.wrap{min-height:100%;display:flex;align-items:center;justify-content:center;padding:32px;box-sizing:border-box;}.card{max-width:460px;width:100%;background:#fff;border:1px solid #E5E7EB;border-radius:14px;padding:34px 36px;box-shadow:0 1px 2px rgba(23,23,23,.05),0 18px 40px -18px rgba(23,23,23,.25);text-align:center;}' +
'.mark{font-family:"Playfair Display",Georgia,serif;font-size:28px;letter-spacing:-.01em;color:var(--navy);margin:0 0 18px;}.mark b{color:var(--gold);font-weight:600;}h1{font-size:18px;margin:0 0 10px;font-weight:600;}p{margin:0;color:var(--slate);line-height:1.55;font-size:14px;}' +
'.bar{height:3px;background:#EEF0F3;border-radius:2px;overflow:hidden;margin:22px 0 14px;}.bar i{display:block;height:100%;width:30%;background:var(--gold);border-radius:2px;animation:slide 1.6s ease-in-out infinite;}@keyframes slide{0%{margin-left:-30%}100%{margin-left:100%}}' +
'a{color:var(--ink);font-weight:600;text-decoration:none;border-bottom:1px solid var(--gold);}</style></head><body><div class="wrap"><div class="card">' +
'<div class="mark">cl<b>AI</b>ms</div><h1>We\'re having a brief issue \u2014 nothing has been lost.</h1><p>This page will retry on its own in a few seconds. Your invoices, notes and emails are safe exactly as you left them.</p>' +
'<div class="bar"><i></i></div><p><a href="javascript:location.reload()">Retry now</a></p></div></div></body></html>';
return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '20' } });
}
function wantsHtml(request, url) {
const accept = String(request.headers.get('Accept') || '');
if (accept.indexOf('text/html') !== -1) return true;
const last = url.pathname.split('/').pop() || '';
return last.indexOf('.') === -1;
}
export default {
async fetch(request, env, ctx) {
const url = new URL(request.url);
if (url.pathname === '/health' && (request.method === 'GET' || request.method === 'HEAD')) return handleHealth(env);
try {
return await this.route(request, env, ctx, url);
} catch (err) {
try { console.error('Unhandled error', request.method, url.pathname, String(err && err.stack || err)); } catch (e2) {}
// API callers get JSON instead of an opaque platform error page; people
// asking for a page get the branded retry page instead of "Error 1101".
if (url.pathname.indexOf('/api/') === 0) return json({ ok: false, error: 'temporarily unavailable' }, 503);
if (wantsHtml(request, url)) return outagePage();
return new Response('temporarily unavailable', { status: 503, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', 'Retry-After': '20' } });
}
},
async route(request, env, ctx, url) {

// A locked company keeps every record but loses access until payment resumes.
if (url.pathname.indexOf('/api/') === 0 && !allowedWhileLocked(url.pathname)) {
const lockedCtx = await lockedTenantFor(request, env);
if (lockedCtx) return json(lockedApiBody(lockedCtx), 402);
}

if (url.pathname === '/email-logo.png' && request.method === 'GET') {
return new Response(emailLogoBytes(), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
}
if (url.pathname.indexOf('/sig/') === 0 && request.method === 'GET') {
const m = /^\/sig\/([0-9a-f]+)\.png$/.exec(url.pathname);
return m ? handleSignatureImageServe(request, env, m[1]) : new Response('Not found', { status: 404 });
}
if (url.pathname === '/api/signature-image' && request.method === 'POST') {
return handleSignatureImageUpload(request, env);
}
if (url.pathname === '/api/signature-image' && request.method === 'DELETE') {
return handleSignatureImageDelete(request, env);
}
if (url.pathname === '/api/login/verify' && request.method === 'POST') {
return handleLoginVerify(request, env);
}
if (url.pathname === '/api/login' && request.method === 'POST') {
return handleLogin(request, env);
}
if (url.pathname === '/api/logout' && request.method === 'POST') {
return handleLogout(request, env);
}
if (url.pathname === '/api/escalate-notify' && request.method === 'POST') {
return handleEscalateNotify(request, env);
}
if (url.pathname === '/api/ai-draft' && request.method === 'POST') {
return handleAiDraft(request, env);
}
if (url.pathname === '/api/cadence-settings' && request.method === 'GET') {
return handleCadenceSettingsGet(request, env);
}
if (url.pathname === '/api/cadence-settings/team' && request.method === 'GET') {
return handleCadenceSettingsTeam(request, env);
}
if (url.pathname === '/api/cadence-settings' && request.method === 'POST') {
return handleCadenceSettingsSave(request, env);
}
if (url.pathname === '/api/me' && request.method === 'GET') {
return handleMe(request, env);
}
if (url.pathname === '/api/company/settings' && request.method === 'POST') {
return handleCompanySettingsSave(request, env);
}
if (url.pathname === '/admin/billing' && request.method === 'GET') {
return handleAdminBillingPage();
}
if (url.pathname === '/api/admin/billing' && request.method === 'GET') {
return handleAdminBillingData(request, env);
}
if (url.pathname === '/admin/onboarding' && request.method === 'GET') {
return handleAdminOnboardingPage();
}
if (url.pathname === '/api/admin/onboarding' && request.method === 'GET') {
return handleAdminOnboardingData(request, env);
}
if (url.pathname === '/api/admin/onboarding/user-email' && request.method === 'POST') {
return handleAdminOnboardingUserEmail(request, env);
}
if (url.pathname === '/api/admin/onboarding/mfa-skip' && request.method === 'POST') {
return handleAdminOnboardingMfaSkip(request, env);
}
if (url.pathname === '/api/admin/onboarding/demo' && request.method === 'POST') {
return handleAdminOnboardingDemo(request, env);
}
if (url.pathname === '/api/admin/onboarding/config' && request.method === 'POST') {
return handleAdminOnboardingConfig(request, env);
}
if (url.pathname === '/api/admin/onboarding/integration' && request.method === 'POST') {
return handleAdminOnboardingIntegration(request, env);
}
if (url.pathname === '/api/admin/onboarding/status' && request.method === 'POST') {
return handleAdminOnboardingStatus(request, env);
}
if (url.pathname === '/api/admin/onboarding/plan' && request.method === 'POST') {
return handleAdminOnboardingPlan(request, env);
}
if (url.pathname === '/api/admin/reports/users' && request.method === 'GET') {
if (!adminKeyOk(request, env)) return json({ ok: false, error: 'Not authorized' }, 403);
await runWeeklyUsersReport(env);
return json({ ok: true, sent: true, to: 'info@claims-collection.net' });
}
if (url.pathname === '/api/admin/ai-status' && request.method === 'GET') {
return handleAdminAiStatus(request, env);
}
if (url.pathname === '/api/integrations/request' && request.method === 'POST') {
return handleIntegrationRequest(request, env);
}
if (url.pathname === '/api/invoices/reply' && request.method === 'POST') {
return handleInvoiceReply(request, env);
}
if (url.pathname === '/api/accounts/portal-marks' && request.method === 'POST') {
return handlePortalMarksImport(request, env);
}
if (url.pathname === '/api/accounts/bulk-settings' && request.method === 'POST') {
return handleAccountBulkUpdate(request, env);
}
if (url.pathname === '/api/invoices/update' && request.method === 'POST') {
return handleInvoiceUpdate(request, env);
}
if (url.pathname === '/api/invoices/payment' && request.method === 'POST') {
return handleInvoicePayment(request, env);
}
if (url.pathname === '/api/invoices/payments' && request.method === 'GET') {
return handleInvoicePaymentList(request, env, ctx);
}
if (url.pathname === '/api/accounts/customer-note' && request.method === 'GET') { return handleCustomerNotesList(request, env); }
if (url.pathname === '/api/accounts/customer-note' && request.method === 'POST') { return handleCustomerNoteSave(request, env); }
if (url.pathname === '/api/accounts/notes' && request.method === 'GET') {
return handleAccountNotesList(request, env);
}
if (url.pathname === '/api/accounts/notes' && request.method === 'POST') {
return handleAccountNoteCreate(request, env);
}
if (url.pathname === '/api/integrations/outbox' && request.method === 'GET') {
return handleOutboxPull(request, env);
}
if (url.pathname === '/api/integrations/outbox/ack' && request.method === 'POST') {
return handleOutboxAck(request, env);
}
if (url.pathname === '/api/invoices/send' && request.method === 'POST') {
return handleInvoiceSend(request, env);
}
if (url.pathname === '/api/accounts/statements' && request.method === 'GET') {
return handleStatementList(request, env);
}
if (url.pathname === '/api/accounts/statements' && request.method === 'POST') {
return handleStatementCreate(request, env);
}
if (url.pathname === '/api/accounts/statements/download' && request.method === 'GET') {
return handleStatementDownload(request, env);
}
if (url.pathname === '/api/accounts/statements/delete' && request.method === 'POST') {
return handleStatementDelete(request, env);
}
if (url.pathname === '/api/accounts/send-statement' && request.method === 'POST') {
return handleStatementSend(request, env);
}
if (url.pathname === '/api/inbox/check' && request.method === 'POST') {
return handleInboundCheckNow(request, env);
}
if (url.pathname === '/api/sending-domain' && request.method === 'GET') {
return handleSendingDomainGet(request, env);
}
if (url.pathname === '/api/sending-domain' && request.method === 'POST') {
return handleSendingDomainCreate(request, env);
}
if (url.pathname === '/api/sending-domain/verify' && request.method === 'POST') {
return handleSendingDomainVerify(request, env);
}
if (url.pathname === '/api/quickbooks/connect' && request.method === 'GET') { return handleQuickBooksConnect(request, env); }
if (url.pathname === '/api/quickbooks/callback' && request.method === 'GET') { return handleQuickBooksCallback(request, env, ctx); }
if (url.pathname === '/api/quickbooks/status' && request.method === 'GET') { return handleQuickBooksStatus(request, env, ctx); }
if (url.pathname === '/api/quickbooks/backfill-details' && request.method === 'POST') { return handleQuickBooksBackfillDetails(request, env); }
if (url.pathname === '/api/quickbooks/department' && request.method === 'POST') { return handleQuickBooksDepartment(request, env, ctx); }
if (url.pathname === '/api/quickbooks/diagnose' && request.method === 'GET') { return handleQuickBooksDiagnose(request, env); }
if (url.pathname === '/api/quickbooks/tieout' && request.method === 'POST') { return handleQuickBooksTieout(request, env); }
if (url.pathname === '/api/reports/ies-reconciliation' && request.method === 'GET') { return handleIesReconciliation(request, env); }
if (url.pathname === '/api/quickbooks/line-audit' && request.method === 'GET') { return handleQuickBooksLineAudit(request, env); }
if (url.pathname === '/api/quickbooks/custom-fields-probe' && request.method === 'GET') { return handleQuickBooksCustomFieldsProbe(request, env); }
if (url.pathname === '/api/accounts/unapplied' && request.method === 'GET') { return handleAccountsUnapplied(request, env); }
if (url.pathname === '/api/accounts/invoice-pdf' && request.method === 'GET') { return handleInvoicePdf(request, env); }
if (url.pathname === '/api/quickbooks/sandbox-cleanup' && request.method === 'POST') { return handleQuickBooksSandboxCleanup(request, env); }
if (url.pathname === '/api/quickbooks/webhook' && request.method === 'POST') { return handleQuickBooksWebhook(request, env, ctx); }
if (url.pathname === '/api/quickbooks/continue' && request.method === 'POST') { return handleQuickBooksContinue(request, env, ctx); }
if (url.pathname === '/api/mailbox' && request.method === 'GET') { return handleMailboxStatus(request, env); }
if (url.pathname === '/api/mailbox/connect' && request.method === 'GET') { return handleMailboxConnect(request, env); }
if (url.pathname === '/api/mailbox/callback' && request.method === 'GET') { return handleMailboxCallback(request, env); }
if (url.pathname === '/api/mailbox/admin-consent' && request.method === 'GET') { return handleMailboxAdminConsent(request, env); }
if (url.pathname === '/api/mailbox/disconnect' && request.method === 'POST') { return handleMailboxDisconnect(request, env); }
if (url.pathname === '/api/accounts/sensitive' && request.method === 'POST') { return handleSensitiveFlag(request, env); }
if (url.pathname === '/api/settings/demand-template' && request.method === 'POST') { return handleDemandTemplateSave(request, env); }
if (url.pathname === '/api/accounts/ies-raw' && request.method === 'GET') {
return handleInvoiceIesRaw(request, env);
}
if (url.pathname === '/api/documents' && request.method === 'GET') {
return handleDocumentList(request, env);
}
if (url.pathname === '/api/documents/upload' && request.method === 'POST') {
return handleDocumentUpload(request, env, ctx);
}
if (url.pathname === '/api/documents/download' && request.method === 'GET') {
return handleDocumentDownload(request, env);
}
if (url.pathname === '/api/documents/delete' && request.method === 'POST') {
return handleDocumentDelete(request, env, ctx);
}
if (url.pathname === '/api/admin/accounts-export' && request.method === 'GET') {
return handleAdminAccountsExport(request, env);
}
if (url.pathname === '/api/signup' && request.method === 'POST') {
return handleSignup(request, env);
}
if (url.pathname === '/api/verify-email' && request.method === 'GET') {
return handleVerifyEmail(request, env);
}
if (url.pathname === '/api/pending-approvals' && request.method === 'GET') {
return handlePendingApprovals(request, env);
}
if (url.pathname === '/api/approve-user' && request.method === 'POST') {
return handleApproveUser(request, env);
}
if (url.pathname === '/api/reject-user' && request.method === 'POST') {
return handleRejectUser(request, env);
}
if (url.pathname === '/api/support' && request.method === 'POST') {
return handleSupportRequest(request, env);
}
if (url.pathname === '/api/forgot-password' && request.method === 'POST') {
return handleForgotPassword(request, env);
}
if (url.pathname === '/api/reset-password' && request.method === 'POST') {
return handleResetPassword(request, env);
}
if (url.pathname === '/api/demo-dashboard' && request.method === 'GET') {
return handleDemoDashboard(request, env);
}
if (url.pathname === '/api/get-started' && request.method === 'POST') {
return handleGetStarted(request, env);
}
if (url.pathname === '/thank-you' && request.method === 'GET') {
return handleThankYou(request, env);
}
if (url.pathname === '/api/stripe-webhook' && request.method === 'POST') {
return handleStripeWebhook(request, env);
}
if (url.pathname === '/assets/reports.js' && request.method === 'GET') {
// The Reports panel script, for the dashboard's Reports tab (My Account embeds the same code).
const body = ACCOUNT_REPORTS_SCRIPT.replace(/^<script>\s*/, '').replace(/\s*<\/script>$/, '');
return new Response(body, { status: 200, headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
}
if (url.pathname === '/account') {
return handleAccountPage(request, env);
}
if (url.pathname === '/account/subscription') {
return handleSubscriptionPage(request, env);
}
if (url.pathname === '/api/subscription' && request.method === 'GET') {
return handleSubscriptionInfo(request, env);
}
if (url.pathname === '/api/billing-portal' && request.method === 'POST') {
return handleBillingPortal(request, env);
}
if (url.pathname === '/api/change-password' && request.method === 'POST') {
return handleChangePassword(request, env);
}
if (url.pathname === '/api/integrations/source' && request.method === 'GET') {
return handleIntegrationSource(request, env);
}
if (url.pathname === '/api/integrations/accounting/sync' && request.method === 'POST') {
return handleAccountingSync(request, env);
}
if (url.pathname === '/api/integrations/connect' && request.method === 'POST') {
return handleIntegrationConnect(request, env);
}
if (url.pathname === '/api/integrations/disconnect' && request.method === 'POST') {
return handleIntegrationDisconnect(request, env);
}
if (url.pathname === '/api/integrations/sync' && request.method === 'POST') {
return handleIntegrationSyncNow(request, env);
}
if (url.pathname === '/api/integrations' && request.method === 'GET') {
return handleIntegrationsList(request, env);
}
if (url.pathname === '/api/accounts/history' && request.method === 'GET') {
return handleAccountHistory(request, env);
}
if (url.pathname === '/api/invoices/comms' && request.method === 'GET') {
return handleInvoiceCommsList(request, env);
}
if (url.pathname === '/api/invoices/messages' && request.method === 'GET') {
return handleInvoiceMessages(request, env);
}
if (url.pathname === '/api/accounts/ping' && request.method === 'GET') {
return handleAccountsPing(request, env, ctx);
}
if (url.pathname === '/api/accounts' && request.method === 'POST') {
return handleAccountCreate(request, env);
}
if (url.pathname === '/api/accounts' && request.method === 'GET') {
return handleAccounts(request, env, ctx);
}
if (url.pathname === '/api/team/activity' && request.method === 'GET') {
return handleTeamActivity(request, env);
}
if (url.pathname === '/api/team/access-check' && request.method === 'GET') {
return handleTeamAccessCheck(request, env);
}
if (url.pathname === '/api/team' && request.method === 'GET') {
return handleTeamList(request, env);
}
if (url.pathname === '/api/team/invite' && request.method === 'POST') {
return handleTeamInvite(request, env);
}
if (url.pathname === '/api/team/update' && request.method === 'POST') {
return handleTeamUpdate(request, env);
}
if (url.pathname === '/api/team/send-invite' && request.method === 'POST') {
return handleTeamSendInvite(request, env);
}
if (url.pathname === '/api/team/remove' && request.method === 'POST') {
return handleTeamRemove(request, env);
}
if (url.pathname === '/api/transactions' && request.method === 'GET') {
return handleTransactions(request, env);
}
if (url.pathname === '/api/subscription/cancel' && request.method === 'POST') {
return handleSubscriptionCancel(request, env);
}
if (url.pathname === '/api/subscription/reactivate' && request.method === 'POST') {
return handleSubscriptionReactivate(request, env);
}
if (url.pathname === '/api/subscription/upgrade-request' && request.method === 'POST') {
return handleSubscriptionUpgradeRequest(request, env);
}
if (url.pathname === '/api/magic-link/request' && request.method === 'POST') {
return handleMagicLinkRequest(request, env);
}
if (url.pathname === '/magic-link') {
return handleMagicLinkVerify(request, env);
}
if (url.pathname === '/reset-password') {
return handleResetPasswordPage(request, env);
}
if (url.pathname === '/dashboard') {
return handleDashboard(request, env);
}
if (url.pathname === '/dashboard.html') {
return new Response(null, {
status: 302,
headers: { 'Location': '/dashboard', 'Cache-Control': NO_STORE }
});
}

const assetResponse = await env.ASSETS.fetch(request);
return injectHelpWidget(assetResponse);
},

async scheduled(event, env, ctx) {
// The every-minute trigger only carries QuickBooks / IES syncs and first
// imports forward (see runQuickBooksSweep); everything else keeps the
// 5-minute / hourly rhythm below.
if (event && event.cron === '* * * * *') {
ctx.waitUntil(runQuickBooksSweep(env));
// Customer replies: every connected inbox is read for answers to clAIms
// threads every two minutes (even minutes), not from the 5-minute trigger.
if (new Date().getUTCMinutes() % 2 === 0) ctx.waitUntil(runInboundReplySweep(env));
return;
}
const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour12: false, weekday: 'short', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date());
const weekday = (parts.find(p => p.type === 'weekday') || {}).value;
const hour = parseInt((parts.find(p => p.type === 'hour') || {}).value, 10) % 24;
const minute = parseInt((parts.find(p => p.type === 'minute') || {}).value, 10);
// The cron fires every 5 minutes. The hourly jobs run on the first firing of
// each hour; the QuickBooks / IES change pull runs on every firing.
const topOfHour = minute < 5;
if (topOfHour && weekday === 'Wed' && hour === 18) {
ctx.waitUntil(runWeeklyDigest(env));
}
if (topOfHour && weekday === 'Fri' && hour === 18) {
ctx.waitUntil(runWeeklyUsersReport(env));
}
// End-of-business-day overdue list, 4:30pm Central Monday-Friday, for
// companies that configured a recipient (tenants.settings.overdueDigest.to).
if (weekday !== 'Sat' && weekday !== 'Sun' && hour === 16 && minute >= 30 && minute < 35) ctx.waitUntil(runOverdueDigest(env));
// Follow-up cadence runs every hour; each tenant's own quiet hours and
// weekly send cap decide whether anything actually goes out.
if (topOfHour) ctx.waitUntil(runCadenceSweep(env));
// Saved statements follow payments: every ten minutes, any customer whose
// newest statement lists an invoice that has since been paid gets a fresh one.
if (minute % 10 < 5) ctx.waitUntil(runStatementAutoRefresh(env));
// QuickBooks / IES syncs and first imports run from the every-minute
// trigger handled above (wrangler.jsonc: "* * * * *"), not from here.
// Customer replies are read from the every-minute trigger above.
}
};

// redeploy trigger
