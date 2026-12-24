import { State, setWorkspaceActive } from '@/scripts/state';

const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

let openDialogId: string | null = null;
let returnFocusTo: HTMLElement | null = null;
let wasWorkspaceActive = true;

/** Shows a floating window, moves the focus into it and pauses the drawing surface. */
export function openDialog(id: string) {
    const dialog = document.getElementById(id);
    if (!dialog) return;

    if (openDialogId !== id) {
        returnFocusTo = document.activeElement as HTMLElement | null;
        wasWorkspaceActive = State.workspaceActive;
    }
    openDialogId = id;
    dialog.classList.remove('hidden');
    dialog.focus({ preventScroll: true });
    setWorkspaceActive(false);
}

/** Hides a floating window and gives the focus back to the control that opened it. */
export function closeDialog(id: string) {
    document.getElementById(id)?.classList.add('hidden');

    if (openDialogId === id) {
        // The picker also opens from the converter, where drawing must stay off
        setWorkspaceActive(wasWorkspaceActive);
        openDialogId = null;
        if (returnFocusTo?.isConnected) returnFocusTo.focus({ preventScroll: true });
        returnFocusTo = null;
    }
}

/** Closes whatever window is open, for example when the page changes. */
export function closeOpenDialog() {
    if (openDialogId) closeDialog(openDialogId);
}

function trapFocus(e: KeyboardEvent, dialog: HTMLElement) {
    const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter(el => el.offsetParent !== null && !(el as HTMLButtonElement).disabled);
    if (items.length === 0) return;

    const first = items[0], last = items[items.length - 1];
    const active = document.activeElement;
    const isOutside = !dialog.contains(active) || active === dialog;

    if (e.shiftKey && (active === first || isOutside)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (active === last || isOutside)) { e.preventDefault(); first.focus(); }
}

export function initDialogKeyboard() {
    document.addEventListener('keydown', (e) => {
        if (!openDialogId) return;
        const dialog = document.getElementById(openDialogId);
        if (!dialog) return;

        if (e.key === 'Escape') { e.preventDefault(); closeDialog(openDialogId); }
        else if (e.key === 'Tab') trapFocus(e, dialog);
    });
}
