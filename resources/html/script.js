document.addEventListener('DOMContentLoaded', function() {
    // --- THEME MANAGER ---
    initThemeManager();

    // --- TABS ---
    const savedTab = localStorage.getItem('edj_orn_active_tab') || 'tab-design';
    switchTab(savedTab);

    // --- PREVIEW LOGIC ---
    const previewSwitch = document.getElementById('preview-checkbox');
    previewSwitch.addEventListener('change', togglePreview);

    // --- EVENT LISTENERS ---
    document.getElementById('refreshBtn').addEventListener('click', refreshData);
    document.getElementById('browseBtn').addEventListener('click', selectFolder);
    document.getElementById('exportBtn').addEventListener('click', doExport);
    document.getElementById('nameInput').addEventListener('input', triggerUpdate);
    document.getElementById('heightInput').addEventListener('change', triggerUpdate);

    waitForFusion();
});

let currentData = {};
let currentFolder = "";
let isLivePreview = true; // Default to ON

// --- THEME MANAGER ---
const THEME_VARS = [
    '--font-family', '--font-size-base',
    '--bg-body', '--row-bg', '--text-main', '--text-sub', '--border-color',
    '--input-bg', '--input-border', '--input-text', '--input-placeholder',
    '--header-hover', '--tab-bg', '--tab-active-bg', '--tab-text', '--tab-active-text',
    '--btn-primary', '--btn-primary-hover', '--btn-primary-text',
    '--btn-secondary', '--btn-secondary-hover', '--btn-secondary-text',
    '--btn-success', '--btn-success-hover', '--btn-success-text',
    '--status-success-bg', '--status-success-text',
    '--status-error-bg', '--status-error-text',
    '--status-info-bg', '--status-info-text',
    '--banner-warning-bg', '--banner-warning-text', '--banner-warning-border',
    '--toggle-bg', '--toggle-active', '--row-hover', '--highlight-bg',
    '--focus-ring', '--text-danger', '--overlay-bg'
];
const builtInThemeIds = new Set(['light', 'dark', 'sepia']);
let customThemes = JSON.parse(localStorage.getItem('edj_orn_custom_themes') || '{}');
let _importedThemesLoaded = false;
let themeSelector, themeRemoveBtn, fontFamilySelector, fontSizeSelector;

function initThemeManager() {
    themeSelector = document.getElementById('themeSelector');
    themeRemoveBtn = document.getElementById('themeRemoveBtn');
    fontFamilySelector = document.getElementById('fontFamilySelector');
    fontSizeSelector = document.getElementById('fontSizeSelector');

    for (const id in customThemes) addCustomOption(id);
    applyCustomThemeVars();

    const savedTheme = localStorage.getItem('edj_orn_theme') || 'dark';
    themeSelector.value = builtInThemeIds.has(savedTheme) || (savedTheme in customThemes) ? savedTheme : 'dark';
    changeTheme();
}

function applyCustomThemeVars() {
    let styleTag = document.getElementById('dynamic-theme-overrides');
    if (!styleTag) {
        styleTag = document.createElement('style');
        styleTag.id = 'dynamic-theme-overrides';
        document.head.appendChild(styleTag);
    }
    let out = '';
    for (const [themeId, themeVars] of Object.entries(customThemes)) {
        const sel = themeId === 'light' ? ':root' : `[data-theme="${themeId}"]`;
        const decls = Object.entries(themeVars).map(([k, v]) => `${k}: ${v};`).join(' ');
        out += `${sel} { ${decls} }\n`;
    }
    styleTag.textContent = out;
}

function addCustomOption(id) {
    if (builtInThemeIds.has(id)) return;
    if (!themeSelector.querySelector(`option[value="${id}"]`)) {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = `${id} (custom)`;
        themeSelector.appendChild(opt);
    }
}

function mergeImportedThemes(hostThemes) {
    if (_importedThemesLoaded || !hostThemes || Object.keys(hostThemes).length === 0) return;
    _importedThemesLoaded = true;
    for (const id in hostThemes) {
        customThemes[id] = hostThemes[id];
        addCustomOption(id);
    }
    localStorage.setItem('edj_orn_custom_themes', JSON.stringify(customThemes));
    applyCustomThemeVars();
    syncFontSelectors();
}

