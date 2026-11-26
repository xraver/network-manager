// -------------------------------------------------------
// IMPORT
// -------------------------------------------------------
import { loadModals, showToast, showConfirmModal, handleReload } from './common.js';
import { serviceReloadDNS, serviceReloadDHCP, serviceRestartApp, serviceIsAlive, serviceGetLogs } from './services.js';
import { loadLanguage, translatePage, t } from "./i18n.js";
import { getBackendMessage } from "./backendMessages.js";

// -----------------------------
// State variables
// -----------------------------
const logViewer = document.getElementById("logViewer");
const loader = document.getElementById("loader");
let selectedLogType = "app";
let live = true;
// concurrent requests
let requestId = 0;
let loading = false;
// selection
let selectedRows = new Set();
let lastSelectedRowId = null;
// search
let searchText = "";
let levelFilters = new Set();
// scroll
let savedScrollPosition = null;

// -----------------------------
// manage the live stream
// mode:
//   undefined -> toggle
//   true      -> force ON
//   false     -> force OFF
// -----------------------------
function handleLiveToggle(mode) {

    const newState =
        typeof mode === "boolean"
            ? mode
            : !live;

    if (newState === live) {
        return;
    }

    live = newState;

    const btn = document.querySelector('[data-action="liveToggle"]');
    const icon = btn.querySelector('i');

    btn.classList.toggle('btn-success', live);
    btn.classList.toggle('btn-outline-secondary', !live);

    icon.className = live
        ? 'bi bi-broadcast'
        : 'bi bi-pause-circle';
}

// -----------------------------
// apply filter
// -----------------------------
function applyLogFilters() {

    const rows = document.querySelectorAll(".log-row");

    rows.forEach(row => {

        const text = row.textContent.toLowerCase();

        const level = row.dataset.level;

        const matchesText =
            !searchText ||
            text.includes(searchText);

        const matchesLevel =
            levelFilters.size === 0 ||
            levelFilters.has(level);

        row.style.display =
            matchesText && matchesLevel
                ? ""
                : "none";
    });
}

// -----------------------------
// update filter button
// -----------------------------
function updateFilterButton() {
    const btn = document.getElementById("filterBtn");
    if (!btn) return;

    const icon = btn.querySelector("i");

    const active =
        searchText.length > 0 ||
        levelFilters.size > 0;

    icon.className = active
        ? "bi bi-funnel-fill"
        : "bi bi-sliders";
}

// -----------------------------
// clear filter
// -----------------------------
function clearFilters() {
    searchText = "";
    levelFilters.clear();

    const searchInput =
        document.getElementById("logSearch");

    if (searchInput) {
        searchInput.value = "";
    }

    document
        .querySelectorAll(".level-filter")
        .forEach(cb => cb.checked = false);

    applyLogFilters();
    updateFilterButton();

    requestAnimationFrame(() => {
        if (savedScrollPosition !== null)
            logViewer.scrollTop = savedScrollPosition;
    });
}

// -----------------------------
// clear selection
// -----------------------------
function clearSelection() {

    selectedRows.clear();
    lastSelectedRowId = null;

    document
        .querySelectorAll(".log-row.selected")
        .forEach(r => r.classList.remove("selected"));
}

// -----------------------------
// load logs from backend
// -----------------------------
async function loadLogs() {
    const type = selectedLogType;
    const previousScroll = logViewer.scrollTop;
    const previousHeight = logViewer.scrollHeight;

    const isNearBottom =
        previousHeight - previousScroll <= logViewer.clientHeight + 50;

    // return in case of concurrent requests
    if (loading) return;
    loading = true;
    const currentRequest = ++requestId;

    // Show loader
    loader.classList.remove("d-none");

    try {
        const data = await serviceGetLogs(type);

        // Check concurrency
        if (currentRequest !== requestId) return;

        // Fetch Logs
        renderLogs(data, isNearBottom, previousScroll, previousHeight);

    } catch (err) {
        logViewer.textContent = err.message || "Errore loading logs";
    } finally {
        // Hide loader
        loader.classList.add("d-none");
        loading = false;
    }
}

