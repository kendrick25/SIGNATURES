import { createIcons as lucideCreateIcons, icons } from 'lucide';
import { currentLang, UIConfig, I18nContent, setDynamicRefs, customColors, favoriteColors, State, setLang, container, history, redoStack } from '@/scripts/state';

// ... (skipping i18n and UI_CONFIG constant definitions which are huge)


export const i18n: I18nContent = {
    es: {
        drawMode: "Dibujar (P)",
        selectMode: "Seleccionar (V)",
        transformMode: "Transformar (T)",
        panMode: "Mover el espacio (H)",
        undo: "Deshacer",
        redo: "Rehacer",
        clear: "Limpiar",
        export: "Exportar",
        import: "Importar",
        importModalTitle: "Importar imagen",
        importDrop: "Arrastra una imagen aquí o haz clic para elegirla",
        importFormats: "PNG, JPG, WEBP, SVG, HEIC, AVIF, GIF o BMP, hasta {size} MB",
        importLoading: "Leyendo la imagen…",
        importTooLarge: "La imagen supera los {size} MB",
        importUnreadable: "No se pudo leer este archivo como imagen",
        importRetry: "Arrastra otra imagen o haz clic para elegirla",
        importReplace: "Elegir otra imagen",
        importMode: "Al importar",
        importOriginal: "Mantener original",
        importOriginalHint: "La imagen se coloca tal como es. Puedes moverla, girarla y escalarla.",
        importVector: "Convertir en vectores",
        importVectorHint: "Sigue la imagen con la mayor precisión, sin nada que ajustar. Cada figura queda como una forma que puedes mover y cambiar de color.",
        importVectorLabel: "Vectores",
        importSize: "Tamaño en la hoja",
        importOneStroke: "1 forma",
        importStrokes: "{count} formas",
        importTooManyStrokes: "Demasiado detalle: solo las {count} formas más grandes",
        importTracing: "Buscando las formas…",
        importTraceError: "No se pudieron obtener las formas de esta imagen",
        importInk: "Color de las formas",
        importInkOriginal: "Original",
        importInkPanel: "Del panel",
        importOriginalInkHidden: "Algún color original casi no se distingue sobre esta hoja. Se importará tal como es.",
        importPanelInkHidden: "El color del panel casi no se distingue sobre esta hoja.",
        importColors: "Colores detectados",
        importColorsHint: "Pulsa un color para quitar sus partes.",
        importNoInk: "No se encontraron formas en esta imagen",
        importAllRemoved: "Has quitado todos los colores",
        confirmImport: "Importar a la hoja",
        toastPictureImported: "Imagen importada",
        toastVectorImported: "Formas importadas: {count}",
        copyPng: "Copiar PNG al Portapapeles",
        downloadPng: "Descargar como PNG",
        downloadSvg: "Descargar como SVG",
        downloadJpg: "Descargar como JPG",
        downloadWebp: "Descargar como WEBP",
        copyBase64Png: "Copiar PNG como Base64",
        copyBase64Svg: "Copiar SVG como Base64",
        copyBase64Jpg: "Copiar JPG como Base64",
        copyBase64Webp: "Copiar WEBP como Base64",
        exportSettings: "Configuración de exportación",
        quality: "Calidad",
        dpi: "Resolución",
        panelTitle: "Ajustes",
        stroke: "Trazo",
        natural: "Natural",
        marker: "Marcador",
        pen: "Pluma",
        brush: "Pincel",
        fine: "Fino",
        preview: "Previsualización",
        color: "Color",
        opacity: "Opacidad",
        thickness: "Grosor",
        canvas: "Lienzo",
        normal: "Normal",
        medium: "Medio",
        large: "Grande",
        width: "Ancho",
        height: "Alto",
        zoom: "Zoom",
        fullscreen: "Pantalla completa",
        darkMode: "Modo oscuro",
        language: "Idioma",
        recenter: "Centrar lienzo",
        autoAdjust: "Ajustar automáticamente",
        canvasHint: "Dibuja tu firma aquí",
        canvasHintSub: "Con ratón, dedo o tableta digital",
        toastSignFirst: "Por favor, firma primero",
        toastStrokesCopied: "Trazos copiados",
        toastStrokesPasted: "Trazos pegados",
        toastDownloaded: "{format} descargado",
        toastImageCopied: "Imagen copiada",
        toastSvgCopied: "Código SVG copiado",
        toastBase64Copied: "Código Base64 copiado",
        toastExportError: "No se pudo exportar la firma",
        toastCopyError: "No se pudo copiar al portapapeles",
        transformation: "Transformación",
        rotateL: "Girar a la izquierda",
        rotateR: "Girar a la derecha",
        flipH: "Reflejo horizontal",
        flipV: "Reflejo vertical",
        scale: "Escalar",
        float: "Flotar",
        dock: "Fijar",
        workspaceTitle: "Crear una firma vectorial",
        settings: "Configuración",
        backgroundColor: "Color de fondo",
        borderRadius: "Radio de borde",
        borderType: "Tipo de borde",
        borderColor: "Color de borde",
        borderWidth: "Grosor de borde",
        borderOffset: "Separación de borde",
        solid: "Sólido",
        dashed: "Guiones",
        dotted: "Puntos",
        borderSpacing: "Espaciado de borde",
        toastMaxFavorites: "Máximo 4 favoritos permitidos",
        exportModalTitle: "Exportar firma",
        exportModalSub: "Ajusta los parámetros antes de finalizar",
        confirmExport: "Exportar ahora",
        confirmCopy: "Copiar al portapapeles",
        format: "Formato",
        action: "Acción",
        clipOutOfBounds: "Recortar trazos fuera del lienzo",
        viewClipOutOfBounds: "Ocultar trazos fuera del lienzo",
        copyImage: "Copiar imagen",
        copyBase64: "Copiar Base64",
        download: "Descargar",
        uniform: "Trazo uniforme",
        steadiness: "Corrección de temblores",
        smoothing: "Suavizado de curvas",
        showGrid: "Ver cuadrícula",
        colorFilter: "Filtro de color",
        applyFilter: "Habilitar filtro de color",
        appName: "Firmas",
        pageSign: "Firmar",
        pageConvert: "Convertir",
        togglePanel: "Ajustes (M)",
        close: "Cerrar",
        increase: "Aumentar",
        decrease: "Disminuir",
        none: "Ninguno",
        transparent: "Transparente",
        customColor: "Color personalizado",
        colorPickerTitle: "Color personalizado",
        addFavorite: "Añadir a favoritos",
        favorites: "Favoritos",
        applyColor: "Aplicar color",
        transformHint: "Selecciona un trazo para girarlo, reflejarlo o escalarlo.",
        backgroundOpacity: "Opacidad del fondo",
        borderOpacity: "Opacidad del borde",
        dpiOriginal: "Original",
        extraScale: "Escala extra",
        safeMargin: "Margen de seguridad",
        base64Output: "Código Base64",
        selectedStrokes: "Trazos seleccionados"
    },
    en: {
        drawMode: "Draw (P)",
        selectMode: "Select (V)",
        transformMode: "Transform (T)",
        panMode: "Pan the workspace (H)",
        undo: "Undo",
        redo: "Redo",
        clear: "Clear",
        export: "Export",
        import: "Import",
        importModalTitle: "Import image",
        importDrop: "Drag an image here or click to choose it",
        importFormats: "PNG, JPG, WEBP, SVG, HEIC, AVIF, GIF or BMP, up to {size} MB",
        importLoading: "Reading the image…",
        importTooLarge: "The image is larger than {size} MB",
        importUnreadable: "This file could not be read as an image",
        importRetry: "Drag another image or click to choose it",
        importReplace: "Choose another image",
        importMode: "When importing",
        importOriginal: "Keep original",
        importOriginalHint: "The image is placed as it is. You can move, rotate and scale it.",
        importVector: "Convert to vectors",
        importVectorHint: "Follows the image as closely as possible, with nothing to adjust. Each figure becomes a shape you can move and recolor.",
        importVectorLabel: "Vectors",
        importSize: "Size on the sheet",
        importOneStroke: "1 shape",
        importStrokes: "{count} shapes",
        importTooManyStrokes: "Too much detail: only the {count} largest shapes",
        importTracing: "Finding the shapes…",
        importTraceError: "The shapes of this image could not be obtained",
        importInk: "Shape color",
        importInkOriginal: "Original",
        importInkPanel: "From the panel",
        importOriginalInkHidden: "An original color is hard to see on this sheet. It will be imported as it is.",
        importPanelInkHidden: "The panel color is hard to see on this sheet.",
        importColors: "Detected colors",
        importColorsHint: "Press a color to remove its parts.",
        importNoInk: "No shapes were found in this image",
        importAllRemoved: "You removed every color",
        confirmImport: "Import to the sheet",
        toastPictureImported: "Image imported",
        toastVectorImported: "Shapes imported: {count}",
        copyPng: "Copy PNG to Clipboard",
        downloadPng: "Download as PNG",
        downloadSvg: "Download as SVG",
        downloadJpg: "Download as JPG",
        downloadWebp: "Download as WEBP",
        copyBase64Png: "Copy PNG as Base64",
        copyBase64Svg: "Copy SVG as Base64",
        copyBase64Jpg: "Copy JPG as Base64",
        copyBase64Webp: "Copy WEBP as Base64",
        exportSettings: "Export settings",
        quality: "Quality",
        dpi: "Resolution",
        panelTitle: "Settings",
        stroke: "Stroke",
        natural: "Natural",
        marker: "Marker",
        pen: "Pen",
        brush: "Brush",
        fine: "Fine",
        preview: "Preview",
        color: "Color",
        opacity: "Opacity",
        thickness: "Thickness",
        canvas: "Canvas",
        normal: "Normal",
        medium: "Medium",
        large: "Large",
        width: "Width",
        height: "Height",
        zoom: "Zoom",
        fullscreen: "Full screen",
        darkMode: "Dark mode",
        language: "Language",
        recenter: "Center canvas",
        autoAdjust: "Auto adjust",
        canvasHint: "Draw your signature here",
        canvasHintSub: "With a mouse, finger or pen tablet",
        toastSignFirst: "Please sign first",
        toastStrokesCopied: "Strokes copied",
        toastStrokesPasted: "Strokes pasted",
        toastDownloaded: "{format} downloaded",
        toastImageCopied: "Image copied",
        toastSvgCopied: "SVG code copied",
        toastBase64Copied: "Base64 code copied",
        toastExportError: "The signature could not be exported",
        toastCopyError: "Could not copy to the clipboard",
        transformation: "Transform",
        rotateL: "Rotate left",
        rotateR: "Rotate right",
        flipH: "Flip horizontally",
        flipV: "Flip vertically",
        scale: "Scale",
        float: "Float",
        dock: "Dock",
        workspaceTitle: "Create a vector signature",
        settings: "Preferences",
        backgroundColor: "Background color",
        borderRadius: "Border radius",
        borderType: "Border type",
        borderColor: "Border color",
        borderWidth: "Border width",
        borderOffset: "Border inset",
        solid: "Solid",
        dashed: "Dashed",
        dotted: "Dotted",
        borderSpacing: "Border spacing",
        toastMaxFavorites: "Maximum 4 favorites allowed",
        exportModalTitle: "Export signature",
        exportModalSub: "Adjust parameters before finishing",
        confirmExport: "Export now",
        confirmCopy: "Copy to clipboard",
        format: "Format",
        action: "Action",
        clipOutOfBounds: "Clip strokes outside the canvas",
        viewClipOutOfBounds: "Hide strokes outside the canvas",
        copyImage: "Copy image",
        copyBase64: "Copy Base64",
        download: "Download",
        uniform: "Uniform stroke",
        steadiness: "Tremor correction",
        smoothing: "Curve smoothing",
        showGrid: "Show grid",
        colorFilter: "Color filter",
        applyFilter: "Enable color filter",
        appName: "Signatures",
        pageSign: "Sign",
        pageConvert: "Convert",
        togglePanel: "Settings (M)",
        close: "Close",
        increase: "Increase",
        decrease: "Decrease",
        none: "None",
        transparent: "Transparent",
        customColor: "Custom color",
        colorPickerTitle: "Custom color",
        addFavorite: "Add to favorites",
        favorites: "Favorites",
        applyColor: "Apply color",
        transformHint: "Select a stroke to rotate, flip or scale it.",
        backgroundOpacity: "Background opacity",
        borderOpacity: "Border opacity",
        dpiOriginal: "Original",
        extraScale: "Extra scale",
        safeMargin: "Safety margin",
        base64Output: "Base64 code",
        selectedStrokes: "Selected strokes"
    }
};