function updateRemoveButtonState() {
    const id = themeSelector.value;
    const removable = !builtInThemeIds.has(id) && (id in customThemes);
    themeRemoveBtn.disabled = !removable;
    themeRemoveBtn.title = removable ? `Remove the "${id}" theme` : 'Select a custom (imported) theme to enable';
}

function changeTheme() {
    const id = themeSelector.value;
    document.documentElement.setAttribute('data-theme', id);
    localStorage.setItem('edj_orn_theme', id);
    updateRemoveButtonState();
    syncFontSelectors();
}

function syncFontSelectors() {
    if (!fontFamilySelector && !fontSizeSelector) return;
    const computed = getComputedStyle(document.documentElement);
    if (fontFamilySelector) {
        const fam = computed.getPropertyValue('--font-family').trim().replace(/"/g, "'");
        const match = Array.from(fontFamilySelector.options).find(o => o.value === fam);
        if (match) fontFamilySelector.value = match.value;
    }
    if (fontSizeSelector) {
        const size = computed.getPropertyValue('--font-size-base').trim();
        const match = Array.from(fontSizeSelector.options).find(o => o.value === size);
        if (match) fontSizeSelector.value = match.value;
    }
}

function updateActiveThemeProperty(prop, value) {
    const id = themeSelector.value;
    if (!customThemes[id]) customThemes[id] = {};
    customThemes[id][prop] = value;
    localStorage.setItem('edj_orn_custom_themes', JSON.stringify(customThemes));
    applyCustomThemeVars();
}

function removeSelectedTheme() {
    const id = themeSelector.value;
    if (builtInThemeIds.has(id) || !(id in customThemes)) return;
    if (!confirm(`Permanently remove the "${id}" theme? Re-import its .theme.json to bring it back.`)) return;
    delete customThemes[id];
    localStorage.setItem('edj_orn_custom_themes', JSON.stringify(customThemes));
    sendToFusion('remove_imported_theme', { id: id });
    const opt = themeSelector.querySelector(`option[value="${id}"]`);
    if (opt) opt.remove();
    applyCustomThemeVars();
    themeSelector.value = 'dark';
    changeTheme();
}

function requestImport(type) { sendToFusion('import_theme', { file_type: type }); }

function requestExport(type) {
    const id = themeSelector.value;
    let content, defaultName;
    if (type === 'css') {
        content = generateFullCSS();
        defaultName = 'style.css';
    } else {
        const computed = getComputedStyle(document.documentElement);
        const vars = {};
        THEME_VARS.forEach(v => { vars[v] = computed.getPropertyValue(v).trim(); });
        content = JSON.stringify({ id: id, vars: vars }, null, 2);
        defaultName = `${id}.theme.json`;
    }
    sendToFusion('export_theme', { file_type: type, content: content, default_name: defaultName });
}

// Dumps every known theme (built-in + custom) as a [data-theme="id"] block by
// briefly applying each id and reading its computed values -- avoids keeping a
// second, easily-stale copy of the built-in light/dark/sepia values in JS.
function generateFullCSS() {
    const originalTheme = document.documentElement.getAttribute('data-theme');
    const allIds = new Set([...builtInThemeIds, ...Object.keys(customThemes)]);
    let out = '';
    let i = 1;
    for (const id of allIds) {
        document.documentElement.setAttribute('data-theme', id);
        const computed = getComputedStyle(document.documentElement);
        const sel = id === 'light' ? ':root' : `[data-theme="${id}"]`;
        out += `/* ${i}. ${id} */\n${sel} {\n`;
        THEME_VARS.forEach(v => {
            out += `    ${v}: ${computed.getPropertyValue(v).trim()};\n`;
        });
        out += `}\n\n`;
        i++;
    }
    document.documentElement.setAttribute('data-theme', originalTheme);
    return out.trim() + '\n';
}

function parseStyleCSS(cssText) {
    const themeRegex = /(?:\/\*[\s\S]*?\*\/\s*)?(?:(:root)|\[data-theme=["']?([^"']+)["']?\])\s*\{([^}]+)\}/g;
    let match;
    const parsedThemes = {};
    while ((match = themeRegex.exec(cssText)) !== null) {
        const themeId = match[1] ? 'light' : match[2];
        const content = match[3];
        const vars = {};
        const varRegex = /(--[\w-]+)\s*:\s*([^;]+?)(?=\s*;|\s*$)/g;
        let vMatch;
        while ((vMatch = varRegex.exec(content)) !== null) {
            vars[vMatch[1].trim()] = vMatch[2].trim();
        }
        parsedThemes[themeId] = vars;
    }
    return parsedThemes;
}