// -----------------------------
// shows logs in the table
// -----------------------------
function renderLogs(text, isNearBottom, previousScroll, previousHeight) {
    const lines = text.split("\n");
    const fragment = document.createDocumentFragment();

    lines.forEach((line, index) => {
        const div = document.createElement("div");

        if (line.includes("ERROR")) div.classList.add("log-error");
        else if (line.includes("WARN")) div.classList.add("log-warn");
        else div.classList.add("log-info");

        //div.textContent = line;

        const match = line.match(
            /^(\S+)\s+(INFO|WARN|ERROR)\s+\[([^\]]+)\]\s+(.*)$/
        );

        if (match) {
            const [, date, level, source, msg] = match;

            // define rowID as combination of the log
            const rowId = `${date}|${level}|${source}|${msg}`;

            // add field for selection and search
            div.dataset.index = index;
            div.dataset.rowId = rowId;
            div.dataset.level = level;
            div.dataset.source = source;

            div.classList.add("log-row");

            // single click select effect
            div.addEventListener("click", (e) => {

                // Shift = interval
                if (e.shiftKey && lastSelectedRowId !== null) {

                    handleLiveToggle(false);

                    const rows = Array.from(
                        document.querySelectorAll(".log-row")
                    ).filter(
                        row => row.style.display !== "none"
                    );

                    const lastRow = rows.find(
                        r => r.dataset.rowId === lastSelectedRowId
                    );

                    if (lastRow) {

                        const currentIndex = rows.indexOf(div);
                        const lastIndex    = rows.indexOf(lastRow);

                        const start = Math.min(lastIndex, currentIndex);
                        const end   = Math.max(lastIndex, currentIndex);

                        for (let i = start; i <= end; i++) {

                            const row = rows[i];
                            row.classList.add("selected");

                            selectedRows.add(row.dataset.rowId);
                        }
                    }

                    return;
                }

                // Ctrl = add/remove
                if (e.ctrlKey) {

                    handleLiveToggle(false);

                    if (selectedRows.has(rowId)) {
                        selectedRows.delete(rowId);
                        div.classList.remove("selected");
                    } else {
                        selectedRows.add(rowId);
                        div.classList.add("selected");
                    }

                } else {

                    // Single line
                    handleLiveToggle(false);
                    clearSelection();

                    selectedRows.add(rowId);
                    div.classList.add("selected");
                }

                lastSelectedRowId = rowId;
            });


            // right click to copy logs
            div.addEventListener("contextmenu", async (e) => {

                e.preventDefault();

                // se la riga non è selezionata la seleziono
                if (!selectedRows.has(rowId)) {
                    handleLiveToggle(false);
                    clearSelection();

                    selectedRows.add(rowId);
                    div.classList.add("selected");
                }

                await copySelectedLogs();
            });

            div.innerHTML =
                `<span class="log-date">${date}</span>
                <span class="log-level">${level}</span>
                <span class="log-source">${source}</span>
                <span class="log-msg">${msg}</span>`;

            // restore old selection
            if (selectedRows.has(rowId)) {
                div.classList.add("selected");
            }
        }

        fragment.appendChild(div);
    });

    // update view
    logViewer.innerHTML = "";
    logViewer.appendChild(fragment);

    // apply current filter
    applyLogFilters();

    if (isNearBottom) {
        // "tail -f"
        logViewer.scrollTop = logViewer.scrollHeight;
    } else {
        // restore old scroll position
        const newHeight = logViewer.scrollHeight;
        if (newHeight < previousHeight) {
            // log rotation o reset
            logViewer.scrollTop = Math.min(previousScroll, newHeight);
        } else {
            const diff = newHeight - previousHeight;
            logViewer.scrollTop = previousScroll + diff;
        }
    }
}

// -----------------------------
// copy logs
// -----------------------------
async function copySelectedLogs() {

    const rows = Array.from(document.querySelectorAll(".log-row"));

    const selectedTexts = rows
        .filter(row => selectedRows.has(row.dataset.rowId))
        .map(row => row.textContent.trim());

    const count = selectedTexts.length;

    if (!count) {
        showToast(t("logs.copy.no_rows"), false);
        return;
    }

    try {

        await navigator.clipboard.writeText(
            selectedTexts.join("\n")
        );

        showToast(
            count === 1
                ? `1 ${t("logs.copy.success.one")}`
                : `${count} ${t("logs.copy.success.many")}`,
            true
        );

    } catch (err) {

        console.error(err);

        showToast(
            t("logs.copy.error"),
            false
        );
    }
}

// -----------------------------
// update dropdown menu
// -----------------------------
function updateDropdownUI(value) {
    const button = document.getElementById("logTypeBtn");

    document
        .querySelectorAll('#logTypeDropdown .dropdown-item')
        .forEach(item => {

            const active = item.dataset.value === value;

            item.classList.toggle('active', active);

            if (active) {
                button.innerHTML =
                    `<i class="bi bi-file-text"></i>
                    <span class="label d-none d-md-inline">${item.textContent}</span>`;
            }
        });
}

// -----------------------------
// Polling to check if the system restarted properly
// -----------------------------
function startReconnectPolling(button, originalHtmlButton) {

    if (!button) return;

    const maxAttempts = 30; // 1 minuto
    let attempts = 0;

    const interval = setInterval(async () => {

        attempts++;
        if (attempts > maxAttempts) {
            clearInterval(interval);
            showToast(t("app.reconnect.timeout"), false);
            button.innerHTML = originalHtmlButton;
            button.disabled = false;
            return;
        }

        try {
            // prova endpoint leggero
            const isUp = await serviceIsAlive();

            if (isUp) {

                clearInterval(interval);

                showToast(t("app.reconnect.success"), true);

                setTimeout(() => location.reload(), 500);

            }
        } catch (err) {
            console.log(t("app.reconnect.waiting"));
        }

    }, 2000); // check every 2 seconds
}

