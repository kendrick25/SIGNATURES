interface PreviewModal {
    id: string;
    titleId: string;
    title: string;
    titleKey: string;
    closeId: string;
    previewId: string;
    /** What the preview area shows until there is something to preview. */
    placeholder?: string;
    info: string;
    form: string;
    actions: string;
}

/** Window with a preview on one side and its settings on the other: export and import. */
export const previewModal = (m: PreviewModal) => `
    <div id="${m.id}" class="floating-window preview-window hidden" role="dialog" aria-modal="true" aria-labelledby="${m.titleId}" tabindex="-1">
        <div class="window-header">
            <h2 id="${m.titleId}" data-i18n="${m.titleKey}">${m.title}</h2>
            <div class="header-actions">
                <button type="button" class="close-btn" id="${m.closeId}" title="Cerrar" aria-label="Cerrar" data-i18n-title="close">
                    <i data-lucide="x"></i>
                </button>
            </div>
        </div>
        <div class="window-content export-modal-content">
            <div class="export-preview-box">
                <div id="${m.previewId}" class="preview-stage">${m.placeholder ?? ''}</div>
                <div class="preview-info">${m.info}</div>
            </div>

            <div class="export-settings-panel">
                <div class="export-settings-form">${m.form}</div>
                <div class="export-actions">${m.actions}</div>
            </div>
        </div>
    </div>
`;
