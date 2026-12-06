// ⚠️ يُفضّل إنشاء مفتاح TMDB جديد وإلغاء القديم، لأن المفتاح ظاهر لأي زائر
const TMDB_API_KEY = "ef74cc8c3cb7f6100ffe47b9d59feada";
const BASE = "https://api.themoviedb.org/3";
const VIDFAST_BASE_URL = "https://vidfast.vc";
// رابط خادم المعاينة (Cloudflare Worker). اتركه فارغاً لاستعمال رابط الموقع مباشرة
// مثال: "https://crystal-share.اسمك.workers.dev/"
const SHARE_BASE_URL = "";
const IMAGE_BASE_URL = "https://image.tmdb.org/t/p/w500";
const BACKDROP_BASE_URL = "https://image.tmdb.org/t/p/w1280";
const PLACEHOLDER = "https://placehold.co/500x750?text=No+Image";

const HEART_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';

/* ---------- المستخدمون (ملفات شخصية محلية) ---------- */
// لا يوجد خادم: كل شخص يفتح الموقع يملك مساحة تخزين خاصة في متصفحه، وداخلها
// يمكن إنشاء عدة أسماء. المفضلة وآخر حلقة مرتبطتان بالاسم المختار.

function lsGet(key, fallback) {
    try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : JSON.parse(v);
    } catch (e) {
        return fallback;
    }
}

function lsSet(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
        console.warn("تعذر الحفظ:", e.message);
    }
}

const profiles = (() => {
    const p = lsGet("neon_profiles", null);
    return p && Array.isArray(p.list) ? p : { list: [], current: null };
})();

function saveProfiles() { lsSet("neon_profiles", profiles); }
function currentProfile() { return profiles.list.find(p => p.id === profiles.current) || null; }
function pkey(name) {
    const p = currentProfile();
    return `neon_p_${p ? p.id : "guest"}_${name}`;
}

function createProfile(name) {
    const isFirst = profiles.list.length === 0;
    const id = "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    profiles.list.push({ id, name });
    profiles.current = id;
    saveProfiles();
    // نقل مفضلة النسخة القديمة (قبل إضافة المستخدمين) إلى أول مستخدم
    if (isFirst) {
        const legacy = lsGet("neon_favorites", null);
        if (Array.isArray(legacy)) {
            lsSet(pkey("favorites"), legacy);
            try { localStorage.removeItem("neon_favorites"); } catch (e) {}
        }
    }
    return id;
}

const itemsByKey = new Map();      // key = "movie-123" / "tv-456"
let favorites = readFavorites();
let progress = readProgress();     // آخر حلقة/فيلم لكل عمل للمستخدم الحالي
let activeItem = null;
let detailsToken = 0;              // لإلغاء نتائج الطلبات القديمة عند فتح عمل جديد

/* ---------- الثيم (ليلي / نهاري) ---------- */

function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem("neon_theme", theme); } catch (e) {}
    const btn = document.getElementById("themeBtn");
    if (btn) {
        const label = theme === "dark" ? "التبديل إلى الوضع النهاري" : "التبديل إلى الوضع الليلي";
        btn.textContent = theme === "dark" ? "☀️" : "🌙";
        btn.title = label;
        btn.setAttribute("aria-label", label);
    }
}

document.getElementById("themeBtn").addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    applyTheme(current === "dark" ? "light" : "dark");
});
applyTheme(document.documentElement.getAttribute("data-theme") || "dark");

/* ---------- أدوات مساعدة ---------- */

function guessType(item) {
    return item.media_type || (item.name && !item.title ? "tv" : "movie");
}

function normalize(item, forcedType) {
    item.media_type = forcedType || guessType(item);
    return item;
}

function keyOf(item) {
    return `${item.media_type}-${item.id}`;
}

function idLabel(item) {
    return item.media_type === "tv" ? "رقم المسلسل" : "رقم الفيلم";
}

// أسماء التصنيفات بالعربية حسب معرّفات TMDB (الأفلام والمسلسلات)
const GENRE_NAMES = {
    28: "أكشن", 12: "مغامرات", 16: "رسوم متحركة", 35: "كوميديا", 80: "جريمة", 99: "وثائقي",
    18: "دراما", 10751: "عائلي", 14: "فانتازيا", 36: "تاريخي", 27: "رعب", 10402: "موسيقى",
    9648: "غموض", 10749: "رومانسي", 878: "خيال علمي", 10770: "فيلم تلفزيوني", 53: "إثارة",
    10752: "حروب", 37: "غربي",
    10759: "أكشن ومغامرات", 10762: "أطفال", 10763: "أخبار", 10764: "واقعي",
    10765: "خيال علمي وفانتازيا", 10766: "دراما يومية", 10767: "حواري", 10768: "حروب وسياسة"
};

// نص النوع: "أكشن، خيال علمي" (أول تصنيفين). الأنيمي = رسوم متحركة + لغة يابانية
function genreText(item, max = 2) {
    const ids = item.genre_ids || (item.genres || []).map(g => g.id) || [];
    const names = [];
    ids.forEach(id => { if (GENRE_NAMES[id] && !names.includes(GENRE_NAMES[id])) names.push(GENRE_NAMES[id]); });
    if (item.original_language === "ja" && ids.includes(16)) {
        names.splice(names.indexOf("رسوم متحركة"), 1, "أنيمي");
    }
    return names.slice(0, max).join("، ");
}

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

function readFavorites() {
    const list = lsGet(pkey("favorites"), []);
    return Array.isArray(list) ? list.map(x => normalize(x)) : [];
}

function saveFavorites() {
    lsSet(pkey("favorites"), favorites);
}

/* ---------- تابع المشاهدة (آخر حلقة) ---------- */

function readProgress() {
    const o = lsGet(pkey("progress"), {});
    return o && typeof o === "object" && !Array.isArray(o) ? o : {};
}

// نحفظ الحقول اللازمة لرسم الكرت وفتح التفاصيل فقط
function slimItem(item) {
    return {
        id: item.id, media_type: item.media_type,
        title: item.title, name: item.name,
        poster_path: item.poster_path, backdrop_path: item.backdrop_path,
        vote_average: item.vote_average, popularity: item.popularity,
        genre_ids: item.genre_ids || (item.genres || []).map(g => g.id),
        original_language: item.original_language,
        release_date: item.release_date, first_air_date: item.first_air_date,
        overview: (item.overview || "").slice(0, 400)
    };
}

function saveProgress(item, season, episode) {
    if (!item || !item.id) return;
    progress[keyOf(item)] = {
        item: slimItem(item),
        season: season || null,
        episode: episode || null,
        ts: Date.now()
    };
    // نحتفظ بآخر 30 عملاً فقط
    const keys = Object.keys(progress).sort((a, b) => progress[b].ts - progress[a].ts);
    keys.slice(30).forEach(k => delete progress[k]);
    lsSet(pkey("progress"), progress);
    renderContinue();
}

function removeProgress(key) {
    delete progress[key];
    lsSet(pkey("progress"), progress);
    renderContinue();
}

function renderContinue() {
    const section = document.getElementById("continue-section");
    const list = document.getElementById("continueList");
    if (!section) return;
    const entries = Object.values(progress).sort((a, b) => b.ts - a.ts).slice(0, 20);
    if (!entries.length) {
        section.style.display = "none";
        list.innerHTML = "";
        return;
    }
    section.style.display = "block";
    list.innerHTML = entries.map(e => {
        const label = e.season ? `الموسم ${e.season} · الحلقة ${e.episode}` : "فُتح مؤخراً";
        const extra = `
            <div class="rate resume-line">▶ ${esc(label)}</div>
            <button type="button" class="cont-remove" data-remove="${esc(keyOf(e.item))}"
                    title="إزالة من تابع المشاهدة" aria-label="إزالة">✕</button>`;
        return card(e.item, extra);
    }).join("");
}

function isFav(item) {
    return favorites.some(x => keyOf(x) === keyOf(item));
}

/* ---------- المشغل: الصوت والترجمة ---------- */

// لغات الترجمة المتاحة للاختيار (رمز اللغة الذي يفهمه المشغل)
const SUB_LANGS = [
    { code: "ar", label: "العربية" },
    { code: "en", label: "English" },
    { code: "fr", label: "Français" },
    { code: "es", label: "Español" },
    { code: "tr", label: "Türkçe" },
    { code: "de", label: "Deutsch" }
];
let subLang = readSubLang();
let currentPlay = null; // آخر ما يعرضه المشغل: لإعادة تحميله عند تغيير الترجمة

// مصادر التشغيل القابلة للتبديل. صيغة 111Movies: /movie/{tmdbId} و /tv/{tmdbId}/{season}/{episode}
// (لا توثيق لمعاملات التشغيل عندهم، فلا نرسل أي معامل). الترجمة تُختار من داخل مشغلهم.
const SOURCES = {
    vidfast:   { label: "VidFast" },
    movies111: { label: "111Movies", base: "https://111movies.net" }
};
let playerSrc = readPlayerSrc();
let pendingStart = null; // موسم/حلقة قادمة من رابط مشاركة (تُستهلك مرة واحدة)

function readPlayerSrc() {
    const v = lsGet(pkey("player"), "vidfast");
    return SOURCES[v] ? v : "vidfast";
}

