import adsk.core, adsk.fusion, traceback
import json
import os

# CONSTANTS
SKETCH_NAME = "nameText"
GROUP_PREFIX = "BG_"
ATTR_GROUP = "EdJ_Orn"
ATTR_FOLDER = "Last_Folder"

def _read_manifest_version():
    manifest_path = os.path.join(os.path.dirname(os.path.realpath(__file__)), 'OrnamentBuddy.manifest')
    try:
        with open(manifest_path, 'r', encoding='utf-8') as f:
            return json.load(f).get('version', '')
    except Exception:
        return ''

ADDIN_VERSION = _read_manifest_version()

# Host-side store for user-imported themes -- separate from the built-in
# Light/Dark/Sepia themes baked into style.css. Per-machine, gitignored
# (same pattern as LiveUtilities/GridfinityGeneratorPlus's imported_themes.json):
# survives a restart or a localStorage wipe.
IMPORTED_THEMES_PATH = os.path.join(os.path.dirname(os.path.realpath(__file__)), 'imported_themes.json')

def load_imported_themes():
    if not os.path.exists(IMPORTED_THEMES_PATH):
        return {}
    try:
        with open(IMPORTED_THEMES_PATH, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return {}

def save_imported_theme(theme_id, theme_vars):
    themes = load_imported_themes()
    themes[theme_id] = theme_vars
    with open(IMPORTED_THEMES_PATH, 'w', encoding='utf-8') as f:
        json.dump(themes, f, indent=2)

def delete_imported_theme(theme_id):
    themes = load_imported_themes()
    if theme_id in themes:
        del themes[theme_id]
        with open(IMPORTED_THEMES_PATH, 'w', encoding='utf-8') as f:
            json.dump(themes, f, indent=2)

def clear_imported_themes():
    """Used by Factory Reset Theme Cache -- wipes every host-persisted
    imported theme, not just localStorage, so a reset actually resets."""
    if os.path.exists(IMPORTED_THEMES_PATH):
        os.remove(IMPORTED_THEMES_PATH)

def _themes_dialog_dir():
    root = os.path.dirname(os.path.realpath(__file__))
    themes_dir = os.path.join(root, 'resources', 'themes')
    return themes_dir if os.path.isdir(themes_dir) else os.path.join(root, 'resources')

def export_theme_logic(file_type, content, default_name):
    app = adsk.core.Application.get()
    ui = app.userInterface
    fileDialog = ui.createFileDialog()
    fileDialog.title = 'Export Theme'
    if file_type == 'css':
        fileDialog.filter = 'CSS Files (*.css);;All Files (*.*)'
    else:
        fileDialog.filter = 'JSON Files (*.json);;All Files (*.*)'
    fileDialog.initialDirectory = _themes_dialog_dir()
    fileDialog.initialFilename = default_name
    if fileDialog.showSave() == adsk.core.DialogResults.DialogOK:
        try:
            with open(fileDialog.filename, 'w', encoding='utf-8') as f:
                f.write(content)
            ui.messageBox(f'Theme exported to {fileDialog.filename}')
        except Exception as e:
            ui.messageBox(f'Failed to save theme:\n{str(e)}')

def import_theme_logic(file_type):
    app = adsk.core.Application.get()
    ui = app.userInterface
    fileDialog = ui.createFileDialog()
    fileDialog.title = 'Import Theme'
    if file_type == 'css':
        fileDialog.filter = 'CSS Files (*.css);;All Files (*.*)'
    else:
        fileDialog.filter = 'JSON Files (*.json);;All Files (*.*)'
    fileDialog.initialDirectory = _themes_dialog_dir()
    if fileDialog.showOpen() == adsk.core.DialogResults.DialogOK:
        try:
            with open(fileDialog.filename, 'r', encoding='utf-8') as f:
                content = f.read()
            return json.dumps({"file_type": file_type, "content": content})
        except Exception as e:
            ui.messageBox(f'Failed to read theme:\n{str(e)}')
    return None

# General-purpose host-side settings file (palette geometry, and anything
# else added later). Per-machine, gitignored -- separate from
# imported_themes.json, which is theme-import-specific.
CONFIG_PATH = os.path.join(os.path.dirname(os.path.realpath(__file__)), 'config.json')

def _load_config():
    try:
        with open(CONFIG_PATH, 'r', encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}

def _save_config(updates):
    config_data = _load_config()
    config_data.update(updates)
    try:
        with open(CONFIG_PATH, 'w', encoding='utf-8') as f:
            json.dump(config_data, f, indent=2)
    except OSError:
        pass

def _save_palette_geometry(palette):
    # Fusion's Palette has no resize/move event -- width/height/left/top/
    # dockingState are only readable on demand, so this is called at the two
    # points the palette's lifecycle actually gives us: the user closing it
    # and the add-in being stopped (right before palette.deleteMe()).
    try:
        _save_config({'palette_geometry': {
            'width': palette.width,
            'height': palette.height,
            'left': palette.left,
            'top': palette.top,
            'docking_state': int(palette.dockingState),
        }})
    except RuntimeError:
        pass

def _restore_palette_geometry(palette):
    geometry = _load_config().get('palette_geometry', {})
    try:
        if 'left' in geometry:
            palette.left = geometry['left']
        if 'top' in geometry:
            palette.top = geometry['top']
        if 'docking_state' in geometry:
            palette.dockingState = geometry['docking_state']
    except RuntimeError:
        pass

def get_design():
    app = adsk.core.Application.get()
    return app.activeProduct

def scan_model():
    """Scans for nameText sketch and BG groups."""
    design = get_design()
    if not design: return json.dumps({"error": "No design", "addin_version": ADDIN_VERSION, "imported_themes": load_imported_themes()})
    
    # 1. Find Text Info
    text_val = ""
    height_val = 10.0 
    
    root = design.rootComponent
    sk = root.sketches.itemByName(SKETCH_NAME)
    
    if sk and sk.sketchTexts.count > 0:
        txt_ent = sk.sketchTexts.item(0)
        text_val = txt_ent.text
        # Convert cm to mm for UI
        height_val = txt_ent.height * 10 

    # 2. Find Background Groups
    bg_groups = []
    timeline = design.timeline
    
    for group in timeline.timelineGroups:
        if group.name.startswith(GROUP_PREFIX):
            bg_groups.append({
                "name": group.name,
                "isActive": not group.isSuppressed
            })

    # 3. Get Last Folder
    last_folder = ""
    attr = root.attributes.itemByName(ATTR_GROUP, ATTR_FOLDER)
    if attr: 
        last_folder = attr.value.replace('\\', '/')

    return json.dumps({
        "current_text": text_val,
        "current_height": height_val,
        "bg_groups": bg_groups,
        "saved_folder": last_folder,
        "addin_version": ADDIN_VERSION,
        "imported_themes": load_imported_themes()
    })

def update_text_entity(new_text, new_height_mm):
    design = get_design()
    root = design.rootComponent
    sk = root.sketches.itemByName(SKETCH_NAME)
    
    if sk and sk.sketchTexts.count > 0:
        txt_ent = sk.sketchTexts.item(0)
        txt_ent.text = new_text
        try:
            h_cm = float(new_height_mm) / 10.0
            txt_ent.height = h_cm
        except:
            pass 

def set_active_bg(target_name):
    design = get_design()
    timeline = design.timeline
    
    for group in timeline.timelineGroups:
        if group.name.startswith(GROUP_PREFIX):
            should_suppress = (group.name != target_name)
            if group.isSuppressed != should_suppress:
                group.isSuppressed = should_suppress
                
    return scan_model()

def pick_folder_dialog():
    ui = adsk.core.Application.get().userInterface
    folderDlg = ui.createFolderDialog()
    folderDlg.title = 'Select Export Folder'
    
    dialogResult = folderDlg.showDialog()
    if dialogResult == adsk.core.DialogResults.DialogOK:
        safe_path = folderDlg.folder.replace('\\', '/')
        design = get_design()
        design.rootComponent.attributes.add(ATTR_GROUP, ATTR_FOLDER, safe_path)
        return safe_path
    return ""

def load_saved_settings():
    pass

def export_files(folder_path, formats, base_filename, palette):
    """Exports files and shows a summary message box."""
    app = adsk.core.Application.get()
    ui = app.userInterface
    design = app.activeProduct
    exportMgr = design.exportManager
    root = design.rootComponent
    
    # 1. Validation: Check if any format is selected
    if not formats or len(formats) == 0:
        ui.messageBox("Please select one or more output file formats.", "Export Warning")
        return

    # 2. Validation: Check Folder
    if not os.path.exists(folder_path):
        ui.messageBox("Error: Output folder not found.", "Export Error")
        return

    safe_name = "".join([c for c in base_filename if c.isalpha() or c.isdigit() or c in " ._-"]).strip()
    if not safe_name: safe_name = "Ornament"

    exported_files = []
    
    try:
        # STL
        if 'stl' in formats:
            fname = safe_name + ".stl"
            path = os.path.join(folder_path, fname)
            stlOptions = exportMgr.createSTLExportOptions(root, path)
            stlOptions.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementHigh
            stlOptions.isBinaryFormat = True
            exportMgr.execute(stlOptions)
            exported_files.append(fname)

        # 3MF
        if '3mf' in formats:
            fname = safe_name + ".3mf"
            path = os.path.join(folder_path, fname)
            thremfOptions = exportMgr.createC3MFExportOptions(root, path)
            exportMgr.execute(thremfOptions)
            exported_files.append(fname)

        # STEP
        if 'step' in formats:
            fname = safe_name + ".step"
            path = os.path.join(folder_path, fname)
            stepOptions = exportMgr.createSTEPExportOptions(path, root)
            exportMgr.execute(stepOptions)
            exported_files.append(fname)
            
        # Reset Palette Status (Optional visual cleanup)
        if palette:
            palette.sendInfoToHTML('export_complete', "Ready")
            adsk.doEvents()

        # Build Success Message
        msg = "Export Successful!\n\nFiles created:\n"
        for f in exported_files:
            msg += f"- {f}\n"
        
        msg += f"\nExported to:\n{folder_path}"
        
        ui.messageBox(msg, "Ornament Export")

    except:
        ui.messageBox('Failed:\n{}'.format(traceback.format_exc()))