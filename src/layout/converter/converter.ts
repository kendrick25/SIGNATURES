export const ConverterHTML = `
    <!-- Converter Page -->
    <div class="converter-page" id="converterPage">
        <div class="converter-container">
            <div class="converter-header">
                <h1 data-i18n="convertImages">Convertir imágenes</h1>
            </div>
            
            <div class="converter-content-single">
                <!-- Section 1: Image Upload -->
                <div class="converter-section" id="uploadSection">
                    <div class="section-header">
                        <h2>1. Carga las imágenes</h2>
                        <div class="upload-tabs">
                            <button type="button" class="upload-tab active" data-tab="files">Archivos</button>
                            <button type="button" class="upload-tab" data-tab="url">URL</button>
                            <button type="button" class="upload-tab" data-tab="text">Texto Base64</button>
                        </div>
                    </div>
                    
                    <div class="upload-content-wrapper">
                        <!-- File Upload Tab -->
                        <div class="upload-tab-content active" id="filesTab">
                            <div class="upload-area" id="uploadArea">
                                <input type="file" id="imageInput" multiple accept="image/*,.heic,.heif,.heics,.heifs,.mp4,.webm,.mov,.m4v,.txt,.svg,.ico,.pdf" class="visually-hidden" aria-label="Seleccionar archivos">
                                <div class="upload-box">
                                    <i data-lucide="upload-cloud" class="upload-icon"></i>
                                    <p class="upload-title">Arrastra tus archivos aquí o haz clic para elegirlos</p>
                                    <p class="field-hint">PNG, JPG, WEBP, HEIC, HEIF, BMP, TIFF, SVG, ICO, MP4, PDF o TXT</p>
                                </div>
                            </div>
                            <p class="upload-status hidden" id="uploadStatus" role="status" aria-live="polite"></p>
                        </div>

                        <!-- URL Input Tab -->
                        <div class="upload-tab-content" id="urlTab">
                            <div class="url-input-area-wrapper">
                                <div class="url-input-group">
                                    <i data-lucide="link" class="input-icon"></i>
                                    <input type="text" id="imageUrlInput" class="styled-input" inputmode="url" aria-label="URL de la imagen" placeholder="https://ejemplo.com/imagen.jpg">
                                </div>
                                <button class="btn-process-url" id="btnProcessUrl">Cargar URL</button>
                            </div>
                        </div>

                        <!-- Text Input Tab -->
                        <div class="upload-tab-content" id="textTab">
                            <div class="base64-text-area-wrapper">
                                <textarea id="base64TextInput" class="styled-textarea" aria-label="Código Base64" placeholder="data:image/png;base64,…"></textarea>
                                <button class="btn-process-text" id="btnProcessText">Cargar texto</button>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Section 2: Gallery & Rename -->
                <div class="converter-section" id="gallerySection">
                    <div class="section-header">
                        <h2>2. Revisa y renombra</h2>
                        <label class="filter-toggle-container">
                            <span class="toggle-switch">
                                <input type="checkbox" id="enableColorFilter">
                                <span class="slider"></span>
                            </span>
                            <span class="filter-label" data-i18n="applyFilter">Habilitar filtro de color</span>
                        </label>
                    </div>

                    <!-- Filter Panel (hidden by default) -->
                    <div class="filter-panel hidden" id="colorFilterPanel">
                        <div class="panel-input-group">
                            <span class="panel-input-label" data-i18n="colorFilter">Filtro de color</span>
                            <div class="color-picker" id="converterColorPicker"></div>
                        </div>
                    </div>
                    
                    <div class="mini-gallery" id="miniGallery">
                        <p class="empty-gallery" id="emptyGallery" data-i18n="noImages">Aún no hay imágenes. Cárgalas en el paso 1.</p>
                    </div>
                </div>

                <!-- Section 3: Watermark -->
                <div class="converter-section" id="watermarkSection">
                    <div class="section-header">
                        <h2>3. Marca de agua</h2>
                        <label class="filter-toggle-container">
                            <span class="toggle-switch">
                                <input type="checkbox" id="enableWatermark">
                                <span class="slider"></span>
                            </span>
                            <span class="filter-label">Habilitar marca de agua</span>
                        </label>
                    </div>

                    <div class="watermark-panel hidden" id="watermarkPanel">
                        <div class="watermark-layout">
                            <!-- Left: Controls -->
                            <div class="watermark-controls">
                                <div class="wm-control-group">
                                    <span class="section-label">Tipo de marca de agua</span>
                                    <div class="wm-segmented" id="wmTypeSelector">
                                        <button type="button" class="wm-seg-btn active" data-wm-type="text">
                                            <i data-lucide="type"></i> Texto
                                        </button>
                                        <button type="button" class="wm-seg-btn" data-wm-type="image">
                                            <i data-lucide="image"></i> Imagen / Logo
                                        </button>
                                    </div>
                                </div>

                                <div class="wm-control-group">
                                    <span class="section-label">Distribución</span>
                                    <div class="wm-segmented" id="wmModeSelector">
                                        <button type="button" class="wm-seg-btn active" data-wm-mode="single">
                                            <i data-lucide="align-center"></i> Única
                                        </button>
                                        <button type="button" class="wm-seg-btn" data-wm-mode="tiled">
                                            <i data-lucide="grid-3x3"></i> Mosaico
                                        </button>
                                    </div>
                                </div>

                                <!-- Text Watermark Options -->
                                <div class="wm-subgroup" id="wmTextGroup">
                                    <div class="wm-field">
                                        <label class="section-label" for="wmTextInput">Texto</label>
                                        <input type="text" id="wmTextInput" class="styled-input" value="© IKANDI" placeholder="Ej: © IKANDI - Uso exclusivo" maxlength="120">
                                    </div>

                                    <div class="wm-slider-row">
                                        <div class="wm-slider-header">
                                            <label for="wmFontSizeSlider">Tamaño del texto</label>
                                            <span class="wm-slider-val" id="wmFontSizeVal">5%</span>
                                        </div>
                                        <input type="range" id="wmFontSizeSlider" min="2" max="15" step="0.5" value="5" class="wm-range">
                                    </div>

                                    <div class="wm-field">
                                        <span class="section-label">Color del texto</span>
                                        <div class="wm-color-row" id="wmColorSwatches">
                                            <button type="button" class="wm-color-dot active" data-wm-color="#ffffff" style="background:#ffffff" title="Blanco" aria-label="Blanco"></button>
                                            <button type="button" class="wm-color-dot" data-wm-color="#000000" style="background:#000000" title="Negro" aria-label="Negro"></button>
                                            <button type="button" class="wm-color-dot" data-wm-color="#94a3b8" style="background:#94a3b8" title="Gris" aria-label="Gris"></button>
                                            <button type="button" class="wm-color-dot" data-wm-color="#06b6d4" style="background:#06b6d4" title="Cian" aria-label="Cian"></button>
                                            <button type="button" class="wm-color-dot" data-wm-color="#ef4444" style="background:#ef4444" title="Rojo" aria-label="Rojo"></button>
                                            <label class="wm-custom-color" title="Color personalizado">
                                                <input type="color" id="wmColorInput" aria-label="Color personalizado" value="#ffffff">
                                            </label>
                                            <label class="pdf-check-label wm-shadow-check">
                                                <input type="checkbox" id="wmTextShadow" checked>
                                                <span>Sombra / contorno</span>
                                            </label>
                                        </div>
                                    </div>
                                </div>

                                <!-- Image / Logo Watermark Options -->
                                <div class="wm-subgroup hidden" id="wmImageGroup">
                                    <div class="wm-logo-upload" id="wmLogoUploadArea">
                                        <input type="file" id="wmLogoInput" accept="image/*,.svg" class="visually-hidden" aria-label="Seleccionar logotipo">
                                        <i data-lucide="upload"></i>
                                        <span>Seleccionar logotipo (PNG, SVG, JPG)</span>
                                    </div>
                                    <div class="wm-logo-info hidden" id="wmLogoInfo">
                                        <img id="wmLogoThumb" alt="Logo marca de agua">
                                        <span id="wmLogoName">logo.png</span>
                                        <button type="button" class="wm-logo-clear" id="wmLogoClearBtn" title="Quitar logotipo" aria-label="Quitar logotipo">
                                            <i data-lucide="trash-2"></i>
                                        </button>
                                    </div>
                                    <div class="wm-slider-row">
                                        <div class="wm-slider-header">
                                            <label for="wmLogoScaleSlider">Tamaño del logo</label>
                                            <span class="wm-slider-val" id="wmLogoScaleVal">25%</span>
                                        </div>
                                        <input type="range" id="wmLogoScaleSlider" min="5" max="80" step="1" value="25" class="wm-range">
                                    </div>
                                </div>

                                <!-- Position (Single mode only) -->
                                <div class="wm-subgroup" id="wmPositionGroup">
                                    <div class="wm-position-row">
                                        <div class="wm-field">
                                            <span class="section-label">Posición</span>
                                            <div class="wm-position-grid" id="wmPositionGrid">
                                                <button type="button" class="wm-pos-btn" data-wm-pos="tl" title="Arriba izquierda" aria-label="Arriba izquierda"></button>
                                                <button type="button" class="wm-pos-btn" data-wm-pos="tc" title="Arriba centro" aria-label="Arriba centro"></button>
                                                <button type="button" class="wm-pos-btn" data-wm-pos="tr" title="Arriba derecha" aria-label="Arriba derecha"></button>
                                                <button type="button" class="wm-pos-btn" data-wm-pos="ml" title="Centro izquierda" aria-label="Centro izquierda"></button>
                                                <button type="button" class="wm-pos-btn" data-wm-pos="mc" title="Centro" aria-label="Centro"></button>
                                                <button type="button" class="wm-pos-btn" data-wm-pos="mr" title="Centro derecha" aria-label="Centro derecha"></button>
                                                <button type="button" class="wm-pos-btn" data-wm-pos="bl" title="Abajo izquierda" aria-label="Abajo izquierda"></button>
                                                <button type="button" class="wm-pos-btn" data-wm-pos="bc" title="Abajo centro" aria-label="Abajo centro"></button>
                                                <button type="button" class="wm-pos-btn active" data-wm-pos="br" title="Abajo derecha" aria-label="Abajo derecha"></button>
                                            </div>
                                        </div>

                                        <div class="wm-slider-row wm-margin-slider-wrap" id="wmMarginGroup">
                                            <div class="wm-slider-header">
                                            <label for="wmMarginSlider">Margen</label>
                                            <span class="wm-slider-val" id="wmMarginVal">3%</span>
                                        </div>
                                        <input type="range" id="wmMarginSlider" min="0" max="15" step="0.5" value="3" class="wm-range">
                                        </div>
                                    </div>
                                </div>

                                <!-- Shared: Opacity & Rotation -->
                                <div class="wm-subgroup wm-two-sliders">
                                    <div class="wm-slider-row">
                                        <div class="wm-slider-header">
                                            <label for="wmOpacitySlider">Opacidad</label>
                                            <span class="wm-slider-val" id="wmOpacityVal">35%</span>
                                        </div>
                                        <input type="range" id="wmOpacitySlider" min="5" max="100" step="1" value="35" class="wm-range">
                                    </div>

                                    <div class="wm-slider-row">
                                        <div class="wm-slider-header">
                                            <label for="wmRotationSlider">Rotación</label>
                                            <span class="wm-slider-val" id="wmRotationVal">0°</span>
                                        </div>
                                        <input type="range" id="wmRotationSlider" min="-90" max="90" step="1" value="0" class="wm-range">
                                        <div class="wm-angle-presets" id="wmAnglePresets">
                                            <button type="button" class="wm-angle-btn" data-wm-angle="-45">-45°</button>
                                            <button type="button" class="wm-angle-btn" data-wm-angle="-30">-30°</button>
                                            <button type="button" class="wm-angle-btn active" data-wm-angle="0">0°</button>
                                            <button type="button" class="wm-angle-btn" data-wm-angle="30">+30°</button>
                                            <button type="button" class="wm-angle-btn" data-wm-angle="45">+45°</button>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <!-- Right: Live Preview -->
                            <div class="watermark-preview-box">
                                <div class="wm-preview-header">
                                    <span class="section-label">Vista previa en vivo</span>
                                    <select id="wmPreviewImageSelect" aria-label="Imagen de la vista previa" class="wm-preview-select hidden"></select>
                                </div>
                                <div class="wm-preview-stage" id="wmPreviewStage">
                                    <canvas id="wmPreviewCanvas" class="wm-preview-canvas hidden"></canvas>
                                    <p class="wm-preview-placeholder" id="wmPreviewPlaceholder">
                                        Carga una imagen en el paso 1 para ver aquí la marca de agua.
                                    </p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Section 4: Invisible Digital Fingerprint -->
                <div class="converter-section" id="fingerprintSection">
                    <div class="section-header">
                        <h2>4. Huella digital invisible</h2>
                        <label class="filter-toggle-container">
                            <span class="toggle-switch">
                                <input type="checkbox" id="enableFingerprint">
                                <span class="slider"></span>
                            </span>
                            <span class="filter-label">Insertar huella digital</span>
                        </label>
                    </div>

                    <div class="fingerprint-panel hidden" id="fingerprintPanel">
                        <p class="fp-description">
                            Incrusta un código personalizado dentro del código de la imagen sin alterar su apariencia visual. En PNG y BMP se codifica en los bits menos significativos de los píxeles (LSB) y/o metadatos; en JPG, WEBP, PDF y SVG se inserta en sus bloques internos.
                        </p>

                        <div class="fp-input-row">
                            <div class="wm-field fp-code-field">
                                <label class="section-label" for="fingerprintCodeInput">Código personalizado interno</label>
                                <input type="text" id="fingerprintCodeInput" class="styled-input" placeholder="Ej: IKANDI-2026-CONFIDENCIAL-001" maxlength="250">
                            </div>
                            <button type="button" class="btn-secondary-action" id="btnGenerateFingerprint" title="Generar un código único automáticamente">
                                <i data-lucide="shuffle"></i> Generar código
                            </button>
                        </div>

                        <div class="fp-meta-row">
                            <div class="wm-segmented fp-mode-selector" id="fingerprintModeSelector">
                                <button type="button" class="wm-seg-btn active" data-fp-mode="both">Píxeles LSB + Metadatos</button>
                                <button type="button" class="wm-seg-btn" data-fp-mode="lsb">Solo píxeles (LSB)</button>
                                <button type="button" class="wm-seg-btn" data-fp-mode="metadata">Solo metadatos</button>
                            </div>
                            <span class="fp-hint" id="fingerprintHint">Imperceptible al ojo humano · 0 caracteres</span>
                        </div>

                        <div class="fp-verifier-box">
                            <h3>Leer o verificar huella digital en un archivo</h3>
                            <div class="fp-verifier-actions">
                                <input type="file" id="fingerprintVerifyInput" accept="image/*,.png,.jpg,.jpeg,.webp,.bmp,.pdf,.svg,.txt" hidden>
                                <button type="button" class="btn-secondary-action" id="btnPickVerifyFile">
                                    <i data-lucide="search"></i> Seleccionar archivo
                                </button>
                                <span class="verify-file-name" id="verifyFileName">Ningún archivo seleccionado</span>
                                <button type="button" class="btn-process-url fp-extract-btn" id="btnExtractFingerprint" disabled>
                                    Extraer huella
                                </button>
                            </div>
                            <div class="fp-verify-result hidden" id="fingerprintVerifyResult"></div>
                        </div>
                    </div>
                </div>

                <!-- Section 5: Format Selection -->
                <div class="converter-section" id="formatSection">
                    <div class="section-header">
                        <h2>5. Formato de conversión</h2>
                        <span class="section-status">Elige un formato, marca las imágenes y agrégalas a la lista.</span>
                    </div>
                    
                    <div class="format-and-images-layout">
                        <!-- Format Selection -->
                        <div class="format-selection-box">
                            <h3>Formato de salida</h3>
                            <div class="format-options" id="formatOptions">
                                <button type="button" class="format-btn" data-format="PNG" data-i18n="png">
                                    PNG
                                </button>
                                <button type="button" class="format-btn" data-format="JPG" data-i18n="jpg">
                                    JPG
                                </button>
                                <button type="button" class="format-btn" data-format="WEBP" data-i18n="webp">
                                    WEBP
                                </button>
                                <button type="button" class="format-btn" data-format="BMP" data-i18n="bmp">
                                    BMP
                                </button>
                                <button type="button" class="format-btn" data-format="TIFF" data-i18n="tiff">
                                    TIFF
                                </button>
                                <button type="button" class="format-btn" data-format="SVG" data-i18n="svg">
                                    SVG
                                </button>
                                <button type="button" class="format-btn" data-format="ICO" data-i18n="ico">
                                    ICO
                                </button>
                                <button type="button" class="format-btn" data-format="PDF" data-i18n="pdf">
                                    PDF
                                </button>
                                <button type="button" class="format-btn" data-format="BASE64" data-i18n="base64">
                                    BASE64
                                </button>
                            </div>

                            <!-- Quality Slider for JPG -->
                            <div class="quality-group hidden" id="qualityGroup">
                                <label for="qualitySlider">Calidad JPG</label>
                                <div class="quality-slider">
                                    <input type="range" id="qualitySlider" min="0" max="100" value="85">
                                    <span id="qualityValue">85%</span>
                                </div>
                            </div>
                        </div>

                        <!-- Image Selection -->
                        <div class="image-selection-box">
                            <h3>Imágenes a convertir</h3>
                            <div class="image-selection-list" id="imageSelectionList">
                                <p class="no-images-hint">Aún no hay imágenes. Cárgalas en el paso 1.</p>
                            </div>
                            
                            <button class="btn-add-conversion" id="btnAddConversion" disabled>Agregar a la lista</button>
                        </div>
                    </div>
                </div>

                <!-- Section 6: Conversions Queue -->
                <div class="converter-section" id="conversionsSection">
                    <div class="section-header">
                        <h2>6. Lista de conversiones</h2>
                    </div>
                    
                    <div class="conversions-list-area">
                        <div class="conversions-list" id="conversionsList">
                            <p class="no-conversions">La lista está vacía. Agrega conversiones desde el paso 5.</p>
                        </div>
                    </div>
                </div>



                <!-- Actions -->
                <div class="converter-actions">
                    <div class="progress-inline-container" id="progressInlineContainer">
                        <div class="progress-bar" aria-hidden="true">
                            <div class="progress-fill" id="progressFill"></div>
                        </div>
                        <p id="progressText" class="progress-text" aria-live="polite">0 / 0 archivos</p>
                    </div>
                    <button class="btn-cancel" id="btnCancel">Volver a firmar</button>
                    <button class="btn-download" id="btnDownload" disabled>
                        <i data-lucide="download"></i> <span>Descargar</span>
                    </button>
                </div>
            </div>
        </div>
    </div>
`;
