export const NavbarHTML = `
    <div class="header-main-row">
        <div class="app-logo">
            <i data-lucide="feather" class="logo-icon"></i>
            <span class="logo-text" data-i18n="appName">Firmas</span>
        </div>

        <nav class="navbar-tools-group" aria-label="Herramientas">
            <button type="button" class="navbar-page-btn active" id="workspaceButton" data-page="workspace">
                <i data-lucide="pen-line"></i>
                <span data-i18n="pageSign">Firmar</span>
            </button>
            <button type="button" class="navbar-page-btn" id="converterButton" data-page="converter">
                <i data-lucide="image"></i>
                <span data-i18n="pageConvert">Convertir</span>
            </button>
        </nav>
        <button type="button" class="header-tool-btn" id="settingsToggle" title="Configuración" aria-label="Configuración" data-i18n-title="settings" aria-controls="settingsMenu" aria-expanded="false">
            <i data-lucide="settings"></i>
        </button>
    </div>
`;