export const UI_CONFIG: UIConfig = {
    modes: [
        { id: 'draw', icon: 'Pencil', titleKey: 'drawMode', shortcut: 'P' },
        { id: 'select', icon: 'MousePointer2', titleKey: 'selectMode', shortcut: 'V' },
        { id: 'transform', icon: 'Move', titleKey: 'transformMode', shortcut: 'T' },
        { id: 'pan', icon: 'Hand', titleKey: 'panMode', shortcut: 'H' }
    ],
    tools: [
        { id: 'undoBtn', icon: 'Undo', i18nKey: 'undo', disabled: true },
        { id: 'redoBtn', icon: 'Redo', i18nKey: 'redo', disabled: true },
        { id: 'clearBtn', icon: 'Trash2', i18nKey: 'clear' }
    ],
    strokePresets: [
        { id: 'fine', preset: 'fine', key: 'fine' },
        { id: 'natural', preset: 'natural', key: 'natural' },
        { id: 'marker', preset: 'marker', key: 'marker' },
        { id: 'pen', preset: 'pen', key: 'pen' },
        { id: 'brush', preset: 'brush', key: 'brush' }
    ],
    colors: [
        { color: 'transparent', label: 'none' },
        { color: '#ffffff', active: true },
        { color: '#6366f1' },
        { color: '#06b6d4' },
        { color: '#000000', border: true }
    ],
    canvasPresets: [
        { id: 'normal', size: 'normal', key: 'normal', width: 836, height: 400 },
        { id: 'medium', size: 'medium', key: 'medium', width: 1200, height: 600 },
        { id: 'large', size: 'large', key: 'large', width: 1600, height: 800 }
    ],
    languages: [
        { id: 'es', label: 'ES', active: true },
        { id: 'en', label: 'EN' }
    ],
    exportOptions: [],
    settings: [
        { id: 'fullscreenRow', i18nKey: 'fullscreen', type: 'button', btnId: 'fullscreenBtn', icon: 'Maximize' },
        { id: 'darkModeRow', i18nKey: 'darkMode', type: 'toggle', toggleId: 'darkModeToggle' },
        { id: 'languageRow', i18nKey: 'language', type: 'container', class: 'panel-lang-container' }
    ]
};

