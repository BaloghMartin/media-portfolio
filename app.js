/**
 * Balogh Martin — Független Média Portfólió (app.js)
 *
 * Kliensoldali alkalmazáslogika – tiszta Vanilla JavaScript, külső függőség nélkül.
 * A média adatbázist a data.js MEDIA_DATABASE tömbje szolgáltatja.
 */

(() => {
    "use strict";

    let currentFilter = "all";
    let currentSubFilter = "all";
    let currentSearch = "";
    let mediaItems = [];
    let isInitialized = false;

    const isPulzusItem = item => item.platform === "hvg" && item.subCategory === "pulzus";
    const countBy = (list, key, val) => (val === "all" ? list.length : list.filter(item => item[key] === val).length);
    const getScrollBehavior = () => (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
    const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matchesTerm = (haystack, term) => (
        term.length <= 2
            ? new RegExp(`(?:^|[^a-z])${escapeRegex(term)}(?:$|[^a-z])`).test(haystack)
            : haystack.includes(term)
    );

    const MONTHS = [
        "január", "február", "március", "április", "május", "június",
        "július", "augusztus", "szeptember", "október", "november", "december"
    ];

    const SUBFILTER_CONFIG = {
        hvg: {
            icon: "📰",
            label: "HVG rovat:",
            options: [
                { key: "all", text: "Összes HVG" },
                { key: "hvg360", icon: "💎", text: "HVG360" },
                { key: "tech", icon: "💻", text: "Tech" },
                { key: "pulzus", icon: "💜", text: "Pulzus" },
                { key: "gazdasag", icon: "📈", text: "Gazdaság" }
            ]
        },
        youtube: {
            icon: "🎬",
            label: "YouTube típus:",
            options: [
                { key: "all", text: "Összes Videó" },
                { key: "own", icon: "🎥", text: "Saját" },
                { key: "guest", icon: "★", text: "Vendég" }
            ]
        },
        podcast: {
            icon: "🎙️",
            label: "Podcast típus:",
            options: [
                { key: "all", text: "Összes Podcast" },
                { key: "guest", icon: "★", text: "Szakértői Vendég" },
                { key: "reporter", icon: "🎙️", text: "Riporter / Saját anyag" },
                { key: "editor", icon: "✂️", text: "Vágó & Utómunka" }
            ]
        }
    };

    const PODCAST_BADGES = {
        guest: ["podcast-guest", '<span aria-hidden="true">★</span> Vendégszereplés'],
        editor: ["podcast-editor", "Kommcast • Vágó"],
        reporter: ["podcast", '<span aria-hidden="true">🎙️</span> Kommcast • Riporter']
    };

    const PODCAST_ACTIONS = {
        editor: 'Teljes adás a YouTube-on (vágó) <span aria-hidden="true">↗</span>',
        guest: 'Adás meghallgatása a Spotify-on <span aria-hidden="true">🎧 ↗</span>',
        reporter: 'Adás meghallgatása (riporter) <span aria-hidden="true">🎙️ ↗</span>'
    };

    document.addEventListener("DOMContentLoaded", () => {
        const db = typeof MEDIA_DATABASE !== "undefined" ? MEDIA_DATABASE : [];

        // Szigorú időrendi rendezés (legfrissebb elöl) + egyszeri keresőindexelés
        mediaItems = [...db]
            .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
            .map(item => ({
                ...item,
                _search: normalizeText([item.title, item.lead, item.column, ...(item.tags || [])].join("\n"))
            }));

        initFilters();
        const hasIncomingFilter = initUrlParams();
        renderSubfilterBar();
        renderContent();
        isInitialized = true;
        initSearch();
        initTopicChips();
        initEmailCopy();
        initSectionNav();

        if (hasIncomingFilter && !window.location.hash) {
            document.getElementById("archivum")?.scrollIntoView({ behavior: getScrollBehavior(), block: "start" });
        }
    });

    function announceStatus(text) {
        const statusEl = document.getElementById("archiveStatus");
        if (statusEl) statusEl.textContent = text;
    }

    function renderContent() {
        const container = document.getElementById("mediaContainer");
        if (!container) return;

        const terms = currentSearch.split(",").map(s => normalizeText(s.trim())).filter(Boolean);
        const filtered = mediaItems.filter(item =>
            (currentFilter === "all" || item.platform === currentFilter) &&
            (currentFilter === "all" || currentSubFilter === "all" || item.subCategory === currentSubFilter) &&
            (!terms.length || terms.some(term => matchesTerm(item._search, term)))
        );

        container.innerHTML = filtered.length
            ? filtered.map(renderCard).join("")
            : `
                <div class="empty-state">
                    <p class="empty-state-title">Nincs találat a megadott feltételekkel</p>
                    <p class="empty-state-desc">Próbálj másik keresőszót vagy állítsd vissza a szűrőket.</p>
                    <button type="button" class="reset-filters-btn">Szűrők visszaállítása</button>
                </div>
            `;

        const hasActiveFilter = currentFilter !== "all" || currentSubFilter !== "all" || Boolean(terms.length);
        const captionEl = document.getElementById("archiveCaption");
        const clearBtn = document.getElementById("clearFiltersBtn");
        if (captionEl && clearBtn) {
            captionEl.hidden = hasActiveFilter;
            clearBtn.hidden = !hasActiveFilter;
        }

        if (isInitialized) {
            announceStatus(
                filtered.length
                    ? `${filtered.length} megjelenés látható.`
                    : "Nincs találat a megadott feltételekkel."
            );
        }

        window.dispatchEvent(new Event("scroll"));
    }

    function getPlatformBadge(item) {
        if (item.isSpotlight) {
            return `<span class="platform-pill spotlight"><span aria-hidden="true">★</span> ${escapeHtml(item.platformLabel || item.column)}</span>`;
        }
        if (item.platform === "podcast") {
            const [cls, label] = PODCAST_BADGES[item.subCategory] || [
                "podcast",
                `<span aria-hidden="true">🎙️</span> Podcast • ${escapeHtml(item.column)}`
            ];
            return `<span class="platform-pill ${cls}">${label}</span>`;
        }

        const isPulzus = isPulzusItem(item);
        const cls = isPulzus ? "hvg-pulzus" : item.platform;
        const prefix = item.platform === "youtube" ? "YouTube • " : isPulzus ? "HVG " : "HVG • ";
        return `<span class="platform-pill ${cls}">${prefix}${escapeHtml(item.column)}</span>`;
    }

    function getActionLabel(item) {
        if (item.actionLabel) return escapeHtml(item.actionLabel);
        if (item.platform === "youtube") return 'Videó megtekintése a YouTube-on <span aria-hidden="true">↗</span>';
        if (item.platform === "podcast") return PODCAST_ACTIONS[item.subCategory] || PODCAST_ACTIONS.reporter;
        return isPulzusItem(item)
            ? 'Cikk elolvasása a HVG Pulzuson <span aria-hidden="true">↗</span>'
            : 'Cikk elolvasása a hvg.hu-n <span aria-hidden="true">↗</span>';
    }

    function getThumbAlt(item) {
        return item.platform === "youtube" && item.subCategory === "own"
            ? escapeHtml(item.title)
            : "";
    }

    function renderCard(item) {
        const spotlightClass = item.isSpotlight ? " spotlight-card" : "";
        return `
            <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" class="horizontal-card${spotlightClass}">
                <div class="h-thumb-box">
                    <img src="${escapeHtml(item.thumbnail)}" alt="${getThumbAlt(item)}" width="800" height="500" loading="lazy" decoding="async">
                </div>
                <div class="h-content">
                    <div class="h-meta-row">
                        ${getPlatformBadge(item)}
                        <span class="h-date"><time datetime="${escapeHtml(item.date)}">${escapeHtml(formatDate(item.date))}</time> • ${escapeHtml(item.readTime)}</span>
                    </div>
                    <h3 class="h-headline">${escapeHtml(item.title)}</h3>
                    <p class="h-lead">${escapeHtml(item.lead)}</p>
                    <div class="h-footer">
                        <span class="platform-source-label">${escapeHtml(item.platformLabel)}</span>
                        <span class="action-trigger-text">${getActionLabel(item)}</span>
                    </div>
                </div>
            </a>
        `;
    }

    function renderSubfilterBar() {
        const bar = document.getElementById("subfilterBar");
        if (!bar) return;

        const config = SUBFILTER_CONFIG[currentFilter];
        if (!config) {
            bar.innerHTML = "";
            bar.removeAttribute("data-platform");
            return;
        }

        if (bar.getAttribute("data-platform") === currentFilter) {
            const activeSubTab = bar.querySelector(`.subfilter-tab[data-subfilter="${currentSubFilter}"]`);
            if (activeSubTab) setActiveTab(bar, ".subfilter-tab", activeSubTab);
            return;
        }

        const platformItems = mediaItems.filter(item => item.platform === currentFilter);
        const buttonsHtml = config.options.map(({ key, icon, text }) => {
            const count = countBy(platformItems, "subCategory", key);
            const isActive = key === currentSubFilter;
            const activeClass = isActive ? " active" : "";
            const iconHtml = icon ? `<span aria-hidden="true">${icon}</span> ` : "";
            return `
                <button type="button" class="subfilter-tab${activeClass}" data-subfilter="${key}" aria-pressed="${isActive}">
                    <span>${iconHtml}${text}</span>
                    <span class="tab-count">${count}</span>
                </button>
            `;
        }).join("");

        bar.setAttribute("data-platform", currentFilter);
        bar.innerHTML = `
            <span class="subfilter-label"><span aria-hidden="true">${config.icon}</span> ${config.label}</span>
            <div class="subfilter-buttons" role="group" aria-label="Alszűrők">${buttonsHtml}</div>
        `;
    }

    function setActiveTab(root, selector, activeEl) {
        root.querySelectorAll(selector).forEach(t => {
            const isActive = t === activeEl;
            t.classList.toggle("active", isActive);
            t.setAttribute("aria-pressed", String(isActive));
        });
    }

    function cleanQueryIfDefault() {
        if (currentFilter === "all" && currentSubFilter === "all" && !currentSearch && window.location.search) {
            try {
                history.replaceState(null, "", window.location.pathname + window.location.hash);
            } catch {}
        }
    }

    function applyFilterState({ filter = currentFilter, sub = "all", search = currentSearch } = {}, { render = true } = {}) {
        const validFilter = filter === "all" || SUBFILTER_CONFIG[filter] ? filter : "all";
        const validSub = validFilter !== "all" && SUBFILTER_CONFIG[validFilter].options.some(o => o.key === sub) ? sub : "all";

        currentFilter = validFilter;
        currentSubFilter = validSub;
        currentSearch = String(search || "");

        const filterGroup = document.querySelector(".filter-group");
        const activeTab = filterGroup?.querySelector(`.filter-tab[data-filter="${currentFilter}"]`);
        if (filterGroup && activeTab) setActiveTab(filterGroup, ".filter-tab", activeTab);

        const searchInput = document.getElementById("searchInput");
        if (searchInput && searchInput.value !== currentSearch) searchInput.value = currentSearch;

        if (render) {
            renderSubfilterBar();
            renderContent();
            cleanQueryIfDefault();
        }
    }

    function initUrlParams() {
        if (typeof URLSearchParams === "undefined" || !window.location.search) return false;
        const params = new URLSearchParams(window.location.search);
        const filter = params.get("filter");
        const sub = params.get("sub");
        const q = params.get("q");
        if (!filter && !sub && !q) return false;

        applyFilterState({
            filter: filter || "all",
            sub: sub || "all",
            search: q || ""
        }, { render: false });
        return currentFilter !== "all" || currentSubFilter !== "all" || Boolean(currentSearch);
    }

    function initFilters() {
        const filterGroup = document.querySelector(".filter-group");
        if (filterGroup) {
            filterGroup.querySelectorAll(".filter-tab[data-filter]").forEach(tab => {
                const countEl = tab.querySelector(".tab-count");
                if (countEl) countEl.textContent = countBy(mediaItems, "platform", tab.getAttribute("data-filter"));
            });

            filterGroup.addEventListener("click", e => {
                const tab = e.target.closest(".filter-tab[data-filter]");
                if (!tab) return;
                const nextFilter = tab.getAttribute("data-filter");
                if (nextFilter === currentFilter && currentSubFilter === "all") return;
                applyFilterState({ filter: nextFilter, sub: "all" });
            });
        }

        const subfilterBar = document.getElementById("subfilterBar");
        if (subfilterBar) {
            subfilterBar.addEventListener("click", e => {
                const subTab = e.target.closest(".subfilter-tab[data-subfilter]");
                if (!subTab) return;
                const nextSub = subTab.getAttribute("data-subfilter");
                if (nextSub === currentSubFilter) return;
                applyFilterState({ filter: currentFilter, sub: nextSub });
            });
        }

        const mediaContainer = document.getElementById("mediaContainer");
        if (mediaContainer) {
            mediaContainer.addEventListener("click", e => {
                if (!e.target.closest(".reset-filters-btn")) return;
                applyFilterState({ filter: "all", sub: "all", search: "" });
                document.getElementById("searchInput")?.focus();
            });
        }

        const clearBtn = document.getElementById("clearFiltersBtn");
        if (clearBtn) {
            clearBtn.addEventListener("click", () => applyFilterState({ filter: "all", sub: "all", search: "" }));
        }
    }

    function initSearch() {
        const input = document.getElementById("searchInput");
        if (input) {
            input.addEventListener("input", e => {
                currentSearch = e.target.value;
                renderContent();
                cleanQueryIfDefault();
            });
        }
    }

    function initTopicChips() {
        const chipsWrap = document.querySelector(".topic-chips");
        if (!chipsWrap) return;

        chipsWrap.addEventListener("click", e => {
            const chip = e.target.closest(".topic-chip");
            if (!chip) return;
            applyFilterState({
                filter: chip.getAttribute("data-chip-filter") || "all",
                sub: "all",
                search: chip.getAttribute("data-chip-query") || ""
            });
            document.getElementById("archivum")?.scrollIntoView({ behavior: getScrollBehavior(), block: "start" });
        });
    }

    function initEmailCopy() {
        document.querySelectorAll(".protected-contact").forEach(contact => {
            const textSpan = contact.querySelector("span") || contact;
            const defaultLabel = textSpan.textContent;

            contact.addEventListener("click", e => {
                e.preventDefault();
                if (contact.dataset.copied === "1") return;

                const u = contact.getAttribute("data-u");
                const d = contact.getAttribute("data-d");
                if (!u || !d) return;

                const email = `${u}@${d}`;
                if (!navigator.clipboard?.writeText) {
                    window.location.href = `mailto:${email}`;
                    return;
                }

                navigator.clipboard.writeText(email).then(() => {
                    textSpan.textContent = "Cím másolva!";
                    contact.dataset.copied = "1";
                    contact.classList.add("is-copied");
                    announceStatus("E-mail cím vágólapra másolva.");

                    setTimeout(() => {
                        textSpan.textContent = defaultLabel;
                        delete contact.dataset.copied;
                        contact.classList.remove("is-copied");
                    }, 2000);
                }).catch(() => {
                    window.location.href = `mailto:${email}`;
                });
            });
        });
    }

    function initSectionNav() {
        const nav = document.getElementById("sectionNav");
        if (!nav) return;

        const linksWrap = nav.querySelector(".section-nav-links");
        const items = [...nav.querySelectorAll(".section-nav-link[href^='#']")]
            .map(link => ({ link, section: document.querySelector(link.getAttribute("href")) }))
            .filter(entry => entry.section);
        if (!items.length) return;

        let ticking = false;
        let lastActiveId = null;

        const update = () => {
            ticking = false;
            const isStuck = window.scrollY > 0 && nav.getBoundingClientRect().top <= 1;
            nav.classList.toggle("is-stuck", isStuck);

            let activeId = "";
            if (isStuck) {
                const triggerY = nav.getBoundingClientRect().bottom + 48;
                const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
                if (atBottom) {
                    activeId = items[items.length - 1].section.id;
                } else {
                    activeId = items[0].section.id;
                    for (const { section } of items) {
                        if (section.getBoundingClientRect().top <= triggerY) {
                            activeId = section.id;
                        }
                    }
                }
            }

            if (activeId !== lastActiveId) {
                lastActiveId = activeId;
                items.forEach(({ link, section }) => {
                    const isActive = section.id === activeId;
                    link.classList.toggle("active", isActive);
                    if (isActive) {
                        link.setAttribute("aria-current", "location");
                    } else {
                        link.removeAttribute("aria-current");
                    }
                });

                if (linksWrap && linksWrap.scrollWidth > linksWrap.clientWidth) {
                    const activeLink = items.find(entry => entry.section.id === activeId)?.link;
                    const targetLeft = activeLink
                        ? Math.max(0, activeLink.offsetLeft - (linksWrap.clientWidth - activeLink.offsetWidth) / 2)
                        : 0;
                    linksWrap.scrollTo({ left: targetLeft, behavior: getScrollBehavior() });
                }
            }
        };

        const onScroll = () => {
            if (!ticking) {
                ticking = true;
                requestAnimationFrame(update);
            }
        };

        nav.addEventListener("click", e => {
            const link = e.target.closest("a[href^='#']");
            if (!link) return;

            const hash = link.getAttribute("href");
            const behavior = getScrollBehavior();
            if (hash === "#top") {
                e.preventDefault();
                window.scrollTo({ top: 0, behavior });
            } else {
                const target = document.querySelector(hash);
                if (!target) return;
                e.preventDefault();
                target.scrollIntoView({ behavior, block: "start" });
            }

            if (window.location.hash) {
                try {
                    history.replaceState(null, "", window.location.pathname + window.location.search);
                } catch {}
            }
        });

        window.addEventListener("scroll", onScroll, { passive: true });
        window.addEventListener("resize", onScroll, { passive: true });
        update();
    }

    function formatDate(iso) {
        const [y, m, d] = (iso || "").split("-");
        return m && d && MONTHS[+m - 1] ? `${y}. ${MONTHS[+m - 1]} ${+d}.` : (iso || "");
    }

    function normalizeText(text) {
        return String(text || "")
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "");
    }

    function escapeHtml(text) {
        if (!text) return "";
        return String(text)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }
})();
