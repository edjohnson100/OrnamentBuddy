document.addEventListener('DOMContentLoaded', function() {
    // --- THEME MANAGER ---
    initThemeManager();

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
    '--bg-body', '--bg-section', '--text-primary', '--text-secondary',
    '--border-color', '--input-bg', '--input-text', '--button-primary',
    '--button-primary-hover', '--button-secondary', '--button-secondary-hover',
    '--toggle-bg', '--toggle-active', '--row-hover', '--highlight-bg'
];
const builtInThemeIds = new Set(['light', 'dark', 'sepia']);
let customThemes = JSON.parse(localStorage.getItem('edj_orn_custom_themes') || '{}');
let _importedThemesLoaded = false;
let themeSelector, themeRemoveBtn;

function initThemeManager() {
    themeSelector = document.getElementById('themeSelector');
    themeRemoveBtn = document.getElementById('themeRemoveBtn');

    document.getElementById('themeImportBtn').addEventListener('click', requestImportTheme);
    document.getElementById('themeExportBtn').addEventListener('click', requestExportTheme);
    themeRemoveBtn.addEventListener('click', removeSelectedTheme);
    document.getElementById('themeResetLink').addEventListener('click', resetThemeCache);
    themeSelector.addEventListener('change', changeTheme);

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
        const decls = Object.entries(themeVars).map(([k, v]) => `${k}: ${v};`).join(' ');
        out += `[data-theme="${themeId}"] { ${decls} }\n`;
    }
    styleTag.textContent = out;
}

function addCustomOption(id) {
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

function requestImportTheme() { sendToFusion('import_theme'); }

function requestExportTheme() {
    const id = themeSelector.value;
    const computed = getComputedStyle(document.documentElement);
    const vars = {};
    THEME_VARS.forEach(v => { vars[v] = computed.getPropertyValue(v).trim(); });
    const content = JSON.stringify({ id: id, vars: vars }, null, 2);
    sendToFusion('export_theme', { content: content, default_name: `${id}.theme.json` });
}

function resetThemeCache() {
    if (!confirm('This will permanently delete all custom imported themes. Continue?')) return;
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
    if (data.addin_version) document.getElementById('versionTag').textContent = 'v' + data.addin_version;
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