export function renderUIComponents() {
    renderModes();
    renderTools();
    renderExportOptions();
    renderStrokePresets();
    renderColorPicker('colorPicker');
    renderColorPicker('canvasBgPicker');
    renderColorPicker('canvasBorderColorPicker');
    renderColorPicker('converterColorPicker');
    renderCanvasPresets();
    renderSettings();
    renderLanguageButtons();

    // Initial icon creation
    createIcons();
}

export function createIcons() {
    try {
        if (typeof lucideCreateIcons === 'function') {
            lucideCreateIcons({ icons });
        } else {
            console.warn("Lucide createIcons is not a function:", lucideCreateIcons);
        }
    } catch (e) {
        console.error("Failed to create icons:", e);
    }
}

function renderModes() {
    const container = document.getElementById('modeToggle');
    if (!container) return;
    const lang = currentLang as keyof I18nContent;

    container.innerHTML = UI_CONFIG.modes.map(mode => `
        <button type="button" class="preset-btn ${mode.id === State.currentMode ? 'active' : ''}"
                data-mode="${mode.id}"
                aria-pressed="${mode.id === State.currentMode}"
                title="${i18n[lang] ? i18n[lang][mode.titleKey] : mode.id}" aria-label="${i18n[lang] ? i18n[lang][mode.titleKey] : mode.id}">
            <i data-lucide="${mode.icon}"></i>
        </button>
    `).join('');
}