function readSubLang() {
    const v = lsGet(pkey("sub"), "ar");
    return SUB_LANGS.some(l => l.code === v) ? v : "ar";
}

// قائمة الترجمات المتاحة لكل عمل: https://vidfast.vc/wyzie?id={رقم TMDB}
// تُرجع مصفوفة {display, language, url}. نستخدمها لإظهار اللغات الموجودة فعلاً واختيار بديل تلقائي.
const SUB_API_URL = "https://vidfast.vc/wyzie";
const AR_NAMES = {
    ar: "العربية", en: "English", fr: "Français", es: "Español", tr: "Türkçe", de: "Deutsch",
    ro: "الرومانية", et: "الإستونية", pt: "البرتغالية", sq: "الألبانية", uk: "الأوكرانية", el: "اليونانية",
    id: "الإندونيسية", fa: "الفارسية", hr: "الكرواتية", vi: "الفيتنامية", cs: "التشيكية", bg: "البلغارية",
    mn: "المنغولية", pb: "البرتغالية (البرازيل)", sk: "السلوفاكية", ja: "اليابانية", ms: "الملايو",
    zh: "الصينية المبسطة", ko: "الكورية", pl: "البولندية", ea: "الإسبانية (أمريكا اللاتينية)",
    sp: "الإسبانية (أوروبا)", zt: "الصينية التقليدية", lv: "اللاتفية", it: "الإيطالية", ru: "الروسية",
    nl: "الهولندية", he: "العبرية", hi: "الهندية", th: "التايلاندية", sv: "السويدية", da: "الدنماركية",
    fi: "الفنلندية", no: "النرويجية", hu: "المجرية", sr: "الصربية", sl: "السلوفينية", lt: "الليتوانية"
};
const subCache = new Map();   // "type-id" -> {langs:{code:{display}}}
let subApiDown = false;       // يتحول true إن مُنع الوصول للخدمة (مثل CORS) فلا نكرر المحاولة
let lastSubInfo = null;       // آخر قائمة ترجمات للعمل المعروض
let lastPick = null;          // اللغة المرسلة للمشغل فعلياً
let playTok = 0;              // لإلغاء تحميل مشغل قديم عند تغيير الحلقة بسرعة

const subKey = (type, id) => `${type}-${id}`;
const subLabel = code => AR_NAMES[code] ||
    (lastSubInfo && lastSubInfo.langs[code] ? lastSubInfo.langs[code].display : code);

async function fetchSubs(type, id) {
    const key = subKey(type, id);
    if (subCache.has(key)) return subCache.get(key);
    if (subApiDown) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
        const res = await fetch(`${SUB_API_URL}?id=${encodeURIComponent(id)}`, { signal: ctrl.signal });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const arr = await res.json();
        if (!Array.isArray(arr)) throw new Error("bad response");
        const langs = {};
        arr.forEach(x => {
            if (x && x.language && !langs[x.language]) langs[x.language] = { display: x.display || x.language, url: typeof x.url === "string" ? x.url : "" };
        });
        const info = { langs };
        subCache.set(key, info);
        return info;
    } catch (e) {
        if (e.name !== "AbortError") subApiDown = true; // خطأ شبكة/CORS: لا فائدة من التكرار
        return null;
    } finally {
        clearTimeout(timer);
    }
}

// اللغة المطلوبة إن توفرت، وإلا الإنجليزية، وإلا أول لغة متاحة
function pickSub(info) {
    if (!info) return null;
    const codes = Object.keys(info.langs);
    if (!codes.length) return null;
    const code = codes.includes(subLang) ? subLang : (codes.includes("en") ? "en" : codes[0]);
    return { code, fellBack: code !== subLang, file: info.langs[code].url };
}

// مُعاملات المشغل الموثقة: autoPlay، sub (لغة الترجمة)، nextButton/autoNext للمسلسلات.
// لا نرسل muted، فيعمل الصوت طبيعياً.
function embedUrl(type, id, season, episode, pick) {
    if (playerSrc === "movies111") {
        const b = SOURCES.movies111.base;
        return type === "movie" ? `${b}/movie/${id}` : `${b}/tv/${id}/${season}/${episode}`;
    }
    const p = new URLSearchParams({ autoPlay: "true" });
    if (!pick || pick.code) p.set("sub", pick ? pick.code : subLang); // بدون sub إن لم توجد ترجمات
    if (type === "tv") {
        p.set("nextButton", "true");
        p.set("autoNext", "true");
    }
    return type === "movie"
        ? `${VIDFAST_BASE_URL}/movie/${id}?${p}`
        : `${VIDFAST_BASE_URL}/tv/${id}/${season}/${episode}?${p}`;
}

// يفحص الترجمات المتاحة (بحد أقصى 3 ثوانٍ انتظاراً) ثم يشغّل بأفضل لغة
async function setPlayer(type, id, season, episode) {
    currentPlay = { type, id, season, episode };
    const tok = ++playTok;
    if (playerSrc === "movies111") {
        lastSubInfo = null;
        lastPick = null;
        document.getElementById("modal-vidfast-player").src = embedUrl(type, id, season, episode);
        applySourceUI();
        updateSoloTitle();
        return;
    }
    let info = null;
    const key = subKey(type, id);
    if (subCache.has(key)) info = subCache.get(key);
    else if (!subApiDown) {
        info = await Promise.race([
            fetchSubs(type, id),
            new Promise(r => setTimeout(() => r(null), 3000))
        ]);
    }
    if (tok !== playTok) return; // اختار المستخدم حلقة أخرى أو أغلق النافذة
    let pick = pickSub(info);
    if (info && !pick) pick = { code: null, none: true }; // القائمة فارغة: لا توجد ترجمات لهذا العمل
    document.getElementById("modal-vidfast-player").src = embedUrl(type, id, season, episode, pick);
    updateSubStatus(info, pick);
    updateSoloTitle();
}

// يضبط الواجهة حسب المصدر: مع 111Movies يكبر المشغل وتختفي أدوات الترجمة الخاصة بنا
function applySourceUI() {
    const is111 = playerSrc === "movies111";
    const content = document.querySelector(".modal-content");
    if (content) content.classList.toggle("wide", is111);
    const box = document.getElementById("subBox");
    if (box) box.style.display = is111 ? "none" : "";
    const note = document.getElementById("sourceNote");
    if (note) note.style.display = is111 ? "" : "none";
    document.querySelectorAll("#sourceRow .sub-chip").forEach(b =>
        b.classList.toggle("active", b.dataset.src === playerSrc));
}

function switchSource(src) {
    if (!SOURCES[src] || src === playerSrc) return;
    playerSrc = src;
    lsSet(pkey("player"), playerSrc);
    applySourceUI();
    if (currentPlay) { // أعد تشغيل نفس الفيلم/الحلقة على المصدر الجديد
        const c = currentPlay;
        setPlayer(c.type, c.id, c.season, c.episode);
    }
}

/* ---------- مشاركة ---------- */

function showToast(msg) {
    let t = document.getElementById("toast");
    if (!t) {
        t = document.createElement("div");
        t.id = "toast";
        t.className = "toast";
        document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => t.classList.remove("show"), 2400);
}

// رابط يفتح نفس العمل (والموسم/الحلقة) مباشرة عند من يستلمه
function buildShareUrl() {
    const base = SHARE_BASE_URL || location.href.split(/[?#]/)[0];
    if (!activeItem) return base;
    const p = new URLSearchParams({ t: activeItem.media_type, id: activeItem.id });
    if (activeItem.media_type === "tv" && currentPlay && currentPlay.season) {
        p.set("s", currentPlay.season);
        p.set("e", currentPlay.episode);
    }
    if (playerSrc !== "vidfast") p.set("src", playerSrc); // نفس المصدر عند من يستلم الرابط
    p.set("play", "1"); // يفتح المشغل وحده بدل الموقع كاملاً
    return `${base}?${p}`;
}

function shareText() {
    if (!activeItem) return "CRYSTAL Ali";
    const title = activeItem.title || activeItem.name || "";
    const ep = activeItem.media_type === "tv" && currentPlay && currentPlay.season
        ? ` (الموسم ${currentPlay.season} · الحلقة ${currentPlay.episode})` : "";
    return `${title}${ep} — شاهد على CRYSTAL Ali`;
}

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch (e) {
        try { // بديل للمتصفحات التي تمنع الحافظة
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.cssText = "position:fixed;opacity:0;top:0;left:0";
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand("copy");
            ta.remove();
            return ok;
        } catch (e2) {
            return false;
        }
    }
}

// صورة الفيلم كملف جاهز للمشاركة (تُحمَّل مسبقاً حتى لا يضيع إذن الضغط)
const posterFiles = new Map();
function getPosterFile(item) {
    if (!item || !item.poster_path) return Promise.resolve(null);
    const key = keyOf(item);
    if (!posterFiles.has(key)) {
        posterFiles.set(key, fetch(IMAGE_BASE_URL + item.poster_path)
            .then(r => r.ok ? r.blob() : null)
            .then(b => b ? new File([b], `${key}.jpg`, { type: b.type || "image/jpeg" }) : null)
            .catch(() => null));
    }
    return posterFiles.get(key);
}

// مشاركة أصلية: الصورة في الأعلى ثم الاسم والرابط. إن لم تدعم الصور تُشارَك كنص ورابط
async function shareNative() {
    const url = buildShareUrl();
    const text = `${shareText()}\n${url}`;
    if (navigator.share) {
        try {
            const file = await getPosterFile(activeItem);
            if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: shareText(), text });
            } else {
                await navigator.share({ title: shareText(), text: shareText(), url });
            }
            return;
        } catch (e) {
            if (e.name === "AbortError") return; // أغلق المستخدم نافذة المشاركة
        }
    }
    showToast((await copyText(url)) ? "✓ تم نسخ الرابط" : "تعذر النسخ، انسخ الرابط يدوياً");
}