function resetThemeCache() {
    if (!confirm('This will permanently delete all custom imported themes and font overrides. Continue?')) return;
    localStorage.removeItem('edj_orn_custom_themes');
    localStorage.removeItem('edj_orn_theme');
    customThemes = {};
    _importedThemesLoaded = false;
    sendToFusion('reset_imported_themes');
    themeSelector.querySelectorAll('option').forEach(opt => {
        if (!builtInThemeIds.has(opt.value)) opt.remove();
    });
    const styleTag = document.getElementById('dynamic-theme-overrides');
    if (styleTag) styleTag.textContent = '';
    themeSelector.value = 'dark';
    changeTheme();
}

function handleThemeImported(parsed) {
    if (parsed.file_type === 'css') {
        try {
            const parsedThemes = parseStyleCSS(parsed.content);
            let firstCustomId = null;
            for (const id in parsedThemes) {
                customThemes[id] = parsedThemes[id];
                if (!builtInThemeIds.has(id)) {
                    addCustomOption(id);
                    if (!firstCustomId) firstCustomId = id;
                }
                sendToFusion('save_imported_theme', { id: id, vars: parsedThemes[id] });
            }
            localStorage.setItem('edj_orn_custom_themes', JSON.stringify(customThemes));
            applyCustomThemeVars();
            if (firstCustomId) {
                themeSelector.value = firstCustomId;
                changeTheme();
            } else {
                syncFontSelectors();
            }
        } catch (e) { console.log('Invalid theme CSS', e); }
    } else {
        try {
            const themeData = JSON.parse(parsed.content);
            if (themeData.vars && themeData.id !== undefined) {
                customThemes[themeData.id] = themeData.vars;
                localStorage.setItem('edj_orn_custom_themes', JSON.stringify(customThemes));
                sendToFusion('save_imported_theme', { id: themeData.id, vars: themeData.vars });
                addCustomOption(themeData.id);
                applyCustomThemeVars();
                themeSelector.value = themeData.id;
                changeTheme();
            }
        } catch (e) { console.log('Invalid theme JSON', e); }
    }
}

function togglePreview(e) {
    isLivePreview = e.target.checked;

    // If turning ON, force a sync immediately to catch up any changes made while off
    if (isLivePreview) {
        // Force update without delay
        const text = document.getElementById('nameInput').value;
        const height = document.getElementById('heightInput').value;
        sendToFusion('update_text', { text: text, height: height });
    }
}

// --- TABS / COLLAPSIBLE SECTIONS ---

function switchTab(tabId) {
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    const panel = document.getElementById(tabId);
    if (panel) panel.classList.add('active');
    document.querySelectorAll('.tab-btn').forEach(btn => {
        if (btn.getAttribute('onclick') && btn.getAttribute('onclick').includes(tabId)) {
            btn.classList.add('active');
        }
    });
    localStorage.setItem('edj_orn_active_tab', tabId);
}

function toggleSection(sectionId) {
    const section = document.getElementById(sectionId);
    if (!section) return;
    section.classList.toggle('collapsed');
    const header = section.querySelector('.section-header[aria-expanded]');
    if (header) header.setAttribute('aria-expanded', String(!section.classList.contains('collapsed')));
}

// --- CONNECTION MANAGER ---

