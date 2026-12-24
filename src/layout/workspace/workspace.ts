export const WorkspaceHTML = `
    <!-- Workspace Area -->
    <div class="workspace" id="workspace">
        <h1 class="visually-hidden" data-i18n="workspaceTitle">Crear una firma vectorial</h1>
        <div class="canvas-view-port">
            <div class="canvas-container" id="canvasContainer">
                <div class="canvas-background" id="canvasBackground"></div>
                <div class="canvas-color-layer" id="canvasColorLayer"></div>
                <div class="canvas-hint" id="canvasHint">
                    <i data-lucide="x" class="hint-mark"></i>
                    <span class="hint-title" data-i18n="canvasHint">Dibuja tu firma aquí</span>
                    <span class="hint-subtext" data-i18n="canvasHintSub">Con ratón, dedo o tableta digital</span>
                </div>
                <div id="selectedBounds" class="selected-bounds">
                    <div class="resize-handle handle-r" id="resizeHandleR" data-type="r"></div>
                    <div class="resize-handle handle-b" id="resizeHandleB" data-type="b"></div>
                    <div class="resize-handle handle-br" id="resizeHandleBR" data-type="br"></div>
                    <div class="resize-handle handle-rotate" id="rotateHandle" data-type="rotate" title="Rotar">
                    </div>
                </div>
                <div class="selection-box" id="dragSelection"></div>
                <div class="selected-stroke-info" id="selectionInfo"></div>
                <canvas id="signatureCanvas"></canvas>
                <canvas id="selectionCanvas" class="selection-canvas-layer"></canvas>
            </div>
        </div>
    </div>
`;