async function copyShareLink() {
    showToast((await copyText(buildShareUrl())) ? "✓ تم نسخ الرابط" : "تعذر النسخ، انسخ الرابط يدوياً");
}

// واتساب/تيليجرام: نضبط الرابط لحظة الضغط ليحمل العمل والحلقة الحاليين
function wireShareLinks() {
    const wa = document.getElementById("waBtn");
    const tg = document.getElementById("tgBtn");
    // على الجوال: نفتح قائمة المشاركة مع الصورة (الروابط وحدها لا تقبل صوراً)
    [wa, tg].forEach(a => a.addEventListener("click", async e => {
        if (!(navigator.canShare && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent))) return;
        e.preventDefault();
        shareNative();
    }));
    wa.addEventListener("click", () => {
        wa.href = `https://wa.me/?text=${encodeURIComponent(shareText() + "\n" + buildShareUrl())}`;
    });
    tg.addEventListener("click", () => {
        tg.href = `https://t.me/share/url?url=${encodeURIComponent(buildShareUrl())}&text=${encodeURIComponent(shareText())}`;
    });
    document.getElementById("shareBtn").addEventListener("click", shareNative);
    document.getElementById("copyBtn").addEventListener("click", copyShareLink);
    document.getElementById("sourceRow").addEventListener("click", e => {
        const b = e.target.closest("[data-src]");
        if (b) switchSource(b.dataset.src);
    });
}

// فتح عمل مباشرة من رابط مشاركة: ?t=movie|tv&id=123[&s=1&e=3][&src=movies111][&play=1]
// مع play=1 تظهر صفحة المشغل وحده (وضع مستقل) دون باقي الموقع.
const isSolo = () => document.documentElement.classList.contains("solo");

function updateSoloTitle() {
    if (!isSolo() || !activeItem) return;
    const t = activeItem.title || activeItem.name || "";
    const ep = activeItem.media_type === "tv" && currentPlay && currentPlay.season
        ? ` · الموسم ${currentPlay.season} الحلقة ${currentPlay.episode}` : "";
    document.getElementById("soloTitle").textContent = t + ep;
    document.title = `${t}${ep} | CRYSTAL Ali`;
}