const isToolDisabled = (id: string) =>
    (id === 'undoBtn' && history.length === 0) || (id === 'redoBtn' && redoStack.length === 0);

function renderTools() {
    const container = document.getElementById('historyTools');
    if (!container) return;
    const lang = currentLang as keyof I18nContent;

    container.innerHTML = UI_CONFIG.tools.map(tool => `
        <button class="header-tool-btn" 
                id="${tool.id}" 
                title="${(i18n[lang] && i18n[lang][tool.i18nKey]) ? i18n[lang][tool.i18nKey] : tool.id}" aria-label="${(i18n[lang] && i18n[lang][tool.i18nKey]) ? i18n[lang][tool.i18nKey] : tool.id}"
                ${isToolDisabled(tool.id) ? 'disabled' : ''}>
            <i data-lucide="${tool.icon}"></i>
        </button>
    `).join('');
}

function renderExportOptions() {
    const container = document.querySelector('#exportDropdown .dropdown-menu');
    if (!container) return;
    const lang = currentLang as keyof I18nContent;

    container.innerHTML = UI_CONFIG.exportOptions.map(opt => `
        <button class="dropdown-item" id="${opt.id}">
            <i data-lucide="${opt.icon}"></i>
            <span data-i18n="${opt.i18nKey}">${i18n[lang] ? i18n[lang][opt.i18nKey] : opt.id}</span>
        </button>
    `).join('');
}

