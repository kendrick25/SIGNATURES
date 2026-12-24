export const ControlsHTML = `
    <div class="header-sub-row controls-header">
        <button type="button" class="header-tool-btn" id="workspaceToggle" title="Ajustes (M)" aria-label="Ajustes (M)" data-i18n-title="togglePanel" aria-controls="sidePanel" aria-expanded="false">
            <i data-lucide="sliders-horizontal"></i>
        </button>
        <div class="header-separator"></div>
        <div class="tool-group" id="modeToggle"></div>
        <div class="header-separator"></div>
        <button type="button" class="header-tool-btn" id="centerCanvasBtn" title="Centrar lienzo" aria-label="Centrar lienzo" data-i18n-title="recenter">
            <i data-lucide="focus"></i>
        </button>
        <button type="button" class="header-tool-btn" id="autoAdjustBtn" title="Ajustar automáticamente" aria-label="Ajustar automáticamente" data-i18n-title="autoAdjust">
            <i data-lucide="maximize"></i>
        </button>
        <div class="header-sub-spacing"></div>
        <div class="tool-group" id="historyTools"></div>
        <button type="button" class="btn-primary" id="exportMainBtn">
            <i data-lucide="download"></i>
            <span data-i18n="export">Exportar</span>
        </button>
        <button type="button" class="btn-secondary" id="importMainBtn">
            <i data-lucide="upload"></i>
            <span data-i18n="import">Importar</span>
        </button>
    </div>
`;