function waitForFusion() {
    if (window.adsk) {
        window.fusionJavaScriptHandler = {
            handle: function(action, data) {
                try {
                    var parsed = typeof data === 'string' ? JSON.parse(data) : data;
                    if (action === 'update_ui') renderUI(parsed);
                    if (action === 'folder_selected') updateFolder(parsed);
                    if (action === 'theme_imported') handleThemeImported(parsed);
                } catch (e) {
                    console.error(e);
                }
                return "OK";
            }
        };
        refreshData();
    } else {
        setTimeout(waitForFusion, 500);
    }
}

function sendToFusion(action, data = {}) {
    data.action = action;
    const jsonStr = JSON.stringify(data);
    if (window.adsk && window.adsk.fusion) {
        window.adsk.fusion.sendCommand(jsonStr);
    } else if (window.adsk && window.adsk.fusionSendData) {
        window.adsk.fusionSendData('send', jsonStr);
    }
}

// --- LOGIC ---

function refreshData() { sendToFusion('refresh_data'); }

let timeout = null;
function triggerUpdate() {
    // Local UI update happens always (fast)
    updateFilenamePreview();

    // Gate the Fusion update
    if (!isLivePreview) return;

    const text = document.getElementById('nameInput').value;
    const height = document.getElementById('heightInput').value;

    clearTimeout(timeout);
    timeout = setTimeout(() => {
        sendToFusion('update_text', { text: text, height: height });
    }, 400);
}

function selectFolder() { sendToFusion('select_folder'); }

function updateFolder(path) {
    currentFolder = path;
    const disp = document.getElementById('folderPath');
    disp.innerText = path || "No folder selected";
    disp.title = path;
}

function renderUI(data) {
    currentData = data;
    if (data.addin_version) {
        document.getElementById('versionTag').textContent = 'v' + data.addin_version;
        const footerVersionEl = document.getElementById('footerVersion');
        if (footerVersionEl) footerVersionEl.textContent = 'v' + data.addin_version + ', August 2026';
    }
    if (data.imported_themes) mergeImportedThemes(data.imported_themes);

    const nameIn = document.getElementById('nameInput');
    // Only update input if empty (on load) to avoid cursor jumping
    if (!nameIn.value && data.current_text) nameIn.value = data.current_text;

    const heightIn = document.getElementById('heightInput');
    if (document.activeElement !== heightIn) heightIn.value = data.current_height;

    const list = document.getElementById('bgList');
    list.innerHTML = '';
    let activeStyle = "";

    if (data.bg_groups) {
        data.bg_groups.forEach(bg => {
            const row = document.createElement('div');
            row.className = 'radio-row';
            if (bg.isActive) {
                row.classList.add('selected');
                activeStyle = bg.name.replace("BG_", "");
            }
            row.innerHTML = `<div class="radio-circle">${bg.isActive ? '●' : ''}</div><span>${bg.name}</span>`;

            // Allow clicking only if preview is ON (or warn user)
            row.onclick = () => {
                if (!isLivePreview) {
                    // Optional: You could allow queuing BG changes, but standardizing on "Preview Required" is safer
                    alert("Please enable Live Preview to change styles.");
                    return;
                }
                sendToFusion('set_active_bg', { bg_name: bg.name });
            };

            list.appendChild(row);
        });
    }

    if (data.saved_folder && !currentFolder) updateFolder(data.saved_folder);
    window.currentActiveStyle = activeStyle;
    updateFilenamePreview();
}

function updateFilenamePreview() {
    const name = document.getElementById('nameInput').value || "Name";
    const style = window.currentActiveStyle || "Style";
    const fname = document.getElementById('filenameInput');
    if (document.activeElement !== fname) fname.value = `${name}_${style}`;
}

function doExport() {
    // GUARD: Ensure user has previewed/synced before exporting
    if (!isLivePreview) {
        alert("Please enable Live Preview to confirm your design settings before exporting.");
        return;
    }

    const folder = currentFolder;
    const filename = document.getElementById('filenameInput').value;
    const formats = [];
    document.querySelectorAll('.format-row input:checked').forEach(cb => formats.push(cb.value));

    if (!folder) {
        alert("Please select an output folder.");
        return;
    }

    sendToFusion('do_export', { folder: folder, formats: formats, filename: filename });
}
