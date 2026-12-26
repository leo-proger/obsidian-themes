const { FuzzySuggestModal, MarkdownView, Notice, Plugin, setIcon } = require("obsidian");

class FilePicker extends FuzzySuggestModal {
  constructor(app, files, placeholder, onChoose) {
    super(app);
    this.files = files;
    this.onChoose = onChoose;
    this.setPlaceholder(placeholder);
  }

  getItems() {
    return this.files;
  }

  getItemText(file) {
    return file.path.endsWith(".md") ? file.path.slice(0, -3) : file.path;
  }

  onChooseItem(file) {
    this.onChoose(file);
  }
}

module.exports = class BlueHourDock extends Plugin {
  onload() {
    this.frame = null;
    this.scrollTimer = null;
    this.layoutPending = false;
    this.mounted = false;
    this.moved = new Map();
    this.register(() => this.unmount());
    this.app.workspace.onLayoutReady(() => {
      if (!this.unloaded) this.mount();
    });
  }

  onunload() {
    this.unloaded = true;
  }

  mount() {
    const workspace = this.app.workspace;
    this.host = workspace.containerEl;
    if (!this.host?.classList.contains("workspace") || this.mounted) return;

    this.mounted = true;
    const doc = this.host.ownerDocument;
    this.window = doc.defaultView;
    this.host.classList.add("blue-hour-dock-host");
    this.dock = this.host.createDiv({ cls: "blue-hour-dock" });
    this.left = this.dock.createDiv({ cls: "bh-dock-left" });
    this.center = this.dock.createEl("nav", {
      cls: "bh-dock-center",
      attr: { "aria-label": "Note navigation" }
    });
    this.actions = this.center.createDiv({ cls: "bh-dock-actions" });
    this.action("Home", "house", () => this.openHome());
    this.action("Search", "search", () => this.openPicker(false));
    this.action("Recent", "history", () => this.openPicker(true));
    this.trail = this.center.createDiv({ cls: "bh-dock-trail" });
    this.right = this.dock.createDiv({ cls: "bh-dock-right" });
    this.sidebarResize = new this.window.ResizeObserver(() => this.schedule(true));
    this.sidebarResize.observe(this.host);
    this.register(() => this.sidebarResize.disconnect());

    this.registerEvent(workspace.on("layout-change", () => this.schedule(true)));
    this.registerEvent(workspace.on("active-leaf-change", () => this.schedule()));
    this.registerEvent(workspace.on("file-open", () => this.schedule()));
    this.registerEvent(workspace.on("editor-change", () => this.schedule()));
    this.registerEvent(this.app.metadataCache.on("changed", file => {
      if (workspace.getActiveFile() === file) this.schedule();
    }));
    this.registerEvent(this.app.vault.on("rename", () => this.schedule()));
    this.registerDomEvent(this.host, "scroll", event => {
      if (event.target !== this.previewScroller || this.scrollTimer !== null) return;
      this.scrollTimer = this.window.setTimeout(() => {
        this.scrollTimer = null;
        if (this.mounted) this.schedule();
      }, 80);
    }, { capture: true, passive: true });
    const onEditorInput = event => {
      const view = workspace.getActiveViewOfType(MarkdownView);
      if (view?.getMode() === "source" && view.contentEl.contains(event.target)) this.schedule();
    };
    this.registerDomEvent(this.host, "pointerup", onEditorInput);
    this.registerDomEvent(this.host, "keyup", onEditorInput);
    this.schedule(true);
  }

  unmount() {
    if (!this.mounted) return;
    this.mounted = false;
    if (this.frame !== null) this.window.cancelAnimationFrame(this.frame);
    if (this.scrollTimer !== null) this.window.clearTimeout(this.scrollTimer);
    for (const [node, { anchor, parent }] of this.moved) {
      if (anchor.isConnected) anchor.replaceWith(node);
      else if (parent.isConnected) parent.append(node);
    }
    this.moved.clear();
    this.dock.remove();
    this.host.classList.remove("blue-hour-dock-host");
  }

  moveNative(node, target) {
    if (!node || target.contains(node) || target.firstElementChild) return;
    const parent = node.parentElement;
    if (!parent) return;
    const anchor = node.ownerDocument.createComment("Blue Hour Dock");
    node.before(anchor);
    this.moved.set(node, { anchor, parent });
    target.append(node);
  }

  schedule(layout = false) {
    if (!this.mounted) return;
    this.layoutPending ||= layout;
    if (this.frame !== null) return;
    this.frame = this.window.requestAnimationFrame(() => {
      this.frame = null;
      const updateLayout = this.layoutPending;
      this.layoutPending = false;
      if (updateLayout) this.updateLayout();
      this.render();
    });
  }

  updateLayout() {
    this.alignVaultControls();
    if (!this.left.firstElementChild) {
      this.moveNative(this.host.querySelector(".workspace-sidedock-vault-profile"), this.left);
    }
    if (!this.right.firstElementChild) {
      const frame = this.host.closest(".app-container") || this.host.ownerDocument;
      this.moveNative(frame.querySelector(".status-bar"), this.right);
    }
  }

  render() {
    const workspace = this.app.workspace;
    const view = workspace.getActiveViewOfType(MarkdownView);
    const file = workspace.activeLeaf?.view?.getViewType() === "empty"
      ? null
      : workspace.getActiveFile();
    this.dock.classList.toggle("bh-dock-no-file", !file);
    if (this.trail.hidden !== !file) this.trail.hidden = !file;
    this.previewScroller = file && view?.file === file && view.getMode() === "preview"
      ? view.contentEl.querySelector(".markdown-preview-view")
      : null;
    if (!file) {
      if (this.path != null) {
        this.path = null;
        this.trail.replaceChildren();
        this.trail.title = "";
      }
      return;
    }

    if (this.path !== file.path) {
      this.trail.replaceChildren();
      const parts = file.path.split("/");
      parts.pop();
      if (parts.length) {
        this.trail.createSpan({ cls: "bh-dock-path", text: parts.join(" / ") });
        this.separator();
      }
      const fileIcon = this.trail.createSpan({ cls: "bh-dock-file-icon", attr: { "aria-hidden": "true" } });
      setIcon(fileIcon, "file-text");
      this.trail.createSpan({ cls: "bh-dock-title", text: file.basename });
      this.sectionSeparator = this.separator();
      this.sectionLabel = this.trail.createSpan({ cls: "bh-dock-section" });
      this.path = file.path;
    }

    const section = view?.file === file ? this.currentSection(view) : "";
    if (this.sectionLabel.textContent !== section) this.sectionLabel.textContent = section;
    if (this.sectionSeparator.hidden !== !section) this.sectionSeparator.hidden = !section;
    if (this.sectionLabel.hidden !== !section) this.sectionLabel.hidden = !section;
    const title = section ? file.path + "  ›  " + section : file.path;
    if (this.trail.title !== title) this.trail.title = title;
  }

  alignVaultControls() {
    const sidebar = this.host.querySelector(
      ".workspace-split:is(.mod-left-split, .mod-primary-split)"
    );
    const surface = sidebar?.querySelector(".workspace-tabs > .workspace-tab-container") ?? sidebar;
    if (surface !== this.sidebarSurface) {
      if (this.sidebarSurface) this.sidebarResize.unobserve(this.sidebarSurface);
      if (surface) this.sidebarResize.observe(surface);
      this.sidebarSurface = surface;
    }

    const bounds = surface?.getBoundingClientRect();
    const expanded = bounds?.width > 0 && !sidebar.classList.contains("is-collapsed");
    const row = expanded ? this.dock.getBoundingClientRect() : null;
    this.dock.classList.toggle("bh-dock-vault-aligned", Boolean(expanded));
    if (row) {
      const start = Math.round(bounds.left - row.left);
      const width = Math.round(bounds.width);
      if (start !== this.vaultStart) {
        this.dock.style.setProperty("--bh-dock-vault-start", start + "px");
        this.vaultStart = start;
      }
      if (width !== this.vaultWidth) {
        this.dock.style.setProperty("--bh-dock-vault-width", width + "px");
        this.vaultWidth = width;
      }
    }
  }

  separator() {
    return this.trail.createSpan({
      cls: "bh-dock-separator",
      text: "›",
      attr: { "aria-hidden": "true" }
    });
  }

  action(label, icon, callback) {
    const button = this.actions.createEl("button", {
      attr: { type: "button", "aria-label": label, title: label }
    });
    const glyph = button.createSpan({ cls: "bh-dock-action-icon", attr: { "aria-hidden": "true" } });
    setIcon(glyph, icon);
    button.createSpan({ text: label, cls: "bh-dock-action-label", attr: { "aria-hidden": "true" } });
    button.addEventListener("click", callback);
  }

  currentSection(view) {
    if (view.getMode() === "source") {
      const cursor = view.editor?.getCursor();
      const headings = this.app.metadataCache.getFileCache(view.file)?.headings ?? [];
      if (cursor) {
        let start = 0;
        let end = headings.length;
        while (start < end) {
          const middle = Math.floor((start + end) / 2);
          if (headings[middle].position.start.line <= cursor.line) start = middle + 1;
          else end = middle;
        }
        return headings[start - 1]?.heading ?? "";
      }
      return "";
    }

    const scroller = view.contentEl.querySelector(".markdown-preview-view");
    if (!scroller) return "";
    const threshold = scroller.getBoundingClientRect().top + 64;
    let section = "";
    for (const heading of scroller.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
      if (heading.closest(".markdown-embed, .callout")) continue;
      const rect = heading.getBoundingClientRect();
      if (!rect.height) continue;
      if (rect.top > threshold) break;
      section = heading.textContent.trim();
    }
    return section;
  }

  openHome() {
    const file = this.app.vault.getFileByPath("homepage.md");
    if (file) this.openFile(file);
    else new Notice("Create homepage.md at the root of this vault to use Home.");
  }

  openPicker(recent) {
    const { vault, workspace } = this.app;
    let files = vault.getMarkdownFiles();
    if (recent) {
      const seen = new Set(workspace.getLastOpenFiles?.() ?? []);
      const byPath = new Map(files.map(file => [file.path, file]));
      files = [...seen].map(path => byPath.get(path)).filter(Boolean);
      if (!files.length) {
        files = [...byPath.values()].sort((a, b) => b.stat.mtime - a.stat.mtime).slice(0, 40);
      }
    }
    new FilePicker(this.app, files, recent ? "Recently opened notes…" : "Find a note…",
      file => this.openFile(file)).open();
  }

  openFile(file) {
    this.app.workspace.getLeaf(false).openFile(file).catch(() => {
      new Notice("Could not open this note.");
    });
  }
};
