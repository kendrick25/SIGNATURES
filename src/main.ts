import '@/styles/style.scss';
import { assembleFullLayout } from '@/layout/main-layout';
import { initApp } from '@/scripts/init';
import { initAppLogic } from '@/scripts/main';
import { initPageRouter } from '@/scripts/router';
import { readPreference } from '@/scripts/state';

const SPLASH_MS = 800;

// Initialize the application
const init = () => {
    try {
        console.log("Assembling Layout...");
        assembleFullLayout();
        const theme = readPreference('theme', ['dark', 'light'], 'dark');
        document.body.classList.add(`${theme}-mode`);

        console.log("Initializing Router...");
        const pageRouter = initPageRouter();

        console.log("Initializing App...");
        initApp();
        console.log("Initializing Logic...");
        initAppLogic();
        console.log("App Ready.");

        // Attach navbar event listeners
        attachNavbarListeners(pageRouter);

        // The splash lasts as long as the signature takes to be drawn
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        setTimeout(() => {
            document.body.classList.add('ready');
            window.dispatchEvent(new Event('resize'));
            setTimeout(() => document.getElementById('splash-screen')?.remove(), 300);
        }, reducedMotion ? 0 : SPLASH_MS);
    } catch (err) {
        console.error("Initialization failed:", err);
        document.body.classList.add('ready');
        const splash = document.getElementById('splash-screen');
        if (splash) splash.style.display = 'none';

        const app = document.querySelector('.main-app-container');
        if (app) {
            (app as HTMLElement).innerHTML = `
                <div class="init-error">
                    <h1>No se pudo iniciar la aplicación</h1>
                    <p>Recarga la página. Si el error continúa, este es el detalle técnico:</p>
                    <pre>${err}</pre>
                </div>
            `;
        }
    }
};

function attachNavbarListeners(pageRouter: any) {
    const pageButtons = document.querySelectorAll('.navbar-page-btn');

    pageButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const page = btn.getAttribute('data-page');
            if (page === 'converter') {
                pageRouter.navigateTo('/Convertir');
            } else if (page === 'workspace') {
                pageRouter.navigateTo('/Workspace');
            }
        });
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
