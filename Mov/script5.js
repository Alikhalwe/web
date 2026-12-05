// ⚠️ يُفضّل إنشاء مفتاح TMDB جديد وإلغاء القديم، لأن المفتاح ظاهر لأي زائر
const TMDB_API_KEY = "ef74cc8c3cb7f6100ffe47b9d59feada";
const BASE = "https://api.themoviedb.org/3";
const VIDFAST_BASE_URL = "https://vidsrc2.ru/embed";
const IMAGE_BASE_URL = "https://image.tmdb.org/t/p/w500";
const BACKDROP_BASE_URL = "https://image.tmdb.org/t/p/w1280";
const PLACEHOLDER = "https://placehold.co/500x750?text=No+Image";

const HEART_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';

const itemsByKey = new Map();      // key = "movie-123" / "tv-456"
let favorites = readFavorites();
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
    try {
        const list = JSON.parse(localStorage.getItem("neon_favorites"));
        return Array.isArray(list) ? list.map(x => normalize(x)) : [];
    } catch (e) {
        return [];
    }
}

function saveFavorites() {
    try {
        localStorage.setItem("neon_favorites", JSON.stringify(favorites));
    } catch (e) {
        console.warn("تعذر حفظ المفضلة:", e.message);
    }
}

function isFav(item) {
    return favorites.some(x => keyOf(x) === keyOf(item));
}

function embedUrl(type, id, season, episode) {
    const params = "?autoplay=true&autoNext=true&muted=1&sub=ar";
    return type === "movie"
        ? `${VIDFAST_BASE_URL}/movie/${id}${params}`
        : `${VIDFAST_BASE_URL}/tv/${id}/${season}/${episode}${params}`;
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

function card(item) {
    const key = keyOf(item);
    itemsByKey.set(key, item);
    const title = esc(item.title || item.name);
    const poster = item.poster_path ? IMAGE_BASE_URL + item.poster_path : PLACEHOLDER;

    return `
    <div class="card" data-key="${key}">
        <img src="${poster}" alt="${title}" loading="lazy"
             onerror="this.onerror=null;this.src='${PLACEHOLDER}'">
        <button class="fav-card-icon ${isFav(item) ? "active" : ""}" data-fav="${key}" aria-label="المفضلة">${HEART_SVG}</button>
        <div class="info">
            <h3 title="${title}">${title}</h3>
            <div class="rate">⭐ ${item.vote_average ? item.vote_average.toFixed(1) : "-"}</div>
            <div class="rate">النوع: ${item.media_type === "tv" ? "مسلسل" : "فيلم"}${genreText(item) ? " · " + esc(genreText(item)) : ""}</div>
            <div class="rate id-line">${idLabel(item)}: <span dir="ltr">${esc(item.id)}</span></div>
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
    list.innerHTML = favorites.map(card).join("");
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
const REGION_NAMES = { SA: "السعودية", US: "أمريكا" };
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

    const info = { original: [], providers: [], offerType: "", region: "" };
    info.original = item.media_type === "tv"
        ? (data.networks || []).map(n => n.name)
        : (data.production_companies || []).map(c => c.name).filter(n => PLATFORM_HINT.test(n));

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
            break;
        }
    }
    platformCache.set(key, info);
    return info;
}

function platformChips(info, type) {
    if (!info) return "";
    let html = "";
    if (info.original.length) {
        const label = type === "tv" ? "📡 الشبكة الأصلية" : "🎬 الإنتاج";
        html += `<span class="chip plat">${label}: ${esc(info.original.slice(0, 3).join("، "))}</span>`;
    }
    if (info.providers.length) {
        const label = { stream: "▶ يُعرض على", rent: "🏷️ للإيجار على", buy: "🛒 للشراء على" }[info.offerType];
        const region = REGION_NAMES[info.region] || info.region;
        html += `<span class="chip plat">${label} (${esc(region)}): ${esc(info.providers.slice(0, 4).join("، "))}</span>`;
    }
    return html || `<span class="chip">📡 المنصة: غير معروفة</span>`;
}

/* ---------- نافذة التفاصيل ---------- */

async function details(item) {
    const token = ++detailsToken;
    normalize(item);
    activeItem = item;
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

    const platBox = document.getElementById("modalPlatforms");
    const platNote = document.getElementById("platformNote");
    platBox.innerHTML = `<span class="chip">📡 جاري تحديد المنصة...</span>`;
    platNote.style.display = "none";
    fetchPlatforms(item).then(info => {
        if (token !== detailsToken) return;
        platBox.innerHTML = info ? platformChips(info, type) : `<span class="chip">📡 تعذر تحديد المنصة</span>`;
        platNote.style.display = info && info.providers.length ? "block" : "none";
    });

    const iframe = document.getElementById("modal-vidfast-player");
    const controls = document.getElementById("series-controls");

    if (type === "movie") {
        controls.style.display = "none";
        iframe.src = embedUrl("movie", item.id);
    } else {
        controls.style.display = "flex";
        iframe.src = embedUrl("tv", item.id, 1, 1);
        setupSeriesControls(item.id, token);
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

async function setupSeriesControls(tvId, token) {
    const seasonList = document.getElementById("season-list");
    const episodeList = document.getElementById("episode-list");
    seasonList.innerHTML = "";
    episodeList.innerHTML = "<p class='grid-note'>جاري تحميل الحلقات...</p>";
    document.getElementById("episode-info").classList.remove("show");
    document.getElementById("episode-count").textContent = "";

    const tv = await api(`${BASE}/tv/${tvId}?api_key=${TMDB_API_KEY}&language=ar-SA`);
    if (token !== detailsToken) return;

    const seasons = tv.number_of_seasons || 1;
    for (let s = 1; s <= seasons; s++) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "season-chip";
        chip.dataset.season = s;
        chip.textContent = `الموسم ${s}`;
        chip.onclick = () => selectSeason(tvId, s, token, true);
        seasonList.appendChild(chip);
    }
    selectSeason(tvId, 1, token, false);
}

function selectSeason(tvId, season, token, autoplay) {
    document.querySelectorAll(".season-chip").forEach(c => {
        const active = Number(c.dataset.season) === Number(season);
        c.classList.toggle("active", active);
        if (active) c.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    });
    loadEpisodes(tvId, season, token, autoplay);
}

async function loadEpisodes(tvId, season, token, autoplay) {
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

    // الحلقة الأولى: تُفعَّل مباشرة (تغيير المشغل فقط عند تبديل الموسم)
    playEpisode(tvId, season, data.episodes[0], grid.firstElementChild, autoplay);
}

function playEpisode(tvId, season, ep, btn, changePlayer) {
    document.querySelectorAll(".episode-btn").forEach(b => b.classList.remove("active"));
    if (btn) btn.classList.add("active");
    if (changePlayer) {
        document.getElementById("modal-vidfast-player").src =
            embedUrl("tv", tvId, season, ep.episode_number);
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
    detailsToken++; // يلغي أي طلبات ما زالت قيد التنفيذ
    document.getElementById("modal").style.display = "none";
    document.getElementById("modal-vidfast-player").src = "";
    document.getElementById("trailer").innerHTML = "";
    document.getElementById("episode-info").classList.remove("show");
}

/* ---------- الأحداث العامة ---------- */

// نقرة واحدة تدير كل الكروت (حتى المضافة لاحقاً)
document.addEventListener("click", e => {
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

/* ---------- التشغيل الأولي ---------- */
loadFavorites();
Object.keys(SECTIONS).forEach(loadSection);
