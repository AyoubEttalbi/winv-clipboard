// Watches the system clipboard and records what lands on it.
import Meta from 'gi://Meta';
import St from 'gi://St';

const TEXT_MIMES = ['text/plain;charset=utf-8', 'text/plain', 'UTF8_STRING', 'STRING'];
const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/tiff'];
// Password managers add this type to say "do not record me".
const SECRET_MIME = 'x-kde-passwordManagerHint';

export class ClipboardMonitor {
    constructor(store) {
        this._store = store;
        this._clipboard = St.Clipboard.get_default();
        this._selection = global.display.get_selection();
        this._generation = 0;
        this._ownerChangedId = this._selection.connect('owner-changed', (_s, type, source) => {
            if (type !== Meta.SelectionType.SELECTION_CLIPBOARD)
                return;
            this._generation++;
            if (source)
                this._capture(source instanceof Meta.SelectionSourceMemory);
        });
        this._capture(true);
    }

    destroy() {
        this._selection.disconnect(this._ownerChangedId);
        this._generation++;
        this._store = null;
    }

    // `mayBeEcho`: when an app quits, the shell takes over its clipboard and
    // announces the same content again. Ignore that repeat, or an entry the
    // user just deleted would come back.
    _capture(mayBeEcho) {
        const type = St.ClipboardType.CLIPBOARD;
        const mimes = this._clipboard.get_mimetypes(type);
        if (mimes.includes(SECRET_MIME))
            return;

        const generation = this._generation;
        const record = add => {
            if (generation !== this._generation)
                return; // something newer was copied while this was loading
            const {lastHash, items} = this._store;
            const before = new Set(items.map(item => item.hash));
            const hash = add();
            if (mayBeEcho && hash && hash === lastHash && !before.has(hash))
                this._store.remove(hash);
        };

        // Text first: spreadsheets and word processors also offer a picture of
        // the copied text, while a copied picture offers no plain text.
        if (TEXT_MIMES.some(mime => mimes.includes(mime))) {
            this._clipboard.get_text(type, (_c, text) => {
                if (text)
                    record(() => this._store.addText(text));
            });
            return;
        }

        const mime = IMAGE_MIMES.find(m => mimes.includes(m));
        if (mime) {
            this._clipboard.get_content(type, mime, (_c, bytes) => {
                if (bytes?.get_size())
                    record(() => this._store.addImage(mime, bytes));
            });
        }
    }
}