function renderStrokePresets() {
    const container = document.getElementById('strokeTypePresets');
    if (!container) return;
    const lang = currentLang as keyof I18nContent;

    container.innerHTML = UI_CONFIG.strokePresets.map(preset => `
        <button class="preset-btn ${preset.id === State.currentStrokeType ? 'active' : ''}" 
                data-preset="${preset.id}" 
                id="btn${preset.id.charAt(0).toUpperCase() + preset.id.slice(1)}"
                data-i18n="${preset.key}">
            ${i18n[lang] ? i18n[lang][preset.key] : preset.id}
        </button>
    `).join('');
}

export const translate = (key: string) => i18n[currentLang]?.[key] ?? key;

export function renderColorPicker(containerId: string) {
    const containerEl = document.getElementById(containerId);
    if (!containerEl) return;

    let currentVal = customColors[containerId];
    if (!currentVal) {
        if (containerId === 'colorPicker') currentVal = State.lastBaseColor;
        else if (containerId === 'canvasBgPicker') currentVal = container?.dataset.bgColor || 'transparent';
        else if (containerId === 'canvasBorderColorPicker') currentVal = State.currentCanvasBorderColor;
    }

    // Transparent ink would leave strokes that nobody can see
    const transparentDot = containerId === 'colorPicker' ? '' : `
        <button type="button" class="color-dot is-transparent ${currentVal === 'transparent' ? 'active' : ''}"
                data-color="transparent" title="${translate('transparent')}" aria-label="${translate('transparent')}"></button>
    `;

    const favDots = favoriteColors.map(color => {
        const active = currentVal?.toLowerCase() === color.toLowerCase();
        return `
            <button type="button" class="color-dot ${active ? 'active' : ''}"
                    style="background: ${color}"
                    data-color="${color}" title="${color}" aria-label="${color}"></button>
        `;
    }).join('');

    const customColor = customColors[containerId];
    const customDotHtml = customColor ? `
        <button type="button" class="color-dot custom-selected-dot active" style="background: ${customColor}" data-color="${customColor}" title="${customColor}" aria-label="${customColor}"></button>
    ` : `
        <button type="button" class="color-dot custom-selected-dot hidden" data-color="" aria-label="${translate('customColor')}"></button>
    `;

    containerEl.innerHTML = `
        ${transparentDot}
        ${favDots}
        ${customDotHtml}
        <button type="button" class="custom-color-btn" title="${translate('customColor')}" aria-label="${translate('customColor')}">
            <i data-lucide="plus"></i>
        </button>
    `;
}

