"""Small GTK app that copies on command and logs what gets pasted into it."""
import os
import sys
import gi
gi.require_version("Gdk", "4.0")
gi.require_version("Gtk", "4.0")
from gi.repository import Gdk, GdkPixbuf, Gio, GLib, Gtk

DIR = sys.argv[1]
CMD, LOG = f"{DIR}/command", f"{DIR}/pasted"


def log(line):
    with open(LOG, "a") as f:
        f.write(line + "\n")


def activate(app):
    win = Gtk.ApplicationWindow(application=app, title="client", default_width=500, default_height=300)
    view = Gtk.TextView()
    win.set_child(view)
    clip = win.get_clipboard()

    def on_text(c, res):
        log("text:" + c.read_text_finish(res))

    def on_image(c, res):
        t = c.read_texture_finish(res)
        log(f"image:{t.get_width()}x{t.get_height()}")

    def on_key(_c, keyval, _code, state):
        with open(f"{DIR}/keys", "a") as f:
            f.write(f"{Gdk.keyval_name(keyval)}/{int(state)}\n")
        if keyval == Gdk.KEY_v and state & Gdk.ModifierType.CONTROL_MASK:
            if clip.get_formats().contain_mime_type("image/png"):
                clip.read_texture_async(None, on_image)
            else:
                clip.read_text_async(None, on_text)
            return True
        if keyval == Gdk.KEY_c and state & Gdk.ModifierType.CONTROL_MASK:
            return poll(f"{DIR}/on-ctrl-c")
        return False

    keys = Gtk.EventControllerKey(propagation_phase=Gtk.PropagationPhase.CAPTURE)
    keys.connect("key-pressed", on_key)
    view.add_controller(keys)

    def poll(path=CMD):
        if os.path.exists(path):
            kind, _, arg = open(path).read().partition(":")
            os.unlink(path)
            text = Gdk.ContentProvider.new_for_bytes("text/plain;charset=utf-8", GLib.Bytes(arg.encode()))
            if kind == "text":
                clip.set_content(text)
            elif kind == "secret":
                hint = Gdk.ContentProvider.new_for_bytes("x-kde-passwordManagerHint", GLib.Bytes(b"secret"))
                clip.set_content(Gdk.ContentProvider.new_union([text, hint]))
            elif kind == "image":
                pb = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, False, 8, 320, 180)
                pb.fill(0x3584E4FF)
                _, data = pb.save_to_bufferv("png", [], [])
                clip.set_content(Gdk.ContentProvider.new_for_bytes("image/png", GLib.Bytes(data)))
            elif kind == "quit":
                app.quit()
        return True

    GLib.timeout_add(50, poll)
    win.present()


app = Gtk.Application(application_id="local.winv.Client", flags=Gio.ApplicationFlags.NON_UNIQUE)
app.connect("activate", activate)
app.run([])