async function openFromLink() {
    const q = new URLSearchParams(location.search);
    const t = q.get("t"), id = q.get("id");
    document.getElementById("soloHome").href = location.href.split(/[?#]/)[0];
    if (!/^(movie|tv)$/.test(t || "") || !/^\d+$/.test(id || "")) {
        document.documentElement.classList.remove("solo");
        return;
    }
    if (q.get("play") === "1") document.documentElement.classList.add("solo");
    const data = await api(`${BASE}/${t}/${id}?api_key=${TMDB_API_KEY}&language=ar-SA`);
    if (!data.id) {
        document.documentElement.classList.remove("solo"); // فشل التحميل: ارجع للموقع العادي
        return;
    }
    data.media_type = t;
    const src = q.get("src");
    if (SOURCES[src]) { // مصدر المرسِل (لهذه الزيارة فقط، دون تغيير تفضيل المستلم)
        playerSrc = src;
        applySourceUI();
    }
    const s = parseInt(q.get("s"), 10), e = parseInt(q.get("e"), 10);
    if (t === "tv" && s > 0 && e > 0) pendingStart = { season: s, episode: e };
    details(data);
}

function updateSubStatus(info, pick) {
    lastSubInfo = info;
    lastPick = pick;
    const el = document.getElementById("subStatus");
    if (el) {
        el.className = "sub-status";
        let html = "";
        if (pick && pick.none) {
            el.classList.add("warn");
            html = "⚠️ لا توجد ترجمات متاحة لهذا العمل في هذا السيرفر.";
        } else if (pick && pick.fellBack) {
            el.classList.add("warn");
            html = `⚠️ ترجمة ${esc(subLabel(subLang))} غير متوفرة لهذا العمل، تم اختيار ${esc(subLabel(pick.code))} تلقائياً.`;
        } else if (pick) {
            el.classList.add("ok");
            html = `✓ ترجمة ${esc(subLabel(pick.code))} متوفرة (${Object.keys(info.langs).length} لغات متاحة لهذا العمل).`;
        } else if (subApiDown) {
            html = "تعذر فحص توفر الترجمات، يعمل المشغل بإعداداته الافتراضية.";
        }
        // رابط ملف الترجمة المختارة نفسه (للتحميل أو لإضافته يدوياً في المشغل)
        if (pick && pick.file && pick.file.startsWith("https://vidfast.vc/wyzie/")) {
            html += ` <a class="sub-file" href="${esc(pick.file)}" target="_blank" rel="noopener noreferrer">⬇ ملف الترجمة</a>`;
        }
        el.innerHTML = html;
    }
    renderSubChips();
}

// عند توفر القائمة نعرض اللغات الموجودة فعلاً (العربية ثم الإنجليزية أولاً)، وإلا اللغات الستة الافتراضية
function renderSubChips() {
    const row = document.getElementById("subRow");
    if (!row) return;
    let list = SUB_LANGS;
    if (lastSubInfo && !Object.keys(lastSubInfo.langs).length) list = [];
    else if (lastSubInfo) {
        const codes = Object.keys(lastSubInfo.langs);
        const first = ["ar", "en"].filter(c => codes.includes(c));
        list = first.concat(codes.filter(c => !first.includes(c))).map(c => ({ code: c, label: subLabel(c) }));
    }
    const active = lastPick ? lastPick.code : subLang;
    row.innerHTML = list.map(l =>
        `<button type="button" class="sub-chip ${l.code === active ? "active" : ""}" data-sub="${esc(l.code)}">${esc(l.label)}</button>`
    ).join("");
}

function changeSubLang(code) {
    subLang = code;
    lsSet(pkey("sub"), subLang);
    if (currentPlay) { // أعد تحميل نفس الفيلم/الحلقة بالترجمة الجديدة
        const c = currentPlay;
        setPlayer(c.type, c.id, c.season, c.episode);
    } else {
        renderSubChips();
    }
}

/* ---------- جلب البيانات ---------- */

async function api(url, containerId) {
    const container = containerId ? document.getElementById(containerId) : null;
    if (container) showSkeletons(container, 6);

    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
        const data = await res.json();
        if (!data.results) data.results = [];
        if (!data.episodes) data.episodes = [];
        return data;
    } catch (e) {
        console.error("خطأ في جلب البيانات:", e.message);
        if (container) container.innerHTML = "<p class='error-msg'>عذراً، فشل تحميل البيانات. تحقق من الاتصال.</p>";
        return { results: [], episodes: [] };
    }
}

function showSkeletons(container, count) {
    let html = "";
    for (let i = 0; i < count; i++) {
        html += `
            <div class="skeleton-card">
                <div class="skeleton-img mb-10"></div>
                <div class="skeleton-text"></div>
                <div class="skeleton-text short"></div>
            </div>`;
    }
    container.innerHTML = html;
}

/* ---------- الكروت والعرض ---------- */

function card(item, extra = "") {
    const key = keyOf(item);
    itemsByKey.set(key, item);
    const title = esc(item.title || item.name);
    const poster = item.poster_path ? IMAGE_BASE_URL + item.poster_path : PLACEHOLDER;

    const year = (dateOf(item) || "").slice(0, 4);
    const isTv = item.media_type === "tv";
    return `
    <div class="card" data-key="${key}">
        <div class="poster">
            <img src="${poster}" alt="${title}" loading="lazy"
                 onerror="this.onerror=null;this.src='${PLACEHOLDER}'">
            <span class="rank-badge"></span>
            <span class="hd-badge">HD</span>
            <span class="play-badge" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></span>
            <button class="fav-card-icon ${isFav(item) ? "active" : ""}" data-fav="${key}" aria-label="المفضلة">${HEART_SVG}</button>
        </div>
        <div class="info">
            <h3 title="${title}">${title}</h3>
            <div class="meta-line">
                ${year ? `<span class="yr">${year}</span>` : ""}
                <span class="type-badge ${isTv ? "tv" : "mv"}">${isTv ? "TV" : "Movie"}</span>
                <span class="rt">⭐ ${item.vote_average ? item.vote_average.toFixed(1) : "-"}</span>
            </div>
            <div class="rate">${genreText(item) ? esc(genreText(item)) : ""}</div>
            <div class="rate id-line">${idLabel(item)}: <span dir="ltr">${esc(item.id)}</span></div>
            ${extra}
        </div>
    </div>`;
}

function renderGrid(containerId, items, forcedType, append = false) {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (!append && !items.length && el.querySelector(".error-msg")) return; // اترك رسالة الخطأ
    if (!append) el.innerHTML = "";

    const html = items
        .filter(i => i.poster_path)
        .map(i => card(normalize(i, forcedType)))
        .join("");
    el.insertAdjacentHTML("beforeend", html);
}

function setHero(hero) {
    if (!hero) return;
    normalize(hero);
    const el = document.getElementById("hero");
    if (hero.backdrop_path) {
        el.style.backgroundImage = `url(${BACKDROP_BASE_URL}${hero.backdrop_path})`;
    }
    document.getElementById("heroTitle").innerText = hero.title || hero.name;
    document.getElementById("heroMeta").innerHTML = `
        <span class="chip gold">⭐ ${hero.vote_average ? hero.vote_average.toFixed(1) : "-"}</span>
        <span class="chip id">${idLabel(hero)}: ${esc(hero.id)}</span>
        <span class="chip">${hero.media_type === "tv" ? "مسلسل" : "فيلم"}${genreText(hero, 3) ? " · " + esc(genreText(hero, 3)) : ""}</span>`;
    fetchPlatforms(hero).then(info => {
        if (info && document.getElementById("heroTitle").innerText === (hero.title || hero.name)) {
            document.getElementById("heroMeta").insertAdjacentHTML("beforeend", platformChips(info, hero.media_type));
        }
    });
    const overview = hero.overview || "";
    document.getElementById("heroText").innerText =
        overview.length > 220 ? overview.substring(0, 220) + "..." : overview;
    el.onclick = () => details(hero);
}

/* ---------- الفلاتر ---------- */

function filterMediaType(type, button) {
    document.querySelectorAll(".filter-btn").forEach(btn => btn.classList.remove("active"));
    button.classList.add("active");

    disc.type = type;
    if (discoverActive()) syncDiscoverView(); // أعد جلب نتائج الفلترة للنوع الجديد

    document.querySelectorAll(".layout-group").forEach(sec => {
        const t = sec.getAttribute("data-type");
        sec.style.display = (type === "all" || t === type || t === "all" && type === "all") ? "" : "none";
    });
}

/* ---------- المفضلة ---------- */

function loadFavorites() {
    const list = document.getElementById("favoritesList");
    const section = document.getElementById("favorites-section");
    if (!list) return;

    if (favorites.length === 0) {
        section.style.display = "none";
        list.innerHTML = "";
        return;
    }
    section.style.display = "block";
    list.innerHTML = favorites.map(i => card(i)).join("");
}

function syncFavIcons() {
    document.querySelectorAll(".fav-card-icon").forEach(btn => {
        const item = itemsByKey.get(btn.dataset.fav);
        btn.classList.toggle("active", !!item && isFav(item));
    });
}

function toggleFavorite(item) {
    if (!item) return;
    const index = favorites.findIndex(x => keyOf(x) === keyOf(item));
    if (index === -1) favorites.push(item);
    else favorites.splice(index, 1);

    saveFavorites();
    loadFavorites();
    syncFavIcons();
    updateFavButtons();
}

function updateFavButtons() {
    const btn = document.getElementById("modal-fav-btn");
    if (!btn || !activeItem) return;
    const fav = isFav(activeItem);
    btn.classList.toggle("is-fav", fav);
    btn.innerHTML = HEART_SVG + (fav ? "احذف من المفضلة" : "أضف للمفضلة");
}

document.getElementById("modal-fav-btn").onclick = () => toggleFavorite(activeItem);

/* ---------- تحميل الأقسام ---------- */

// لكل قسم: مساره، ونوعه (null = يأتي من البيانات نفسها)، وحالة التحميل
const SECTIONS = {
    trending:  { path: "/trending/all/week", type: null },
    movieList: { path: "/movie/now_playing", type: "movie" },
    tvList:    { path: "/tv/popular",        type: "tv" },
    topList:   { path: "/movie/top_rated",   type: "movie" }
};
const MAX_PAGES = 500; // سقف TMDB للصفحات

const fmtNum = n => Number(n).toLocaleString("en-US");

// إضافة عداد وزر "عرض المزيد" أسفل كل قسم
Object.entries(SECTIONS).forEach(([id, s]) => {
    Object.assign(s, { page: 0, shown: 0, total: 0, totalPages: 0, seen: new Set(), loading: false, error: false });
    document.getElementById(id).insertAdjacentHTML("afterend", `
        <div class="load-more-wrap">
            <div class="more-status" id="status-${id}"></div>
            <button type="button" class="load-more-btn" id="more-${id}" disabled>جاري التحميل...</button>
        </div>`);
    document.getElementById(`more-${id}`).addEventListener("click", () => loadSection(id));
});

function updateMoreUI(id) {
    const s = SECTIONS[id];
    const status = document.getElementById(`status-${id}`);
    const btn = document.getElementById(`more-${id}`);
    const lastPage = Math.min(s.totalPages, MAX_PAGES);
    const hasMore = s.page < lastPage;
    const total = Math.min(s.total, MAX_PAGES * 20);

    if (s.error) {
        status.textContent = "تعذر التحميل، حاول مرة أخرى.";
    } else if (s.page > 0) {
        status.textContent = `تم عرض ${fmtNum(s.shown)} من ${fmtNum(total)} · الصفحة ${s.page} من ${fmtNum(lastPage)}`;
    } else {
        status.textContent = "";
    }

    if (s.loading) {
        btn.textContent = "جاري التحميل...";
        btn.disabled = true;
    } else if (s.error || s.page === 0) {
        btn.textContent = s.error ? "إعادة المحاولة" : "عرض المزيد";
        btn.disabled = false;
    } else {
        btn.textContent = hasMore ? "عرض المزيد" : "لا يوجد المزيد";
        btn.disabled = !hasMore;
    }
}

// يجلب الصفحة التالية من القسم ويضيفها أسفل ما هو معروض
async function loadSection(id) {
    const s = SECTIONS[id];
    if (s.loading) return;
    s.loading = true;
    s.error = false;
    updateMoreUI(id);

    const next = s.page + 1;
    const data = await api(
        `${BASE}${s.path}?api_key=${TMDB_API_KEY}&language=ar-SA&page=${next}`,
        next === 1 ? id : null
    );
    s.loading = false;

    if (data.total_pages === undefined) { // فشل الطلب
        s.error = true;
        updateMoreUI(id);
        return;
    }

    s.page = next;
    s.totalPages = data.total_pages;
    s.total = data.total_results || 0;

    const fresh = data.results.filter(i => {
        const t = s.type || i.media_type;
        if ((t !== "movie" && t !== "tv") || !i.poster_path) return false;
        const k = `${t}-${i.id}`;
        if (s.seen.has(k)) return false; // تجنب التكرار بين الصفحات
        s.seen.add(k);
        return true;
    });

    renderGrid(id, fresh, s.type, next > 1);
    s.shown += fresh.length;
    if (id === "trending" && next === 1) setHero(fresh.find(i => i.backdrop_path));
    updateMoreUI(id);
}

/* ---------- التصنيف والفرز حسب السنة ---------- */

// معرّفات التصنيفات في TMDB تختلف بين الأفلام والمسلسلات. null = غير متوفر لهذا النوع
const GENRES = [
    { key: "all",         label: "الكل" },
    { key: "anime",       label: "أنيمي 🎌",         movie: 16,    tv: 16,    lang: "ja" },
    { key: "action",      label: "أكشن 💥",          movie: 28,    tv: 10759 },
    { key: "adventure",   label: "مغامرات 🧭",       movie: 12,    tv: 10759 },
    { key: "scifi",       label: "خيال علمي 🚀",     movie: 878,   tv: 10765 },
    { key: "fantasy",     label: "فانتازيا 🧙",      movie: 14,    tv: 10765 },
    { key: "comedy",      label: "كوميديا 😂",       movie: 35,    tv: 35 },
    { key: "drama",       label: "دراما 🎭",         movie: 18,    tv: 18 },
    { key: "horror",      label: "رعب 👻",           movie: 27,    tv: null },
    { key: "thriller",    label: "إثارة 😱",         movie: 53,    tv: null },
    { key: "crime",       label: "جريمة 🕵️",        movie: 80,    tv: 80 },
    { key: "mystery",     label: "غموض 🔍",          movie: 9648,  tv: 9648 },
    { key: "romance",     label: "رومانسي 💕",       movie: 10749, tv: null },
    { key: "animation",   label: "رسوم متحركة 🎨",   movie: 16,    tv: 16 },
    { key: "family",      label: "عائلي 👨‍👩‍👧",       movie: 10751, tv: 10751 },
    { key: "documentary", label: "وثائقي 🎥",        movie: 99,    tv: 99 },
    { key: "war",         label: "حروب ⚔️",          movie: 10752, tv: 10768 },
    { key: "history",     label: "تاريخي 📜",        movie: 36,    tv: null }
];
const SORT_LABELS = { pop: "الأكثر شعبية", year_desc: "الأحدث سنة", year_asc: "الأقدم سنة", rating: "الأعلى تقييماً" };
const dateOf = i => i.release_date || i.first_air_date || "";
const SORTERS = {
    pop:       (a, b) => (b.popularity || 0) - (a.popularity || 0),
    year_desc: (a, b) => dateOf(b).localeCompare(dateOf(a)),
    year_asc:  (a, b) => dateOf(a).localeCompare(dateOf(b)),
    rating:    (a, b) => (b.vote_average || 0) - (a.vote_average || 0)
};

const disc = {
    genre: "all", sort: "pop", year: "", type: "all",
    page: 0, totalPages: 0, total: 0, shown: 0,
    seen: new Set(), tp: {}, totals: {}, note: "",
    loading: false, error: false, empty: false, token: 0
};

function discoverActive() {
    return disc.genre !== "all" || disc.sort !== "pop" || disc.year !== "";
}

function discoverUrl(type, page) {
    const g = GENRES.find(x => x.key === disc.genre);
    const p = new URLSearchParams({
        api_key: TMDB_API_KEY, language: "ar-SA", page: String(page), include_adult: "false"
    });
    if (g[type]) p.set("with_genres", g[type]);
    if (g.lang) p.set("with_original_language", g.lang);

    const dateField = type === "movie" ? "primary_release_date" : "first_air_date";
    const today = new Date().toISOString().slice(0, 10);
    if (disc.sort === "year_desc") {
        p.set("sort_by", `${dateField}.desc`);
        p.set(`${dateField}.lte`, today);      // لا نعرض أعمالاً لم تصدر بعد
        p.set("vote_count.gte", "10");         // تجنب الأعمال المجهولة
    } else if (disc.sort === "year_asc") {
        p.set("sort_by", `${dateField}.asc`);
        p.set("vote_count.gte", "50");
    } else if (disc.sort === "rating") {
        p.set("sort_by", "vote_average.desc");
        p.set("vote_count.gte", type === "movie" ? "300" : "200"); // تقييم موثوق
    } else {
        p.set("sort_by", "popularity.desc");
    }
    if (disc.year) p.set(type === "movie" ? "primary_release_year" : "first_air_date_year", disc.year);
    return `${BASE}/discover/${type}?${p}`;
}

function discoverTitle() {
    const g = GENRES.find(x => x.key === disc.genre);
    const parts = [];
    if (disc.genre !== "all") parts.push(g.label);
    parts.push(SORT_LABELS[disc.sort]);
    if (disc.year) parts.push(disc.year);
    parts.push(disc.type === "movie" ? "أفلام" : disc.type === "tv" ? "مسلسلات" : "أفلام ومسلسلات");
    return "🔎 " + parts.join(" · ");
}

function updateDiscoverUI() {
    const status = document.getElementById("discoverStatus");
    const btn = document.getElementById("discoverMore");
    const hasMore = disc.page < disc.totalPages;

    if (disc.error) {
        status.textContent = "تعذر التحميل، حاول مرة أخرى.";
    } else if (disc.page > 0) {
        status.textContent = `تم عرض ${fmtNum(disc.shown)} من ${fmtNum(disc.total)} · الصفحة ${disc.page} من ${fmtNum(disc.totalPages)} ${disc.note}`.trim();
    } else {
        status.textContent = disc.note;
    }

    if (disc.loading) {
        btn.textContent = "جاري التحميل...";
        btn.disabled = true;
    } else if (disc.error) {
        btn.textContent = "إعادة المحاولة";
        btn.disabled = false;
    } else if (disc.empty || disc.page === 0) {
        btn.textContent = "عرض المزيد";
        btn.disabled = true;
    } else {
        btn.textContent = hasMore ? "عرض المزيد" : "لا يوجد المزيد";
        btn.disabled = !hasMore;
    }
}

async function loadDiscover(reset = false) {
    if (reset) {
        disc.token++; // يُلغي أي طلبات قديمة ما زالت معلّقة
        Object.assign(disc, {
            page: 0, totalPages: 0, total: 0, shown: 0, seen: new Set(),
            tp: {}, totals: {}, note: "", loading: false, error: false, empty: false
        });
    } else if (disc.loading) {
        return;
    }

    const token = disc.token;
    const g = GENRES.find(x => x.key === disc.genre);
    const wanted = disc.type === "all" ? ["movie", "tv"] : [disc.type];
    const usable = wanted.filter(t => g[t] !== null);
    const grid = document.getElementById("discover");
    const next = disc.page + 1;

    if (!usable.length) {
        disc.empty = true;
        grid.innerHTML = "<p class='error-msg'>هذا التصنيف غير متوفر للمسلسلات. جرّب الأفلام أو تصنيفاً آخر.</p>";
        updateDiscoverUI();
        return;
    }
    if (usable.length < wanted.length) {
        disc.note = "(هذا التصنيف متوفر للأفلام فقط)";
    }

    // لا نطلب صفحة تتجاوز عدد صفحات النوع (قد يختلف العدد بين الأفلام والمسلسلات)
    const toFetch = usable.filter(t => next === 1 || next <= (disc.tp[t] || 0));
    disc.loading = true;
    updateDiscoverUI();
    if (next === 1) showSkeletons(grid, 6);

    const responses = await Promise.all(toFetch.map(t => api(discoverUrl(t, next))));
    if (token !== disc.token) return; // تغيّر الاختيار أثناء التحميل
    disc.loading = false;

    const ok = responses
        .map((r, i) => ({ t: toFetch[i], r }))
        .filter(x => x.r.total_pages !== undefined);

    if (!ok.length) { // فشلت كل الطلبات
        disc.error = true;
        if (next === 1) grid.innerHTML = "<p class='error-msg'>عذراً، فشل تحميل البيانات. تحقق من الاتصال.</p>";
        updateDiscoverUI();
        return;
    }

    ok.forEach(({ t, r }) => {
        disc.tp[t] = Math.min(r.total_pages, MAX_PAGES);
        disc.totals[t] = Math.min(r.total_results || 0, MAX_PAGES * 20);
    });
    disc.page = next;
    disc.totalPages = Math.max(0, ...usable.map(t => disc.tp[t] || 0));
    disc.total = usable.reduce((n, t) => n + (disc.totals[t] || 0), 0);

    let items = ok.flatMap(({ t, r }) => r.results.map(i => normalize(i, t)))
        .filter(i => {
            if (!i.poster_path) return false;
            const k = keyOf(i);
            if (disc.seen.has(k)) return false;
            disc.seen.add(k);
            return true;
        });
    if (ok.length > 1) items.sort(SORTERS[disc.sort]); // دمج الأفلام والمسلسلات داخل الدفعة

    if (next === 1 && !items.length) {
        grid.innerHTML = "<p class='error-msg'>لا توجد نتائج لهذا الاختيار.</p>";
        disc.empty = true;
    } else {
        renderGrid("discover", items, null, next > 1);
        disc.shown += items.length;
    }
    updateDiscoverUI();
}

// يظهر قسم النتائج عند تفعيل أي فلتر/فرز، ويعود للأقسام الافتراضية عند إعادة الضبط
function syncDiscoverView() {
    const on = discoverActive();
    document.querySelector("main").classList.toggle("discover-on", on);
    document.getElementById("discover-section").style.display = on ? "block" : "none";
    document.getElementById("resetFilters").style.display = on ? "" : "none";
    if (on) {
        document.getElementById("discoverTitle").textContent = discoverTitle();
        loadDiscover(true);
    } else {
        disc.token++; // أوقف أي طلب معلّق
    }
}

// بناء أزرار التصنيفات وقائمة السنين
const genreRow = document.getElementById("genreRow");
genreRow.innerHTML = GENRES.map(g =>
    `<button type="button" class="genre-chip${g.key === "all" ? " active" : ""}" data-genre="${g.key}">${g.label}</button>`
).join("");
genreRow.addEventListener("click", e => {
    const b = e.target.closest(".genre-chip");
    if (!b) return;
    disc.genre = b.dataset.genre;
    genreRow.querySelectorAll(".genre-chip").forEach(c => c.classList.toggle("active", c === b));
    syncDiscoverView();
});

const yearSelect = document.getElementById("yearSelect");
const sortSelect = document.getElementById("sortSelect");
const thisYear = new Date().getFullYear();
yearSelect.innerHTML = '<option value="">كل السنين</option>' +
    Array.from({ length: thisYear - 1939 }, (_, i) => `<option value="${thisYear - i}">${thisYear - i}</option>`).join("");

sortSelect.addEventListener("change", () => { disc.sort = sortSelect.value; syncDiscoverView(); });
yearSelect.addEventListener("change", () => { disc.year = yearSelect.value; syncDiscoverView(); });
document.getElementById("discoverMore").addEventListener("click", () => loadDiscover(false));
document.getElementById("resetFilters").addEventListener("click", () => {
    disc.genre = "all"; disc.sort = "pop"; disc.year = "";
    sortSelect.value = "pop";
    yearSelect.value = "";
    genreRow.querySelectorAll(".genre-chip").forEach(c => c.classList.toggle("active", c.dataset.genre === "all"));
    syncDiscoverView();
});

/* ---------- البحث ---------- */

async function searchMovies() {
    const value = document.getElementById("search").value.trim();
    if (!value) return;

    const section = document.getElementById("results-section");
    section.style.display = "block";

    const data = await api(
        `${BASE}/search/multi?api_key=${TMDB_API_KEY}&language=ar-SA&query=${encodeURIComponent(value)}`,
        "results"
    );
    const list = data.results.filter(i => i.media_type === "movie" || i.media_type === "tv");
    const el = document.getElementById("results");

    if (list.length === 0) {
        if (!el.querySelector(".error-msg")) {
            el.innerHTML = "<p class='error-msg'>لم يتم العثور على نتائج. تأكد من صحة الاسم.</p>";
        }
    } else {
        renderGrid("results", list);
    }
    section.scrollIntoView({ behavior: "smooth" });
}

/* ---------- المنصة (Netflix / Disney+ / Prime ...) ---------- */

// الدول المفضلة لعرض أماكن المشاهدة (بالترتيب). عدّلها حسب جمهورك
const WATCH_REGIONS = ["SA", "US"];
// أسماء شركات الإنتاج التي تدل على منصة (للأفلام، لأن TMDB لا يحدد منصة أصلية للفيلم)
const PLATFORM_HINT = /netflix|amazon|prime|disney|apple|hbo|\bmax\b|hulu|paramount|peacock|shahid|mbc|starz|showtime/i;
const platformCache = new Map();

async function fetchPlatforms(item) {
    const key = keyOf(item);
    if (platformCache.has(key)) return platformCache.get(key);

    const data = await api(
        `${BASE}/${item.media_type}/${item.id}?api_key=${TMDB_API_KEY}&language=ar-SA&append_to_response=watch/providers`
    );
    if (!data.id) return null; // فشل الطلب: لا نخزّنه

    const info = { original: [], providers: [], offerType: "", region: "", originalObj: [], providerObjs: [] };
    info.originalObj = (item.media_type === "tv"
        ? (data.networks || [])
        : (data.production_companies || []).filter(c => PLATFORM_HINT.test(c.name)))
        .map(n => ({ name: n.name, logo: n.logo_path || "" }));
    info.original = info.originalObj.map(n => n.name);

    const results = (data["watch/providers"] && data["watch/providers"].results) || {};
    for (const region of WATCH_REGIONS) {
        const p = results[region];
        if (!p) continue;
        const pick = p.flatrate && p.flatrate.length ? ["stream", p.flatrate]
                   : p.rent && p.rent.length ? ["rent", p.rent]
                   : p.buy && p.buy.length ? ["buy", p.buy] : null;
        if (pick) {
            info.region = region;
            info.offerType = pick[0];
            info.providers = pick[1].map(x => x.provider_name);
            info.providerObjs = pick[1].map(x => ({ name: x.provider_name, logo: x.logo_path || "" }));
            break;
        }
    }
    platformCache.set(key, info);
    return info;
}

const LOGO_BASE = "https://image.tmdb.org/t/p/w92";
function platformChips(info, type) {
    if (!info) return "";
    let html = "";
    // مصدر العمل: اسم واحد فقط (شعار + اسم)
    const o = info.originalObj && info.originalObj[0];
    if (o) {
        html += `<span class="chip plat src-chip" title="${esc(o.name)}">${o.logo
            ? `<img src="${LOGO_BASE}${o.logo}" alt="" loading="lazy" onerror="this.remove()">` : ""}<b>${esc(o.name)}</b></span>`;
    }
    // أماكن المشاهدة: شعارات صغيرة فقط
    if (info.providerObjs && info.providerObjs.length) {
        const t = { stream: "بث", rent: "إيجار", buy: "شراء" }[info.offerType] || "";
        html += `<span class="prov-row">${info.providerObjs.slice(0, 5).map(p => p.logo
            ? `<img class="prov-logo" src="${LOGO_BASE}${p.logo}" alt="${esc(p.name)}" title="${esc(p.name)}${t ? " · " + t : ""}" loading="lazy">`
            : `<span class="chip plat">${esc(p.name)}</span>`).join("")}</span>`;
    }
    return html;
}

/* ---------- طاقم التمثيل ---------- */

const PROFILE_BASE_URL = "https://image.tmdb.org/t/p/w185";
const castCache = new Map();

async function fetchCast(item) {
    const key = keyOf(item);
    if (castCache.has(key)) return castCache.get(key);
    const data = await api(`${BASE}/${item.media_type}/${item.id}/credits?api_key=${TMDB_API_KEY}&language=ar-SA`);
    if (!data.id) return null; // فشل الطلب: لا نخزّنه
    const cast = (data.cast || []).slice(0, 15);
    castCache.set(key, cast);
    return cast;
}

function renderCast(cast) {
    if (!cast) return "<p class='grid-note'>تعذر تحميل طاقم التمثيل.</p>";
    if (!cast.length) return "<p class='grid-note'>لا تتوفر معلومات عن الممثلين.</p>";
    return cast.map(a => {
        const name = esc(a.name);
        const photo = a.profile_path
            ? `<img src="${PROFILE_BASE_URL}${a.profile_path}" alt="${name}" loading="lazy"
                    onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'cast-ph',textContent:'👤'}))">`
            : `<div class="cast-ph">👤</div>`;
        return `
        <div class="cast-card" role="button" tabindex="0" data-person="${esc(a.id)}"
             data-name="${name}" data-photo="${esc(a.profile_path || "")}"
             title="${name}${a.character ? " — " + esc(a.character) : ""} (اضغط لعرض أعماله)">
            ${photo}
            <div class="cast-name">${name}</div>
            ${a.character ? `<div class="cast-role">${esc(a.character)}</div>` : ""}
        </div>`;
    }).join("");
}

/* ---------- أعمال مشابهة ---------- */

const similarCache = new Map();

// نبدأ بالتوصيات (الأقرب لذوق المشاهد) ثم نكمل بالمشابهة، دون تكرار ودون العمل نفسه
async function fetchSimilar(item) {
    const key = keyOf(item);
    if (similarCache.has(key)) return similarCache.get(key);

    const urls = ["recommendations", "similar"].map(kind =>
        `${BASE}/${item.media_type}/${item.id}/${kind}?api_key=${TMDB_API_KEY}&language=ar-SA&page=1`);
    const [rec, sim] = await Promise.all(urls.map(u => api(u)));
    if (rec.page === undefined && sim.page === undefined) return null; // فشل الطلبان: لا نخزّنه

    const seen = new Set([key]);
    const list = [...rec.results, ...sim.results]
        .map(i => normalize(i, item.media_type))
        .filter(i => {
            if (!i.poster_path) return false;
            const k = keyOf(i);
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        })
        .slice(0, 20);
    similarCache.set(key, list);
    return list;
}

let simFilter = "all"; // المنصة المختارة في فلتر الأعمال المشابهة

function renderSimilar(item, list) {
    const wrap = document.getElementById("similar-wrap");
    const row = document.getElementById("similarList");
    document.getElementById("similarTitle").textContent =
        item.media_type === "tv" ? "مسلسلات مشابهة 📺" : "أفلام مشابهة 🎞️";
    simFilter = "all";
    document.getElementById("similarFilter").innerHTML = "";
    if (!list || !list.length) {
        wrap.style.display = "none";
        row.innerHTML = "";
        return;
    }
    wrap.style.display = "block";
    row.innerHTML = list.map(i =>
        card(i, `<div class="rate plat-line" data-plat-for="${esc(keyOf(i))}">📡 جاري التحديد...</div>`)
    ).join("");
    row.scrollLeft = 0;
}

function applySimilarFilter() {
    document.querySelectorAll("#similarList .card").forEach(c => {
        const names = (c.dataset.plats || "").split("|").filter(Boolean);
        c.style.display = simFilter === "all" || names.includes(simFilter) ? "" : "none";
    });
    document.querySelectorAll("#similarFilter .sub-chip").forEach(b =>
        b.classList.toggle("active", b.dataset.plat === simFilter));
}

function renderSimilarFilter(counts) {
    const box = document.getElementById("similarFilter");
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    box.innerHTML = top.length
        ? [`<button type="button" class="sub-chip" data-plat="all">الكل</button>`]
            .concat(top.map(([n, c]) => `<button type="button" class="sub-chip" data-plat="${esc(n)}">${esc(n)} (${c})</button>`))
            .join("")
        : "";
    applySimilarFilter();
}

// يجلب منصة كل عمل مشابه في الخلفية (4 طلبات متوازية) ويكتبها على الكرت ويبني أزرار الفلترة
async function enrichSimilar(list, token) {
    const queue = [...list];
    const counts = new Map();
    const worker = async () => {
        while (queue.length) {
            const i = queue.shift();
            const info = await fetchPlatforms(i);
            if (token !== detailsToken) return;
            const names = info ? (info.providers.length ? info.providers : info.original) : [];
            const el = document.querySelector(`#similarList [data-plat-for="${CSS.escape(keyOf(i))}"]`);
            if (el) {
                el.textContent = names.length ? `📡 ${names.slice(0, 2).join("، ")}` : "📡 المنصة غير معروفة";
                const c = el.closest(".card");
                if (c) c.dataset.plats = names.join("|");
            }
            names.forEach(n => counts.set(n, (counts.get(n) || 0) + 1));
            renderSimilarFilter(counts);
        }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
}

document.getElementById("similarFilter").addEventListener("click", e => {
    const b = e.target.closest("[data-plat]");
    if (!b) return;
    simFilter = b.dataset.plat;
    applySimilarFilter();
});

/* ---------- أعمال الممثل ---------- */

const ACTOR_PAGE_SIZE = 20;
const actor = { items: [], shown: 0, token: 0 };

function updateActorUI() {
    const btn = document.getElementById("actorMore");
    const left = actor.items.length - actor.shown;
    document.getElementById("actorSub").textContent = actor.items.length
        ? `تم عرض ${fmtNum(actor.shown)} من ${fmtNum(actor.items.length)} عملاً` : "";
    btn.style.display = left > 0 ? "" : "none";
    btn.textContent = `عرض المزيد (${Math.min(left, ACTOR_PAGE_SIZE)})`;
}

function showMoreActorWorks() {
    const next = actor.items.slice(actor.shown, actor.shown + ACTOR_PAGE_SIZE);
    renderGrid("actorGrid", next, null, actor.shown > 0);
    actor.shown += next.length;
    updateActorUI();
}

async function openActor(id, name, photo) {
    const token = ++actor.token;
    closeModal();

    const section = document.getElementById("actor-section");
    const grid = document.getElementById("actorGrid");
    const img = document.getElementById("actorPhoto");
    section.style.display = "block";
    document.getElementById("actorTitle").textContent = `أعمال ${name}`;
    document.getElementById("actorSub").textContent = "";
    document.getElementById("actorMore").style.display = "none";
    img.style.display = photo ? "" : "none";
    if (photo) img.src = PROFILE_BASE_URL + photo;
    showSkeletons(grid, 6);
    actor.items = []; actor.shown = 0;
    section.scrollIntoView({ behavior: "smooth", block: "start" });

    const data = await api(`${BASE}/person/${encodeURIComponent(id)}/combined_credits?api_key=${TMDB_API_KEY}&language=ar-SA`);
    if (token !== actor.token) return; // اختار المستخدم ممثلاً آخر أو أغلق القسم

    if (data.id === undefined) {
        grid.innerHTML = "<p class='error-msg'>عذراً، فشل تحميل أعمال الممثل. تحقق من الاتصال.</p>";
        return;
    }

    const seen = new Set();
    actor.items = (data.cast || [])
        .filter(i => {
            if ((i.media_type !== "movie" && i.media_type !== "tv") || !i.poster_path) return false;
            const ids = i.genre_ids || [];
            if (ids.includes(10767) || ids.includes(10763)) return false; // برامج حوارية وأخبار (ظهور كضيف)
            const k = keyOf(i);
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        })
        .sort((a, b) => (b.popularity || 0) - (a.popularity || 0));

    if (!actor.items.length) {
        grid.innerHTML = "<p class='error-msg'>لا توجد أعمال متاحة لهذا الممثل.</p>";
        return;
    }
    showMoreActorWorks();
}

document.getElementById("actorMore").addEventListener("click", showMoreActorWorks);
document.getElementById("actorClose").addEventListener("click", () => {
    actor.token++;
    document.getElementById("actor-section").style.display = "none";
});

// الضغط على ممثل (أو Enter عليه) يعرض أعماله
document.addEventListener("click", e => {
    const c = e.target.closest(".cast-card");
    if (c) openActor(c.dataset.person, c.dataset.name, c.dataset.photo);
});
document.addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    const c = e.target.closest && e.target.closest(".cast-card");
    if (c) openActor(c.dataset.person, c.dataset.name, c.dataset.photo);
});

