import { rangeField, stepperField, swatchField, toggleField } from '../shared/fields';

const strokeGroup = `
    <section class="panel-group" id="groupStroke">
        <h3 class="panel-group-title" data-i18n="stroke">Trazo</h3>
        <div class="panel-sub-group">
            <div class="stroke-presets-container" id="strokeTypePresets"></div>
            <div class="stroke-preview-container">
                <canvas id="strokePreviewCanvas" aria-hidden="true"></canvas>
            </div>
            ${swatchField({ id: 'colorPicker', label: 'Color', i18nKey: 'color' })}
            ${stepperField({
                label: 'Grosor', i18nKey: 'thickness', inputId: 'thicknessVal', scrubId: 'thicknessScrubArea',
                decreaseId: 'decWidth', increaseId: 'incWidth', value: 2.5, step: 0.1, min: 0.1, max: 20,
                slider: { id: 'thicknessSlider', min: 0.1, max: 20, step: 0.1 }
            })}
            ${rangeField({ id: 'alphaSlider', valueId: 'alphaVal', label: 'Opacidad', i18nKey: 'opacity', min: 0, max: 1, step: 0.05, value: 1, display: '100%' })}
            ${rangeField({ id: 'smoothingSlider', valueId: 'smoothingVal', label: 'Suavizado de curvas', i18nKey: 'smoothing', min: 0, max: 1, step: 0.05, value: 0.6, display: '60%' })}
            ${rangeField({ id: 'colorQualitySlider', valueId: 'colorQualityVal', label: 'Intensidad de color', i18nKey: 'colorQuality', min: 0.5, max: 2, step: 0.1, value: 1, display: '100%' })}
            ${toggleField({ id: 'uniformToggle', label: 'Trazo uniforme', i18nKey: 'uniform' })}
        </div>
    </section>
`;

const transformButton = (id: string, icon: string, title: string, i18nKey: string) => `
    <button type="button" class="btn-secondary" id="${id}" title="${title}" aria-label="${title}" data-i18n-title="${i18nKey}">
        <i data-lucide="${icon}"></i>
    </button>
`;

const transformGroup = `
    <section class="panel-group" id="groupTransform">
        <h3 class="panel-group-title" data-i18n="transformation">Transformación</h3>
        <div class="panel-sub-group">
            <p class="field-hint" id="transformHint" data-i18n="transformHint">Selecciona un trazo para girarlo, reflejarlo o escalarlo.</p>
            <div class="transform-controls-grid">
                ${transformButton('rotateLeftBtn', 'rotate-ccw', 'Girar a la izquierda', 'rotateL')}
                ${transformButton('rotateRightBtn', 'rotate-cw', 'Girar a la derecha', 'rotateR')}
                ${transformButton('flipHBtn', 'flip-horizontal', 'Reflejo horizontal', 'flipH')}
                ${transformButton('flipVBtn', 'flip-vertical', 'Reflejo vertical', 'flipV')}
            </div>
            ${stepperField({
                label: 'Escalar', i18nKey: 'scale', inputId: 'scaleVal', scrubId: 'scaleScrubArea',
                decreaseId: 'decScale', increaseId: 'incScale', value: 100, step: 1, unit: '%'
            })}
        </div>
    </section>
`;

const borderTypes = `
    <div class="panel-input-group">
        <span class="panel-input-label" data-i18n="borderType">Tipo de borde</span>
        <div class="stroke-presets-container" id="borderTypePresets">
            <button type="button" class="preset-btn active" data-border-type="none" data-i18n="none">Ninguno</button>
            <button type="button" class="preset-btn" data-border-type="solid" data-i18n="solid">Sólido</button>
            <button type="button" class="preset-btn" data-border-type="dashed" data-i18n="dashed">Guiones</button>
            <button type="button" class="preset-btn" data-border-type="dotted" data-i18n="dotted">Puntos</button>
        </div>
    </div>
`;

const radiusUnits = `
    <div class="unit-btns" id="radiusUnitToggle">
        <button type="button" class="unit-btn active" data-unit="px">px</button>
        <button type="button" class="unit-btn" data-unit="%">%</button>
    </div>
`;

