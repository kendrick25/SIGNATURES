import { rangeField, stepperControl, toggleField } from '../shared/fields';
import { previewModal } from './preview-modal';

const formats = ['PNG', 'JPG', 'WEBP', 'SVG', 'BMP', 'TIFF'];

const form = `
    <div class="panel-input-group">
        <span class="panel-input-label" data-i18n="format">Formato</span>
        <div class="export-format-selector" id="modalFormatSelector">
            ${formats.map((format, i) => `<button type="button" class="preset-btn${i === 0 ? ' active' : ''}" data-format="${format}">${format}</button>`).join('')}
        </div>
    </div>

    <div class="panel-input-group">
        <span class="panel-input-label" data-i18n="action">Acción</span>
        <div class="export-action-selector" id="modalActionSelector">
            <button type="button" class="preset-btn active" data-action="download" data-i18n="download">Descargar</button>
            <button type="button" class="preset-btn" data-action="copy" data-i18n="copyImage">Copiar imagen</button>
            <button type="button" class="preset-btn" data-action="base64" data-i18n="copyBase64">Copiar Base64</button>
        </div>
    </div>

    ${rangeField({ id: 'modalQualitySlider', valueId: 'modalQualityVal', groupId: 'modalQualityGroup', label: 'Calidad', i18nKey: 'quality', min: 10, max: 100, step: 1, value: 92, display: '92%' })}

    <div class="panel-input-group" id="modalDpiGroup">
        <label class="panel-input-label" for="modalDpiVal" data-i18n="dpi">Resolución</label>
        <div class="dpi-presets">
            <button type="button" class="preset-btn active" id="modalDpiDefault" data-i18n="dpiOriginal">Original</button>
            <button type="button" class="preset-btn" data-dpi="HD">HD</button>
            <button type="button" class="preset-btn" data-dpi="FHD">FHD</button>
            <button type="button" class="preset-btn" data-dpi="4K">4K</button>
            <button type="button" class="preset-btn" data-dpi="CUSTOM" id="modalDpiCustom">DPI</button>
        </div>
        ${stepperControl({
            label: 'DPI', wrapperId: 'dpiControlWrapper', inputId: 'modalDpiVal', scrubId: 'modalDpiScrubArea',
            decreaseId: 'decModalDpi', increaseId: 'incModalDpi', value: 300, min: 72, max: 1200, unit: 'DPI'
        })}
    </div>

    ${rangeField({ id: 'modalScaleSlider', valueId: 'modalScaleVal', label: 'Escala extra', i18nKey: 'extraScale', min: 1, max: 10, step: 0.5, value: 1, display: '1x' })}
    ${rangeField({ id: 'modalMarginSlider', valueId: 'modalMarginVal', label: 'Margen de seguridad', i18nKey: 'safeMargin', min: 0, max: 200, step: 5, value: 0, display: '0px' })}
    ${toggleField({ id: 'modalClipToggle', label: 'Recortar fuera del lienzo', i18nKey: 'clipOutOfBounds', checked: true })}

    <div class="panel-input-group hidden" id="base64OutputGroup">
        <label class="panel-input-label" for="base64TextArea" data-i18n="base64Output">Código Base64</label>
        <textarea id="base64TextArea" readonly disabled class="base64-textarea"></textarea>
    </div>
`;

export const ExportModalHTML = previewModal({
    id: 'exportModal',
    titleId: 'exportModalTitle',
    title: 'Exportar firma',
    titleKey: 'exportModalTitle',
    closeId: 'closeExportModal',
    previewId: 'exportPreviewContainer',
    info: '<span id="previewDimensions">836 × 400 px</span><span id="previewFormat">PNG</span>',
    form,
    actions: `
        <button type="button" id="finalExportBtn" class="apply-btn">
            <i data-lucide="download"></i>
            <span id="finalBtnText" data-i18n="confirmExport">Exportar ahora</span>
        </button>
    `
});