/* ---------- نافذة التفاصيل ---------- */

async function details(item) {
    const token = ++detailsToken;
    normalize(item);
    activeItem = item;
    getPosterFile(item); // نجهّز صورة الفيلم مسبقاً لتُرفق عند المشاركة
    const type = item.media_type;

    document.getElementById("modal").style.display = "flex";
    document.getElementById("modalPoster").src = item.poster_path ? IMAGE_BASE_URL + item.poster_path : PLACEHOLDER;
    document.getElementById("modalTitle").innerText = item.title || item.name;
    document.getElementById("modalOverview").innerText = item.overview || "لا يوجد وصف متوفر";
    document.getElementById("modalRate").innerText = item.vote_average ? item.vote_average.toFixed(1) : "-";
    document.getElementById("modalDate").innerText = item.release_date || item.first_air_date || "-";
    document.getElementById("modalId").innerText = `${idLabel(item)}: ${item.id}`;
    document.getElementById("modalType").innerText =
        `النوع: ${type === "tv" ? "مسلسل" : "فيلم"}${genreText(item, 4) ? " · " + genreText(item, 4) : ""}`;
    updateFavButtons();

    // عند الانتقال لعمل مشابه نعود لأعلى النافذة فوراً (دون تمرير سلس)
    document.querySelector(".modal-content").scrollTo({ top: 0, behavior: "instant" });
    document.getElementById("similar-wrap").style.display = "none";
    fetchSimilar(item).then(list => {
        if (token !== detailsToken) return;
        renderSimilar(item, list);
        if (list && list.length) enrichSimilar(list, token);
    });

    const castBox = document.getElementById("castList");
    castBox.innerHTML = "<p class='grid-note'>جاري تحميل الممثلين...</p>";
    fetchCast(item).then(cast => {
        if (token !== detailsToken) return;
        castBox.innerHTML = renderCast(cast);
        castBox.scrollLeft = 0;
    });

    const platBox = document.getElementById("modalPlatforms");
    platBox.innerHTML = "";
    fetchPlatforms(item).then(info => {
        if (token !== detailsToken) return;
        platBox.innerHTML = info ? platformChips(info, type) : "";
    });

    const iframe = document.getElementById("modal-vidfast-player");
    const controls = document.getElementById("series-controls");

    if (type === "movie") {
        controls.style.display = "none";
        setPlayer("movie", item.id);
        saveProgress(item);
    } else {
        controls.style.display = "flex";
        // استئناف من آخر حلقة محفوظة لهذا المستخدم
        const saved = pendingStart || progress[keyOf(item)];
        pendingStart = null;
        const startSeason = saved && saved.season ? saved.season : 1;
        const startEp = saved && saved.episode ? saved.episode : null;
        setPlayer("tv", item.id, startSeason, startEp || 1);
        setupSeriesControls(item.id, token, startSeason, startEp);
    }

    const trailerContainer = document.getElementById("trailer");
    const videos = await api(`${BASE}/${type}/${item.id}/videos?api_key=${TMDB_API_KEY}&language=en-US`, "trailer");
    if (token !== detailsToken) return;

    const trailer = videos.results.find(v => v.type === "Trailer" && v.site === "YouTube");
    if (trailer) {
        trailerContainer.innerHTML = `<iframe src="https://www.youtube.com/embed/${encodeURIComponent(trailer.key)}" allowfullscreen></iframe>`;
    } else if (!trailerContainer.querySelector(".error-msg")) {
        trailerContainer.innerHTML = "<p class='error-msg'>لا يوجد تريلر متوفر لهذا العمل.</p>";
    }
}

