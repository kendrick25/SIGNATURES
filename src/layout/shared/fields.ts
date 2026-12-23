// Reusable field molecules. Labels are translated through data-i18n / data-i18n-title.

interface FieldLabel {
    label: string;
    i18nKey?: string;
}

interface RangeField extends FieldLabel {
    id: string;
    valueId: string;
    min: number;
    max: number;
    step: number;
    value: number;
    display: string;
    groupId?: string;
    disabled?: boolean;
    /** Extra control rendered next to the current value. */
    trailing?: string;
}

interface StepperField extends FieldLabel {
    inputId: string;
    scrubId: string;
    decreaseId: string;
    increaseId: string;
    value: number;
    min?: number;
    max?: number;
    step?: number;
    unit?: string;
    wrapperId?: string;
    /** Slider that mirrors the same value. */
    slider?: { id: string; min: number; max: number; step: number };
}

interface ToggleField extends FieldLabel {
    id: string;
    checked?: boolean;
}

const i18nAttr = (key?: string) => (key ? ` data-i18n="${key}"` : '');
const numberAttr = (name: string, value?: number) => (value === undefined ? '' : ` ${name}="${value}"`);

export const rangeField = (f: RangeField) => `
    <div class="panel-input-group"${f.groupId ? ` id="${f.groupId}"` : ''}>
        <div class="panel-input-header">
            <label class="panel-input-label" for="${f.id}"${i18nAttr(f.i18nKey)}>${f.label}</label>
            <div class="radius-unit-toggle">
                <span id="${f.valueId}" class="panel-val-text">${f.display}</span>
                ${f.trailing ?? ''}
            </div>
        </div>
        <input type="range" id="${f.id}" min="${f.min}" max="${f.max}" step="${f.step}" value="${f.value}"${f.disabled ? ' disabled' : ''}>
    </div>
`;

export const stepperControl = (f: StepperField) => `
    <div class="thickness-control"${f.wrapperId ? ` id="${f.wrapperId}"` : ''}>
        <button type="button" class="scrub-btn" id="${f.decreaseId}" title="Disminuir" aria-label="Disminuir" data-i18n-title="decrease"><i data-lucide="minus"></i></button>
        <div class="scrub-area" id="${f.scrubId}">
            <input type="number" class="thickness-input" id="${f.inputId}" value="${f.value}"${numberAttr('step', f.step)}${numberAttr('min', f.min)}${numberAttr('max', f.max)}>
            ${f.unit ? `<span class="zoom-unit">${f.unit}</span>` : ''}
        </div>
        <button type="button" class="scrub-btn" id="${f.increaseId}" title="Aumentar" aria-label="Aumentar" data-i18n-title="increase"><i data-lucide="plus"></i></button>
    </div>
`;

export const stepperField = (f: StepperField) => `
    <div class="panel-input-group">
        <label class="panel-input-label" for="${f.inputId}"${i18nAttr(f.i18nKey)}>${f.label}</label>
        ${stepperControl(f)}
        ${f.slider ? `<input type="range" id="${f.slider.id}" min="${f.slider.min}" max="${f.slider.max}" step="${f.slider.step}" value="${f.value}" aria-label="${f.label}">` : ''}
    </div>
`;

export const toggleField = (f: ToggleField) => `
    <div class="panel-input-group">
        <div class="toggle-row">
            <label class="panel-input-label" for="${f.id}"${i18nAttr(f.i18nKey)}>${f.label}</label>
            <span class="toggle-switch">
                <input type="checkbox" id="${f.id}"${f.checked ? ' checked' : ''}>
                <span class="slider"></span>
            </span>
        </div>
    </div>
`;

export const swatchField = (f: FieldLabel & { id: string }) => `
    <div class="panel-input-group">
        <span class="panel-input-label"${i18nAttr(f.i18nKey)}>${f.label}</span>
        <div class="color-picker" id="${f.id}"></div>
    </div>
`;