function renderCanvasPresets() {
    const container = document.getElementById('canvasSizePresets');
    if (!container) return;
    const lang = currentLang as keyof I18nContent;

    container.innerHTML = UI_CONFIG.canvasPresets.map(preset => `
        <button class="preset-btn" 
                data-size="${preset.size}" 
                data-i18n="${preset.key}">
            ${i18n[lang] ? i18n[lang][preset.key] : preset.id}
        </button>
    `).join('');
    syncCanvasPresets();
}

/** Marks the size preset that matches the sheet, if any. */
export function syncCanvasPresets() {
    if (!container) return;
    const width = parseFloat(container.style.width), height = parseFloat(container.style.height);
    document.querySelectorAll<HTMLElement>('#canvasSizePresets .preset-btn').forEach(btn => {
        const preset = UI_CONFIG.canvasPresets.find(p => p.size === btn.dataset.size);
        btn.classList.toggle('active', preset?.width === width && preset?.height === height);
    });
}

function renderLanguageButtons() {
    const containers = document.querySelectorAll('.panel-lang-container');
    const html = UI_CONFIG.languages.map(lang => `
        <button class="lang-btn ${lang.id === State.currentLang ? 'active' : ''}" 
                data-lang="${lang.id}">
            ${lang.label}
        </button>
    `).join('');

    containers.forEach(c => c.innerHTML = html);
}

function renderSettings() {
    const container = document.querySelector('.panel-config-group');
    if (!container) return;
    const lang = currentLang as keyof I18nContent;
    const isDark = document.body.classList.contains('dark-mode') || !document.body.classList.contains('light-mode');

    container.innerHTML = UI_CONFIG.settings.map(s => {
        let control = '';
        if (s.type === 'button') {
            control = `<button type="button" class="panel-toggle-btn" id="${s.btnId}" aria-label="${translate(s.i18nKey)}"><i data-lucide="${document.fullscreenElement ? 'minimize' : s.icon}"></i></button>`;
        } else if (s.type === 'toggle') {
            const checked = (s.id === 'darkModeRow' && isDark) ? 'checked' : '';
            control = `<label class="toggle-switch"><input type="checkbox" id="${s.toggleId}" aria-label="${translate(s.i18nKey)}" ${checked}><span class="slider"></span></label>`;
        } else if (s.type === 'container') {
            control = `<div class="${s.class}"></div>`;
        }

        return `
            <div class="settings-row" id="${s.id}">
                <span class="settings-label" data-i18n="${s.i18nKey}">${(i18n[lang] && i18n[lang][s.i18nKey]) ? i18n[lang][s.i18nKey] : s.i18nKey}</span>
                ${control}
            </div>
        `;
    }).join('');
}

export function updateGlobalReferences() {
    setDynamicRefs({
        colorDots: document.querySelectorAll('.color-dot'),
        strokeTypeBtns: document.querySelectorAll('#strokeTypePresets .preset-btn'),
        modeBtns: document.querySelectorAll('#modeToggle .preset-btn')
    });
}

export function updateLanguage(lang: string) {
    setLang(lang);
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n');
        if (key && i18n[lang] && i18n[lang][key]) {
            if (el.tagName === 'INPUT' && (el as HTMLInputElement).placeholder) {
                (el as HTMLInputElement).placeholder = i18n[lang][key];
            } else {
                el.textContent = i18n[lang][key];
            }
        }
    });
    document.querySelectorAll('[data-i18n-title]').forEach(el => {
        const label = i18n[lang]?.[el.getAttribute('data-i18n-title')!];
        if (!label) return;
        el.setAttribute('title', label);
        el.setAttribute('aria-label', label);
    });
}
