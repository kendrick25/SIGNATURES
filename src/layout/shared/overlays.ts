export const OverlaysHTML = `
    <!-- Dropdowns & Overlays -->
    <div class="settings-dropdown" id="settingsMenu">
        <h2 class="settings-header" data-i18n="settings">Configuración</h2>
        <div class="panel-config-group" id="config-group"></div>
    </div>

    <div class="toast" id="toast" role="status" aria-live="polite"></div>

    <!-- Floating Advanced Color Picker -->
    <div id="advancedColorPicker" class="floating-window hidden" role="dialog" aria-labelledby="colorPickerTitle" tabindex="-1">
        <div class="window-header">
            <h2 id="colorPickerTitle" data-i18n="colorPickerTitle">Color personalizado</h2>
            <div class="header-actions">
                <button type="button" class="icon-btn" id="addFavoriteBtn" title="Añadir a favoritos" aria-label="Añadir a favoritos" data-i18n-title="addFavorite">
                    <i data-lucide="star"></i>
                </button>
                <button type="button" class="close-btn" id="closeAdvancedPicker" title="Cerrar" aria-label="Cerrar" data-i18n-title="close">
                    <i data-lucide="x"></i>
                </button>
            </div>
        </div>
        <div class="window-content">
            <div class="picker-main">
                <canvas id="colorCanvas" width="200" height="200"></canvas>
                <div id="colorCursor"></div>
            </div>
            <div class="picker-controls">
                <div class="hue-slider-container">
                    <input type="range" id="hueSlider" min="0" max="360" step="1" value="0" aria-label="Tono">
                </div>

                <div class="favorites-section">
                    <span class="section-label" data-i18n="favorites">Favoritos</span>
                    <div id="advancedFavorites" class="favorites-grid">
                        <!-- Favorites dots injected here -->
                    </div>
                </div>

                <div class="rgb-inputs">
                    <div class="rgb-field">
                        <label class="section-label" for="rInput">R</label>
                        <div class="custom-number-input">
                            <input type="number" id="rInput" min="0" max="255" value="255">
                            <div class="input-arrows">
                                <button type="button" class="arrow-up" aria-label="Aumentar"><i data-lucide="chevron-up"></i></button>
                                <button type="button" class="arrow-down" aria-label="Disminuir"><i data-lucide="chevron-down"></i></button>
                            </div>
                        </div>
                    </div>
                    <div class="rgb-field">
                        <label class="section-label" for="gInput">G</label>
                        <div class="custom-number-input">
                            <input type="number" id="gInput" min="0" max="255" value="0">
                            <div class="input-arrows">
                                <button type="button" class="arrow-up" aria-label="Aumentar"><i data-lucide="chevron-up"></i></button>
                                <button type="button" class="arrow-down" aria-label="Disminuir"><i data-lucide="chevron-down"></i></button>
                            </div>
                        </div>
                    </div>
                    <div class="rgb-field">
                        <label class="section-label" for="bInput">B</label>
                        <div class="custom-number-input">
                            <input type="number" id="bInput" min="0" max="255" value="0">
                            <div class="input-arrows">
                                <button type="button" class="arrow-up" aria-label="Aumentar"><i data-lucide="chevron-up"></i></button>
                                <button type="button" class="arrow-down" aria-label="Disminuir"><i data-lucide="chevron-down"></i></button>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="hex-input-group">
                    <label class="section-label" for="hexInput">HEX</label>
                    <input type="text" id="hexInput" value="#FF0000">
                    <div id="currentColorPreview"></div>
                </div>
                <button type="button" id="applyAdvancedColor" class="apply-btn" data-i18n="applyColor">Aplicar color</button>
            </div>
        </div>
    </div>
`;
