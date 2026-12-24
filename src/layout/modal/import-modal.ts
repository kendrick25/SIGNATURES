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
        ${rangeField({ id: 'importSensitivitySlider', valueId: 'importSensitivityVal', label: 'Sensibilidad a la tinta', i18nKey: 'importSensitivity', min: 0, max: 100, step: 1, value: 50, display: '50%' })}
        ${rangeField({ id: 'importCleanupSlider', valueId: 'importCleanupVal', label: 'Quitar manchas pequeñas', i18nKey: 'importCleanup', min: 0, max: 100, step: 1, value: 10, display: '10%' })}
        <div class="panel-input-group">
            <span class="panel-input-label" data-i18n="importInk">Color de los trazos</span>
            <div class="export-action-selector" id="importInkSelector">
                <button type="button" class="preset-btn active" data-import-ink="original" data-i18n="importInkOriginal" aria-pressed="true">El de la imagen</button>
                <button type="button" class="preset-btn" data-import-ink="current" data-i18n="importInkCurrent" aria-pressed="false">El del panel</button>
            </div>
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