// -----------------------------
// Restart application
// -----------------------------
async function handleRestartApp(button) {
    const confirmed = await showConfirmModal(t("app.restart.confirm"));
    if (!confirmed) return;

    const originalHtmlButton = button.innerHTML;

    const ok = await handleReload(
        button,
        serviceRestartApp,
        t("app.restart.progress"),
        t("app.restart.error"),
        t("app.restart.progress"),
        true
    );

    if (ok !== false) {
        startReconnectPolling(button, originalHtmlButton);
    }
}

// -----------------------------
// Action Handlers
// -----------------------------
const actionHandlers = {
    // Live Stream
    liveToggle: (e, el) => {
        handleLiveToggle();
    },
    // Refresh Logs
    refreshLogs: (e, el) => {
        loadLogs();
    },
    // Copy Logs
    //copyLogs(e, el) => {
    //    copySelectedLogs();
    //},
    // Reload DNS
    reloadDns: async (e, el) => {
        await handleReload(
            el,
            serviceReloadDNS,
            t("dns.reload.ok"),
            t("dns.reload.error"),
            t("dns.reload.progress")
        );
    },
    // Reload DHCP
    reloadDhcp: async (e, el) => {
        await handleReload(
            el,
            serviceReloadDHCP,
            t("dhcp.reload.ok"),
            t("dhcp.reload.error"),
            t("dhcp.reload.progress")
        );
    },
    // Reload App
    restartApp: async (e, el) => {
        await handleRestartApp(el)
    },
};

// -----------------------------
// DOMContentLoaded: bootstrap app
// -----------------------------
document.addEventListener("DOMContentLoaded", async () => {
    await initApp();
    await loadLogs();
});

// -----------------------------
// APP INIT
// -----------------------------
async function initApp() {

    // Loading translation
    try {
        await loadLanguage();
    } catch (err) {
        console.error(err?.message || t("app.translation.error"));
        showToast(t("app.translation.error"), false);
    }

    // Load modals (Bootstrap 5 requires JS initialization for dynamic content)
    try {
        await loadModals();
    } catch (err) {
        console.error(err?.message || t("app.modals.error"));
        showToast(t("app.modals.error"), false);
    }

    // Translate page
    translatePage();

    initEvents();
    initDropdown();
    initFilters();

    // auto refresh (tipo tail -f)
    setInterval(() => {
        if (live) loadLogs();
    }, 5000);
}

// -----------------------------
// GLOBAL EVENTS INIT
// -----------------------------
function initEvents() {
    // Click
    document.addEventListener('click', handleActionClick);

    // Esc button
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            clearSelection();
            clearFilters();
            handleLiveToggle(true);
            if (!loading) {
                loadLogs();
            }
        }
    });
}

// -----------------------------
// CLICK (DATA-ACTION)
// -----------------------------
async function handleActionClick(e) {
    const el = e.target.closest('[data-action]');
    if (!el) return;

    const action = el.dataset.action;
    const handler = actionHandlers[action];
    if (!handler) return;

    // Execute handler
    try {
        await handler(e, el);
    } catch (err) {
        console.error(err?.message || t("app.action.error"));
        showToast(err?.message || t("app.action.error"), false);
    }
}

// -----------------------------
// Init dropdown menu
// -----------------------------
function initDropdown() {

    // restore previouse selection
    const saved = localStorage.getItem("logType");
    if (saved) {
        selectedLogType = saved;
    }

    // Update Dropdown menu
    updateDropdownUI(selectedLogType);

    document.querySelectorAll('#logTypeDropdown .dropdown-item')
        .forEach(item => {

            item.addEventListener('click', e => {

                e.preventDefault();

                selectedLogType = item.dataset.value;

                // reset selection
                clearSelection();
                handleLiveToggle(true);

                updateDropdownUI(selectedLogType);

                localStorage.setItem("logType", selectedLogType);

                if (!loading) {
                    loadLogs();
                }
            });

        });
}

// -----------------------------
// Init filters
// -----------------------------
function initFilters() {

    const searchInput =
        document.getElementById("logSearch");

    if (searchInput) {
        searchInput.addEventListener("input", e => {
            if (!searchText) {
                savedScrollPosition = logViewer.scrollTop;
            }
            searchText = e.target.value.trim().toLowerCase();
            applyLogFilters();
            updateFilterButton();
        });
    }

    document
        .querySelectorAll(".level-filter")
        .forEach(cb => {
            cb.addEventListener("change", () => {
                if (levelFilters.size === 0 && searchText.length === 0 ) {
                    savedScrollPosition = logViewer.scrollTop;
                }
                levelFilters.clear();
                document
                    .querySelectorAll(".level-filter:checked")
                    .forEach(x => levelFilters.add(x.value));
                applyLogFilters();
                updateFilterButton();
            });
        });

    updateFilterButton();
}