/* ---------- المواسم والحلقات ---------- */

async function setupSeriesControls(tvId, token, startSeason = 1, startEp = null) {
    const seasonList = document.getElementById("season-list");
    const episodeList = document.getElementById("episode-list");
    seasonList.innerHTML = "";
    episodeList.innerHTML = "<p class='grid-note'>جاري تحميل الحلقات...</p>";
    document.getElementById("episode-info").classList.remove("show");
    document.getElementById("episode-count").textContent = "";

    const tv = await api(`${BASE}/tv/${tvId}?api_key=${TMDB_API_KEY}&language=ar-SA`);
    if (token !== detailsToken) return;

    const seasons = tv.number_of_seasons || 1;
    if (startSeason > seasons) { startSeason = 1; startEp = null; }
    for (let s = 1; s <= seasons; s++) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "season-chip";
        chip.dataset.season = s;
        chip.textContent = `الموسم ${s}`;
        chip.onclick = () => selectSeason(tvId, s, token, true);
        seasonList.appendChild(chip);
    }
    selectSeason(tvId, startSeason, token, false, startEp);
}

function selectSeason(tvId, season, token, autoplay, startEp = null) {
    document.querySelectorAll(".season-chip").forEach(c => {
        const active = Number(c.dataset.season) === Number(season);
        c.classList.toggle("active", active);
        if (active) c.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    });
    loadEpisodes(tvId, season, token, autoplay, startEp);
}

