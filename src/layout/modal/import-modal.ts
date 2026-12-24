import { rangeField } from '../shared/fields';
import { previewModal } from './preview-modal';

const dropArea = `
    <label class="upload-area" id="importDropArea">
        <input type="file" id="importInput" class="visually-hidden" accept="image/*,.svg,.heic,.heif">
        <span class="upload-box">
            <i data-lucide="image-up" class="upload-icon"></i>
            <span class="upload-title" id="importDropTitle" data-i18n="importDrop">Arrastra una imagen aquí o haz clic para elegirla</span>
            <span class="field-hint" id="importDropHint"></span>
        </span>
    </label>
    <div id="importPreview" class="import-preview hidden"></div>
`;

const form = `
    <div class="panel-input-group">
        <span class="panel-input-label" data-i18n="importMode">Al importar</span>
        <div class="export-action-selector" id="importModeSelector">
            <button type="button" class="preset-btn active" data-import-mode="original" data-i18n="importOriginal" aria-pressed="true">Mantener original</button>
            <button type="button" class="preset-btn" data-import-mode="vector" data-i18n="importVector" aria-pressed="false">Convertir en vectores</button>
        </div>
        <p class="field-hint" id="importModeHint"></p>
    </div>

    ${rangeField({ id: 'importSizeSlider', valueId: 'importSizeVal', label: 'Tamaño en la hoja', i18nKey: 'importSize', min: 5, max: 100, step: 1, value: 80, display: '80%' })}

    <div class="import-vector-fields hidden" id="importVectorFields">
        <div class="panel-input-group">
            <span class="panel-input-label" id="importInkLabel" data-i18n="importInk">Color de las formas</span>
            <div class="export-action-selector" role="group" aria-labelledby="importInkLabel">
                <button type="button" class="preset-btn active" data-import-ink="original" data-i18n="importInkOriginal" aria-pressed="true">Original</button>
                <button type="button" class="preset-btn import-panel-ink" data-import-ink="panel" aria-pressed="false">
                    <span class="import-panel-swatch" id="importPanelSwatch"></span>
                    <span data-i18n="importInkPanel">Del panel</span>
                </button>
            </div>
            <p class="field-hint import-ink-warning" id="importInkWarning" role="status"></p>
        </div>
        <div class="panel-input-group hidden" id="importColorFields">
            <span class="panel-input-label" id="importColorsLabel" data-i18n="importColors">Colores detectados</span>
            <div class="import-colors" id="importColors" role="group" aria-labelledby="importColorsLabel"></div>
            <p class="field-hint" data-i18n="importColorsHint">Pulsa un color para quitar sus partes.</p>
        </div>
    </div>

    <button type="button" class="btn-secondary hidden" id="importReplaceBtn">
        <i data-lucide="image-up"></i>
        <span data-i18n="importReplace">Elegir otra imagen</span>
    </button>
`;

export const ImportModalHTML = previewModal({
    id: 'importModal',
    titleId: 'importModalTitle',
    title: 'Importar imagen',
    titleKey: 'importModalTitle',
    closeId: 'closeImportModal',
    previewId: 'importPreviewStage',
    placeholder: dropArea,
    info: '<span id="importDetails" role="status" aria-live="polite">—</span><span id="importFormat"></span>',
    form,
    actions: `
        <button type="button" id="finalImportBtn" class="apply-btn" disabled>
            <i data-lucide="upload"></i>
            <span data-i18n="confirmImport">Importar a la hoja</span>
        </button>
    `
});