const canvasGroup = `
    <section class="panel-group" id="groupCanvas">
        <h3 class="panel-group-title" data-i18n="canvas">Lienzo</h3>
        <div class="panel-sub-group">
            <div class="stroke-presets-container" id="canvasSizePresets"></div>
            ${stepperField({
                label: 'Ancho', i18nKey: 'width', inputId: 'canvasWidthVal', scrubId: 'widthScrubArea',
                decreaseId: 'decCanvasWidth', increaseId: 'incCanvasWidth', value: 836, min: 20, unit: 'px',
                slider: { id: 'widthSlider', min: 20, max: 2000, step: 10 }
            })}
            ${stepperField({
                label: 'Alto', i18nKey: 'height', inputId: 'canvasHeightVal', scrubId: 'heightScrubArea',
                decreaseId: 'decCanvasHeight', increaseId: 'incCanvasHeight', value: 400, min: 20, unit: 'px',
                slider: { id: 'heightSlider', min: 20, max: 1000, step: 10 }
            })}
            ${stepperField({
                label: 'Zoom', i18nKey: 'zoom', inputId: 'zoomVal', scrubId: 'zoomScrubArea',
                decreaseId: 'decZoom', increaseId: 'incZoom', value: 100, step: 1, min: 10, max: 500, unit: '%',
                slider: { id: 'zoomSlider', min: 10, max: 500, step: 1 }
            })}
            ${toggleField({ id: 'viewClipToggle', label: 'Ocultar trazos fuera del lienzo', i18nKey: 'viewClipOutOfBounds', checked: true })}
            ${toggleField({ id: 'gridToggle', label: 'Ver cuadrícula', i18nKey: 'showGrid', checked: true })}
            ${swatchField({ id: 'canvasBgPicker', label: 'Color de fondo', i18nKey: 'backgroundColor' })}
            ${rangeField({ id: 'bgOpacitySlider', valueId: 'bgOpacityVal', label: 'Opacidad del fondo', i18nKey: 'backgroundOpacity', min: 0, max: 100, step: 1, value: 100, display: '100%' })}
            ${borderTypes}
            ${swatchField({ id: 'canvasBorderColorPicker', label: 'Color de borde', i18nKey: 'borderColor' })}
            ${rangeField({ id: 'borderOpacitySlider', valueId: 'borderOpacityVal', label: 'Opacidad del borde', i18nKey: 'borderOpacity', min: 0, max: 100, step: 1, value: 100, display: '100%' })}
            ${rangeField({ id: 'borderWidthSlider', valueId: 'borderWidthVal', label: 'Grosor de borde', i18nKey: 'borderWidth', min: 0, max: 20, step: 1, value: 1, display: '1px' })}
            ${rangeField({ id: 'borderDashSlider', valueId: 'borderDashVal', groupId: 'borderDashGroup', label: 'Espaciado de borde', i18nKey: 'borderSpacing', min: 1, max: 50, step: 1, value: 4, display: '4px', disabled: true })}
            ${rangeField({ id: 'borderOffsetSlider', valueId: 'borderOffsetVal', groupId: 'borderOffsetGroup', label: 'Separación de borde', i18nKey: 'borderOffset', min: 0, max: 100, step: 1, value: 0, display: '0px' })}
            ${rangeField({ id: 'radiusSlider', valueId: 'radiusVal', label: 'Radio de borde', i18nKey: 'borderRadius', min: 0, max: 100, step: 1, value: 0, display: '0px', trailing: radiusUnits })}
        </div>
    </section>
`;

export const PanelHTML = `
    <!-- Left Side Control Panel -->
    <aside class="side-panel docked minimized" id="sidePanel" data-stored-width="320" aria-labelledby="sidePanelTitle">
        <div class="side-panel-main">
            <div class="side-panel-header">
                <h2 id="sidePanelTitle" data-i18n="panelTitle">Ajustes</h2>
            </div>
            <div class="side-panel-scroll-container" id="sidePanelContent">
                ${strokeGroup}
                ${transformGroup}
                ${canvasGroup}
            </div>
        </div>
        <!-- Left Sidebar Resizer on its RIGHT -->
        <div class="panel-resizer" id="sidePanelResizer"></div>
    </aside>
`;