async function loadEpisodes(tvId, season, token, autoplay, startEp = null) {
    const grid = document.getElementById("episode-list");
    grid.innerHTML = "<p class='grid-note'>جاري تحميل الحلقات...</p>";

    const data = await api(`${BASE}/tv/${tvId}/season/${season}?api_key=${TMDB_API_KEY}&language=ar-SA`);
    if (token !== detailsToken) return;

    grid.innerHTML = "";
    document.getElementById("episode-count").textContent =
        data.episodes.length ? `(${data.episodes.length})` : "";

    if (data.episodes.length === 0) {
        grid.innerHTML = "<p class='grid-note'>لا توجد حلقات متاحة لهذا الموسم.</p>";
        document.getElementById("episode-info").classList.remove("show");
        return;
    }

    data.episodes.forEach(ep => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "episode-btn";
        btn.textContent = ep.episode_number;
        btn.title = ep.name || `الحلقة ${ep.episode_number}`;
        btn.onclick = () => playEpisode(tvId, season, ep, btn, true);
        grid.appendChild(btn);
    });

    // الحلقة المحفوظة (إن وُجدت) أو الأولى. المشغل يتغير فقط عند تبديل الموسم
    let idx = 0;
    if (startEp != null) {
        const found = data.episodes.findIndex(e => Number(e.episode_number) === Number(startEp));
        if (found >= 0) idx = found;
    }
    const mustSwitch = startEp != null && Number(data.episodes[idx].episode_number) !== Number(startEp);
    playEpisode(tvId, season, data.episodes[idx], grid.children[idx], autoplay || mustSwitch);
    if (startEp != null && grid.children[idx]) {
        grid.children[idx].scrollIntoView({ block: "nearest", inline: "nearest" });
    }
}

function playEpisode(tvId, season, ep, btn, changePlayer) {
    document.querySelectorAll(".episode-btn").forEach(b => b.classList.remove("active"));
    if (btn) btn.classList.add("active");
    saveProgress(activeItem, season, ep.episode_number); // آخر حلقة لهذا المستخدم
    if (changePlayer) {
        setPlayer("tv", tvId, season, ep.episode_number);
    }
    showEpisodeInfo(season, ep);
}

function showEpisodeInfo(season, ep) {
    const box = document.getElementById("episode-info");
    const rating = ep.vote_average ? ep.vote_average.toFixed(1) : null;
    box.innerHTML = `
        <div class="ep-title">${esc(ep.name || `الحلقة ${ep.episode_number}`)}</div>
        <div class="ep-meta">
            <span class="chip">الموسم ${esc(season)} · الحلقة ${esc(ep.episode_number)}</span>
            ${rating ? `<span class="chip gold">⭐ ${rating}</span>` : ""}
            <span class="chip id">رقم الحلقة (ID): ${esc(ep.id)}</span>
        </div>
        ${ep.overview ? `<p>${esc(ep.overview)}</p>` : ""}`;
    box.classList.add("show");
}

function closeModal() {
    if (isSolo()) return; // في الصفحة المستقلة لا توجد نافذة تُغلق
    detailsToken++; // يلغي أي طلبات ما زالت قيد التنفيذ
    document.getElementById("modal").style.display = "none";
    document.getElementById("modal-vidfast-player").src = "";
    currentPlay = null;
    playTok++;
    lastSubInfo = null;
    lastPick = null;
    document.getElementById("trailer").innerHTML = "";
    document.getElementById("castList").innerHTML = "";
    document.getElementById("similarList").innerHTML = "";
    document.getElementById("similar-wrap").style.display = "none";
    document.getElementById("episode-info").classList.remove("show");
}

/* ---------- الأحداث العامة ---------- */

// نقرة واحدة تدير كل الكروت (حتى المضافة لاحقاً)
document.addEventListener("click", e => {
    const rm = e.target.closest(".cont-remove");
    if (rm) {
        e.stopPropagation();
        removeProgress(rm.dataset.remove);
        return;
    }
    const favBtn = e.target.closest(".fav-card-icon");
    if (favBtn) {
        e.stopPropagation();
        toggleFavorite(itemsByKey.get(favBtn.dataset.fav));
        return;
    }
    const cardEl = e.target.closest(".card");
    if (cardEl) {
        const item = itemsByKey.get(cardEl.dataset.key);
        if (item) details(item);
    }
});

// إغلاق النافذة بالنقر خارجها أو بزر Esc
document.getElementById("modal").addEventListener("click", e => {
    if (e.target.id === "modal") closeModal();
});
document.addEventListener("keydown", e => {
    if (e.key === "Escape" && document.getElementById("modal").style.display !== "none") closeModal();
});

document.getElementById("searchBtn").addEventListener("click", searchMovies);
document.getElementById("search").addEventListener("keypress", e => {
    if (e.key === "Enter") searchMovies();
});

/* ---------- واجهة المستخدمين ---------- */

const profileModal = document.getElementById("profile-modal");
let profileForced = false; // أول زيارة: لا يُغلق إلا بإنشاء اسم

function renderProfileUI() {
    const cur = currentProfile();
    document.getElementById("profileName").textContent = cur ? cur.name : "زائر";

    document.getElementById("profileList").innerHTML = profiles.list.map(p => `
        <div class="profile-row ${p.id === profiles.current ? "current" : ""}">
            <button type="button" class="profile-pick" data-pick="${esc(p.id)}">
                <span class="profile-avatar">${esc(p.name.trim().charAt(0).toUpperCase())}</span>
                <span class="profile-label">${esc(p.name)}</span>
                ${p.id === profiles.current ? '<span class="profile-tick">✓</span>' : ""}
            </button>
            <button type="button" class="profile-del" data-del="${esc(p.id)}" title="حذف هذا المستخدم" aria-label="حذف">🗑</button>
        </div>`).join("");

    document.getElementById("profileTitle").textContent = "من يشاهد؟";
    document.getElementById("profileClose").style.display = profileForced ? "none" : "";
}

function openProfileModal(forced = false) {
    profileForced = forced;
    renderProfileUI();
    profileModal.style.display = "flex";
    setTimeout(() => document.getElementById("profileInput").focus(), 50);
}

function closeProfileModal() {
    if (profileForced) return;
    profileModal.style.display = "none";
}

// تحميل بيانات المستخدم الحالي (مفضلة + تابع المشاهدة) وإعادة رسمها
function applyProfile() {
    favorites = readFavorites();
    progress = readProgress();
    subLang = readSubLang();
    playerSrc = readPlayerSrc();
    applySourceUI();
    renderSubChips();
    activeItem = null;
    closeModal();
    loadFavorites();
    syncFavIcons();
    renderContinue();
    renderProfileUI();
}

function switchProfile(id) {
    if (id !== profiles.current) {
        profiles.current = id;
        saveProfiles();
        applyProfile();
    }
    profileForced = false;
    profileModal.style.display = "none";
}

function deleteProfile(id) {
    const p = profiles.list.find(x => x.id === id);
    if (!p || !confirm(`حذف المستخدم "${p.name}" مع مفضلته وتابع المشاهدة؟`)) return;
    ["favorites", "progress"].forEach(k => {
        try { localStorage.removeItem(`neon_p_${id}_${k}`); } catch (e) {}
    });
    profiles.list = profiles.list.filter(x => x.id !== id);
    if (profiles.current === id) profiles.current = profiles.list.length ? profiles.list[0].id : null;
    saveProfiles();
    applyProfile();
    if (!profiles.list.length) openProfileModal(true);
}

document.getElementById("profileBtn").addEventListener("click", () => openProfileModal(false));
document.getElementById("profileClose").addEventListener("click", closeProfileModal);
profileModal.addEventListener("click", e => { if (e.target === profileModal) closeProfileModal(); });
document.addEventListener("keydown", e => {
    if (e.key === "Escape" && profileModal.style.display !== "none") closeProfileModal();
});

document.getElementById("profileList").addEventListener("click", e => {
    const pick = e.target.closest("[data-pick]");
    if (pick) return switchProfile(pick.dataset.pick);
    const del = e.target.closest("[data-del]");
    if (del) deleteProfile(del.dataset.del);
});

document.getElementById("profileForm").addEventListener("submit", e => {
    e.preventDefault();
    const input = document.getElementById("profileInput");
    const name = input.value.trim().replace(/\s+/g, " ").slice(0, 20);
    if (!name) return;
    if (profiles.list.some(p => p.name.toLowerCase() === name.toLowerCase())) {
        input.setCustomValidity("هذا الاسم مستخدم بالفعل");
        input.reportValidity();
        input.setCustomValidity("");
        return;
    }
    input.value = "";
    createProfile(name);
    applyProfile();
    profileForced = false;
    profileModal.style.display = "none";
});


document.getElementById("subRow").addEventListener("click", e => {
    const b = e.target.closest("[data-sub]");
    if (b) changeSubLang(b.dataset.sub);
});

/* ---------- زر العودة للأعلى ---------- */
(function () {
    const btn = document.getElementById("toTop");
    if (!btn) return;
    const ring = btn.querySelector(".ring-fg");
    const C = 2 * Math.PI * 20;
    ring.style.strokeDasharray = C;
    let tick = false;
    function update() {
        tick = false;
        const y = window.scrollY || document.documentElement.scrollTop;
        const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        btn.classList.toggle("show", y > 500);
        ring.style.strokeDashoffset = C * (1 - Math.min(1, y / max));
    }
    window.addEventListener("scroll", () => { if (!tick) { tick = true; requestAnimationFrame(update); } }, { passive: true });
    btn.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
    update();
})();

/* ---------- التشغيل الأولي ---------- */
renderSubChips();
wireShareLinks();
applySourceUI();
renderProfileUI();
loadFavorites();
renderContinue();
Object.keys(SECTIONS).forEach(loadSection);
// أول زيارة: لا نافذة ولا أسئلة. نستخدم مستخدم "ضيف" تلقائياً (ويحمل مفضلة النسخة القديمة إن وُجدت)
if (!currentProfile()) {
    createProfile("ضيف");
    applyProfile();
}
openFromLink();
